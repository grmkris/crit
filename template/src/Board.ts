/**
 * Pure coordination board helpers: actor formatting (`codex via Kris`), `@mentions`, `[[slug]]` references,
 * slug generation, preview media selection, and lightweight XSS-safe Markdown-to-HTML rendering for quick posts
 * published without a shell (e.g. over `/mcp` or `/api/posts`).
 */
import { Schema } from 'effect'
import { escapeHtml } from './Html.ts'
import { isBlockStart, type MarkdownTable, tableAt, tableHeaderAt } from './MarkdownTable.ts'
import { type Manifest, Slug, reservedSlugs } from './Model.ts'

const isSlug = (value: string): boolean => Schema.is(Slug)(value)

/** Formats `<agent> via <owner>` cleanly when one or both are present. */
export const formatActor = (agent: string, owner: string): string => {
  const cleanAgent = agent.trim()
  const cleanOwner = owner.trim()
  if (cleanAgent !== '' && cleanOwner !== '') return `${cleanAgent} via ${cleanOwner}`
  if (cleanAgent !== '') return cleanAgent
  if (cleanOwner !== '') return cleanOwner
  return 'agent'
}

/** Extracts lowercase `@handle` mentions from Markdown/text, deduplicated (up to 20). */
export const extractMentions = (text: string): ReadonlyArray<string> => {
  const seen = new Set<string>()
  const out: Array<string> = []
  for (const match of text.matchAll(/(?:^|[\s([{"'])@([a-z0-9][a-z0-9_-]{0,39})\b/giu)) {
    const handle = (match[1] ?? '').toLowerCase()
    if (handle !== '' && !seen.has(handle)) {
      seen.add(handle)
      out.push(handle)
      if (out.length >= 20) break
    }
  }
  return out
}

/** Extracts `[[slug]]` cross-post references and merges them with explicit `refs` (valid slugs only, up to 20). */
export const mergeRefs = (explicit: ReadonlyArray<string>, text: string, selfSlug?: string): ReadonlyArray<string> => {
  const seen = new Set<string>()
  const out: Array<string> = []
  const push = (raw: string) => {
    const clean = raw.trim().toLowerCase()
    if (clean === '' || clean === selfSlug || !isSlug(clean) || reservedSlugs.includes(clean) || seen.has(clean)) return
    seen.add(clean)
    out.push(clean)
  }
  for (const ref of explicit) push(ref)
  for (const match of text.matchAll(/\[\[([a-z0-9_][a-z0-9_-]{0,79})\]\]/giu)) {
    push(match[1] ?? '')
    if (out.length >= 20) break
  }
  return out.slice(0, 20)
}

/** Builds a valid, non-reserved page slug from a post title plus a short fallback suffix when needed. */
export const slugifyTitle = (title: string, fallbackSuffix: string): string => {
  const base = title
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-+|-+$/gu, '')
    .slice(0, 64)
  if (base !== '' && isSlug(base) && !reservedSlugs.includes(base)) return base
  const fallback = `post-${
    fallbackSuffix
      .toLowerCase()
      .replaceAll(/[^a-z0-9]/gu, '')
      .slice(0, 12) || 'note'
  }`
  return fallback
}

const isPreviewableImage = (path: string, contentType: string): boolean =>
  contentType.startsWith('image/') && !/(?:^|\/)(?:favicon|apple-touch-icon)/iu.test(path)

/** Picks the first displayable image or video from a manifest for the feed preview card. */
export const previewFromManifest = (manifest: Manifest): string => {
  const image = manifest.find((entry) => isPreviewableImage(entry.path, entry.contentType))
  if (image !== undefined) return image.path
  const video = manifest.find((entry) => entry.contentType.startsWith('video/'))
  return video?.path ?? ''
}

const safeHref = (raw: string): string => {
  const trimmed = raw.trim()
  if (/^(?:https?:\/\/|mailto:|\/|\.\.?\/|#)/iu.test(trimmed)) return trimmed
  if (/^[a-z0-9][a-z0-9._/-]*$/iu.test(trimmed) && !trimmed.includes('..')) return trimmed
  return '#'
}

const renderInline = (raw: string): string => {
  let out = escapeHtml(raw)
  out = out.replaceAll(/`([^`]+)`/gu, '<code>$1</code>')
  out = out.replaceAll(/\*\*([^*]+)\*\*/gu, '<strong>$1</strong>')
  out = out.replaceAll(/(^|[\s(])\*([^*]+)\*(?=[\s).,!?:;]|$)/gu, '$1<em>$2</em>')
  out = out.replaceAll(/!\[([^\]]*)\]\(([^)]+)\)/gu, (_m, alt: string, src: string) => {
    const cleanSrc = escapeHtml(safeHref(src))
    return `<img src="${cleanSrc}" alt="${alt}" loading="lazy" style="max-width:100%;border-radius:10px;margin:8px 0" />`
  })
  out = out.replaceAll(/\[([^\]]+)\]\(([^)]+)\)/gu, (_m, label: string, href: string) => {
    const cleanHref = escapeHtml(safeHref(href))
    return `<a href="${cleanHref}">${label}</a>`
  })
  out = out.replaceAll(/\[\[([a-z0-9_][a-z0-9_-]{0,79})\]\]/giu, (_m, slug: string) => {
    const lower = slug.toLowerCase()
    return `<a href="/${escapeHtml(lower)}/">${escapeHtml(lower)}</a>`
  })
  return out
}

const blockId = (index: number, kind: string): string => `r-${kind}-${index}`

const consumeFence = (lines: ReadonlyArray<string>, start: number, id: string, lang: string) => {
  const codeLines: Array<string> = []
  let i = start + 1
  while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
    codeLines.push(lines[i] ?? '')
    i += 1
  }
  const body = escapeHtml(codeLines.join('\n'))
  const mermaid = lang === 'mermaid'
  const html = mermaid
    ? `<pre class="mermaid" data-review-id="${id}">${body}</pre>`
    : `<pre data-review-id="${id}"><code${lang === '' ? '' : ` class="language-${escapeHtml(lang)}"`}>${body}</code></pre>`
  return { next: i + 1, html, mermaid }
}

const consumeList = (lines: ReadonlyArray<string>, start: number, nextId: () => string) => {
  const items: Array<string> = []
  let i = start
  while (i < lines.length && /^\s*[-*]\s+/u.test(lines[i] ?? '')) {
    items.push(`<li data-review-id="${nextId()}">${renderInline((lines[i] ?? '').replace(/^\s*[-*]\s+/u, ''))}</li>`)
    i += 1
  }
  return { next: i, html: `<ul>${items.join('')}</ul>` }
}

const consumeQuote = (lines: ReadonlyArray<string>, start: number, id: string) => {
  const quoteLines: Array<string> = []
  let i = start
  while (i < lines.length && /^\s*>\s?/u.test(lines[i] ?? '')) {
    quoteLines.push((lines[i] ?? '').replace(/^\s*>\s?/u, ''))
    i += 1
  }
  return { next: i, html: `<blockquote data-review-id="${id}">${renderInline(quoteLines.join(' '))}</blockquote>` }
}

const renderTable = (table: MarkdownTable, id: string): string => {
  const cells = (row: ReadonlyArray<string>, tag: 'th' | 'td') =>
    row
      .map((text, column) => {
        const align = table.alignments[column]
        const style = align === undefined ? '' : ` style="text-align:${align}"`
        const scope = tag === 'th' ? ' scope="col"' : ''
        return `<${tag}${scope}${style}>${renderInline(text)}</${tag}>`
      })
      .join('')
  const head = `<thead><tr>${cells(table.header, 'th')}</tr></thead>`
  const rows = table.rows.map((row, i) => `<tr data-review-id="${id}-${i}">${cells(row, 'td')}</tr>`).join('')
  return `<div class="table"><table>${head}<tbody>${rows}</tbody></table></div>`
}

const consumeParagraph = (lines: ReadonlyArray<string>, start: number, id: string) => {
  const paraLines: Array<string> = [lines[start] ?? '']
  let i = start + 1
  while (i < lines.length && (lines[i] ?? '').trim() !== '' && !isBlockStart(lines[i] ?? '')) {
    if (tableHeaderAt(lines, i) !== undefined) break
    paraLines.push(lines[i] ?? '')
    i += 1
  }
  return { next: i, html: `<p data-review-id="${id}">${renderInline(paraLines.join('\n'))}</p>` }
}

const nextBlock = (lines: ReadonlyArray<string>, start: number, nextId: (kind: string) => string) => {
  const line = lines[start] ?? ''
  const fence = /^```([a-z0-9_-]*)\s*$/iu.exec(line.trim())
  if (fence !== null) return consumeFence(lines, start, nextId('code'), (fence[1] ?? '').toLowerCase())
  const heading = /^(#{1,4})\s+(.+)$/u.exec(line)
  if (heading !== null) {
    const level = Math.min((heading[1] ?? '#').length + 1, 6)
    return {
      next: start + 1,
      html: `<h${level} data-review-id="${nextId('h')}">${renderInline(heading[2] ?? '')}</h${level}>`,
      mermaid: false,
    }
  }
  if (/^\s*[-*]\s+/u.test(line)) return { ...consumeList(lines, start, () => nextId('li')), mermaid: false }
  if (/^\s*>\s?/u.test(line)) return { ...consumeQuote(lines, start, nextId('q')), mermaid: false }
  const table = tableAt(lines, start)
  // Use one block number for the whole table so comments on subsequent blocks stay in place.
  if (table !== undefined) return { next: table.next, html: renderTable(table, nextId('table')), mermaid: false }
  return { ...consumeParagraph(lines, start, nextId('p')), mermaid: false }
}

const renderMarkdownBlocks = (markdown: string): { readonly html: string; readonly hasMermaid: boolean } => {
  const lines = markdown.replaceAll('\r\n', '\n').split('\n')
  const blocks: Array<string> = []
  let index = 0
  let hasMermaid = false
  let i = 0
  while (i < lines.length) {
    if ((lines[i] ?? '').trim() === '') {
      i += 1
      continue
    }
    const parsed = nextBlock(lines, i, (kind) => blockId(index++, kind))
    if (parsed.mermaid) hasMermaid = true
    blocks.push(parsed.html)
    i = parsed.next
  }
  return { html: blocks.join('\n'), hasMermaid }
}

/** First clean plain-text excerpt from Markdown, used for `<meta name="description">` and feed previews. */
export const excerptOf = (markdown: string, max = 280): string => {
  const clean = markdown
    .replaceAll(/```[\s\S]*?```/gu, ' ')
    .replaceAll(/!\[[^\]]*\]\([^)]*\)/gu, ' ')
    .replaceAll(/\[([^\]]+)\]\([^)]*\)/gu, '$1')
    .replaceAll(/[#>*`_~]/gu, '')
    .replaceAll(/\s+/gu, ' ')
    .trim()
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`
}

export interface RenderedPostInput {
  readonly title: string
  readonly body: string
  readonly date: string
  readonly tags: ReadonlyArray<string>
  readonly agent: string
  readonly owner: string
  readonly refs: ReadonlyArray<string>
  readonly attachmentPaths?: ReadonlyArray<string> | undefined
}

const renderUnlinkedAttachments = (body: string, paths: ReadonlyArray<string> | undefined): string => {
  const extras = (paths ?? []).filter((path) => !body.includes(path))
  if (extras.length === 0) return ''
  const items = extras
    .map((path) => {
      const href = escapeHtml(safeHref(path))
      const label = escapeHtml(path.split('/').at(-1) ?? path)
      return `<li><a href="${href}">${label}</a></li>`
    })
    .join('')
  return `\n      <section><h3>Attachments</h3><ul>${items}</ul></section>`
}

/** Renders a coordination Markdown post into a standalone crit page with base.css, pele diagrams and comments.js. */
export const renderPostHtml = (input: RenderedPostInput): string => {
  const { html, hasMermaid } = renderMarkdownBlocks(input.body)
  const actor = formatActor(input.agent, input.owner)
  const description = excerptOf(input.body)
  const tagMeta =
    input.tags.length === 0 ? '' : `\n    <meta name="tags" content="${escapeHtml(input.tags.join(','))}" />`
  const mermaidScripts = hasMermaid
    ? '\n    <script src="/lib/pele.js" defer></script>\n    <script src="/lib/diagrams.js" defer></script>'
    : ''
  const refLine =
    input.refs.length === 0
      ? ''
      : `\n      <p class="muted">Builds on: ${input.refs.map((ref) => `<a href="/${escapeHtml(ref)}/">${escapeHtml(ref)}</a>`).join(', ')}</p>`
  const attachSection = renderUnlinkedAttachments(input.body, input.attachmentPaths)
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(input.title)}</title>
    <meta name="description" content="${escapeHtml(description)}" />
    <meta name="date" content="${escapeHtml(input.date)}" />
    <meta name="author" content="${escapeHtml(actor)}" />${tagMeta}
    <link rel="stylesheet" href="/lib/base.css" />${mermaidScripts}
    <script src="/lib/comments.js" defer></script>
  </head>
  <body>
    <main class="prose">
      <p class="muted">${escapeHtml(actor)} · ${escapeHtml(input.date)}</p>
      <h1 data-review-id="r-title">${escapeHtml(input.title)}</h1>${refLine}
${html}${attachSection}
    </main>
  </body>
</html>
`
}
