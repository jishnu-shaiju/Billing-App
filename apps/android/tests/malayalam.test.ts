import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { translate } from '@shop/core/i18n'
import { APP_ML } from '../src/ml'
import { phrasesIn, sourceFiles } from './phrases'

const root = join(__dirname, '..')
const inMalayalam = (phrase: string) => Boolean(APP_ML[phrase]) || translate('ml', phrase) !== phrase
// Shown as they are in both languages.
const SAME = new Set(['UPI', 'GST %', 'OK'])

describe('Malayalam', () => {
  it('has every phrase the screens show', () => {
    const phrases = new Set<string>()
    for (const file of sourceFiles(join(root, 'src'))) for (const phrase of phrasesIn(readFileSync(file, 'utf8'))) phrases.add(phrase)
    expect(phrases.size).toBeGreaterThan(200)
    const missing = [...phrases].filter((phrase) => !SAME.has(phrase) && !inMalayalam(phrase)).sort()
    expect(missing).toEqual([])
  })

  it('has every sentence the data layer can show', () => {
    const phrases = new Set<string>()
    for (const file of sourceFiles(join(root, '../../packages/data/src'))) {
      if (/import[\\/]vyapar/.test(file)) continue
      for (const match of readFileSync(file, 'utf8').matchAll(/new ShopError\(\s*('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")/g)) phrases.add(match[1].slice(1, -1).replace(/\\(['"\\])/g, '$1'))
    }
    const missing = [...phrases].filter((phrase) => !inMalayalam(phrase)).sort()
    expect(missing).toEqual([])
  })

  it('keeps every {placeholder} in the translation', () => {
    const broken = Object.entries(APP_ML).filter(([english, malayalam]) => {
      const names = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')
      return names(english) !== names(malayalam)
    }).map(([english]) => english)
    expect(broken).toEqual([])
  })
})
