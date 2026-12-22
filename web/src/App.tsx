import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import {
  parseNdjson,
  stableProofOf,
  type Proof,
  type ProofRecord,
} from "./paperproof";
import type { Lint } from "./lints";
import type { TreeDiagnostic } from "./diagnostics";
import { parseExperience } from "./experience";
import {
  parseViewSettings,
  parseSettingsQuery,
  SETTING_KEY,
  type SettingId,
  type ViewSettings,
} from "./viewSettings";
import { parseBarList, type BarKind, type MoveId } from "./moves";
import type { PolishLine } from "./narrate";
import { proofTitle } from "./proofToTree";
import ProofTreeView from "./ProofTreeView";
import { WidgetBoundary } from "./errorBoundary";
import { DIM_OPACITY, FLOATER_CHROME, Z } from "./theme";

function CfReplay({
  line,
  character,
  set,
}: {
  line: number;
  character: number;
  set: string;
}) {
  const [payloads, setPayloads] = useState<Record<string, unknown>[] | null>(
    null,
  );
  const [idx, setIdx] = useState(0);
  useEffect(() => {
    const names =
      set === "payload"
        ? ["baseline", "broken-0", "cf"]
        : ["baseline", "broken", "cf"];
    void Promise.all(
      names.map((n) =>
        fetch(`${import.meta.env.BASE_URL}${set}-${n}.json`).then((r) =>
          r.json(),
        ),
      ),
    ).then(setPayloads);
  }, [set]);
  const [pos, setPos] = useState({ line, character });
  useEffect(() => {
    const w = window as unknown as {
      __cfStep?: (i: number) => void;
      __cfPos?: (line: number, character: number) => void;
    };
    w.__cfStep = (i) => setIdx(i);
    w.__cfPos = (l, c) => setPos({ line: l, character: c });
  }, []);
  if (!payloads) return <div>loading replay…</div>;
  const p = payloads[idx] as unknown as Proof;

  const proof = stableProofOf(p);
  return (
    <WidgetBoundary resetKey={String(idx)}>
    <ProofTreeView
      hypMarkStyle={HYP_MARK_STUB}
      proof={proof}
      highlightPos={pos}
      cfStub={
        p.cfLine != null
          ? {
              line: p.cfLine,
              pos: p.cfStubPos,

              draft: (p as { cfDraft?: string }).cfDraft ?? "…typing…",
              col: (p as { cfDraftCol?: number }).cfDraftCol,
            }
          : null
      }

      onEditTactic={(pos, text) => {
        record("__edits", { pos, text });
      }}
    />
    </WidgetBoundary>
  );
}

const QUERY = new URLSearchParams(location.search);
const SAMPLE_URL = `${import.meta.env.BASE_URL}${
  QUERY.get("ndjson") ?? "sample.ndjson"
}`;
const REPLAY_AT = QUERY.get("cf-replay");
const STUB_EDIT = QUERY.has("stub-edit");

const NO_LEDGER = QUERY.has("no-ledger");

/** `?no-extension` — draw the view as it is with no Ramify extension: the
 lens, the undo relay and the hover highlight are absent (they are stubbed and
 recorded in `window.__lens`/`__undos`/`__extension` otherwise, under
 `?stub-edit`). */
const NO_EXTENSION = QUERY.has("no-extension");

/** Append `v` to the harness's record `window[name]` — what a stubbed hook was
 asked, for a probe or a screenshot session to read back. */
const record = (name: string, v: unknown) => {
  const w = window as unknown as Record<string, unknown[] | undefined>;
  w[name] = [...(w[name] ?? []), v];
};

/** `ramify.experience` without a companion: `?experience=beginner|intermediate|expert`
 (experience.ts). Absent or unknown, intermediate — the setting's default. */
const EXPERIENCE = parseExperience(QUERY.get("experience"));

