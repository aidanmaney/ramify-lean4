import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  EditorContext,
  useRpcSession,
  useAsyncPersistent,
  useServerNotificationEffect,
  mapRpcError,
  type PanelWidgetProps,
} from "@leanprover/infoview";
import {
  stableProofOf,
  type AutomationTrace,
  type Proof,
  type ProofStepPosition,
  type TacticSlot,
} from "./paperproof";
import type { AddResult, AddSpec, DeleteSpec, TextSlot } from "./types";
import { DEFAULT_ABBREV, type AbbrevConfig } from "./abbreviation";
import { calcEdit, fillRange, offsetToPosition } from "./calcEdit";
import { deleteEdit } from "./deleteEdit";
import type { RewriteEdit } from "./rewrite";
import type { Lint } from "./lints";
import {
  DEFAULT_EXPERIENCE,
  PRESETS,
  parseExperience,
  type Experience,
} from "./experience";
import {
  parseViewSettings,
  SETTING_KEY,
  type SettingId,
  type ViewSettings,
} from "./viewSettings";
import { parseBarList, type BarKind, type MoveId } from "./moves";
import type { PolishLine } from "./narrate";
import {
  filterDiagnostics,
  proofSpan,
  type RawDiagnostic,
  type TreeDiagnostic,
} from "./diagnostics";
import { searchSuggestions, type SearchSuggestion } from "./searchFix";
import { goalAnnotations, type GoalAnnotation } from "./lensGoals";
import { posLE } from "./proofToTree";
import ProofTreeView from "./ProofTreeView";
import { setSmallDaggers } from "./layout";
import { WidgetBoundary } from "./errorBoundary";
import type { HypMarkStyle } from "./theme";
import { useOverride } from "./useOverride";
import { hashString } from "./hash";
import { fromRpc, type Wire } from "./wire";
import { makeTaggedRenderers, type TaggedGoalEntry } from "./taggedRender";
import { injectStyleOnce } from "./taggedCore";
import { taggedSubterms } from "./taggedText";
import {
  CHROME_FONT,
  CHROME_INK,
  CHROME_RADIUS,
  CHROME_TEXT,
  CHROME_TEXT_SM,
  DIAG_EDGE,
  DIAG_WASH,
  chromeScopeProps,
  chromeSurface,
  observeThemeChange,
} from "./theme";
import {
  makeTacticRenderer,
  renderTacticTokens,
  type TacticTokenInfo,
} from "./tacticTokens";
import type { Elision, LabelToken, TacticToken } from "./tacticCore";

// The infoview's `InteractiveCode` draws Lean's `✝` full size in the tagged
// goals, so the widget's measurer must too (layout.ts `setSmallDaggers`).
setSmallDaggers(false);

const HOVER_DWELL_MS = 180;

const DOC_SETTLE_MS = 120;

const DEFAULT_TYPING_HOLD_MS = 600;

const TYPING_HOLD_MAX_MS = 5000;

const EXPECT_EDIT_WINDOW_MS = 3000;

const ORIGIN = { line: 0, character: 0 };

/* RESTART FILE (2026-10-05). What the infoview exposes to a panel widget for
progress, measured against vscode-lean4's source: NOTHING of its own — its
`ProgressContext` (the per-file `$/lean/fileProgress` map that draws the
editor's orange bar) is not exported — but `useServerNotificationEffect` IS,
and the extension forwards `$/lean/fileProgress` to the webview for every
open file (InfoProvider.sendProgress; the infoview subscribes to it itself,
so a second subscriber costs nothing). `processing` is the list of ranges
still being elaborated: non-empty (ignoring `kind: 2`, a fatal error's
marker) means Lean is working on this file. The emitter keeps only the LAST
notification of any method (`gotServerNotification.current`), so a widget
mounted mid-elaboration may not know until the next one (they arrive many
times a second while it works).

OUT-OF-DATE IMPORTS: core v4.32.2 says it two ways (Lean/Server/FileWorker.lean)
— "Imports are out of date and must be rebuilt; use the \"Restart File\"…"
as an ERROR on the header when the worker starts against stale oleans (there
is no snapshot then, so no tree), and "Imports are out of date and should be
rebuilt; …" as a sticky INFORMATION diagnostic when a dependency goes stale
while the file is open (the tree is still drawn). vscode-lean4 pops its own
notification only for the first (error, 0:0–0:0); the band turns prominent
for either. */
const OUTDATED_RE = /Imports are out of date and (?:must|should) be rebuilt/;
const FILE_PROGRESS = "$/lean/fileProgress";
interface FileProgressParams {
  textDocument: { uri: string };
  processing: { kind?: number }[];
}
const busyOf = (p: FileProgressParams) => p.processing.some((x) => x.kind !== 2);

/** A short stable hash of a proof's JSON: the client cache version. */
const sigHash = (s: string): string => `${s.length}:${hashString(s)}`;

function cursorInDecl(
  decl: ProofStepPosition | undefined,
  p: { line: number; character: number },
): boolean {
  if (!decl) return false;
  return posLE(decl.start, p) && posLE(p, decl.stop);
}

const SECTION_ORDER_CSS = `
  div:has(> [data-ptw-root]),
  div:has(> details > [data-ptw-root]) {
    display: flex;
    flex-direction: column;
  }
  div:has(> [data-ptw-root]) > *,
  div:has(> details > [data-ptw-root]) > * {
    order: 1;
  }
  div:has(> [data-ptw-root]) > [data-ptw-root],
  div:has(> details > [data-ptw-root]) > details:has(> [data-ptw-root]) {
    order: 0;
    /* And it does not YIELD. The two rules above make the host's container a
       flex column purely to reorder it, and a flex item's default
       flex-shrink of 1 then lets the tree be squeezed by whatever else the
       card is carrying. Today that is inert (the container's height is
       content-based, so there is nothing to shrink against) and it stops
       being inert the moment any ancestor gains a definite height — a change
       in the host we would not see coming, whose symptom is exactly the
       reported one: the frame ending well above the fold with the sections
       below it taking the room. Pinning the flex costs nothing and removes
       the mechanism. */
    flex: 0 0 auto;
  }
  details:has(> [data-ptw-root]) > summary {
    display: none;
  }
`;

function useSectionOrderCss() {
  useEffect(() => {
    injectStyleOnce("ptw-section-order", SECTION_ORDER_CSS);
  }, []);
}

const MIN_FRAME_PX = 240;

// THE FRAME TAKES ALL THE ROOM THERE IS: `max(MIN_FRAME_PX, 100vh - offset)`,
// with no fraction and no bottom clearance. Both are gone, and each for its
// own reason. The FRACTION (0.9) was a preference for how tall the panel sat,
// and with the tree flowing UNDER the bar rather than reserving room for it,
// it was only ever spending height nothing needed. The CLEARANCE (44px) kept
// the frame's bottom out of the lane the infoview's own fixed "Restart File"
// button owns — but it cost 44px of tree at every panel size to keep two
// pieces of our own chrome off one button. Since 2026-10-05 the band OWNS
// Restart File and hides the host's button while it is drawn (statusBar.tsx),
// so there is no lane to dodge at all.

