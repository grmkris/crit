export interface RichQueryOption {
  readonly value: string
  readonly label?: string | undefined
  readonly meta?: string | undefined
  readonly thumbUrl?: string | undefined
  readonly aliases?: ReadonlyArray<string> | undefined
}

export interface RichQueryField {
  readonly key: string
  readonly label?: string | undefined
  readonly description?: string | undefined
  readonly badge?: string | undefined
  readonly tone?: string | undefined
  readonly allowFreeValue?: boolean | undefined
  readonly aliases?: ReadonlyArray<string> | undefined
  readonly options?: ReadonlyArray<RichQueryOption> | undefined
  readonly validate?: ((value: string) => boolean) | undefined
}

export interface RichQuerySchema {
  readonly fields: ReadonlyArray<RichQueryField>
  readonly unknownKeyMode?: 'text' | 'invalid' | undefined
  readonly combinators?: ReadonlyArray<string> | undefined
}

export type RichQueryFilterToken = Readonly<{
  kind: 'filter'
  raw: string
  start: number
  end: number
  negated: boolean
  operatorStart: number | null
  operatorEnd: number | null
  key: string
  keyLower: string
  knownKey: boolean
  keyStart: number
  keyEnd: number
  colonIndex: number
  valueStart: number
  valueEnd: number
  innerStart: number
  innerEnd: number
  value: string
  quoted: boolean
  quoteChar: string
  isClosed: boolean
  valid: boolean
}>

export type RichQueryToken =
  | Readonly<{ kind: 'whitespace'; raw: string; start: number; end: number }>
  | Readonly<{ kind: 'delimiter'; role: 'open' | 'close'; raw: string; start: number; end: number }>
  | Readonly<{ kind: 'combinator'; raw: string; start: number; end: number }>
  | Readonly<{
      kind: 'text'
      raw: string
      start: number
      end: number
      negated: boolean
      operatorStart: number | null
      operatorEnd: number | null
    }>
  | RichQueryFilterToken

interface RichQueryFilter {
  readonly key: string
  readonly value: string
  readonly rawValue: string
  readonly negated: boolean
  readonly valid: boolean
}

export interface ParsedRichQuery {
  readonly raw: string
  readonly tokens: ReadonlyArray<RichQueryToken>
  readonly filters: ReadonlyArray<RichQueryFilter>
  readonly freeText: string
  readonly invalid: ReadonlyArray<RichQueryFilterToken>
}

interface IndexedSchema {
  readonly fields: ReadonlyArray<RichQueryField>
  readonly byKey: ReadonlyMap<string, RichQueryField>
  readonly unknownKeyMode: 'text' | 'invalid'
  readonly combinators: ReadonlySet<string>
}

const URL_SCHEMES = new Set(['http', 'https', 'mailto', 'ftp', 'tel', 'file'])
const DEFAULT_COMBINATORS: ReadonlyArray<string> = ['OR']

export const foldText = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()

export const indexRichQuerySchema = (schema: RichQuerySchema): IndexedSchema => {
  const byKey = new Map<string, RichQueryField>()
  for (const field of schema.fields) byKey.set(field.key.toLowerCase(), field)
  return {
    fields: schema.fields,
    byKey,
    unknownKeyMode: schema.unknownKeyMode ?? 'text',
    combinators: new Set(schema.combinators ?? DEFAULT_COMBINATORS),
  }
}

const optionMatchesFolded = (opt: RichQueryOption, folded: string): boolean =>
  foldText(opt.value) === folded ||
  (opt.label !== undefined && foldText(opt.label) === folded) ||
  (opt.aliases?.some((alias) => foldText(alias) === folded) ?? false)

const validateRichFieldValue = (field: RichQueryField | undefined, value: string): boolean => {
  if (field === undefined) return false
  const trimmed = value.trim()
  if (trimmed === '') return true
  if (field.validate !== undefined) return field.validate(trimmed)
  if (field.allowFreeValue === true || field.options === undefined || field.options.length === 0) return true
  const folded = foldText(trimmed)
  return field.options.some((opt) => optionMatchesFolded(opt, folded))
}

const resolveCanonicalRichValue = (field: RichQueryField | undefined, rawValue: string): string => {
  if (field?.options === undefined) return rawValue
  const folded = foldText(rawValue)
  const hit = field.options.find((opt) => optionMatchesFolded(opt, folded))
  return hit !== undefined ? hit.value : rawValue
}

const isWhitespace = (ch: string | undefined): boolean => ch !== undefined && /\s/u.test(ch)
const isBoundary = (ch: string | undefined): boolean => ch === undefined || /\s/u.test(ch) || ch === '(' || ch === ')'

