/**
 * Hands-free Scrawl-style red-ink drawing + live viewport screenshot capture.
 * - Desktop: click Start in the top bar to start the mic and arm Shift-to-draw; while active, hold `Shift`
 *   anywhere on a page to immediately draw just by moving your mouse (no click needed), then release `Shift`
 *   to snap & auto-post straight to Comments.
 * - Mobile / manual tap: tap Draw, sketch with one finger (optionally speaking), then tap Done.
 *   If you spoke, it posts immediately; if you drew silently (e.g. iPhone without mic), it attaches
 *   the screenshot in the Comments composer so you can add a quick note and tap Post.
 */
import {
  consumeActiveSpokenText,
  isVoiceListening,
  isVoiceSupported,
  startVoiceDictation,
  stopVoiceAndFlush,
  stopVoiceDictation,
} from './VoiceDictation.ts'

interface Point {
  readonly x: number
  readonly y: number
}

interface Stroke {
  readonly points: Array<Point>
}

interface ScrawlAutoPostResult {
  readonly base64: string | null
  readonly contentType: 'image/jpeg'
  readonly anchorText: string
  readonly spokenText: string
}

interface ScrawlAttachDraftResult {
  readonly base64: string
  readonly contentType: 'image/jpeg'
  readonly anchorText: string
}

export interface ScrawlCallbacks {
  readonly onAutoPost: (result: ScrawlAutoPostResult) => void
  readonly onAttachDraft: (result: ScrawlAttachDraftResult) => void
  readonly onClosed: () => void
  readonly onError: (message: string) => void
  readonly onVoiceTranscript: (text: string) => void
  readonly onVoiceState: (listening: boolean) => void
}

let lastClientX: number | null = null
let lastClientY: number | null = null

export const recordPointerPosition = (clientX: number, clientY: number): void => {
  lastClientX = clientX
  lastClientY = clientY
}

const drawStroke = (ctx: CanvasRenderingContext2D, stroke: Stroke): void => {
  const pts = stroke.points
  const first = pts[0]
  if (first === undefined) return
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#ef4444'
  ctx.lineWidth = 4
  ctx.shadowColor = 'rgba(255, 255, 255, 0.9)'
  ctx.shadowBlur = 3
  ctx.beginPath()
  ctx.moveTo(first.x, first.y)
  if (pts.length === 1) {
    ctx.lineTo(first.x + 0.1, first.y + 0.1)
  } else {
    for (let i = 1; i < pts.length - 1; i += 1) {
      const cur = pts[i]
      const next = pts[i + 1]
      if (cur !== undefined && next !== undefined) {
        ctx.quadraticCurveTo(cur.x, cur.y, (cur.x + next.x) / 2, (cur.y + next.y) / 2)
      }
    }
    const last = pts[pts.length - 1]
    if (last !== undefined) ctx.lineTo(last.x, last.y)
  }
  ctx.stroke()
  ctx.restore()
}

const findVisibleAnchorLabel = (doc: Document, win: Window): string => {
  const headings = doc.querySelectorAll('h1, h2, h3, [data-review-id]')
  for (const node of headings) {
    const rect = node.getBoundingClientRect()
    if (rect.bottom > 10 && rect.top < win.innerHeight * 0.75) {
      const text = (node.textContent ?? '').replaceAll(/\s+/gu, ' ').trim()
      if (text !== '') return `Scrawl near “${text.slice(0, 72)}”`
    }
  }
  return `Scrawl screenshot (scroll y=${Math.round(win.scrollY)}px)`
}