/** `ramify.hoverBar.tactic` / `.goal` without a companion:
 `?hoverbar-tactic=source,trace,delete` (moves.ts ids, comma-separated; an
 empty value is a bar of `⋯` alone). Absent, the preset's list. A pin in the
 `⋯` menu records `{kind, ids}` in `window.__hoverBar`, where the widget would
 ask the companion to write the setting. */
const HOVER_BAR = {
  tactic: parseBarList(QUERY.get("hoverbar-tactic")),
  goal: parseBarList(QUERY.get("hoverbar-goal")),
};
const recordHoverBar = (kind: BarKind, ids: MoveId[]) =>
  record("__hoverBar", { kind, ids });

/** The settings behind the band (viewSettings.ts) without a companion:
 `?settings=layout:wide,context:all,brief:true,width:44` — the theme file's
 `prefs`, in the setting's own words. A band / panel change records
 `{key, value}` in `window.__settings` where the widget would ask the
 companion to write `ramify.<key>`, and is ECHOED back as the new setting, as
 the companion's write would come back through the theme file — so the
 harness shows the override collapsing into the setting. `?no-extension`:
 neither (session only, as the view is without a companion). */
const SETTINGS_STUB = parseSettingsQuery(QUERY.get("settings"));
const CF_STUB = (() => {
  const v = QUERY.get("cf-stub");
  if (v === null) return null;
  const [line, ...rest] = v.split(":");
  return { line: Number(line), draft: rest.join(":") };
})();

const CURSOR_STUB = (() => {
  const v = QUERY.get("cursor");
  if (v === null) return null;
  const [l, c] = v.split(":");
  return { line: Number(l) || 0, character: Number(c) || 0 };
})();

/** `?trace-stub` — B4 without a server. The harness has no RPC, so `onTrace`
 answers YES for every automation step and the view finds the trace in
 `proof.automationTraces` (`gen.sh --traces`). Without it the affordance is
 offered only where the corpus already carries a trace, which is what a reader
 of an untraced NDJSON should see. */
const TRACE_STUB = QUERY.has("trace-stub");

/** `?lint-stub` — D4 without a server. `ProofTree.lintDecl` re-elaborates the
 declaration with Mathlib's style linters on, and the harness has no server at
 all, so the `lints` reading option would have nothing to draw. This
 SYNTHESISES two lints from the record's own slot table — one shaped like
 `linter.style.cdot` (a one-token rewrite at the linter's own range) and one
 like `linter.unusedTactic` (the delete gesture's extent) — so the ribbon, the
 `<title>`, the bar's pager and the `✎` proposal can be seen and screenshotted
 offline. They are FICTIONS about the text they point at, and where the NDJSON
 carries real lints (`gen.sh --lint`) those win instead. */
const LINT_STUB = QUERY.has("lint-stub");

/** `?polish-stub` — C4 without a companion and without a key. The real path
 is widget → RPC → `polish-request.json` → the companion's API call →
 `polish-response.json` → a poll RPC, none of which exists here, so this
 FABRICATES the rewrite the model is asked for: the same sentence with its
 first letter raised and a full stop on the end. That is enough to see the
 `≈` strip, its wrap and its 2-line clamp, and to screenshot the path. The
 lines it was handed land in `window.__polish` so a probe can read them. */
const POLISH_STUB = QUERY.has("polish-stub");

/** `?propose-stub` — D6's hook without an agent. Picks the FIRST primitive the
 view offered (they arrive in DFS order, so that is the earliest move in the
 proof) and gives a reason naming it. The point is the plumbing: a choice
 among offered primitives, never free text. */
const PROPOSE_STUB = QUERY.has("propose-stub");

function stubLints(proof: Proof): Lint[] {
  // Only slots in a block of more than one tactic: deleting the sole tactic of
  // a block is not a fix (`lints.ts` declines it), and the stub should show
  // what the real thing shows.
  const usable = (proof.deleteSlots ?? []).filter((s) => s.count > 1);
  const out: Lint[] = [];
  const first = usable[0];
  if (first)
    out.push({
      start: first.start,
      stop: {
        line: first.start.line,
        character: first.start.character + 1,
      },
      linter: "linter.style.cdot",
      message: "Please, use `·` (typed as \\.) instead of `.` as 'cdot'.",
    });
  const last = usable[usable.length - 1];
  if (last && last !== first)
    out.push({
      start: last.start,
      stop: last.stop,
      linter: "linter.unusedTactic",
      message: "this tactic does nothing",
    });
  return out;
}

