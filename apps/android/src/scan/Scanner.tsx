import { BACK_LEVEL, useBack } from '../back'
import { useEffect, useRef, useState } from 'react'
import { BarcodeDetector, prepareZXingModule, type BarcodeFormat } from 'barcode-detector/ponyfill'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { beepWanted, readySignal, saveBeepWanted, signalRead } from './scanSignal'
import { useLang } from '../lang'
import { SHARPEN_RADII, sharpen, toGrey, toRgba } from './scanSharpen'

// The reader's code comes from inside the app, never from the internet.
prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) } })

const LOOK_EVERY_MS = 60
/** After this many frames in a row that the reader could not take at all, the camera says so instead of looking dead. */
const BROKEN_AFTER = 8
/**
 * Nothing read for this long: the bars are probably too small in the picture
 * (the reader needs each thin bar to be about two picture points wide and
 * sharp), so the camera goes to its closer view by itself and says to move closer.
 */
const HELP_AFTER_MS = 4000

/**
 * The part of the camera picture inside the white box on screen, in the
 * picture's own pixels. Reading only this part is several times quicker than
 * the whole picture, so the camera gets more tries while the hand is steady.
 */
function boxInPicture(element: HTMLVideoElement): { x: number; y: number; width: number; height: number } {
  // Where the picture is drawn (twice the screen's size when the 2× view enlarges it) and the screen it is seen through.
  const shown = element.getBoundingClientRect()
  const screen = (element.parentElement ?? element).getBoundingClientRect()
  const scale = Math.max(shown.width / element.videoWidth, shown.height / element.videoHeight) || 1
  // The picture fills its place and is cut at the sides or at top and bottom.
  const offsetX = (element.videoWidth * scale - shown.width) / 2
  const offsetY = (element.videoHeight * scale - shown.height) / 2
  // A little more than the box (which is 80% of the screen wide and 0.72 times as tall), for a barcode held slightly off.
  const boxWidth = screen.width * 0.92
  const boxHeight = Math.min(screen.height, screen.width * 0.8 * 0.72 * 1.25)
  const left = screen.left + (screen.width - boxWidth) / 2 - shown.left
  const top = screen.top + (screen.height - boxHeight) / 2 - shown.top
  const x = Math.max(0, Math.round((left + offsetX) / scale))
  const y = Math.max(0, Math.round((top + offsetY) / scale))
  return { x, y, width: Math.min(element.videoWidth - x, Math.round(boxWidth / scale)), height: Math.min(element.videoHeight - y, Math.round(boxHeight / scale)) }
}

/** A small part of the picture is enlarged to about this width before it is read: the reader needs each thin bar a few points wide. */
const READ_WIDTH = 900

interface Found { rawValue: string }
interface Reader { detect: (source: HTMLVideoElement | ImageData) => Promise<Found[]> }

/**
 * The phone's own barcode reader (Android's, through the web view), when it has
 * one that knows every kind of code asked for. It is quicker than the reader
 * built into the app and copes better with a soft or tilted picture; the
 * built-in reader still runs whenever this one finds nothing.
 */
async function phoneReader(formats: string[]): Promise<Reader | null> {
  try {
    const Native = (globalThis as { BarcodeDetector?: { new (options: { formats: string[] }): Reader; getSupportedFormats: () => Promise<string[]> } }).BarcodeDetector
    if (!Native) return null
    const known = await Native.getSupportedFormats()
    const usable = formats.filter((format) => known.includes(format))
    return usable.length ? new Native({ formats: usable }) : null
  } catch {
    return null
  }
}

/** The kinds of barcode printed on goods and on the shop's own labels. */
export const PRODUCT_CODES: BarcodeFormat[] = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code']

interface Props {
  formats?: BarcodeFormat[]
  hint: string
  /** Given each code the camera reads. Return true to close the camera. */
  onRead: (text: string) => boolean
  onClose: () => void
  /** What the last scan did, shown over the picture while the camera stays open. */
  note?: { text: string; tone: 'ok' | 'bad' } | null
}

/** The same code is not taken twice in a row within this time (the camera sees it many times a second). */
const SAME_CODE_MS = 1800

