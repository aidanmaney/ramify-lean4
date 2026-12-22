// @probe wire2 — PROTOTYPE: does the v2 payload say what the v1 record says?
//
//   npm run probe -- wire2 FILE.ndjson...   (ppharness --wire2 [--widget-data] [--traces])
//
// `ppharness --wire2` writes `v2` (lean/ProofTreeWire.lean) beside each
// record's `proof`. This probe expands v2 BACK into a whole v1 record — fresh
// ids `_v2g.N` / `_v2h.N`, every sidecar rebuilt from where v2 put it — and
// checks two things:
//
//   1. every sidecar, as a multiset of entries, equals v1's once v1's goal and
//      hypothesis ids are renamed to v2's (the renaming is read off the steps:
//      v1's steps in source order against v2's, goal for goal, hypothesis for
//      hypothesis; v1's orphan `allGoals` in order against v2's unreferenced
//      goals);
//   2. the unchanged `proofToTree` draws the same tree from both, in every
//      context breadth.
//
// The widget's RICH text (`taggedGoals`, `tokenInfos`, `hovers`) is not in v2
// (it is meant to be served by request) and is left out of both sides; its
// size is printed apart. `decl.unplaced` / `decl.other` (what v2 could not
// attach) are counted and must be empty.
//
// Informational, not in `npm test`: nothing reads v2 yet.
import fs from "node:fs";
import zlib from "node:zlib";
import { proofToTree } from "./lib.mjs";

const files = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!files.length) {
  console.error("usage: npm run probe -- wire2 FILE.ndjson...");
  process.exit(2);
}

const ANON = "[anonymous]";
const RICH = ["taggedGoals", "tokenInfos", "hovers"];
const isPos = (v) => Array.isArray(v) && v.length === 2 && v.every(Number.isInteger);
const pos = (a, i = 0) => ({ line: a[i], character: a[i + 1] });
/** v2's `[line, character]` → v1's `{line, character}`, everywhere. */
const expandPos = (v) =>
  isPos(v) ? pos(v)
  : Array.isArray(v) ? v.map(expandPos)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, expandPos(x)]))
  : v;

/** v2 → the whole v1 record (rich text aside). */
export function expand(v2) {
  const gid = (g) => `_v2g.${g.slice(1)}`;
  const hypId = (i) => `_v2h.${v2.hyps[i].of ?? i}`;
  const goal = (g) => {
    const x = v2.goals[Number(g.slice(1))];
    return {
      username: x.name ?? ANON,
      type: x.type,
      id: gid(g),
      hyps: x.ctx.map((i) => {
        const h = v2.hyps[i];
        return { username: h.name, type: h.type, value: h.value ?? null, id: hypId(i), isProof: h.kind };
      }),
    };
  };
  const stepOf = new Map(v2.steps.map((s) => [s.id, s]));
  const startOf = (sid) => pos(stepOf.get(sid).span);
  const out = {
    steps: v2.steps.map((s) => ({
      tacticString: s.text,
      goalBefore: goal(s.on),
      goalsAfter: s.makes.map(goal),
      spawnedGoals: (s.spawns ?? []).map(goal),
      tacticDependsOn: (s.reads ?? []).map(hypId),
      position: { start: pos(s.span), stop: s.rawStop ? pos(s.rawStop) : pos(s.span, 2) },
      theorems: [],
    })),
    allGoals: v2.goals.map((g) => goal(g.id)),
  };
  const push = (k, e) => (out[k] ??= []).push(e);
  v2.hyps.forEach((h, i) => {
    if (h.from && h.of === undefined) push("hypOrigins", { id: hypId(i), username: h.name, start: startOf(h.from) });
    if (h.usedBy) push("haveUses", { stepStart: startOf(h.from), name: h.name, users: h.usedBy.map(startOf) });
  });
  for (const s of v2.steps) {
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
          goalId: a.goal ? gid(a.goal) : null,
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
        rows: s.ledger.rows.map(({ goal: g, ...r }) => ({ ...expandPos(r), goalId: gid(g) })),
      });
  }
  for (const g of v2.goals) {
    if (g.calc) push("calcRelations", { ...expandPos(g.calc), goalId: gid(g.id) });
    for (const { owner, ...h } of g.holes ?? [])
      push("holes", { ...expandPos(h), goalId: gid(g.id), ...(owner ? { ownerStart: startOf(owner) } : {}) });
  }
  const d = v2.decl;
  if (d.span) out.declRange = { start: pos(d.span), stop: pos(d.span, 2) };
  if (d.open) out.openBlock = { ...expandPos(d.open), goal: goal(d.open.goal) };
  for (const k of ["comments", "lints", "diagnostics"]) if (d[k]) out[k] = expandPos(d[k]);
  if (d.slots) out.deleteSlots = expandPos(d.slots);
  const h = d.header;
  if (h) {
    const set = (k, v) => v !== undefined && (out[k] = expandPos(v));
    set("declHeader", h.text);
    set("declHeaderTokens", h.tokens);
    set("declHeaderStart", h.start);
    set("declHeaderNameStop", h.nameStop);
    set("declHeaderSigStop", h.sigStop);
    set("declHeaderBodyStop", h.bodyStop);
  }
  Object.assign(out, d.other ?? {});
  return out;
}

