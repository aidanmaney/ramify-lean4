// The status bar's and the rail's shared measures: lane and bar insets, item heights, glyph boxes and
// the chrome button styles. Constants live here (not beside the components) so the
// components' files export components alone, which fast refresh needs.
import { type CSSProperties, type ReactNode } from "react";
import {
  FLOATER_CHROME,
  chromeSurface,
  MENU_BG,
  MENU_BORDER,
  MENU_FG,
  CHROME_INK,
  CHROME_RADIUS,
  CHROME_TEXT,
  Z,
} from "./theme";

/** A rail button: VS Code's action-bar item, a 22px square around a 16px
 codicon, borderless — its `RailGroup` wears the surface — with the toolbar's
 hover wash (`data-ptw-baritem`) and pressed wash (theme.ts). */
export const RAIL_BTN: CSSProperties = {
  width: 22,
  height: 22,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 0,
  margin: 0,
  lineHeight: 1,
  cursor: "pointer",
  border: "none",
  background: "var(--ptw-bar-item-bg, transparent)",
  borderRadius: CHROME_RADIUS,
  color: CHROME_INK,
};

/** The padding inside a rail group, and the gap between the two groups. */
export const RAIL_GROUP_PAD = 1;
export const RAIL_GROUP_GAP = 6;

// The chrome every menu popover wears, wherever it is hung from: the bar's
// menus open upward from the bar, the rail's opens left of the rail, and the
// two must not drift.
export const MENU_PANEL: CSSProperties = {
  boxSizing: "border-box",
  zIndex: Z.popup,
  ...FLOATER_CHROME,
  // The editor's MENU surface (2026-10-04): the `⋯` menu and every bar panel
  // are menus, so they wear VS Code's menu tokens over the opaque page.
  background: chromeSurface(MENU_BG),
  border: `1px solid ${MENU_BORDER}`,
  color: MENU_FG,
  padding: 4,
  fontSize: CHROME_TEXT,
  lineHeight: 1.4,
  textAlign: "left",
  cursor: "default",
};

/** A button with the browser's chrome taken off: it wears whatever its
 container's ink is. Spread, then add what this button is. */
export const BARE_BTN: CSSProperties = {
  margin: 0,
  padding: 0,
  border: "none",
  background: "transparent",
  color: "inherit",
  cursor: "pointer",
};

/** A message strip's icon button: one codicon, its own 16px square, with
 the toolbar's hover wash (`data-ptw-baritem`). */
export const PILL_BTN: CSSProperties = {
  ...BARE_BTN,
  width: 16,
  height: 16,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: CHROME_RADIUS,
  background: "var(--ptw-bar-item-bg, transparent)",
};

/* THE STATUS BAND (2026-10-04; 2026-10-05) — one full-width band docked on the
frame's bottom edge, VS Code's status bar, `BAR_H` (27) tall with its top
border drawn INSIDE that height (VS Code draws `statusBar.border` as an
overlay too).

It used to punch a HOLE at its right end for the infoview's own "Restart
File" button (`<vscode-button class="restart-file-button">`, `position:
fixed; bottom: 10px; right: 10px`, 26 tall, measured in code-server
2026-10-04) and grow to 31 to surround it. Since 2026-10-05 the band OWNS
Restart File: while a view that can restart is mounted, the host's button is
HIDDEN (`HOST_BUTTON_HIDE_CSS`, a counted `<style>` removed with the last
view, so the host's button returns untouched whenever Ramify is not showing)
and our own calls the same `ec.api.restartFile(uri)` the button did. Since
2026-12-22 that is the rail's bottom group (topChrome.tsx `RestartGroup`), a
floating button again, not a band item. No slot, no measurement of a host
element, no second row. */

/** Hides the host's own Restart File button while the rail carries ours. */
export const HOST_BUTTON_HIDE_CSS = ".restart-file-button{display:none !important}";

/** The zoom rail's corner: `RAIL_INSET` from the frame's right edge, and
 `RAIL_GAP` above the band. */
export const RAIL_INSET = 4;

export const RAIL_GAP = 8;

/** The rail's width: a 22px button, its group's padding and border. */
export const RAIL_W = 26;

/** Below this frame width Restart File drops its words while a message is
 open, so the message keeps room beside it. */
export const RAIL_WORDS_MIN = 420;

/** The gap between the band's top and the message strip's bottom: the
 rail's `RAIL_GAP`, so the strip and the rail stand on one line. */
export const DIAG_STRIP_GAP = RAIL_GAP;