/** How far down the VIEWPORT the widget's own root sits — the number the frame
height is `100vh` minus.

It must be the root's top in VIEWPORT coordinates, and that is the whole of the
fix here: it used to add `window.scrollY`, i.e. it reported the root's position
in the DOCUMENT. The two agree only at scroll 0 and only while the widget is
the last thing measured. In the real infoview neither holds — the blocks above
the tree (tactic state, messages, a term goal) grow and shrink on every cursor
move, and the page scrolls — so `100vh - documentTop` was an offset for a
layout the panel no longer had, and it can overshoot the fold in both
directions: below it (the frame's bottom, and with it the status card, ends up
under the "Restart File" lane) or short of it.

The listeners follow from the same fact. A ResizeObserver on `document.body`
sees nothing when a section above changes height inside a body of fixed height,
and `window`'s own `scroll` event never fires for an INNER scroller — so the
scroll listener is registered in the CAPTURE phase, where every scroll in the
document passes through, and a no-dep layout effect re-measures after every
render (one `getBoundingClientRect`, and the widget re-renders on each payload
and cursor move — exactly when the blocks above it have moved).

1px of hysteresis keeps that from looping. The height stays a CSS `calc` over
`100vh` rather than a resolved pixel number: a webview hidden while the panel
is resized fires neither observer nor handler, and a px height would stay wrong
until something else moved, while `100vh` is live whatever we know.

THE HOST IMPOSES NO CAP — read off the shipped bundle rather than assumed, on a
report of the frame ending well above the fold. `InfoDisplayContent` renders a
panel widget through `PanelWidgetDisplay`/`DynamicComponent`, neither of which
adds a DOM element, so the whole chain above `[data-ptw-root]` is
`div.ma1 > details[open] > div.ml1` (plus a `<details>` of the host's own only
when the widget carries a `name`, which a ProofWidgets Component never does).
Every one of those is an auto-height block box with no `height`, `max-height`,
`overflow` or `flex`; the infoview's stylesheet has no `.infoview` selector at
all, its only `max-height` is the tooltip's (set from JS by floating-ui), and
`html, body { height: 100% }` clips nothing because neither sets `overflow`.
So there is no host rule to override from `useSectionOrderCss`.

What that leaves is SHRINK, and the one flex container in the chain is OURS
(the section-order rule) — hence `flex: 0 0 auto` there and a `min-height`
beside the height on the frame itself. A `min-height` is not a hypothetical
size: nothing can shrink it, and `overflow: hidden` on the frame would
otherwise let its automatic minimum size fall to 0. Neither was reproducible
outside VS Code, so both are the mechanism removed rather than a measured bug
fixed; if a short frame survives them, the remaining suspect is the user's own
`lean4.infoViewStyle` CSS, which the host concatenates into the webview's
stylesheet verbatim. */
/** THE FRAME BLEEDS TO THE PANEL'S EDGES (2026-12-22, owner report: the
 status band's top rule stopped ~23px short on the left and ~13px on the
 right, the infoview's own indentation around a widget). The widget's root
 takes negative side margins equal to the gap between its container and the
 client box of the nearest ancestor that clips or scrolls sideways (else the
 document's), so the frame, the tree's canvas and the band all run edge to
 edge of that box and never past it — past it would be a horizontal
 scrollbar. Measured off the PARENT, which the margins do not move. */
type Bleed = { left: number; right: number };
const NO_BLEED: Bleed = { left: 0, right: 0 };
function bleedOf(el: HTMLElement): Bleed {
  const parent = el.parentElement;
  if (!parent) return NO_BLEED;
  let box: HTMLElement = document.documentElement;
  for (let a = parent.parentElement; a; a = a.parentElement) {
    const ox = getComputedStyle(a).overflowX;
    if (ox !== "visible") {
      box = a;
      break;
    }
  }
  const p = parent.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const boxLeft = box === document.documentElement ? 0 : b.left + box.clientLeft;
  const boxRight = boxLeft + box.clientWidth;
  const left = Math.max(0, Math.round(p.left - boxLeft));
  const right = Math.max(0, Math.round(boxRight - p.right));
  return { left, right };
}

function useFrameOffset(): {
  rootRef: React.RefObject<HTMLDivElement | null>;
  offset: number;
  bleed: Bleed;
} {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [offset, setOffset] = useState(0);
  const [bleed, setBleed] = useState<Bleed>(NO_BLEED);
  const measure = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    if (el.getClientRects().length === 0) return;
    if (el.checkVisibility && !el.checkVisibility()) return;

    const top = el.getBoundingClientRect().top;
    setOffset((prev) => (Math.abs(prev - top) > 1 ? top : prev));
    const b = bleedOf(el);
    setBleed((prev) =>
      prev.left === b.left && prev.right === b.right ? prev : b,
    );
  }, []);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(document.body);
    if (el.parentElement) ro.observe(el.parentElement);
    window.addEventListener("resize", measure);
    // Capture: an ancestor's scroll never reaches `window` in the bubble
    // phase, and the infoview's own scroller is one. A scroll INSIDE the
    // widget (the tree's own frame, a panel) cannot move the widget's top, and
    // the tree's frame fires on every frame of a pan: measuring there forced a
    // layout of the whole tree per frame, so those are skipped unread.
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && el.contains(e.target)) return;
      measure();
    };
    window.addEventListener("scroll", onScroll, true);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [measure]);
  useLayoutEffect(measure);
  return { rootRef, offset, bleed };
}

interface TacticEditEntry {
  stepStart: { line: number; character: number };
  start: { line: number; character: number };
  stop: { line: number; character: number };
  text: string;

  tokens?: TacticToken[];

  labelTokens?: LabelToken[];

  tacticIndent?: number;
}

type ProofTreeData = Proof & {
  taggedGoals?: TaggedGoalEntry[];
  tacticEdits?: TacticEditEntry[];
  tokenInfos?: TacticTokenInfo[];

  diagnostics?: RawDiagnostic[];

  declHeader?: string;
  declHeaderTokens?: TacticToken[];
  declHeaderStart?: { line: number; character: number };
  declHeaderNameStop?: { line: number; character: number };
  declHeaderSigStop?: { line: number; character: number };
  declHeaderBodyStop?: { line: number; character: number };

  cfDraft?: string;

  cfDraftCol?: number;

  cfDraftTokens?: TacticToken[];

  cfDraftInfos?: TacticTokenInfo[];

  cfPending?: boolean;
};

/** What `ProofTree.getProofTree` sends (Ramify.lean `ProofTreeWire`): the
v2 payload plus what carries RPC references or only the live server has. */
type ProofTreeWire = Omit<
  ProofTreeData,
  keyof Proof | "tacticEdits" | "diagnostics" | `declHeader${string}`
> & {
  proof: Wire | Record<string, never>;
  proofId?: string;
  tacticNames?: string[];
};