const overlayLiveMedia = (doc: Document, ctx: CanvasRenderingContext2D, scale: number): void => {
  const media = doc.querySelectorAll('video, canvas')
  for (const node of media) {
    const rect = node.getBoundingClientRect()
    if (rect.width <= 1 || rect.height <= 1) continue
    if (rect.bottom < 0 || rect.top > doc.documentElement.clientHeight) continue
    try {
      if (node instanceof HTMLVideoElement && node.readyState >= 2) {
        ctx.drawImage(node, rect.left * scale, rect.top * scale, rect.width * scale, rect.height * scale)
      } else if (node instanceof HTMLCanvasElement && node.width > 0 && node.height > 0) {
        ctx.drawImage(node, rect.left * scale, rect.top * scale, rect.width * scale, rect.height * scale)
      }
    } catch {
      // Ignore cross-origin tainted media
    }
  }
}

const resolveBgColor = (win: Window, doc: Document): string => {
  const bodyBg = win.getComputedStyle(doc.body).backgroundColor
  if (bodyBg && bodyBg !== 'rgba(0, 0, 0, 0)' && bodyBg !== 'transparent') return bodyBg
  const htmlBg = win.getComputedStyle(doc.documentElement).backgroundColor
  if (htmlBg && htmlBg !== 'rgba(0, 0, 0, 0)' && htmlBg !== 'transparent') return htmlBg
  return '#ffffff'
}

const captureIframeWithInk = async (
  frame: HTMLIFrameElement,
  strokes: ReadonlyArray<Stroke>,
  cssWidth: number,
  cssHeight: number,
): Promise<{ readonly base64: string; readonly anchorText: string }> => {
  const win = frame.contentWindow
  const doc = frame.contentDocument
  if (win === null || doc === null) throw new Error('Could not access page frame for screenshot.')

  const scale = Math.min(1.5, Math.max(1, 1440 / Math.max(cssWidth, 1)))
  const out = document.createElement('canvas')
  out.width = Math.max(1, Math.round(cssWidth * scale))
  out.height = Math.max(1, Math.round(cssHeight * scale))
  const outCtx = out.getContext('2d')
  if (outCtx === null) throw new Error('Canvas 2D context unavailable.')

  const bg = resolveBgColor(win, doc)
  outCtx.fillStyle = bg
  outCtx.fillRect(0, 0, out.width, out.height)

  try {
    const { domToCanvas } = await import('modern-screenshot')
    const captured = await domToCanvas(doc.documentElement, {
      width: cssWidth,
      height: cssHeight,
      scale,
      backgroundColor: bg,
      timeout: 8000,
      style: { margin: '0', transform: `translate(${-win.scrollX}px, ${-win.scrollY}px)`, transformOrigin: 'top left' },
      fetch: { requestInit: { credentials: 'same-origin' } },
    })
    outCtx.drawImage(captured, 0, 0, out.width, out.height)
  } catch {
    // Still composite live media + ink cleanly if foreignObject hits a cross-origin stylesheet
  }

  overlayLiveMedia(doc, outCtx, scale)
  outCtx.save()
  outCtx.scale(scale, scale)
  for (const stroke of strokes) drawStroke(outCtx, stroke)
  outCtx.restore()

  const dataUrl = out.toDataURL('image/jpeg', 0.86)
  return {
    base64: dataUrl.replace(/^data:image\/jpeg;base64,/u, ''),
    anchorText: findVisibleAnchorLabel(doc, win),
  }
}

interface ScrawlDom {
  readonly root: HTMLDivElement
  readonly canvas: HTMLCanvasElement
  readonly label: HTMLSpanElement
}

const makePillButton = (text: string, styles: Partial<CSSStyleDeclaration>, onClick: () => void): HTMLButtonElement => {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.textContent = text
  Object.assign(btn.style, styles)
  btn.addEventListener('pointerdown', (e) => e.stopPropagation())
  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    onClick()
  })
  return btn
}

