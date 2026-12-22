// The floating chrome over the tree: the hop chip and link marks, the mark tabs (with the ⌥-held
// store that turns a temporary tab into an ×), the top-centre toast, and the zoom rail.
import { ICON } from "./icons";
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import {
  getCodeFontFamily,
  BADGE_FONT_PX,
  BADGE_H,
  HOP_CAPTION_GAP,
  HOP_CHIP_H,
  HOP_CHIP_W,
  tourTabWidth,
} from "./layout";
import { type SeedOrigin, hopCaption, seedTitle } from "./elide";
import { CHORD_FOLD_ALL, CHORD_UNFOLD_ALL, CMD } from "./gestures";
import { useTip } from "./tipController";
import {
  SEQ_STROKE,
  POPUP_CHROME,
  FLOATER_CHROME,
  CHROME_BORDER,
  CHROME_FONT,
  CHROME_RADIUS,
  CHROME_TEXT,
  Z,
  DIM_OPACITY,
  NOTIF_BG,
  NOTIF_BORDER,
  NOTIF_FG,
  chromeSurface,
  STATUSBAR_BG,
  STATUSBAR_WARN_BG,
  STATUSBAR_WARN_FG,
  WIDGET_SHADOW,
} from "./theme";
import { Codicon } from "./codiconView";
import {
  RAIL_BTN,
  RAIL_GROUP_GAP,
  RAIL_GROUP_PAD,
  RAIL_INSET,
  RAIL_GAP,
  BAR_H,
  HOST_BUTTON_HIDE_CSS,
} from "./barMetrics";

/** Width of an ANCHORED toast (a mark jump's `n/N · caption`): fixed, so the
 counter keeps its x across a run of marks; capped by the column's 80%. */
const TOAST_ANCHORED_W = 420;

/** The HOP CHIP on a link leaving a HOPPED goal (2026-10-04; it replaced a
 graph-style axis break of two slants that no reader recognised): the editor's
 FOLDED-LINE placeholder — a `⋯` codicon in `--ptw-fold-ph` on a `--ptw-bg`
 underlay that cuts the line (`HOP_CHIP_W` × `HOP_CHIP_H`, layout.ts), with
 line left on both sides of it — saying "steps were skipped between these
 two" without standing in the tree as a node. Paint only, like `LinkMark`;
 `linkSpans` needs no mirror. It is not gated on `linkMarks` — it is the one
 mark that carries state.

 Beside it, to the right, the CAPTION: the head word of each hidden tactic
 (or the `.none` note in italics), so the run reads `⋯ have · intro` as the
 editor's folded line does. It is clickable exactly like the goal's `+N` —
 the same restore, so the reader can undo the hop from either end of it. */
export function HopChip({
  x,
  y,
  folded,
  onRestore,
}: {
  x: number;
  y: number;
  folded: {
    tactics: string[];
    note?: string;
    seeded?: true;
    seededBy?: SeedOrigin;
  };
  onRestore: () => void;
}) {
  const caption = hopCaption(folded);
  // A SEEDED break says WHOSE hand it is before it says how much went — the
  // caption is already italic, and this is where that is spelled out.
  const tip = folded.seeded
    ? `${seedTitle(folded.seededBy, folded.tactics.length)}\n\n${folded.tactics.join("\n")}`
    : `${folded.tactics.length} ${
        folded.tactics.length === 1 ? "step" : "steps"
      } skipped — click to restore\n\n${folded.tactics.join("\n")}`;
  return (
    <g
      style={{ cursor: "pointer" }}
      onClick={(e) => {
        e.stopPropagation();
        onRestore();
      }}
    >
      <title>{tip}</title>
      <rect
        x={x - HOP_CHIP_W / 2}
        y={y - HOP_CHIP_H / 2}
        width={HOP_CHIP_W}
        height={HOP_CHIP_H}
        rx={CHROME_RADIUS}
        fill="var(--ptw-bg)"
      />
      <Codicon
        name={ICON["hop.chip"]}
        size={HOP_CHIP_W}
        x={x - HOP_CHIP_W / 2}
        y={y - HOP_CHIP_W / 2}
        color="var(--ptw-fold-ph)"
      />
      {caption && (
        <text
          x={x + HOP_CAPTION_GAP}
          y={y + BADGE_FONT_PX / 2 - 1}
          fontSize={BADGE_FONT_PX}
          fontFamily={getCodeFontFamily()}
          fontStyle={caption.italic ? "italic" : undefined}
          fill="var(--ptw-comment)"
        >
          {caption.text}
        </text>
      )}
    </g>
  );
}

