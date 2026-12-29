/**
 * Malayalam written in English letters the way people commonly type it ("മത്തി" → "Matthi",
 * "പഞ്ചസാര" → "Panchasara"). Used to suggest an English name for a product whose name was
 * read in Malayalam; the user corrects it. Letters that are not Malayalam are kept as they are.
 */
const CONSONANTS: Record<string, string> = {
  ക: 'k', ഖ: 'kh', ഗ: 'g', ഘ: 'gh', ങ: 'ng', ച: 'ch', ഛ: 'chh', ജ: 'j', ഝ: 'jh', ഞ: 'nj',
  ട: 't', ഠ: 'th', ഡ: 'd', ഢ: 'dh', ണ: 'n', ത: 'th', ഥ: 'th', ദ: 'd', ധ: 'dh', ന: 'n',
  പ: 'p', ഫ: 'f', ബ: 'b', ഭ: 'bh', മ: 'm', യ: 'y', ര: 'r', ല: 'l', വ: 'v', ശ: 'sh', ഷ: 'sh',
  സ: 's', ഹ: 'h', ള: 'l', ഴ: 'zh', റ: 'r',
  // Two joined letters that are said differently from their parts: റ്റ is "tt", ന്റ is "nt".
  '\uE000': 'tt', '\uE001': 'nt',
}
const VOWELS: Record<string, string> = { അ: 'a', ആ: 'a', ഇ: 'i', ഈ: 'ee', ഉ: 'u', ഊ: 'oo', ഋ: 'ru', എ: 'e', ഏ: 'e', ഐ: 'ai', ഒ: 'o', ഓ: 'o', ഔ: 'au' }
const SIGNS: Record<string, string> = { 'ാ': 'a', 'ി': 'i', 'ീ': 'ee', 'ു': 'u', 'ൂ': 'oo', 'ൃ': 'ru', 'െ': 'e', 'േ': 'e', 'ൈ': 'ai', 'ൊ': 'o', 'ോ': 'o', 'ൌ': 'au', 'ൗ': 'au' }
const CHILLU: Record<string, string> = { 'ൺ': 'n', 'ൻ': 'n', 'ർ': 'r', 'ൽ': 'l', 'ൾ': 'l', 'ൿ': 'k' }
const VIRAMA = '\u0D4D'

export function malayalamToLatin(text: string): string {
  const letters = Array.from(String(text ?? '').normalize('NFC').replace(/[\u200B-\u200D]/g, '').replace(/റ്റ/g, '\uE000').replace(/ന്റ/g, '\uE001'))
  let out = ''
  for (let index = 0; index < letters.length; index += 1) {
    const letter = letters[index]
    const next = letters[index + 1]
    if (CONSONANTS[letter]) {
      out += CONSONANTS[letter]
      if (next === VIRAMA) index += 1 // joined to the next letter, or a bare end sound
      else if (next && SIGNS[next]) { out += SIGNS[next]; index += 1 } else out += 'a'
    } else if (VOWELS[letter]) out += VOWELS[letter]
    else if (CHILLU[letter]) out += CHILLU[letter]
    else if (letter === 'ം') out += 'm'
    else if (letter === 'ഃ') out += 'h'
    else if (SIGNS[letter] || letter === VIRAMA) continue
    else out += letter
  }
  return out
    // A doubled sound reads better with its first letter doubled: "thth" → "tth", "chch" → "cch".
    .replace(/njch/g, 'nch').replace(/ngk/g, 'nk')
    .replace(/(th|ch|sh|kh|gh|dh|bh)\1/g, (_whole, pair: string) => pair[0] + pair)
    .replace(/\p{L}+/gu, (word) => (/^[a-z]/.test(word) ? word[0].toUpperCase() + word.slice(1) : word))
}
