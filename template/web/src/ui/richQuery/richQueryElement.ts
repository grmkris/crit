import { type RichQuerySchema, tokenizeRichQuery } from './richQueryCore.ts'
import {
  type RichQueryCaretContext,
  type RichQuerySuggestion,
  applyRichQuerySuggestion,
  getRichQueryCaretContext,
  getRichQuerySuggestions,
} from './richQuerySuggest.ts'
import { RICH_QUERY_TAG } from './richQueryTag.ts'
import {
  type HighlightSource,
  type ValueRangeLike,
  collectHighlightSpans,
  getSingleTextNode,
  isRangeCapableInput,
  measureCaretWithMirror,
  measureNativeCaret,
  readContentEditableCaret,
  richQueryHighlightRegistry,
  supportsCssHighlights,
  supportsOpaqueRange,
  supportsPopoverApi,
  writeContentEditableCaret,
} from './richQueryHighlights.ts'
import { hideRichPopover, isRichPopoverOpen, renderSuggestionPopover, showRichPopover } from './richQueryPopover.ts'

const EMPTY_FOCUS_DELAY_MS = 300

const shouldCommitSuggestion = (key: string, ctx: RichQueryCaretContext | null): boolean =>
  key === 'Tab' || (key === 'Enter' && (ctx?.mode === 'value' || (ctx?.query ?? '') !== ''))

class SwarmmRichQueryElement extends HTMLElement implements HighlightSource {
  private listeners = new AbortController()
  private popoverListeners = new AbortController()
  private fieldEl: HTMLInputElement | HTMLDivElement | null = null
  private popoverEl: HTMLDivElement | null = null
  private useNative = false
  private isFocused = false
  private isComposing = false
  private lastCeCaret = 0
  private focusTimer: number | undefined
  private ownedRanges: Array<ValueRangeLike> = []
  private activeRanges = new Map<string, Array<AbstractRange>>()
  private suggestions: ReadonlyArray<RichQuerySuggestion> = []
  private activeIndex = -1
  private lastCtx: RichQueryCaretContext | null = null
  private currentSchema: RichQuerySchema = { fields: [] }
  private pendingValue = ''
  private pendingPlaceholder = ''
  private hintKeysLabel = ''
  private hintValuesLabel = ''

  connectedCallback(): void {
    this.listeners = new AbortController()
    this.useNative = supportsOpaqueRange() || !supportsCssHighlights()
    this.setupField()
    this.setupPopover()
    this.bindFieldEvents()
    richQueryHighlightRegistry.register(this)
    this.updateHighlights()
  }

  disconnectedCallback(): void {
    this.clearFocusTimer()
    this.listeners.abort()
    this.popoverListeners.abort()
    this.disconnectRanges()
    richQueryHighlightRegistry.unregister(this)
    hideRichPopover(this.popoverEl, this.fieldEl)
    this.popoverEl?.remove()
    this.popoverEl = null
  }

  get value(): string {
    return this.readFieldValue()
  }

  set value(next: string) {
    const normalized = next ?? ''
    this.pendingValue = normalized
    if (this.fieldEl === null || this.readFieldValue() === normalized) return
    this.writeFieldValue(normalized)
    this.updateHighlights()
    if (this.isFocused) this.setCaret(normalized.length)
  }

  get placeholder(): string {
    return this.pendingPlaceholder
  }

  set placeholder(next: string) {
    this.pendingPlaceholder = next ?? ''
    this.syncPlaceholder()
  }

  get schema(): RichQuerySchema {
    return this.currentSchema
  }

  set schema(next: RichQuerySchema) {
    this.currentSchema = next
    this.updateHighlights()
    if (this.isFocused && isRichPopoverOpen(this.popoverEl)) this.refreshSuggestions(true)
  }

  get hintKeys(): string {
    return this.hintKeysLabel
  }

  set hintKeys(next: string) {
    this.hintKeysLabel = next ?? ''
  }

  get hintValues(): string {
    return this.hintValuesLabel
  }

  set hintValues(next: string) {
    this.hintValuesLabel = next ?? ''
  }

  getHighlightRanges(): ReadonlyMap<string, ReadonlyArray<AbstractRange>> {
    return this.activeRanges
  }

