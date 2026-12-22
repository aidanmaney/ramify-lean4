// The wire, v2 (lean/ProofTreeWire.lean): what both the RPC and the CLI send.
//
//   { v: 2, decl, hyps, goals, steps, rich? }
//
// Each hypothesis is printed ONCE (`hyps`, its introducing step in `from`); a
// goal's context is a list of `hyps` indices; steps come in SOURCE order with
// the tree explicit (`on` → `makes` / `spawns`); every fact a sidecar used to
// carry sits on what it is about (a step, a goal, a hypothesis or the
// declaration); positions are `[line, character]`; no mvarId or fvarId
// crosses. Ids are the wire's own: goals `g<n>`, steps `s<n>`, hypotheses by
// index — which this module spells `h<n>` (`hypRef` server-side).
//
// `fromWire` reads it into the view's working record (`Proof` plus the widget
// groups). That record is the tree builder's input and nothing else: no
// component reads the wire, and no other module builds this record from it.
import type { RawDiagnostic } from "./diagnostics";
import type { Proof } from "./paperproof";
import type { TacticEditEntry } from "./viewerPayload";

export type Pt = [number, number];
export type Span = [number, number, number, number];

export interface WireHyp {
  name: string;
  type: string;
  value?: string;
  /** `"proof" | "data" | "universe"`. */
  kind: string;
  /** The step that introduced it; absent for the statement's own binders. */
  from?: string;
  /** A later print of the same variable as hypothesis `of`. */
  of?: number;
  /** D1: the steps that read a `have`/`obtain`/intro-family hypothesis. */
  usedBy?: string[];
}

export interface WireGoal {
  id: string;
  /** The case tag; absent where Lean has none. */
  name?: string;
  type: string;
  ctx: number[];
  calc?: Record<string, unknown>;
  holes?: Record<string, unknown>[];
}

export interface WireArm {
  tag?: string;
  binders?: string[];
  pattern?: string;
  goal?: string;
}

export interface WireStep {
  id: string;
  on: string;
  kind: string;
  text: string;
  /** The TIGHT source range. */
  span: Span;
  /** The parser's own stop, where it differs from the tight one. */
  rawStop?: Pt;
  makes: string[];
  spawns?: string[];
  /** Hypotheses the step read, as indices. */
  reads?: number[];
  split?: { form: string; on?: string; withAlts?: boolean; arms: WireArm[] };
  lemmas?: Record<string, unknown>[];
  trace?: Record<string, unknown>;
  edit?: Record<string, unknown>;
  ledger?: { kind?: string; rows: (Record<string, unknown> & { goal: string })[] };
  calc?: Record<string, unknown>;
}

export interface WireDecl {
  name?: string;
  span?: Span;
  header?: {
    text?: string;
    tokens?: unknown[];
    start?: Pt;
    nameStop?: Pt;
    sigStop?: Pt;
    bodyStop?: Pt;
  };
  open?: Record<string, unknown> & { goal: string };
  comments?: unknown[];
  slots?: unknown[];
  lints?: unknown[];
  diagnostics?: unknown[];
  unplaced?: Record<string, unknown[]>;
  other?: Record<string, unknown>;
}

export interface Wire {
  v: 2;
  decl: WireDecl;
  hyps: WireHyp[];
  goals: WireGoal[];
  steps: WireStep[];
  /** The CLI's baked rich text (`--widget-data`); the RPC sends it apart. */
  rich?: { taggedGoals?: unknown[]; tokenInfos?: unknown[]; hovers?: unknown[] };
}

/** The working record `fromWire` makes: `Proof` plus the widget groups. */
export type WireProof = Proof & {
  tacticEdits?: TacticEditEntry[];
  diagnostics?: RawDiagnostic[];
  taggedGoals?: unknown[];
  tokenInfos?: unknown[];
  hovers?: unknown[];
};

/** Is this a v2 payload (and not "no proof here", which is `{}`)? */
export const isWire = (j: unknown): j is Wire =>
  !!j && typeof j === "object" && (j as { v?: unknown }).v === 2;

type Pos = { line: number; character: number };
const isPt = (v: unknown): v is Pt =>
  Array.isArray(v) && v.length === 2 && v.every(Number.isInteger);
const pos = (a: readonly number[], i = 0): Pos => ({ line: a[i], character: a[i + 1] });

/** `[line, character]` → `{line, character}`, everywhere inside a value. */
function expandPos<T>(v: T): T;
function expandPos(v: unknown): unknown {
  if (isPt(v)) return pos(v);
  if (Array.isArray(v)) return v.map(expandPos);
  if (v && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, expandPos(x)]));
  return v;
}

/** The id the working record gives hypothesis `i`: its first print's. */
export const hypRef = (w: Wire, i: number) => `h${w.hyps[i].of ?? i}`;