export function LinkMark({
  x,
  y,
  horiz = false,
  goal,
  stroke,
}: {
  x: number;
  y: number;

  horiz?: boolean;
  goal: boolean;
  stroke: string;
}) {
  const cut = (key: string, c: number, len: number) =>
    horiz ? (
      <line
        key={key}
        x1={x + c - len / 2}
        y1={y}
        x2={x + c + len / 2}
        y2={y}
        stroke="var(--ptw-bg)"
        strokeWidth={4}
      />
    ) : (
      <line
        key={key}
        x1={x}
        y1={y + c - len / 2}
        x2={x}
        y2={y + c + len / 2}
        stroke="var(--ptw-bg)"
        strokeWidth={4}
      />
    );
  return (
    <g pointerEvents="none">
      {goal ? (
        <>
          {cut("c", 0, 7)}
          <circle cx={x} cy={y} r={2} fill={stroke} />
        </>
      ) : (
        <>
          {cut("a", -3.25, 2.5)}
          {cut("b", 3.25, 2.5)}
        </>
      )}
    </g>
  );
}

/** One button of the rail: VS Code's action-bar item — a `RAIL_BTN` square,
 a 16px codicon, no border of its own, the toolbar's hover and pressed
 washes. The rail's GROUP is what wears the widget surface (`RailGroup`). */
function RailButton({
  glyph,
  title,
  onClick,
  style,
}: {
  glyph: ReactNode;
  title: string;
  onClick: () => void;
  /** Paint over the button's own (Restart File's warning form). */
  style?: React.CSSProperties;
}) {
  const tip = useTip();
  return (
    <button
      type="button"
      {...tip.props(title)}
      onClick={onClick}
      data-ptw-baritem=""
      style={style ? { ...RAIL_BTN, ...style } : RAIL_BTN}
    >
      {glyph}
    </button>
  );
}

/** A column of rail buttons on the CANVAS's own colour (the band's,
`--ptw-bg`), with the editor widget's border and shadow. The widget surface
(`editorWidget.background`) is a step darker than the editor in many dark
themes (Catppuccin: #181824 on #1e1e2d), which read as a hole beside the band
(owner report, 2026-12-22); the border and shadow are what lift it. */
function RailGroup({ children }: { children: ReactNode }) {
  return (
    <div
      role="toolbar"
      aria-orientation="vertical"
      style={{
        display: "flex",
        flexDirection: "column",
        padding: RAIL_GROUP_PAD,
        background: STATUSBAR_BG,
        border: `1px solid ${CHROME_BORDER}`,
        borderRadius: CHROME_RADIUS,
        boxShadow: `0 0 3px ${WIDGET_SHADOW}`,
      }}
    >
      {children}
    </div>
  );
}

