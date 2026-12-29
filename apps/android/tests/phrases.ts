import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** Every source file under a folder. */
export function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) sourceFiles(path, out)
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(path)
  }
  return out
}

const unquote = (literal: string): string => literal.slice(1, -1).replace(/\\(['"\\])/g, '$1')

/** The English phrases a file shows: t('…') calls, and sentences given to ShopError / Error (they are shown through t as well). */
export function phrasesIn(source: string): string[] {
  const found: string[] = []
  const patterns = [
    /\bt\(\s*('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")/g,
    /new (?:Shop)?Error\(\s*('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")/g,
    /\? '((?:[^'\\\n]|\\.)*… \{percent\}%)' : '((?:[^'\\\n]|\\.)*… \{percent\}%)'/g,
  ]
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      for (const group of match.slice(1)) if (group) found.push(group.startsWith("'") || group.startsWith('"') ? unquote(group) : group)
    }
  }
  return found
}
