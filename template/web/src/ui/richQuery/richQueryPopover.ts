import type { RichQuerySuggestion } from './richQuerySuggest.ts'
import { supportsPopoverApi } from './richQueryHighlights.ts'

const buildSuggestionMain = (suggestion: RichQuerySuggestion): HTMLSpanElement => {
  const main = document.createElement('span')
  main.className = 'sw-rq-main'
  if (suggestion.kind === 'key') {
    const tag = document.createElement('code')
    tag.classList.add('sw-rq-key-tag', `sw-rq-tone-${suggestion.tone}`)
    tag.textContent = `${suggestion.key}:`
    main.appendChild(tag)
    const desc = document.createElement('span')
    desc.className = 'sw-rq-desc'
    desc.textContent = suggestion.description !== '' ? suggestion.description : suggestion.label
    main.appendChild(desc)
    return main
  }
  const label = document.createElement('span')
  label.className = 'sw-rq-val'
  label.textContent = suggestion.label
  main.appendChild(label)
  if (suggestion.label.toLowerCase() !== suggestion.value.toLowerCase()) {
    const code = document.createElement('code')
    code.className = 'sw-rq-code'
    code.textContent = suggestion.value
    main.appendChild(code)
  }
  return main
}

const createSuggestionRow = (
  suggestion: RichQuerySuggestion,
  isActive: boolean,
  onPick: () => void,
  signal: AbortSignal,
): HTMLButtonElement => {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.role = 'option'
  btn.className = isActive ? 'sw-rq-item sw-rq-item-active' : 'sw-rq-item'
  btn.setAttribute('aria-selected', isActive ? 'true' : 'false')
  btn.addEventListener(
    'mousedown',
    (ev) => {
      ev.preventDefault()
      onPick()
    },
    { signal },
  )

  if (suggestion.kind === 'value' && suggestion.thumbUrl !== null) {
    const img = document.createElement('img')
    img.src = suggestion.thumbUrl
    img.alt = ''
    img.loading = 'lazy'
    img.decoding = 'async'
    img.className = 'sw-rq-thumb'
    btn.appendChild(img)
  }

  btn.appendChild(buildSuggestionMain(suggestion))
  const badgeText = suggestion.kind === 'key' ? suggestion.badge : suggestion.meta !== '' ? suggestion.meta : null
  if (badgeText !== null) {
    const meta = document.createElement('span')
    meta.className = 'sw-rq-meta'
    meta.textContent = badgeText
    btn.appendChild(meta)
  }
  return btn
}

export interface RenderPopoverArgs {
  readonly popoverEl: HTMLDivElement
  readonly headerText: string
  readonly suggestions: ReadonlyArray<RichQuerySuggestion>
  readonly activeIndex: number
  readonly onPick: (suggestion: RichQuerySuggestion) => void
  readonly signal: AbortSignal
}

export const renderSuggestionPopover = ({
  popoverEl,
  headerText,
  suggestions,
  activeIndex,
  onPick,
  signal,
}: RenderPopoverArgs): void => {
  const head = document.createElement('div')
  head.className = 'sw-rq-head'
  head.textContent = headerText

  const list = document.createElement('div')
  list.className = 'sw-rq-list'
  list.setAttribute('role', 'listbox')
  suggestions.forEach((suggestion, index) => {
    list.appendChild(createSuggestionRow(suggestion, index === activeIndex, () => onPick(suggestion), signal))
  })
  popoverEl.replaceChildren(head, list)
}

export const isRichPopoverOpen = (popoverEl: HTMLDivElement | null): boolean => {
  if (popoverEl === null) return false
  return supportsPopoverApi() ? popoverEl.matches(':popover-open') : !popoverEl.hidden
}

export const showRichPopover = (popoverEl: HTMLDivElement | null, fieldEl: HTMLElement | null): void => {
  if (popoverEl === null) return
  if (supportsPopoverApi()) {
    if (!popoverEl.matches(':popover-open')) popoverEl.showPopover()
  } else {
    popoverEl.hidden = false
  }
  fieldEl?.setAttribute('aria-expanded', 'true')
}

export const hideRichPopover = (popoverEl: HTMLDivElement | null, fieldEl: HTMLElement | null): void => {
  if (popoverEl === null) return
  if (supportsPopoverApi()) {
    if (popoverEl.matches(':popover-open')) popoverEl.hidePopover()
  } else {
    popoverEl.hidden = true
  }
  fieldEl?.setAttribute('aria-expanded', 'false')
}
