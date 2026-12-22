/** The site's two pages, Viewer (view.html) and Playground, and how an
 entry on one finds its counterpart on the other. Pure. */

export interface PlayEntry {
  name: string;
  theorem: string;
  title: string;
  blurb: string;
  statement: string;
  group?: string;
}
export interface ReadEntry {
  name: string;
  proof: string;
  title: string;
  group?: string;
  /** Published without a card: not offered, though its link still opens. */
  unlisted?: boolean;
  /** The playground theorem that is THIS proof, word for word (`sameProof`,
   checked by publish.mjs): the only thing that links the two pages. */
  play?: string;
}

export const viewerHref = (name: string, proof: string | undefined) =>
  `view.html#file=${encodeURIComponent(name)}${proof ? `&proof=${encodeURIComponent(proof)}` : ""}`;

/** The playground's file with its baker directives (`-- @try`, `-- @depth`)
 taken out: what a reader of the published proof sees. */
export const withoutDirectives = (src: string) =>
  src
    .split("\n")
    .filter((l) => !/^\s*--\s*@/.test(l))
    .join("\n");

/** Whether a published file shows the playground's proof: every
 declaration of the playground file (its text after the title block, the
 directives taken out) stands in the published file word for word, trailing
 whitespace aside. The published file may hold more (the reading tour's
 other theorems), never a different text of this one. A shared name is not
 enough (owner, 2026-12-22: the published Cantor was Mathlib's and the
 playground's was not). */
export const sameProof = (published: string, playground: string) => {
  const norm = (s: string) => s.replace(/[ \t]+$/gm, "").trim();
  const body = withoutDirectives(playground).replace(/^\s*\/-![\s\S]*?-\/\s*/, "");
  return norm(body) !== "" && norm(published).includes(norm(body));
};

/** The published proof that IS this playground theorem, if the site has one. */
export const readFor = (e: PlayEntry, reads: ReadEntry[]) => reads.find((r) => r.play === e.name) ?? null;

/** The playground theorem that IS this published proof, if there is one. */
export const playFor = (file: string, reads: ReadEntry[], plays: PlayEntry[]) => {
  const r = reads.find((x) => x.name === file);
  return (r?.play && plays.find((e) => e.name === r.play)) || null;
};
