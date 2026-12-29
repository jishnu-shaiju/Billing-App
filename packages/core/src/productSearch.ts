/**
 * Product search used on the till and the Products page: name, short name,
 * Malayalam name, item code, barcode and HSN. Malayalam names also match when
 * typed in English letters the way people write Manglish ("thakkali" finds
 * തക്കാളി, "paal" or "pal" finds പാൽ).
 */

const CONSONANTS: Record<string, string> = {
  'ക': 'k', 'ഖ': 'kh', 'ഗ': 'g', 'ഘ': 'gh', 'ങ': 'ng', 'ച': 'ch', 'ഛ': 'chh', 'ജ': 'j', 'ഝ': 'jh', 'ഞ': 'nj',
  'ട': 't', 'ഠ': 'th', 'ഡ': 'd', 'ഢ': 'dh', 'ണ': 'n', 'ത': 'th', 'ഥ': 'th', 'ദ': 'd', 'ധ': 'dh', 'ന': 'n',
  'പ': 'p', 'ഫ': 'ph', 'ബ': 'b', 'ഭ': 'bh', 'മ': 'm', 'യ': 'y', 'ര': 'r', 'റ': 'r', 'ല': 'l', 'ള': 'l',
  'ഴ': 'zh', 'വ': 'v', 'ശ': 'sh', 'ഷ': 'sh', 'സ': 's', 'ഹ': 'h',
}
const VOWELS: Record<string, string> = {
  'അ': 'a', 'ആ': 'aa', 'ഇ': 'i', 'ഈ': 'ee', 'ഉ': 'u', 'ഊ': 'oo', 'ഋ': 'ru', 'എ': 'e', 'ഏ': 'e', 'ഐ': 'ai', 'ഒ': 'o', 'ഓ': 'o', 'ഔ': 'au',
}
const SIGNS: Record<string, string> = {
  'ാ': 'aa', 'ി': 'i', 'ീ': 'ee', 'ു': 'u', 'ൂ': 'oo', 'ൃ': 'ru', 'െ': 'e', 'േ': 'e', 'ൈ': 'ai', 'ൊ': 'o', 'ോ': 'o', 'ൌ': 'au', 'ൗ': 'au',
}
const OTHERS: Record<string, string> = { 'ൺ': 'n', 'ൻ': 'n', 'ർ': 'r', 'ൽ': 'l', 'ൾ': 'l', 'ൿ': 'k', 'ം': 'm', 'ഃ': 'h' }
const VIRAMA = '്'

/** Malayalam script written in English letters (a simple, loose spelling; other text is kept). */
export function romanizeMalayalam(text: string): string {
  let out = ''
  const chars = Array.from(text)
  for (let i = 0; i < chars.length; i++) {
    const char = chars[i]
    const consonant = CONSONANTS[char]
    if (consonant) {
      const next = chars[i + 1]
      if (next === VIRAMA) { out += consonant; i++ }
      else if (next && SIGNS[next]) { out += consonant + SIGNS[next]; i++ }
      else out += `${consonant}a`
      continue
    }
    out += VOWELS[char] ?? OTHERS[char] ?? SIGNS[char] ?? (char === VIRAMA ? '' : char)
  }
  return out
}

/**
 * A loose spelling key so different Manglish spellings meet: "thakkaali",
 * "thakkali" and "takali" all become "takali".
 */
export function looseKey(text: string): string {
  return romanizeMalayalam(String(text ?? '').toLowerCase())
    .replace(/[^a-z0-9]/g, '')
    .replace(/zh/g, 'l')
    .replace(/([kgcjtdpb])h/g, '$1')
    .replace(/sh/g, 's')
    .replace(/w/g, 'v')
    .replace(/ph|f/g, 'p')
    .replace(/q/g, 'k')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/(.)\1+/g, '$1')
}

export interface SearchableProduct {
  name: string
  short_name?: string | null
  name_ml?: string | null
  itemcode?: string | null
  barcode?: string | null
  hsn?: string | null
}

/** How well the product matches: 0 = not at all; higher is better (exact code > starts with > contains > sounds like). */
export function productMatchScore(product: SearchableProduct, query: string): number {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return 1
  const code = (value: unknown) => String(value ?? '').toLowerCase()
  if (code(product.barcode) === q || code(product.itemcode) === q) return 100
  const texts = [product.name, product.short_name, product.name_ml].map(code)
  if (texts.some((text) => text.startsWith(q))) return 60
  if (texts.some((text) => text.includes(q))) return 40
  if ([product.barcode, product.itemcode, product.hsn].map(code).some((text) => text.includes(q))) return 30
  // Every word of the query somewhere in the name ("milk 500" finds "MILK-ASSA-500").
  const words = q.split(/\s+/).filter(Boolean)
  const all = texts.join(' ')
  if (words.length > 1 && words.every((word) => all.includes(word))) return 25
  const key = looseKey(q)
  if (key.length >= 2 && [product.name_ml, product.name, product.short_name].some((text) => text && looseKey(text).includes(key))) return 15
  return 0
}

export const productMatches = (product: SearchableProduct, query: string) => productMatchScore(product, query) > 0

/** The products matching the query, best matches first (keeps the list order among equals). */
export function searchProductList<T extends SearchableProduct>(products: T[], query: string): T[] {
  if (!String(query ?? '').trim()) return products
  return products
    .map((product, index) => ({ product, index, score: productMatchScore(product, query) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((row) => row.product)
}