const readFilterValue = (input: string, start: number) => {
  const len = input.length
  let i = start
  const ch = input[i]
  if (ch === '"' || ch === "'") {
    const innerStart = i + 1
    i = innerStart
    while (i < len && input[i] !== ch) i += 1
    const innerEnd = i
    const isClosed = i < len && input[i] === ch
    if (isClosed) i += 1
    return { end: i, quoted: true, quoteChar: ch, isClosed, innerStart, innerEnd }
  }
  while (i < len && !isBoundary(input[i])) i += 1
  return { end: i, quoted: false, quoteChar: '', isClosed: true, innerStart: start, innerEnd: i }
}

const tryReadFilterToken = (input: string, tokenStart: number, schema: IndexedSchema): RichQueryFilterToken | null => {
  const remaining = input.slice(tokenStart)
  const negated = remaining.startsWith('-') && remaining.length > 1 && !isWhitespace(remaining[1])
  const afterOp = negated ? remaining.slice(1) : remaining
  const keyMatch = /^([a-zA-Z][a-zA-Z0-9_-]*):/u.exec(afterOp)
  const candidateKey = keyMatch?.[1]
  if (candidateKey === undefined) return null

  const candidateLower = candidateKey.toLowerCase()
  const isUrl = URL_SCHEMES.has(candidateLower) && afterOp.slice(candidateKey.length + 1).startsWith('//')
  const isKnownKey = schema.byKey.has(candidateLower)
  if (isUrl || (!isKnownKey && schema.unknownKeyMode !== 'invalid')) return null

  const keyStart = tokenStart + (negated ? 1 : 0)
  const colonIndex = keyStart + candidateKey.length
  const valueStart = colonIndex + 1
  const val = readFilterValue(input, valueStart)
  const field = schema.byKey.get(candidateLower)
  const innerValue = input.slice(val.innerStart, val.innerEnd)

  return {
    kind: 'filter',
    raw: input.slice(tokenStart, val.end),
    start: tokenStart,
    end: val.end,
    negated,
    operatorStart: negated ? tokenStart : null,
    operatorEnd: negated ? tokenStart + 1 : null,
    key: field?.key ?? candidateKey,
    keyLower: candidateLower,
    knownKey: isKnownKey,
    keyStart,
    keyEnd: colonIndex + 1,
    colonIndex,
    valueStart,
    valueEnd: val.end,
    innerStart: val.innerStart,
    innerEnd: val.innerEnd,
    value: innerValue,
    quoted: val.quoted,
    quoteChar: val.quoteChar,
    isClosed: val.isClosed,
    valid: isKnownKey ? validateRichFieldValue(field, innerValue) : false,
  }
}

const readWordToken = (input: string, tokenStart: number, schema: IndexedSchema): RichQueryToken => {
  let end = tokenStart
  while (end < input.length && !isBoundary(input[end])) end += 1
  const raw = input.slice(tokenStart, end)
  if (schema.combinators.has(raw)) return { kind: 'combinator', raw, start: tokenStart, end }
  const negated = raw.startsWith('-')
  return {
    kind: 'text',
    raw,
    start: tokenStart,
    end,
    negated,
    operatorStart: negated ? tokenStart : null,
    operatorEnd: negated ? tokenStart + 1 : null,
  }
}

export const tokenizeRichQuery = (input: string, rawSchema: RichQuerySchema): ReadonlyArray<RichQueryToken> => {
  const schema = indexRichQuerySchema(rawSchema)
  const tokens: Array<RichQueryToken> = []
  let i = 0

  while (i < input.length) {
    const ch = input[i]
    if (isWhitespace(ch)) {
      const start = i
      while (i < input.length && isWhitespace(input[i])) i += 1
      tokens.push({ kind: 'whitespace', raw: input.slice(start, i), start, end: i })
      continue
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ kind: 'delimiter', role: ch === '(' ? 'open' : 'close', raw: ch, start: i, end: i + 1 })
      i += 1
      continue
    }
    const filterTok = tryReadFilterToken(input, i, schema)
    const tok = filterTok ?? readWordToken(input, i, schema)
    tokens.push(tok)
    i = tok.end
  }

  return tokens
}

export const parseRichQuery = (input: string, rawSchema: RichQuerySchema): ParsedRichQuery => {
  const schema = indexRichQuerySchema(rawSchema)
  const tokens = tokenizeRichQuery(input, rawSchema)
  const filters: Array<RichQueryFilter> = []
  const freeParts: Array<string> = []
  const invalid: Array<RichQueryFilterToken> = []

  for (const tok of tokens) {
    if (tok.kind === 'text') {
      freeParts.push(tok.raw)
    } else if (tok.kind === 'filter') {
      if (!tok.knownKey) {
        invalid.push(tok)
      } else if (tok.value.trim() !== '') {
        const canonical = resolveCanonicalRichValue(schema.byKey.get(tok.keyLower), tok.value)
        filters.push({ key: tok.key, value: canonical, rawValue: tok.value, negated: tok.negated, valid: tok.valid })
        if (!tok.valid) invalid.push(tok)
      }
    }
  }

  return { raw: input, tokens, filters, freeText: freeParts.join(' ').trim(), invalid }
}
