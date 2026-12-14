import { Html } from '@effect/ui/html'
import { Schema } from 'effect'

export const RICH_QUERY_TAG = 'crit-rich-query'

const RichQueryOptionSchema = Schema.Struct({
  value: Schema.String,
  label: Schema.optional(Schema.String),
  meta: Schema.optional(Schema.String),
  thumbUrl: Schema.optional(Schema.String),
  aliases: Schema.optional(Schema.Array(Schema.String)),
})

const RichQueryFieldSchema = Schema.Struct({
  key: Schema.String,
  label: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  badge: Schema.optional(Schema.String),
  tone: Schema.optional(Schema.String),
  allowFreeValue: Schema.optional(Schema.Boolean),
  aliases: Schema.optional(Schema.Array(Schema.String)),
  options: Schema.optional(Schema.Array(RichQueryOptionSchema)),
})

const RichQueryConfigSchema = Schema.Struct({
  fields: Schema.Array(RichQueryFieldSchema),
  unknownKeyMode: Schema.optional(Schema.Literals(['text', 'invalid'])),
  combinators: Schema.optional(Schema.Array(Schema.String)),
})

export const RichQueryElement = Html.customElement({
  tag: RICH_QUERY_TAG,
  properties: {
    value: Schema.String,
    placeholder: Schema.String,
    schema: RichQueryConfigSchema,
    hintKeys: Schema.String,
    hintValues: Schema.String,
  },
  events: {
    querychange: Schema.Struct({ value: Schema.String }),
    querysubmit: Schema.Struct({ value: Schema.String }),
  },
})
