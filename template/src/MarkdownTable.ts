/** Pipe tables shared by the Worker and compose preview. Cells still use each view's inline renderer. */
type Alignment = 'left' | 'center' | 'right' | undefined

export interface MarkdownTable {
  readonly header: ReadonlyArray<string>
  readonly alignments: ReadonlyArray<Alignment>
  readonly rows: ReadonlyArray<ReadonlyArray<string>>
  readonly next: number
}

const cellsOf = (raw: string): Array<string> => {
  const line = raw.trim()
  const cells: Array<string> = []
  let cell = ''
  for (let i = line.startsWith('|') ? 1 : 0; i < line.length; i++) {
    const char = line[i]
    if (char === '\\' && (line[i + 1] === '|' || line[i + 1] === '\\')) {
      cell += line[++i]
    } else if (char === '|') {
      cells.push(cell.trim())
      cell = ''
    } else {
      cell += char
    }
  }
  if (cell !== '') cells.push(cell.trim())
  return cells
}

const alignmentOf = (delimiter: string): Alignment => {
  if (delimiter.startsWith(':')) return delimiter.endsWith(':') ? 'center' : 'left'
  return delimiter.endsWith(':') ? 'right' : undefined
}

export const tableHeaderAt = (lines: ReadonlyArray<string>, start: number) => {
  const line = lines[start] ?? ''
  const separator = lines[start + 1] ?? ''
  if (!line.includes('|') || !separator.includes('|') || !/^[\s:|-]+$/u.test(separator)) return undefined
  const delimiters = cellsOf(separator)
  if (delimiters.length === 0 || !delimiters.every((cell) => /^:?-+:?$/u.test(cell))) return undefined
  const header = cellsOf(line)
  if (header.length !== delimiters.length) return undefined
  return { header, alignments: delimiters.map(alignmentOf) }
}

export const isBlockStart = (line: string): boolean => /^(?:```|#{1,4}\s|\s*[-*]\s+|\s*>\s?)/u.test(line)

export const tableAt = (lines: ReadonlyArray<string>, start: number): MarkdownTable | undefined => {
  const head = tableHeaderAt(lines, start)
  if (head === undefined) return undefined
  const rows: Array<Array<string>> = []
  let next = start + 2
  while (next < lines.length) {
    const line = lines[next] ?? ''
    if (!line.includes('|') || isBlockStart(line)) break
    rows.push(cellsOf(line).slice(0, head.header.length))
    next += 1
  }
  return { ...head, rows, next }
}