/** `?diag-stub=ewl` — DIAGNOSTICS without a server (2026-09-24). The harness
 has no `publishDiagnostics`, so the ribbon, the bar's count item and the
 message strip over the card had nothing to draw offline. One letter per
 diagnostic, placed on the proof's steps in order: `e` an error (its first
 line long enough to wrap the strip), `w` a warning (Lean's `declaration uses
 sorry`), `l` a lint shaped like Mathlib's `style.longLine` — the report
 that retired the truncated pager. FICTIONS about the steps they sit on. */
const DIAG_STUB = QUERY.get("diag-stub");

const STUB_MESSAGES = {
  e: "The rfl tactic failed. Possible reasons: the goal is not a reflexive relation (neither `=` nor a relation with a @[refl] lemma), or its two sides are not definitionally equal\nn : ℕ\n⊢ n + 0 = 0 + n",
  w: "declaration uses `sorry`",
  l: "This line exceeds the 100 character limit, please shorten your line! (linter: style.longLine)",
} as const;

function stubDiagnostics(proof: Proof, spec: string): TreeDiagnostic[] {
  const steps = proof.steps.filter((s) => s.position);
  return [...spec].flatMap((ch, i) => {
    if (ch !== "e" && ch !== "w" && ch !== "l") return [];
    const step = steps[Math.min(i + 1, steps.length - 1)];
    if (!step?.position) return [];
    const range = { start: step.position.start, stop: step.position.stop };
    const severity = ch === "e" ? 1 : ch === "w" ? 2 : 3;
    return [
      {
        severity,
        range,
        fullRange: range,
        message: STUB_MESSAGES[ch],
        ...(ch === "l" ? { linter: "linter.style.longLine" } : {}),
      } satisfies TreeDiagnostic,
    ];
  });
}

const HYP_MARK_STUB =
  QUERY.get("hypmark") === "underline" ? ("underline" as const) : undefined;