  private setupField(): void {
    const existing = this.querySelector('input')
    if (this.useNative && existing !== null) {
      this.fieldEl = existing
      existing.setAttribute('role', 'combobox')
      existing.setAttribute('aria-autocomplete', 'list')
      existing.setAttribute('aria-expanded', 'false')
      existing.autocomplete = 'off'
      existing.spellcheck = false
      if (this.pendingValue !== '' && existing.value !== this.pendingValue) existing.value = this.pendingValue
      this.syncPlaceholder()
      return
    }
    const ce = document.createElement('div')
    ce.className = existing !== null ? `${existing.className} sw-rq-ce` : 'sw-rq-ce'
    if (existing !== null) this.adoptInputMeta(existing, ce)
    else this.appendChild(ce)
    ce.setAttribute('contenteditable', 'plaintext-only')
    if (ce.contentEditable !== 'plaintext-only') ce.setAttribute('contenteditable', 'true')
    ce.setAttribute('role', 'combobox')
    ce.setAttribute('aria-autocomplete', 'list')
    ce.setAttribute('aria-expanded', 'false')
    ce.setAttribute('spellcheck', 'false')
    ce.tabIndex = 0
    this.fieldEl = ce
    this.writeFieldValue(this.pendingValue)
    this.syncPlaceholder()
  }

  private adoptInputMeta(existing: HTMLInputElement, target: HTMLDivElement): void {
    if (existing.id !== '') target.id = existing.id
    const label = existing.getAttribute('aria-label')
    if (label !== null) target.setAttribute('aria-label', label)
    if (this.pendingPlaceholder === '' && existing.placeholder !== '') this.pendingPlaceholder = existing.placeholder
    if (this.pendingValue === '' && existing.value !== '') this.pendingValue = existing.value
    existing.replaceWith(target)
  }

  private setupPopover(): void {
    const pop = document.createElement('div')
    pop.className = 'sw-rq-popover'
    if (supportsPopoverApi()) pop.setAttribute('popover', 'manual')
    else pop.hidden = true
    this.appendChild(pop)
    this.popoverEl = pop
  }

  private syncPlaceholder(): void {
    if (this.fieldEl === null) return
    if (this.fieldEl instanceof HTMLInputElement) {
      if (this.pendingPlaceholder !== '') this.fieldEl.placeholder = this.pendingPlaceholder
    } else if (this.pendingPlaceholder !== '') {
      this.fieldEl.dataset['placeholder'] = this.pendingPlaceholder
    } else {
      delete this.fieldEl.dataset['placeholder']
    }
  }

  private readFieldValue(): string {
    if (this.fieldEl === null) return this.pendingValue
    return this.fieldEl instanceof HTMLInputElement ? this.fieldEl.value : (this.fieldEl.textContent ?? '')
  }

  private writeFieldValue(val: string): void {
    if (this.fieldEl === null) return
    if (this.fieldEl instanceof HTMLInputElement) {
      this.fieldEl.value = val
      return
    }
    this.fieldEl.textContent = val
    if (val === '') this.fieldEl.replaceChildren()
    this.lastCeCaret = Math.min(this.lastCeCaret, val.length)
  }

  private getCaret(): number {
    if (this.fieldEl === null) return 0
    if (this.fieldEl instanceof HTMLInputElement) return this.fieldEl.selectionStart ?? this.fieldEl.value.length
    this.lastCeCaret = readContentEditableCaret(this.fieldEl, this.lastCeCaret)
    return this.lastCeCaret
  }

  private setCaret(pos: number): void {
    if (this.fieldEl === null) return
    if (this.fieldEl instanceof HTMLInputElement) this.fieldEl.setSelectionRange(pos, pos)
    else this.lastCeCaret = writeContentEditableCaret(this.fieldEl, pos)
  }