/** v1 id → v2 id, read off the steps (see the header). */
function idMap(proof, v2) {
  const m = new Map();
  const v1steps = proof.steps
    .map((s, i) => [s, i])
    .sort(([a, i], [b, j]) => a.position.start.line - b.position.start.line
      || a.position.start.character - b.position.start.character || i - j)
    .map(([s]) => s);
  const pair = (g1, g) => {
    if (!m.has(g1.id)) m.set(g1.id, `_v2g.${g.slice(1)}`);
    const x = v2.goals[Number(g.slice(1))];
    g1.hyps.forEach((h, k) => {
      const i = x.ctx[k];
      if (i !== undefined && !m.has(h.id)) m.set(h.id, `_v2h.${v2.hyps[i].of ?? i}`);
    });
  };
  v1steps.forEach((s1, i) => {
    const s = v2.steps[i];
    pair(s1.goalBefore, s.on);
    s1.goalsAfter.forEach((g, k) => pair(g, s.makes[k]));
    s1.spawnedGoals.forEach((g, k) => pair(g, s.spawns[k]));
  });
  const used = new Set([...m.values()]);
  const spare = v2.goals.filter((g) => !used.has(`_v2g.${g.id.slice(1)}`));
  const orphans = proof.allGoals.filter((g) => !m.has(g.id));
  orphans.forEach((g, k) => spare[k] && pair(g, spare[k].id));
  return m;
}

/** Canonical JSON (sorted keys), each id rewritten through `m`. */
function canon(value, m) {
  const keys = [...m.keys()].sort((a, b) => b.length - a.length)
    .map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = keys.length ? new RegExp(keys.join("|"), "g") : null;
  const ren = (s) => (re ? s.replace(re, (x) => m.get(x)) : s);
  const walk = (v) =>
    Array.isArray(v) ? v.map(walk)
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [ren(k), walk(v[k])]))
    : typeof v === "string" ? ren(v) : v;
  return JSON.stringify(walk(value));
}

const asBag = (arr, m) => (Array.isArray(arr) ? arr : arr == null ? [] : [arr]).map((e) => canon(e, m)).sort();
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