/** See the effect in `App` that installs this. Everything is DOM-derived. */
function installDriver() {
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const gs = () => [...document.querySelectorAll<HTMLElement>("[data-node]")];
  // One entry per drawn LINE. The words are HTML (one `<div>` per line in the
  // context block, the label and the comment strip); what is still SVG text
  // (the case badge, `+N`) is one entry per `<tspan>`, or per `<text>`.
  const textsOf = (g: Element) => [
    ...[
      ...g.querySelectorAll(
        "[data-ptw-hyps] > div, [data-ptw-label] > div > div, [data-ptw-strip] > div",
      ),
    ].map((d) => d.textContent ?? ""),
    ...[...g.querySelectorAll("text")].flatMap((t) => {
      const spans = [...t.querySelectorAll("tspan")];
      return spans.length
        ? spans.map((s) => s.textContent ?? "")
        : [t.textContent ?? ""];
    }),
  ];
  type Node = { id: string; texts: string[]; goal: boolean; brk: boolean };
  const node = (g: Element): Node => {
    const id = g.getAttribute("data-node") ?? "";
    const texts = textsOf(g);
    return {
      id,
      texts,
      goal: texts.some((t) => t.startsWith("⊢")),
      brk: id.startsWith("elide-") || id.startsWith("combine:"),
    };
  };
  const nodes = () => gs().map(node);
  const el = (id: string) =>
    document.querySelector<HTMLElement>(`[data-node="${id}"]`);
  const fire = (
    target: Element | null,
    type: string,
    mods: { alt?: boolean; meta?: boolean; shift?: boolean } = {},
  ) =>
    !!target &&
    target.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        altKey: !!mods.alt,
        metaKey: !!mods.meta,
        shiftKey: !!mods.shift,
      }),
    );
  const api = {
    wait,
    nodes,
    count: () => gs().length,
    ids: () => gs().map((g) => g.getAttribute("data-node") ?? ""),
    /** Nodes whose drawn text contains `s` (or that satisfy a predicate). */
    find: (s: string | ((n: Node) => boolean)) =>
      nodes().filter((n) =>
        typeof s === "string" ? n.texts.some((t) => t.includes(s)) : s(n),
      ),
    /** The goal listing hyp `has` (by name prefix) and not `hasNot`. */
    goalWithHyp: (has: string, hasNot?: string) =>
      nodes().find(
        (n) =>
          n.goal &&
          n.texts.some((t) => t.startsWith(`${has} :`)) &&
          !(hasNot && n.texts.some((t) => t.startsWith(`${hasNot} :`))),
      ) ?? null,
    breaks: () => nodes().filter((n) => n.brk),
    /** Click a node (goal fold/skip, ghost restore, …); `alt`/`meta` mods. */
    click: async (id: string, mods?: { alt?: boolean; meta?: boolean }) => {
      const ok = fire(el(id), "click", mods);
      await wait(400);
      return ok ? gs().length : -1;
    },
    dblclick: async (id: string) => {
      fire(el(id), "dblclick");
      await wait(400);
      return gs().length;
    },
    /** Click a button by the start of its tooltip text — `aria-label`, which
     is where the in-page tip reads it (rail, bar), else `title`. */
    button: async (titlePrefix: string, mods?: { alt?: boolean }) => {
      const b = [...document.querySelectorAll("button")].find((x) =>
        (x.getAttribute("aria-label") ?? x.getAttribute("title") ?? "").startsWith(
          titlePrefix,
        ),
      );
      const ok = fire(b ?? null, "click", mods);
      await wait(500);
      return ok ? gs().length : -1;
    },
    /** Switch the picker to record `i` (an index into sample.ndjson). */
    select: async (i: number) => {
      const sel = document.querySelector<HTMLSelectElement>("#proof-picker");
      if (!sel) return -1;
      sel.value = sel.options[i].value;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      await wait(900);
      return gs().length;
    },
    /** Record index whose picker label contains `s`. */
    which: (s: string) => {
      const sel = document.querySelector<HTMLSelectElement>("#proof-picker");
      return sel ? [...sel.options].findIndex((o) => (o.textContent ?? "").includes(s)) : -1;
    },
    background: async () => {
      const root = document.querySelector("[data-ptw-theme]");
      fire(root, "click");
      await wait(300);
      return gs().length;
    },
    key: async (key: string) => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      await wait(300);
      return gs().length;
    },
  };
  (window as unknown as { __ptw: typeof api }).__ptw = api;
}

