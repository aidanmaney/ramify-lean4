// THE PLAYGROUND — write a proof as Lean text beside its tree, with no server.
//
// `lean/PlaygroundBake.lean` ran every (goal, tactic) answer a visitor is
// likely to ask for through real Lean, once, and `scripts/publish.mjs
// --playground` ships one table per theorem (`playground/<name>.json`). The
// opt-in LIVE tier (playgroundLive.ts) answers the rest with Lean compiled to
// WebAssembly, in the same shape. Everything a visitor sees — goals, errors,
// hovers — is what Lean said.
//
//   editor text ──replayText()──▶ attempts ──buildProof()──▶ records ──▶ ProofTreeView
//              (playgroundText.ts: Lean's block rules; play() per tactic: table, then live)
//
// The TEXT is the source of truth (playgroundEditor.tsx): every gesture the
// tree offers here is an edit to it — the empty next-tactic slot and the goal panel's
// hints through an open goal's anchor, double-click and the trash over a
// step's real range, the Quick Fixes through `onApplyRewrite`, ⌘Z as the
// editor's undo. The view is otherwise the static viewer's (BakedCode,
// BakedPopups, viewerTheme); Lean-only moves stay absent through
// `caps`/`availability`. docs/viewer.md "The playground".
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import ProofTreeView from "./ProofTreeView";
import { BakedCode } from "./bakedCode";
import { BakedPopups } from "./bakedPopups";
import { filterDiagnostics, proofSpan } from "./diagnostics";
import { WidgetBoundary } from "./errorBoundary";
import { parseExperience } from "./experience";
import type { DeleteSpec } from "./types";
import type { ProofStepPosition } from "./paperproof";
import { deleteEdit } from "./deleteEdit";
import type { RewriteEdit } from "./rewrite";
import {
  bakedEngine,
  buildProof,
  checkBake,
  completions,
  loadTable,
  rankedCompletions,
  makeAnswer,
  renameWords,
  type BakedGoal,
  type Built,
  type OpenGoal,
  type Table,
} from "./playgroundAnswer";
import { PlaygroundEditor, type EditorHandle } from "./playgroundEditor";
import { isInaccessible, isUnnamedSplit, nameCasesText } from "./nameCases";
import { PageSwitch } from "./pageSwitch";
import { readFor, viewerHref, type PlayEntry, type ReadEntry } from "./pageLinks";
import { freshDoc, replayText, startDoc, type PlayCache, type StartKind, type TextRun } from "./playgroundText";
import { Codicon } from "./codiconView";
import { DIAG_ICON, type Severity } from "./diagInk";
import { daggerHtml } from "./dagger";
import { ICON } from "./icons";
import { formatLink, parseLink, type ViewerLink } from "./viewerLink";
import {
  LiveLean,
  STILL_NOT_ISOLATED,
  isolateAndReload,
  liveBase,
  liveEngine,
  liveHints,
  liveRunnable,
  takeIsolationMark,
  liveBlockedReason,
  type LiveStatus,
} from "./playgroundLive";
import { holdWhile } from "./quietScreen";
import { injectStyleOnce, makeTaggedRenderersWith } from "./taggedCore";
import type { TaggedText } from "./taggedText";
import {
  CHROME_BORDER,
  CHROME_FONT,
  CHROME_INK,
  CHROME_RADIUS,
  CHROME_TEXT,
  CHROME_TEXT_SM,
  DIM_OPACITY,
  DISABLED_OPACITY,
  chromeScopeProps,
  type ThemeKind,
} from "./theme";
import { useNarrow, useTheme } from "./viewerHooks";
import type { BakedTag } from "./viewerPayload";
import { TOKEN_PALETTE } from "./viewerTheme";

const QUERY = new URLSearchParams(location.search);
/** `?embed`: the playground inside another page (the site index's hero). An
 iframe cannot be cross-origin isolated unless its parent is, so live Lean is
 not offered there; the header links out to the full page instead, where it is
 (`EmbedLink`). */
const EMBED = QUERY.has("embed");
const EXPERIENCE = parseExperience(QUERY.get("experience"));
/** Where a theorem's text starts. By default, its own WORKED PROOF: the first
 look is a whole tree to read and take apart (owner, 2026-12-22: opening one
 line short read as "finished, so why is it offering a step?"). Clear empties
 it, Show solution puts it back. `?start=almost` (that proof minus its last
 line) and `?start=fresh` (an empty body) are still there for links. A text
 the reader already saved for the theorem still wins. */
const START: StartKind = ((s) => (s === "fresh" || s === "almost" ? s : "solved"))(QUERY.get("start"));
/** A link that names its start (`?start=solved|almost`, the index's picture)
 opens further out, with the whole tree in the frame; the plain page opens
 at the tree's own size. */
const START_ASKED = QUERY.get("start") === "solved" || QUERY.get("start") === "almost";
/** Per-browser conveniences (localStorage can throw or be empty: never relied on). */
const stored = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const store = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private window: session only */
  }
};
/** The opt-in live tier (playgroundLive.ts): ONE wasm Lean per page, started
 by the reader. Its base comes from the build (`publish.mjs --live-base`, a
 meta tag); `?live=<base>` points it elsewhere (a dev server). */
const LIVE_BASE = liveBase(QUERY);
const LIVE = new LiveLean(LIVE_BASE ?? "live/");
/** Live Lean needs cross-origin isolation for its threads. A server with
 COOP/COEP gives it; a static host (GitHub Pages) does not, and there the
 reader's ask installs a service worker that adds them and reloads once
 (coi-sw.js). Not offered without a live base, on a phone, or where neither
 route exists — and then nothing names a button that is not drawn. */
const LIVE_OFFERED = !EMBED && LIVE_BASE !== null && liveRunnable();
/** Where a live base is set but this browser cannot run it: the reason, said once
 in the goal panel's offer line (else the offer would just be missing). */
const LIVE_BLOCKED = !EMBED && LIVE_BASE !== null && !LIVE_OFFERED ? liveBlockedReason() : null;
const ISOLATED = !!globalThis.crossOriginIsolated;
/** The reader's ask: start at once where the page is isolated, else isolate it
 first (a reload that comes back and starts by itself). */
const askLive = () => {
  if (ISOLATED) LIVE.start();
  else void isolateAndReload(LIVE);
};
// Turning live Lean on is the ONE opt-in (the download); there is no off.
// After it, it starts by itself on every visit: the reader's word is kept in
// localStorage, and — since that can be cleared or blocked — the worker's own
// Cache Storage holding the files counts as the same word (no download then).
// Only where the page is isolated already: an automatic start never reloads.
const LIVE_KEY = "ramify.playground.live";
const LIVE_CACHE = "ramify-live-v1"; // scripts/wasm/playground-worker.js
LIVE.subscribe((st) => {
  if (st.kind === "ready") store(LIVE_KEY, "on");
});
// `probed`: whether that check is over — the arrival notice waits for it, or
// it would flash on a visit where Lean is about to start from the cache.
let probed = false;
const probeListeners = new Set<() => void>();
const useProbed = (): boolean =>
  useSyncExternalStore(
    (f) => (probeListeners.add(f), () => probeListeners.delete(f)),
    () => probed,
  );
// the reload `askLive` made to isolate the page: start, or say why not
const returnedFromIsolation = takeIsolationMark();
if (returnedFromIsolation && LIVE_OFFERED) {
  if (ISOLATED) LIVE.start();
  else LIVE.refuse(STILL_NOT_ISOLATED);
}
// `?start=live` — a link that asks for live Lean itself (the reader who follows
// it has asked, as with the button). Never a second reload: a page that came
// back from the isolation reload still not isolated was refused just above.
if (
  LIVE_OFFERED &&
  !returnedFromIsolation &&
  LIVE.status.kind === "off" &&
  new URLSearchParams(location.search).get("start") === "live"
)
  askLive();
