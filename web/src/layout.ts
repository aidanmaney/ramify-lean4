import { coordGreedy, coordSimplex, graphStratify, sugiyama } from "d3-dag";
import type { GraphNode, SugiNode } from "d3-dag";
import type {
  HypLine,
  LayoutNode,
  LedgerRow,
  PlacedLink,
  PlacedNode,
  TreeNode,
  WrappedLine,
} from "./types";
import { isLedgerHead } from "./types";
import { postOrder } from "./treeWalk";
import type { ProofStepPosition } from "./paperproof";

type LinkDatum = undefined;

export const CHAR_W = 7.2;

function resolveCodeFontFamily(): string {
  if (typeof document === "undefined") return "monospace";
  const v = getComputedStyle(document.documentElement)
    .getPropertyValue("--vscode-editor-font-family")
    .trim();
  return v !== "" ? `${v}, monospace` : "monospace";
}

let codeFontFamily = resolveCodeFontFamily();
const measureCache = new Map<string, number>();
export function getCodeFontFamily(): string {
  return codeFontFamily;
}
export function refreshCodeFontFamily(): string {
  const f = resolveCodeFontFamily();
  if (f !== codeFontFamily) {
    codeFontFamily = f;
    measureCache.clear();
  }
  return f;
}

export const NODE_FONT_PX = 12;
export const HYP_FONT_PX = 11;

export const NODE_PAD = 12;
export const NODE_PAD_Y = 5;

const MAX_CHARS = 100;

const WRAP_W = MAX_CHARS * CHAR_W;
const MAX_W = WRAP_W + 2 * NODE_PAD;

export const REFLOW_CHARS = 44;

export const REFLOW_MIN_CHARS = 20;

export const REFLOW_MAX_CHARS = MAX_CHARS;

export type ReflowMode = "off" | number;

const budgetFor = (m: ReflowMode): number =>
  m === "off"
    ? WRAP_W
    : Math.max(REFLOW_MIN_CHARS, Math.min(REFLOW_MAX_CHARS, m)) * CHAR_W;
const MIN_W = 60;

/** LEAN'S INACCESSIBLE-NAME DAGGER (`n✝`, `a✝¹`). At 12px the glyph reads as
 a letter `t`, so where the host owns every painter (the harness, the static
 viewer, the playground) it is drawn RAISED, SMALLER and dimmed (dagger.tsx
 paints it); the measurer below charges it at that scale, so a box keeps no
 slack. The widget turns it off: its tagged goals are the infoview's own
 `InteractiveCode`, which draws the glyph full size, and the measure must
 match what paints. Set once, before anything is measured. */
export const DAGGER = "✝";
/** The dagger's size against the text around it, and its lift (em of the
 surrounding text). */
export const DAGGER_SCALE = 0.62;
export const DAGGER_LIFT = 0.35;
let smallDaggers = true;
export function setSmallDaggers(on: boolean): void {
  if (on !== smallDaggers) {
    smallDaggers = on;
    measureCache.clear();
  }
}
export const smallDaggersOn = (): boolean => smallDaggers;

export const measureText = (() => {
  const ctx =
    typeof document !== "undefined"
      ? document.createElement("canvas").getContext("2d")
      : null;

  const raw = (text: string, fontPx: number, italic: boolean): number =>
    ctx
      ? ((ctx.font = `${italic ? "italic " : ""}${fontPx}px ${codeFontFamily}`),
        ctx.measureText(text).width)
      : [...text].length * (fontPx <= HYP_FONT_PX ? HYP_CHAR_W : CHAR_W);

  return (text: string, fontPx: number, italic = false): number => {
    const key = `${italic ? "i" : ""}${fontPx}:${text}`;
    const hit = measureCache.get(key);
    if (hit !== undefined) return hit;
    let w: number;
    if (smallDaggers && text.includes(DAGGER)) {
      const parts = text.split(DAGGER);
      w =
        raw(parts.join(""), fontPx, italic) +
        (parts.length - 1) * DAGGER_SCALE * raw(DAGGER, fontPx, italic);
    } else w = raw(text, fontPx, italic);
    measureCache.set(key, w);
    return w;
  };
})();

export const LINE_H = 16;

export const HYP_GAP = 6;

export const ARROW_GAP = 3;

export const LINK_MARK_OFF = 8;

const HYP_CHAR_W = 6.6;
export const HYP_LINE_H = 13;

/** THE LEAD COLUMN: reserved on every line of a block whose lines carry
 `lead` (a goal with a consumer, outside the `used` breadth — proofToTree
 stamps it), so the names stay aligned whether or not a line wears the `•`. */
export const hypGutterW = (lines: readonly { lead?: boolean }[]) =>
  lines.some((l) => l.lead) ? HYP_MARK_W : 0;
export const HYP_MARK_W = 11;

/** THE FAR-ORIGIN NOTE (2026-10-25, revised 2026-10-27): `from <head>` after
 a context line's text, `HYP_ARROW_GAP` past its ink, in the UI FACE at
 `HYP_FROM_PX` — not the code font and no `←`, which read as part of the goal
 (`←` is Lean syntax: `rw [← h]`, do-notation's `x ← e`). One coding:
 `hypLineInkW` measures it with `measureUiText`, HypBlock paints
 `hypArrowText` in `getUiFontFamily()` at the same size. */
export const HYP_ARROW_GAP = 8;
/** = theme.ts `CHROME_TEXT_SM` (layout cannot import theme: a cycle). */
export const HYP_FROM_PX = 11;
export const hypArrowText = (word: string): string => `from ${word}`;

/** The UI face as the canvas can name it: the host's `--vscode-font-family`
 resolved (a canvas font cannot read `var()`), else the CHROME_FONT fallback.
 The painter uses this same string, so measure and paint name one face. */
