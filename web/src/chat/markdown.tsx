/**
 * markdown.tsx — the chat's answer renderer (the owner's decision
 * 2026-12-30: the deployed chat showed raw markdown — `**Planning**`
 * and `- ` list markers verbatim in the assistant bubbles; the answer
 * now renders the model's markdown). M1b's "no new markdown
 * dependency" posture changed by OWNER decision: `react-markdown`
 * 10.1.0 + `remark-gfm` 4.0.1, exact-pinned (React peer >=18 accepts
 * the repo's 19.3.1). The alternatives considered (dependency-policy
 * record): `marked`+`dompurify` (small, mature — but innerHTML+
 * sanitize, and the repo uses NO dangerouslySetInnerHTML outside
 * vendor) and a hand-rolled zero-dependency renderer (React elements,
 * no innerHTML, fast-check testable — the pinned default,
 * owner-overridden). remark-gfm EARNED its place: the seed skill
 * shapes plans as pipe tables (evidence-coach.md: "Give the plan as a
 * table"); the tables are the decider — strikethrough/autolinks ride
 * along, not separately required by the prompt or the skills.
 *
 * The injection + honesty posture:
 *   - skipHtml passed EXPLICITLY: v10's default is false (stray HTML
 *     degrades to escaped literal text — still injection-safe); the
 *     pinned shape says "raw HTML ignored", so tags are skipped and
 *     their content kept. No innerHTML anywhere — React elements.
 *   - Link URLs: the built-in urlTransform (defaultUrlTransform —
 *     relative URLs + http/https/irc(s)/mailto/xmpp survive; anything
 *     else becomes '') is defense-in-depth; the `a` component override
 *     is the chat's scheme guard: http(s) → new-tab anchor with
 *     rel="noopener noreferrer", mailto → plain anchor, EVERYTHING
 *     ELSE (javascript:, data:, relative, unknown) → literal text.
 *   - Streaming degradation is the library's: unclosed syntax
 *     (`**bold` mid-stream, a lone `*`, an unclosed fence) renders as
 *     literal text, never crashes, never eats prose characters —
 *     DraftBubble streams partial markdown constantly (unit-pinned).
 *   - Soft breaks: react-markdown emits the model's single newlines as
 *     text inside <p>/<li>; the renderer's CSS (theme.css .rz-md)
 *     carries white-space: pre-line — the bubble's old pre-wrap
 *     posture MOVES into the renderer's typography (remark-breaks was
 *     considered: a third package for a CSS one-liner — skipped).
 *   - Scrollable tables (owner decision 2026-12-30): the deployed chat
 *     squished the coach's plan table to 2–3 characters per column at
 *     phone width ("Dur at ion", "Cal ori es"). Every table now renders
 *     inside a `.rz-md-table` scroll wrapper (theme.css: overflow-x
 *     auto; the table is width max-content + min-width 100%; the cell
 *     cap is 16ch). The wrapper is a PLAIN div — no tabIndex/role:
 *     touch/wheel/trackpad scroll it; keyboard users scroll the page;
 *     a focusable nameless region would need an i18n label (noted,
 *     not added).
 */
import { type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/**
 * The scheme guard (see the header): only http(s) leaves as a new-tab
 * anchor; mailto stays in-tab; everything else degrades to literal
 * text. The href react-markdown hands a component is the ALREADY
 * urlTransformed value — javascript:/data arrive as '' and fall
 * through to the literal branch.
 */
function MarkdownLink({ href, children }: { href?: string; children?: ReactNode }) {
  const url = href ?? '';
  if (/^https?:\/\//i.test(url)) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  }
  if (/^mailto:/i.test(url)) {
    return <a href={url}>{children}</a>;
  }
  return <>{children}</>;
}

/**
 * The scroll wrapper (owner decision 2026-12-30 — see the header and
 * theme.css `.rz-md-table`): a PLAIN div, no tabIndex/role (the a11y
 * choice is recorded there: touch/wheel/trackpad scroll; keyboard users
 * scroll the page; a focusable nameless region would need an i18n
 * label — noted, not added). The existing `.rz-md table/th/td`
 * selectors are descendant-based, so the table's typography inside the
 * wrapper is unchanged.
 */
function MarkdownTable({ children }: { children?: ReactNode }) {
  return (
    <div className="rz-md-table">
      <table>{children}</table>
    </div>
  );
}

/**
 * MarkdownText — the assistant answer's markdown surface. A pure
 * wrapper (no state, no props beyond the text): the bubble owns the
 * font size (Mantine Text around it) and the retracted dimming; this
 * owns the grammar. The blocks it emits (p/ul/ol/li/strong/em/code/
 * pre/blockquote/h1-h6/hr/table/del/a) get their typography from
 * theme.css's `.rz-md` — ONE approach, recorded: CSS for typography,
 * React elements for structure, dark-theme-safe via the --rz-* tokens.
 */
export function MarkdownText({ text }: { text: string }) {
  return (
    <div className="rz-md">
      <ReactMarkdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        components={{ a: MarkdownLink, table: MarkdownTable }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