/** v2 → the working record. */
export function fromWire(w: Wire): WireProof {
  const goal = (g: string) => {
    const x = w.goals[Number(g.slice(1))];
    return {
      username: x.name ?? "[anonymous]",
      type: x.type,
      id: g,
      hyps: x.ctx.map((i) => {
        const h = w.hyps[i];
        return { username: h.name, type: h.type, value: h.value ?? null, id: hypRef(w, i), isProof: h.kind };
      }),
    };
  };
  const stepOf = new Map(w.steps.map((s) => [s.id, s]));
  const startOf = (sid: string) => pos(stepOf.get(sid)!.span);
  const out: WireProof = {
    steps: w.steps.map((s) => ({
      tacticString: s.text,
      goalBefore: goal(s.on),
      goalsAfter: s.makes.map(goal),
      spawnedGoals: (s.spawns ?? []).map(goal),
      tacticDependsOn: (s.reads ?? []).map((i) => hypRef(w, i)),
      position: { start: pos(s.span), stop: s.rawStop ? pos(s.rawStop) : pos(s.span, 2) },
      theorems: [],
    })),
    allGoals: w.goals.map((g) => goal(g.id)),
  };
  const bag = out as unknown as Record<string, unknown[]>;
  const push = (k: string, e: unknown) => (bag[k] ??= []).push(e);
  w.hyps.forEach((h, i) => {
    if (h.from && h.of === undefined)
      push("hypOrigins", { id: hypRef(w, i), username: h.name, start: startOf(h.from) });
    if (h.usedBy && h.from)
      push("haveUses", { stepStart: startOf(h.from), name: h.name, users: h.usedBy.map(startOf) });
  });
  for (const s of w.steps) {
    const at = pos(s.span);
    if (s.kind !== "tactic") push("recovered", { start: at, kind: s.kind });
    if (s.split)
      push("branches", {
        stepStart: at,
        form: s.split.form,
        on: s.split.on ?? null,
        withAlts: s.split.withAlts ?? false,
        arms: s.split.arms.map((a) => ({
          tag: a.tag ?? "",
          binders: a.binders ?? [],
          pattern: a.pattern ?? null,
          goalId: a.goal ?? null,
        })),
      });
    for (const l of s.lemmas ?? []) push("lemmaRefs", { ...expandPos(l), stepStart: at });
    if (s.trace) push("automationTraces", { ...expandPos(s.trace), stepStart: at });
    if (s.edit) push("tacticEdits", { ...expandPos(s.edit), stepStart: at });
    if (s.calc) push("calcChains", { ...expandPos(s.calc), tacticStart: at });
    if (s.ledger)
      push("termLedgers", {
        ...expandPos(s.ledger),
        tacticStart: at,
        rows: s.ledger.rows.map(({ goal: g, ...r }) => ({ ...expandPos(r), goalId: g })),
      });
  }
  for (const g of w.goals) {
    if (g.calc) push("calcRelations", { ...expandPos(g.calc), goalId: g.id });
    for (const { owner, ...h } of g.holes ?? [])
      push("holes", {
        ...expandPos(h),
        goalId: g.id,
        ...(typeof owner === "string" ? { ownerStart: startOf(owner) } : {}),
      });
  }
  const d = w.decl;
  const rec = out as unknown as Record<string, unknown>;
  if (d.span) out.declRange = { start: pos(d.span), stop: pos(d.span, 2) };
  if (d.open) rec.openBlock = { ...expandPos(d.open), goal: goal(d.open.goal) };
  for (const k of ["comments", "lints", "diagnostics"] as const) if (d[k]) rec[k] = expandPos(d[k]);
  if (d.slots) rec.deleteSlots = expandPos(d.slots);
  const h = d.header;
  if (h) {
    const set = (k: string, v: unknown) => {
      if (v !== undefined) rec[k] = expandPos(v);
    };
    set("declHeader", h.text);
    set("declHeaderTokens", h.tokens);
    set("declHeaderStart", h.start);
    set("declHeaderNameStop", h.nameStop);
    set("declHeaderSigStop", h.sigStop);
    set("declHeaderBodyStop", h.bodyStop);
  }
  if (w.rich) Object.assign(rec, w.rich);
  return out;
}

/** `ProofTree.getProofTree`'s answer (Ramify.lean `ProofTreeWire`: the v2
 payload in `proof`, beside what only the live server has — tagged goals,
 token infos, the counterfactual) as one working record. The widget and
 `probe lsp` both read the RPC through this. */
export const fromRpc = <R extends { proof?: unknown }>({ proof, ...rest }: R) => ({
  ...(isWire(proof) ? fromWire(proof) : { steps: [], allGoals: [] }),
  ...rest,
});
