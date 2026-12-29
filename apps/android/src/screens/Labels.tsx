import { useEffect, useMemo, useState } from 'react'
import { LABEL_LINES, LABEL_PRESETS, LABEL_SETUP_KEY, LABEL_SHIFT_LIMIT, parseLabelSetup, type LabelKind, type LabelLine, type LabelSetup } from '@shop/core/labelSetup'
import { getProduct, getSettings, listProducts, logActivity, saveSettings, type Product } from '@shop/data'
import {
  buildLabelJob, buildTestLabelJob, copiesForStock, createTsplLabelDriver, LABEL_FONTS, labelCopies, labelCount, MAX_LABELS,
  type LabelElement, type LabelJob, type LabelOptions, type LabelProduct, type TsplOptions,
} from '@shop/printing/labelIndex'
import { useLang } from '../lang'
import type { PairedPrinter, PrinterStatus } from '../platform/types'
import { Problem, qty, rupees, Screen, Sheet, useAction, useLoad } from '../ui'
import type { Session } from './Main'

/*
 * Product labels on the Bluetooth label printer: choose products and copies,
 * see one label as it will print, choose the printer, print.
 *
 * The printer's language (TSPL) has not been tried on the shop's printer yet,
 * so the things that differ between label printers (upside down, shifted,
 * pictures inverted, pictures not printing at all) can be changed here, under
 * "If the label prints wrong", without a new version of the app.
 */

/** The sticker size chosen on this phone (a preset's id). Kept here for now; it belongs to the roll in the printer. */
const SIZE_KEY = 'labels.size'
/** How labels are sent to this phone's label printer. */
const SEND_KEY = 'labels.send'
/** The shop's printer is 2 inches wide: wider stickers are not offered. */
const MAX_WIDTH_MM = 60
const SIZES = LABEL_PRESETS.filter((preset) => preset.width <= MAX_WIDTH_MM)

type SendMode = NonNullable<TsplOptions['mode']>
interface SendSetup { mode: SendMode; invertBitmap: boolean; shopName: boolean }

const read = (key: string): string | null => {
  try { return localStorage.getItem(key) } catch { return null }
}
const keep = (key: string, value: string): void => {
  try { localStorage.setItem(key, value) } catch { /* the choice then lasts until the screen is closed */ }
}

function readSend(): SendSetup {
  const usual: SendSetup = { mode: 'elements', invertBitmap: false, shopName: true }
  try {
    const raw = JSON.parse(read(SEND_KEY) || '{}') as Partial<SendSetup>
    return { mode: raw.mode === 'image' || raw.mode === 'text' ? raw.mode : 'elements', invertBitmap: raw.invertBitmap === true, shopName: raw.shopName !== false }
  } catch {
    return usual
  }
}

const LINE_NAMES: Record<LabelLine, string> = { name: 'Name', ml: 'Malayalam name', mrp: 'MRP', price: 'Price', code: 'Barcode number' }

const labelProduct = (product: Product): LabelProduct => ({
  name: product.name, nameMl: product.nameMl, shortName: product.shortName, barcode: product.barcode, sellingPrice: product.sellingPrice, mrp: product.mrp, unit: product.unit, size: product.size, colour: product.colour,
})

