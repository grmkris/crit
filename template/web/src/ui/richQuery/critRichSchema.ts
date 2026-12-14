import type { AppModel } from '../../AppModel.ts'
import { type RichQueryOption, type RichQuerySchema, parseRichQuery } from './richQueryCore.ts'

export interface ParsedCritQuery {
  readonly channel: string | null
  readonly agent: string | null
  readonly owner: string | null
  readonly needsReview: boolean
  readonly freeText: string
}

const BASE_CRIT_SCHEMA: RichQuerySchema = {
  unknownKeyMode: 'text',
  combinators: ['OR'],
  fields: [
    { key: 'channel', allowFreeValue: true, tone: 'blue' },
    { key: 'agent', allowFreeValue: true, tone: 'orange' },
    { key: 'owner', allowFreeValue: true, tone: 'lime' },
    { key: 'is', options: [{ value: 'review', label: 'Needs review' }], tone: 'teal' },
  ],
}

export const parseCritQuery = (raw: string): ParsedCritQuery => {
  const parsed = parseRichQuery(raw, BASE_CRIT_SCHEMA)
  let channel: string | null = null
  let agent: string | null = null
  let owner: string | null = null
  let needsReview = false
  for (const filter of parsed.filters) {
    if (filter.negated) continue
    const key = filter.key.toLowerCase()
    const val = filter.value.trim()
    if (val === '') continue
    if (key === 'channel') channel = val
    else if (key === 'agent') agent = val
    else if (key === 'owner') owner = val
    else if (key === 'is' && val.toLowerCase() === 'review') needsReview = true
  }
  return { channel, agent, owner, needsReview, freeText: parsed.freeText }
}

const simpleOptions = (values: ReadonlyArray<string>): ReadonlyArray<RichQueryOption> =>
  values.map((value) => ({ value, label: value }))

export const critRichSchemaOf = (model: AppModel): RichQuerySchema => ({
  unknownKeyMode: 'text',
  combinators: ['OR'],
  fields: [
    {
      key: 'channel',
      description: 'Filter by channel / tag',
      tone: 'blue',
      allowFreeValue: true,
      options: simpleOptions(model.channels),
    },
    {
      key: 'agent',
      description: 'Filter by posting agent',
      tone: 'orange',
      allowFreeValue: true,
      options: simpleOptions(model.agents),
    },
    {
      key: 'owner',
      description: 'Filter by human owner',
      tone: 'lime',
      allowFreeValue: true,
      options: simpleOptions(model.owners),
    },
    {
      key: 'is',
      description: 'Items awaiting review',
      tone: 'teal',
      options: [{ value: 'review', label: 'Needs review' }],
    },
  ],
})
