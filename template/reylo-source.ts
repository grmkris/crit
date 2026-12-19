import {
  SourceProviderError,
  type SourceContext,
  type SourceProvider,
  type WorkerSourceModule,
} from '@alchemy.run/cloudflare/Workers/Source'
import { makeRolldownSource, type WorkerBuildOptions } from '@alchemy.run/cloudflare/Workers/Sources/Rolldown'
import { Effect, Schema } from 'effect'
import reylo from 'reylo/rolldown'

const sqlOptions = (): WorkerBuildOptions => ({
  input: {
    moduleTypes: { '.sql': 'js' },
    plugins: [
      reylo(),
      {
        name: 'watch-reylo-queries',
        transform(_code, id) {
          if (id.endsWith('.sql')) this.addWatchFile(id)
          return null
        },
      },
    ],
  },
})

const withSql = <T extends SourceContext>(ctx: T): T => ({
  ...ctx,
  extraOptions: { ...ctx.extraOptions, ...sqlOptions() },
})

const InputSchema = Schema.decodeUnknownEffect(Schema.Struct({ main: Schema.String }))

export default {
  make: (input) =>
    Effect.gen(function* () {
      const { main } = yield* InputSchema(input).pipe(
        Effect.mapError(() => new SourceProviderError({ provider: 'reylo', message: 'Invalid Worker source entry' })),
      )
      const source = makeRolldownSource({ main, rules: undefined })
      return {
        ...source,
        hash: (ctx, previous) => source.hash(withSql(ctx), previous),
        build: (ctx) => source.build(withSql(ctx)),
        dev: (ctx) => source.dev(withSql(ctx)),
      } satisfies SourceProvider
    }),
} satisfies WorkerSourceModule