function ProofHarness() {
  const [records, setRecords] = useState<ProofRecord[] | null>(null);
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const [cursor, setCursor] = useState(CURSOR_STUB);
  const restartStub = useRestartStub();
  const bled = useBleedStub();
  const [settingsEcho, setSettingsEcho] = useState<ViewSettings>(SETTINGS_STUB);
  const recordSetting = (id: SettingId, value: string | number | boolean) => {
    record("__settings", { key: `ramify.${SETTING_KEY[id]}`, value });
    setSettingsEcho((prev) => ({
      ...prev,
      ...parseViewSettings({ [id]: value }),
    }));
  };
  // The harness DRIVER: `window.__ptw`, a small DOM-level API so a probe run
  // through the browser tools can select a proof, find a node by what it
  // shows, click it (with modifiers) and count what is drawn — in one
  // expression instead of a hand-rolled querySelector each time. It knows
  // nothing about the view's internals (ids come off `[data-node]`, text off
  // the `<text>` elements, buttons off their titles), which is the point: it
  // measures what a reader sees. Installed once, standalone app only.
  useEffect(() => {
    installDriver();
  }, []);
  useEffect(() => {
    if (CURSOR_STUB === null) return;
    const w = window as unknown as {
      __cursor?: (line: number, character: number) => void;
    };
    w.__cursor = (line, character) => setCursor({ line, character });
  }, []);

  useEffect(() => {
    fetch(SAMPLE_URL)
      .then((r) => r.text())
      .then((text) => {
        const recs = parseNdjson(text);
        if (recs.length === 0) throw new Error("no proofs in sample");
        setRecords(recs);
      })
      .catch((e) => setError(String(e)));
  }, []);

  const proof = records?.[selected]?.data.proof ?? null;

  if (REPLAY_AT !== null) {
    const [l, c, set] = REPLAY_AT.split(":");
    return (
      <CfReplay
        line={Number(l) || 0}
        character={Number(c) || 0}
        set={set || "payload"}
      />
    );
  }

  if (error || !records) {
    return (
      <div
        style={{
          position: "fixed",
          top: 48,
          left: 12,
          zIndex: Z.chrome,
          fontFamily: "monospace",
          fontSize: 13,
          color: error ? "#c53030" : "#666",
        }}
      >
        {error ? `Failed to load proofs: ${error}` : "Loading…"}
      </div>
    );
  }

  return (
    <BleedBox bled={bled}>
    <WidgetBoundary resetKey={String(selected)}>
    <ProofTreeView
      hypMarkStyle={HYP_MARK_STUB}
      proof={proof!}
      ledger={!NO_LEDGER}
      experience={EXPERIENCE}
      hoverBar={HOVER_BAR}
      onHoverBarChange={recordHoverBar}
      settings={settingsEcho}
      {...(NO_EXTENSION ? {} : { onSettingChange: recordSetting })}

      {...(STUB_EDIT
        ? {
            deleteSlots: proof!.deleteSlots,
            // The step's OWN text, not a placeholder: the widget's real
            // `tacticEdits` hand back verbatim source, so a stub that answers
            // a constant makes every geometry measurement in the harness
            // (overlay width against box width, first glyph against first
            // glyph) a measurement of the stub instead of the editor.
            getTacticEdit: (p: {
              start: { line: number; character: number };
            }) => {
              // The TIGHT range, taken from `deleteSlots` — the widget's real
              // `tacticEdits` are tight, and a step's own `position` runs to
              // the next tactic through the trailing trivia. D1's rewrites
              // check the text against the range it claims before they cut
              // anything out of it, so a trivia-inclusive stop here would
              // decline every rewrite in the harness.
              const slot = (proof!.deleteSlots ?? []).find(
                (s) =>
                  s.start.line === p.start.line &&
                  s.start.character === p.start.character,
              );
              return {
                pos: (slot
                  ? { start: slot.start, stop: slot.stop }
                  : p) as never,
                text:
                  proof!.steps.find(
                    (st) =>
                      st.position?.start.line === p.start.line &&
                      st.position?.start.character === p.start.character,
                  )?.tacticString ?? "«stub tactic»",
                indent: p.start.character,
              };
            },
            onEditTactic: (
              pos: unknown,
              text: string,
            ) => {
              record("__edits", { pos, text });
            },

            onDeleteTactic: (spec: unknown) => {
              record("__deletes", spec);
            },

            // D1 — the WRITE is stubbed; the CHECK is not wired at all, which
            // is deliberate: with no `onCheckRewrite` the proposal goes
            // straight to ✓, so the pill and both gestures can be seen and
            // measured offline while the verdict stays the server's alone.
            // Note that the harness's `getTacticEdit` above answers with
            // Paperproof's pretty-print rather than verbatim source, so
            // `rewrite.ts`'s verbatim guard declines every multi-line tactic
            // here that the widget would offer.
            // D2's writes land in the same place, and so does the run the
            // collapse would splice: `__rewrites` is every proposal the
            // reader accepted, in order.
            onApplyRewrite: (edits: unknown, renameAt?: unknown) => {
              record("__rewrites", edits);
              // The extract's rename follow-up: what widget.tsx hands the
              // extension (`action: "rename"` at the written `this` binder).
              if (renameAt) record("__extension", { action: "rename", pos: renameAt });
            },

            onAddTactic: (spec: unknown, text: string) => {
              record("__adds", { spec, text });
              return { fill: null };
            },

            onReveal: (pos: unknown) => {
              record("__reveals", pos);
            },

            // What only the extension answers: recorded, and absent under
            // `?no-extension`, exactly as the widget omits them.
            ...(NO_EXTENSION
              ? {}
              : {
                  onPopoutEdit: (pos: unknown) => record("__lens", pos),
                  onUndo: (redo: boolean) => record("__undos", redo),
                }),
          }
        : {})}

      {...(TRACE_STUB
        ? {
            onTrace: async (pos: { start: { line: number; character: number } }) => {
              record("__traces", pos);
              return (proof!.automationTraces ?? []).some(
                (t) =>
                  t.stepStart.line === pos.start.line &&
                  t.stepStart.character === pos.start.character,
              );
            },
          }
        : {})}

      {...(DIAG_STUB !== null
        ? { diagnostics: stubDiagnostics(proof!, DIAG_STUB) }
        : {})}

      {...(LINT_STUB
        ? {
            lints: proof!.lints?.length ? proof!.lints : stubLints(proof!),
          }
        : {})}

      {...(POLISH_STUB
        ? {
            polishReady: true,
            polishDefault: false,
            onPolish: async (lines: PolishLine[]) => {
              const w = window as unknown as { __polish?: PolishLine[] };
              w.__polish = lines;
              return lines.map((l) => ({
                nodeId: l.nodeId,
                text:
                  l.template.charAt(0).toUpperCase() +
                  l.template.slice(1) +
                  (/[.!?]$/.test(l.template) ? "" : "."),
              }));
            },
          }
        : {})}

      {...(PROPOSE_STUB
        ? {
            proposeReady: true,
            onPropose: async (req: {
              text: string;
              primitives: { nodeId: string; kind: string; title: string }[];
            }) => {
              record("__proposals", req);
              const first = req.primitives[0];
              return first
                ? {
                    nodeId: first.nodeId,
                    kind: first.kind,
                    reason: `the earliest move offered (${first.kind})`,
                  }
                : { note: "no primitive offered" };
            },
          }
        : {})}

      {...(CF_STUB ? { cfStub: CF_STUB } : {})}
      {...(restartStub ? { restart: restartStub } : {})}
      {...(BLEED ? { leftInset: bled ? BLEED.left : 0 } : {})}
      {...(cursor ? { highlightPos: cursor } : {})}

      {...(QUERY.get("hdr")
        ? {
            declHeader: QUERY.get("hdr")!.replace(/\\n/g, "\n"),
            // The server's by-kind split, stubbed: `&hdr-name=l:c&hdr-sig=l:c&hdr-body=l:c`
            // against a header starting at 0:0 (the NDJSON carries no header).
            declHeaderStart: { line: 0, character: 0 },
            ...(QUERY.get("hdr-name")
              ? { declHeaderNameStop: stubPos(QUERY.get("hdr-name")!) }
              : {}),
            ...(QUERY.get("hdr-sig")
              ? { declHeaderSigStop: stubPos(QUERY.get("hdr-sig")!) }
              : {}),
            ...(QUERY.get("hdr-body")
              ? { declHeaderBodyStop: stubPos(QUERY.get("hdr-body")!) }
              : {}),
            // Records each reveal-in-source in `window.__reveals`.
            onRevealHeader: () => {
              const w = window as unknown as { __reveals?: number };
              w.__reveals = (w.__reveals ?? 0) + 1;
            },
          }
        : {})}
      headerExtra={
        <ProofPicker
          records={records}
          selected={selected}
          onSelect={setSelected}
        />
      }
    />
    </WidgetBoundary>
    </BleedBox>
  );
}

