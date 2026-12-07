/**
 * Browser Web Speech API dictation controller (`SpeechRecognition` / `webkitSpeechRecognition`).
 * Supports both manual toggle (always-on speaking) and hold-Shift / touch Scrawl capture with clean
 * final-phrase flushing when stopping so the last spoken words are never cut off.
 */

export type VoiceLang = 'en-US' | 'sl-SI'

interface SpeechRecognitionAlt {
  readonly transcript: string
}

interface SpeechRecognitionRes {
  readonly isFinal: boolean
  readonly 0?: SpeechRecognitionAlt
}

interface SpeechRecognitionEv {
  readonly resultIndex: number
  readonly results: { readonly length: number; readonly [index: number]: SpeechRecognitionRes | undefined }
}

interface SpeechRecognitionErrEv {
  readonly error: string
}

interface SpeechRecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  addEventListener: {
    (type: 'result', listener: (ev: SpeechRecognitionEv) => void): void
    (type: 'error', listener: (ev: SpeechRecognitionErrEv) => void): void
    (type: 'end', listener: () => void): void
  }
  start: () => void
  stop: () => void
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionCtor
    webkitSpeechRecognition?: SpeechRecognitionCtor
  }
}

const recognitionCtor = (): SpeechRecognitionCtor | undefined => {
  if (typeof window === 'undefined') return undefined
  return window.SpeechRecognition ?? window.webkitSpeechRecognition
}

export const isVoiceSupported = (): boolean => recognitionCtor() !== undefined

export interface VoiceCallbacks {
  readonly getBaseText: () => string
  readonly onTranscript: (fullText: string) => void
  readonly onStateChange: (listening: boolean) => void
  readonly onError: (message: string) => void
}

export interface VoiceStartOptions {
  readonly autoRestart?: boolean
}

interface ActiveSession {
  rec: SpeechRecognitionLike
  prefix: string
  finalText: string
  latestInterim: string
  latestInterimIndex: number | null
  consumedInterimIndex: number | null
  consumedInterimPrefix: string
  autoRestart: boolean
  manualStop: boolean
  restartTimer: number | null
  readonly callbacks: VoiceCallbacks
  readonly doneWaiters: Array<() => void>
}

let active: ActiveSession | null = null
let activeLang: VoiceLang = 'en-US'

export const isVoiceListening = (): boolean => active !== null

export const setVoiceLang = (lang: VoiceLang): void => {
  activeLang = lang
  if (active === null) return
  active.rec.lang = lang
  if (active.autoRestart && !active.manualStop) {
    try {
      active.rec.stop()
    } catch {
      // Already restarting
    }
  }
}

const currentSpokenOf = (session: ActiveSession): string => `${session.finalText}${session.latestInterim}`.trim()

const stripConsumedPrefix = (text: string, consumed: string): string => {
  const needle = consumed.trim()
  if (needle === '') return text
  const trimmed = text.trimStart()
  if (trimmed.toLowerCase().startsWith(needle.toLowerCase())) {
    return trimmed.slice(needle.length).trimStart()
  }
  return text
}

const clearSession = (session: ActiveSession): void => {
  if (session.restartTimer !== null) {
    window.clearTimeout(session.restartTimer)
    session.restartTimer = null
  }
  if (active === session) {
    active = null
    session.callbacks.onStateChange(false)
  }
  for (const resolve of session.doneWaiters.splice(0)) resolve()
}

/** Consumes and resets the accumulated spoken buffer during an always-on session (e.g. after a Shift scrawl posts). */
export const consumeActiveSpokenText = (): string => {
  if (active === null) return ''
  const spoken = currentSpokenOf(active)
  const rawInterim = active.latestInterim.trim()
  active.prefix = ''
  active.finalText = ''
  active.latestInterim = ''
  if (active.latestInterimIndex !== null && rawInterim !== '') {
    active.consumedInterimIndex = active.latestInterimIndex
    active.consumedInterimPrefix = rawInterim
  }
  return spoken
}

export const stopVoiceDictation = (): void => {
  if (active === null) return
  const session = active
  session.manualStop = true
  session.autoRestart = false
  if (session.restartTimer !== null) {
    clearSession(session)
    return
  }
  try {
    session.rec.stop()
  } catch {
    clearSession(session)
  }
}

/**
 * Stops the active recognition session and waits briefly (up to `maxWaitMs`) for the browser
 * to flush its final speech result, then returns the captured spoken phrase.
 */