// The band's one row, its top border included. VS Code's status bar is 22;
// this one is 27 (owner, 2026-12-22: "needs a little more padding"): the 1px
// border, then a 20px item with 3px above and below it. See BAR_ITEM_H for why every height here is fixed.
export const BAR_H = 27;

// The gap between two items' fills.
export const STATUS_GAP = 8;

/** The band's right end: `?` then sits
 under the rail's column, its fill ending where the rail's box does. */
export const STATUS_PAD_X = 4;

/** The least room kept between the band's two groups, so the left group's
 last item and the right group's first never touch. `fit` counts it. */
export const BAR_GROUP_GAP = 2 * STATUS_GAP;

/* ONE HEIGHT. Every band row is a fixed height and every item a fixed
`BAR_ITEM_H`, never a minimum and never a line box — because the row's content
changes FONT (Context's compact glyphs were once drawn in the tree's code font at
their own `glyphPx`, up to 19 for `▸`), so an item sized by its line box grew and shrank
as the row compacted and as `used` was swapped for `narrate`. A status bar that
changes height when you change a setting is the report this rule answers.

So height comes only from these numbers: a 20px item centred in a `BAR_H`
row. Vertical padding on the item is therefore ZERO — the
height and `alignItems: center` do that work — and every glyph sits inside a
fixed-size box (`GlyphBox`) so no font size can reach the layout at all.
`borderRadius` is `CHROME_RADIUS`: items are FLAT, like VS Code's own status-bar
items (2026-10-02; they were `BAR_ITEM_H / 2` pills, and the focus ring followed
the pill — a fat squircle on a flat strip). */
export const BAR_ITEM_H = 20;

/* THE ITEM'S SIDE PADDING, one rule for every item: 6px of air between the ink
and the edge of the fill. A codicon carries 1px of its own air inside its 16px,
so a side that ends in an ICON is padded `BAR_ICON_PAD` and one that ends in
TEXT `BAR_TEXT_PAD`. The hover wash, the pressed wash, the focus ring and the
"on" outline are all this one box, so all of them hug the content evenly:
nothing invisible is ever held inside it (2026-12-22; an item used to reserve
its widest value there, and `Comments: show` was lit 20px past its last word). */
export const BAR_ICON_PAD = 5;
export const BAR_TEXT_PAD = 6;

export const BAR_ITEM: CSSProperties = {
  boxSizing: "border-box",
  display: "flex",
  alignItems: "center",
  height: BAR_ITEM_H,
  padding: `0 ${BAR_TEXT_PAD}px 0 ${BAR_ICON_PAD}px`,
  border: "none",
  borderRadius: CHROME_RADIUS,
  // A hover wash, paint only: the variable is set by `[data-ptw-baritem]:hover`
  // in theme.ts and an accented item's inline background wins over it.
  background: "var(--ptw-bar-item-bg, transparent)",
  color: "inherit",
  font: "inherit",
  whiteSpace: "nowrap",
  flexShrink: 0,
  cursor: "pointer",
};

// Every glyph in the bar — a codicon (16px, the size they are drawn for) — is
// painted inside a box of FIXED size, so its own ink can never reach the
// item's box. That is what makes both promises hold at once: ONE HEIGHT (the
// box is `BAR_ITEM_H` tall whatever is in it) and a STABLE WIDTH.
export const GLYPH_BOX_W = 16;

export const BAR_ROW: CSSProperties = {
  boxSizing: "border-box",
  display: "flex",
  alignItems: "baseline",
  gap: 8,
  width: "100%",
  padding: "3px 6px",
  border: "none",
  background: "transparent",
  color: "inherit",
  font: "inherit",
  textAlign: "left",
  cursor: "pointer",
  borderRadius: CHROME_RADIUS,
};

/* THREE KINDS OF ROW. A `pick` row is one of a set — Layout's four,
Context's four, Comments' four; a `toggle` row turns ONE thing on or off
independently of its neighbours (the reading options, the two mark lists, the
modifiers below a divider); an `action` row does something once. Since
2026-10-04 both picks and toggles wear the infoview's check-menu mark (codicon
`check` when on, blank when off) and an action the blank column, so the kind
sets only the aria role. */
export type BarRowKind = "pick" | "toggle" | "action";

/* THE MARKS ARE CODICONS (2026-10-04). They were drawn SVG at one shared
chrome stroke (and, before that, Unicode in the code font at a per-mark
`glyphPx` levelled by ink height); every mark in the chrome is now VS Code's
own codicon at 16px, levelled by design, so the levelling code went with the
drawn copies. See codiconView.tsx. */

/** The goal corner's hit height (the hit width is `CORNER_W`, the top
 line's reserve): the fold chevron's target is the rect, not the ink. */
