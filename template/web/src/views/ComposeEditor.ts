/** Rich Markdown post composer modal: formatting toolbar, Write/Preview tabs, clipboard paste & file attachments. */
import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { type MarkdownTable, tableAt } from '../../../src/MarkdownTable.ts'
import { AppMessage, type AppModel, type ComposeAttachment, type ComposeFormatKind } from '../AppModel.ts'
import { Button, TextArea, TextInput } from '../ui/primitives.ts'
import { renderModalDialog } from './ModalShell.ts'

const formatSize = (bytes: number): string =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1048576).toFixed(1)} MB`

const dataUrlOf = (att: ComposeAttachment): string => `data:${att.contentType};base64,${att.base64}`

const TOOLBAR_ITEMS: ReadonlyArray<{
  readonly kind: typeof ComposeFormatKind.Type
  readonly label: string
  readonly title: string
}> = [
  { kind: 'h2', label: 'H2', title: 'Heading' },
  { kind: 'bold', label: 'B', title: 'Bold' },
  { kind: 'italic', label: 'I', title: 'Italic' },
  { kind: 'code', label: '</>', title: 'Code' },
  { kind: 'quote', label: '“”', title: 'Quote' },
  { kind: 'list', label: '•', title: 'List' },
  { kind: 'link', label: 'Link', title: 'Link' },
]

const resolvePreviewImageSrc = (rawSrc: string, attachments: ReadonlyMap<string, ComposeAttachment>): string => {
  const local = attachments.get(rawSrc)
  if (local !== undefined) return dataUrlOf(local)
  return /^https?:\/\//iu.test(rawSrc) ? rawSrc : ''
}

const renderInlineToken = (
  h: Html.H<AppMessage>,
  token: string,
  attachments: ReadonlyMap<string, ComposeAttachment>,
): View.Input<AppMessage> => {
  if (token.startsWith('![')) {
    const parsed = /^!\[([^\]]*)\]\(([^)]+)\)$/u.exec(token)
    const alt = parsed?.[1] ?? ''
    const rawSrc = parsed?.[2]?.trim() ?? ''
    const src = resolvePreviewImageSrc(rawSrc, attachments)
    return src !== ''
      ? h.img.attr('src', src).attr('alt', alt).class('my-2 max-h-64 rounded-lg border border-border')
      : h.span.class('text-xs text-muted-foreground').children(`[image: ${alt || rawSrc}]`)
  }
  if (token.startsWith('[')) {
    const parsed = /^\[([^\]]+)\]\(([^)]+)\)$/u.exec(token)
    return h.span.class('underline text-sky-600 dark:text-sky-400').children(parsed?.[1] ?? token)
  }
  if (token.startsWith('`')) {
    return h.code.class('rounded bg-muted px-1 py-0.5 font-mono text-xs').children(token.slice(1, -1))
  }
  return h.strong.class('font-semibold').children(token.slice(2, -2))
}

