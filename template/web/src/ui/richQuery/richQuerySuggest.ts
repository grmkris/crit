import {
  type RichQueryField,
  type RichQueryFilterToken,
  type RichQueryOption,
  type RichQuerySchema,
  type RichQueryToken,
  foldText,
  indexRichQuerySchema,
  tokenizeRichQuery,
} from './richQueryCore.ts'

export type RichQueryCaretContext =
  | Readonly<{
      mode: 'key'
      query: string
      negated: boolean
      replaceStart: number
      replaceEnd: number
      caretPos: number
      token?: RichQueryToken | undefined
      tokens: ReadonlyArray<RichQueryToken>
    }>
  | Readonly<{
      mode: 'value'
      key: string
      keyLower: string
      query: string
      quoted: boolean
      quoteChar: string
      negated: boolean
      replaceStart: number
      replaceEnd: number
      caretPos: number
      token: RichQueryFilterToken
      tokens: ReadonlyArray<RichQueryToken>
    }>

export type RichQuerySuggestion =
  | Readonly<{
      kind: 'key'
      key: string
      label: string
      description: string
      badge: string | null
      tone: string
      insertText: string
    }>
  | Readonly<{
      kind: 'value'
      key: string
      value: string
      label: string
      meta: string
      thumbUrl: string | null
      tone: string
      insertText: string
    }>

const findActiveToken = (tokens: ReadonlyArray<RichQueryToken>, pos: number): RichQueryToken | undefined =>
  tokens.find((tok) => tok.kind !== 'whitespace' && tok.kind !== 'delimiter' && pos >= tok.start && pos <= tok.end)

export const getRichQueryCaretContext = (
  input: string,
  caretPos: number,
  rawSchema: RichQuerySchema,
): RichQueryCaretContext => {
  const pos = Math.max(0, Math.min(caretPos, input.length))
  const tokens = tokenizeRichQuery(input, rawSchema)
  const active = findActiveToken(tokens, pos)

  if (active === undefined) {
    return { mode: 'key', query: '', negated: false, replaceStart: pos, replaceEnd: pos, caretPos: pos, tokens }
  }

  if (active.kind === 'filter') {
    if (pos <= active.colonIndex) {
      return {
        mode: 'key',
        query: active.key,
        negated: active.negated,
        replaceStart: active.keyStart,
        replaceEnd: active.colonIndex + 1,
        caretPos: pos,
        token: active,
        tokens,
      }
    }
    return {
      mode: 'value',
      key: active.key,
      keyLower: active.keyLower,
      query: active.value,
      quoted: active.quoted,
      quoteChar: active.quoteChar !== '' ? active.quoteChar : '"',
      negated: active.negated,
      replaceStart: active.valueStart,
      replaceEnd: active.valueEnd,
      caretPos: pos,
      token: active,
      tokens,
    }
  }

  if (active.kind === 'text' && active.negated) {
    return {
      mode: 'key',
      query: active.raw.slice(1),
      negated: true,
      replaceStart: active.start + 1,
      replaceEnd: active.end,
      caretPos: pos,
      token: active,
      tokens,
    }
  }

  return {
    mode: 'key',
    query: active.raw,
    negated: false,
    replaceStart: active.start,
    replaceEnd: active.end,
    caretPos: pos,
    token: active,
    tokens,
  }
}

const matchesFieldQuery = (field: RichQueryField, q: string): boolean => {
  if (q === '') return true
  const hay = [field.key, field.label ?? '', field.description ?? '', ...(field.aliases ?? [])]
  return hay.some((item) => {
    const f = foldText(item)
    return f.startsWith(q) || f.includes(q)
  })
}

const matchesOptionQuery = (opt: RichQueryOption, q: string): boolean => {
  if (q === '') return true
  const hay = [opt.value, opt.label ?? '', opt.meta ?? '', ...(opt.aliases ?? [])]
  return hay.some((item) => foldText(item).includes(q))
}

const valueSuggestionOf = (
  field: RichQueryField,
  opt: RichQueryOption,
  quoted: boolean,
  quoteChar: string,
): RichQuerySuggestion => {
  const needsQuotes = quoted || /[\s:]/u.test(opt.value)
  const qc = quoteChar !== '' ? quoteChar : '"'
  return {
    kind: 'value',
    key: field.key,
    value: opt.value,
    label: opt.label ?? opt.value,
    meta: opt.meta ?? '',
    thumbUrl: opt.thumbUrl ?? null,
    tone: field.tone ?? 'slate',
    insertText: needsQuotes ? `${qc}${opt.value}${qc}` : opt.value,
  }
}

export const getRichQuerySuggestions = (
  ctx: RichQueryCaretContext,
  rawSchema: RichQuerySchema,
): ReadonlyArray<RichQuerySuggestion> => {
  const schema = indexRichQuerySchema(rawSchema)
  const q = foldText(ctx.query)

  if (ctx.mode === 'key') {
    return schema.fields
      .filter((field) => matchesFieldQuery(field, q))
      .map((field) => ({
        kind: 'key',
        key: field.key,
        label: field.label ?? field.key,
        description: field.description ?? '',
        badge: field.badge ?? null,
        tone: field.tone ?? 'slate',
        insertText: `${field.key}:`,
      }))
  }

  const field = schema.byKey.get(ctx.keyLower)
  if (field?.options === undefined) return []
  return field.options
    .filter((opt) => matchesOptionQuery(opt, q))
    .map((opt) => valueSuggestionOf(field, opt, ctx.quoted, ctx.quoteChar))
}

export const applyRichQuerySuggestion = (
  input: string,
  suggestion: RichQuerySuggestion,
  ctx: RichQueryCaretContext,
): Readonly<{ newValue: string; newCaret: number }> => {
  const before = input.slice(0, ctx.replaceStart)
  let after = input.slice(ctx.replaceEnd)
  let insert = suggestion.insertText

  if (suggestion.kind === 'key') {
    if (after.startsWith(':')) after = after.slice(1)
    else if (after.length > 0 && !/^\s/u.test(after) && !after.startsWith(')')) after = ` ${after}`
    return { newValue: before + insert + after, newCaret: before.length + insert.length }
  }

  const hasSpaceAfter = /^\s/u.test(after)
  if ((after.length === 0 || !hasSpaceAfter) && !after.startsWith(')')) insert += ' '
  return { newValue: before + insert + after, newCaret: before.length + insert.length + (hasSpaceAfter ? 1 : 0) }
}