function stubPos(q: string): { line: number; character: number } {
  const [line, character] = q.split(":").map(Number);
  return { line: line || 0, character: character || 0 };
}

function ProofPicker({
  records,
  selected,
  onSelect,
}: {
  records: ProofRecord[];
  selected: number;
  onSelect: (i: number) => void;
}) {
  const [showPath, setShowPath] = useState(false);
  return (
    <>
      <span
        style={{
          ...FLOATER_CHROME,
          padding: "3px 8px",
          display: "flex",
          alignItems: "center",
          gap: 6,
        }}
      >
      <label
        htmlFor="proof-picker"
        style={{ color: "inherit", opacity: DIM_OPACITY, cursor: "help" }}
        onMouseEnter={() => setShowPath(true)}
        onMouseLeave={() => setShowPath(false)}
      >
        proof
      </label>
      <select
        id="proof-picker"
        value={selected}
        onChange={(e) => onSelect(Number(e.target.value))}
        style={{
          fontFamily: "monospace",
          fontSize: 13,

          maxWidth: 260,
          minWidth: 120,
          flexShrink: 1,
        }}
      >
        {records.map((rec, i) => (
          <option key={i} value={i}>
            #{rec.data.index} ⊢ {proofTitle(rec.data.proof)}
          </option>
        ))}
      </select>
      </span>
      <span
        style={{
          color: "#a0aec0",
          opacity: showPath ? 1 : 0,
          transition: "opacity 0.15s",
          pointerEvents: "none",
          whiteSpace: "nowrap",
        }}
      >
        {records[selected]?.file} · {records.length} proof
        {records.length === 1 ? "" : "s"}
      </span>
    </>
  );
}