  private createValueRange(start: number, end: number): ValueRangeLike | null {
    if (this.fieldEl === null || end <= start) return null
    try {
      if (this.fieldEl instanceof HTMLInputElement) {
        return isRangeCapableInput(this.fieldEl) ? this.fieldEl.createValueRange(start, end) : null
      }
      const tn = getSingleTextNode(this.fieldEl)
      const len = tn.textContent?.length ?? 0
      const range = new Range()
      range.setStart(tn, Math.max(0, Math.min(start, len)))
      range.setEnd(tn, Math.max(0, Math.min(end, len)))
      return range
    } catch {
      // expected: invalid offset during rapid text edit is skipped until the next sync
      return null
    }
  }

  private disconnectRanges(): void {
    for (const r of this.ownedRanges) r.disconnect?.()
    this.ownedRanges = []
    this.activeRanges = new Map()
  }

  private updateHighlights(): void {
    this.disconnectRanges()
    if (!supportsCssHighlights()) return
    const text = this.readFieldValue()
    if (text === '') {
      richQueryHighlightRegistry.syncAll()
      return
    }
    const tokens = tokenizeRichQuery(text, this.currentSchema)
    for (const span of collectHighlightSpans(tokens, this.getCaret(), this.isFocused)) {
      const range = this.createValueRange(span.start, span.end)
      if (range === null) continue
      this.ownedRanges.push(range)
      const list = this.activeRanges.get(span.name) ?? []
      list.push(range)
      this.activeRanges.set(span.name, list)
    }
    richQueryHighlightRegistry.syncAll()
  }

  private positionPopover(offset: number): void {
    if (this.popoverEl === null || this.fieldEl === null) return
    const nativeRect = isRangeCapableInput(this.fieldEl) ? measureNativeCaret(this.fieldEl, offset) : null
    const coords = nativeRect ?? measureCaretWithMirror(this.fieldEl, this.readFieldValue(), offset)
    const width = this.popoverEl.offsetWidth || 300
    const left = Math.max(12, Math.min(coords.left, window.innerWidth - width - 12))
    this.popoverEl.style.left = `${String(Math.round(left))}px`
    this.popoverEl.style.top = `${String(Math.round(coords.bottom + 8))}px`
  }

  private closeMenu(): void {
    hideRichPopover(this.popoverEl, this.fieldEl)
    this.activeIndex = -1
  }

  private renderPopover(): void {
    if (this.popoverEl === null || this.lastCtx === null || this.suggestions.length === 0) {
      this.closeMenu()
      return
    }
    this.popoverListeners.abort()
    this.popoverListeners = new AbortController()
    const header =
      this.lastCtx.mode === 'value' ? this.hintValuesLabel.replace('{key}', this.lastCtx.key) : this.hintKeysLabel
    renderSuggestionPopover({
      popoverEl: this.popoverEl,
      headerText: header,
      suggestions: this.suggestions,
      activeIndex: this.activeIndex,
      onPick: (s) => this.pick(s),
      signal: this.popoverListeners.signal,
    })
    showRichPopover(this.popoverEl, this.fieldEl)
    this.positionPopover(this.lastCtx.replaceStart)
  }

  private clearFocusTimer(): void {
    if (this.focusTimer !== undefined) {
      window.clearTimeout(this.focusTimer)
      this.focusTimer = undefined
    }
  }

  private refreshSuggestions(allowEmptyKeyList: boolean): void {
    if (!this.isFocused || this.isComposing) return
    const ctx = getRichQueryCaretContext(this.readFieldValue(), this.getCaret(), this.currentSchema)
    this.lastCtx = ctx
    if (!allowEmptyKeyList && ctx.mode === 'key' && ctx.query === '') {
      this.closeMenu()
      return
    }
    this.suggestions = getRichQuerySuggestions(ctx, this.currentSchema)
    this.activeIndex = this.suggestions.length > 0 ? 0 : -1
    this.renderPopover()
  }

  private pick(suggestion: RichQuerySuggestion): void {
    if (this.lastCtx === null) return
    const { newValue, newCaret } = applyRichQuerySuggestion(this.readFieldValue(), suggestion, this.lastCtx)
    this.pendingValue = newValue
    this.writeFieldValue(newValue)
    this.fieldEl?.focus()
    this.setCaret(newCaret)
    this.updateHighlights()
    this.emitChange(newValue)
    if (suggestion.kind === 'key') this.refreshSuggestions(true)
    else this.closeMenu()
  }