interface Settings {
  colors?: Record<string, string>;
  brackets: boolean;
  outline: boolean;
  linkTint: boolean;
  linkMarks: boolean;
  typingHoldMs: number;
  counterfactual: boolean;
  hypMarkStyle: HypMarkStyle;
  abbrev: AbbrevConfig;
  /** C4/D6 — what the companion says about the two model channels. `ready`
   is the whole answer to "can this be asked at all"; the key never appears
   here or anywhere else this side of the extension. */
  ai: { polish: boolean; propose: boolean; ready: boolean; why: string };
  /** `ramify.experience` (experience.ts) — the preset the defaults come from. */
  experience: Experience;
  /** `ramify.hoverBar.{tactic,goal}` — `null` where the reader has not set
   it (the companion reads it with `inspect()`), so the preset's list stands. */
  hoverBar: { tactic: MoveId[] | null; goal: MoveId[] | null };
  /** `ramify.view.*` / `ramify.reading.*` / `ramify.diagnostics.autoOpen`
   (viewSettings.ts), each present only where the reader SET it — the
   companion publishes `null` for an unset key, so the preset decides. */
  view: ViewSettings;
  /** A LIVE companion stamped the theme file (`companion.version`). A file an
   uninstalled extension left behind carries no stamp — or an older one, since
   the stamp postdates 1.0 — so it reads as absent. Multiple windows share the
   one file: a window that closes after being the last writer leaves its stamp
   until another publishes, so a stale TRUE is possible, a stale FALSE is not
   (reload the window). */
  companion: boolean;
}

/** How often the companion's answer file is asked for, and how long before the
 ask is abandoned. Paid only while a request is out.

 The first few ticks are close together — a cached answer comes back almost at
 once and the reader should not wait a beat for it — and then the interval
 BACKS OFF to a ceiling, because a model round trip takes seconds and fifty
 RPCs spent watching a file is fifty re-renders of the infoview for nothing.
 The give-up is unchanged: the caller draws the templated line, which was
 never wrong. */
const COMPANION_POLL_MS = 400;
const COMPANION_POLL_MAX_MS = 2_000;
const COMPANION_POLL_GROWTH = 1.5;
const COMPANION_GIVE_UP_MS = 20_000;

/** A request id: this session's own, so a response file left behind by an
 earlier window is never mistaken for an answer. */
