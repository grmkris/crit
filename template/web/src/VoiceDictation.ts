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

interface ActiveSession {
  readonly rec: SpeechRecognitionLike
  readonly prefix: string
  finalText: string
  latestInterim: string
  readonly callbacks: VoiceCallbacks
  readonly doneWaiters: Array<() => void>
}

let active: ActiveSession | null = null
let activeLang: VoiceLang = 'en-US'

export const isVoiceListening = (): boolean => active !== null

export const setVoiceLang = (lang: VoiceLang): void => {
  activeLang = lang
  if (active !== null) active.rec.lang = lang
}

const currentSpokenOf = (session: ActiveSession): string => `${session.finalText}${session.latestInterim}`.trim()

const clearSession = (session: ActiveSession): void => {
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
  active.finalText = ''
  active.latestInterim = ''
  return spoken
}

export const stopVoiceDictation = (): void => {
  if (active === null) return
  const session = active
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

const bindSessionEvents = (session: ActiveSession): void => {
  session.rec.addEventListener('result', (ev) => {
    let interim = ''
    for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
      const res = ev.results[i]
      const text = res?.[0]?.transcript ?? ''
      if (text === '') continue
      if (res?.isFinal === true) session.finalText += `${text.trim()} `
      else interim += text
    }
    session.latestInterim = interim
    const combined = `${session.prefix}${session.finalText}${session.latestInterim}`.trimEnd()
    session.callbacks.onTranscript(combined)
  })

  session.rec.addEventListener('error', (ev) => {
    if (ev.error === 'aborted' || ev.error === 'no-speech') return
    const msg =
      ev.error === 'not-allowed'
        ? 'Microphone permission denied. Allow mic access in your browser to dictate.'
        : `Voice dictation error: ${ev.error}`
    session.callbacks.onError(msg)
    clearSession(session)
  })

  session.rec.addEventListener('end', () => clearSession(session))
}

export const startVoiceDictation = (callbacks: VoiceCallbacks): boolean => {
  if (active !== null) return true
  const Ctor = recognitionCtor()
  if (Ctor === undefined) {
    callbacks.onError('Voice dictation is not supported in this browser (try Chrome, Arc, Edge, or Safari).')
    return false
  }
  const baseRaw = callbacks.getBaseText().trimEnd()
  const rec = new Ctor()
  rec.lang = activeLang
  rec.continuous = true
  rec.interimResults = true

  const session: ActiveSession = {
    rec,
    prefix: baseRaw === '' ? '' : `${baseRaw} `,
    finalText: '',
    latestInterim: '',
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