  private emitChange(value: string): void {
    this.dispatchEvent(new CustomEvent('querychange', { detail: { value }, bubbles: true }))
  }

  private moveSelection(delta: number): void {
    const count = this.suggestions.length
    if (count === 0) return
    this.activeIndex = (this.activeIndex + delta + count) % count
    this.renderPopover()
  }

  private handleKeydown(ev: KeyboardEvent): void {
    if (this.isComposing) return
    const open = isRichPopoverOpen(this.popoverEl) && this.suggestions.length > 0
    if (open && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
      ev.preventDefault()
      this.moveSelection(ev.key === 'ArrowDown' ? 1 : -1)
      return
    }
    const picked = open && this.activeIndex >= 0 ? this.suggestions[this.activeIndex] : undefined
    if (picked !== undefined && shouldCommitSuggestion(ev.key, this.lastCtx)) {
      ev.preventDefault()
      this.pick(picked)
      return
    }
    if (ev.key === 'Escape' && open) {
      ev.preventDefault()
      this.closeMenu()
      return
    }
    if (ev.key === 'Enter') {
      ev.preventDefault()
      this.closeMenu()
      this.dispatchEvent(new CustomEvent('querysubmit', { detail: { value: this.readFieldValue() }, bubbles: true }))
    }
  }

  private handlePaste(ev: ClipboardEvent): void {
    ev.preventDefault()
    const plain = (ev.clipboardData?.getData('text/plain') ?? '').replace(/\r?\n/gu, ' ')
    if (plain === '') return
    const caret = this.getCaret()
    const current = this.readFieldValue()
    const next = current.slice(0, caret) + plain + current.slice(caret)
    this.writeFieldValue(next)
    this.setCaret(caret + plain.length)
    this.pendingValue = next
    this.updateHighlights()
    this.emitChange(next)
  }

  private bindCompositionEvents(el: HTMLElement, signal: AbortSignal): void {
    el.addEventListener(
      'compositionstart',
      () => {
        this.isComposing = true
      },
      { signal },
    )
    el.addEventListener(
      'compositionend',
      () => {
        this.isComposing = false
        const val = this.readFieldValue()
        this.pendingValue = val
        this.updateHighlights()
        this.refreshSuggestions(false)
        this.emitChange(val)
      },
      { signal },
    )
  }

  private bindFieldEvents(): void {
    if (this.fieldEl === null) return
    const el = this.fieldEl
    const { signal } = this.listeners

    this.bindCompositionEvents(el, signal)
    el.addEventListener(
      'focus',
      () => {
        this.isFocused = true
        this.updateHighlights()
        this.clearFocusTimer()
        this.focusTimer = window.setTimeout(() => this.refreshSuggestions(true), EMPTY_FOCUS_DELAY_MS)
      },
      { signal },
    )
    el.addEventListener(
      'blur',
      () => {
        this.isFocused = false
        this.clearFocusTimer()
        this.closeMenu()
        this.updateHighlights()
      },
      { signal },
    )
    el.addEventListener(
      'input',
      () => {
        if (!(el instanceof HTMLInputElement) && (el.textContent ?? '') === '') el.replaceChildren()
        if (this.isComposing) return
        const val = this.readFieldValue()
        this.pendingValue = val
        this.clearFocusTimer()
        this.updateHighlights()
        this.refreshSuggestions(true)
        this.emitChange(val)
      },
      { signal },
    )
    el.addEventListener(
      'click',
      () => {
        this.clearFocusTimer()
        this.updateHighlights()
        this.refreshSuggestions(true)
      },
      { signal },
    )
    el.addEventListener(
      'keydown',
      (ev) => {
        if (ev instanceof KeyboardEvent) this.handleKeydown(ev)
      },
      { signal },
    )
    if (!(el instanceof HTMLInputElement)) {
      el.addEventListener(
        'paste',
        (ev) => {
          if (ev instanceof ClipboardEvent) this.handlePaste(ev)
        },
        { signal },
      )
    }
  }
}

export const defineRichQueryElement = (registry: CustomElementRegistry): void => {
  if (registry.get(RICH_QUERY_TAG) === undefined) registry.define(RICH_QUERY_TAG, SwarmmRichQueryElement)
}
