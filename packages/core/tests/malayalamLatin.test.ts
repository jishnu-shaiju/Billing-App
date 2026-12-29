import { describe, expect, it } from 'vitest'
import { malayalamToLatin } from '../src/malayalamLatin'

describe('Malayalam written in English letters', () => {
  it('writes common product names the way they are usually typed', () => {
    expect(malayalamToLatin('മത്തി')).toBe('Matthi')
    expect(malayalamToLatin('പഞ്ചസാര')).toBe('Panchasara')
    expect(malayalamToLatin('പാൽ')).toBe('Pal')
    expect(malayalamToLatin('അരി')).toBe('Ari')
    expect(malayalamToLatin('വെളിച്ചെണ്ണ')).toBe('Velicchenna')
    expect(malayalamToLatin('റെഡ്ബോക്സ്')).toBe('Redboks')
    expect(malayalamToLatin('കോൾഗേറ്റ്')).toBe('Kolgett')
  })
  it('keeps numbers, English letters and signs, and starts each word with a capital', () => {
    expect(malayalamToLatin('മത്തി 1KG')).toBe('Matthi 1KG')
    expect(malayalamToLatin('40-മേരിഗോൾഡ്')).toBe('40-Merigold')
    expect(malayalamToLatin('RICH CREAM')).toBe('RICH CREAM')
    expect(malayalamToLatin('')).toBe('')
  })
})