if (ISOLATED && LIVE_OFFERED && stored(LIVE_KEY) === "on") LIVE.start();
void (async () => {
  try {
    if (ISOLATED && LIVE_OFFERED && LIVE.status.kind === "off" && (await caches.has(LIVE_CACHE))) {
      const held = await (await caches.open(LIVE_CACHE)).keys();
      if (held.length > 0 && LIVE.status.kind === "off") LIVE.start();
    }
  } catch {
    /* no Cache Storage (a private window): the reader starts it */
  }
  probed = true;
  probeListeners.forEach((f) => f());
})();
/** What one start downloads, from the live tier's manifest.json
 (scripts/wasm/package-live.mjs); until it answers (or where there is none,
 serve-playground's uncompressed layout) the measured figure. */
const LIVE_DOWNLOAD_MEASURED = 47e6;
const download = { bytes: LIVE_DOWNLOAD_MEASURED, fs: new Set<() => void>() };
if (LIVE_OFFERED)
  void fetch(new URL("manifest.json", new URL(LIVE_BASE ?? "live/", location.href)), { cache: "no-cache" })
    .then((r) => (r.ok ? r.json() : null))
    .then((m: { download?: unknown } | null) => {
      if (m && typeof m.download === "number" && m.download > 0) {
        download.bytes = m.download;
        download.fs.forEach((f) => f());
      }
    })
    .catch(() => {
      /* the measured figure stands */
    });
const useDownloadMb = (): number =>
  useSyncExternalStore(
    (f) => (download.fs.add(f), () => download.fs.delete(f)),
    () => Math.round(download.bytes / 1e6),
  );
const useLiveStatus = (): LiveStatus =>
  useSyncExternalStore(
    (f) => LIVE.subscribe(f),
    () => LIVE.status,
  );
const mb = (n: number) => `${(n / 1e6).toFixed(0)} MB`;

/** What the header SHOWS, paced for reading: from the cache the steps go by
 in a few hundred ms, too fast to read, so each loading step stays up at
 least STEP_MIN_MS and "ready" then stands READY_MS before the label goes.
 Display only — Lean answers the moment it is ready; a progress update within
 the shown step (the MB count) and `off`/`failed` show at once. */
const STEP_MIN_MS = 500;
const READY_MS = 1000;
type Shown = LiveStatus | { kind: "gone" };
const shown = {
  now: LIVE.status as Shown,
  since: Date.now(), // a start at load ("starting") is a step to read too
  queue: [] as Shown[],
  timer: 0 as ReturnType<typeof setTimeout> | 0,
  fs: new Set<() => void>(),
};
// a page-thread Lean (Safari) holds the thread while it starts: the step it
// reports reaches the screen first, and the pacing is skipped to get there (else
// the thread waited out every queued label's STEP_MIN_MS; once it answers, the
// paced labels are not waited on)
holdWhile(() => {
  if (LIVE.ready || shown.queue.length === 0) return false;
  if (!shown.timer || shown.queue.length > 1) {
    clearTimeout(shown.timer);
    shown.queue = shown.queue.slice(-1);
    shown.since = 0;
    showNext();
  }
  return shown.queue.length > 0;
});
function showNext() {
  shown.timer = 0;
  const hold =
    shown.now.kind === "loading" ? STEP_MIN_MS : shown.now.kind === "ready" ? READY_MS : 0;
  const wait = shown.since + hold - Date.now();
  if (wait > 0) {
    shown.timer = setTimeout(showNext, wait);
    return;
  }
  const next = shown.queue.shift() ?? (shown.now.kind === "ready" ? { kind: "gone" as const } : null);
  if (!next) return;
  shown.now = next;
  shown.since = Date.now();
  shown.fs.forEach((f) => f());
  if (shown.queue.length > 0 || next.kind === "ready") shown.timer = setTimeout(showNext, 0);
}
LIVE.subscribe((st) => {
  const last = shown.queue.at(-1) ?? shown.now;
  if (st.kind === "off" || st.kind === "failed") {
    // at once: nothing to read, and a retry should not wait
    clearTimeout(shown.timer);
    shown.queue = [];
    shown.now = st;
    shown.since = Date.now();
    shown.fs.forEach((f) => f());
    return;
  }
  if (st.kind === "loading" && last.kind === "loading" && last.step === st.step) {
    if (shown.queue.length > 0) shown.queue[shown.queue.length - 1] = st;
    else {
      shown.now = st;
      shown.fs.forEach((f) => f());
    }
    return;
  }
  shown.queue.push(st);
  if (!shown.timer) showNext();
});
const useShownStatus = (): Shown =>
  useSyncExternalStore(
    (f) => (shown.fs.add(f), () => shown.fs.delete(f)),
    () => shown.now,
  );

/** The header's switch for the live tier: off → loading → ready → gone. Once
 Lean runs there is nothing to switch — nobody turns it off — so after a brief
 "ready" the header says nothing more (failed keeps a retry). */
function LiveButton() {
  const st = useShownStatus();
  const size = useDownloadMb();
  const narrow = useNarrow(NARROW_PX);
  if (!LIVE_OFFERED || (narrow && st.kind !== "loading" && st.kind !== "ready")) return null;
  if (st.kind === "gone") return null;
  // RUNNING: a quiet status, nothing to press
  if (st.kind === "ready")
    return (
      <span className="ptw-pg-live" data-on="" role="status" title="Lean is running in this tab: every tactic you type is checked by Lean itself">
        <i aria-hidden="true" />
        Real Lean
      </span>
    );
  // LOADING: what it is doing and how far, the page usable meanwhile
  if (st.kind === "loading") {
    const frac = st.done !== undefined && st.total && st.total >= st.done ? Math.min(1, st.done / st.total) : null;
    return (
      <span className="ptw-pg-live" role="status">
        <span>
          Starting Lean: {st.step}
          {st.done !== undefined ? ` ${mb(st.done)}${st.total && st.total >= st.done ? ` / ${mb(st.total)}` : ""}` : ""}…
        </span>
        <span className="ptw-pg-meter" aria-hidden="true">
          <span style={frac === null ? undefined : { width: `${frac * 100}%` }} data-indeterminate={frac === null ? "" : undefined} />
        </span>
      </span>
    );
  }
  // OFF: the page's main button (owner, 2026-12-22: "offer it as the
  // prominent first option — most people viewing will be on their laptop")
  return (
    <span className="ptw-pg-live">
      <button
        type="button"
        data-ptw-btn=""
        title={
          st.kind === "failed"
            ? `Lean did not start: ${st.why} — click to try again`
            : `Download Lean compiled to WebAssembly so any tactic you type is checked by Lean in this tab, not only the steps worked out in advance${ISOLATED ? "" : ". The page reloads once to turn it on; your text is kept"}`
        }
        onClick={askLive}
      >
        {st.kind === "failed" ? "Lean failed — retry" : "Run real Lean"}
      </button>
      {st.kind !== "failed" && <span className="ptw-pg-dim ptw-pg-wide">{size} MB, about 20 s the first time</span>}
    </span>
  );
}

/** A reader who said "Don't show again" (or who once turned live Lean off
 themselves) is not asked on later visits. */
const NOTICE_KEY = "ramify.playground.liveNotice";

/** The OFFER of the live tier — one quiet line at the foot of the goal
 panel, covering nothing (it was a notification over the tree's top right).
 Only while live Lean is off, never once the reader has decided (turned it
 on, or "Don't show again"), and not where it cannot run (no cross-origin
 isolation). */
function LiveOffer() {
  const st = useLiveStatus();
  const ready = useProbed();
  const narrow = useNarrow(NARROW_PX);
  const [hidden, setHidden] = useState(() => stored(NOTICE_KEY) === "never" || !LIVE_OFFERED);
  if (EMBED && LIVE_BASE !== null && !narrow)
    return (
      <div className="ptw-pg-offer ptw-pg-dim">
        <a href={fullPageHref()} target="_top" className="ptw-pg-linkish">
          Open the full page
        </a>{" "}
        to run real Lean on any tactic
      </div>
    );
  if (!LIVE_OFFERED && LIVE_BLOCKED && !narrow && stored(NOTICE_KEY) !== "never")
    return <div className="ptw-pg-offer ptw-pg-dim" role="note">{LIVE_BLOCKED}</div>;
  if (narrow && LIVE_BASE !== null && !EMBED)
    return (
      <div className="ptw-pg-offer ptw-pg-dim" role="note">
        Real Lean runs in desktop browsers; here the answers are the ones worked out in advance
      </div>
    );
  // once Lean is up: something to do that shows it at work (once per reader)
  if (hidden || !ready || st.kind !== "ready") return null;
  return (
    <div className="ptw-pg-offer ptw-pg-dim" role="status">
      <span>
        Lean is running in this tab. Try a step the demo didn&rsquo;t plan for, such as <code>simp</code> or{" "}
        <code>omega</code>.
      </span>
      <button
        type="button"
        className="ptw-pg-quiet"
        onClick={() => {
          store(NOTICE_KEY, "never");
          setHidden(true);
        }}
      >
        Got it
      </button>
    </div>
  );
}