/** One label drawn on the screen from the same model the printer gets. */
function LabelPreview({ job, elements, label }: { job: LabelJob; elements: LabelElement[]; label: string }) {
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${job.widthDots} ${job.heightDots}`} style={{ width: '100%', maxWidth: 360, alignSelf: 'center', background: '#fff', border: '1px solid #999', borderRadius: 6 }}>
      {elements.map((element, index) => {
        if (element.kind === 'box') {
          const half = element.thickness / 2
          return <rect key={index} x={element.x + half} y={element.y + half} width={element.width - element.thickness} height={element.height - element.thickness} fill="none" stroke="#000" strokeWidth={element.thickness} />
        }
        if (element.kind === 'barcode') {
          let x = element.x
          return (
            <g key={index} shapeRendering="crispEdges">
              {element.bars.map((run, bar) => {
                const left = x
                x += run * element.module
                return bar % 2 === 0 ? <rect key={bar} x={left} y={element.y} width={run * element.module} height={element.height} fill="#000" /> : null
              })}
            </g>
          )
        }
        const cell = LABEL_FONTS[element.font]
        const anchor = element.align === 'center' ? 'middle' : element.align === 'right' ? 'end' : 'start'
        const x = element.align === 'center' ? element.x + element.width / 2 : element.align === 'right' ? element.x + element.width : element.x
        // A drawn line (Malayalam, ₹) is shown in the phone's own letters, as it will be drawn for the printer.
        if (element.draw) {
          return <text key={index} x={x} y={element.y + element.height * 0.8} textAnchor={anchor} fontSize={element.height * 0.85} fontWeight={element.bold ? 700 : 400} fontFamily='"Noto Sans Malayalam", "Noto Sans", Roboto, Arial, sans-serif' fill="#000">{element.text}</text>
        }
        const top = element.y + Math.max(0, (element.height - element.lines.length * cell.height) / 2)
        return element.lines.map((line, row) => (
          <text key={`${index}-${row}`} x={x} y={top + row * cell.height + cell.height * 0.8} textAnchor={anchor} fontSize={cell.height} textLength={line.length > 1 ? line.length * cell.width : undefined} lengthAdjust="spacingAndGlyphs" fontFamily="monospace" fill="#000">{line}</text>
        ))
      })}
    </svg>
  )
}

interface Picked { product: Product; copies: string }

export function Labels({ session, onBack, productIds }: { session: Session; onBack: () => void; productIds?: string[] }) {
  const { t } = useLang()
  const { shop, actor, user } = session
  const [picked, setPicked] = useState<Picked[]>([])
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<LabelKind>('barcode')
  const [sizeId, setSizeId] = useState(() => (SIZES.some((size) => size.id === read(SIZE_KEY)) ? (read(SIZE_KEY) as string) : '50x25'))
  const [setup, setSetup] = useState<LabelSetup>(() => parseLabelSetup(read(LABEL_SETUP_KEY)))
  const [sendSetup, setSendSetup] = useState<SendSetup>(readSend)
  const [fixing, setFixing] = useState(false)
  const [turn, setTurn] = useState(0)
  const [said, setSaid] = useState('')
  const [warned, setWarned] = useState('')
  const { busy, error, setError, run } = useAction()
  const again = () => setTurn((n) => n + 1)

  const data = useLoad(async () => {
    const settings = await getSettings(shop.ctx)
    const status: PrinterStatus = await shop.platform.printer.status().catch(() => ({ supported: false, enabled: false, permission: 'denied' as const }))
    const paired: PairedPrinter[] = status.supported && status.enabled && status.permission === 'granted' ? await shop.platform.printer.paired().catch(() => []) : []
    return { settings, status, paired }
  }, [shop, turn])
  const found = useLoad(async () => (search.trim() ? listProducts(shop.ctx, { search: search.trim(), limit: 8 }) : []), [shop, search])

  // Products handed over by another screen (the product list) are on the list when the screen opens.
  const given = (productIds ?? []).join(',')
  useEffect(() => {
    let live = true
    if (!given) return undefined
    void Promise.all(given.split(',').map((id) => getProduct(shop.ctx, id))).then((products) => {
      if (live) setPicked(products.filter((product): product is Product => product !== null).map((product) => ({ product, copies: '1' })))
    }, () => undefined)
    return () => { live = false }
  }, [shop, given])

  const address = data.value?.settings.labelPrinter ?? ''
  const mayChoose = user.role !== 'Cashier'
  const size = SIZES.find((preset) => preset.id === sizeId) ?? SIZES[0]
  const options: LabelOptions = useMemo(() => ({
    kind, size: { width: size.width, height: size.height }, hide: setup.hide,
    shopName: sendSetup.shopName ? data.value?.settings.storeName ?? '' : '',
  }), [kind, size, setup.hide, sendSetup.shopName, data.value?.settings.storeName])
  const job = useMemo(() => buildLabelJob(picked.map((entry) => ({ product: labelProduct(entry.product), copies: labelCopies(entry.copies) })), options), [picked, options])
  const total = labelCount(job)
  // With nothing chosen yet the preview shows the test label, so the size can be judged.
  const preview = job.labels[0]?.elements ?? buildTestLabelJob(options).labels[0].elements

  const changeSetup = (next: LabelSetup) => { setSetup(next); keep(LABEL_SETUP_KEY, JSON.stringify(next)) }
  const changeSend = (next: SendSetup) => { setSendSetup(next); keep(SEND_KEY, JSON.stringify(next)) }
  const setCopies = (id: string, copies: string) => setPicked((list) => list.map((entry) => (entry.product.id === id ? { ...entry, copies } : entry)))
  const add = (product: Product) => {
    setPicked((list) => (list.some((entry) => entry.product.id === product.id) ? list : [...list, { product, copies: '1' }]))
    setSearch('')
  }

  async function send(what: LabelJob): Promise<void> {
    setSaid('')
    setWarned('')
    const driver = createTsplLabelDriver({
      rasterize: shop.platform.rasterize, mode: sendSetup.mode, invertBitmap: sendSetup.invertBitmap,
      // "Upside down" is the printer's other direction.
      direction: setup.rotate === 180 ? 0 : 1, shiftMm: { x: setup.shiftX, y: setup.shiftY },
    })
    const encoded = await driver.encode(what)
    await shop.platform.printer.send(address, encoded.bytes)
    if (encoded.unprintable > 0) setWarned(t('This phone could not draw the Malayalam words for the printer, so they were left off.'))
  }

  const printAll = () => void run(async () => {
    if (total > MAX_LABELS) {
      setError(t('That is {total} labels. Print at most {max} at a time.', { total, max: MAX_LABELS }))
      return
    }
    await send(job)
    await logActivity(shop.ctx, actor, 'labels:print', { labels: total, products: picked.length, kind, size: size.id })
    setSaid(total === 1 ? t('1 label was sent to the printer.') : t('{count} labels were sent to the printer.', { count: total }))
  })
  const printTest = () => void run(async () => {
    await send(buildTestLabelJob(options))
    setSaid(t('The test label was sent to the printer.'))
  })

  const status = data.value?.status
  return (
    <Screen
      title={t('Labels')}
      onBack={onBack}
      foot={<button type="button" className="primary" disabled={busy || !address || total === 0} onClick={printAll}>{busy ? t('Printing…') : total === 1 ? t('Print 1 label') : t('Print {count} labels', { count: total })}</button>}
    >
      <Problem text={data.error} />
      <div className="find">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Name or code')} aria-label={t('Find a product')} autoCapitalize="none" autoCorrect="off" />
      </div>
      {search.trim() !== '' && (
        <div className="list">
          {(found.value ?? []).map((product) => (
            <button key={product.id} type="button" className="row" onClick={() => add(product)}>
              <span><strong>{product.name}</strong><small>{[product.size, product.colour, product.barcode].filter(Boolean).join(' · ')}</small></span>
              <span className="right">{rupees(product.sellingPrice)}</span>
            </button>
          ))}
          {found.value && found.value.length === 0 && <p className="hint center">{t('Nothing found.')}</p>}
        </div>
      )}

      {picked.length === 0 && <p className="hint">{t('Find the products that need labels.')}</p>}
      <div className="list">
        {picked.map(({ product, copies }) => (
          <div key={product.id} className="row">
            <span><strong>{product.name}</strong><small>{[product.size, product.colour, product.barcode, product.trackStock ? t('Stock {qty}', { qty: qty(product.stock) }) : ''].filter(Boolean).join(' · ')}</small></span>
            <span className="stepper">
              <button type="button" aria-label={t('One label fewer of {name}', { name: product.name })} onClick={() => setCopies(product.id, String(labelCopies(labelCopies(copies) - 1)))}>−</button>
              <input className="qty" type="number" inputMode="numeric" min={1} max={100} style={{ width: 64 }} value={copies} aria-label={t('Labels of {name}', { name: product.name })} onChange={(e) => setCopies(product.id, e.target.value)} onFocus={(e) => e.target.select()} />
              <button type="button" aria-label={t('One label more of {name}', { name: product.name })} onClick={() => setCopies(product.id, String(labelCopies(labelCopies(copies) + 1)))}>+</button>
              <button type="button" className="quiet" aria-label={t('Take {name} off the list', { name: product.name })} onClick={() => setPicked((list) => list.filter((entry) => entry.product.id !== product.id))}>✕</button>
            </span>
          </div>
        ))}
      </div>
      {picked.length > 0 && <button type="button" onClick={() => setPicked((list) => list.map((entry) => ({ ...entry, copies: String(copiesForStock(entry.product.stock)) })))}>{t('One label for each in stock')}</button>}

      <h2>{t('How it will print')}</h2>
      <LabelPreview job={job} elements={preview} label={t('Label preview')} />

      <div className="choice">
        <button type="button" className={kind === 'barcode' ? 'on' : ''} onClick={() => setKind('barcode')}>{t('Barcode stickers')}</button>
        <button type="button" className={kind === 'shelf' ? 'on' : ''} onClick={() => setKind('shelf')}>{t('Shelf labels')}</button>
      </div>
      <label>{t('Label size')}
        <select value={size.id} onChange={(e) => { setSizeId(e.target.value); keep(SIZE_KEY, e.target.value) }}>
          {SIZES.map((preset) => <option key={preset.id} value={preset.id}>{preset.text}</option>)}
        </select>
      </label>
      {kind === 'barcode' && (
        <>
          <h2>{t('On the label')}</h2>
          {LABEL_LINES.map((line) => (
            <label key={line} className="check">
              <input type="checkbox" checked={!setup.hide.includes(line)} onChange={(e) => changeSetup({ ...setup, hide: LABEL_LINES.filter((each) => (each === line ? !e.target.checked : setup.hide.includes(each))) })} />
              <span>{t(LINE_NAMES[line])}</span>
            </label>
          ))}
          <label className="check"><input type="checkbox" checked={sendSetup.shopName} onChange={(e) => changeSend({ ...sendSetup, shopName: e.target.checked })} /><span>{t('Shop name')}</span></label>
        </>
      )}

      <h2>{t('Label printer')}</h2>
      {status && !status.supported && <p className="warn">{t('This phone has no Bluetooth.')}</p>}
      {status && status.supported && !status.enabled && <p className="warn">{t('Bluetooth is switched off.')}</p>}
      {status && status.supported && status.permission !== 'granted' && (
        <>
          <p>{t('To print, the app must be allowed to use Bluetooth ("Nearby devices").')}</p>
          <button type="button" className="primary" onClick={() => void run(async () => { await shop.platform.printer.askPermission(); again() })}>{t('Allow Bluetooth')}</button>
        </>
      )}
      <div className="list">
        {(data.value?.paired ?? []).map((printer) => (
          <button key={printer.address} type="button" disabled={!mayChoose} className={`row${printer.address === address ? ' on' : ''}`} onClick={() => void run(async () => { await saveSettings(shop.ctx, actor, { labelPrinter: printer.address }); again() })}>
            <span><strong>{printer.name || printer.address}</strong><small>{printer.address}</small></span>
            <span>{printer.address === address ? '✓' : ''}</span>
          </button>
        ))}
        {data.value && data.value.paired.length === 0 && <p className="hint">{t('No paired printers. Switch the printer on, pair it in Android’s Bluetooth settings, then come back.')}</p>}
      </div>
      {data.value && data.value.paired.length > 0 && !address && <p className="hint">{t('Choose the label printer from the list. It is not the receipt printer.')}</p>}
      <div className="pair">
        <button type="button" onClick={() => void shop.platform.printer.openSettings().catch(() => undefined)}>{t('Open Bluetooth settings')}</button>
        <button type="button" onClick={again}>{t('Look again')}</button>
      </div>
      <p className="hint">{t('This kind of label printer has not been tried with the app yet. Print one test label first: the frame should sit just inside the sticker’s edge.')}</p>
      <div className="pair">
        <button type="button" disabled={busy || !address} onClick={printTest}>{t('Print one test label')}</button>
        <button type="button" onClick={() => setFixing(true)}>{t('If the label prints wrong')}</button>
      </div>
      <Problem text={error} />
      {warned && <p className="warn">{warned}</p>}
      {said && !busy && <p role="status" className="paid">{said}</p>}

      {fixing && (
        <Sheet title={t('If the label prints wrong')} onClose={() => setFixing(false)}>
          <label className="check"><input type="checkbox" checked={setup.rotate === 180} onChange={(e) => changeSetup({ ...setup, rotate: e.target.checked ? 180 : 0 })} /><span>{t('The label comes out upside down: turn it')}</span></label>
          <div className="pair">
            <label>{t('Move right (mm)')}
              <input type="number" inputMode="decimal" min={-LABEL_SHIFT_LIMIT} max={LABEL_SHIFT_LIMIT} step="0.5" value={setup.shiftX} onChange={(e) => changeSetup(parseLabelSetup(JSON.stringify({ ...setup, shiftX: e.target.value })))} />
            </label>
            <label>{t('Move down (mm)')}
              <input type="number" inputMode="decimal" min={-LABEL_SHIFT_LIMIT} max={LABEL_SHIFT_LIMIT} step="0.5" value={setup.shiftY} onChange={(e) => changeSetup(parseLabelSetup(JSON.stringify({ ...setup, shiftY: e.target.value })))} />
            </label>
          </div>
          <h2>{t('Send the label as')}</h2>
          <div className="choice">
            <button type="button" className={sendSetup.mode === 'elements' ? 'on' : ''} onClick={() => changeSend({ ...sendSetup, mode: 'elements' })}>{t('Letters and pictures')}</button>
            <button type="button" className={sendSetup.mode === 'image' ? 'on' : ''} onClick={() => changeSend({ ...sendSetup, mode: 'image' })}>{t('One picture')}</button>
            <button type="button" className={sendSetup.mode === 'text' ? 'on' : ''} onClick={() => changeSend({ ...sendSetup, mode: 'text' })}>{t('Letters only')}</button>
          </div>
          <p className="hint">{t('“Letters only” prints Rs. for ₹ and leaves Malayalam off. Use it if the pictures do not print.')}</p>
          <label className="check"><input type="checkbox" checked={sendSetup.invertBitmap} onChange={(e) => changeSend({ ...sendSetup, invertBitmap: e.target.checked })} /><span>{t('The price prints white on a black block: swap black and white')}</span></label>
          <button type="button" disabled={busy || !address} onClick={printTest}>{t('Print one test label')}</button>
          <Problem text={error} />
          {said && !busy && <p role="status" className="paid">{said}</p>}
        </Sheet>
      )}
    </Screen>
  )
}
