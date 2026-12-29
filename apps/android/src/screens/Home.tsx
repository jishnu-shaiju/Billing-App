import { useEffect, useState } from 'react'
import { countProducts, getSettings, type SignedInUser } from '@shop/data'
import { LanguageSwitch, useLang } from '../lang'
import type { Shop } from '../platform/boot'

/** A placeholder home: proves the app reads its data. The real home screen comes with billing. */
export function Home({ shop, user, onSignOut }: { shop: Shop; user: SignedInUser; onSignOut: () => void }) {
  const { t } = useLang()
  const [storeName, setStoreName] = useState('')
  const [products, setProducts] = useState<number | null>(null)

  useEffect(() => {
    let live = true
    void (async () => {
      const [settings, counts] = await Promise.all([getSettings(shop.ctx), countProducts(shop.ctx)])
      if (!live) return
      setStoreName(settings.storeName)
      setProducts(counts.all)
    })()
    return () => {
      live = false
    }
  }, [shop])

  return (
    <main className="page narrow">
      <LanguageSwitch />
      <h1>{storeName || t('Shop Billing')}</h1>
      <p>{t('Signed in as {name}', { name: user.fullName })}</p>
      <p className="tile">{t('Products')}: <strong>{products ?? '…'}</strong></p>
      <p className="hint">{t('This is the first build of the app. Billing, products and backup come next.')}</p>
      <p className="hint">SQLite {shop.sqliteVersion} · {shop.ctx.device.name} · {shop.ctx.device.billLetter}</p>
      <button type="button" onClick={onSignOut}>{t('Sign out')}</button>
    </main>
  )
}