const createScrawlPill = (holdMode: boolean, onFinish: (cancel: boolean) => void) => {
  const pill = document.createElement('div')
  Object.assign(pill.style, {
    position: 'absolute',
    bottom: 'max(16px, calc(12px + env(safe-area-inset-bottom)))',
    left: '50%',
    transform: 'translateX(-50%)',
    maxWidth: 'calc(100% - 24px)',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    padding: holdMode ? '7px 14px' : '6px 10px 6px 14px',
    borderRadius: '999px',
    background: 'rgba(17, 24, 39, 0.94)',
    color: '#f9fafb',
    fontSize: '13px',
    fontWeight: '600',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    whiteSpace: 'nowrap',
    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.32)',
    border: '1px solid rgba(255, 255, 255, 0.16)',
    pointerEvents: holdMode ? 'none' : 'auto',
  })

  const dot = document.createElement('span')
  Object.assign(dot.style, {
    width: '8px',
    height: '8px',
    borderRadius: '999px',
    background: '#ef4444',
    display: 'inline-block',
    flexShrink: '0',
  })
  pill.appendChild(dot)

  const label = document.createElement('span')
  Object.assign(label.style, { overflow: 'hidden', textOverflow: 'ellipsis', minWidth: '0' })
  label.textContent = holdMode ? 'Move mouse to draw & speak · release Shift to post' : 'Draw & speak'
  pill.appendChild(label)

  if (!holdMode) {
    pill.appendChild(
      makePillButton(
        'Done',
        {
          border: 'none',
          borderRadius: '999px',
          minHeight: '32px',
          padding: '6px 14px',
          background: '#10b981',
          color: '#052e16',
          fontWeight: '700',
          fontSize: '13px',
          cursor: 'pointer',
          flexShrink: '0',
        },
        () => onFinish(false),
      ),
    )
    pill.appendChild(
      makePillButton(
        '✕',
        {
          border: 'none',
          background: 'transparent',
          color: '#d1d5db',
          minHeight: '32px',
          minWidth: '32px',
          fontSize: '14px',
          cursor: 'pointer',
          flexShrink: '0',
        },
        () => onFinish(true),
      ),
    )
  }
  return { pill, label }
}

const createScrawlDom = (holdMode: boolean, onFinish: (cancel: boolean) => void): ScrawlDom => {
  const root = document.createElement('div')
  root.id = 'crit-scrawl-overlay'
  Object.assign(root.style, {
    position: 'fixed',
    zIndex: '60',
    pointerEvents: 'auto',
    touchAction: 'none',
    boxSizing: 'border-box',
    outline: '2px solid rgba(239, 68, 68, 0.55)',
    outlineOffset: '-2px',
  })

  const canvas = document.createElement('canvas')
  Object.assign(canvas.style, { width: '100%', height: '100%', display: 'block', cursor: 'crosshair' })
  root.appendChild(canvas)

  const { pill, label } = createScrawlPill(holdMode, onFinish)
  root.appendChild(pill)
  return { root, canvas, label }
}

interface DrawState {
  readonly strokes: Array<Stroke>
  drawing: Stroke | null
  movedEnough: boolean
}

