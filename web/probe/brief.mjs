// @probe
// `brief`'s HOVER PREVIEW fades exactly what `brief` takes out (2026-12-22),
// and a tick pair in LEAN'S text is only read as code where it surely is one.
//   npm run probe -- brief
//
// (a) Over the corpus: build each tree with brief off and on. A tactic whose
//     label brief shortened must have `briefGaps` = the complement of what the
//     brief label kept; one it left alone must have none.
// (b) `quotedTickRuns` on Lean's messages, name literals included.
import { briefGaps, quotedTickRuns } from "./lib.mjs";
import { records, tree, tally } from "./corpus.mjs";

const t = tally();
let short = 0, alone = 0;
for (const [i, rec] of records().entries()) {
  const on = new Map(tree(rec, { brief: true }).map((n) => [n.id, n]));
  for (const n of tree(rec)) {
    if (n.type !== "tactic" || n.ledger || n.proseLabel || n.synthetic) continue;
    const b = on.get(n.id);
    const gaps = briefGaps(n.label, n.branch?.form);
    if (!b?.elision) {
      alone++;
      t.ok(!gaps, `record ${i} ${n.id}: brief leaves \`${n.label}\` alone, the preview fades ${JSON.stringify(gaps)}`);
      continue;
    }
    short++;
    let kept = "", pos = 0;
    for (const [a, z] of gaps ?? []) { kept += n.label.slice(pos, a); pos = z; }
    kept += n.label.slice(pos);
    const want = b.elision.keep.map((k) => n.label.slice(k.srcAt, k.srcAt + k.len)).join("");
    t.ok(b.elision.original === n.label && kept === want, `record ${i} ${n.id}: the preview keeps \`${kept}\`, brief keeps \`${want}\``);
  }
}

for (const [msg, code] of [
  ["declaration uses `sorry`", ["sorry"]],
  ["unknown identifier `x y`, `z`", ["x y", "z"]],
  ["[`a, `b]", []],
  ["[`a,`b]", []],
  ["``Nat.add ``Nat.mul", []],
  ["a lone ` tick", []],
]) {
  const got = quotedTickRuns(msg).filter((_, k) => k % 2);
  t.ok(JSON.stringify(got) === JSON.stringify(code), `${msg}: read ${JSON.stringify(got)} as code`);
}

console.log(`${short} labels brief shortens · ${alone} it leaves alone`);
t.done();