// `?matrix` — the RENDER MATRIX (matrix.tsx), a review surface drawn by many
// real views at once. A separate component, loaded only when asked for, so the
// ordinary harness neither installs its `window.__ptw` driver nor pays for it.
const Matrix = lazy(() => import("./matrix"));

/** `?restart-stub` — RESTART FILE without a host (2026-10-05). The band's
 rightmost item is widget-only (`ec.api.restartFile`); this stub draws it and
 records each click in `window.__restarts`, then spins for 1.5 s as a real
 restart would until its payload arrives. `?restart-stub=outdated` starts in
 the out-of-date-imports state (the prominent `Restart File` item, until a
 click), `=busy` spins from the start (Lean elaborating). */
const RESTART_STUB = QUERY.get("restart-stub");
function useRestartStub() {
  const [busy, setBusy] = useState(RESTART_STUB === "busy");
  const [outdated, setOutdated] = useState(RESTART_STUB === "outdated");
  if (RESTART_STUB === null) return undefined;
  return {
    busy,
    outdated,
    onRestart: () => {
      record("__restarts", { at: Date.now() });
      setOutdated(false);
      setBusy(true);
      setTimeout(() => setBusy(false), 1500);
    },
  };
}

/** `?bleed=L,R` — the infoview's indentation, stubbed: the view first lays out
 inside side margins L and R, then bleeds over them with `leftInset` L, as
 widget.tsx does once it has measured its container. */
const BLEED = (() => {
  const v = QUERY.get("bleed")?.split(",").map(Number);
  return v ? { left: v[0] || 0, right: v[1] || 0 } : null;
})();
function useBleedStub() {
  const [bled, setBled] = useState(false);
  useEffect(() => {
    if (!BLEED) return;
    const t = setTimeout(() => setBled(true), 300);
    return () => clearTimeout(t);
  }, []);
  return bled;
}
function BleedBox({ bled, children }: { bled: boolean; children: ReactNode }) {
  if (!BLEED) return children;
  return (
    <div
      style={
        bled ? undefined : { marginLeft: BLEED.left, marginRight: BLEED.right }
      }
    >
      {children}
    </div>
  );
}

export default function App() {
  return QUERY.has("matrix") ? (
    <Suspense fallback={null}>
      <Matrix />
    </Suspense>
  ) : (
    <ProofHarness />
  );
}