const MODES = ["used", "intro", "diff", "all"];
// Sidecars compared entry for entry. `steps` and `allGoals` are checked
// through the trees instead: v2 keeps ONE print per goal, so a step's own
// print of a goal can differ in its metavariables from the kept one, and v2's
// goal list holds every goal where v1's `allGoals` holds a subset.
const SKIP = new Set(["steps", "allGoals", ...RICH]);
let n = 0, treesSame = 0, unplaced = 0;
const sidecarBad = new Map(), sidecarSeen = new Map();
let v1Bytes = 0, v2Bytes = 0, v1Gz = 0, v2Gz = 0, richBytes = 0;
const diffs = [];
for (const f of files) {
  for (const line of fs.readFileSync(f, "utf8").trim().split("\n")) {
    if (!line) continue;
    const rec = JSON.parse(line);
    const { proof, v2 } = rec.data;
    if (!v2) continue;
    n++;
    const where = `${f.split("/").pop()}#${rec.data.index}`;
    unplaced += Object.keys(v2.decl.unplaced ?? {}).length + Object.keys(v2.decl.other ?? {}).length;
    const v1p = Object.fromEntries(Object.entries(proof).filter(([k]) => !RICH.includes(k)));
    const v2p = expand(v2);
    const m = idMap(proof, v2);
    for (const k of new Set([...Object.keys(v1p), ...Object.keys(v2p)])) {
      if (SKIP.has(k)) continue;
      const a = asBag(v1p[k], m), b = asBag(v2p[k], new Map());
      if (!a.length && !b.length) continue;
      sidecarSeen.set(k, (sidecarSeen.get(k) ?? 0) + 1);
      if (!same(a, b)) {
        sidecarBad.set(k, (sidecarBad.get(k) ?? 0) + 1);
        const x = a.find((e) => !b.includes(e)) ?? "(none)", y = b.find((e) => !a.includes(e)) ?? "(none)";
        diffs.push(`${where} ${k}:\n  v1 ${x.slice(0, 300)}\n  v2 ${y.slice(0, 300)}`);
      }
    }
    let ok = true;
    for (const hypMode of MODES) {
      const a = canon(proofToTree(v1p, { hypMode, slots: v1p.deleteSlots }), m);
      const b = canon(proofToTree(v2p, { hypMode, slots: v2p.deleteSlots }), new Map());
      if (a !== b) {
        ok = false;
        let i = 0;
        while (i < a.length && a[i] === b[i]) i++;
        diffs.push(`${where} tree (${hypMode}) at ${i}:\n  v1 …${a.slice(Math.max(0, i - 80), i + 160)}\n  v2 …${b.slice(Math.max(0, i - 80), i + 160)}`);
        break;
      }
    }
    if (ok) treesSame++;
    const old = JSON.stringify(v1p), neu = JSON.stringify(v2);
    v1Bytes += Buffer.byteLength(old);
    v2Bytes += Buffer.byteLength(neu);
    v1Gz += zlib.gzipSync(old).length;
    v2Gz += zlib.gzipSync(neu).length;
    richBytes += Buffer.byteLength(JSON.stringify(RICH.map((k) => proof[k] ?? null)));
  }
}

const kb = (b) => `${(b / 1024).toFixed(1)} KB`;
const pct = (a, b) => `${((a / b) * 100).toFixed(0)}%`;
console.log(`records: ${n}`);
console.log(`same tree in all ${MODES.length} breadths: ${treesSame}/${n}`);
console.log(`sidecars, entry for entry (records carrying each):`);
for (const [k, c] of [...sidecarSeen].sort()) console.log(`  ${k.padEnd(20)} ${c - (sidecarBad.get(k) ?? 0)}/${c}`);
console.log(`unattached (decl.unplaced + decl.other): ${unplaced}`);
console.log(`size, the record without its rich text: v1 ${kb(v1Bytes)} → v2 ${kb(v2Bytes)} (${pct(v2Bytes, v1Bytes)})`);
console.log(`gzipped:                                v1 ${kb(v1Gz)} → v2 ${kb(v2Gz)} (${pct(v2Gz, v1Gz)})`);
console.log(`rich text left out of both (taggedGoals, tokenInfos, hovers): ${kb(richBytes)}`);
for (const d of diffs.slice(0, 10)) console.log(d);
if (diffs.length > 10) console.log(`… ${diffs.length - 10} more`);
process.exit(treesSame === n && sidecarBad.size === 0 && unplaced === 0 ? 0 : 1);
