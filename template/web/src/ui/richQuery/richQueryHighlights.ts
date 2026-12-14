import type { RichQueryToken } from './richQueryCore.ts'

export interface ValueRangeLike extends AbstractRange {
  readonly getBoundingClientRect?: () => DOMRect
  readonly disconnect?: () => void
}

export interface RangeCapableInput extends HTMLInputElement {
  createValueRange(start: number, end: number): ValueRangeLike
}

export interface HighlightSpan {
  readonly name: string
  readonly start: number
  readonly end: number
}

export const supportsOpaqueRange = (): boolean =>
  typeof HTMLInputElement !== 'undefined' && 'createValueRange' in HTMLInputElement.prototype

export const isRangeCapableInput = (el: HTMLElement): el is RangeCapableInput =>
  el instanceof HTMLInputElement && 'createValueRange' in el && typeof el.createValueRange === 'function'

export const supportsCssHighlights = (): boolean =>
  typeof window !== 'undefined' &&
  typeof globalThis.Highlight !== 'undefined' &&
  typeof CSS !== 'undefined' &&
  'highlights' in CSS

export const supportsPopoverApi = (): boolean =>
  typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function'

export const collectHighlightSpans = (
  tokens: ReadonlyArray<RichQueryToken>,
  caret: number,
  isFocused: boolean,
): ReadonlyArray<HighlightSpan> => {
  const spans: Array<HighlightSpan> = []
  for (const tok of tokens) {
    if (tok.kind === 'combinator') {
      spans.push({ name: 'rq-comb', start: tok.start, end: tok.end })
    } else if (tok.kind === 'delimiter') {
      spans.push({ name: 'rq-delim', start: tok.start, end: tok.end })
    } else if (tok.kind === 'text') {
      if (tok.negated && tok.operatorStart !== null && tok.operatorEnd !== null) {
        spans.push({ name: 'rq-op', start: tok.operatorStart, end: tok.operatorEnd })
      }
    } else if (tok.kind === 'filter') {
      pushFilterSpans(spans, tok, caret, isFocused)
    }
  }
  return spans
}

const pushFilterSpans = (
  spans: Array<HighlightSpan>,
  tok: Extract<RichQueryToken, { readonly kind: 'filter' }>,
  caret: number,
  isFocused: boolean,
): void => {
  const editing = isFocused && caret >= tok.start && caret <= tok.end
  if (tok.negated && tok.operatorStart !== null && tok.operatorEnd !== null) {
    spans.push({ name: 'rq-op', start: tok.operatorStart, end: tok.operatorEnd })
  }
  if (!tok.knownKey) {
    if (!editing) spans.push({ name: 'rq-invalid', start: tok.start, end: tok.end })
    return
  }
  spans.push({ name: 'rq-key', start: tok.keyStart, end: tok.keyEnd })
  if (tok.valueEnd <= tok.valueStart) return
  spans.push({ name: `rq-val-${tok.keyLower}`, start: tok.valueStart, end: tok.valueEnd })
  if (!editing && !tok.valid) spans.push({ name: 'rq-invalid', start: tok.valueStart, end: tok.valueEnd })
}

export interface HighlightSource {
  getHighlightRanges(): ReadonlyMap<string, ReadonlyArray<AbstractRange>>
}

const BASE_HIGHLIGHT_NAMES = ['rq-key', 'rq-op', 'rq-comb', 'rq-delim', 'rq-invalid'] as const

class RichQueryHighlightRegistry {
  private readonly sources = new Set<HighlightSource>()
  private readonly names = new Set<string>(BASE_HIGHLIGHT_NAMES)

  register(source: HighlightSource): void {
    this.sources.add(source)
  }

  unregister(source: HighlightSource): void {
    this.sources.delete(source)
    this.syncAll()
  }

  syncAll(): void {
    if (!supportsCssHighlights()) return
    const buckets = new Map<string, Array<AbstractRange>>()
    for (const name of this.names) buckets.set(name, [])

    for (const source of this.sources) {
      for (const [name, ranges] of source.getHighlightRanges().entries()) {
        this.names.add(name)
        const list = buckets.get(name) ?? []
        for (const range of ranges) list.push(range)
        buckets.set(name, list)
      }
    }

    for (const [name, ranges] of buckets.entries()) this.applyBucket(name, ranges)
  }