export const CORNER_HIT_H = 18;

/** One of the bar's VALUE items (Layout, Context, Comments and — only where
the proof has marks — Marks), as data: the forms it can be drawn in and every
value it could show. VS Code's status-item grammar (2026-10-05), `$(icon)
value`: `glyph` is the item's ONE CONSTANT icon (icons.ts `band.*`), the FULL
form is `[icon] value` and the GLYPH form is that icon alone; the item's tip
opens `Name: value — …`, so what the glyph form drops is the first thing its
tip says. `value` is the half that changes, and `values` is every string it
could be, which is what reserves its width in the full form. */
/** `named` is `[icon] Layout: outline` (where the row has room), `full`
 `[icon] outline`, `glyph` the icon alone. */
export type BarForm = "named" | "full" | "glyph";

export interface BarValueItem {
  id: string;
  glyph: ReactNode;
  /** The item's name, drawn before the value in the `named` form
   (`Layout: outline`) where the row has room for it. None for Reading,
   whose word form already is its name. */
  name?: string;
  value: string;
  values: string[];
  /** Where the item has no `Name: value` shape (the reading eye, which is a
   menu and not a setting): what stands in the FULL form. The glyph form is
   `glyph` as ever, and `values` is empty (nothing reserved). */
  words?: ReactNode;
  title: string;
  /** The VALUE reads as OFF — dimmed, the way the width readout dims at
   `full`. Paint only: the reserve is unchanged, so nothing moves when a
   value turns off. */
  dim?: boolean;
  /** Something in this item's panel is ON (non-default): the value, or the
   glyph, wears the band's emphasis ink (`--ptw-statusbar-on`) and the tip
   names what is on. It replaced the dot (2026-10-04). Paint only. */
  on?: boolean;
  onAlt?: () => void;
  /** Controls drawn immediately AFTER this item's button, inside the same
   inline group — the tour's `‹ ›`. They ride both of `valueMenu`'s forms, so
   the ghost measures them with the item and the compaction stays honest. */
  after?: ReactNode;
}

/** The status READOUT's facts (statusBar.tsx / `StatusReadout`): the
declaration's name (already clipped to `STATUS_NAME_MAX`; empty where the
signature header is drawn, which already says it, or where the view has none), the proof's tactic count on the BASE tree, how many goals are
still open (no step yet — what the frontier chips attach to), and how many
tactics the drawn tree's cuts hide (the sum of every `+N`). The two handlers
are the readout's only gestures; a zero count draws no part and no button. */
export interface StatusInfo {
  name: string;
  steps: number;
  open: number;
  hidden: number;
  /** Steps `up to cursor` leaves out, below the cursor; null while it is off.
   0 is shown: the part stands for the whole mode, so the bar does not change
   shape on the proof's last step. */
  below: number | null;
  onOpen: () => void;
  onHidden: () => void;
  onBelow: () => void;
}

/** Whether the readout has a count to show. */
export const statusActs = (i: StatusInfo): boolean =>
  i.open > 0 || i.hidden > 0 || i.below !== null;

/** The words of the status readout, each part where it is non-zero: `1 open`,
 `4 hidden`, `7 below cursor` (the name, where there is one, leads; `5 steps` is the tip's alone). One coding for the
 drawn readout, its tip and its ghost. */
export function statusParts(i: Pick<StatusInfo, "steps" | "open" | "hidden" | "below">) {
  return {
    steps: `${i.steps} ${i.steps === 1 ? "step" : "steps"}`,
    open: i.open > 0 ? `${i.open} open` : null,
    hidden: i.hidden > 0 ? `${i.hidden} hidden` : null,
    below: i.below !== null ? `${i.below} below cursor` : null,
  };
}

/** The tip's text: `Status: <the readout> — click open to …, hidden to …`,
 naming only the gestures that are there. */
export function statusTip(i: StatusInfo): string {
  const p = statusParts(i);
  const text = [i.name || null, p.steps, p.open, p.hidden, p.below]
    .filter((x): x is string => x !== null)
    .join(" · ");
  const acts = [
    p.open ? "open to go to the next open goal" : null,
    p.hidden ? "hidden to expand all" : null,
    p.below ? "below cursor to turn up to cursor off" : null,
  ].filter((x): x is string => x !== null);
  return `Status: ${text}${acts.length > 0 ? ` — click ${acts.join(", ")}` : ""}`;
}

/** The longest declaration name the readout shows, in characters
 (`clipText`'s cap, `…` included) — and so what its ghost reserves. */
export const STATUS_NAME_MAX = 24;