function resolveUiFontFamily(): string {
  if (typeof document === "undefined") return "system-ui, sans-serif";
  const v = getComputedStyle(document.documentElement)
    .getPropertyValue("--vscode-font-family")
    .trim();
  return v !== "" ? `${v}, system-ui, sans-serif` : "system-ui, sans-serif";
}
let uiFontFamily = resolveUiFontFamily();
export const getUiFontFamily = (): string => uiFontFamily;
/** UI-face text width; under node a per-character estimate (0.55 em). */
export const measureUiText = (() => {
  const ctx =
    typeof document !== "undefined"
      ? document.createElement("canvas").getContext("2d")
      : null;
  const cache = new Map<string, number>();
  return (text: string, fontPx: number): number => {
    const key = `${uiFontFamily}|${fontPx}:${text}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    let w: number;
    if (ctx) {
      ctx.font = `${fontPx}px ${uiFontFamily}`;
      w = ctx.measureText(text).width;
    } else w = [...text].length * fontPx * 0.55;
    cache.set(key, w);
    return w;
  };
})();
export function refreshUiFontFamily(): string {
  uiFontFamily = resolveUiFontFamily();
  return uiFontFamily;
}
/** A context line's ink width from the block's text column: indent, text,
 and the arrow where the line carries one. */
export function hypLineInkW(l: HypLine): number {
  return (
    (l.indent ?? 0) +
    measureText(l.text, HYP_FONT_PX) +
    (l.arrow
      ? HYP_ARROW_GAP + measureUiText(hypArrowText(l.arrow), HYP_FROM_PX)
      : 0)
  );
}

export const HYP_SEP_H = 7;

/** The vertical CENTRE of hyp line `j`, measured from the top of the context
 block. The ONE coding of that arithmetic: `HypBlock` paints marks, washes and
 hit strips from it, and the provenance connector anchors on it — measurer and
 renderer paired, as the separator's extra height is easy to forget. */
export function hypLineOffset(lines: readonly HypLine[], j: number): number {
  const sepIndex = lines.findIndex((l) => l.sep);
  return (
    (sepIndex >= 0 && j >= sepIndex ? HYP_SEP_H : 0) + (j + 0.5) * HYP_LINE_H
  );
}

export const TRUNK_INDENT = 56;

const SPAWN_INDENT_MAX = 4;
export const TRUNK_INSET = 16;

export const ASIDE_X = TRUNK_INSET + 14;
const ASIDE_DROP = 4;
const ASIDE_CLEAR = 10;
const ASIDE_TRACK_GAP = 24;

function floatsComment(
  aside: boolean | "track",
  d: { type: string; parents: readonly unknown[]; commentBlockH: number },
): boolean {
  return (
    !!aside && d.type === "tactic" && d.parents.length > 0 && d.commentBlockH > 0
  );
}

/** The room a strip drawn BELOW the box takes (`TreeNode.commentBelow`: a
 folded goal's generated summary), 0 for every other node. Like a floated
 strip it is outside the band, so `bandTopH` leaves it out and `inkExtent`,
 `nodeSpan` and the trunk's `bottom` add it back — on the other side. */
export function belowH(d: LayoutNode): number {
  return d.commentBelow && !d.commentFloats && d.commentBlockH > 0
    ? d.commentBlockH - COMMENT_GAP + BELOW_GAP
    : 0;
}

/** Box to strip, for a strip BELOW the box: the trunk's step gap, so a folded
 goal's summary lands where its first step's strip stood in the stacked
 layout while the goal was open (`TRUNK_GAP_STEP` down to that step's band,
 whose strip is the band's first thing). */
const BELOW_GAP = 14;

export function bandTopH(d: LayoutNode): number {
  return d.caseH + (d.commentFloats || belowH(d) > 0 ? 0 : d.commentBlockH);
}

export function inkExtent(d: LayoutNode): { up: number; down: number } {
  const half = (bandTopH(d) + d.h) / 2;
  return {
    up: half + (d.commentFloats ? d.commentBlockH : 0),
    down: half + belowH(d),
  };
}

/** WIDE'S CASE BADGES ON ONE LINE. Sugiyama centres each node's ink on its
 layer, so sibling cases of different heights (`induction n`'s short `zero`
 beside a taller `succ`) wore their `case` badges at different heights. Paint
 only: siblings (same parent) sharing a layer (same `y`) raise their badge to
 the TOPMOST badge among them — still inside the layer's reservation, which is
 the tallest member's height — and nothing is re-laid. Returns each raised
 node's lift in px (absent = 0). Read by the renderer and by `probe overlap`;
 the compact layouts place cases on their own rows and never call it. */
export function caseBadgeLifts(
  placed: readonly PlacedNode[],
): Map<string, number> {
  const groups = new Map<string, { id: string; top: number }[]>();
  for (const pn of placed) {
    const d = pn.data;
    if (d.caseH <= 0) continue;
    const key = `${d.parents[0]?.id ?? ""}\u0000${Math.round(pn.y)}`;
    const top = pn.y - (bandTopH(d) + d.h) / 2;
    const g = groups.get(key);
    if (g) g.push({ id: d.id, top });
    else groups.set(key, [{ id: d.id, top }]);
  }
  const out = new Map<string, number>();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const min = Math.min(...g.map((e) => e.top));
    for (const e of g) if (e.top - min > 0.5) out.set(e.id, e.top - min);
  }
  return out;
}

/** The TOP edge of the comment strip, relative to the node's placed `y` — the
 one coding every paint site (lines, the clamp rule, the `⋯ more` row, the
 comment editor) and `probe overlap` read. Above the box the block is the
 lines then `COMMENT_GAP`; below it (`belowH`) `BELOW_GAP` comes first and
 the lines follow. */
export function commentStripTop(d: LayoutNode): number {
  const top = bandTopH(d);
  const boxTop = (top - d.h) / 2;
  if (belowH(d) > 0) return boxTop + d.h + BELOW_GAP;
  return boxTop - top + (d.commentFloats ? -d.commentBlockH : d.caseH);
}

/** The strip's left inset from the box's left edge in the compact layouts. A
 strip BELOW a goal starts where its first step's strip started while the goal
 was open (that step sits at the goal's own left, its strip `COMMENT_INDENT`
 in), the root goal included. */
export function commentIndentOf(d: {
  parents: readonly unknown[];
  commentBelow?: boolean;
}): number {
  return d.parents.length > 0 || d.commentBelow ? COMMENT_INDENT : 0;
}

/** The frontier lane under an open goal: a stub of trunk (`CHIP_TOP_GAP`)
 down to the next-step slot, which is `CHIP_LANE_H` tall — a tactic-shaped
 placeholder where the next tactic will stand, not a 15px afterthought. */
export const CHIP_TOP_GAP = 10;
export const CHIP_LANE_H = 22;
const TRUNK_GAP_STEP = 14;
export const TRUNK_GAP_BRANCH = 24;
/** The run below a HOPPED goal: room for the hop chip (`HOP_CHIP_H`) with
 line on BOTH sides of it, so the reader sees the spine pick up again after
 the cut (14px left the old break hugging the box — reported as not
 obviously continuing). The chip is drawn at the run's midpoint. */
export const TRUNK_GAP_HOP = 34;
const BRANCH_COL_GAP = 18;

function trunkLayout(
  visible: LayoutNode[],
  srcRank: (id: string) => number,

  sideBySide = false,

  aside: boolean | "track" = false,

  srcCol: (id: string) => number = () => Infinity,
): {
  nodes: PlacedNode[];
  links: PlacedLink[];
  extent: { width: number; height: number; trackX?: number };
} {
  const kids = new Map<string, LayoutNode[]>();
  for (const n of visible)
    for (const p of n.parents)
      (kids.get(p.id) ?? kids.set(p.id, []).get(p.id)!).push(n);

  const placed = new Map<string, PlacedNode>();
  const nodes: PlacedNode[] = [];
  const links: PlacedLink[] = [];
  let width = 0;

  let trackFloor = -Infinity;

  const effOf = (n: LayoutNode): number => {
    const indent = commentIndentOf(n);
    return Math.max(
      n.w,
      (n.commentW > 0 ? indent : 0) + n.commentW,
      (n.caseW > 0 ? indent : 0) + n.caseW,
    );
  };

  interface Span {
    y0: number;
    y1: number;
    lo: number;
    hi: number;
  }

  const nodeSpan = (pn: PlacedNode): Span => {
    const d = pn.data;
    const floats = !!d.commentFloats;
    const band = bandTopH(d) + d.h;
    const left = pn.x - d.w / 2;

    return {
      y0: pn.y - band / 2 - (floats ? d.commentBlockH : 0),
      y1: pn.y + band / 2 + belowH(d),
      lo: left,
      hi: left + effOf(d),
    };
  };

  function linkSpans(l: PlacedLink): Span[] {
    const sd = l.source.data;
    const td = l.target.data;

    const startY = l.source.y + (sd.h + bandTopH(sd)) / 2;
    const bandTop = l.target.y - (td.h + bandTopH(td)) / 2;
    const contentTop = bandTop + bandTopH(td);
    const sLeft = l.source.x - sd.w / 2;
    const tLeft = l.target.x - td.w / 2;
    const col = sLeft + TRUNK_INSET;
    if (l.col) {
      const childLane = tLeft + TRUNK_INSET;
      const hy = bandTop - ARROW_GAP * 2;
      return [
        { y0: startY, y1: hy, lo: col, hi: col },
        { y0: hy, y1: hy, lo: Math.min(col, childLane), hi: Math.max(col, childLane) },
        { y0: hy, y1: contentTop - ARROW_GAP, lo: childLane, hi: childLane },
      ];
    }

    if (l.lane !== undefined) {
      const srcBoxMid = l.source.y + bandTopH(sd) / 2;
      if (Math.abs(tLeft - (l.lane - TRUNK_INSET)) < 0.5)
        return [
          { y0: srcBoxMid, y1: contentTop - ARROW_GAP, lo: l.lane, hi: l.lane },
        ];
      const landY = contentTop + td.h / 2;
      return [
        { y0: srcBoxMid, y1: landY, lo: l.lane, hi: l.lane },
        { y0: landY, y1: landY, lo: l.lane, hi: tLeft - ARROW_GAP },
      ];
    }
    if (Math.abs(tLeft - sLeft) < 0.5)
      return [{ y0: startY, y1: contentTop - ARROW_GAP, lo: col, hi: col }];
    const landY = contentTop + td.h / 2;
    return [
      { y0: startY, y1: landY, lo: col, hi: col },
      { y0: landY, y1: landY, lo: col, hi: tLeft - ARROW_GAP },
    ];
  }

  const overlapsY = (a: Span, b: Span) =>
    a.y0 < b.y1 + 1 && b.y0 < a.y1 + 1;

  // global cursor precisely so a column can restart at its sibling's top.
  //
  // `place` recurses once per tree level, and a proof's trunk is one level per
  // tactic — a linear chain of ~650 steps overflowed the stack here. It is
  // therefore a GENERATOR driven by `runPlace`'s explicit stack: each
  // `yield [child, x, y]` is exactly the recursive call it replaced (the
  // parent is suspended, the child runs to completion, its result comes
  // back), so visit order, the shared cursors and every result are unchanged.
  type PlaceResult = { pn: PlacedNode; bottom: number; right: number };
  type PlaceRequest = readonly [LayoutNode, number, number];
  function* place(
    n: LayoutNode,
    x0: number,
    y0: number,
  ): Generator<PlaceRequest, PlaceResult, PlaceResult> {
    const already = placed.get(n.id);
    if (already)

      return { pn: already, bottom: y0, right: x0 };

    const floats =
      floatsComment(aside, n) &&
      !(sideBySide && (kids.get(n.id) ?? []).length > 1);
    n.commentFloats = floats;
    const below = belowH(n);
    const cB = floats || below > 0 ? 0 : n.commentBlockH;
    const band = n.caseH + cB + n.h;

    const eff = effOf(n);

    const isAside = !!aside && n.type === "tactic" && n.parents.length > 0;

    if (isAside) y0 = Math.max(y0, trackFloor + (floats ? n.commentBlockH : 0));
    const pn: PlacedNode = { x: x0 + n.w / 2, y: y0 + band / 2, data: n };
    placed.set(n.id, pn);
    nodes.push(pn);
    let bottom = y0 + band + below + n.chipH;
    let right = x0 + eff;
    // A strip BELOW a goal reaches right, into the lane the aside modes float
    // tactics (and their strips, which hang ABOVE the tactic) in, so it raises
    // the track's floor exactly as an aside tactic's own box does — else the
    // next floated strip lands on it (`probe overlap`, spine: 2 before this).
    if (aside && below > 0)
      trackFloor = Math.max(trackFloor, y0 + band + below + ASIDE_DROP);

    const cs = (kids.get(n.id) ?? []).slice().sort((a, b) => {
      const ra = srcRank(a.id);
      const rb = srcRank(b.id);

      return ra === rb ? 0 : ra - rb;
    });

    const mainCs = cs.filter((c) => !c.side);
    const sideCs = cs.filter((c) => c.side);
    const order =
      sideCs.length === 0 || mainCs.length === 0
        ? cs
        : sideBySide
          ? [...mainCs, ...sideCs]
          : [...sideCs, ...mainCs];
    if (sideBySide && order.length > 1) {
      const top = bottom + TRUNK_GAP_BRANCH;

      const contour: Span[] = [];
      let colX = x0;

      const floorAtSplit = trackFloor;
      let floorAfter = trackFloor;
      for (const c of order) {
        const isFirst = colX === x0;
        trackFloor = floorAtSplit;

        const nodeMark = nodes.length;
        const linkMark = links.length;
        const r = yield [c, colX, top] as const;
        const colNodes = nodes.slice(nodeMark);
        const colLinks = links.slice(linkMark);
        const spans = [
          ...colNodes.map(nodeSpan),
          ...colLinks.flatMap(linkSpans),
        ];
        let shift = 0;
        if (!isFirst && spans.length > 0) {
          shift = Infinity;
          for (const L of spans)
            for (const R of contour)
              if (overlapsY(L, R))
                shift = Math.min(shift, L.lo - R.hi - BRANCH_COL_GAP);

          const minLo = Math.min(...spans.map((s) => s.lo));
          shift = Math.min(shift, minLo - x0);
          shift = Math.max(0, shift === Infinity ? 0 : shift);
          if (shift > 0)
            for (const cn of colNodes) cn.x -= shift;
        }

        links.push({ source: pn, target: r.pn, col: !isFirst });
        for (const sSpan of spans)
          contour.push(
            shift > 0 ? { ...sSpan, lo: sSpan.lo - shift, hi: sSpan.hi - shift } : sSpan,
          );
        const colRight = Math.max(...spans.map((s) => s.hi)) - shift;
        colX = Math.max(colX, colRight) + BRANCH_COL_GAP;
        bottom = Math.max(bottom, r.bottom);
        right = Math.max(right, colRight);
        floorAfter = Math.max(floorAfter, trackFloor);
      }
      trackFloor = floorAfter;
      return { pn, bottom, right };
    }

    const last = order[order.length - 1];
    const trunk =
      n.ledger !== undefined
        ? undefined
        : n.chain
          ? order.find((c) => c.ledger !== undefined)
          : // B4 — a trace's leaves are ALL side-work: not one of them
            // continues the proof, so none of them takes the trunk lane. The
            // default (`last` resumes the trunk) put the sixth lemma of a
            // `simp` under the step and the other five beside it, which read
            // as though that one were the step's continuation.
            last?.traceLeaf
            ? undefined
            : last;

    const stubY = y0 + n.caseH + cB + n.h / 2;
    const boxBottom = y0 + band + below + n.chipH;
    const mark = nodes.length;

    if (isAside) trackFloor = Math.max(trackFloor, boxBottom + ASIDE_DROP);
    if (isAside) bottom = stubY + ASIDE_CLEAR;
    for (const c of order) {
      const gap = isAside
        ? c === order[0]
          ? 0
          : TRUNK_GAP_BRANCH
        : n.type === "goal" && order.length === 1
          ? c.type === "tactic" && aside
            ? ASIDE_DROP
            : n.folded?.kind === "hop"
              ? TRUNK_GAP_HOP
              : TRUNK_GAP_STEP
          : TRUNK_GAP_BRANCH;

      const spawnCol =
        c.spawned && n.ledger === undefined ? srcCol(c.id) : Infinity;
      const spawnExtra =
        !aside && !sideBySide && Number.isFinite(spawnCol) && n.position
          ? Math.min(
              SPAWN_INDENT_MAX,
              Math.max(0, spawnCol - n.position.start.character),
            ) * CHAR_W
          : 0;
      const r = yield [
        c,
        c === trunk ? x0 : x0 + TRUNK_INDENT + spawnExtra,
        bottom + gap,
      ] as const;

      links.push(
        isAside
          ? { source: pn, target: r.pn, lane: x0 + TRUNK_INSET }
          : { source: pn, target: r.pn },
      );
      bottom = r.bottom;
      right = Math.max(right, r.right);
    }
    if (isAside) {
      const parentPn = placed.get(n.parents[0].id);

      let clearX = Math.max(
        x0 + ASIDE_X,
        parentPn
          ? parentPn.x -
              parentPn.data.w / 2 +
              (floats ? effOf(parentPn.data) : parentPn.data.w) +
              ASIDE_TRACK_GAP
          : x0 + ASIDE_X,
      );

      const inkTop = floats ? y0 - n.commentBlockH : y0;
      for (const o of nodes.slice(mark)) {
        const b = nodeSpan(o);
        if (b.y0 < boxBottom && inkTop < b.y1)
          clearX = Math.max(clearX, b.hi + ASIDE_TRACK_GAP);
      }
      pn.x = clearX + n.w / 2;
      right = Math.max(right, clearX + eff);
      bottom = Math.max(bottom, boxBottom);

      trackFloor = Math.max(trackFloor, boxBottom + ASIDE_DROP);
    }
    return { pn, bottom, right };
  }

  function runPlace(n: LayoutNode, x0: number, y0: number): PlaceResult {
    const stack = [place(n, x0, y0)];
    let sent: PlaceResult | undefined;
    for (;;) {
      const step = stack[stack.length - 1].next(sent as PlaceResult);
      if (step.done) {
        stack.pop();
        if (stack.length === 0) return step.value;
        sent = step.value;
      } else {
        stack.push(place(...step.value));
        sent = undefined;
      }
    }
  }

  let cursor = 0;
  for (const r of visible.filter((n) => n.parents.length === 0)) {
    if (nodes.length > 0) cursor += TRUNK_GAP_BRANCH;
    cursor = runPlace(r, 0, cursor).bottom;
  }

  // The one shared column the aligned pass slides every aside tactic to. It is
  // PUBLISHED (never re-derived downstream) so the view can draw the seam the
  // reflow width is dragged by; nothing here moves because of it.
  let trackX: number | undefined;
  if (aside === "track" && !sideBySide) {
    const isTrack = (pn: PlacedNode) =>
      pn.data.type === "tactic" && pn.data.parents.length > 0;
    trackX = 0;
    for (const pn of nodes)
      if (!isTrack(pn))
        trackX = Math.max(
          trackX,
          pn.x - pn.data.w / 2 + effOf(pn.data) + ASIDE_TRACK_GAP,
        );

    for (const pn of nodes)
      if (isTrack(pn)) pn.x = Math.max(pn.x, trackX + pn.data.w / 2);
  }

  for (const pn of nodes) width = Math.max(width, pn.x - pn.data.w / 2 + effOf(pn.data));
  return { nodes, links, extent: { width, height: cursor, trackX } };
}

function fitPrefix(
  text: string,
  maxW: number,
  fontPx: number,
  italic: boolean,
): number {
  let lo = 1;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measureText(text.slice(0, mid), fontPx, italic) <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export const CONT_INDENT = 18;

const NEST_INDENT = 10;

const SEAM_MIN_FILL = 0.4;

const EAGER_MIN_FILL = 0.3;

const EAGER_MIN_SEG = 0.65;

const BREAK_BEFORE_STRONG = new Set([
  "→", "↔", "∧", "∨", "⊢",

  "∀", "∃", "Σ", "λ", "fun",
]);

const BREAK_BEFORE_KEYWORD = new Set([
  "using", "with", "at", "by", "from", "generalizing", ":=",
]);
const BREAK_BEFORE_WEAK = new Set([
  "=", "≠", "≤", "≥", "<", ">", "∣", ":=", ":", "↦",
]);

const OPENERS = "([{⟨";
const CLOSERS = ")]}⟩";

const OP_CHARS = "+-*/^=<>≤≥≠∣∧∨→↔↦%·∘:⊢";
const isOperator = (t: string) =>
  t.length > 0 && [...t].every((c) => OP_CHARS.includes(c));
function depthDelta(s: string): number {
  let d = 0;
  for (const ch of s) {
    if (OPENERS.includes(ch)) d++;
    else if (CLOSERS.includes(ch)) d--;
  }
  return d;
}

function seamRank(
  left: string,
  right: string | undefined,
  depth = 0,
): number {
  if (isOperator(left)) return 0;
  let base = 0;
  if (
    left.endsWith(",") ||
    left.endsWith(";") ||
    (right !== undefined &&
      (BREAK_BEFORE_STRONG.has(right) || BREAK_BEFORE_KEYWORD.has(right)))
  )
    base = 3;
  else if (
    CLOSERS.includes(left[left.length - 1]) ||
    (right !== undefined && right.length > 0 && OPENERS.includes(right[0]))
  )
    base = 2;
  else if (right !== undefined && BREAK_BEFORE_WEAK.has(right)) base = 1;
  return base > 0 && depth > 0 ? base - 1 : base;
}

function wrapLine(
  text: string,
  maxW: number,
  fontPx = NODE_FONT_PX,
  italic = false,

  indentMode: "flat" | "nested" | "none" = "flat",

  eagerSeams = indentMode === "nested",
): WrappedLine[] {
  const prose = indentMode === "none";
  const out: WrappedLine[] = [];
  const words = text.split(" ");
  let i = 0;
  let depth = 0;
  while (i < words.length) {
    const cont = out.length > 0;

    const indent =
      !cont || indentMode === "none"
        ? 0
        : indentMode === "nested"
          ? Math.min(CONT_INDENT + depth * NEST_INDENT, maxW * 0.4)
          : CONT_INDENT;
    const budget = maxW - indent;

    if (measureText(words[i], fontPx, italic) > budget) {
      const cut = fitPrefix(words[i], budget, fontPx, italic);
      const head = words[i].slice(0, cut);
      out.push({ text: head, cont, indent, seg: 0 });
      depth += depthDelta(head);
      words[i] = words[i].slice(cut);
      continue;
    }

    const seamLast: (string | null)[] = [null, null, null, null];
    const seamFirst: (string | null)[] = [null, null, null, null];
    const note = (rank: number, line: string, hasMore: boolean) => {
      if (rank === 0 || !hasMore) return;
      seamLast[rank] = line;
      if (
        seamFirst[rank] === null &&
        measureText(line, fontPx, italic) >= EAGER_MIN_FILL * budget
      )
        seamFirst[rank] = line;
    };
    let cur = words[i];
    let d = Math.max(0, depth + depthDelta(words[i]));
    if (!prose) note(seamRank(words[i], words[i + 1], d), cur, i + 1 < words.length);
    let j = i + 1;
    for (; j < words.length; j++) {
      const cand = cur + " " + words[j];
      if (measureText(cand, fontPx, italic) > budget) break;
      cur = cand;
      d = Math.max(0, d + depthDelta(words[j]));
      if (!prose)
        note(seamRank(words[j], words[j + 1], d), cand, j + 1 < words.length);
    }

    const usable = (s: string | null): s is string =>
      s !== null && measureText(s, fontPx, italic) >= SEAM_MIN_FILL * budget;

    const worthBreaking =
      measureText(words.slice(i).join(" "), fontPx, italic) >=
      EAGER_MIN_SEG * budget;
    const eager =
      eagerSeams && worthBreaking
        ? (seamFirst[3] ?? seamFirst[2] ?? seamFirst[1])
        : null;
    const chosen =
      eager ??
      (j >= words.length
        ? cur
        : usable(seamLast[3])
          ? seamLast[3]
          : usable(seamLast[2])
            ? seamLast[2]
            : usable(seamLast[1])
              ? seamLast[1]
              : cur);
    out.push({ text: chosen, cont, indent, seg: 0 });
    depth = Math.max(0, depth + depthDelta(chosen));
    i += chosen.split(" ").length;
  }
  return out;
}

function wrapText(
  text: string,
  maxW: number,
  fontPx = NODE_FONT_PX,
  italic = false,
  indentMode: "flat" | "nested" | "none" = "flat",
  eagerSeams = indentMode === "nested",
): WrappedLine[] {
  return text
    .split("\n")
    .flatMap((segment, i) =>

      wrapLine(segment, maxW, fontPx, italic, indentMode, eagerSeams).map(
        (l) => ({ ...l, seg: i }),
      ),
    );
}

export const COMMENT_FONT_PX = 11;

export const COMMENT_LINE_H = 18;
export const COMMENT_GAP = 10;

export const COMMENT_INDENT = TRUNK_INSET + 8;

export const CASE_FONT_PX = 10;
export const CASE_LINE_H = 14;
export const CASE_GAP = 4;
/** The dim word ahead of every case badge — the infoview's and Lean's own
 `case pos h` wording (2026-10-04). Drawn as a tspan at `DIM_OPACITY` before
 the label; `caseSize` measures the two together, so the paint and the
 reserve are one string. */
export const CASE_PREFIX = "case ";
function caseSize(
  label: string | undefined,
): Pick<LayoutNode, "caseH" | "caseW"> {
  if (!label) return { caseH: 0, caseW: 0 };
  return {
    caseH: CASE_LINE_H + CASE_GAP,
    caseW: measureText(CASE_PREFIX + label, CASE_FONT_PX),
  };
}

export const COMMENT_CLAMP_MIN = 4;
export const COMMENT_CLAMP_SHOWN = 2;
export const COMMENT_RULE_INDENT = 9;

export const COMMENT_MORE_PAD = 4;
/** The widest a GENERATED strip (`∴`/`≈`, `TreeNode.commentGenerated`) wraps,
 in columns: what a ~300px infoview panel holds beside the trunk (36 ×
 `CHAR_W`, the same unit as every wrap budget, plus the strip's indent). An author's comment at the
 full width runs to `MAX_CHARS`; a templated sentence up to 260 characters
 long must not, or a narrated proof grows a strip several box widths wide
 beside every step. The Width setting still applies where it is narrower. */
export const GENERATED_COMMENT_CHARS = 36;

function commentSize(
  text: string | undefined,
  reflow: ReflowMode = "off",
  expanded = false,
  generated = false,
): Pick<
  LayoutNode,
  "commentLines" | "commentBlockH" | "commentW" | "commentMore"
> {
  if (!text)
    return { commentLines: [], commentBlockH: 0, commentW: 0 };

  const wrapped = wrapText(
    text,
    generated
      ? Math.min(budgetFor(reflow), GENERATED_COMMENT_CHARS * CHAR_W)
      : budgetFor(reflow),
    COMMENT_FONT_PX,
    true,
    "none",
    reflow !== "off",
  );
  const big = wrapped.length >= COMMENT_CLAMP_MIN;
  let shown =
    big && !expanded ? wrapped.slice(0, COMMENT_CLAMP_SHOWN) : wrapped;

  while (big && !expanded && shown.length > 1 && !shown[shown.length - 1].text)
    shown = shown.slice(0, -1);
  const commentMore = big
    ? {
        hidden: expanded ? 0 : wrapped.length - shown.length,
        expanded,
        label: expanded
          ? "⌃ collapse"
          : `⋯ ${wrapped.length - shown.length} more lines`,
      }
    : undefined;

  const commentLines = big
    ? shown.map((l) => ({ ...l, indent: l.indent + COMMENT_RULE_INDENT }))
    : shown;
  const commentW = Math.max(
    ...commentLines.map(
      (l) =>
        l.indent + measureText(l.text, COMMENT_FONT_PX, true),
    ),
    commentMore
      ? COMMENT_RULE_INDENT +
          measureText(commentMore.label, COMMENT_FONT_PX, false) +
          COMMENT_MORE_PAD
      : 0,
  );
  return {
    commentLines,

    commentBlockH:
      (commentLines.length + (commentMore ? 1 : 0)) * COMMENT_LINE_H +
      COMMENT_GAP,
    commentW,
    commentMore,
  };
}

/** Room reserved at a goal box's TOP-RIGHT for the fold control (2026-10-04,
 VS Code's): a `FOLD_ICON` codicon box at the reserve's left edge
 (`chevron-down` open, `chevron-right` folded) and, folded, `+N` starting
 `FOLD_PH_X` in — 15, four past the `chevron-right`'s ink — at
 `BADGE_FONT_PX + 1`, where `+99` inks ~20px, plus 3px of air before the
 border. Constant whatever the state, so folding never changes a box's width.
 Only a goal that CAN wear the control reserves it (one with children, or one
 already folded), and only the TOP line — the line the control shares — is
 widened. One coding with the renderer's paint and the `[data-ptw-corner]`
 hit rect (`CORNER_W` × `CORNER_HIT_H`). */
export const CORNER_W = 38;
export const FOLD_ICON = 16;
export const FOLD_PH_X = 15;
/** The middle of a box's TOP line from its top edge — the first context
 line's when there is a context block, else the label's. The chevron is
 centred on it and `+N` sits on it (baseline `+ FOLD_PH_DROP`); the chevron's
 ink then starts below the goal hover bar's `BAR_OVERLAP`. */
export const topLineMid = (hasHyps: boolean): number =>
  NODE_PAD_Y + (hasHyps ? HYP_LINE_H : LINE_H) / 2;
export const FOLD_PH_DROP = 3.5;

/** The ink width of a box's TOP line — the first hyp line (gutter included)
 when there is a context block, else the label's first line. The corner
 control sits at the END of this line, VS Code's fold-badge placement, rather
 than at the box's far right: a goal wider than the panel keeps its right edge
 off-screen, which is how the root's `−` came to be reported as missing. ONE
 coding, read by `sizeOf`'s corner reserve and by the renderer's glyph x. */
export function topLineWidth(
  lines: readonly WrappedLine[],
  hypLines: readonly HypLine[],
): number {
  return hypLines.length > 0
    ? hypLineInkW(hypLines[0]) + hypGutterW(hypLines)
    : (lines[0]?.indent ?? 0) +
        measureText(lines[0]?.text ?? "", NODE_FONT_PX);
}

/** THE CLOSING MARK (the playground's `closedMarks`): a tombstone `∎` after
 the LAST line of a tactic that closes its goal, in `--ptw-closed`. ONE
 coding, read by `sizeOf`'s reserve and by the renderer's x: the mark starts
 `CLOSED_MARK_GAP` after the last line's ink. */
export const CLOSED_MARK = "∎";
export const CLOSED_MARK_GAP = 5;
/** The mark is DRAWN, not set as text (design language rule 6: the `∎`
 glyph falls back to a font that inks it at half the text height): a QUIET
 tombstone (2026-10-23 — the cap-height block read as a terminal cursor) — a
 square about 0.45em, standing on the last line's BASELINE and so reaching
 x-height, painted at `DIM_OPACITY`. Width and height are the measurer's and
 the renderer's one coding; `CLOSED_MARK_BASELINE` is the label's own
 baseline offset below the line's middle (the text paint's `dy="0.32em"`). */
export const CLOSED_MARK_W = Math.round(NODE_FONT_PX * 0.45);
export const CLOSED_MARK_H = CLOSED_MARK_W;
export const CLOSED_MARK_BASELINE = 0.32 * NODE_FONT_PX;
/** Where the mark starts, from the label's left padding edge. */
export function closedMarkX(lines: readonly WrappedLine[]): number {
  const last = lines[lines.length - 1];
  return (
    (last?.indent ?? 0) +
    measureText(last?.text ?? "", NODE_FONT_PX) +
    CLOSED_MARK_GAP
  );
}
const closedMarkW = (lines: readonly WrappedLine[]): number =>
  closedMarkX(lines) + CLOSED_MARK_W;

function sizeOf(
  text: string,
  hyps: HypLine[] | undefined,
  reflow: ReflowMode = "off",
  corner = 0,
  closed = false,
): Pick<LayoutNode, "lines" | "w" | "h" | "hypH" | "hyps"> {
  const budget = budgetFor(reflow);
  const lines = wrapText(
    text,
    budget,
    NODE_FONT_PX,
    false,
    reflow !== "off" ? "nested" : "flat",
  );
  const widest = Math.max(
    ...lines.map(
      (l) => l.indent + measureText(l.text, NODE_FONT_PX),
    ),
  );
  const cap = reflow !== "off" ? budget + 2 * NODE_PAD : MAX_W;
  const labelW = Math.max(MIN_W, Math.min(cap, widest + 2 * NODE_PAD));
  const { hypLines, hypW, hypH } = hypBlockSize(hyps, reflow);
  // The corner glyph shares the box's TOP line: the first hyp line when there
  // is a context block, else the label's first line. Widen only for that.
  const topW = corner > 0 ? topLineWidth(lines, hypLines) : 0;
  return {
    lines,
    hyps: hypLines,
    w: Math.max(
      labelW,
      hypW,
      corner > 0 ? topW + 2 * NODE_PAD + corner : 0,
      closed ? closedMarkW(lines) + 2 * NODE_PAD : 0,
    ),
    h: hypH + lines.length * LINE_H + 2 * NODE_PAD_Y,
    hypH,
  };
}

function hypBlockSize(
  hyps: HypLine[] | undefined,
  reflow: ReflowMode,
): { hypLines: HypLine[]; hypW: number; hypH: number } {
  const budget = budgetFor(reflow);
  const raw = hyps ?? [];

  const gutter = hypGutterW(raw);

  const hypLines: HypLine[] = reflow === "off"
    ? raw
    : raw.flatMap((l) =>
        l.more
          ? [l]
          : wrapText(
          l.text,
          budget - gutter,
          HYP_FONT_PX,
          false,
          "nested",

          false,
        ).map(
          (w, k, all) => ({
            text: w.text,
            used: l.used,
            lead: l.lead,
            cont: w.cont,
            indent: w.indent,
            sep: w.cont ? undefined : l.sep,
            // The far-origin arrow ends the hypothesis: the LAST piece only.
            arrow: k === all.length - 1 ? l.arrow : undefined,
            // Provenance rides every wrapped piece: a hypothesis that spills
            // over two lines came from ONE step, and hovering either half must
            // say so.
            origin: l.origin,
            originText: l.originText,
            originLine: l.originLine,
            // D5 — and the hypothesis itself, for the same reason: the rename
            // reads the WHOLE type from whichever piece the pointer is on.
            hypName: l.hypName,
            hypType: l.hypType,
          }),
        ),
      );
  const hypW =
    hypLines.length > 0
      ? Math.max(
          ...hypLines.map(hypLineInkW),
        ) +
        gutter +
        2 * NODE_PAD
      : 0;

  const sepExtra = hypLines.some((l) => l.sep) ? HYP_SEP_H : 0;
  const hypH =
    hypLines.length > 0 ? hypLines.length * HYP_LINE_H + sepExtra + HYP_GAP : 0;
  return { hypLines, hypW, hypH };
}

export interface LayoutEngineOptions {
  reflow?: ReflowMode;

  chips?: boolean;

  comments?: boolean | "instead";

  commentsHidden?: ReadonlySet<string>;

  commentsExpanded?: ReadonlySet<string>;

  /** The tactics that wear the CLOSING MARK (the view's `closedMarks`):
   each is sized with room for `∎` after its last line and stamped
   `closedMark`, which is what the renderer paints from. */
  closedMarks?: ReadonlySet<string>;
}

/** A ledger continuation row's reserved gutter, and the row's DISCLOSURE
 mark drawn in it (the view's row paint: a `chevron-right`/`-down` codicon)
 — `LEDGER_MARK_PX` square at the gutter's left edge,
 vertically centred on its `LINE_H` row. Measurer and renderer share both. */
export const LEDGER_MARK_PX = 12;
/** The clear run between the mark's box and the row's relation glyph. The
 chevron's ink ends ~3px inside its 12px box, so this reads as ≈ 6–8px. */
export const LEDGER_MARK_GAP = 4;
export const LEDGER_INDENT = LEDGER_MARK_PX + LEDGER_MARK_GAP;
function ledgerSize(
  rows: LedgerRow[],
  hyps: HypLine[] | undefined,
  reflow: ReflowMode,
): Pick<LayoutNode, "lines" | "w" | "h" | "hypH" | "hyps"> {
  const head = rows.some(isLedgerHead);
  const lines: WrappedLine[] = rows.map((r, i) => ({
    text: r.text,
    cont: false,

    indent: head && !isLedgerHead(r) ? LEDGER_INDENT : 0,
    seg: i,
  }));
  const widest = Math.max(
    ...lines.map((l) => l.indent + measureText(l.text, NODE_FONT_PX)),
  );

  const { hypLines, hypW, hypH } = hypBlockSize(hyps, reflow);
  return {
    lines,
    hyps: hypLines,
    w: Math.max(MIN_W, widest + 2 * NODE_PAD, hypW),
    h: hypH + lines.length * LINE_H + 2 * NODE_PAD_Y,
    hypH,
  };
}

/** A GHOST is the tactic REDUCED IN PLACE: a dashed box the size of one line
 of its head, plus a `+N` badge for whatever else the cut swallowed. ONE
 predicate says which nodes are ghosts, shared with the renderer so measurer
 and paint cannot disagree; a MERGED run is a full box and is deliberately
 not one, and a FOLD mints no node at all (the goal wears the `+N`).

 An AXIS BREAK — two ticks on the trunk lane and an italic caption — was
 built here and rejected: the glyph read as confusing and the reduced-node
 reading was lost. Do not bring it back. */
export const isGhostNode = (d: {
  elidedCut?: { combined?: boolean };
}): boolean => !!d.elidedCut && !d.elidedCut.combined;

/** The `+N` badge. It is a pill at the box's RIGHT edge, so the width rule
 below and the renderer's `x` must agree: the label starts one `NODE_PAD` in,
 the badge ends one `NODE_PAD` in from the other side, and `BADGE_GAP` is
 exactly what lies between them. */
export const BADGE_FONT_PX = 10;
export const BADGE_H = 14;
export const BADGE_PAD = 5;
export const BADGE_GAP = 8;

export function badgeWidth(more: number): number {
  return 2 * BADGE_PAD + measureText(`+${more}`, BADGE_FONT_PX);
}

/** The HOP CHIP on a link leaving a hopped goal (2026-10-04, replacing the
 axis break's two slants): the editor's fold placeholder — a `⋯` codicon in
 `--ptw-fold-ph` on a `--ptw-bg` underlay that cuts the line — centred on the
 lane at the run's midpoint. `HOP_CHIP_W` × `HOP_CHIP_H` is the underlay's
 rect (the codicon's 16px box; the dots ink 2px tall at its middle), short
 enough that `TRUNK_GAP_HOP` leaves line on both sides of it. */
export const HOP_CHIP_W = 16;
export const HOP_CHIP_H = 10;

/** The gap between the trunk lane and the CAPTION beside the hop chip
 (`hopCaption`): the chip's right half plus a 3px space, and that caption's
 ink. The chip is paint on a link, not a node, so nothing reserves room for
 either: these are what the renderer places them with and what the probes
 measure them as, and they must stay one coding. */
export const HOP_CAPTION_GAP = HOP_CHIP_W / 2 + 3;

export function hopCaptionWidth(text: string, italic: boolean): number {
  return measureText(text, BADGE_FONT_PX, italic);
}

/** A TOUR STOP's numbered tab: `BADGE_H` tall, `BADGE_PAD` either side of the
 number, `BADGE_FONT_PX` ink, STRADDLING the box's top-left corner — centred on
 the corner, so it juts half its width left and half its height up.
 It was hung clear of the LEFT edge first, at the box's mid-height; `probe
 overlap` found 33 collisions in the side-by-side layout, where a right-hand
 column's tab reaches into the left column's comment strips and boxes. The
 corner halves the reach in both axes and sweeps clean (0 over 730 layouts).
 Like the hop caption this is PAINT — nothing reserves room for it — so the
 renderer and the probe place it from this one width, and stay one coding. */
export function tourTabWidth(n: number): number {
  return 2 * BADGE_PAD + measureText(String(n), BADGE_FONT_PX);
}

const OFFER_GAP = 2.2;
const OFFER_DASH = 4.5;

/** The dashed outline of the OFFER to drop a mark: the tab's own rounded rect
 (`tabW` × `BADGE_H`, corner `r`, centred on `cx`,`cy`) with every corner one
 whole dash and each side's dashes evenly spaced between its two corners, so
 opposite sides mirror each other. A `strokeDasharray` runs round from one
 point and leaves every corner cut differently. */
export function markOfferPath(cx: number, cy: number, tabW: number, r: number): string {
  const x0 = cx - tabW / 2;
  const x1 = cx + tabW / 2;
  const y0 = cy - BADGE_H / 2;
  const y1 = cy + BADGE_H / 2;
  const sides = (from: number, to: number): [number, number][] => {
    const len = to - from;
    const n = Math.max(1, Math.round((len - OFFER_GAP) / (OFFER_DASH + OFFER_GAP)));
    const dash = (len - OFFER_GAP * (n + 1)) / n;
    return Array.from({ length: n }, (_, i) => {
      const a = from + OFFER_GAP + i * (dash + OFFER_GAP);
      return [a, a + dash];
    });
  };
  const across = sides(x0 + r, x1 - r);
  const down = sides(y0 + r, y1 - r);
  return [
    `M${x0},${y0 + r}Q${x0},${y0} ${x0 + r},${y0}`,
    `M${x1 - r},${y0}Q${x1},${y0} ${x1},${y0 + r}`,
    `M${x1},${y1 - r}Q${x1},${y1} ${x1 - r},${y1}`,
    `M${x0 + r},${y1}Q${x0},${y1} ${x0},${y1 - r}`,
    ...across.flatMap(([a, b]) => [`M${a},${y0}H${b}`, `M${a},${y1}H${b}`]),
    ...down.flatMap(([a, b]) => [`M${x0},${a}V${b}`, `M${x1},${a}V${b}`]),
  ].join("");
}

function ghostSize(
  label: string,
  more: number,
  italic: boolean,
): Pick<LayoutNode, "lines" | "w" | "h" | "hypH" | "hyps"> {
  return {
    // ONE line, never wrapped: the head is already cut to length by
    // `tacticHead`, and a ghost that grew to two lines would stop reading as
    // a reduction of the box it replaced.
    lines: [{ text: label, cont: false, indent: 0, seg: 0 }],
    hyps: [],
    w: Math.max(
      MIN_W,
      2 * NODE_PAD +
        measureText(label, NODE_FONT_PX, italic) +
        (more > 0 ? BADGE_GAP + badgeWidth(more) : 0),
    ),
    h: LINE_H + 2 * NODE_PAD_Y,
    hypH: 0,
  };
}

function proseLabelSize(
  text: string,
  reflow: ReflowMode = "off",
): Pick<LayoutNode, "lines" | "w" | "h" | "hypH" | "hyps"> {
  const budget = budgetFor(reflow);
  const lines = wrapText(text, budget, NODE_FONT_PX, true, "none", reflow !== "off");
  const widest = Math.max(
    ...lines.map((l) => l.indent + measureText(l.text, NODE_FONT_PX, true)),
  );
  const cap = reflow !== "off" ? budget + 2 * NODE_PAD : MAX_W;
  return {
    lines,
    hyps: [],
    w: Math.max(MIN_W, Math.min(cap, widest + 2 * NODE_PAD)),
    h: lines.length * LINE_H + 2 * NODE_PAD_Y,
    hypH: 0,
  };
}

type SizeRec = ReturnType<typeof sizeOf> &
  ReturnType<typeof commentSize> &
  ReturnType<typeof caseSize> &
  Pick<LayoutNode, "chipH" | "proseLabel" | "closedMark">;

/** Wide layout's x-coordinates come from d3-dag's `coordSimplex` (an LP): the
 best packing, and at scale ALL of `computeLayout`'s cost — measured offline
 (`probe perf`, `_thr` sweep, ms per layout): mixed proofs 200 nodes 18 ·
 300 32 · 400 57 · 600 157 · 800 355 · 1200 700 (= 2 s at 1000 tactics, 28 s
 at 3000), a balanced split tree 510 nodes 130. `coordGreedy` is 10-20× faster
 (400 nodes 14 ms · 1200 42 ms, linear) at a slightly looser packing. Above
 this many VISIBLE nodes (~200 tactics, so simplex stays under ~60 ms) the
 layout takes the greedy one; at or below it the output is unchanged — the
 whole corpus is ≤ 85 nodes. The compact layouts never call either. */
export const WIDE_SIMPLEX_MAX_NODES = 400;

export function createLayoutEngine(
  data: TreeNode[],
  {
    reflow = "off",
    chips = false,
    comments = true,
    commentsHidden,
    commentsExpanded,
    closedMarks,
  }: LayoutEngineOptions = {},
) {
  const ORD = new Map<string, number>();

  const HAS_CHILDREN = new Set(data.flatMap((n) => n.parents.map((p) => p.id)));

  const CHILDREN = new Map<string, string[]>();
  for (const n of data)
    for (const p of n.parents)
      (CHILDREN.get(p.id) ?? CHILDREN.set(p.id, []).get(p.id)!).push(n.id);
  const NODE = new Map(data.map((n): [string, TreeNode] => [n.id, n]));

  // The same index by NODE rather than by id, for elide.ts's cut rules
  // (`goalCut`, `outlineCuts`). Built once per engine: the rules are asked
  // per layout, and rebuilding the index there would cost a pass over the
  // whole tree on every click.
  const KIDS = new Map<string, TreeNode[]>();
  for (const n of data)
    for (const p of n.parents)
      (KIDS.get(p.id) ?? KIDS.set(p.id, []).get(p.id)!).push(n);

  const subtreeMin = (own: (n: TreeNode) => number): Map<string, number> => {
    const memo = new Map<string, number>();
    for (const n of data)
      postOrder(
        n.id,
        (id) => CHILDREN.get(id) ?? [],
        (id, kids, get) => {
          const node = NODE.get(id);
          let r = node ? own(node) : Infinity;
          for (const k of kids) r = Math.min(r, get(k) ?? Infinity);
          return r;
        },
        memo,
      );
    return memo;
  };

  // A FOLDED goal stands in for the positions it swallowed, exactly as a
  // marker does: a goal alone carries only its PRODUCER's position, which
  // every sibling under a split shares, so with its subtree gone a folded
  // case tied with its siblings and changed places in the tree (reported).
  const ownPositions = (n: TreeNode): ProofStepPosition[] =>
    n.type !== "tactic"
      ? (n.folded?.parts ?? []).flatMap((p) => (p.position ? [p.position] : []))
      : n.position
        ? [n.position]
        : (n.elidedCut?.parts ?? []).flatMap((p) =>
            p.position ? [p.position] : [],
          );
  const ownMin = (n: TreeNode, of: (p: ProofStepPosition) => number): number => {
    let r = Infinity;
    for (const p of ownPositions(n)) r = Math.min(r, of(p));
    return r;
  };

  const SRC = subtreeMin((n) =>
    ownMin(n, (p) => p.start.line * 1e4 + p.start.character),
  );
  const srcRank = (id: string) => SRC.get(id) ?? Infinity;

  const COL = subtreeMin((n) => ownMin(n, (p) => p.start.character));
  const srcCol = (id: string) => COL.get(id) ?? Infinity;

  data
    .map((n, i) => ({ n, i }))
    .sort((a, b) => {
      const ra = srcRank(a.n.id);
      const rb = srcRank(b.n.id);
      return ra === rb ? a.i - b.i : ra - rb;
    })
    .forEach(({ n }, rank) => ORD.set(n.id, rank));

  const BY_ID = new Map(data.map((n) => [n.id, n]));

  const HYP_ALT = new Map<string, { src: string; size: SizeRec }>();
  const SIZE = new Map(
    data.map(
      (n): [string, SizeRec] => {
        const hideComment =
          !comments || (commentsHidden?.has(n.id) ?? false);

        // A GHOST carries a box and its one head line, but no context, no
        // strip and no case badge — the chrome is paired with `undefined`
        // rather than skipped so every downstream reader (`bandTopH`,
        // `inkExtent`, `nodeSpan`, `linkSpans`, Sugiyama's `nodeSize`) simply
        // sees a node with none of it, and `floatsComment` needs
        // `commentBlockH > 0` so a ghost can never float either. A marker is
        // minted by `applyElisions` with no comment and no case label, so this
        // is what the generic branch would compute anyway; stating it keeps
        // the ghost's size in one place.
        if (isGhostNode(n))
          return [
            n.id,
            {
              ...ghostSize(
                n.label,
                n.elidedCut?.tactics.length ?? 1,
                // Italic for a `.none` note (the author's sentence) and for
                // any SEEDED cut (the author's hand) — measured as painted.
                !!n.elidedCut?.note || !!n.elidedCut?.seeded,
              ),
              ...commentSize(undefined, reflow),
              ...caseSize(undefined),
              chipH: 0,
              proseLabel: undefined,
            },
          ];

        if (n.ledger) {
          const chrome = {
            ...commentSize(
              hideComment ? undefined : n.comment,
              reflow,
              commentsExpanded?.has(n.id) ?? false,
              !!n.commentGenerated,
            ),
            ...caseSize(n.caseLabel),
            chipH: 0,
          };

          const src =
            n.hypsInheritedFrom !== undefined
              ? BY_ID.get(n.hypsInheritedFrom)
              : undefined;
          const drawnAbove = !!src?.hyps?.length;
          if (drawnAbove)
            HYP_ALT.set(n.id, {
              src: n.hypsInheritedFrom!,
              size: { ...ledgerSize(n.ledger, n.hyps, reflow), ...chrome },
            });
          return [
            n.id,
            {
              ...ledgerSize(n.ledger, drawnAbove ? undefined : n.hyps, reflow),
              ...chrome,
            },
          ];
        }

        if (
          comments === "instead" &&
          n.type === "tactic" &&
          n.comment &&
          !n.elidedCut &&
          !n.synthetic &&
          !n.recovered &&
          !(commentsHidden?.has(n.id) ?? false)
        ) {
          const consumed = BY_ID.get(n.parents[0]?.id ?? "");
          const spawnedBlock = !!consumed?.spawned && !consumed?.caseLabel;
          const prose = (spawnedBlock ? "· " : "") + n.comment;
          return [
            n.id,
            {
              ...proseLabelSize(prose, reflow),
              ...commentSize(undefined, reflow),
              ...caseSize(n.caseLabel),
              chipH:
                chips && (n.addSpec || n.addLink)
                  ? CHIP_TOP_GAP + CHIP_LANE_H
                  : 0,
              proseLabel: true,
            },
          ];
        }
        const closed = n.type === "tactic" && !!closedMarks?.has(n.id);
        return [
          n.id,
          {
            ...sizeOf(
              n.label,
              n.hyps,
              reflow,
              // An OPEN goal (`addSpec`: it can take a first step) reserves
              // the corner too, so adding that step widens nothing.
              n.type === "goal" &&
                (HAS_CHILDREN.has(n.id) || !!n.folded || !!n.addSpec)
                ? CORNER_W
                : 0,
              closed,
            ),
            ...(closed ? { closedMark: true } : null),
            ...commentSize(
              hideComment ? undefined : n.comment,
              reflow,
              commentsExpanded?.has(n.id) ?? false,
              !!n.commentGenerated,
            ),
            ...caseSize(n.caseLabel),
            chipH:
              chips && (n.addSpec || n.addLink)
                ? CHIP_TOP_GAP + CHIP_LANE_H
                : 0,
          },
        ];
      },
    ),
  );

  function stableDecross(layers: SugiNode<LayoutNode, LinkDatum>[][]): void {
    const vals = new Map<SugiNode<LayoutNode, LinkDatum>, number>();
    for (const layer of layers) {
      for (const node of layer) {
        const d = node.data;
        vals.set(
          node,
          d.role === "node"
            ? ORD.get(d.node.data.id)!
            : (ORD.get(d.link.source.data.id)! +
                ORD.get(d.link.target.data.id)!) /
              2,
        );
      }
    }
    for (const layer of layers)
      layer.sort((a, b) => vals.get(a)! - vals.get(b)!);
  }

  // The SPLITS — every node with more than one child, which is what the
  // gallery pages between. It used to ask the fold gate, which was a
  // coincidence rather than a rule (that gate only ever excluded goals with
  // exactly ONE child, which are never splits); now it asks the question it
  // means.
  function splitIds(): Set<string> {
    const out = new Set<string>();
    for (const id of HAS_CHILDREN)
      if ((KIDS.get(id) ?? []).length > 1) out.add(id);
    return out;
  }

  // What `collapse all` writes: a `fold` cut on each branch root (see
  // elide.ts's `outlineCuts`), so the trunk stays drawn with one break per
  // branch, each reopening it.



  function childrenOf(id: string): string[] {
    return [...(CHILDREN.get(id) ?? [])].sort((a, b) => {
      const ra = srcRank(a);
      const rb = srcRank(b);
      return ra === rb ? 0 : ra - rb;
    });
  }

  function subtreeIds(id: string): Set<string> {
    const out = new Set<string>([id]);
    const stack = [id];
    while (stack.length > 0) {
      for (const c of CHILDREN.get(stack.pop()!) ?? []) {
        if (!out.has(c)) {
          out.add(c);
          stack.push(c);
        }
      }
    }
    return out;
  }

  function pathBetween(fromId: string, toId: string): string[] | null {
    const path: string[] = [];
    const seen = new Set<string>();
    let cur: string | undefined = toId;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      path.push(cur);
      if (cur === fromId) return path.reverse();
      cur = NODE.get(cur)?.parents[0]?.id;
    }
    return null;
  }

  function computeLayout(
    only?: Set<string> | null,
    focus?: Set<string> | null,
    compact = false,

    sideBySide = false,

    hide?: Set<string> | null,

    aside: boolean | "track" = false,
  ): {
    nodes: PlacedNode[];
    links: PlacedLink[];
    extent: { width: number; height: number; trackX?: number };
  } {
    const inScope = (id: string) => !focus || focus.has(id);

    const hidden = new Set<string>(
      hide ? [...hide].filter((id) => inScope(id)) : [],
    );
    // The sweep carries the `hide` SEEDS (the gallery's unshown branches,
    // to-cursor's tail) down the tree: a node is hidden when every parent it
    // still has in scope is gone, and a hidden node takes its own children
    // with it unless another parent still reaches them. Folding no longer
    // enters here at all — a fold is an `ElideCut` applied to the node list
    // BEFORE the engine, so the nodes it takes are simply not in `data`.
    let changed = true;
    while (changed) {
      changed = false;
      for (const n of data) {
        if (!inScope(n.id) || hidden.has(n.id)) continue;
        const parents = n.parents.filter((p) => inScope(p.id));
        if (parents.length === 0) continue;
        if (parents.every((p) => hidden.has(p.id))) {
          hidden.add(n.id);
          changed = true;
        }
      }
    }

    // `only` NARROWS — it never suspends the sweep. Sequence view used to
    // skip it entirely; the path scope (its one caller now) composes with the
    // gallery's and to-cursor's `hide` seed for free.
    const shown = (id: string) =>
      inScope(id) && !hidden.has(id) && (!only || only.has(id));

    const visible: LayoutNode[] = data
      .filter((n) => shown(n.id))
      .map((n) => {
        const alt = HYP_ALT.get(n.id);
        return {
          ...n,
          parents: n.parents.filter((p) => shown(p.id)),
          hasChildren: HAS_CHILDREN.has(n.id),

          ...(alt && !shown(alt.src) ? alt.size : SIZE.get(n.id)!),
        };
      });

    if (compact)
      return trunkLayout(visible, srcRank, sideBySide, aside, srcCol);

    const graph = graphStratify().parentData((d: LayoutNode) =>
      d.parents.map((p): [string, LinkDatum] => [p.id, undefined]),
    )(visible);
    const layout = sugiyama()
      .nodeSize((node: GraphNode<LayoutNode, LinkDatum>) => {
        return [
          Math.max(node.data.w, node.data.commentW, node.data.caseW) + 40,
          node.data.caseH +
            node.data.commentBlockH +
            node.data.h +
            node.data.chipH +
            42,
        ] as const;
      })
      .decross(stableDecross)
      .coord(
        visible.length <= WIDE_SIMPLEX_MAX_NODES
          ? coordSimplex()
          : coordGreedy(),
      );
    const extent = layout(graph);

    // Sugiyama centres the node's WHOLE reserved height on `n.y`; a strip
    // below the box makes the ink asymmetric about the band, so the band is
    // lifted by half the strip and the ink is centred on the layer again.
    const byNode = new Map<GraphNode<LayoutNode, LinkDatum>, PlacedNode>(
      [...graph.nodes()].map((n) => [
        n,
        { x: n.x, y: n.y - belowH(n.data) / 2, data: n.data },
      ]),
    );
    return {
      nodes: [...byNode.values()],
      links: [...graph.links()].map((l) => ({
        source: byNode.get(l.source)!,
        target: byNode.get(l.target)!,
      })),
      extent,
    };
  }

  function allNodes(): TreeNode[] {
    return data;
  }

  return {
    splitIds,
    subtreeIds,
    childrenOf,
    allNodes,
    pathBetween,
    computeLayout,
  };
}
