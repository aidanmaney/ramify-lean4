// @probe wire2 — PROTOTYPE: does the v2 payload say what the v1 record says?
//
//   npm run probe -- wire2 FILE.ndjson...   (ppharness --wire2 output)
//
// `ppharness --wire2` writes `v2` (lean/ProofTreeWire.lean) beside each
// record's `proof`. This probe expands v2 BACK into the v1 shape (fresh ids
// `_v2g.N` / `_v2h.N`, the sidecars v2 folds in rebuilt from it) and draws
// both with the unchanged `proofToTree`, in every context breadth. Ids are
// renamed in order of first appearance before comparing, since v2 never
// carries an mvarId. The sidecars that hold goal ids and that v2 does not yet
// carry (holes, termLedgers, calcRelations, openBlock) are dropped from BOTH
// sides, and the count of records that had them is printed.
//
// Then the size: v1's share that v2 replaces (steps, allGoals, hypOrigins,
// branches, recovered) against v2, compact JSON, plain and gzipped.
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

const pos = (a, i) => ({ line: a[i], character: a[i + 1] });
const ANON = "[anonymous]";

/** v2 → the v1 fields it replaces. */
export function expand(v2) {
  const hypId = (i) => `_v2h.${v2.hyps[i].of ?? i}`;
  const goal = (gid) => {
    const g = v2.goals[Number(gid.slice(1))];
    return {
      username: g.name ?? ANON,
      type: g.type,
      id: `_v2g.${gid.slice(1)}`,
      hyps: g.ctx.map((i) => {
        const h = v2.hyps[i];
        return { username: h.name, type: h.type, value: h.value ?? null, id: hypId(i), isProof: h.kind };
      }),
    };
  };
  const stepOf = new Map(v2.steps.map((s) => [s.id, s]));
  const steps = v2.steps.map((s) => ({
    tacticString: s.text,
    goalBefore: goal(s.on),
    goalsAfter: s.makes.map(goal),
    spawnedGoals: (s.spawns ?? []).map(goal),
    tacticDependsOn: (s.reads ?? []).map(hypId),
    position: { start: pos(s.span, 0), stop: s.rawStop ? pos(s.rawStop, 0) : pos(s.span, 2) },
    theorems: [],
  }));
  const hypOrigins = v2.hyps.flatMap((h, i) =>
    h.from && h.of === undefined
      ? [{ id: hypId(i), username: h.name, start: pos(stepOf.get(h.from).span, 0) }]
      : [],
  );
  const branches = v2.steps.flatMap((s) =>
    s.split
      ? [{
          stepStart: pos(s.span, 0),
          form: s.split.form,
          on: s.split.on ?? null,
          withAlts: s.split.withAlts ?? false,
          arms: s.split.arms.map((a) => ({
            tag: a.tag ?? "",
            binders: a.binders ?? [],
            pattern: a.pattern ?? null,
            goalId: a.goal ? `_v2g.${a.goal.slice(1)}` : null,
          })),
        }]
      : [],
  );
  const recovered = v2.steps.flatMap((s) =>
    s.kind !== "tactic" ? [{ start: pos(s.span, 0), kind: s.kind }] : [],
  );
  return { steps, allGoals: v2.goals.map((g) => goal(g.id)), hypOrigins, branches, recovered };
}

const REPLACED = ["steps", "allGoals", "hypOrigins", "branches", "recovered"];
const ID_SIDECARS = ["holes", "termLedgers", "calcRelations", "openBlock", "taggedGoals", "tokenInfos", "hovers"];

function strip(proof) {
  const p = { ...proof };
  for (const k of ID_SIDECARS) delete p[k];
  return p;
}

/** Every goal and hypothesis id a Proof names. v1's are mvarIds/fvarIds
    (`_uniq.N`) or recovery's minted ones (`goal_15_2`); v2's are `_v2g.N`. */
function idsOf(proof) {
  const ids = new Set();
  const goal = (g) => { ids.add(g.id); for (const h of g.hyps) ids.add(h.id); };
  for (const g of proof.allGoals) goal(g);
  for (const s of proof.steps) [s.goalBefore, ...s.goalsAfter, ...s.spawnedGoals].forEach(goal);
  return ids;
}

/** Canonical JSON (sorted keys) with every id renamed by first appearance. */
function normalise(value, ids) {
  const esc = [...ids].sort((a, b) => b.length - a.length).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = esc.length ? new RegExp(esc.join("|"), "g") : null;
  const seen = new Map();
  const ren = (str) => !re ? str : str.replace(re, (m) => {
    if (!seen.has(m)) seen.set(m, `#${seen.size}`);
    return seen.get(m);
  });
  const canon = (v) =>
    Array.isArray(v) ? v.map(canon)
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [ren(k), canon(v[k])]))
    : typeof v === "string" ? ren(v) : v;
  return JSON.stringify(canon(value));
}

const MODES = ["used", "intro", "diff", "all"];
let n = 0, same = 0, withIdSidecars = 0;
let v1Bytes = 0, v2Bytes = 0, v1Gz = 0, v2Gz = 0;
const diffs = [];
for (const f of files) {
  for (const line of fs.readFileSync(f, "utf8").trim().split("\n")) {
    if (!line) continue;
    const rec = JSON.parse(line);
    const { proof, v2 } = rec.data;
    if (!v2) continue;
    n++;
    if (ID_SIDECARS.slice(0, 4).some((k) => proof[k] && (!Array.isArray(proof[k]) || proof[k].length)))
      withIdSidecars++;
    const v1p = strip(proof);
    const v2p = { ...v1p, ...expand(v2) };
    let ok = true;
    for (const hypMode of MODES) {
      const opts = { hypMode, slots: proof.deleteSlots };
      const a = normalise(proofToTree(v1p, opts), idsOf(v1p));
      const b = normalise(proofToTree(v2p, opts), idsOf(v2p));
      if (a !== b) {
        ok = false;
        let i = 0;
        while (i < a.length && a[i] === b[i]) i++;
        diffs.push(`${f.split("/").pop()}#${rec.data.index} (${hypMode}) at ${i}:\n  v1 …${a.slice(Math.max(0, i - 80), i + 120)}\n  v2 …${b.slice(Math.max(0, i - 80), i + 120)}`);
        break;
      }
    }
    if (ok) same++;
    const old = JSON.stringify(Object.fromEntries(REPLACED.map((k) => [k, proof[k] ?? []])));
    const neu = JSON.stringify(v2);
    v1Bytes += Buffer.byteLength(old);
    v2Bytes += Buffer.byteLength(neu);
    v1Gz += zlib.gzipSync(old).length;
    v2Gz += zlib.gzipSync(neu).length;
  }
}

console.log(`records: ${n}, same tree in all ${MODES.length} breadths: ${same}/${n}`);
console.log(`records carrying id-holding sidecars v2 does not hold yet (dropped both sides): ${withIdSidecars}`);
const kb = (b) => `${(b / 1024).toFixed(1)} KB`;
console.log(`size of what v2 replaces: v1 ${kb(v1Bytes)} → v2 ${kb(v2Bytes)} (${((v2Bytes / v1Bytes) * 100).toFixed(0)}%)`);
console.log(`gzipped:                  v1 ${kb(v1Gz)} → v2 ${kb(v2Gz)} (${((v2Gz / v1Gz) * 100).toFixed(0)}%)`);
for (const d of diffs.slice(0, 8)) console.log(d);
if (diffs.length > 8) console.log(`… ${diffs.length - 8} more`);
process.exit(same === n ? 0 : 1);