const RELEASE_URL ="https://github.com/aidanmaney/ramify-lean4/releases/latest";
/** This page without `?embed`, the theorem (the hash) kept. */
function fullPageHref(): string {
  const q = new URLSearchParams(location.search);
  q.delete("embed");
  const qs = q.toString();
  return `${location.pathname}${qs ? `?${qs}` : ""}${location.hash}`;
}
const NARROW_PX = 700;
/** Where the reader starts: `wide`, so the tree fills the pane, and the
 context `diff` — each case box shows only what it gained (the view's `used`
 default shows what the next step used, and an open goal has no next step
 yet; `all` repeated `n : Nat` in every box). One rail zoom step in. The
 reader's own layout / context / comments ride the hash beside `t=` (the
 static viewer's words, viewerLink.ts) and win over these on a reload. */
const START_VIEW = { layout: "wide", context: "delta" } as const;
const START_ZOOM = 1.25;
/** The plain page's finished proof opens at the tree's own size, from its
 first goal down: a whole Cantor fitted into a laptop's frame was too small to
 read as a first look. */
const SOLVED_ZOOM = 1;
/** A tree that is already standing (`?start=`) begins further out, so the
 whole of it is in the frame it opens in: Cantor's nine lines in about 640px,
 what a laptop's window leaves. A phone keeps its text at full size. */
const STANDING_ZOOM = window.innerWidth < NARROW_PX ? 1 : 0.67;
/** The room between the frame's top edge and a whole tree's first goal. */
const ARRIVE_TOP = 14;
/** The standing start's arrival: how long the view's own arrival is given to
 settle, and the room left under the open goal's slot (the rail and band). */
const ARRIVE_SETTLE_MS = 700;
const ARRIVE_CLEAR = 56;
type ViewWords = Pick<ViewerLink, "layout" | "context" | "comments">;
/** The reader's view words, as the hash carries them (an external system). */
const viewWords: { now: ViewWords } = { now: viewWordsOf(location.hash) };
function viewWordsOf(hash: string): ViewWords {
  const l = parseLink(hash);
  return { layout: l.layout, context: l.context, comments: l.comments };
}
/** The hash for theorem `t`: `t=` and only the view words that differ from
 where the page starts, so a plain link stays `#t=Name`. */
function hashFor(t: string): string {
  const w = viewWords.now;
  const rest = formatLink({
    layout: w.layout !== START_VIEW.layout ? w.layout : undefined,
    context: w.context !== START_VIEW.context ? w.context : undefined,
    comments: w.comments !== "shown" ? w.comments : undefined,
  }).slice(1);
  return `#t=${encodeURIComponent(t)}${rest ? `&${rest}` : ""}`;
}
const OFF_MAP_NOTE = "Not explored in this demo — Undo to go back";

/** `playground/index.json`: the theorems, in the list's order (`group`: the
 list's `## Heading` above it), and `read`, the site's published proofs. The
 published proofs are the VIEWER's (pageSwitch.tsx); an old `#t=read:<name>`
 link forwards there. */
type Entry = PlayEntry;
const READ_PREFIX = "read:";
/** Entries in runs of one group, in order (a group heads its first run). */
function grouped<T extends { group?: string }>(xs: T[]): { group: string | null; items: T[] }[] {
  const out: { group: string | null; items: T[] }[] = [];
  for (const x of xs) {
    const g = x.group ?? null;
    if (out.length === 0 || out[out.length - 1].group !== g) out.push({ group: g, items: [] });
    out[out.length - 1].items.push(x);
  }
  return out;
}