/** ⌥ held, as a tiny EXTERNAL STORE rather than view state: the mark tabs
read it (a temporary mark's number turns into `×` while ⌥ is down, since
⌥-click is what takes it off), and a keypress must repaint those few pills, not
the 12k-line view. Same sources and the same blur rule as `useAltHeld` below —
key events (only while the webview has focus) plus `altKey` off every pointer
move over the page (which arrives whatever holds focus, so ⌥ held with the caret
in the editor still shows once the pointer moves over the tree), cleared on
window blur. Listeners are attached only while some tab is subscribed. */
const altHeldStore = (() => {
  let held = false;
  const subs = new Set<() => void>();
  const set = (v: boolean) => {
    if (v === held) return;
    held = v;
    for (const f of subs) f();
  };
  const onKey = (e: KeyboardEvent) => set(e.altKey);
  const onPointer = (e: PointerEvent) => set(e.altKey);
  const clear = () => set(false);
  return {
    subscribe(f: () => void): () => void {
      if (subs.size === 0) {
        window.addEventListener("keydown", onKey);
        window.addEventListener("keyup", onKey);
        window.addEventListener("pointermove", onPointer, { passive: true });
        window.addEventListener("blur", clear);
      }
      subs.add(f);
      return () => {
        subs.delete(f);
        if (subs.size > 0) return;
        window.removeEventListener("keydown", onKey);
        window.removeEventListener("keyup", onKey);
        window.removeEventListener("pointermove", onPointer);
        window.removeEventListener("blur", clear);
        held = false;
      };
    },
    get: (): boolean => held,
    server: (): boolean => false,
  };
})();

/** One MARK TAB: a `BADGE_H` pill straddling a box's top-left corner, its
number the stop's place in the reading. The rect is `tourTabWidth(n)` whatever
is drawn inside it (`probe overlap` models that rect), so the `×` a TEMPORARY
mark shows while ⌥ is held is a drawn glyph centred in the same pill, never a
character that could widen it. The author's (source) tabs never change: ⌥-click
on them just jumps.

`inert` is the copy drawn ABOVE the in-place editor while its node is being
edited: same place, same ink, but `pointerEvents: none`, no title and no ×, so
the mark visibly survives the edit without ever taking a click meant for the
caret (2026-09-22 — the tab used to vanish with the box, which read as the mark
being deleted). */
export function TourTab({
  cx,
  cy,
  n,
  total,
  mine,
  on,
  font,
  inert,
  onJump,
  onRemove,
}: {
  /** The pill's centre: the box's left edge, at the box's top. */
  cx: number;
  cy: number;
  n: number;
  total: number;
  mine: boolean;
  on: boolean;
  font: string;
  inert?: boolean;
  onJump?: () => void;
  onRemove?: () => void;
}) {
  const alt = useAltHeld();
  const tabW = tourTabWidth(n);
  const ink = mine ? SEQ_STROKE : "var(--ptw-comment)";
  const text = on ? "var(--ptw-surface)" : ink;
  const cross = mine && alt && !inert;
  // The × is codicon `close` at 12px, centred: its ink (~6.5px) sits well
  // inside the narrowest (one-digit) tab's 14px height.
  const crossPx = 12;
  return (
    <g
      pointerEvents={inert ? "none" : undefined}
      style={inert ? undefined : { cursor: "pointer" }}
      onClick={
        inert
          ? undefined
          : (e) => {
              e.stopPropagation();
              if (mine && e.altKey) onRemove?.();
              else onJump?.();
            }
      }
    >
      {!inert && (
        <title>
          {mine
            ? `Mark ${n} of ${total} (temporary) — click to go, ⌥-click to remove`
            : `Mark ${n} of ${total} (source) — click to go`}
        </title>
      )}
      <rect
        x={cx - tabW / 2}
        y={cy - BADGE_H / 2}
        width={tabW}
        height={BADGE_H}
        rx={CHROME_RADIUS}
        fill={on ? ink : "var(--ptw-surface)"}
        stroke={ink}
      />
      {cross ? (
        <Codicon
          name={ICON["tab.remove"]}
          size={crossPx}
          x={cx - crossPx / 2}
          y={cy - crossPx / 2}
          color={text}
        />
      ) : (
        <text
          x={cx}
          y={cy}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={BADGE_FONT_PX}
          fontFamily={font}
          fill={text}
        >
          {n}
        </text>
      )}
    </g>
  );
}