  private applyBucket(name: string, ranges: ReadonlyArray<AbstractRange>): void {
    let hl = CSS.highlights.get(name)
    if (hl === undefined) {
      try {
        hl = new Highlight()
        if (name === 'rq-invalid') hl.priority = 10
        CSS.highlights.set(name, hl)
      } catch {
        // expected: browsers without writable Highlight registry skip syntax colors cleanly
        return
      }
    }
    hl.clear()
    for (const range of ranges) {
      if (range.collapsed) continue
      try {
        hl.add(range)
      } catch {
        // expected: stale or detached DOM ranges during rapid typing are discarded on next sync
        continue
      }
    }
  }
}

export const richQueryHighlightRegistry = new RichQueryHighlightRegistry()

let mirrorEl: HTMLDivElement | null = null

const ensureMirror = (): HTMLDivElement | null => {
  if (typeof document === 'undefined') return null
  if (mirrorEl === null || !mirrorEl.isConnected) {
    mirrorEl = document.createElement('div')
    mirrorEl.setAttribute('aria-hidden', 'true')
    mirrorEl.style.position = 'fixed'
    mirrorEl.style.top = '-9999px'
    mirrorEl.style.left = '-9999px'
    mirrorEl.style.visibility = 'hidden'
    mirrorEl.style.pointerEvents = 'none'
    mirrorEl.style.whiteSpace = 'pre'
    document.body.appendChild(mirrorEl)
  }
  return mirrorEl
}

export interface CaretRect {
  readonly left: number
  readonly top: number
  readonly bottom: number
}

export const measureCaretWithMirror = (el: HTMLElement, text: string, offset: number): CaretRect => {
  const rect = el.getBoundingClientRect()
  const mirror = ensureMirror()
  if (mirror === null) return { left: rect.left, top: rect.top, bottom: rect.bottom }
  const cs = getComputedStyle(el)
  mirror.style.font = cs.font
  mirror.style.letterSpacing = cs.letterSpacing
  mirror.textContent = text.slice(0, Math.max(0, Math.min(offset, text.length)))
  const textWidth = mirror.getBoundingClientRect().width
  const padLeft = Number.parseFloat(cs.paddingLeft) || 0
  const rawLeft = rect.left + padLeft + textWidth - el.scrollLeft
  return {
    left: Math.max(rect.left, Math.min(rawLeft, rect.right)),
    top: rect.top,
    bottom: rect.bottom,
  }
}

export const measureNativeCaret = (input: RangeCapableInput, offset: number): CaretRect | null => {
  if (input.value.length === 0) return null
  try {
    const pos = Math.max(0, Math.min(offset, input.value.length))
    const tmp = input.createValueRange(pos, pos)
    const rect = tmp.getBoundingClientRect?.()
    tmp.disconnect?.()
    if (rect !== undefined && (rect.height > 0 || rect.left > 0)) {
      const box = input.getBoundingClientRect()
      return {
        left: Math.max(box.left, Math.min(rect.left, box.right)),
        top: rect.top > 0 ? rect.top : box.top,
        bottom: rect.bottom > 0 ? rect.bottom : box.bottom,
      }
    }
  } catch {
    // expected: fall back to mirror-div measurement if OpaqueRange rect is unavailable
    return null
  }
  return null
}

export const getSingleTextNode = (el: HTMLElement): Text => {
  if (el.childNodes.length === 1 && el.firstChild instanceof Text) return el.firstChild
  const text = el.textContent ?? ''
  el.textContent = text
  if (el.firstChild instanceof Text) return el.firstChild
  const node = document.createTextNode('')
  el.appendChild(node)
  return node
}

export const readContentEditableCaret = (el: HTMLElement, fallback: number): number => {
  const sel = window.getSelection()
  if (sel === null || sel.rangeCount === 0) return fallback
  const range = sel.getRangeAt(0)
  if (!el.contains(range.startContainer) && el !== range.startContainer) return fallback
  try {
    const probe = document.createRange()
    probe.selectNodeContents(el)
    probe.setEnd(range.startContainer, range.startOffset)
    return probe.toString().length
  } catch {
    // expected: fall back to last tracked caret offset if selection crosses shadow/DOM bounds
    return fallback
  }
}

export const writeContentEditableCaret = (el: HTMLElement, pos: number): number => {
  const tn = getSingleTextNode(el)
  const clamped = Math.max(0, Math.min(pos, tn.textContent?.length ?? 0))
  const sel = window.getSelection()
  if (sel === null) return clamped
  try {
    sel.setBaseAndExtent(tn, clamped, tn, clamped)
  } catch {
    // expected: fall back to standard Range selection when setBaseAndExtent is unsupported
    const r = document.createRange()
    r.setStart(tn, clamped)
    r.setEnd(tn, clamped)
    sel.removeAllRanges()
    sel.addRange(r)
  }
  return clamped
}
