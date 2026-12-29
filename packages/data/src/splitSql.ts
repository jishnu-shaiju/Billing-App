/*
 * Cuts a script of several SQL statements into single statements, for
 * platforms that can only run one at a time. It knows about quoted text,
 * comments, and triggers (whose body has semicolons of its own and ends
 * with END).
 */
export function splitSql(script: string): string[] {
  const statements: string[] = []
  let current = ''
  let i = 0
  let inTrigger = false
  const push = () => {
    const statement = current.trim()
    if (statement) statements.push(statement)
    current = ''
    inTrigger = false
  }
  while (i < script.length) {
    const char = script[i]
    const next = script[i + 1]
    if (char === '-' && next === '-') {
      while (i < script.length && script[i] !== '\n') i += 1
      continue
    }
    if (char === '/' && next === '*') {
      const end = script.indexOf('*/', i + 2)
      i = end === -1 ? script.length : end + 2
      current += ' '
      continue
    }
    if (char === "'" || char === '"' || char === '`') {
      let j = i + 1
      while (j < script.length) {
        if (script[j] === char) {
          if (script[j + 1] === char) { j += 2; continue }
          break
        }
        j += 1
      }
      current += script.slice(i, j + 1)
      i = j + 1
      continue
    }
    if (char === ';') {
      if (inTrigger && !/\bEND\s*$/i.test(current)) {
        current += char
        i += 1
        continue
      }
      push()
      i += 1
      continue
    }
    current += char
    i += 1
    if (!inTrigger && /^\s*CREATE\s+(TEMP\s+|TEMPORARY\s+)?TRIGGER\b/i.test(current) && /\bBEGIN\s$/i.test(current)) inTrigger = true
  }
  push()
  return statements
}