/** The phone's back camera, full screen, reading barcodes or QR codes. */
export function Scanner({ formats = PRODUCT_CODES, hint, onRead, onClose, note }: Props) {
  const { t } = useLang()
  const say = useRef(t)
  say.current = t
  const video = useRef<HTMLVideoElement>(null)
  const track = useRef<MediaStreamTrack | null>(null)
  const read = useRef(onRead)
  read.current = onRead
  const close = useRef(onClose)
  close.current = onClose
  useBack(onClose, BACK_LEVEL.camera)
  const [problem, setProblem] = useState('')
  const [canTorch, setCanTorch] = useState(false)
  const [torch, setTorch] = useState(false)
  const [beep, setBeep] = useState(beepWanted)
  useEffect(() => { readySignal() }, [])
  /** The closer view this camera can give (0 = it cannot zoom), for small barcodes. */
  const [zoomTo, setZoomTo] = useState(0)
  const [zoomed, setZoomed] = useState(false)
  /** Nothing was read for a while: say how to hold the phone. */
  const [stuck, setStuck] = useState(false)
  const closer = useRef(() => undefined as void)
  const wanted = formats.join(',')

  useEffect(() => {
    let live = true
    let stream: MediaStream | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    const detector = new BarcodeDetector({ formats: wanted.split(',') as BarcodeFormat[] })
    const last = { text: '', at: 0 }
    const canvas = document.createElement('canvas')
    const pen = canvas.getContext('2d', { willReadFrequently: true })
    let looks = 0
    const began = Date.now()
    let helped = false
    let failures = 0
    let native: Reader | null = null
    void phoneReader(wanted.split(',')).then((reader) => { if (live) native = reader })

    /**
     * One look, stopping at the first reading:
     * the phone's own reader on the whole picture; then the built-in reader on
     * the part inside the box, as it is and sharpened (a soft picture, where
     * thin gaps between bars have gone grey, is only readable sharpened);
     * and every third time the built-in reader on the whole picture as well.
     */
    const readFrame = async (element: HTMLVideoElement): Promise<Found[]> => {
      looks += 1
      if (native) {
        try {
          const byPhone = await native.detect(element)
          if (byPhone.some((code) => code.rawValue)) return byPhone
        } catch {
          // The phone's reader gave up (some phones have it without its data): the built-in one carries on alone.
          native = null
        }
      }
      if (pen) {
        const box = boxInPicture(element)
        if (box.width > 40 && box.height > 40) {
          // In the 2× view the box covers fewer points of the picture: they are enlarged for the reader.
          const grow = box.width < READ_WIDTH * 0.75 ? Math.min(2, READ_WIDTH / box.width) : 1
          const width = Math.round(box.width * grow)
          const height = Math.round(box.height * grow)
          canvas.width = width
          canvas.height = height
          pen.imageSmoothingQuality = 'high'
          pen.drawImage(element, box.x, box.y, box.width, box.height, 0, 0, width, height)
          const plain = pen.getImageData(0, 0, width, height)
          const inBox = await detector.detect(plain)
          if (inBox.some((code) => code.rawValue)) return inBox
          const radius = SHARPEN_RADII[looks % SHARPEN_RADII.length]
          plain.data.set(toRgba(sharpen(toGrey(plain.data, width, height), radius)))
          const inSharp = await detector.detect(plain)
          if (inSharp.some((code) => code.rawValue) || looks % 3 !== 0) return inSharp
        }
      }
      return detector.detect(element)
    }

    const look = async () => {
      const element = video.current
      if (!live || !element) return
      try {
        if (element.readyState >= 2 && element.videoWidth > 0) {
          const found = await readFrame(element)
          if (!live) return
          failures = 0
          const text = found.find((code) => code.rawValue)?.rawValue
          const now = Date.now()
          if (text) setStuck(false)
          else if (!helped && !last.at && now - began > HELP_AFTER_MS) {
            helped = true
            setStuck(true)
            closer.current()
          }
          if (text && !(text === last.text && now - last.at < SAME_CODE_MS)) {
            last.text = text
            last.at = now
            signalRead()
            if (read.current(text)) {
              close.current()
              return
            }
          } else if (text) {
            // Still in view: it counts as the same scan until it has been away for a while.
            last.at = now
          }
        }
      } catch (error) {
        // A frame that could not be read: the next one is tried. If none can be, the reader itself did not start.
        failures += 1
        if (failures === BROKEN_AFTER && live) setProblem(say.current('The barcode reader could not start on this phone: {reason}', { reason: (error as Error)?.message || String(error) }))
      }
      timer = setTimeout(() => void look(), LOOK_EVERY_MS)
    }

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setProblem(say.current('This phone does not let the app use its camera.'))
        return
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } })
      } catch (error) {
        const name = (error as DOMException)?.name
        setProblem(name === 'NotAllowedError' || name === 'SecurityError'
          ? t('The camera is not allowed. Allow the camera for this app in the phone\'s settings, then try again.')
          : t('The camera could not be opened.'))
        return
      }
      if (!live) {
        stream.getTracks().forEach((each) => each.stop())
        return
      }
      track.current = stream.getVideoTracks()[0] ?? null
      const can = (track.current?.getCapabilities?.() ?? {}) as { torch?: boolean; focusMode?: string[]; zoom?: { min: number; max: number } }
      setCanTorch(Boolean(can.torch))
      // Keep focusing by itself: a barcode is held close, where a fixed focus is blurred.
      if (can.focusMode?.includes('continuous')) void track.current?.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => undefined)
      setZoomTo(can.zoom && can.zoom.max >= 2 && can.zoom.min <= 1 ? Math.min(2, can.zoom.max) : 0)
      const element = video.current
      if (!element) return
      element.srcObject = stream
      await element.play().catch(() => undefined)
      void look()
    }
    void start()

    return () => {
      live = false
      if (timer) clearTimeout(timer)
      stream?.getTracks().forEach((each) => each.stop())
      track.current = null
    }
  }, [wanted])

  const flipTorch = () => {
    const next = !torch
    track.current?.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] }).then(() => setTorch(next), () => setCanTorch(false))
  }

  /**
   * The closer view. A camera that can zoom does it itself; on any other the
   * picture is enlarged on the screen and the reader looks at the middle part
   * only, so the 2× button is always there.
   */
  const setZoom = (next: boolean) => {
    if (!zoomTo || !track.current) return setZoomed(next)
    // The camera refused: from now on the picture is enlarged on the screen instead.
    track.current.applyConstraints({ advanced: [{ zoom: next ? zoomTo : 1 } as MediaTrackConstraintSet] }).then(() => setZoomed(next), () => { setZoomTo(0); setZoomed(next) })
  }
  const flipZoom = () => setZoom(!zoomed)
  closer.current = () => { if (!zoomed) setZoom(true) }

  return (
    <div className="m-scan" role="dialog" aria-modal="true" aria-label={hint}>
      <video ref={video} className={`m-scan__video${zoomed && !zoomTo ? ' is-enlarged' : ''}`} playsInline muted />
      <div className="m-scan__frame" aria-hidden="true" />
      <div className="m-scan__top">
        <button type="button" className="m-scan__btn" onClick={onClose} aria-label={t('Close the camera')}>✕</button>
        <span className="m-scan__tools">
        <button type="button" className={`m-scan__btn${zoomed ? ' is-on' : ''}`} onClick={flipZoom} aria-pressed={zoomed} aria-label={t('Closer view')}><b>{zoomed ? '1×' : '2×'}</b></button>
        <button type="button" className={`m-scan__btn${beep ? ' is-on' : ''}`} onClick={() => { saveBeepWanted(!beep); setBeep(!beep) }} aria-pressed={beep} aria-label={t('Beep when a barcode is read')}>{beep ? '🔔' : '🔕'}</button>
        {canTorch ? <button type="button" className={`m-scan__btn${torch ? ' is-on' : ''}`} onClick={flipTorch} aria-pressed={torch} aria-label={t('Torch')}>🔦</button> : null}
        </span>
      </div>
      <div className="m-scan__bottom">
        {note && !problem ? <p className={`m-scan__note is-${note.tone}`} role="status">{note.text}</p> : null}
        {problem ? <p className="m-scan__problem" role="alert">{problem}</p> : <p>{stuck ? t('Move closer until the barcode fills the box, and hold still. For a small barcode use 2×; in poor light use the torch.') : hint}</p>}
      </div>
    </div>
  )
}