const renderInlinePreview = (
  h: Html.H<AppMessage>,
  text: string,
  attachments: ReadonlyMap<string, ComposeAttachment>,
): ReadonlyArray<View.Input<AppMessage>> => {
  const tokenRe = /(!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)|`[^`]+`|\*\*[^*]+\*\*)/gu
  const parts: Array<View.Input<AppMessage>> = []
  let last = 0
  for (const match of text.matchAll(tokenRe)) {
    const start = match.index
    if (start > last) parts.push(text.slice(last, start))
    const token = match[0]
    parts.push(renderInlineToken(h, token, attachments))
    last = start + token.length
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}

const consumePreviewFence = (
  h: Html.H<AppMessage>,
  lines: ReadonlyArray<string>,
  start: number,
): { readonly next: number; readonly node: View.Input<AppMessage> } => {
  const codeLines: Array<string> = []
  let i = start + 1
  while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
    codeLines.push(lines[i] ?? '')
    i += 1
  }
  return {
    next: i + 1,
    node: h.pre
      .class('overflow-x-auto rounded-lg border border-border bg-muted/50 p-2.5 text-xs font-mono')
      .children(codeLines.join('\n')),
  }
}

const consumePreviewList = (
  h: Html.H<AppMessage>,
  lines: ReadonlyArray<string>,
  start: number,
  byPath: ReadonlyMap<string, ComposeAttachment>,
): { readonly next: number; readonly node: View.Input<AppMessage> } => {
  const items: Array<View.Input<AppMessage>> = []
  let i = start
  while (i < lines.length && /^\s*[-*]\s+/u.test(lines[i] ?? '')) {
    const text = (lines[i] ?? '').replace(/^\s*[-*]\s+/u, '')
    items.push(h.li.class('ml-4 list-disc').children(...renderInlinePreview(h, text, byPath)))
    i += 1
  }
  return { next: i, node: h.ul.class('flex flex-col gap-0.5 text-sm').children(...items) }
}

const renderPreviewTable = (
  h: Html.H<AppMessage>,
  table: MarkdownTable,
  byPath: ReadonlyMap<string, ComposeAttachment>,
) => {
  const row = (cells: ReadonlyArray<string>, header: boolean) =>
    h.tr.children(
      ...cells.map((text, column) => {
        const cell = header ? h.th.attr('scope', 'col').class('bg-muted/50 font-semibold') : h.td
        return cell
          .class('border border-border px-2 py-1 align-top')
          .style({ textAlign: table.alignments[column] ?? 'left' })
          .children(...renderInlinePreview(h, text, byPath))
      }),
    )
  return h.div
    .class('shrink-0 overflow-x-auto')
    .children(
      h.table
        .class('w-full border-collapse text-sm')
        .children(
          h.thead.children(row(table.header, true)),
          h.tbody.children(...table.rows.map((cells) => row(cells, false))),
        ),
    )
}

const nextPreviewBlock = (
  h: Html.H<AppMessage>,
  lines: ReadonlyArray<string>,
  start: number,
  byPath: ReadonlyMap<string, ComposeAttachment>,
): { readonly next: number; readonly node: View.Input<AppMessage> } => {
  const line = lines[start] ?? ''
  if (line.trim().startsWith('```')) return consumePreviewFence(h, lines, start)
  const heading = /^(#{1,4})\s+(.+)$/u.exec(line)
  if (heading !== null) {
    return {
      next: start + 1,
      node: h.div
        .class('text-base font-semibold text-foreground pt-1')
        .children(...renderInlinePreview(h, heading[2] ?? '', byPath)),
    }
  }
  if (/^\s*[-*]\s+/u.test(line)) return consumePreviewList(h, lines, start, byPath)
  if (/^\s*>\s?/u.test(line)) {
    const text = line.replace(/^\s*>\s?/u, '')
    return {
      next: start + 1,
      node: h.blockquote
        .class('border-l-2 border-border pl-3 italic text-sm text-muted-foreground')
        .children(...renderInlinePreview(h, text, byPath)),
    }
  }
  const table = tableAt(lines, start)
  if (table !== undefined) return { next: table.next, node: renderPreviewTable(h, table, byPath) }
  return {
    next: start + 1,
    node: h.p.class('text-sm leading-relaxed text-foreground').children(...renderInlinePreview(h, line, byPath)),
  }
}

const renderMarkdownPreview = (h: Html.H<AppMessage>, body: string, attachments: ReadonlyArray<ComposeAttachment>) => {
  if (body.trim() === '') {
    return h.p.class('py-10 text-center text-xs text-muted-foreground').children('Nothing to preview yet.')
  }
  const byPath = new Map(attachments.map((att) => [att.path, att]))
  const lines = body.replaceAll('\r\n', '\n').split('\n')
  const nodes: Array<View.Input<AppMessage>> = []
  let i = 0
  while (i < lines.length) {
    if ((lines[i] ?? '').trim() === '') {
      i += 1
      continue
    }
    const block = nextPreviewBlock(h, lines, i, byPath)
    nodes.push(block.node)
    i = block.next
  }
  return h.div
    .class(
      'min-h-[180px] max-h-[45dvh] overflow-y-auto rounded-lg border border-border bg-card/40 p-3 flex flex-col gap-2',
    )
    .children(...nodes)
}

const renderAttachmentsStrip = (h: Html.H<AppMessage>, attachments: ReadonlyArray<ComposeAttachment>) =>
  attachments.length > 0 &&
  h.div.class('flex flex-wrap gap-2').children(
    ...attachments.map((att) =>
      h.div
        .class('flex items-center gap-2 rounded-lg border border-border bg-muted/40 p-1.5 pr-2 text-xs max-w-full')
        .children(
          att.contentType.startsWith('image/')
            ? h.img.attr('src', dataUrlOf(att)).attr('alt', att.name).class('size-9 rounded object-cover shrink-0')
            : h.span
                .class('inline-flex size-9 shrink-0 items-center justify-center rounded bg-secondary text-sm')
                .children('📄'),
          h.div
            .class('min-w-0 flex flex-col')
            .children(
              h.span.class('truncate max-w-[160px] font-medium text-foreground').children(att.name),
              h.span.class('text-[10px] text-muted-foreground').children(formatSize(att.size)),
            ),
          Button(h, {
            variant: 'ghost',
            size: 'icon-xs',
            title: 'Remove attachment',
            onPress: AppMessage.RemovedComposeAttachment({ path: att.path }),
          }).children('✕'),
        ),
    ),
  )

