/**
 * markdown.test.tsx — the chat markdown renderer at its hermetic
 * boundary. The repo's suite pattern is the pure-function suite (the
 * component paints the decision; BodyMap/proposal keep the logic
 * honest with no DOM) — so this renders through renderToStaticMarkup
 * (react-dom/server, node environment, no DOM) and asserts the
 * markup/text, and the two fast-check properties pin the renderer's
 * two honesty rules (see each describe's docblock).
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import * as fc from 'fast-check';
import { MarkdownText } from './markdown';

/** Render the component to an HTML string (hermetic; no DOM). */
function md(text: string): string {
  return renderToStaticMarkup(<MarkdownText text={text} />);
}

/** The markup's text content: tags stripped, entities decoded. */
function textOf(markup: string): string {
  return markup
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

describe('MarkdownText — the grammar', () => {
  it('bold/italic/bold-italic render as elements', () => {
    expect(md('**x**')).toContain('<strong>x</strong>');
    expect(md('__x__')).toContain('<strong>x</strong>');
    expect(md('*x*')).toContain('<em>x</em>');
    expect(md('_x_')).toContain('<em>x</em>');
    expect(md('***x***')).toContain('<em><strong>x</strong></em>');
  });

  it('inline code + fenced code; underscores inside code stay put', () => {
    const inline = md('use `foo_bar` ok');
    expect(inline).toContain('<code>foo_bar</code>');
    expect(textOf(inline)).not.toContain('`');
    const fenced = md('```\nx = 1\n```');
    expect(fenced).toContain('<pre><code');
    expect(textOf(fenced)).toContain('x = 1');
    expect(textOf(fenced)).not.toContain('```');
  });

  it('unordered + ordered + nested lists', () => {
    const ul = md('- a\n- b');
    expect(ul).toContain('<ul>');
    expect(ul).toContain('<li>a</li>');
    expect(ul).toContain('<li>b</li>');
    expect(md('* a')).toContain('<li>a</li>');
    expect(md('1. a\n2. b')).toContain('<ol>');
    const nested = md('- a\n  - b');
    expect(nested).toContain('<ul>');
    expect(textOf(nested)).toContain('b');
  });

  it('headings h1–h6', () => {
    expect(md('# h')).toContain('<h1>h</h1>');
    expect(md('### h')).toContain('<h3>h</h3>');
    expect(md('###### h')).toContain('<h6>h</h6>');
  });

  it('blockquote + hr', () => {
    expect(md('> q')).toContain('<blockquote>');
    expect(norm(textOf(md('> q')))).toBe('q');
    expect(md('above\n\n---\n\nbelow')).toContain('<hr');
  });

  it('gfm tables — the seed skill\'s plan shape', () => {
    const table = md('| a | b |\n| --- | --- |\n| 1 | 2 |');
    expect(table).toContain('<table>');
    expect(table).toContain('<th>a</th>');
    expect(table).toContain('<td>1</td>');
  });

  it('tables render inside the scroll wrapper (owner case 2026-12-30)', () => {
    // The wrapper is the owner's fix for the squished-columns plan
    // table at phone width (theme.css .rz-md-table): a plain div
    // scroll container around the <table> — no tabIndex/role (the a11y
    // choice is recorded in markdown.tsx). The wrapper adds no text,
    // so the fast-check properties are unaffected.
    const out = md('| a | b |\n| --- | --- |\n| 1 | 2 |');
    expect(out).toContain('<div class="rz-md-table"><table');
  });

  it('strikethrough (gfm)', () => {
    expect(md('~~x~~')).toContain('<del>x</del>');
  });

  it('single newlines survive inside paragraphs (soft breaks)', () => {
    // The renderer emits the model's newlines as text; the .rz-md CSS
    // (pre-line) makes them visible — the bubble's pre-wrap posture
    // moved into the renderer's typography (markdown.tsx header).
    expect(md('line one\nline two')).toContain('line one\nline two');
  });

  it('mixed prose + list keeps both', () => {
    const out = md('Lead sentence.\n- one\n- two');
    expect(out).toContain('<p>Lead sentence.</p>');
    expect(out).toContain('<li>one</li>');
    expect(out).toContain('<li>two</li>');
  });
});

describe('MarkdownText — links + the scheme guard', () => {
  it('http(s) links leave as new-tab anchors', () => {
    const link = md('[a](https://x.dev/p)');
    expect(link).toContain('href="https://x.dev/p"');
    expect(link).toContain('target="_blank"');
    expect(link).toContain('rel="noopener noreferrer"');
  });

  it('mailto stays an in-tab anchor', () => {
    const mail = md('[a](mailto:x@y.z)');
    expect(mail).toContain('href="mailto:x@y.z"');
    expect(mail).not.toContain('target=');
  });

  it('javascript:/data degrade to literal text (no anchor)', () => {
    const js = md('[a](javascript:alert(1))');
    expect(js).not.toContain('<a');
    expect(textOf(js)).toBe('a');
    const data = md('[a](data:text/html,x)');
    expect(data).not.toContain('<a');
    expect(textOf(data)).toBe('a');
  });

  it('a bare [ID] citation is not a link (the harness cites by ID)', () => {
    const cite = md('per [STR-01] the load rises');
    expect(cite).not.toContain('<a');
    expect(textOf(cite)).toContain('[STR-01]');
  });
});

describe('MarkdownText — streaming degradation', () => {
  it('unclosed emphasis renders literally, never eats characters', () => {
    expect(textOf(md('**bold'))).toBe('**bold');
    expect(textOf(md('**Plann'))).toBe('**Plann');
    expect(textOf(md('a * b'))).toBe('a * b');
    // A line-lead lone `*` is CommonMark's EMPTY list item (the marker
    // is consumed; nothing visible) — the library's grammar, recorded;
    // a mid-line `*` stays literal (the line above).
    expect(norm(textOf(md('*')))).toBe('');
  });

  it('an unclosed fence closes at EOF — the marker is consumed, the content survives', () => {
    // The library's degradation (recorded): an unclosed ``` opens a
    // code block that closes at EOF — the fence markers do NOT render
    // literally, but no prose character is eaten.
    expect(norm(textOf(md('```\ncoding')))).toBe('coding');
  });

  it('empty input renders empty — no crash', () => {
    expect(textOf(md(''))).toBe('');
  });

  it('stray HTML is skipped (content kept) — skipHtml', () => {
    const out = md('<b>bold</b> ok');
    expect(out).not.toContain('<b>');
    expect(textOf(out)).toBe('bold ok');
  });
});

// ---------- the fast-check properties ----------

/** Collapse whitespace runs + trim. */
function norm(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Remove ALL whitespace — P2's whitespace-insensitive comparison.
 * markdown→HTML normalises whitespace (the renderer concatenates
 * pipe-table cell text; HTML collapses runs), so a dropped SPACE is not
 * a dropped PROSE character. Soft breaks are pinned by the grammar
 * suite, not here.
 */
function squeeze(s: string): string {
  return s.replace(/\s+/g, '');
}

/**
 * stripSyntax — the input side of P2's accounting: the COMPLETE syntax
 * grammar the renderer may consume. P2 is a SUBSEQUENCE check, so
 * OVER-stripping a marker is safe (the render may carry EXTRA chars —
 * literal, unclosed syntax); only UNDER-stripping (a consumed marker
 * left in `expected`) fails. So this strips generously:
 *   - inline (once): html tags + `<?` PIs; <…> autolinks (keep the
 *     inner text); images; links (→ text); link-ref + footnote
 *     definitions; footnote refs; character references; table pipes;
 *     emphasis/strikethrough/code/escape; remaining * and _.
 *   - line-level (LOOPED to a fixed point, so nesting resolves —
 *     `> - - -`, `>> +`, `- ---`, tables): setext `=` underlines; ATX
 *     heading markers (0–3 indent); quote markers (nested); hr / table
 *     delimiter rows; unordered bullets (`-`/`*`/`+`, incl. a lone
 *     marker); ordered markers (`N.` or `N)`, incl. a lone marker).
 *   - leftover brackets/parens LAST, so an ordered marker (`1)`) is
 *     consumed whole before the bracket class eats its `)`.
 * What remains is the PROSE (non-whitespace) the renderer must not drop.
 */
function stripSyntax(s: string): string {
  let out = s
    .replace(/<[a-zA-Z!?/][^>]*>?/g, '') // html tags + `<?` PIs
    .replace(/<([^>]+)>/g, '$1') // <…> autolinks (e.g. <8@y.dev>) → inner text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // images → nothing (alt is not rendered)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // [text](url) → text
    .replace(/^\s{0,3}\[[^\]]*\]:.*$/gm, '') // link reference definitions
    .replace(/\[\^[^\]]*\]/g, '') // footnote references
    .replace(/&[a-zA-Z][a-zA-Z0-9]*;/g, '') // named character references
    .replace(/&#[0-9]+;/g, '') // decimal references
    .replace(/&#[xX][0-9a-fA-F]+;/g, '') // hex references
    .replace(/\|/g, '') // table cell pipes
    .replace(/\*\*|__|~|`|\\/g, '') // emphasis / strikethrough (1–2 tildes) / code / escape
    .replace(/[*_]/g, ''); // remaining asterisks/underscores
  let prev = '';
  for (let i = 0; i < 10 && out !== prev; i++) {
    prev = out;
    out = out
      .replace(/^\s{0,3}=+\s*$/gm, '') // setext `=` underline
      .replace(/^\s{0,3}#{1,6} ?/gm, '') // ATX heading markers (0–3 indent)
      .replace(/^(?: *>)+ ?/gm, '') // quote markers (nested)
      .replace(/^\s{0,3}[-:\t ]*-[-:\t ]*$/gm, '') // hr / table delimiter row
      .replace(/^\s{0,3}[-*+] ?/gm, '') // unordered bullets (incl. a lone marker)
      .replace(/^\s{0,3}\d+[.)] ?/gm, ''); // ordered markers `N.`/`N)` (incl. lone)
  }
  return out.replace(/[[\]()]*/g, ''); // leftover brackets/parens (LAST)
}

/** isSubsequence — every character of `a` appears in `b`, in order. */
function isSubsequence(a: string, b: string): boolean {
  let i = 0;
  for (const ch of b) {
    if (i < a.length && ch === a[i]) i++;
  }
  return i === a.length;
}

describe('MarkdownText — the fast-check properties', () => {
  /**
   * P1 — well-formed input: the rendered textContent carries NO
   * leftover syntax markers (no ** / ` / ~~ / * / _, no line-lead
   * # / - / N. / >, no hr lines, no link brackets). The generator
   * composes only complete syntax over alphanumeric words.
   */
  it('P1: well-formed markdown leaves no syntax markers in the text', () => {
    const word = fc.stringMatching(/^[a-z0-9]{1,6}$/);
    const inline = fc.oneof(
      word,
      word.map((w) => `**${w}**`),
      word.map((w) => `*${w}*`),
      word.map((w) => `\`${w}\``),
      word.map((w) => `[${w}](https://e.dev/${w})`),
    );
    const line = fc.oneof(
      inline,
      inline.map((i) => `# ${i}`),
      inline.map((i) => `- ${i}`),
      inline.map((i) => `1. ${i}`),
      inline.map((i) => `> ${i}`),
    );
    const doc = fc.array(line, { minLength: 1, maxLength: 5 }).map((ls) => ls.join('\n'));

    fc.assert(
      fc.property(doc, (s) => {
        const text = textOf(md(s));
        expect(text).not.toContain('**');
        expect(text).not.toContain('`');
        expect(text).not.toContain('~~');
        expect(text).not.toContain('*');
        expect(text).not.toContain('_');
        expect(text).not.toContain('[');
        expect(text).not.toContain('```');
        expect(text).not.toMatch(/^---+$/m);
        for (const l of text.split('\n').map((x) => x.trim())) {
          expect(l).not.toMatch(/^#{1,6} /);
          expect(l).not.toMatch(/^[-*] /);
          expect(l).not.toMatch(/^\d+\. /);
          expect(l).not.toMatch(/^> /);
        }
      }),
      { numRuns: 300 },
    );
  });

  /**
   * P2 — arbitrary input: no PROSE (non-whitespace) character is
   * silently dropped except the syntax markers themselves. The exact
   * property: squeeze(stripSyntax(s)) — stripSyntax(s) with ALL
   * whitespace removed — is an ORDER-PRESERVING SUBSEQUENCE of
   * squeeze(textOf(md(s))). Whitespace-insensitive because
   * markdown→HTML normalises whitespace (the renderer concatenates
   * pipe-table cell text; HTML collapses runs), so a dropped SPACE is
   * not a dropped prose character; soft breaks are pinned by the
   * grammar suite above. The render may carry EXTRA characters
   * (literal, unclosed syntax) — the subsequence tolerates them.
   */
  it('P2: arbitrary input drops no prose character but the markers', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 80 }), (s) => {
        expect(isSubsequence(squeeze(stripSyntax(s)), squeeze(textOf(md(s))))).toBe(true);
      }),
      { numRuns: 300 },
    );
  });
});