const bindScrawlDrawing = (
  canvas: HTMLCanvasElement,
  frame: HTMLIFrameElement,
  state: DrawState,
  holdMode: boolean,
  redraw: () => void,
): { readonly commitStroke: () => void } => {
  const pointOf = (clientX: number, clientY: number): Point => {
    const r = canvas.getBoundingClientRect()
    return { x: clientX - r.left, y: clientY - r.top }
  }
  const appendPoint = (pt: Point): void => {
    if (state.drawing === null) {
      state.drawing = { points: [pt] }
    } else {
      const prev = state.drawing.points[state.drawing.points.length - 1]
      if (prev !== undefined && Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 2) {
        state.movedEnough = true
        state.drawing.points.push(pt)
      }
    }
    redraw()
  }
  const commitStroke = (): void => {
    if (state.drawing === null) return
    if (state.drawing.points.length > 1) state.strokes.push(state.drawing)
    state.drawing = null
    redraw()
  }

  if (holdMode) {
    const r = frame.getBoundingClientRect()
    if (
      lastClientX !== null &&
      lastClientY !== null &&
      lastClientX >= r.left &&
      lastClientX <= r.right &&
      lastClientY >= r.top &&
      lastClientY <= r.bottom
    ) {
      state.drawing = { points: [{ x: lastClientX - r.left, y: lastClientY - r.top }] }
    }
    canvas.addEventListener('pointermove', (ev) => {
      recordPointerPosition(ev.clientX, ev.clientY)
      appendPoint(pointOf(ev.clientX, ev.clientY))
    })
    canvas.addEventListener('pointerdown', (ev) => {
      commitStroke()
      recordPointerPosition(ev.clientX, ev.clientY)
      state.movedEnough = true
      state.drawing = { points: [pointOf(ev.clientX, ev.clientY)] }
      redraw()
    })
  } else {
    canvas.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 && ev.pointerType === 'mouse') return
      canvas.setPointerCapture(ev.pointerId)
      recordPointerPosition(ev.clientX, ev.clientY)
      state.drawing = { points: [pointOf(ev.clientX, ev.clientY)] }
      redraw()
    })
    canvas.addEventListener('pointermove', (ev) => {
      recordPointerPosition(ev.clientX, ev.clientY)
      if (state.drawing !== null) appendPoint(pointOf(ev.clientX, ev.clientY))
    })
    canvas.addEventListener('pointerup', commitStroke)
    canvas.addEventListener('pointercancel', commitStroke)
  }
  return { commitStroke }
}

const flushScrawlVoice = async (micWasAlreadyOn: boolean): Promise<string> => {
  if (!isVoiceSupported()) return ''
  if (micWasAlreadyOn) {
    await new Promise((resolve) => window.setTimeout(resolve, 300))
    return consumeActiveSpokenText()
  }
  return await stopVoiceAndFlush(700)
}

interface ActiveScrawl {
  readonly holdMode: boolean
  readonly finish: (cancel?: boolean) => void
}

let active: ActiveScrawl | null = null
let shiftDrawEnabled = false

export const isShiftDrawEnabled = (): boolean => shiftDrawEnabled
export const setShiftDrawEnabled = (enabled: boolean): void => {
  shiftDrawEnabled = enabled
}
export const isScrawlOpen = (): boolean => active !== null
export const isScrawlHoldMode = (): boolean => active?.holdMode === true
export const finishScrawlOverlay = (cancel = false): void => active?.finish(cancel)
export const closeScrawlOverlay = (): void => active?.finish(true)

const updatePillLabel = (label: HTMLSpanElement, text: string): void => {
  const trimmed = text.trim()
  if (trimmed !== '') label.textContent = `“${trimmed.length > 44 ? trimmed.slice(-44) : trimmed}”`
}

const bindActiveTranscriptPreview = (label: HTMLSpanElement, micWasAlreadyOn: boolean): (() => void) => {
  if (!micWasAlreadyOn) return () => {}
  const onTranscript = (ev: Event): void => {
    if (!(ev instanceof CustomEvent)) return
    const detail: unknown = ev.detail
    if (typeof detail === 'object' && detail !== null && 'value' in detail && typeof detail.value === 'string') {
      updatePillLabel(label, detail.value)
    }
  }
  window.addEventListener('crit:voice-transcript', onTranscript)
  return () => window.removeEventListener('crit:voice-transcript', onTranscript)
}

const startScrawlVoice = (callbacks: ScrawlCallbacks, label: HTMLSpanElement, micWasAlreadyOn: boolean): void => {
  if (micWasAlreadyOn || !isVoiceSupported()) return
  startVoiceDictation({
    getBaseText: () => '',
    onTranscript: (text) => {
      callbacks.onVoiceTranscript(text)
      updatePillLabel(label, text)
    },
    onStateChange: callbacks.onVoiceState,
    onError: () => {},
  })
}