export const stopVoiceAndFlush = async (maxWaitMs = 750): Promise<string> => {
  const session = active
  if (session === null) return ''
  session.manualStop = true
  session.autoRestart = false
  const wait = new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, maxWaitMs)
    session.doneWaiters.push(() => {
      window.clearTimeout(timer)
      resolve()
    })
  })
  try {
    session.rec.stop()
  } catch {
    // Already stopped
  }
  await wait
  const spoken = currentSpokenOf(session)
  clearSession(session)
  return spoken
}

const createRecognition = (): SpeechRecognitionLike | undefined => {
  const Ctor = recognitionCtor()
  if (Ctor === undefined) return undefined
  const rec = new Ctor()
  rec.lang = activeLang
  rec.continuous = true
  rec.interimResults = true
  return rec
}

const resolveResultText = (session: ActiveSession, idx: number, res: SpeechRecognitionRes | undefined): string => {
  const raw = res?.[0]?.transcript ?? ''
  if (raw === '' || session.consumedInterimIndex !== idx) return raw
  const cleaned = stripConsumedPrefix(raw, session.consumedInterimPrefix)
  if (res?.isFinal === true) {
    session.consumedInterimIndex = null
    session.consumedInterimPrefix = ''
  }
  return cleaned
}

const scheduleAutoRestart = (session: ActiveSession): void => {
  if (session.latestInterim.trim() !== '') {
    session.finalText += `${session.latestInterim.trim()} `
  }
  session.latestInterim = ''
  session.latestInterimIndex = null
  session.consumedInterimIndex = null
  session.consumedInterimPrefix = ''
  session.restartTimer = window.setTimeout(() => {
    session.restartTimer = null
    if (active !== session || session.manualStop || !session.autoRestart) return
    const nextRec = createRecognition()
    if (nextRec === undefined) {
      clearSession(session)
      return
    }
    session.rec = nextRec
    bindSessionEvents(session)
    try {
      nextRec.start()
    } catch {
      clearSession(session)
    }
  }, 150)
}

const handleResult = (session: ActiveSession, ev: SpeechRecognitionEv): void => {
  let interim = ''
  let interimIdx: number | null = null
  for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
    const res = ev.results[i]
    const text = resolveResultText(session, i, res)
    if (text === '') continue
    if (res?.isFinal === true) session.finalText += `${text.trim()} `
    else {
      interim += text
      interimIdx = i
    }
  }
  session.latestInterim = interim
  session.latestInterimIndex = interimIdx
  const combined = `${session.prefix}${session.finalText}${session.latestInterim}`.trimEnd()
  session.callbacks.onTranscript(combined)
}

const bindSessionEvents = (session: ActiveSession): void => {
  session.rec.addEventListener('result', (ev) => handleResult(session, ev))

  session.rec.addEventListener('error', (ev) => {
    if (ev.error === 'aborted' || ev.error === 'no-speech') return
    const msg =
      ev.error === 'not-allowed'
        ? 'Microphone permission denied. Allow mic access in your browser to dictate.'
        : `Voice dictation error: ${ev.error}`
    session.autoRestart = false
    session.callbacks.onError(msg)
    clearSession(session)
  })

  session.rec.addEventListener('end', () => {
    if (active === session && session.autoRestart && !session.manualStop) {
      scheduleAutoRestart(session)
      return
    }
    clearSession(session)
  })
}

export const startVoiceDictation = (callbacks: VoiceCallbacks, options: VoiceStartOptions = {}): boolean => {
  if (active !== null) {
    if (options.autoRestart === true) active.autoRestart = true
    return true
  }
  const rec = createRecognition()
  if (rec === undefined) {
    callbacks.onError('Voice dictation is not supported in this browser (try Chrome, Arc, Edge, or Safari).')
    return false
  }
  const baseRaw = callbacks.getBaseText().trimEnd()

  const session: ActiveSession = {
    rec,
    prefix: baseRaw === '' ? '' : `${baseRaw} `,
    finalText: '',
    latestInterim: '',
    latestInterimIndex: null,
    consumedInterimIndex: null,
    consumedInterimPrefix: '',
    autoRestart: options.autoRestart === true,
    manualStop: false,
    restartTimer: null,
    callbacks,
    doneWaiters: [],
  }
  bindSessionEvents(session)

  active = session
  callbacks.onStateChange(true)
  try {
    rec.start()
  } catch (cause) {
    clearSession(session)
    callbacks.onError(cause instanceof Error ? cause.message : 'Could not start microphone.')
    return false
  }
  return true
}

export const toggleVoiceDictation = (callbacks: VoiceCallbacks): boolean => {
  if (active !== null) {
    stopVoiceDictation()
    return false
  }
  return startVoiceDictation(callbacks)
}
