// @probe
// THE VIEWER AND THE PLAYGROUND SHOW ONE PROOF where they share a name: every
// file demos/site.txt publishes whose name is also a playground theorem
// (demos/playground.txt) must be that theorem word for word, directives
// aside (`sameProof`, the rule publish.mjs links the pages by). Owner,
// 2026-12-22: the published Cantor was Mathlib's while the playground's was
// core Lean's, and the switch between them showed a different proof. Run:
//   npm run probe -- pages
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sameProof, withoutDirectives, readFor, playFor } from "./lib.mjs";
import { tally } from "./corpus.mjs";

const t = tally();
const demos = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../demos");

/** A list file's entries: `[file, firstWordAfter]`, comments and directives out. */
const list = (f) =>
  fs
    .readFileSync(path.join(demos, f), "utf8")
    .split("\n")
    .map((l) => l.replace(/#.*/, "").trim())
    .filter((l) => l && !l.startsWith("@") && !l.startsWith("##"))
    .map((l) => l.split(/\s+/));
const stem = (f) => path.basename(f, ".lean");

const plays = new Map(list("playground.txt").map(([f]) => [stem(f), f]));
let pairs = 0;
for (const [f, proof] of list("site.txt")) {
  const twin = plays.get(stem(f));
  if (!twin) continue;
  pairs++;
  const pub = fs.readFileSync(path.join(demos, f), "utf8");
  const pg = fs.readFileSync(path.join(demos, twin), "utf8");
  t.ok(sameProof(pub, pg), `${f} and ${twin} share a name but are not the same proof — make them one text, or rename one`);
  const thm = /^theorem\s+(\S+)/m.exec(withoutDirectives(pg))?.[1];
  t.eq(proof, thm, `${f}: the site opens the playground theorem's own proof`);
}
t.ok(pairs > 0, "at least one published proof is also a playground theorem (Cantor)");

// the rule itself
const src = "/-! # T -/\n-- @depth 5\n-- @try simp\ntheorem t : True := by\n  trivial\n";
t.ok(sameProof("/-! # T -/\ntheorem t : True := by\n  trivial  \n", src), "directives and trailing spaces aside");
t.ok(sameProof("import Mathlib\n/-! # Two -/\ntheorem s : True := trivial\ntheorem t : True := by\n  trivial\n", src), "a file that holds more, this proof word for word");
t.ok(!sameProof("/-! # T -/\ntheorem t : True := by\n  exact trivial\n", src), "a different text is not the same proof");

// a shared name alone links nothing: only `play`, which publish.mjs writes
const play = { name: "T", theorem: "t", title: "T", blurb: "", statement: "True" };
t.eq(playFor("T", [{ name: "T", proof: "t", title: "T" }], [play]), null, "no `play`, no link (viewer side)");
t.eq(readFor(play, [{ name: "T", proof: "t", title: "T" }]), null, "no `play`, no link (playground side)");
t.eq(playFor("T", [{ name: "T", proof: "t", title: "T", play: "T" }], [play]), play, "`play` links the viewer to the playground");

t.done();
