/**
 * shadcn-effect Nova UI primitives over `effect/ui/kit` (`Button`, `Input`) and Tailwind v4 tokens.
 * Adapted from shadcn-labs/shadcn-effect (MIT). Zero React.
 */
import { cva, type VariantProps } from 'class-variance-authority'
import type { Html } from '@effect/ui/html'
import { Button as ButtonPrimitive, type ButtonElement, type ButtonProps } from '@effect/ui-kit'
import { cn } from './utils.ts'

const buttonVariants = cva(
  'focus-visible:border-ring focus-visible:ring-ring/50 rounded-lg border border-transparent bg-clip-padding text-sm font-medium focus-visible:ring-3 active:translate-y-px inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-all outline-none select-none cursor-pointer disabled:pointer-events-none disabled:opacity-50 data-disabled:pointer-events-none data-disabled:opacity-50',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/85',
        outline: 'border-border bg-background hover:bg-muted hover:text-foreground',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        ghost: 'hover:bg-muted hover:text-foreground',
        destructive: 'bg-destructive/10 hover:bg-destructive/20 text-destructive',
      },
      size: {
        default: 'h-8 gap-1.5 px-3',
        xs: 'h-6 gap-1 rounded-md px-2 text-xs',
        sm: 'h-7 gap-1 rounded-md px-2.5 text-xs',
        icon: 'size-8',
        'icon-xs': 'size-6 rounded-md text-xs',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)

export interface ButtonOptions<Msg, R = never> extends VariantProps<typeof buttonVariants> {
  readonly class?: string | undefined
  readonly element?: ButtonElement<Msg, R> | undefined
  readonly props?: ButtonProps | undefined
  readonly onPress?: NoInfer<Msg> | undefined
  readonly title?: string | undefined
}

export const isPlainClick = (event: Html.PointerPayload): boolean =>
  event.button === 0 && !event.meta && !event.ctrl && !event.shift && !event.alt

export interface LinkButtonOptions<Msg> extends VariantProps<typeof buttonVariants> {
  readonly href: string
  readonly class?: string | undefined
  readonly title?: string | undefined
  readonly onPlainClick?: NoInfer<Msg> | undefined
}

export const LinkButton = <Msg>(h: Html.H<Msg>, options: LinkButtonOptions<Msg>) => {
  let el = h.a
    .attr('href', options.href)
    .class(cn(buttonVariants({ variant: options.variant, size: options.size }), options.class))
  if (options.title !== undefined) el = el.attr('title', options.title)
  if (options.onPlainClick !== undefined) {
    const msg = options.onPlainClick
    el = el.on('click', (event) => (isPlainClick(event) ? msg : undefined), { preventDefault: true })
  }
  return el
}

export const Button = <Msg, R = never>(
  h: { readonly button: ButtonElement<Msg> },
  options: ButtonOptions<Msg, R> = {},
): ButtonElement<Msg, R> => {
  const base = ButtonPrimitive(h, {
    ...(options.element === undefined ? {} : { element: options.element }),
    ...(options.props === undefined ? {} : { props: options.props }),
    ...(options.onPress === undefined ? {} : { onPress: options.onPress }),
  }).class(cn(buttonVariants({ variant: options.variant, size: options.size }), options.class))
  const withTitle = options.title === undefined ? base : base.attr('title', options.title)
  return options.element === undefined ? withTitle.attr('data-slot', 'button') : withTitle
}

const badgeVariants = cva(
  'h-5 gap-1 rounded-full border border-transparent px-2 py-0.5 text-[11px] font-medium inline-flex w-fit shrink-0 items-center justify-center whitespace-nowrap transition-colors',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground',
        secondary: 'bg-secondary text-secondary-foreground',
        outline: 'border-border text-muted-foreground',
        accent: 'bg-sky-500/12 text-sky-600 dark:text-sky-400 border-sky-500/20',
        warn: 'bg-amber-500/12 text-amber-700 dark:text-amber-400 border-amber-500/20',
        ok: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/20',
      },
    },
    defaultVariants: { variant: 'secondary' },
  },
)

export const Badge = <Msg>(
  h: Html.H<Msg>,
  options: VariantProps<typeof badgeVariants> & { readonly class?: string | undefined } = {},
) => h.span.class(cn(badgeVariants({ variant: options.variant }), options.class)).attr('data-slot', 'badge')

const inputClass =
  'border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 flex h-8 w-full rounded-lg border px-2.5 py-1 text-sm transition-colors outline-none focus-visible:ring-3 disabled:opacity-50'

export const TextInput = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly id?: string | undefined
    readonly value: string
    readonly placeholder?: string | undefined
    readonly type?: string | undefined
    readonly inputMode?: string | undefined
    readonly autoComplete?: string | undefined
    readonly class?: string | undefined
    readonly onInput: (value: string) => Msg
  },
) => {
  let el = h.input
    .class(cn(inputClass, options.class))
    .prop('type', options.type ?? 'text')
    .prop('value', options.value)
    .on('input', ({ value }) => options.onInput(value))
  if (options.id !== undefined) el = el.attr('id', options.id)
  if (options.placeholder !== undefined) el = el.attr('placeholder', options.placeholder)
  if (options.inputMode !== undefined) el = el.attr('inputmode', options.inputMode)
  if (options.autoComplete !== undefined) el = el.attr('autocomplete', options.autoComplete)
  return el
}

export const TextArea = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly id?: string | undefined
    readonly value: string
    readonly placeholder?: string | undefined
    readonly rows?: number | undefined
    readonly class?: string | undefined
    readonly onInput: (value: string) => Msg
  },
) => {
  const el = h.textarea
    .class(
      cn(
        'border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 flex w-full rounded-lg border px-3 py-2 text-sm transition-colors outline-none focus-visible:ring-3 disabled:opacity-50',
        options.class,
      ),
    )
    .prop('value', options.value)
    .attr('rows', String(options.rows ?? 4))
    .on('input', ({ value }) => options.onInput(value))
  const withId = options.id === undefined ? el : el.attr('id', options.id)
  return options.placeholder === undefined ? withId : withId.attr('placeholder', options.placeholder)
}

const AVATAR_TONES = [
  'bg-sky-500/15 text-sky-700 dark:text-sky-300 ring-sky-500/25',
  'bg-violet-500/15 text-violet-700 dark:text-violet-300 ring-violet-500/25',
  'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-emerald-500/25',
  'bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-amber-500/25',
  'bg-rose-500/15 text-rose-700 dark:text-rose-300 ring-rose-500/25',
  'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 ring-cyan-500/25',
]

const hashIndex = (seed: string): number => {
  let hash = 0
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0
  return hash % AVATAR_TONES.length
}

/** Crisp circular monogram avatar colored deterministically by agent or owner name. */
export const Avatar = <Msg>(h: Html.H<Msg>, name: string, size: 'sm' | 'md' = 'md') => {
  const clean = name.trim() || 'A'
  const initials = clean
    .split(/[\s_-]+/u)
    .filter((part) => part !== '')
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
  const tone = AVATAR_TONES[hashIndex(clean.toLowerCase())] ?? AVATAR_TONES[0]
  return h.span
    .class(
      cn(
        'inline-flex shrink-0 items-center justify-center rounded-full font-semibold ring-1 select-none',
        size === 'sm' ? 'size-6 text-[10px]' : 'size-9 text-xs',
        tone,
      ),
    )
    .children(initials || 'A')
}
