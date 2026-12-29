import { useEffect, useRef, useState } from 'react'
import { getPhoto, removePhoto, setPhoto, type Photo, type PhotoOwner } from '@shop/data'
import { useLang } from './lang'
import { shrinkPicture } from './photoShrink'
import type { Session } from './screens/Main'
import { Problem, useAction } from './ui'

/*
 * Pictures on screen. A list row shows a small picture with <Thumb>; a form
 * takes or changes one with <PhotoField>. Pictures already read are kept in
 * memory so a list does not ask the database again while scrolling.
 */

const seen = new Map<string, Photo | null>()
const keyOf = (kind: PhotoOwner, id: string) => `${kind}:${id}`
export const srcOf = (photo: Photo) => `data:${photo.mime};base64,${photo.data}`
/** For tests, and after a restore. */
export const forgetPhotos = () => seen.clear()

export function usePhoto(session: Session, ownerKind: PhotoOwner, ownerId: string | null, wanted = true): Photo | null {
  const key = ownerId ? keyOf(ownerKind, ownerId) : ''
  const [photo, setPhotoNow] = useState<Photo | null>(key ? seen.get(key) ?? null : null)
  useEffect(() => {
    let live = true
    if (!key || !wanted) { setPhotoNow(null); return }
    if (seen.has(key)) { setPhotoNow(seen.get(key) ?? null); return }
    void getPhoto(session.shop.ctx, ownerKind, ownerId as string).then((found) => { seen.set(key, found); if (live) setPhotoNow(found) }).catch(() => undefined)
    return () => { live = false }
  }, [session.shop, key, wanted, ownerKind, ownerId])
  return photo
}

/** A small square picture for a list row; the first letter of the name when there is none. `has` false skips asking. */
export function Thumb({ session, ownerKind = 'product', ownerId, name, has = true, size = 44 }: { session: Session; ownerKind?: PhotoOwner; ownerId: string | null; name: string; has?: boolean; size?: number }) {
  const photo = usePhoto(session, ownerKind, ownerId, has)
  const style = { width: size, height: size }
  if (photo) return <img className="thumb" src={srcOf(photo)} alt="" style={style} />
  return <i className="thumb none" aria-hidden="true" style={style}>{name.trim().charAt(0).toUpperCase()}</i>
}

/** Take, choose, look at or remove the picture of one saved thing. */
export function PhotoField({ session, ownerKind, ownerId, label, longSide = 480, mime = 'image/jpeg', disabled = false }: { session: Session; ownerKind: PhotoOwner; ownerId: string; label: string; longSide?: number; mime?: 'image/jpeg' | 'image/png'; disabled?: boolean }) {
  const { t } = useLang()
  const key = keyOf(ownerKind, ownerId)
  const [photo, setPhotoNow] = useState<Photo | null>(seen.get(key) ?? null)
  const camera = useRef<HTMLInputElement>(null)
  const gallery = useRef<HTMLInputElement>(null)
  const { busy, error, run } = useAction()

  useEffect(() => {
    let live = true
    void getPhoto(session.shop.ctx, ownerKind, ownerId).then((found) => { seen.set(key, found); if (live) setPhotoNow(found) }).catch(() => undefined)
    return () => { live = false }
  }, [session.shop, key, ownerKind, ownerId])

  function chosen(file: File | undefined) {
    if (!file) return
    void run(async () => {
      const small = await shrinkPicture(file, longSide, mime)
      await setPhoto(session.shop.ctx, session.actor, ownerKind, ownerId, small)
      const kept = await getPhoto(session.shop.ctx, ownerKind, ownerId)
      seen.set(key, kept)
      setPhotoNow(kept)
    })
  }

  function remove() {
    void run(async () => {
      await removePhoto(session.shop.ctx, session.actor, ownerKind, ownerId)
      seen.set(key, null)
      setPhotoNow(null)
    })
  }

  return (
    <div className="photo-field" role="group" aria-label={label}>
      <span className="chip-label">{label}</span>
      <div className="photo-row">
        {photo ? <img className="photo-big" src={srcOf(photo)} alt={label} /> : <i className="photo-big none" aria-hidden="true">📷</i>}
        {!disabled && (
          <div className="photo-acts">
            <button type="button" disabled={busy} onClick={() => camera.current?.click()}>{t('Take a photo')}</button>
            <button type="button" disabled={busy} onClick={() => gallery.current?.click()}>{t('Choose from the phone')}</button>
            {photo && <button type="button" className="danger" disabled={busy} onClick={remove}>{t('Remove the photo')}</button>}
          </div>
        )}
      </div>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label={t('Take a photo')} onChange={(e) => { chosen(e.target.files?.[0]); e.target.value = '' }} />
      <input ref={gallery} type="file" accept="image/*" hidden aria-label={t('Choose from the phone')} onChange={(e) => { chosen(e.target.files?.[0]); e.target.value = '' }} />
      <Problem text={error} />
    </div>
  )
}