/** Whether ⌥ is held right now, from `altHeldStore`: the mark tabs read it
(a temporary tab's number turns into `×`). The store's two sources (key events
while the webview has focus, `altKey` off every pointer move whatever holds
focus) and its blur rule are why no subscriber needs listeners of its own. A
press repaints the subscribers, not the tree. */
const useAltHeld = (): boolean =>
  useSyncExternalStore(
    altHeldStore.subscribe,
    altHeldStore.get,
    altHeldStore.server,
  );

/** THE TOP-CENTRE STACK: the MODAL BANNER, and the TOAST beneath it.

The banner says "you are in the middle of something" — the staged calc fill,
an armed delete — until you finish or leave it. A mode you READ in never wears
one (`up to cursor` did until 2026-12-22, over the proof's first lines): the
band's readout counts what it leaves out. It used to be an item
spliced into the STATUS BAR's left group, which made entering a mode RESHUFFLE
the row: every item to its right moved, so arming a delete shifted the very
controls you might be reaching for next. Here the bar never changes shape while
a mode is up, and the banner reads where the transient toast already speaks.

It wears the toast's own chrome and position (`POPUP_CHROME` + the
editor-widget border), inked `SEQ_STROKE` — DANGER for an armed delete — and
carries the `✕` whose exit IS the mode's own `layers` entry, so banner and Esc
cannot disagree.

The two are ONE flex column rather than two absolutely-positioned floaters, so
the toast stacks under a standing banner with no constant to measure either
against. The column takes no pointer events; only the banner's button does. */
export function TopCentre({
  top,
  modal,
  toast,
}: {
  top: number;
  modal: {
    text: string;
    title: string;
    ink: string;
    onExit: () => void;
  } | null;
  toast: {
    text: string;
    key: number;
    anchored?: boolean;
    action?: { label: string; run: () => void };
  } | null;
}) {
  // The column is ALWAYS mounted, and so is the status region inside it: a
  // live region has to exist before its text does for a screen reader to
  // announce the text. Idle, both are empty boxes with no paint, no size to
  // speak of and no pointer events.
  return (
    <div
      style={{
        position: "absolute",
        top,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: Z.popup,
        pointerEvents: "none",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 6,
        maxWidth: "80%",
        // The anchored toast wants the column's full width to be a FIXED one.
        width: toast?.anchored ? TOAST_ANCHORED_W : undefined,
      }}
    >
      {modal && (
        <button
          type="button"
          title={modal.title}
          onClick={modal.onExit}
          style={{
            pointerEvents: "auto",
            boxSizing: "border-box",
            maxWidth: "100%",
            display: "flex",
            alignItems: "center",
            gap: 8,
            whiteSpace: "nowrap",
            ...POPUP_CHROME,
            padding: "4px 10px",
            border: `1px solid ${CHROME_BORDER}`,
            borderRadius: CHROME_RADIUS,
            color: modal.ink,
            fontFamily: CHROME_FONT,
            fontSize: CHROME_TEXT,
            lineHeight: 1.4,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          <span
            style={{
              minWidth: 0,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {modal.text}
          </span>
          <span style={{ opacity: DIM_OPACITY, flexShrink: 0 }}>
            <Codicon name={ICON["help.close"]} />
          </span>
        </button>
      )}
      <div
        role="status"
        aria-live="polite"
        style={{
          width: "100%",
          maxWidth: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
        }}
      >
        {toast && (
          <div
            key={toast.key}
            style={{
              boxSizing: "border-box",
              maxWidth: "100%",
              // ANCHORED (a mark jump's `n/N · caption`): the box is the
              // column's fixed width and its text is left-aligned, so the
              // counter sits at one x from mark to mark and the caption reads
              // to its right; a centred box moved the counter with every
              // caption's length. Other toasts stay centred, sized to fit.
              width: toast.anchored ? "100%" : undefined,
              textAlign: toast.anchored ? "left" : undefined,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              ...FLOATER_CHROME,
              // A NOTIFICATION (2026-10-04, batch 2): every toast wears VS
              // Code's notification surface, border and ink — one look for
              // the plain echo and the one with an Undo.
              background: chromeSurface(NOTIF_BG),
              border: `1px solid ${NOTIF_BORDER}`,
              color: NOTIF_FG,
              padding: "4px 10px",
              // The UI face, as the banner above it and the bar it reports on
              // speak (it was the lone monospace floater). Tabular figures keep
              // an anchored `n/N` at one width from mark to mark.
              fontVariantNumeric: "tabular-nums",
              fontSize: CHROME_TEXT,
              lineHeight: 1.4,
            }}
          >
            {toast.action ? (
              <span
                style={{ display: "inline-flex", alignItems: "center", gap: 10 }}
              >
                <span>{toast.text}</span>
                {/* The action is VS Code's primary BUTTON, as a
                    notification's is (`data-ptw-btn`: its ink and hover). */}
                <button
                  type="button"
                  data-ptw-btn=""
                  onClick={toast.action.run}
                  style={{
                    pointerEvents: "auto",
                    margin: 0,
                    border: "none",
                    padding: "1px 8px",
                    borderRadius: CHROME_RADIUS,
                    font: "inherit",
                    lineHeight: "18px",
                    cursor: "pointer",
                  }}
                >
                  {toast.action.label}
                </button>
              </span>
            ) : (
              toast.text
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** RESTART FILE: what the infoview's own floating button did — `ec.api.restartFile(uri)` — plus what the widget knows.
 Widget-only: the harness (`?restart-stub`) and the static viewer pass none,
 and then there is no button and the host's button (where there is one) is left
 alone. */
export interface RestartInfo {
  onRestart: () => void;
  /** Lean is elaborating this file (`$/lean/fileProgress` with ranges still
   processing), or a restart was clicked and its payload has not arrived:
   the icon spins. */
  busy: boolean;
  /** Lean said "Imports are out of date and must be rebuilt": the item turns
   PROMINENT — VS Code's warning item, icon + "Restart File". */
  outdated: boolean;
}

/* THE HOST BUTTON IS HIDDEN while ANY view that carries Restart File is
mounted (the render matrix mounts many) and comes back with the last: one
`<style>`, counted. A rule, not a DOM write to the host's element, so a host
that re-renders its button re-hides it for free. */
let hostRuleUsers = 0;
let hostRuleEl: HTMLStyleElement | null = null;
function useHostButtonHidden(active: boolean) {
  useEffect(() => {
    if (!active || typeof document === "undefined") return;
    if (hostRuleUsers++ === 0) {
      hostRuleEl = document.createElement("style");
      hostRuleEl.setAttribute("data-ptw-host-button", "");
      hostRuleEl.textContent = HOST_BUTTON_HIDE_CSS;
      document.head.appendChild(hostRuleEl);
    }
    return () => {
      if (--hostRuleUsers === 0) {
        hostRuleEl?.remove();
        hostRuleEl = null;
      }
    };
  }, [active]);
}

/* RESTART FILE ON THE RAIL (owner, 2026-12-22). It was the band's rightmost
item from 2026-10-05, where it lost what the infoview's own button had: a
FLOATING button in the panel's corner, the thing you reach for when Lean is
stuck. It is now the rail's BOTTOM group, its own action bar nearest that
corner. At rest the icon (codicon `debug-restart`); while Lean elaborates the
file, or after a click until the next payload, the spinner (`loading`, VS
Code's `~spin`); where Lean says the imports are out of date it turns
PROMINENT — VS Code's warning item, icon + "Restart File", growing LEFT from
the rail's right edge — the one state in which nothing else will help. The
host's own button stays hidden while this one is drawn: it is
`position: fixed` in the same corner and would cover the band's right end. */
function RestartGroup({
  restart,
  iconOnly,
}: {
  restart: RestartInfo;
  iconOnly: boolean;
}) {
  useHostButtonHidden(true);
  const icon = (
    <span
      data-ptw-spin={restart.busy ? "" : undefined}
      style={{ display: "inline-flex", transformOrigin: "50% 50%" }}
    >
      <Codicon name={restart.busy ? ICON.busy : ICON["rail.restart"]} />
    </span>
  );
  return (
    <RailGroup>
      <RailButton
        glyph={
          restart.outdated && !iconOnly ? (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                font: `${CHROME_TEXT}px ${CHROME_FONT}`,
                whiteSpace: "nowrap",
              }}
            >
              {icon}
              Restart File
            </span>
          ) : (
            icon
          )
        }
        title={
          restart.outdated
            ? "Restart File — this file's imports are out of date and must be rebuilt; restarts it, rebuilding all of its outdated dependencies"
            : restart.busy
              ? "Restart File — Lean is working on this file; restarts it, rebuilding all of its outdated dependencies"
              : "Restart File — restarts this file, rebuilding all of its outdated dependencies"
        }
        style={
          restart.outdated
            ? {
                ...(iconOnly ? null : { width: "auto", padding: "0 6px" }),
                background: STATUSBAR_WARN_BG,
                color: STATUSBAR_WARN_FG,
              }
            : undefined
        }
        onClick={() => restart.onRestart()}
      />
    </RailGroup>
  );
}

export function ZoomRail({
  onWidth,
  iconOnly,
  onZoomIn,
  onZoomOut,
  onExpandAll,
  onCollapseAll,
  onFit,
  restart,
}: {
  /** Restart File, where the host can restart (the widget); absent, none. */
  restart?: RestartInfo;
  /** Told the rail's drawn width, so the message strip can end before it. */
  onWidth: (w: number) => void;
  /** Restart File without its words, its warning colours kept. */
  iconOnly: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onFit: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (ref.current) onWidth(ref.current.offsetWidth);
  });
  return (
    <div
      ref={ref}
      // THE BOTTOM-RIGHT CORNER, beside the canvas these verbs act on, ABOVE
      // the status band (2026-10-04) — never over it. It never moves: an
      // open message strip ends before it (2026-12-22).
      style={{
        position: "absolute",
        right: RAIL_INSET,
        bottom: BAR_H + RAIL_GAP,
        zIndex: Z.chrome,
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-end",
        gap: RAIL_GROUP_GAP,
      }}
    >
      {/* TWO ACTION BARS (2026-10-04, batch 2): the view's zoom, then the
          tree's fold-all pair — each its own visible button, where the
          fold-all pair used to hide on the zoom buttons' ⌥ (the glyph swap
          is gone, and the Layout panel's Expand/Collapse buttons with it). */}
      <RailGroup>
        <RailButton
          glyph={<Codicon name={ICON["rail.zoomIn"]} />}
          title={`Zoom in (${CMD}-scroll zooms at the cursor)`}
          onClick={onZoomIn}
        />
        <RailButton
          glyph={<Codicon name={ICON["rail.zoomOut"]} />}
          title="Zoom out"
          onClick={onZoomOut}
        />
        <RailButton
          glyph={<Codicon name={ICON["rail.fit"]} />}
          title="Fit width"
          onClick={onFit}
        />
      </RailGroup>
      <RailGroup>
        <RailButton
          glyph={<Codicon name={ICON["rail.collapseAll"]} />}
          title={`Collapse to the outline (${CHORD_FOLD_ALL}) — fold each branch where it leaves the trunk; Undo in the toast`}
          onClick={onCollapseAll}
        />
        <RailButton
          glyph={<Codicon name={ICON["rail.expandAll"]} />}
          title={`Expand all (${CHORD_UNFOLD_ALL}) — clear every fold and skip; Undo in the toast`}
          onClick={onExpandAll}
        />
      </RailGroup>
      {restart && <RestartGroup restart={restart} iconOnly={iconOnly} />}
    </div>
  );
}