const PAGE_CSS = `
html, body, #root { height: 100%; margin: 0; }
body {
  background: var(--vscode-editor-background);
  color: var(--vscode-editor-foreground);
  font-family: ${CHROME_FONT};
}
.ptw-pg { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.ptw-pg-head {
  display: flex; align-items: center; gap: 10px; white-space: nowrap; flex-wrap: wrap;
  padding: 6px 12px; min-width: 0; border-bottom: 1px solid ${CHROME_BORDER};
  font-size: ${CHROME_TEXT}px; color: ${CHROME_INK};
}
.ptw-pg button, .ptw-pg select, .ptw-pg input {
  font: inherit; color: inherit; background: var(--ptw-chrome-btn, transparent);
  border: 1px solid ${CHROME_BORDER}; border-radius: ${CHROME_RADIUS}px;
  padding: 2px 8px;
}
/* QUIET buttons (the header's Undo / Reset / Source / Vim / Run real Lean, the
   offer line): text, no box until hover — the toolbar's hover wash. */
.ptw-pg .ptw-pg-quiet { background: transparent; border-color: transparent; }
.ptw-pg-read { flex: 1; min-height: 0; width: 100%; border: 0; display: block; }
.ptw-pg .ptw-pg-quiet:not(:disabled):hover { background: var(--ptw-toolbar-hover); }
.ptw-pg-head a { text-decoration: none; }
.ptw-pg-brand { font-weight: 600; color: inherit; }
.ptw-pg-head a[data-ptw-btn] {
  padding: 3px 10px; border-radius: ${CHROME_RADIUS}px; white-space: nowrap;
}
.ptw-pg-icon { display: inline-flex; align-items: center; justify-content: center; padding: 3px; }
.ptw-pg-linkish { color: var(--vscode-textLink-foreground, inherit); padding-left: 0; }
.ptw-pg-offer { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; font-size: ${CHROME_TEXT_SM}px; }
.ptw-pg button { cursor: pointer; }
.ptw-pg button:disabled { opacity: ${DISABLED_OPACITY}; cursor: default; }
.ptw-pg a { color: inherit; }
.ptw-pg-dim { opacity: ${DIM_OPACITY}; }
/* real Lean in the header: the main button with its cost beside it, then a
   meter while it starts, then a quiet status */
.ptw-pg-live { display: inline-flex; align-items: center; gap: 8px; }
.ptw-pg-live[data-on] { opacity: ${DIM_OPACITY}; gap: 6px; }
.ptw-pg-live[data-on] i { width: 7px; height: 7px; border-radius: 50%; background: var(--ptw-proved, #2e9e5b); }
.ptw-pg-meter { width: 90px; height: 3px; border-radius: 2px; background: ${CHROME_BORDER}; overflow: hidden; }
.ptw-pg-meter > span { display: block; height: 100%; background: var(--vscode-textLink-foreground, currentColor); transition: width 200ms linear; }
.ptw-pg-meter > span[data-indeterminate] { width: 30%; animation: ptw-pg-meter 1.2s ease-in-out infinite alternate; }
@keyframes ptw-pg-meter { from { transform: translateX(-10%); } to { transform: translateX(240%); } }
@media (prefers-reduced-motion: reduce) { .ptw-pg-meter > span[data-indeterminate] { animation: none; width: 100%; opacity: 0.5; } }
.ptw-pg-spacer { flex: 1 1 0; }
.ptw-pg-head select { min-width: 0; max-width: 260px; flex: 0 1 auto; }
.ptw-pg-intro {
  display: flex; align-items: baseline; gap: 12px;
  padding: 8px 12px; font-size: ${CHROME_TEXT}px; line-height: 1.45;
  border-bottom: 1px solid ${CHROME_BORDER}; color: ${CHROME_INK};
  border-left: 3px solid transparent;
}
.ptw-pg-intro > span:first-child { flex: 1 1 auto; min-width: 0; }
/* A PROVED theorem: the strip takes a thin green edge and a quiet wash of
   --ptw-closed (the closing marks' ink), "Proved" on its right. No motion. */
.ptw-pg-intro[data-proved] {
  border-left-color: var(--ptw-closed);
  background: color-mix(in srgb, var(--ptw-closed) 9%, transparent);
}
.ptw-pg-proved {
  flex: none; display: inline-flex; align-items: center; gap: 4px; align-self: center;
  color: var(--ptw-closed); font-weight: 600;
}
.ptw-pg-intro b { font-weight: 600; }
.ptw-pg code, .ptw-pg-mono { font-family: var(--vscode-editor-font-family); font-size: 12px; }
.ptw-pg-main { flex: 1 1 auto; min-height: 0; display: flex; }
.ptw-pg-side {
  flex: 0 0 38%; min-width: 260px; max-width: 640px; min-height: 0;
  display: flex; flex-direction: column;
}
.ptw-pg-split {
  flex: 0 0 5px; cursor: col-resize; touch-action: none;
  border-left: 1px solid ${CHROME_BORDER};
}
.ptw-pg-split:hover, .ptw-pg-split:active { background: var(--ptw-focus, ${CHROME_BORDER}); }
.ptw-pg-src { flex: 1 1 auto; min-height: 120px; display: flex; flex-direction: column; }
.ptw-pg-src[hidden] { display: none; }
.ptw-pg-editor { flex: 1 1 auto; min-height: 0; }
.ptw-pg-goal {
  flex: 0 1 auto; max-height: 50%; overflow: auto; border-top: 1px solid ${CHROME_BORDER};
  padding: 8px 12px 10px; font-size: ${CHROME_TEXT}px; color: ${CHROME_INK};
  display: flex; flex-direction: column; gap: 6px;
}
.ptw-pg-src[hidden] + .ptw-pg-goal { flex: 1 1 auto; max-height: none; border-top: none; }
.ptw-pg-teach { line-height: 1.45; padding: 6px 8px; border-left: 3px solid var(--ptw-lightbulb, var(--ptw-accent)); background: var(--ptw-chrome-btn, transparent); }
.ptw-pg-after { display: flex; flex-direction: column; gap: 4px; padding-top: 4px; border-top: 1px dashed ${CHROME_BORDER}; }
.ptw-pg-goal-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
.ptw-pg-goal-head select { min-width: 0; flex: 0 1 auto; max-width: 100%; }
.ptw-pg-goal-body { line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--vscode-editor-foreground); }
.ptw-pg-tree { flex: 1 1 auto; min-width: 0; min-height: 0; position: relative; }
.ptw-pg-try {
  border-top: 1px solid ${CHROME_BORDER}; padding: 8px 12px 10px;
  font-size: ${CHROME_TEXT}px; color: ${CHROME_INK};
  display: flex; flex-direction: column; gap: 6px;
}
.ptw-pg-row { display: flex; gap: 8px; align-items: center; min-width: 0; }
.ptw-pg-row select { flex: 0 1 38%; min-width: 0; }
.ptw-pg-row input { flex: 1 1 auto; min-width: 0; font-family: var(--vscode-editor-font-family); padding: 4px 8px; }
.ptw-pg-row button[type=submit] { flex: 0 0 auto; padding: 4px 12px; }
.ptw-pg-msg { line-height: 1.45; overflow-wrap: anywhere; }
.ptw-pg-caretmsg { display: flex; gap: 6px; align-items: flex-start; line-height: 1.45; overflow-wrap: anywhere; white-space: pre-wrap; color: var(--vscode-editor-foreground); }
.ptw-pg-caretmsg-icon { flex: 0 0 auto; display: inline-flex; padding-top: 1px; }
.ptw-pg-msg[data-kind=error] { color: var(--ptw-danger, inherit); }
.ptw-pg-msg[data-kind=done] { color: var(--ptw-ok, inherit); }
.ptw-pg-done { font-weight: 600; }
.ptw-pg-hints { display: flex; flex-direction: column; gap: 6px; max-height: 180px; overflow: auto; }
.ptw-pg-hintlabel { font-size: ${CHROME_TEXT_SM}px; opacity: ${DIM_OPACITY}; margin-bottom: 3px; }
.ptw-pg-hintgroup[data-dim] .ptw-pg-chips { opacity: ${DIM_OPACITY}; }
.ptw-pg-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.ptw-pg-chips button {
  font-family: var(--vscode-editor-font-family); font-size: 12px; padding: 2px 8px;
}
.ptw-pg-chips button:hover, .ptw-pg button:not(:disabled):not(.ptw-pg-quiet):not([data-ptw-btn]):hover { background: var(--ptw-chrome-lit); }
.ptw-pg-msgbox { padding: 24px; font-size: ${CHROME_TEXT}px; max-width: 640px; line-height: 1.5; }
.ptw-pg[data-narrow] .ptw-pg-head { gap: 8px; padding: 6px 10px; }
.ptw-pg[data-narrow] .ptw-pg-head select { flex: 1 1 160px; max-width: none; }
.ptw-pg[data-narrow] .ptw-pg-wide { display: none; }
.ptw-pg[data-narrow] .ptw-pg-intro { padding: 6px 10px; }
.ptw-pg-desktop-note { display: none; }
.ptw-pg[data-narrow] .ptw-pg-desktop-note { display: block; padding: 6px 10px; font-size: ${CHROME_TEXT_SM}px; opacity: ${DIM_OPACITY}; border-bottom: 1px solid var(--ptw-chrome-border); }
.ptw-pg[data-narrow] .ptw-pg-row { flex-wrap: wrap; }
.ptw-pg[data-narrow] .ptw-pg-row select { flex: 1 1 100%; }
/* A PHONE STACKS: the source (and its goal panel) over the tree, each the
   full width, instead of two side-by-side panes the tree could not fit in. */
.ptw-pg[data-narrow] .ptw-pg-main { flex-direction: column; overflow-y: auto; }
.ptw-pg[data-narrow] .ptw-pg-side { flex: 0 0 auto !important; min-width: 0; max-width: none !important; }
.ptw-pg[data-narrow] .ptw-pg-src { flex: 0 0 auto; min-height: 64px; }
.ptw-pg[data-narrow] .ptw-pg-goal { max-height: none; }
.ptw-pg[data-narrow] .ptw-pg-split { display: none; }
.ptw-pg[data-narrow] .ptw-pg-tree { flex: 0 0 auto; height: 72vh; min-height: 280px; border-top: 1px solid ${CHROME_BORDER}; }
/* iOS zooms into any field under 16px; a phone gets 16px fields */
.ptw-pg[data-narrow] input, .ptw-pg[data-narrow] select { font-size: 16px; }
.ptw-baked-lit { background: var(--ptw-chrome-lit); border-radius: 2px; }
`;

const codeOf = (fmt: TaggedText<BakedTag>) => <BakedCode fmt={fmt} />;

