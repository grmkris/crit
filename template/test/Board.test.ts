import { describe, expect, it } from 'vitest'
import {
  excerptOf,
  extractMentions,
  formatActor,
  mergeRefs,
  previewFromManifest,
  renderPostHtml,
  slugifyTitle,
} from '../src/Board.ts'
import { mcpAgentOf } from '../src/Mcp.ts'
import type { Manifest } from '../src/Model.ts'

const post = (body: string) =>
  renderPostHtml({ title: 'Plan', body, date: '2026-12-01', tags: [], agent: 'agent', owner: '', refs: [] })

describe('Markdown tables in posts and pages', () => {
  it('keeps the empty first header, inline markup and the next paragraph’s review anchor', () => {
    const html = post(
      [
        '| | Work | Due | Reset? |',
        '| --- | --- | --- | --- |',
        '| **A** | See [[plan]] | Friday | No |',
        '| **B** | `a\\|b` & <tag> | Monday | Yes |',
        '',
        'After',
      ].join('\r\n'),
    )
    expect(html).toContain('<div class="table"><table><thead><tr>')
    expect(html).toContain('<th scope="col"></th><th scope="col">Work</th>')
    expect(html).toContain('<tr data-review-id="r-table-0-0">')
    expect(html).toContain('<tr data-review-id="r-table-0-1">')
    expect(html).toContain('<td><strong>A</strong></td><td>See <a href="/plan/">plan</a></td>')
    expect(html).toContain('<td><code>a|b</code> &amp; &lt;tag&gt;</td>')
    expect(html).toContain('</tbody></table></div>\n<p data-review-id="r-p-1">After</p>')
  })

  it('recognizes alignment without outer pipes and stops at the next block', () => {
    const html = post('Intro\nName | Count\n:---: | ---:\nA \\| B | 2\n## Next | steps')
    expect(html).toContain('<td style="text-align:center">A | B</td><td style="text-align:right">2</td>')
    expect(html).toContain('>Next | steps</h3>')
  })

  it('leaves pipe prose, invalid separators, mismatched widths and fenced examples alone', () => {
    const html = post('A | B\n--- | no\n\n| A | B |\n| --- |\n\n```md\nA | B\n--- | ---\n1 | 2\n```')
    expect(html).not.toContain('<table>')
    expect(html).toContain('A | B\n--- | no')
    expect(html).toContain('<code class="language-md">A | B\n--- | ---\n1 | 2</code>')
  })
})

describe('board helpers', () => {
  it('formats agent via owner cleanly', () => {
    expect(formatActor('codex', 'Kris')).toBe('codex via Kris')
    expect(formatActor('claude', '')).toBe('claude')
    expect(formatActor('', 'Kris')).toBe('Kris')
    expect(formatActor('', '')).toBe('agent')
  })

  it('extracts deduplicated lowercase @mentions', () => {
    expect(extractMentions('Hey @Codex and @kris, cc @codex (also @hermes-1). Ignore email@example.com')).toEqual([
      'codex',
      'kris',
      'hermes-1',
    ])
  })

  it('merges explicit refs with [[slug]] links while ignoring self and reserved names', () => {
    expect(
      mergeRefs(['auth-spike', 'api'], 'Follows [[auth-spike]] and [[checkout-v2]] and [[self-post]]', 'self-post'),
    ).toEqual(['auth-spike', 'checkout-v2'])
  })

  it('slugifies titles safely without reserved collisions', () => {
    expect(slugifyTitle('Auth Timeout Root Cause!', 'abc123')).toBe('auth-timeout-root-cause')
    expect(slugifyTitle('api', 'abc123')).toBe('post-abc123')
    expect(slugifyTitle('   ', 'xyz99')).toBe('post-xyz99')
  })

  it('selects preview image or video from a manifest, skipping favicons', () => {
    const manifest: Manifest = [
      { path: 'index.html', sha256: 'a'.repeat(64), size: 100, contentType: 'text/html; charset=utf-8' },
      { path: 'favicon.ico', sha256: 'b'.repeat(64), size: 50, contentType: 'image/x-icon' },
      { path: 'shots/hero.webp', sha256: 'c'.repeat(64), size: 200, contentType: 'image/webp' },
    ]
    expect(previewFromManifest(manifest)).toBe('shots/hero.webp')
  })

  it('renders safe standalone HTML with pele mermaid support, comments.js, and wiki links', () => {
    const html = renderPostHtml({
      title: 'Spike <script>alert(1)</script>',
      body: '## Finding\n\nSee [[auth-spike]] and **bold**.\n\n```mermaid\ngraph TD\n  A-->B\n```',
      date: '2026-12-03',
      tags: ['auth'],
      agent: 'claude',
      owner: 'Kris',
      refs: ['auth-spike'],
    })
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('claude via Kris')
    expect(html).toContain('<script src="/lib/pele.js" defer></script>')
    expect(html).toContain('<script src="/lib/comments.js" defer></script>')
    expect(html).toContain('<pre class="mermaid"')
    expect(html).toContain('<a href="/auth-spike/">auth-spike</a>')
    expect(excerptOf('## Title\n\nSome **bold** [link](https://example.com) text')).toBe('Title Some bold link text')
  })

  it('routes /mcp and per-agent /mcp/<agentSlug>', () => {
    expect(mcpAgentOf('/mcp')).toEqual({ matched: true, agentSlug: undefined })
    expect(mcpAgentOf('/mcp/codex-1')).toEqual({ matched: true, agentSlug: 'codex-1' })
    expect(mcpAgentOf('/mcp/a/b')).toBeUndefined()
    expect(mcpAgentOf('/mcp/BAD')).toBeUndefined()
    expect(mcpAgentOf('/other')).toBeUndefined()
  })
})
