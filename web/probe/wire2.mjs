// @probe wire2 — does the wire (v2) say what the old record said?
//
//   npm run probe -- wire2 FILE.ndjson...   (ppharness --v1 [--widget-data] [--traces])
//
// `ppharness --v1` keeps the old, Paperproof-shaped record in `proof` and
// writes the wire (lean/ProofTreeWire.lean) beside it as `v2`. This probe
// reads `v2` through the product's own `fromWire` (web/src/wire.ts) and
// checks two things:
//
//   1. every group, as a multiset of entries, equals the old record's once
//      its goal and hypothesis ids are renamed to the wire's (the renaming is
//      read off the steps: old steps in source order against the wire's, goal
//      for goal, hypothesis for hypothesis; old orphan `allGoals` in order
//      against the wire's unreferenced goals) — the rich text included, minus
//      tagged goals no step or goal names (no node could draw them);
//   2. the unchanged `proofToTree` draws the same tree from both, in every
//      context breadth.
//
// `decl.unplaced` / `decl.other` (what the wire could not attach) are counted
// and must be empty. Informational, not in `npm test`: it needs the CLI.

import fs from "node:fs";
import zlib from "node:zlib";
import { proofToTree, fromWire } from "./lib.mjs";

const files = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!files.length) {
  console.error("usage: npm run probe -- wire2 FILE.ndjson...");
  process.exit(2);
}

const RICH = ["taggedGoals", "tokenInfos", "hovers"];
/** v1 id → v2 id, read off the steps (see the header). */
function idMap(proof, v2) {
  const m = new Map();
  const v1steps = proof.steps
    .map((s, i) => [s, i])
    .sort(([a, i], [b, j]) => a.position.start.line - b.position.start.line
      || a.position.start.character - b.position.start.character || i - j)
    .map(([s]) => s);
  const pair = (g1, g) => {
    if (!m.has(g1.id)) m.set(g1.id, g);
    const x = v2.goals[Number(g.slice(1))];
    g1.hyps.forEach((h, k) => {
      const i = x.ctx[k];
      if (i !== undefined && !m.has(h.id)) m.set(h.id, `h${v2.hyps[i].of ?? i}`);
    });
  };
  v1steps.forEach((s1, i) => {
    const s = v2.steps[i];
    pair(s1.goalBefore, s.on);
    s1.goalsAfter.forEach((g, k) => pair(g, s.makes[k]));
    s1.spawnedGoals.forEach((g, k) => pair(g, s.spawns[k]));
  });
  const used = new Set([...m.values()]);
  const spare = v2.goals.filter((g) => !used.has(g.id));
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
const SKIP = new Set(["steps", "allGoals"]);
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
    const v1p = proof;
    const v2p = fromWire(v2);
    const m = idMap(proof, v2);
    for (const k of new Set([...Object.keys(v1p), ...Object.keys(v2p)])) {
      if (SKIP.has(k)) continue;
      // A tagged goal whose goal no step and no `allGoals` entry names has no
      // node to draw on; v2 drops it (`remapTagged`).
      const v1k = k === "taggedGoals" ? (v1p[k] ?? []).filter((e) => m.has(e.goalId)) : v1p[k];
      const a = asBag(v1k, m), b = asBag(v2p[k], new Map());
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
    const bare = (p) => Object.fromEntries(Object.entries(p).filter(([k]) => !RICH.includes(k) && k !== "rich"));
    const old = JSON.stringify(bare(v1p)), neu = JSON.stringify(bare(v2));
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