/** The little Markdown a blurb uses: `code`. */
function blurbNodes(s: string): ReactNode[] {
  return s.split(/(`[^`]+`)/).map((part, i) =>
    part.startsWith("`") && part.endsWith("`") ? (
      <code key={i}>{part.slice(1, -1)}</code>
    ) : (
      part
    ),
  );
}

const goalLabel = (g: OpenGoal, i: number, n: number) =>
  `${n > 1 ? `${i + 1}/${n} · ` : ""}${g.caseName ? `${g.caseName}: ` : ""}⊢ ${g.target}`;

const VIM_KEY = "ramify.playground.vim";
const SIDE_KEY = "ramify.playground.sideWidth";
const SIDE_MIN = 260;
/** The tree keeps at least this much beside the source. */
const TREE_MIN = 320;
const SOURCE_KEY = "ramify.playground.source";
const docKey = (name: string) => `ramify.playground.doc.${name}`;
const REPLAY_MS = 180;
const CHECKING_MS = 300;

const EMPTY_RUN: TextRun = {
  comments: [],
  attempts: [],
  editorDiagnostics: [],
  anchors: new Map(),
  slots: [],
  edits: [],
  notBaked: new Map(),
  indent: new Map(),
};

/** One goal as the infoview prints it: case tag, hypotheses, `⊢ target`,
 tagged (hovers). */
function GoalText({ goal }: { goal: BakedGoal }) {
  return (
    <div className="ptw-pg-goal-body ptw-pg-mono">
      {goal.userName && <div className="ptw-pg-dim">case {goal.userName}</div>}
      {goal.hyps.map((h, i) => (
        <div key={i}>
          {daggerHtml(h.names.join(" "))} : <BakedCode fmt={h.type} />
        </div>
      ))}
      <div>
        {goal.goalPrefix ?? "⊢ "}
        <BakedCode fmt={goal.type} />
      </div>
    </div>
  );
}

/** THE GOAL PANEL — the playground's infoview, under the source. With the
 caret on a step: the goal that line works on (and Lean's message where it
 failed). Anywhere else: the open goal being worked on (a picker when there
 are several). In full, tagged (hovers), with the tactics computed in advance
 for it as chips that WRITE into the text, where Lean would read them next. */
function GoalPanel({
  built,
  run,
  table,
  caret,
  pick,
  onPick,
  live,
  offMap,
  showBaked,
  onShowBaked,
  write,
  edit,
  checking,
}: {
  built: Built & { proved: boolean };
  run: TextRun;
  table: Table;
  caret: { line: number; character: number } | null;
  pick: string | null;
  onPick: (id: string) => void;
  live: boolean;
  /** Open goals the bake never explored (frontier), live Lean off. */
  offMap: ReadonlySet<string>;
  showBaked: boolean;
  onShowBaked: (f: (v: boolean) => boolean) => void;
  write: (goalId: string, text: string) => boolean;
  /** Apply one edit to the text (the panel's "Name the cases"). */
  edit: (e: RewriteEdit) => void;
  /** A replay is taking a moment (live Lean). */
  checking: boolean;
}) {
  const atCaret = caret
    ? run.attempts.find((a) => a.at && caret.line >= a.at.start.line && caret.line <= a.at.stop.line)
    : undefined;
  const open = built.open;
  const target = open.find((g) => g.nodeId === pick) ?? open[0] ?? null;
  // the goal shown: the caret's step's, else the target open goal
  const goalId = atCaret ? atCaret.occ : (target?.nodeId ?? null);
  const entry = goalId ? built.proof.taggedGoals.find((e) => e.goalId === goalId) : undefined;
  const failed =
    atCaret?.play.kind === "error"
      ? atCaret
      : !atCaret && target?.failed
        ? run.attempts.find((a) => a.occ === target.occ && a.play.kind === "error")
        : undefined;
  // THE CARET LINE'S MESSAGE (the infoview's "Messages"): the first
  // diagnostic whose range covers the caret's line, worst first
  const caretDiag = caret
    ? run.editorDiagnostics
        .filter((d) => caret.line >= d.range.start.line && caret.line <= d.range.stop.line)
        .sort((a, b) => (a.severity ?? 1) - (b.severity ?? 1))[0]
    : undefined;
  // the first error anywhere in the text: a closed proof with one is not proved
  const firstError = run.editorDiagnostics.find((d) => (d.severity ?? 1) === 1);
  const caretSev = (caretDiag ? Math.min(3, Math.max(1, caretDiag.severity ?? 1)) : 1) as Severity;
  const waiting = !atCaret && target ? run.notBaked.get(target.nodeId) : undefined;
  // hints for the open goal shown (a step's goal is not open: no chips)
  const openShown = !atCaret ? target : (open.find((g) => g.nodeId === `${atCaret.occ}~`) ?? null);
  const anchored = openShown ? run.anchors.has(openShown.nodeId) : false;
  const baked = openShown ? completions(table, openShown.state, openShown.aliases) : [];
  // a goal the demo never reached has no baked hints: live Lean runs the
  // baker's own candidates on it instead (fetched on the click, per goal)
  const [liveList, setLiveList] = useState<{ state: number; list: string[] } | null>(null);
  const liveHere = openShown && liveList?.state === openShown.state ? liveList.list : null;
  const askLive = () => {
    if (!openShown) return;
    const { state, aliases } = openShown;
    const show = new Map(aliases.map(([c, v]) => [c, v] as [string, string]));
    void liveHints(table, LIVE, state).then((list) =>
      setLiveList({ state, list: list.map((c) => renameWords(c, show)) }),
    );
  };
  // the hints, RANKED (rankedCompletions): what closes the goal, what makes
  // progress, then the rest dimmed. Live Lean's list carries no outcomes: one
  // unlabelled run.
  const fromTable = waiting ? waiting.completions.length > 0 : baked.length > 0;
  const shownHints = waiting || showBaked;
  const ranked = shownHints && fromTable && openShown ? rankedCompletions(table, openShown.state, openShown.aliases) : null;
  const groups: { label: string; list: string[]; dim?: boolean }[] = ranked
    ? [
        { label: "Closes this goal", list: ranked.closes },
        { label: "Makes progress", list: ranked.progress },
        { label: "Other moves", list: ranked.other, dim: true },
      ].filter((g) => g.list.length > 0)
    : shownHints && liveHere && liveHere.length > 0
      ? [{ label: "", list: liveHere }]
      : [];
  // a tactic that did not run because the lines below it are indented under
  // it (playgroundText.ts `swallowed`)
  const indentNote = atCaret
    ? run.indent.get(atCaret.occ)
    : target
      ? run.indent.get(target.nodeId.replace(/~$/, ""))
      : undefined;
  const offMapTarget = !atCaret && !!target && offMap.has(target.nodeId);
  const nOpen = open.length;
  // TEACHING: the goal shown has hypotheses Lean left unnamed (`h✝`) by a
  // split written without alternatives — say so, and offer the named form
  // (nameCases.ts, the tree's own Quick Fix text)
  const namesOf = (id: string) =>
    built.proof.taggedGoals.find((e) => e.goalId === id)?.goal.hyps.flatMap((h) => h.names) ?? [];
  const baseId = goalId?.replace(/~$/, "") ?? null;
  const split =
    baseId && entry && namesOf(baseId).some(isInaccessible)
      ? run.attempts.find((a) => a.kids?.includes(baseId) && a.at && isUnnamedSplit(a.play.label))
      : undefined;
  // only while no case has a step yet (the skeleton's `sorry`s would leave
  // steps written under the split with no goals) — nameCasesRewrite's rule
  const casesUntouched = !!split?.kids?.every((k) => !run.attempts.some((a) => a.occ === k));
  const nameFix = (() => {
    if (!split?.at || !split.kids || !casesUntouched) return null;
    const parent = new Set(namesOf(split.occ));
    const arms = split.kids.map((k) => {
      const names = namesOf(k);
      const tag = built.proof.taggedGoals.find((e) => e.goalId === k)?.goal.userName ?? "";
      return { tag, names, introduced: names.filter((n) => !parent.has(n)) };
    });
    const text = nameCasesText(split.play.label, split.at.start.character, arms);
    return text ? { range: { start: split.at.start, end: split.at.stop }, newText: text } : null;
  })();
  return (
    <div className="ptw-pg-goal" role="region" aria-label="Goal">
      <div className="ptw-pg-goal-head">
        {atCaret ? (
          <span>
            Goal for <code>{atCaret.play.label}</code>
          </span>
        ) : nOpen > 1 && target ? (
          <select aria-label="The goal to work on" value={target.nodeId} onChange={(e) => onPick(e.target.value)}>
            {open.map((g, i) => (
              <option key={g.nodeId} value={g.nodeId}>
                {goalLabel(g, i, nOpen)}
              </option>
            ))}
          </select>
        ) : (
          <span>{built.closed ? "No goals" : nOpen === 1 ? "1 goal open" : `${nOpen} goals open`}</span>
        )}
        <span className="ptw-pg-spacer" />
        {checking && (
          <span className="ptw-pg-dim" role="status">
            Lean is checking…
          </span>
        )}
        {anchored && !waiting && (baked.length > 0 || live) && (
          <button
            type="button"
            onClick={() => {
              if (baked.length === 0 && !showBaked) askLive();
              onShowBaked((v) => !v);
            }}
            aria-expanded={showBaked}
            title={baked.length > 0 ? "Tactics Lean answered here in advance" : "Ask live Lean which tactics succeed here"}
          >
            {showBaked ? "Hide hints" : "Hints"}
          </button>
        )}
      </div>
      {caretDiag && (
        <div className="ptw-pg-caretmsg" data-sev={caretSev} title={caretDiag.message}>
          <span
            className="ptw-pg-caretmsg-icon"
            style={{ color: DIAG_ICON[caretSev].ink, opacity: DIAG_ICON[caretSev].opacity }}
            aria-label={caretSev === 1 ? "Error" : caretSev === 2 ? "Warning" : "Info"}
          >
            <Codicon name={DIAG_ICON[caretSev].name} />
          </span>
          <span className="ptw-pg-mono">{caretDiag.message.split("\n")[0]}</span>
        </div>
      )}
      {entry && <GoalText goal={entry.goal} />}
      {atCaret?.play.kind === "ok" && (
        <div className="ptw-pg-after">
          <div className="ptw-pg-dim">
            {(atCaret.kids ?? []).length === 0
              ? "After this step: no goals — it closes this one."
              : (atCaret.kids ?? []).length === 1
                ? "After this step:"
                : `After this step: ${(atCaret.kids ?? []).length} goals`}
          </div>
          {(atCaret.kids ?? []).map((k) => {
            const e = built.proof.taggedGoals.find((x) => x.goalId === k);
            return e ? <GoalText key={k} goal={e.goal} /> : null;
          })}
        </div>
      )}
      {nameFix && (
        <div className="ptw-pg-teach">
          <span>
            Names with <code>✝</code> are ones Lean made up: you cannot type them. Name them where the
            cases split:
          </span>{" "}
          <button type="button" onClick={() => edit(nameFix)} title="Rewrite the split with one named alternative per case">
            Name the cases
          </button>
        </div>
      )}
      <div className="ptw-pg-msg" role="status" data-kind={failed ? "error" : built.proved && !atCaret ? "done" : undefined}>
        {indentNote ? (
          <span>{indentNote}</span>
        ) : failed && failed.play.kind === "error" && caretDiag?.message !== failed.play.error ? (
          <span title={failed.play.error}>
            Lean: {failed.play.error.split("\n")[0]}{" "}
            <span className="ptw-pg-dim">(the whole message is on the squiggle). Edit the line, or delete it.</span>
          </span>
        ) : waiting ? (
          <span>
            <code>{waiting.label}</code> is not in this demo
            {!live && LIVE_OFFERED ? <span className="ptw-pg-dim"> (Run real Lean, top right, to check any tactic)</span> : null}
            {waiting.frontier
              ? " — the demo was not explored past this goal."
              : waiting.completions.length > 0
                ? ". Lean's answers here were computed in advance for:"
                : "."}
          </span>
        ) : built.closed && !built.proved && !atCaret && firstError ? (
          <span>
            Every goal is closed, but Lean reports an error on line {firstError.range.start.line + 1}:{" "}
            <code>{firstError.message.split("\n")[0]}</code>
          </span>
        ) : built.proved && !atCaret ? (
          <span>
            <span className="ptw-pg-done">Proof complete.</span>{" "}
            <span className="ptw-pg-dim">
              <a href={RELEASE_URL}>Get Ramify for VS Code</a> and write your own.
            </span>
          </span>
        ) : offMapTarget ? (
          <span>{OFF_MAP_NOTE}</span>
        ) : !atCaret && !anchored && target ? (
          <span className="ptw-pg-dim">This goal waits on a line above it that did not succeed.</span>
        ) : !atCaret ? (
          <span className="ptw-pg-dim">
            Type the next tactic, or click the empty box in the tree.
          </span>
        ) : null}
      </div>
      {groups.length > 0 && openShown && anchored && (
        <div className="ptw-pg-hints" aria-label="Tactics with an answer here">
          {groups.map((g) => (
            <div key={g.label} className="ptw-pg-hintgroup" data-dim={g.dim ? "" : undefined}>
              {g.label && <div className="ptw-pg-hintlabel">{g.label}</div>}
              <div className="ptw-pg-chips">
                {g.list.map((c) => (
                  <button key={c} type="button" onClick={() => write(openShown.nodeId, c)} title={`Write ${c}`}>
                    {c}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      <LiveOffer />
    </div>
  );
}

function PlaygroundBody({
  entry,
  table,
  head,
  kind,
}: {
  entry: Entry;
  table: Table;
  head: (extra: ReactNode) => ReactNode;
  kind: ThemeKind;
}) {
  // baked first; the live engine answers only once it is running, and only
  // what the table lacks (its answers are recorded into the table)
  const answer = useMemo(() => makeAnswer([bakedEngine(table), liveEngine(table, LIVE)]), [table]);
  const live = useLiveStatus();
  const header = `theorem ${table.bake.theorem} : ${table.bake.statement} := by`;

  // THE TEXT is the source of truth: the editor holds it, every gesture below
  // is an edit to it, and each edit replays it (playgroundText.ts)
  const [initialDoc] = useState(() => {
    const saved = stored(docKey(entry.name));
    return saved && saved.split("\n")[0] === header ? saved : startDoc(header, table.bake.source, START);
  });
  const editor = useRef<EditorHandle>(null);
  const docRef = useRef(initialDoc);
  // the theorem's own solution, and whether the text is it now ("Show
  // solution" is offered only where it would change something)
  const solvedDoc = startDoc(header, table.bake.source, "solved");
  const sameText = (a: string, b: string) => a.trimEnd() === b.trimEnd();
  const [atSolution, setAtSolution] = useState(() => sameText(initialDoc, solvedDoc));
  const gen = useRef(0);
  const timer = useRef<number | null>(null);
  const cache = useRef<PlayCache>(new Map());
  const [run, setRun] = useState<TextRun>(EMPTY_RUN);
  const [caret, setCaret] = useState<{ line: number; character: number } | null>(null);
  const [vimOn, setVimOn] = useState(() => stored(VIM_KEY) === "on");
  const [sourceOn, setSourceOn] = useState(() => stored(SOURCE_KEY) !== "off");
  // the divider: the source pane's width in px (null = the CSS default, 38%)
  const [sideW, setSideW] = useState<number | null>(() => {
    const v = Number(stored(SIDE_KEY));
    return Number.isFinite(v) && v >= SIDE_MIN ? v : null;
  });
  const startDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const side = e.currentTarget.previousElementSibling as HTMLElement | null;
    if (!side) return;
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = side.getBoundingClientRect().width;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const clamp = (w: number) => Math.max(SIDE_MIN, Math.min(window.innerWidth - TREE_MIN, w));
    const move = (ev: PointerEvent) => setSideW(clamp(w0 + ev.clientX - x0));
    const up = (ev: PointerEvent) => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      store(SIDE_KEY, String(Math.round(clamp(w0 + ev.clientX - x0))));
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
  };
  const [pick, setPick] = useState<string | null>(null);
  const [showBaked, setShowBaked] = useState(false);

  // a replay that takes a moment (live Lean on an unbaked line) says so after
  // CHECKING_MS; a quick one (the table) never flashes it
  const [checking, setChecking] = useState(false);
  const replay = useCallback(
    (doc: string) => {
      const g = ++gen.current;
      const slow = window.setTimeout(() => {
        if (g === gen.current) setChecking(true);
      }, CHECKING_MS);
      void replayText(table, answer, doc, cache.current, LIVE_OFFERED).then((r) => {
        window.clearTimeout(slow);
        if (g === gen.current) {
          setRun(r);
          setChecking(false);
        }
      });
    },
    [table, answer],
  );
  // the first replay, and again once live Lean is up (lines the table lacks
  // were left waiting; they are not cached)
  useEffect(() => {
    replay(docRef.current);
  }, [replay, live.kind]);

  const onText = useCallback(
    (doc: string) => {
      docRef.current = doc;
      setAtSolution(sameText(doc, solvedDoc));
      store(docKey(entry.name), doc);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => replay(doc), REPLAY_MS);
    },
    [entry.name, replay, solvedDoc],
  );

  const built = useMemo(() => {
    const b = buildProof(table, run.attempts, `playground:${entry.name}`);
    // the text's own comments: strips on their steps, and their flags
    // PROVED = every goal closed AND Lean has no error anywhere in the text
    // (a stray step after the last goal is "No goals to be proved." — the
    // file does not compile, so nothing may say it is proved)
    const proved = b.closed && !run.editorDiagnostics.some((d) => (d.severity ?? 1) === 1);
    return { ...b, proved, proof: { ...b.proof, comments: run.comments } };
  }, [table, run, entry.name]);

  // A STANDING start (`?start=`) arrives on its first goal where the whole tree
  // fits the frame. Otherwise it arrives with the goal that is still open in
  // the frame: its empty tactic box (the slot) is what the page asks the reader to fill,
  // and a tree taller than the frame would open on its top with the slot out
  // of sight. Once, after the first replay is drawn and the view's own
  // arrival has settled; the least scroll that shows it (an external system:
  // the tree's scroll frame).
  const arrived = useRef(START === "fresh");
  useEffect(() => {
    if (arrived.current || run === EMPTY_RUN) return;
    const t = window.setTimeout(() => {
      arrived.current = true;
      const slot = document.querySelector("[data-ptw-slot]");
      const frame = (slot ?? document.querySelector("[data-node]"))?.closest("[data-ptw-scroll]");
      if (!frame) return;
      // a finished proof has no slot: open on its first goal, at the top
      if (!slot) {
        const tops = [...frame.querySelectorAll("[data-ptw-box]")].map((e) => e.getBoundingClientRect().top);
        if (tops.length) frame.scrollTop += Math.min(...tops) - frame.getBoundingClientRect().top - ARRIVE_TOP;
        return;
      }
      const f = frame.getBoundingClientRect();
      const boxes = [slot, ...frame.querySelectorAll("[data-node]")].map((e) => e.getBoundingClientRect());
      const top = Math.min(...boxes.map((b) => b.top));
      if (Math.max(...boxes.map((b) => b.bottom)) - top + ARRIVE_TOP <= f.height) {
        frame.scrollTop += top - f.top - ARRIVE_TOP;
        return;
      }
      const over = slot.getBoundingClientRect().bottom + ARRIVE_CLEAR - f.bottom;
      if (over > 0) frame.scrollTop += over;
    }, ARRIVE_SETTLE_MS);
    return () => window.clearTimeout(t);
  }, [run]);

  const renderers = useMemo(
    () => makeTaggedRenderersWith(built.proof, built.proof.taggedGoals, codeOf),
    [built],
  );
  const diagnostics = useMemo(
    () => filterDiagnostics(built.diagnostics, proofSpan(built.proof)).kept,
    [built],
  );

  // The open goal being worked on — GoalPanel's `target`: the picked one,
  // else the first. The tree boxes it (`targetGoalId`).
  const targetGoalId =
    (built.open.find((g) => g.nodeId === pick) ?? built.open[0])?.nodeId ?? null;
  // OFF-MAP: open goals the bake never explored (frontier) while live Lean is
  // not there to answer past them — drawn dashed and dimmed in the tree
  const liveReady = live.kind === "ready";
  const offMap = useMemo(
    () => new Set(liveReady ? [] : built.open.filter((g) => g.frontier).map((g) => g.nodeId)),
    [built, liveReady],
  );

  // the reader's view, kept in the hash beside `t=` (read back on a reload)
  const [initialView] = useState(() => ({
    layout: viewWords.now.layout ?? START_VIEW.layout,
    context: viewWords.now.context ?? START_VIEW.context,
    comments: viewWords.now.comments,
  }));
  const onViewState = useCallback(
    (v: Required<ViewWords>) => {
      viewWords.now = v;
      const h = hashFor(entry.name);
      if (location.hash !== h) history.replaceState(null, "", h);
    },
    [entry.name],
  );

  /** Write `text` as the next tactic of an open goal (by node id). */
  const writeFor = useCallback(
    (goalId: string, text: string): boolean => {
      const a = run.anchors.get(goalId);
      if (!a || text.trim() === "") return false;
      editor.current?.apply(a(text.trim()));
      return true;
    },
    [run],
  );

  // the tree's gestures, as text edits
  const onTryTactic = useCallback(
    (goalId: string, text: string) => {
      writeFor(goalId, text);
    },
    [writeFor],
  );
  const getGoalTactics = useCallback(
    (goalId: string) => {
      const g = built.open.find((o) => o.nodeId === goalId);
      return g ? completions(table, g.state, g.aliases) : [];
    },
    [built, table],
  );
  const same = (a: { line: number; character: number }, b: { line: number; character: number }) =>
    a.line === b.line && a.character === b.character;
  const getTacticEdit = useCallback(
    (pos: ProofStepPosition) => {
      const e = run.edits.find((x) => same(x.pos.start, pos.start));
      return e ? { pos: e.pos, text: e.text, indent: e.pos.start.character } : null;
    },
    [run],
  );
  const onEditTactic = useCallback((pos: ProofStepPosition, newText: string) => {
    editor.current?.apply({ range: { start: pos.start, end: pos.stop }, newText });
  }, []);
  const onDeleteTactic = useCallback(
    (spec: DeleteSpec) => {
      const e = deleteEdit(spec, run.slots);
      if (e) editor.current?.apply(e, false);
    },
    [run],
  );
  const onReveal = useCallback((pos: ProofStepPosition) => editor.current?.reveal(pos), []);
  // the tree's restructurings (Quick Fix / Refactor rows, through the proposal
  // pill): every edit into the text, the last first so the earlier ranges hold
  const onApplyRewrite = useCallback((edits: RewriteEdit[]) => {
    const later = (a: RewriteEdit, b: RewriteEdit) =>
      b.range.start.line - a.range.start.line || b.range.start.character - a.range.start.character;
    for (const e of [...edits].sort(later)) editor.current?.apply(e, false);
  }, []);
  const onUndo = useCallback((redo: boolean) => (redo ? editor.current?.redo() : editor.current?.undo()), []);

  const clear = () => editor.current?.setText(freshDoc(header));
  const restore = () => editor.current?.setText(solvedDoc);
  const toggleVim = () => {
    setVimOn((v) => {
      store(VIM_KEY, v ? "off" : "on");
      return !v;
    });
    editor.current?.focus();
  };
  const toggleSource = () =>
    setSourceOn((v) => {
      store(SOURCE_KEY, v ? "off" : "on");
      return !v;
    });

  return (
    <>
      {head(
        <>
          <button type="button" className="ptw-pg-quiet" onClick={() => editor.current?.undo()} title="Undo the last edit (⌘Z in the editor)">
            Undo
          </button>
          <button
            type="button"
            className="ptw-pg-quiet"
            onClick={clear}
            title="Empty the proof and write your own (Undo brings it back)"
          >
            Clear
          </button>
          {solvedDoc !== freshDoc(header) && !atSolution && (
            <button
              type="button"
              className="ptw-pg-quiet"
              onClick={restore}
              title="Replace your text with this theorem's finished proof (Undo brings yours back)"
            >
              Show solution
            </button>
          )}
          <button
            type="button"
            className="ptw-pg-quiet"
            onClick={toggleSource}
            aria-pressed={sourceOn}
            title={sourceOn ? "Hide the source (the tree and the bar still write it)" : "Show the source beside the tree"}
          >
            Source
          </button>
          <button
            type="button"
            className="ptw-pg-quiet"
            onClick={toggleVim}
            aria-pressed={vimOn}
            disabled={!sourceOn}
            title={vimOn ? "Vim keys are on in the source — click to turn them off" : "Use vim keys in the source"}
          >
            Vim: {vimOn ? "on" : "off"}
          </button>
        </>,
      )}
      <div className="ptw-pg-desktop-note" role="note">
        Best on a desktop: the playground is built for a keyboard and a wide screen.
      </div>
      <div className="ptw-pg-intro" data-proved={built.proved ? "" : undefined}>
        <span>
          <b>{entry.title}.</b> {blurbNodes(entry.blurb)}
        </span>
        {built.proved && (
          <span className="ptw-pg-proved" role="status">
            <Codicon name={ICON["page.proved"]} />
            Proved
          </span>
        )}
      </div>
      <div className="ptw-pg-main">
        <div className="ptw-pg-side" style={sideW ? { flexBasis: sideW, maxWidth: "none" } : undefined}>
          <div className="ptw-pg-src" hidden={!sourceOn}>
            <PlaygroundEditor
              ref={editor}
              initial={initialDoc}
              vimOn={vimOn}
              diagnostics={run.editorDiagnostics}
              onText={onText}
              onCaret={setCaret}
            />
          </div>
          <GoalPanel
            built={built}
            run={run}
            table={table}
            caret={caret}
            pick={pick}
            onPick={setPick}
            live={live.kind === "ready"}
            offMap={offMap}
            showBaked={showBaked}
            onShowBaked={setShowBaked}
            write={writeFor}
            edit={(e) => editor.current?.apply(e, false)}
            checking={checking}
          />
        </div>
        <div
          className="ptw-pg-split"
          role="separator"
          aria-orientation="vertical"
          aria-label="Drag to resize the source (double-click resets)"
          title="Drag to resize the source (double-click resets)"
          onPointerDown={startDrag}
          onDoubleClick={() => {
            setSideW(null);
            store(SIDE_KEY, "");
          }}
        />
        <div className="ptw-pg-tree">
          {/* the bake's popups plus the renamed copies the visitor's names mint */}
          <BakedPopups.Provider value={built.hovers}>
            <WidgetBoundary resetKey={entry.name}>
              <ProofTreeView
                proof={built.proof}
                tokenColors={TOKEN_PALETTE[kind]}
                // the editor's first line IS the signature: no second copy
                // over the tree (the root goal is the third)
                signatureHeader={false}
                declHeader={built.proof.declHeader}
                declHeaderStart={built.proof.declHeaderStart}
                highlightPos={caret}
                // the open goal the goal panel addresses (its picker, else
                // the first), boxed in the focus ink; every closing step
                // wears `∎`; a complete proof leaves no step accented
                targetGoalId={targetGoalId}
                closedMarks
                cursorAccent={!built.proved}
                height="100%"
                renderTaggedGoal={renderers.renderTaggedGoal}
                renderTaggedHyps={renderers.renderTaggedHyps}
                diagnostics={diagnostics}
                experience={EXPERIENCE}
                initialView={initialView}
                onViewState={onViewState}
                initialZoom={START === "fresh" ? START_ZOOM : START_ASKED ? STANDING_ZOOM : SOLVED_ZOOM}
                offMapGoalIds={offMap}
                offMapNote={OFF_MAP_NOTE}
                onTryTactic={onTryTactic}
                getGoalTactics={getGoalTactics}
                getTacticEdit={getTacticEdit}
                onEditTactic={onEditTactic}
                deleteSlots={run.slots}
                onDeleteTactic={onDeleteTactic}
                onReveal={onReveal}
                onApplyRewrite={onApplyRewrite}
                onUndo={onUndo}
              />
            </WidgetBoundary>
          </BakedPopups.Provider>
        </div>
      </div>
    </>
  );
}

export default function Playground() {
  injectStyleOnce("ptw-pg-page", PAGE_CSS);
  const [kind, toggleTheme] = useTheme();
  const narrow = useNarrow(NARROW_PX);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [reads, setReads] = useState<ReadEntry[]>([]);
  const [name, setName] = useState<string | null>(
    () => new URLSearchParams(location.hash.slice(1)).get("t"),
  );
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "error"; message: string }
    | { kind: "ready"; name: string; table: Table }
  >({ kind: "loading" });

  useEffect(() => {
    let live = true;
    fetch("playground/index.json")
      .then((r) => {
        if (!r.ok) throw new Error(`No playground list (${r.status}).`);
        return r.json();
      })
      .then((j: { theorems: Entry[]; read?: ReadEntry[] }) => {
        if (!live) return;
        setEntries(j.theorems);
        setReads(j.read ?? []);
      })
      .catch(
        (e: unknown) =>
          live &&
          setState({ kind: "error", message: e instanceof Error ? e.message : String(e) }),
      );
    return () => {
      live = false;
    };
  }, []);

  // an old link to a published proof (`#t=read:<name>`) goes to the viewer,
  // where those proofs live now (an external system: navigation)
  const read = name?.startsWith(READ_PREFIX)
    ? (reads.find((r) => r.name === name.slice(READ_PREFIX.length)) ?? null)
    : null;
  useEffect(() => {
    if (read) location.replace(viewerHref(read.name, read.proof));
  }, [read]);
  const entry = read ? null : (entries?.find((e) => e.name === name) ?? entries?.[0] ?? null);
  const want = entry?.name ?? null;
  useEffect(() => {
    if (!want) return;
    let live = true;
    fetch(`playground/${encodeURIComponent(want)}.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`No playground theorem named “${want}” (${r.status}).`);
        return r.json();
      })
      .then((j) => live && setState({ kind: "ready", name: want, table: loadTable(checkBake(j)) }))
      .catch(
        (e: unknown) =>
          live &&
          setState({ kind: "error", message: e instanceof Error ? e.message : String(e) }),
      );
    return () => {
      live = false;
    };
  }, [want]);

  // The hash names the theorem (an external system: no state is set here).
  useEffect(() => {
    if (read || !want) return;
    const h = hashFor(want);
    if (location.hash !== h) history.replaceState(null, "", h);
    document.title = `${entry?.title ?? want} — Ramify playground`;
  }, [want, entry, read]);
  useEffect(() => {
    const on = () => {
      viewWords.now = viewWordsOf(location.hash);
      setName(new URLSearchParams(location.hash.slice(1)).get("t"));
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  const head = (extra: ReactNode) => (
    <header className="ptw-pg-head" {...chromeScopeProps()}>
      {/* Embedded on the landing page, the page around the frame carries the
          brand, the install link and the theme toggle (the theme follows
          it through storage), so the frame's header is the playground's own. */}
      {EMBED ? null : (
        <a href="./" className="ptw-pg-brand" title="Every published proof">
          Ramify
        </a>
      )}
      {!EMBED && entry && (
        <PageSwitch
          on="playground"
          other={(() => {
            const r = readFor(entry, reads);
            const first = reads.find((x) => !x.unlisted);
            return r
              ? { href: viewerHref(r.name, r.proof), title: "Read this proof in the viewer (your edits stay here)" }
              : first
                ? {
                    href: viewerHref(first.name, first.proof),
                    title: "Read the published proofs (this theorem has no page there; your edits stay here)",
                  }
                : { href: null, title: "No published proofs on this site" };
          })()}
        />
      )}
      {entries && (
        <select
          aria-label="Theorem"
          value={want ?? ""}
          onChange={(e) => setName(e.target.value)}
        >
          {grouped(entries).map((g, i) => {
            const opts = g.items.map((e) => (
              <option key={e.name} value={e.name}>
                {e.title}
              </option>
            ));
            return g.group ? (
              <optgroup key={`p${i}`} label={g.group}>
                {opts}
              </optgroup>
            ) : (
              opts
            );
          })}
        </select>
      )}
      {extra}
      <span className="ptw-pg-spacer" />
      <LiveButton />
      {EMBED ? (
        <a
          className="ptw-pg-quiet ptw-pg-wide"
          href={fullPageHref()}
          target="_top"
          title="The playground on a page of its own, where Lean can also run in your browser"
        >
          Open full page
        </a>
      ) : null}
      {EMBED ? null : (
        <>
          <a
            className="ptw-pg-wide ptw-pg-quiet"
            href={RELEASE_URL}
            title="Here Lean's answers were computed in advance, or come from Lean running in this tab. In VS Code the same tree follows your own files as you type."
          >
            Get Ramify for VS Code
          </a>
          <button
            type="button"
            className="ptw-pg-quiet ptw-pg-icon"
            title={kind === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            aria-label={kind === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            onClick={toggleTheme}
          >
            <Codicon name={ICON["page.theme"]} />
          </button>
        </>
      )}
    </header>
  );

  const ready = state.kind === "ready" && entry && state.name === entry.name ? state : null;
  return (
    <div
      className="ptw-pg"
      data-narrow={narrow ? "" : undefined}
      {...chromeScopeProps()}
      data-ptw-theme={kind}
      style={Object.fromEntries(
        Object.entries(TOKEN_PALETTE[kind]).map(([k, v]) => [`--ptw-tok-${k}`, v]),
      )}
    >
      {read ? null : ready && entry ? (
        <PlaygroundBody key={entry.name} entry={entry} table={ready.table} head={head} kind={kind} />
      ) : (
        <>
          {head(null)}
          <div className="ptw-pg-msgbox">
            {state.kind === "error" ? (
              <>
                <p>The playground could not load.</p>
                <p className="ptw-pg-dim">{state.message}</p>
              </>
            ) : (
              <p className="ptw-pg-dim">Loading…</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
