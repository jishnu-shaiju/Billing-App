/**
 * GSTIN (Indian GST number) checks, used by Settings and by the main process
 * before the number is saved and printed on every bill.
 *
 * Layout: 2-digit state code, 10-character PAN, entity number, 'Z', check character.
 */

const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'

export const GST_STATES: Readonly<Record<string, string>> = {
  '01': 'Jammu & Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '25': 'Daman & Diu',
  '26': 'Dadra & Nagar Haveli and Daman & Diu',
  '27': 'Maharashtra',
  '28': 'Andhra Pradesh (old)',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
  '99': 'Centre Jurisdiction',
}

/** Upper case, with spaces and dashes removed. */
export function normalizeGstin(value: unknown): string {
  return String(value ?? '').toUpperCase().replace(/[\s-]/g, '')
}

/** The check character a GSTIN's first 14 characters should end with. */
export function gstinCheckChar(first14: string): string {
  let sum = 0
  for (let i = 0; i < 14; i++) {
    const value = CHARS.indexOf(first14[i])
    if (value < 0) return ''
    const product = value * (i % 2 === 0 ? 1 : 2)
    sum += Math.floor(product / 36) + (product % 36)
  }
  return CHARS[(36 - (sum % 36)) % 36]
}

/** Null when the GSTIN is valid (or empty: it is optional), otherwise what is wrong. */
export function gstinError(value: unknown): string | null {
  const gstin = normalizeGstin(value)
  if (!gstin) return null
  if (gstin.length !== 15) return `A GST number has 15 characters (this has ${gstin.length}).`
  if (!GSTIN_PATTERN.test(gstin)) return 'This does not look like a GST number, e.g. 32ABCDE1234F1Z5.'
  if (!GST_STATES[gstin.slice(0, 2)]) return `${gstin.slice(0, 2)} is not a GST state code.`
  if (gstinCheckChar(gstin.slice(0, 14)) !== gstin[14]) return 'One of the characters is wrong (the last character does not match). Check it against your GST certificate.'
  return null
}

/** The state a GSTIN belongs to, from its first two digits. */
export function gstinState(value: unknown): { code: string; name: string } | null {
  const code = normalizeGstin(value).slice(0, 2)
  return GST_STATES[code] ? { code, name: GST_STATES[code] } : null
}
