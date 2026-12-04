/** Clipboard paste, drag-and-drop, and file-picker ingestion for Markdown post attachments (base64, max 4 MB/file). */
import { Effect, Queue as Q, type Queue } from 'effect'
import { AppMessage, type ComposeAttachment } from './AppModel.ts'

const MAX_ATTACH_BYTES = 4 * 1024 * 1024

const extForMime = (mime: string): string => {
  if (mime === 'image/png') return 'png'
  if (mime === 'image/jpeg') return 'jpg'
  if (mime === 'image/webp') return 'webp'
  if (mime === 'image/gif') return 'gif'
  if (mime === 'image/svg+xml') return 'svg'
  if (mime === 'application/pdf') return 'pdf'
  if (mime === 'text/plain') return 'txt'
  if (mime === 'text/markdown') return 'md'
  return 'bin'
}

const sanitizeFileName = (rawName: string, mime: string, index: number): string => {
  const cleaned = rawName
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9._-]+/gu, '-')
    .replaceAll(/^-+|-+$/gu, '')
    .replaceAll(/\.{2,}/gu, '.')
  if (cleaned !== '' && cleaned !== 'image.png' && cleaned !== 'blob') return cleaned.slice(0, 80)
  const stamp = Date.now().toString(36).slice(-5)
  return `paste-${stamp}-${index + 1}.${extForMime(mime)}`
}

const bytesToBase64 = (bytes: Uint8Array): string => {
  const chunk = 0x8000
  const parts: Array<string> = []
  for (let i = 0; i < bytes.length; i += chunk) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunk)))
  }
  return btoa(parts.join(''))
}

const snippetFor = (att: ComposeAttachment): string =>
  att.contentType.startsWith('image/') ? `![${att.name}](${att.path})` : `[${att.name}](${att.path})`

const insertIntoTextarea = (snippets: ReadonlyArray<string>): string => {
  const joined = snippets.join('\n')
  const box = document.getElementById('crit-compose-body')
  if (!(box instanceof HTMLTextAreaElement)) return joined
  const start = box.selectionStart ?? box.value.length
  const end = box.selectionEnd ?? box.value.length
  const before = box.value.slice(0, start)
  const after = box.value.slice(end)
  const lead = before === '' || before.endsWith('\n') ? '' : '\n'
  const trail = after === '' || after.startsWith('\n') ? '' : '\n'
  const next = `${before}${lead}${joined}${trail}${after}`
  box.value = next
  const cursor = before.length + lead.length + joined.length
  box.focus()
  box.setSelectionRange(cursor, cursor)
  return next
}

const readFileList = async (files: ReadonlyArray<File>): Promise<ReadonlyArray<ComposeAttachment>> => {
  const out: Array<ComposeAttachment> = []
  for (const [index, file] of files.entries()) {
    if (file.size > MAX_ATTACH_BYTES) {
      throw new Error(`"${file.name || 'file'}" exceeds the 4 MB browser attachment limit.`)
    }
    const contentType = file.type || 'application/octet-stream'
    const name = sanitizeFileName(file.name, contentType, index)
    const buffer = await file.arrayBuffer()
    out.push({
      path: `assets/${name}`,
      name,
      contentType,
      base64: bytesToBase64(new Uint8Array(buffer)),
      size: buffer.byteLength,
    })
  }
  return out
}

const ingestFiles = (files: ReadonlyArray<File>, queue: Queue.Enqueue<AppMessage>): void => {
  if (files.length === 0) return
  Effect.runFork(
    Effect.tryPromise({
      try: () => readFileList(files),
      catch: (err) => (err instanceof Error ? err.message : String(err)),
    }).pipe(
      Effect.match({
        onSuccess: (attachments) => {
          const body = insertIntoTextarea(attachments.map(snippetFor))
          Q.offerUnsafe(queue, AppMessage.AttachedComposeFiles({ files: [...attachments], body }))
        },
        onFailure: (message) => Q.offerUnsafe(queue, AppMessage.FailedAction({ message })),
      }),
    ),
  )
}

const onComposeDragOver = (ev: DragEvent): void => {
  if (ev.target instanceof HTMLTextAreaElement && ev.target.id === 'crit-compose-body') ev.preventDefault()
}

const clipboardFilesOf = (ev: ClipboardEvent): ReadonlyArray<File> => {
  const files: Array<File> = []
  for (const item of Array.from(ev.clipboardData?.items ?? [])) {
    if (item.kind !== 'file') continue
    const file = item.getAsFile()
    if (file !== null) files.push(file)
  }
  return files
}

/** Attaches clipboard paste, drag-and-drop, and file-picker listeners for the Compose Markdown editor. */
export const bindComposeFileEvents = (queue: Queue.Enqueue<AppMessage>): (() => void) => {
  const onPaste = (ev: ClipboardEvent): void => {
    if (!(ev.target instanceof HTMLTextAreaElement) || ev.target.id !== 'crit-compose-body') return
    const files = clipboardFilesOf(ev)
    if (files.length === 0) return
    ev.preventDefault()
    ingestFiles(files, queue)
  }
  const onDrop = (ev: DragEvent): void => {
    if (!(ev.target instanceof HTMLTextAreaElement) || ev.target.id !== 'crit-compose-body') return
    const files = Array.from(ev.dataTransfer?.files ?? [])
    if (files.length === 0) return
    ev.preventDefault()
    ingestFiles(files, queue)
  }
  const onChange = (ev: Event): void => {
    if (!(ev.target instanceof HTMLInputElement) || ev.target.id !== 'crit-compose-file') return
    const files = Array.from(ev.target.files ?? [])
    ev.target.value = ''
    ingestFiles(files, queue)
  }
  window.addEventListener('paste', onPaste)
  window.addEventListener('dragover', onComposeDragOver)
  window.addEventListener('drop', onDrop)
  window.addEventListener('change', onChange)
  return () => {
    window.removeEventListener('paste', onPaste)
    window.removeEventListener('dragover', onComposeDragOver)
    window.removeEventListener('drop', onDrop)
    window.removeEventListener('change', onChange)
  }
}
