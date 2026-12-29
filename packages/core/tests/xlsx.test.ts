import { describe, expect, it } from 'vitest'
import { buildXlsx } from '../src/xlsx'

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

describe('xlsx writer', () => {
  it('writes a zip with a workbook, styles and one sheet per table; names are made safe and unique', () => {
    const bytes = buildXlsx([
      { name: 'Sales: Dec/1', columns: [{ label: 'Product' }, { label: 'Sales', money: true }], rows: [['Apple & <Pear>', 12.5]], totals: ['Total', 12.5] },
      { name: 'Sales: Dec/1', columns: [{ label: 'X' }], rows: [] },
    ])
    expect(text(bytes.slice(0, 2))).toBe('PK')
    const all = text(bytes)
    expect(all).toContain('xl/worksheets/sheet2.xml')
    expect(all).toContain('name="Sales  Dec 1"')
    expect(all).toContain('name="Sales  Dec 1 (2)"')
    expect(all).toContain('Apple &amp; &lt;Pear&gt;')
    expect(all).toContain('<v>12.5</v>')
  })

  it('never writes a formula, and refuses an empty workbook', () => {
    const all = text(buildXlsx([{ name: 'A', columns: [{ label: 'X' }], rows: [['=HYPERLINK("http://x")']] }]))
    expect(all).not.toContain('<f>')
    expect(all).toContain('t="inlineStr"')
    expect(() => buildXlsx([])).toThrow(/Nothing to export/)
  })
})