const companionId = (tag: string) =>
  `${tag}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const DEFAULT_AI = {
  polish: false,
  propose: false,
  ready: false,
  why: "",
};

const DEFAULT_SETTINGS: Settings = {
  brackets: false,
  outline: false,
  linkTint: false,
  linkMarks: false,
  typingHoldMs: DEFAULT_TYPING_HOLD_MS,
  counterfactual: true,
  hypMarkStyle: "highlight",
  abbrev: DEFAULT_ABBREV,
  ai: DEFAULT_AI,
  experience: DEFAULT_EXPERIENCE,
  hoverBar: { tactic: null, goal: null },
  view: {},
  companion: false,
};

interface ThemeColorsResponse {
  brackets?: boolean;
  outline?: boolean;
  linkTint?: boolean;
  linkMarks?: boolean;
  hypMarkStyle?: string;
  typingHoldMs?: number;
  counterfactual?: boolean;
  input?: {
    enabled: boolean;
    leader: string;
    eager: boolean;
    custom: { abbreviation: string; symbol: string }[];
  };
  ai?: { polish?: boolean; propose?: boolean; ready?: boolean; why?: string };
  experience?: string;
  hoverBar?: { tactic?: unknown; goal?: unknown } | null;
  prefs?: unknown;
  companion?: { version?: unknown } | null;
  colors?: { type: string; color: string }[];
}

function parseSettings(r: ThemeColorsResponse, prev: Settings): Settings {
  return {
    colors: r.colors?.length
      ? Object.fromEntries(r.colors.map((c) => [c.type, c.color]))
      : prev.colors,
    brackets: !!r.brackets,
    outline: !!r.outline,
    linkTint: !!r.linkTint,
    linkMarks: r.linkMarks === true,
    typingHoldMs:
      typeof r.typingHoldMs === "number" && isFinite(r.typingHoldMs)
        ? Math.max(0, Math.min(Math.round(r.typingHoldMs), TYPING_HOLD_MAX_MS))
        : DEFAULT_TYPING_HOLD_MS,
    counterfactual: r.counterfactual !== false,
    hypMarkStyle: r.hypMarkStyle === "underline" ? "underline" : "highlight",
    abbrev: r.input
      ? {
          enabled: r.input.enabled !== false,
          leader: r.input.leader || DEFAULT_ABBREV.leader,
          eager: r.input.eager !== false,
          custom: Object.fromEntries(
            (r.input.custom ?? []).map((c) => [c.abbreviation, c.symbol]),
          ),
        }
      : prev.abbrev,
    ai: {
      polish: r.ai?.polish === true,
      propose: r.ai?.propose === true,
      ready: r.ai?.ready === true,
      why: r.ai?.why ?? "",
    },
    experience: parseExperience(r.experience),
    hoverBar: {
      tactic: parseBarList(r.hoverBar?.tactic),
      goal: parseBarList(r.hoverBar?.goal),
    },
    view: parseViewSettings(r.prefs),
    companion:
      typeof r.companion?.version === "string" && r.companion.version !== "",
  };
}

// Settings ride the extension's theme file; refetched on theme change, focus, `tick` and a change of document `uri` (the server answers per workspace folder).
function useSettings(
  rs: ReturnType<typeof useRpcSession>,
  tick: number,
  uri: string,
): Settings {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  useEffect(() => {
    let live = true;
    const fetchOnce = () => {
      void rs
        .call<{ uri: string }, ThemeColorsResponse>("ProofTree.themeColors", { uri })
        .then((r) => {
          if (!live || !r) return;
          setSettings((prev) => {
            const next = parseSettings(r, prev);
            return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
          });
        })
        .catch(() => {});
    };
    fetchOnce();
    const stopObserving = observeThemeChange(() => {
      fetchOnce();
      window.setTimeout(fetchOnce, 400);
    });
    window.addEventListener("focus", fetchOnce);
    return () => {
      live = false;
      stopObserving();
      window.removeEventListener("focus", fetchOnce);
    };
  }, [rs, tick, uri]);
  return settings;
}

export default function ProofTreeWidget(props: PanelWidgetProps) {
  const rs = useRpcSession();
  const ec = useContext(EditorContext);
  const pos = props.pos;
  useSectionOrderCss();
  const { rootRef, offset, bleed } = useFrameOffset();

  const [panelOpen, setPanelOpen] = useState(true);

  const [docRev, setDocRev] = useState(0);

  const [pollRev, setPollRev] = useState(0);
  const revTimer = useRef<number | null>(null);
  // Out-of-date imports, read off the same notification (see OUTDATED_RE);
  // null until one arrives, and then the payload's own list stands in.
  const [outdatedNote, setOutdatedNote] = useState<{ uri: string; v: boolean } | null>(null);
  useServerNotificationEffect<{ uri: string; diagnostics?: { message?: string }[] }>(
    "textDocument/publishDiagnostics",
    (params) => {
      if (params.uri !== pos.uri) return;
      setOutdatedNote({
        uri: params.uri,
        v: (params.diagnostics ?? []).some((d) => OUTDATED_RE.test(d.message ?? "")),
      });
      if (revTimer.current !== null) window.clearTimeout(revTimer.current);
      revTimer.current = window.setTimeout(() => {
        revTimer.current = null;
        setDocRev((r) => r + 1);
      }, DOC_SETTLE_MS);
    },
    [pos.uri],
  );
  useEffect(
    () => () => {
      if (revTimer.current !== null) window.clearTimeout(revTimer.current);
    },
    [],
  );

  // Lean elaborating THIS file (see FILE_PROGRESS). The initial value is the
  // last progress notification the infoview saw, where it was this file's.
  const [progress, setProgress] = useState<{ uri: string; busy: boolean } | null>(() => {
    const cur = ec.events.gotServerNotification.current as
      | [string, unknown]
      | undefined;
    if (!cur || cur[0] !== FILE_PROGRESS) return null;
    const p = cur[1] as FileProgressParams;
    return { uri: p.textDocument.uri, busy: busyOf(p) };
  });
  useServerNotificationEffect<FileProgressParams>(
    FILE_PROGRESS,
    (params) => {
      if (params.textDocument.uri !== pos.uri) return;
      const busy = busyOf(params);
      setProgress((prev) =>
        prev && prev.uri === params.textDocument.uri && prev.busy === busy
          ? prev
          : { uri: params.textDocument.uri, busy },
      );
    },
    [pos.uri],
  );

  const {
    colors: tokenColors,
    brackets: colorBrackets,
    outline: outlineOnly,
    linkTint,
    linkMarks,
    typingHoldMs,
    counterfactual,
    abbrev,
    hypMarkStyle,
    ai,
    experience,
    hoverBar,
    view: viewSettings,
    companion,
  } = useSettings(rs, docRev, pos.uri);

  const st = useAsyncPersistent<ProofTreeData>(
    () =>
      rs
        .call<{ pos: typeof pos; cf: boolean }, ProofTreeWire>(
          "ProofTree.getProofTree",
          { pos, cf: counterfactual },
        )
        .then((w) => fromRpc(w) as ProofTreeData),
    [rs, pos.uri, pos.line, pos.character, docRev, pollRev, counterfactual],
  );

  /* RESTART FILE's state for the band. BUSY while Lean elaborates the file,
  or after a click until a NEW payload resolves (the object the click saw is
  kept; any other resolved value, or a rejection, ends it — derived, so there
  is nothing to clear). OUTDATED off the last diagnostics notification, else
  the payload's own list. */
  const [restartFrom, setRestartFrom] = useState<{ v: unknown } | null>(null);
  const restartPending =
    restartFrom !== null &&
    (st.state === "loading" ||
      (st.state === "resolved" && st.value === restartFrom.v));
  const outdated =
    outdatedNote && outdatedNote.uri === pos.uri
      ? outdatedNote.v
      : st.state === "resolved" &&
        (st.value.diagnostics ?? []).some((d) => OUTDATED_RE.test(d.message));
  const restart = {
    onRestart: () => {
      setRestartFrom({ v: st.state === "resolved" ? st.value : null });
      setOutdatedNote(null);
      void ec.api.restartFile(pos.uri);
    },
    busy: restartPending || (!!progress && progress.uri === pos.uri && progress.busy),
    outdated: !restartPending && outdated,
  };

  const resolved =
    st.state === "resolved" &&
    (st.value.steps.length > 0 || st.value.openBlock !== undefined)
      ? st.value
      : null;

  const incoming = useMemo(() => {
    if (!resolved) return null;
    const proof = stableProofOf(resolved);
    // Hashed ONCE here: the signature is only ever compared (for a change)
    // and keyed on, never read, so the whole JSON is not kept or re-compared.
    return { proof, sig: sigHash(JSON.stringify(proof)) };
  }, [resolved]);
  const [stable, setStable] = useState<{
    sig: string;
    proof: Proof;
    tacticEdits: TacticEditEntry[];
    deleteSlots: TacticSlot[];
  } | null>(null);

  const candidate = useMemo(
    () =>
      resolved && incoming
        ? {
            sig: incoming.sig,

            proof: { ...incoming.proof, tacticNames: resolved.tacticNames },

            tacticEdits: resolved.tacticEdits ?? [],

            deleteSlots: resolved.deleteSlots ?? [],
          }
        : null,
    [resolved, incoming],
  );

  const expectEditRef = useRef(0);

  const lastActivityRef = useRef(0);
  const posKey = `${pos.uri}:${pos.line}:${pos.character}`;
  useEffect(() => {
    lastActivityRef.current = Date.now();
  }, [posKey]);

  const navigated =
    !!stable &&
    !!candidate &&
    candidate.proof.proofId !== stable.proof.proofId &&
    !cursorInDecl(stable.proof.declRange, pos);

  const swapPending = !!(candidate && stable && candidate.sig !== stable.sig);

  if (
    candidate &&
    (!stable || (swapPending && (typingHoldMs <= 0 || navigated)))
  ) {
    setStable(candidate);
  }

  const candidateRef = useRef<typeof candidate>(null);
  useEffect(() => {
    candidateRef.current = candidate;
  });
  const candSig = candidate?.sig ?? null;
  useEffect(() => {
    if (candSig === null || !stable) return;
    if (stable.sig === candSig) return;

    if (typingHoldMs <= 0 || navigated) return;
    const swap = () => {
      const c = candidateRef.current;
      if (c && c.sig === candSig) setStable(c);
    };
    if (Date.now() < expectEditRef.current) {
      swap();
      return;
    }
    let timer: number | null = null;
    const arm = () => {
      const wait = lastActivityRef.current + typingHoldMs - Date.now();
      if (wait <= 0) {
        swap();
        return;
      }
      timer = window.setTimeout(arm, wait);
    };
    arm();
    return () => {
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [candSig, navigated, stable, typingHoldMs]);

  const cfDraft = st.state === "resolved" ? st.value.cfDraft : undefined;

  const cfDraftCol = st.state === "resolved" ? st.value.cfDraftCol : undefined;

  const cfDraftTokens =
    st.state === "resolved" ? st.value.cfDraftTokens : undefined;
  const cfDraftInfos =
    st.state === "resolved" ? st.value.cfDraftInfos : undefined;

  useEffect(() => {
    if (!(st.state === "resolved" && st.value.cfPending)) return;
    const t = window.setTimeout(() => setPollRev((r) => r + 1), 800);
    return () => window.clearTimeout(t);
  }, [st]);

  const [interactive, setInteractive] = useState<ProofTreeData | null>(null);

  if (resolved && interactive !== resolved && !swapPending) {
    setInteractive(resolved);
  } else if (st.state === "rejected" && interactive !== null) {
    setInteractive(null);
  }

  const renderers = useMemo(
    () =>
      stable
        ? makeTaggedRenderers(stable.proof, interactive?.taggedGoals ?? [])
        : null,
    [stable, interactive],
  );

  const diagnostics: TreeDiagnostic[] = useMemo(
    () =>
      stable
        ? filterDiagnostics(
            interactive?.diagnostics ?? [],
            proofSpan(stable.proof),
          ).kept
        : [],
    [interactive, stable],
  );

  // H6 — `Try this` answers of `exact?`/`apply?`/`rw?`, read off the RAW list
  // (they are info messages, which `filterDiagnostics` drops).
  const suggestions: SearchSuggestion[] = useMemo(
    () =>
      stable
        ? searchSuggestions(interactive?.diagnostics ?? [], proofSpan(stable.proof))
        : [],
    [interactive, stable],
  );

  const fetchGlobalNames = useMemo(
    () => (query: string) =>
      rs.call<{ pos: typeof pos; query: string }, string[]>(
        "ProofTree.completionNames",
        { pos, query },
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rs, pos.uri],
  );

  // B4 — AUTOMATION TRACES, on demand. Deliberately NOT on the payload: a
  // trace costs one re-elaboration of the declaration, and a proof with ten
  // `simp`s must not pay ten of them on every cursor move. The server answers
  // for the WHOLE declaration in one pass (a `?` form behaves exactly as the
  // bare one, so every site can be rewritten together), so the first ask pays
  // for all of them and the rest are free.
  //
  // The answers are held HERE and passed to the view as a sibling, not folded
  // into `Proof`: `stableProofOf` would drop them on the next swap, and the
  // view already takes `automationTraces` as an argument with the field as
  // fallback (the `deleteSlots` rule).
  // Keyed on the DECLARATION, in state and not a ref (no ref reads during
  // render): a trace belongs to the proof it was read from, so navigating to
  // another one simply stops matching and the list falls away — no effect, no
  // reset, nothing to clear.
  // `ver` is the stable proof's text signature (a hash) at the time of the
  // ask: an edit inside the declaration changes it — `stable` swaps only after
  // the typing hold — and the effects below re-ask, while the OLD list stays
  // drawn until the new answer lands (matching is on `key` alone).
  const [traces, setTraces] = useState<{
    key: string;
    ver: string;
    list: AutomationTrace[];
  }>({ key: "", ver: "", list: [] });
  const proofKey = stable?.proof.proofId ?? "";
  const proofVer = stable?.sig ?? "";
  const shownTraces = traces.key === proofKey ? traces.list : [];
  const requestTrace = useMemo(
    () => async (at: { start: { line: number; character: number } }) => {
      const res = await rs.call<
        { pos: typeof pos; stepStart: { line: number; character: number } },
        { traces?: AutomationTrace[]; note?: string }
      >("ProofTree.getAutomationTrace", { pos, stepStart: at.start });
      const list = res?.traces ?? [];
      if (list.length === 0) return false;
      setTraces({ key: proofKey, ver: proofVer, list });
      return list.some(
        (t) =>
          t.stepStart.line === at.start.line &&
          t.stepStart.character === at.start.character,
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rs, pos.uri, pos.line, pos.character, proofKey, proofVer],
  );
  // An edit makes the held list STALE (`traceStaleVer` = the text signature
  // to re-ask at, else null). The widget does not re-ask by itself: a re-ask
  // is a whole-declaration re-elaboration, and it is only worth paying while
  // a trace is OPEN — a fact that lives in the view (`traceOpenNow`, the
  // beginner preset's auto-open included). The view asks for it through
  // `onTrace` (a request, not state), once per text version.
  const traceStaleVer =
    traces.key === proofKey && traces.list.length > 0 && traces.ver !== proofVer
      ? proofVer
      : null;

  // D4 — MATHLIB'S LINTERS, on demand. Same seam and same reason as B4's
  // traces: `ProofTree.lintDecl` re-elaborates the declaration with the style
  // linters on, which is far too much to pay on every cursor move, so it is
  // fired only when the reader turns the `lints` reading option ON and it
  // answers for the WHOLE declaration in one pass.
  //
  // Held HERE and passed to the view as a SIBLING, keyed on the declaration
  // like the traces: navigating to another proof simply stops matching and
  // the list falls away.
  const [lints, setLints] = useState<{
    key: string;
    ver: string;
    list: Lint[];
  }>({
    key: "",
    ver: "",
    list: [],
  });
  const shownLints = lints.key === proofKey ? lints.list : [];
  const requestLints = useMemo(
    () => async () => {
      const res = await rs.call<
        { pos: typeof pos },
        { lints?: Lint[]; note?: string; linters?: string[] }
      >("ProofTree.lintDecl", { pos });
      return res?.lints ?? [];
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rs, pos.uri, pos.line, pos.character],
  );
  // The reader's ASK arms the request and KEEPS it armed: turning `lints` on
  // is a standing question about whatever proof is being read, so walking to
  // the next declaration asks it again. The guard is `proofKey`, which moves
  // only when the DECLARATION does — a cursor move inside one proof costs
  // nothing, which is the whole reason these are not on the payload.
  // The preset's `lints` row is the DEFAULT; the reader's toggle overrides it
  // (the view holds the same override, so the two agree without syncing).
  const [lintsWanted, wantLints] = useOverride(
    viewSettings.lints ?? PRESETS[experience].lints,
  );
  // The requester is memoised on the cursor and so is a fresh closure on
  // every move; the effect must not be. A ref written in an effect is the
  // `toastRef` pattern — nothing reads it during render.
  const lintReqRef = useRef(requestLints);
  useEffect(() => {
    lintReqRef.current = requestLints;
  }, [requestLints]);
  useEffect(() => {
    if (
      !lintsWanted ||
      !proofKey ||
      (lints.key === proofKey && lints.ver === proofVer)
    )
      return;
    let live = true;
    // The previous list (same declaration) stays drawn until the answer
    // lands, and survives a failed re-ask; a different declaration's list
    // never does (`shownLints` matches on `key`).
    void lintReqRef.current().then(
      (list) => live && setLints({ key: proofKey, ver: proofVer, list }),
      () =>
        live &&
        setLints((l) => ({
          key: proofKey,
          ver: proofVer,
          list: l.key === proofKey ? l.list : [],
        })),
    );
    return () => {
      live = false;
    };
  }, [lintsWanted, proofKey, proofVer, lints.key, lints.ver]);

  // C4 / D6 — THE COMPANION CHANNEL, and the only place in this client that
  // knows it is a round trip at all.
  //
  // The request goes out through an RPC that writes a file the companion
  // watches; there is no route back from the extension into this session, so
  // the answer is POLLED. `setTimeout`, never rAF — a hidden webview fires no
  // frames, and this is exactly the case that would hang there. Twenty
  // seconds and then give up: the caller draws the templated line, which was
  // never wrong, and nothing retries on its own.
  const askCompanion = useMemo(
    () =>
      async <T extends { status?: string; note?: string }>(
        method: string,
        params: Record<string, unknown>,
        poll: string,
        id: string,
      ): Promise<T> => {
        await rs.call(method, { id, ...params });
        const t0 = Date.now();
        return await new Promise<T>((resolve, reject) => {
          let wait = COMPANION_POLL_MS;
          const tick = () => {
            rs.call<{ id: string }, T>(poll, { id }).then((r) => {
              if (r && r.status && r.status !== "pending") {
                if (r.status === "error")
                  reject(new Error(r.note || "The Ramify extension reported an error — check the Ramify output channel"));
                else resolve(r);
                return;
              }
              if (Date.now() - t0 > COMPANION_GIVE_UP_MS) {
                reject(new Error("The Ramify extension did not answer — check the Ramify output channel"));
                return;
              }
              wait = Math.min(wait * COMPANION_POLL_GROWTH, COMPANION_POLL_MAX_MS);
              window.setTimeout(tick, wait);
            }, reject);
          };
          window.setTimeout(tick, wait);
        });
      },
    [rs],
  );

  const askPolish = useMemo(
    () => async (lines: PolishLine[]) => {
      const res = await askCompanion<{
        status?: string;
        lines?: { nodeId: string; text: string }[];
      }>(
        "ProofTree.polishRequest",
        { proofKey, lines },
        "ProofTree.polishResult",
        companionId("plsh"),
      );
      return res.lines ?? [];
    },
    [askCompanion, proofKey],
  );

  const askPropose = useMemo(
    () =>
      async (req: {
        text: string;
        primitives: { nodeId: string; kind: string; title: string }[];
      }) =>
        await askCompanion<{
          status?: string;
          nodeId?: string;
          kind?: string;
          reason?: string;
          note?: string;
        }>(
          "ProofTree.proposeRequest",
          { proofKey, ...req },
          "ProofTree.proposeResult",
          companionId("prop"),
        ),
    [askCompanion, proofKey],
  );

  const getGoalTerms = useMemo(() => {
    const byId = new Map<string, string[]>();
    for (const { goalId, goal } of interactive?.taggedGoals ?? []) {
      const terms = taggedSubterms(goal.type);
      for (const h of goal.hyps) terms.push(...taggedSubterms(h.type));
      byId.set(goalId, terms);
    }
    return (goalId: string): string[] => byId.get(goalId) ?? [];
  }, [interactive]);

  const [relayError, setRelayError] = useState<string | null>(null);
  const callCompanion = (
    action: string,
    p: ProofStepPosition,
    annotations: GoalAnnotation[] = [],
  ) => {
    // Every action here is answered by the companion's file watcher. Callers
    // are gated at the prop boundary (`ifCompanion`) or by `companion` itself:
    // with none installed the RPC would write a file nobody reads.
    rs.call("ProofTree.popoutEdit", {
      uri: pos.uri,
      start: p.start,
      stop: p.stop,
      action,
      annotations,
    }).then(
      () => setRelayError(null),
      (e: unknown) => {
        console.error(`[proof-tree] ${action} RPC failed:`, e);
        const msg = mapRpcError(e).message;
        // A RESTART (the band's Restart File) retires the RPC session; the
        // relay's housekeeping calls (a hover's `preview-clear`) that land
        // on the old one say so, and the reader can do nothing about it —
        // the infoview reconnects by itself (measured live 2026-10-05: a
        // red "preview-clear failed: RpcNeedsReconnect" banner after every
        // restart).
        if (/RpcNeedsReconnect/.test(msg)) return;
        setRelayError(`${action} failed: ${msg}`);
      },
    );
  };

  const editByStart = useMemo(
    () =>
      new Map(
        (stable?.tacticEdits ?? []).map((e): [string, TacticEditEntry] => [
          `${(e.stepStart ?? e.start).line}:${(e.stepStart ?? e.start).character}`,
          e,
        ]),
      ),
    [stable],
  );
  // Memoised on `editByStart` because D1's `rewrites` pass takes it as a memo
  // dependency: a fresh closure every render would recompute both proposals
  // for every node on every render.
  const getTacticEdit = useMemo(
    () => (p: ProofStepPosition) => {
      const e = editByStart.get(`${p.start.line}:${p.start.character}`);
      return e
        ? {
            pos: { start: e.start, stop: e.stop },
            text: e.text,
            indent: e.tacticIndent,
          }
        : null;
    },
    [editByStart],
  );

  const infoAt = useMemo(
    () =>
      new Map(
        (interactive?.tokenInfos ?? []).map((i): [string, TacticTokenInfo] => [
          `${i.start.line}:${i.start.character}`,
          i,
        ]),
      ),
    [interactive],
  );

  const renderTaggedTactic = useMemo(
    () =>
      makeTacticRenderer(
        (p) => editByStart.get(`${p.start.line}:${p.start.character}`),
        infoAt,
        colorBrackets,
      ),
    [editByStart, infoAt, colorBrackets],
  );

  const renderCfDraft = useMemo(() => {
    const toks = cfDraftTokens;
    if (!toks || toks.length === 0) return undefined;
    const infos = new Map<string, TacticTokenInfo>();
    for (const i of cfDraftInfos ?? [])
      infos.set(`${i.start.line}:${i.start.character}`, i);
    return (draft: string, line: number, col: number) =>
      renderTacticTokens(
        draft,
        { line, character: col },
        toks,
        draft,
        [draft],
        infos,
        undefined,
        colorBrackets,
      );
  }, [cfDraftTokens, cfDraftInfos, colorBrackets]);

  const declHeader = stable?.proof.declHeader ?? "";
  const declHeaderStart = stable?.proof.declHeaderStart;
  const renderDeclHeader = useMemo(() => {
    const toks = stable?.proof.declHeaderTokens;
    const start = stable?.proof.declHeaderStart;
    const text = stable?.proof.declHeader ?? "";
    if (!toks || toks.length === 0 || !start || text === "") return undefined;

    return (lines: string[], label?: string, elision?: Elision) =>
      renderTacticTokens(
        text,
        start,
        toks,
        label ?? text,
        lines,
        infoAt,
        elision,
        colorBrackets,
      );
  }, [stable, infoAt, colorBrackets]);

  const expectOwnEdit = () => {
    expectEditRef.current = Date.now() + EXPECT_EDIT_WINDOW_MS;
  };

  const applyDocEdit = (
    start: { line: number; character: number },
    end: { line: number; character: number },
    newText: string,
  ) => {
    expectOwnEdit();
    ec.api
      .applyEdit({
        changes: { [pos.uri]: [{ range: { start, end }, newText }] },
      })
      .catch((e: unknown) => {
        console.error("[proof-tree] applyEdit failed:", e);
        setRelayError(`edit failed: ${mapRpcError(e).message}`);
      });
  };

  const editTactic = (p: ProofStepPosition, newText: string) =>
    applyDocEdit(p.start, p.stop, newText);

  const addTactic = (
    spec: AddSpec,
    text: string,
    slots?: { lhs: TextSlot; rhs: TextSlot },
  ): AddResult => {
    const at2 = (p: { line: number; character: number }) =>
      editByStart.get(`${p.line}:${p.character}`);

    const calc = calcEdit(spec, text);
    if (calc) {
      applyDocEdit(calc.range.start, calc.range.end, calc.newText);

      const to = (s: TextSlot) =>
        offsetToPosition(calc.range.start, calc.newText, s.at, s.len);
      return {
        fill: calc.fillNth
          ? fillRange(calc.range.start, calc.newText, calc.fillNth)
          : null,
        stages: calc.stages
          ? { lhs: to(calc.stages.lhs), rhs: to(calc.stages.rhs) }
          : undefined,
      };
    }
    const e = at2(spec.after.start);
    const stop = e?.stop ?? spec.after.stop;
    const at = { line: stop.line, character: 1e5 };

    const cols = at2(spec.producer.start)?.tacticIndent ?? spec.indent;
    const indent = " ".repeat(cols);
    const prefix =
      spec.kind === "bullet"
        ? "· "
        : spec.kind === "case"
          ? `| ${spec.caseName ?? "_"} => `
          : "";

    const inner = " ".repeat(indent.length + prefix.length + 2);
    const body = text
      .split("\n")
      .map((l, i) => (i === 0 ? indent + prefix + l : inner + l))
      .join("\n");
    const newText = "\n" + body;
    applyDocEdit(at, at, newText);

    const start = { line: at.line, character: 0 };

    const lead = 1 + indent.length + prefix.length;
    const to = (s: TextSlot) =>
      offsetToPosition(start, newText, s.at + lead, s.len);
    return {
      fill: text === "sorry" ? null : fillRange(start, newText, 1),
      stages: slots ? { lhs: to(slots.lhs), rhs: to(slots.rhs) } : undefined,
    };
  };

  // D1 — VERIFY, THEN OFFER. The candidate edits go to the server, which
  // splices them into a COPY of the file's text and re-elaborates the one
  // declaration through the same seam the counterfactual uses; nothing is
  // written by this call. The client shows the verdict in a pill and writes
  // only what came back `benign`.
  const checkRewrite = useMemo(
    () => async (edits: RewriteEdit[]) => {
      const res = await rs.call<
        { pos: typeof pos; edits: RewriteEdit[] },
        {
          verdict?: string;
          ok?: boolean;
          message?: string;
          steps?: number;
          before?: number;
        }
      >("ProofTree.checkRewrite", {
        pos,
        edits: edits.map((e) => ({
          start: e.range.start,
          stop: e.range.end,
          newText: e.newText,
        })) as never,
      });
      return {
        verdict: res?.verdict ?? "structural",
        ok: !!res?.ok,
        message: res?.message,
        steps: res?.steps ?? 0,
        before: res?.before ?? 0,
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rs, pos.uri, pos.line, pos.character],
  );

  // D2a — ASK WHETHER ONE TACTIC CLOSES A RUN. The client hands over the
  // run's first and last step; the server looks the extent up in the payload's
  // own slots, splices each candidate in turn and re-elaborates. At most nine
  // elaborations, only on a click, cached per run — and, like `checkRewrite`,
  // nothing is written by the call.
  const tryClose = useMemo(
    () => async (
      from: { line: number; character: number },
      to: { line: number; character: number },
    ) => {
      const res = await rs.call<
        {
          pos: typeof pos;
          from: { line: number; character: number };
          to: { line: number; character: number };
        },
        {
          tactic?: string;
          verdict?: string;
          message?: string;
          tried?: string[];
          before?: number;
          steps?: number;
        }
      >("ProofTree.tryClose", { pos, from, to });
      return {
        tactic: res?.tactic,
        verdict: res?.verdict ?? "structural",
        message: res?.message,
        tried: res?.tried,
        before: res?.before,
        steps: res?.steps,
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rs, pos.uri, pos.line, pos.character],
  );

  const applyRewrite = (
    edits: RewriteEdit[],
    renameAt?: { line: number; character: number },
  ) => {
    expectOwnEdit();
    void ec.api
      .applyEdit({
        changes: {
          [pos.uri]: edits.map((e) => ({
            range: { start: e.range.start, end: e.range.end },
            newText: e.newText,
          })),
        },
      })
      .then(
        // D1 extract → RENAME FOLLOW-UP (2026-09-17): the hoisted `have` is
        // named `this`, and the companion opens VS Code's own Rename Symbol on
        // that binder so the author types the name. Best-effort: only after
        // the write resolved, never a condition of it, and the companion
        // itself waits until the text and Lean's rename both answer for it.
        () => {
          if (!renameAt || !companion) return;
          callCompanion("rename", {
            start: renameAt,
            stop: { line: renameAt.line, character: renameAt.character + "this".length },
          });
        },
        (e: unknown) => {
          console.error("[proof-tree] rewrite applyEdit failed:", e);
          setRelayError(`edit failed: ${mapRpcError(e).message}`);
        },
      );
  };

  const deleteTactic = (spec: DeleteSpec) => {
    const e = deleteEdit(spec, stable?.deleteSlots ?? []);
    if (!e) return;
    applyDocEdit(e.range.start, e.range.end, e.newText);
  };

  const previewRange = (r: ProofStepPosition | null) => {
    if (r) callCompanion("preview", r);
    else callCompanion("preview-clear", { start: ORIGIN, stop: ORIGIN });
  };

  const undo = (redo: boolean) => {
    expectOwnEdit();
    callCompanion(redo ? "redo" : "undo", { start: ORIGIN, stop: ORIGIN });
  };

  const hoverTimer = useRef<number | null>(null);
  const highlighted = useRef(false);
  const hoverTactic = (p: ProofStepPosition | null) => {
    if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
    if (p === null) {
      if (highlighted.current) {
        highlighted.current = false;
        callCompanion("clear", { start: ORIGIN, stop: ORIGIN });
      }
      return;
    }
    hoverTimer.current = window.setTimeout(() => {
      hoverTimer.current = null;
      highlighted.current = true;

      callCompanion("highlight", getTacticEdit(p)?.pos ?? p);
    }, HOVER_DWELL_MS);
  };

  useEffect(
    () => () => {
      if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current);
    },
    [],
  );

  const lensGoals = useMemo(() => {
    if (!stable) return [];

    // The lens annotates ONE goal per source line, so a step that is not a
    // line of tactic script must not speak there: a failed/skipped
    // reconstruction, and a SUBTERM — several of which share the line of the
    // `exact` that supplied them and would otherwise overwrite its reading
    // with the last component's. Part B's `term` steps ARE the script (a
    // term-mode proof has no other), and so are a `do` block's elements, so
    // they stay.
    const recovered = new Set(
      (stable.proof.recovered ?? [])
        .filter((r) => r.kind !== "term" && r.kind !== "do")
        .map((r) => `${r.start.line}:${r.start.character}`),
    );
    const key = (p: { line: number; character: number }) =>
      `${p.line}:${p.character}`;
    // …and the goals those steps hang off are grafts, not what the tactic
    // left: strip them from the host's `spawnedGoals` too, or a closing
    // `exact` reads as leaving four goals open.
    const grafted = new Set(
      stable.proof.steps
        .filter((s) => recovered.has(key(s.position.start)))
        .map((s) => s.goalBefore.id),
    );
    const proof = recovered.size
      ? {
          ...stable.proof,
          steps: stable.proof.steps
            .filter((s) => !recovered.has(key(s.position.start)))
            .map((s) =>
              s.spawnedGoals.some((g) => grafted.has(g.id))
                ? {
                    ...s,
                    spawnedGoals: s.spawnedGoals.filter(
                      (g) => !grafted.has(g.id),
                    ),
                  }
                : s,
            ),
        }
      : stable.proof;
    return goalAnnotations(
      proof,
      (start) => editByStart.get(`${start.line}:${start.character}`)?.stop,
    );
  }, [stable, editByStart]);

  const lensOpened = useRef(false);

  // With the companion: its reveal (which also feeds an open lens). Without:
  // the infoview's own `revealPosition`, which the host editor answers — the
  // caret at the step's start, as the companion's does.
  const reveal = (p: ProofStepPosition) => {
    const at = getTacticEdit(p)?.pos ?? p;
    if (companion) callCompanion("reveal", at, lensGoals);
    else
      void ec
        .revealPosition({ uri: pos.uri, ...at.start })
        .catch((e: unknown) =>
          console.error("[proof-tree] revealPosition failed:", e),
        );
  };

  // A `⋯`-menu PIN: the view has already applied it for the session; this
  // asks the companion to write `ramify.hoverBar.<kind>` so it persists. One
  // way, best-effort — without a companion the pin still holds until the
  // widget reloads.
  const setHoverBar = (kind: BarKind, ids: MoveId[]) => {
    rs.call("ProofTree.popoutEdit", {
      uri: pos.uri,
      start: ORIGIN,
      stop: ORIGIN,
      action: "hoverbar",
      setting: kind,
      values: ids,
    }).catch((e: unknown) =>
      console.error("[proof-tree] hoverbar RPC failed:", e),
    );
  };

  // A band / panel change (batch 5): the view has already applied it for the
  // session; this asks the companion to write `ramify.<key>` (allow-listed
  // and validated there), through the pin's own file. One way, best-effort.
  const setSetting = (id: SettingId, value: string | number | boolean) => {
    rs.call("ProofTree.popoutEdit", {
      uri: pos.uri,
      start: ORIGIN,
      stop: ORIGIN,
      action: "setting",
      setting: SETTING_KEY[id],
      value,
    }).catch((e: unknown) =>
      console.error("[proof-tree] setting RPC failed:", e),
    );
  };

  const popoutEdit = (p: ProofStepPosition) => {
    lensOpened.current = true;
    callCompanion("popout", p, lensGoals);
  };

  useEffect(() => {
    if (!lensOpened.current || lensGoals.length === 0) return;
    callCompanion("annotate", { start: ORIGIN, stop: ORIGIN }, lensGoals);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lensGoals]);

  // THE ONE GATE on everything only the companion answers (the lens, the undo
  // relay, the hover highlight, the range previews, the pin and setting write-backs): its
  // handlers reach the view only where it is there, and the view omits each
  // feature by the handler's absence.
  const companionProps = companion
    ? {
        onPopoutEdit: popoutEdit,
        onHoverTactic: hoverTactic,
        onPreviewRange: previewRange,
        onUndo: undo,
        onHoverBarChange: setHoverBar,
        onSettingChange: setSetting,
      }
    : {};

  const body = !stable ? (
    <div
      role="status"
      style={{
        fontFamily: CHROME_FONT,
        fontSize: CHROME_TEXT,
        color: CHROME_INK,
        padding: 4,
      }}
      {...chromeScopeProps()}
    >
      {st.state === "rejected"
        ? `Proof tree error: ${mapRpcError(st.error).message} — try Restart File`
        : st.state === "resolved"
          ? "No proof tree here — place the cursor inside a tactic proof"
          : "Loading proof tree…"}
    </div>
  ) : (
    <div
      ref={rootRef}
      style={{ marginLeft: -bleed.left, marginRight: -bleed.right }}
    >

      {relayError && (
        <div
          onClick={() => setRelayError(null)}
          title="Click to dismiss"
          {...chromeScopeProps()}
          style={{
            fontFamily: CHROME_FONT,
            fontSize: CHROME_TEXT_SM,
            padding: "2px 6px",
            cursor: "pointer",
            // Foreground ink, not errorForeground: on themes whose validation
            // background is an opaque pink the two were the same colour.
            color: CHROME_INK,
            background: chromeSurface(DIAG_WASH[1]),
            overflowWrap: "anywhere",
            border: `1px solid ${DIAG_EDGE[1]}`,
            borderRadius: CHROME_RADIUS,
          }}
        >
          Ramify: {relayError}
        </div>
      )}
      <WidgetBoundary resetKey={proofKey}>
      <ProofTreeView
        proof={stable.proof}
        onReveal={reveal}
        closedMarks
        getTacticEdit={getTacticEdit}
        onEditTactic={editTactic}
        getGoalTerms={getGoalTerms}
        fetchGlobalNames={fetchGlobalNames}
        tokenColors={tokenColors}
        outline={outlineOnly}
        hypMarkStyle={hypMarkStyle}
        linkTint={linkTint}
        linkMarks={linkMarks}
        abbrev={abbrev}
        {...companionProps}
        highlightPos={{ line: pos.line, character: pos.character }}
        declHeader={declHeader}
        declHeaderStart={declHeaderStart}
        declHeaderNameStop={stable?.proof.declHeaderNameStop}
        declHeaderSigStop={stable?.proof.declHeaderSigStop}
        declHeaderBodyStop={stable?.proof.declHeaderBodyStop}
        renderDeclHeader={renderDeclHeader}
        onRevealHeader={
          declHeaderStart
            ? () =>
                reveal({
                  start: declHeaderStart,
                  stop: declHeaderStart,
                })
            : undefined
        }
        cfStub={
          stable?.proof.cfLine != null
            ? {
                line: stable.proof.cfLine,

                pos: stable.proof.cfStubPos,
                draft: cfDraft ?? "",

                col: cfDraftCol,
                render: renderCfDraft,
              }
            : null
        }

        height={`max(${MIN_FRAME_PX}px, calc(100vh - ${offset}px))`}
        renderTaggedGoal={renderers?.renderTaggedGoal}
        renderTaggedHyps={renderers?.renderTaggedHyps}
        renderTaggedTactic={renderTaggedTactic}
        onAddTactic={addTactic}
        deleteSlots={stable?.deleteSlots}
        automationTraces={shownTraces}
        onTrace={requestTrace}
        automationTracesStaleVer={traceStaleVer}
        onDeleteTactic={deleteTactic}
        onCheckRewrite={checkRewrite}
        onTryClose={tryClose}
        onApplyRewrite={applyRewrite}
        diagnostics={diagnostics}
        searchSuggestions={suggestions}
        lints={shownLints}
        onLints={wantLints}
        onPolish={askPolish}
        polishReady={ai.ready}
        polishDefault={ai.polish}
        onPropose={askPropose}
        proposeReady={ai.ready && ai.propose}
        experience={experience}
        hoverBar={hoverBar}
        settings={viewSettings}
        restart={restart}
        leftInset={bleed.left}
      />
      </WidgetBoundary>
    </div>
  );

  return (
    <div data-ptw-root style={{ marginTop: "0.25rem" }}>
      <details
        open={panelOpen}

        onToggle={(e) => setPanelOpen(e.currentTarget.open)}
      >
        <summary className="mv2 pointer">Proof tree</summary>
        {body}
      </details>
    </div>
  );
}
