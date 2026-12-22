// THE PAGE SWITCH: Viewer | Playground, one two-way control in both pages'
// headers (owner, 2026-12-22: the playground's bar offered a theorem menu, a
// second menu, "Read-only: a published proof", "Open in viewer", Source and
// "Run real Lean" with no clear order; the two jobs are now two pages, and
// this is the one way between them). A segmented control with a sliding
// thumb under the page you are on. Each side is a LINK to the same proof on
// the other page where it has one; a side that cannot take this proof is
// drawn DISABLED (not a link, not a tab stop) and says why in its tip.
import { CHROME_BORDER, CHROME_RADIUS, DISABLED_OPACITY } from "./theme";
import { injectStyleOnce } from "./taggedCore";

export type PageKind = "viewer" | "playground";

export interface PageSide {
  /** Where this side goes; null = this proof has no page there. */
  href: string | null;
  /** The tip: what the link opens, or why the side is disabled. */
  title: string;
}

const CSS = `
.ptw-switch {
  position: relative; display: inline-grid; grid-template-columns: 1fr 1fr;
  border: 1px solid ${CHROME_BORDER}; border-radius: ${CHROME_RADIUS + 1}px;
  padding: 1px; flex: none; isolation: isolate; z-index: 40;
}
.ptw-switch::before {
  content: ""; position: absolute; z-index: -1; top: 1px; bottom: 1px; left: 1px;
  width: calc(50% - 1px); border-radius: ${CHROME_RADIUS}px;
  background: var(--ptw-statusbar-on-bg, var(--ptw-toolbar-active));
  box-shadow: inset 0 0 0 1px var(--ptw-statusbar-on-border, transparent);
  transition: transform 160ms ease-out;
}
.ptw-switch[data-on="playground"]::before { transform: translateX(100%); }
@media (prefers-reduced-motion: reduce) { .ptw-switch::before { transition: none; } }
.ptw-switch > * {
  padding: 2px 10px; text-align: center; color: inherit; text-decoration: none;
  border-radius: ${CHROME_RADIUS}px; white-space: nowrap; line-height: 18px;
}
.ptw-switch > a:hover { background: var(--ptw-toolbar-hover); }
.ptw-switch > [aria-current] { font-weight: 600; }
.ptw-switch > [aria-disabled] { cursor: default; }
.ptw-switch > a:focus-visible, .ptw-switch > [aria-disabled]:focus-visible { outline: 1px solid var(--ptw-focus); outline-offset: -1px; }
/* the disabled side's reason: a tip on hover AND on keyboard focus (a
   native title never shows to the keyboard) */
.ptw-switch > [data-tip] { position: relative; }
.ptw-switch > [data-tip]:hover::after, .ptw-switch > [data-tip]:focus-visible::after {
  content: attr(data-tip); position: absolute; top: calc(100% + 6px); left: 0; z-index: 40;
  width: max-content; max-width: 280px; white-space: normal; text-align: left;
  padding: 4px 8px; border-radius: ${CHROME_RADIUS}px; font-weight: 400; line-height: 1.4;
  background: var(--ptw-hover-bg, var(--ptw-bg)); color: var(--ptw-hover-fg, inherit);
  border: 1px solid var(--ptw-hover-border, ${CHROME_BORDER});
  box-shadow: 0 2px 8px var(--ptw-widget-shadow, rgba(0,0,0,0.16));
}
.ptw-switch > [aria-disabled] { color: color-mix(in srgb, currentColor ${Math.round(DISABLED_OPACITY * 100)}%, transparent); }
`;

const LABEL: Record<PageKind, string> = { viewer: "Viewer", playground: "Playground" };

/** The switch. `on` is the page you are on (drawn as the thumb, not a link). */
export function PageSwitch({ on, other }: { on: PageKind; other: PageSide }) {
  injectStyleOnce("ptw-switch", CSS);
  const side = (k: PageKind) => {
    if (k === on)
      return (
        <span key={k} aria-current="page">
          {LABEL[k]}
        </span>
      );
    return other.href ? (
      <a key={k} href={other.href} title={other.title}>
        {LABEL[k]}
      </a>
    ) : (
      <span key={k} aria-disabled="true" tabIndex={0} data-tip={other.title} aria-label={`${LABEL[k]} — ${other.title}`}>
        {LABEL[k]}
      </span>
    );
  };
  return (
    <nav className="ptw-switch" data-on={on} aria-label="Page">
      {side("viewer")}
      {side("playground")}
    </nav>
  );
}

/** `playground/index.json`, as both pages read it: the playground's theorems
 and the site's published proofs (`read`). */
