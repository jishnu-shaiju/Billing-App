import type { XlsxSheet } from './xlsx'

/*
 * The GST filing pack: what the shop's accountant needs to file GSTR-1 and
 * GSTR-3B for a period, as one Excel workbook. Sheets follow the layout of
 * the GST offline tool (b2b, b2cs, cdnr, hsn, docs) plus a 3B summary; the
 * accountant checks them and enters them on the portal. Sales are CGST +
 * SGST; a bill to a GSTIN of another state is IGST, as recorded on the bill.
 */

export interface GstPack {
  from: string
  to: string
  shopName: string
  gstin: string
  b2b: Array<{ gstin: string; name: string; invoiceNumber: string; date: string; invoiceValue: number; placeOfSupply: string; rate: number; taxable: number; cgst: number; sgst: number; igst: number }>
  /** Sales to customers without a GSTIN, net of their returns, per rate. */
  b2cs: Array<{ rate: number; taxable: number; cgst: number; sgst: number; igst: number }>
  cdnr: Array<{ gstin: string; name: string; noteNumber: string; date: string; invoiceNumber: string; noteValue: number; placeOfSupply: string; rate: number; taxable: number; cgst: number; sgst: number; igst: number }>
  hsn: Array<{ hsn: string; description: string; unit: string; quantity: number; rate: number; totalValue: number; taxable: number; cgst: number; sgst: number; igst: number }>
  docs: Array<{ kind: string; from: string; to: string; total: number; cancelled: number }>
  /** GSTR-3B table 3.1: outward taxable supplies (rate above 0) and nil-rated ones, net of credit notes. */
  summary: { taxable: number; cgst: number; sgst: number; igst: number; nilRated: number; byRate: Array<{ rate: number; taxable: number; cgst: number; sgst: number; igst: number }> }
}

const money = (label: string) => ({ label, money: true })

/** The workbook's sheets. */
export function gstPackSheets(pack: GstPack): XlsxSheet[] {
  const head = [`${pack.shopName}${pack.gstin ? ` · GSTIN ${pack.gstin}` : ''}`, `GST filing pack: ${pack.from} to ${pack.to}`]
  const sum = (rows: Array<Record<string, unknown>>, key: string) => Math.round(rows.reduce((total, row) => total + (Number(row[key]) || 0), 0) * 100) / 100
  return [
    {
      name: '3B summary',
      title: [...head, 'GSTR-3B 3.1: outward supplies, net of credit notes. Check with your accountant before filing.'],
      columns: [{ label: 'Supply' }, money('Taxable value'), money('Integrated tax'), money('Central tax'), money('State/UT tax'), money('Cess')],
      rows: [
        ['(a) Outward taxable supplies (other than zero rated, nil rated and exempted)', pack.summary.taxable, pack.summary.igst, pack.summary.cgst, pack.summary.sgst, 0],
        ['(c) Other outward supplies (nil rated, exempted)', pack.summary.nilRated, 0, 0, 0, 0],
        [],
        ['By rate'],
        ...pack.summary.byRate.map((row) => [`${row.rate}%`, row.taxable, row.igst, row.cgst, row.sgst, 0]),
      ],
    },
    {
      name: 'b2b',
      title: head,
      columns: [{ label: 'GSTIN/UIN of Recipient' }, { label: 'Receiver Name' }, { label: 'Invoice Number' }, { label: 'Invoice date' }, money('Invoice Value'), { label: 'Place Of Supply' }, { label: 'Reverse Charge' }, { label: 'Invoice Type' }, { label: 'Rate' }, money('Taxable Value'), money('Integrated Tax'), money('Central Tax'), money('State/UT Tax'), money('Cess Amount')],
      rows: pack.b2b.map((row) => [row.gstin, row.name, row.invoiceNumber, row.date, row.invoiceValue, row.placeOfSupply, 'N', 'Regular B2B', row.rate, row.taxable, row.igst, row.cgst, row.sgst, 0]),
      totals: pack.b2b.length ? ['Total', '', `${new Set(pack.b2b.map((row) => row.invoiceNumber)).size} invoices`, '', null, '', '', '', '', sum(pack.b2b, 'taxable'), sum(pack.b2b, 'igst'), sum(pack.b2b, 'cgst'), sum(pack.b2b, 'sgst'), 0] : undefined,
    },
    {
      name: 'b2cs',
      title: head,
      columns: [{ label: 'Type' }, { label: 'Place Of Supply' }, { label: 'Rate' }, money('Taxable Value'), money('Integrated Tax'), money('Central Tax'), money('State/UT Tax'), money('Cess Amount')],
      rows: pack.b2cs.map((row) => ['OE', 'Intra-state', row.rate, row.taxable, row.igst, row.cgst, row.sgst, 0]),
      totals: pack.b2cs.length ? ['Total', '', '', sum(pack.b2cs, 'taxable'), sum(pack.b2cs, 'igst'), sum(pack.b2cs, 'cgst'), sum(pack.b2cs, 'sgst'), 0] : undefined,
    },
    {
      name: 'cdnr',
      title: head,
      columns: [{ label: 'GSTIN/UIN of Recipient' }, { label: 'Receiver Name' }, { label: 'Note Number' }, { label: 'Note Date' }, { label: 'Note Type' }, { label: 'Original Invoice' }, { label: 'Place Of Supply' }, money('Note Value'), { label: 'Rate' }, money('Taxable Value'), money('Integrated Tax'), money('Central Tax'), money('State/UT Tax')],
      rows: pack.cdnr.map((row) => [row.gstin, row.name, row.noteNumber, row.date, 'C', row.invoiceNumber, row.placeOfSupply, row.noteValue, row.rate, row.taxable, row.igst, row.cgst, row.sgst]),
      totals: pack.cdnr.length ? ['Total', '', '', '', '', '', '', null, '', sum(pack.cdnr, 'taxable'), sum(pack.cdnr, 'igst'), sum(pack.cdnr, 'cgst'), sum(pack.cdnr, 'sgst')] : undefined,
    },
    {
      name: 'hsn',
      title: head,
      columns: [{ label: 'HSN' }, { label: 'Description' }, { label: 'UQC' }, { label: 'Total Quantity' }, money('Total Value'), { label: 'Rate' }, money('Taxable Value'), money('Integrated Tax Amount'), money('Central Tax Amount'), money('State/UT Tax Amount')],
      rows: pack.hsn.map((row) => [row.hsn || '(no HSN)', row.description, row.unit, row.quantity, row.totalValue, row.rate, row.taxable, row.igst, row.cgst, row.sgst]),
      totals: pack.hsn.length ? ['Total', '', '', null, sum(pack.hsn, 'totalValue'), '', sum(pack.hsn, 'taxable'), sum(pack.hsn, 'igst'), sum(pack.hsn, 'cgst'), sum(pack.hsn, 'sgst')] : undefined,
    },
    {
      name: 'docs',
      title: head,
      columns: [{ label: 'Nature of Document' }, { label: 'Sr. No. From' }, { label: 'Sr. No. To' }, { label: 'Total Number' }, { label: 'Cancelled' }],
      rows: pack.docs.map((row) => [row.kind, row.from, row.to, row.total, row.cancelled]),
    },
  ]
}