const completeScrawlCapture = async (
  frame: HTMLIFrameElement,
  state: DrawState,
  micWasAlreadyOn: boolean,
  holdMode: boolean,
  cleanup: () => void,
  callbacks: ScrawlCallbacks,
): Promise<void> => {
  try {
    const hadInk = state.strokes.length > 0 && state.movedEnough
    const r = frame.getBoundingClientRect()
    const captureWork = hadInk ? captureIframeWithInk(frame, state.strokes, r.width, r.height) : Promise.resolve(null)
    const [captured, spokenText] = await Promise.all([captureWork, flushScrawlVoice(micWasAlreadyOn)])
    cleanup()
    const cleanSpoken = spokenText.trim()
    if (captured === null && cleanSpoken === '') {
      callbacks.onClosed()
      return
    }
    if (!holdMode && cleanSpoken === '' && captured !== null) {
      callbacks.onAttachDraft({
        base64: captured.base64,
        contentType: 'image/jpeg',
        anchorText: captured.anchorText,
      })
      return
    }
    callbacks.onAutoPost({
      base64: captured?.base64 ?? null,
      contentType: 'image/jpeg',
      anchorText: captured?.anchorText ?? '',
      spokenText: cleanSpoken,
    })
  } catch (cause: unknown) {
    cleanup()
    callbacks.onError(cause instanceof Error ? cause.message : 'Screenshot capture failed.')
  }
}

export const openScrawlOverlay = (callbacks: ScrawlCallbacks, opts: { readonly holdMode: boolean }): void => {
  if (active !== null) return
  const frame = document.getElementById('crit-viewer-frame')
  if (!(frame instanceof HTMLIFrameElement)) return

  const state: DrawState = { strokes: [], drawing: null, movedEnough: false }
  let finished = false
  const micWasAlreadyOn = isVoiceListening()

  const { root, canvas, label } = createScrawlDom(opts.holdMode, (cancel) => finishScrawlOverlay(cancel))
  const ctx = canvas.getContext('2d')

  const redraw = (): void => {
    if (ctx === null) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    for (const s of state.strokes) drawStroke(ctx, s)
    if (state.drawing !== null) drawStroke(ctx, state.drawing)
  }

  const syncBounds = (): void => {
    const r = frame.getBoundingClientRect()
    root.style.left = `${r.left}px`
    root.style.top = `${r.top}px`
    root.style.width = `${r.width}px`
    root.style.height = `${r.height}px`
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.max(1, Math.round(r.width * dpr))
    canvas.height = Math.max(1, Math.round(r.height * dpr))
    redraw()
  }

  const { commitStroke } = bindScrawlDrawing(canvas, frame, state, opts.holdMode, redraw)
  startScrawlVoice(callbacks, label, micWasAlreadyOn)
  const unbindTranscriptPreview = bindActiveTranscriptPreview(label, micWasAlreadyOn)

  const ro = new ResizeObserver(syncBounds)
  ro.observe(frame)

  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') {
      ev.preventDefault()
      ev.stopPropagation()
      finish(true)
    }
  }

  const cleanup = (): void => {
    ro.disconnect()
    unbindTranscriptPreview()
    window.removeEventListener('resize', syncBounds)
    window.removeEventListener('keydown', onKey, true)
    root.remove()
    if (active?.finish === finish) active = null
  }

  const finish = (cancel = false): void => {
    if (finished) return
    finished = true
    commitStroke()
    if (cancel) {
      if (!micWasAlreadyOn) stopVoiceDictation()
      cleanup()
      callbacks.onClosed()
      return
    }
    label.textContent = state.strokes.length > 0 && state.movedEnough ? 'Capturing…' : 'Finishing voice…'
    completeScrawlCapture(frame, state, micWasAlreadyOn, opts.holdMode, cleanup, callbacks).catch((cause: unknown) => {
      cleanup()
      callbacks.onError(cause instanceof Error ? cause.message : 'Screenshot capture failed.')
    })
  }

  window.addEventListener('resize', syncBounds)
  window.addEventListener('keydown', onKey, true)
  document.body.appendChild(root)
  syncBounds()
  active = { holdMode: opts.holdMode, finish }
}
