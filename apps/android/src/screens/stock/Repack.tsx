import { useState, type FormEvent } from 'react'
import { expectedPacks, repackMath } from '@shop/core/repack'
import { listRepacks, listStockTable, saveRepack, undoRepack, type RepackRecord, type StockLine } from '@shop/data'
import { useLang } from '../../lang'
import { NumberInput, Problem, qty, rupees, Screen, shortTime, toNumber, useAction, useLoad } from '../../ui'
import type { Session } from '../Main'
import { ProductPicker } from './bits'

/** Repack: split bulk stock into packs sold as another product. */
export function Repack({ session, onBack }: { session: Session; onBack: () => void }) {
  const { t } = useLang()
  const { shop, actor } = session
  const [source, setSource] = useState<StockLine | null>(null)
  const [target, setTarget] = useState<StockLine | null>(null)
  const [used, setUsed] = useState('')
  const [packs, setPacks] = useState('')
  const [perPack, setPerPack] = useState('')
  const [updateCost, setUpdateCost] = useState(true)
  const [turn, setTurn] = useState(0)
  const [done, setDone] = useState('')
  const { busy, error, run } = useAction()
  const recent = useLoad(() => listRepacks(shop.ctx, 20), [shop, turn])

  const size = perPack.trim() === '' ? null : toNumber(perPack)
  const math = source && target && toNumber(used) > 0 && toNumber(packs) > 0
    ? repackMath({ sourceQty: toNumber(used), packsMade: toNumber(packs), perPack: size, sourceCost: source.purchasePrice, targetCost: target.purchasePrice, targetStock: target.stock })
    : null
  const fits = source && size && toNumber(used) > 0 ? expectedPacks(toNumber(used), size) : null

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const saved = await saveRepack(shop.ctx, actor, { sourceId: source?.productId ?? '', targetId: target?.productId ?? '', sourceQty: toNumber(used), packsMade: toNumber(packs), perPack: size, updateCost })
      setDone(t('Repacked: {packs} packs of {name}.', { packs: qty(saved.packsMade), name: saved.targetName }))
      setSource(null); setTarget(null); setUsed(''); setPacks(''); setPerPack('')
      setTurn((n) => n + 1)
    })
  }

  /** Fills the form with a repack done before; the stock shown is today's. */
  const sameAgain = (repack: RepackRecord) => void run(async () => {
    const find = async (productId: string) => (await listStockTable(shop.ctx, { productId }))[0] ?? null
    const [bulk, pack] = [await find(repack.sourceId), await find(repack.targetId)]
    if (!bulk || !pack) throw new Error('A product of that repack no longer exists.')
    setSource(bulk); setTarget(pack); setUsed(String(repack.sourceQty)); setPacks(String(repack.packsMade)); setPerPack(repack.perPack === null ? '' : String(repack.perPack))
    setDone('')
  })

  function undo(repack: RepackRecord) {
    if (!window.confirm(t('Undo this repack? {packs} packs leave the stock and {used} {unit} of {name} come back.', { packs: qty(repack.packsMade), used: qty(repack.sourceQty), unit: repack.sourceUnit, name: repack.sourceName }))) return
    void run(async () => {
      await undoRepack(shop.ctx, actor, repack.id)
      setDone(t('The repack was undone.'))
      setTurn((n) => n + 1)
    })
  }

  return (
    <Screen title={t('Repack')} onBack={onBack}>
      {done && <p className="paid" role="status">{done}</p>}
      <form onSubmit={submit}>
        <ProductPicker session={session} label={t('Bulk product (used up)')} chosen={source} onChoose={setSource} />
        <ProductPicker session={session} label={t('Pack product (made)')} chosen={target} onChoose={setTarget} />
        <div className="pair">
          <NumberInput label={source ? t('Bulk used ({unit})', { unit: source.unit }) : t('Bulk used')} value={used} onChange={setUsed} />
          <NumberInput label={t('Packs made')} value={packs} onChange={setPacks} />
        </div>
        <NumberInput label={source ? t('One pack holds ({unit}, optional)', { unit: source.unit }) : t('One pack holds (optional)')} value={perPack} onChange={setPerPack} />
        {fits !== null && <p className="hint">{t('That much fills {packs} packs.', { packs: fits })}</p>}
        {math && (
          <dl className="sums">
            {size !== null && <div className="sum-row"><dt>{t('Loss')}</dt><dd>{qty(math.lossQty)} {source?.unit} ({math.lossPercent}%)</dd></div>}
            <div className="sum-row"><dt>{t('Cost of one pack')}</dt><dd>{rupees(math.costPerPack)}</dd></div>
            {updateCost && math.costPerPack > 0 && <div className="sum-row"><dt>{t('New purchase price of the pack')}</dt><dd>{rupees(math.newTargetCost)}</dd></div>}
          </dl>
        )}
        <label className="check"><input type="checkbox" checked={updateCost} onChange={(e) => setUpdateCost(e.target.checked)} /><span>{t('Set the purchase price of the pack from this')}</span></label>
        <Problem text={error} />
        <button className="primary" type="submit" disabled={busy || !source || !target}>{t('Save the repack')}</button>
      </form>
      <Problem text={recent.error} />
      {(recent.value?.length ?? 0) > 0 && (
        <section>
          <h2>{t('Earlier repacks')}</h2>
          <div className="list">
            {recent.value?.map((repack) => (
              <div key={repack.id} className={`row plain${repack.undoneAt ? ' off' : ''}`}>
                <span>
                  <strong>{repack.sourceName} → {repack.targetName}</strong>
                  <small>{qty(repack.sourceQty)} {repack.sourceUnit} → {qty(repack.packsMade)} {repack.targetUnit} · {t('Loss')} {qty(repack.lossQty)} · {rupees(repack.costPerPack)}</small>
                  <small>{shortTime(repack.at)}{repack.userName ? ` · ${repack.userName}` : ''}{repack.undoneAt ? ` · ${t('Undone')}` : ''}</small>
                </span>
                <span className="right">
                  <button type="button" className="chip" disabled={busy} onClick={() => sameAgain(repack)}>{t('Same again')}</button>
                  {!repack.undoneAt && <button type="button" className="chip danger" disabled={busy} onClick={() => undo(repack)}>{t('Undo')}</button>}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </Screen>
  )
}