const renderEditorToolbar = (h: Html.H<AppMessage>, model: AppModel) =>
  h.div
    .class(
      'flex flex-wrap items-center justify-between gap-1.5 rounded-t-lg border border-b-0 border-border bg-muted/30 px-2 py-1.5',
    )
    .children(
      h.div.class('flex items-center gap-1').children(
        Button(h, {
          variant: model.composeTab === 'write' ? 'secondary' : 'ghost',
          size: 'xs',
          onPress: AppMessage.SelectedComposeTab({ tab: 'write' }),
        }).children('Write'),
        Button(h, {
          variant: model.composeTab === 'preview' ? 'secondary' : 'ghost',
          size: 'xs',
          onPress: AppMessage.SelectedComposeTab({ tab: 'preview' }),
        }).children('Preview'),
      ),
      h.div.class('flex flex-wrap items-center gap-0.5').children(
        ...(model.composeTab === 'write'
          ? TOOLBAR_ITEMS.map((item) =>
              Button(h, {
                variant: 'ghost',
                size: 'xs',
                title: item.title,
                class: 'px-1.5 font-mono text-[11px]',
                onPress: AppMessage.ClickedComposeFormat({ kind: item.kind }),
              }).children(item.label),
            )
          : []),
        Button(h, {
          variant: 'outline',
          size: 'xs',
          title: 'Attach image or file',
          onPress: AppMessage.ClickedAttachFile(),
        }).children('📎 Attach'),
      ),
    )

export const renderComposeModal = (h: Html.H<AppMessage>, model: AppModel) =>
  renderModalDialog(h, {
    key: 'compose-modal',
    open: model.composeOpen,
    onClose: AppMessage.ClosedCompose(),
    title: 'New post',
    subtitle: 'Write in Markdown, paste screenshots (⌘V), drop files, or reference other posts with [[slug]].',
    content: h.div.class('flex flex-col gap-3').children(
      h.input.attr('id', 'crit-compose-file').attr('type', 'file').attr('multiple', 'true').class('hidden'),
      TextInput(h, {
        value: model.composeTitle,
        placeholder: 'Headline (e.g. Auth timeout findings)',
        class: 'text-base sm:text-sm',
        onInput: (value) => AppMessage.ChangedComposeField({ field: 'title', value }),
      }),
      h.div.class('grid grid-cols-1 gap-2 sm:grid-cols-2').children(
        TextInput(h, {
          value: model.composeChannel,
          placeholder: 'Channel (e.g. auth, ui, research)',
          class: 'text-base sm:text-sm',
          onInput: (value) => AppMessage.ChangedComposeField({ field: 'channel', value }),
        }),
        TextInput(h, {
          value: model.composeRefs,
          placeholder: 'Builds on slugs (comma-separated)',
          class: 'text-base sm:text-sm',
          onInput: (value) => AppMessage.ChangedComposeField({ field: 'refs', value }),
        }),
      ),
      h.div.class('flex flex-col').children(
        renderEditorToolbar(h, model),
        model.composeTab === 'preview'
          ? renderMarkdownPreview(h, model.composeBody, model.composeAttachments)
          : TextArea(h, {
              id: 'crit-compose-body',
              value: model.composeBody,
              rows: 8,
              class: 'rounded-t-none text-base sm:text-sm font-mono',
              placeholder: 'Write in Markdown… Paste an image (⌘V) or drop files here to attach.',
              onInput: (value) => AppMessage.ChangedComposeField({ field: 'body', value }),
            }),
      ),
      renderAttachmentsStrip(h, model.composeAttachments),
      h.div.class('flex flex-wrap items-center justify-between gap-2 pt-1').children(
        h.span.class('text-[11px] text-muted-foreground').children('Paste images (⌘V) or drop files up to 4 MB'),
        h.div.class('flex items-center gap-2').children(
          Button(h, { variant: 'outline', onPress: AppMessage.ClosedCompose() }).children('Cancel'),
          Button(h, {
            variant: 'default',
            props: { disabled: model.busy || model.composeTitle.trim() === '' || model.composeBody.trim() === '' },
            onPress: AppMessage.SubmittedCompose(),
          }).children(model.busy ? 'Publishing…' : 'Publish post'),
        ),
      ),
    ),
  })
