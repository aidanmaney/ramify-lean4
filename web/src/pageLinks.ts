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
}

export const viewerHref = (name: string, proof: string | undefined) =>
  `view.html#file=${encodeURIComponent(name)}${proof ? `&proof=${encodeURIComponent(proof)}` : ""}`;

/** The published proof that IS this playground theorem (same file stem and
 theorem name), if the site has one. */
export const readFor = (e: PlayEntry, reads: ReadEntry[]) =>
  reads.find((r) => r.name === e.name && r.proof === e.theorem) ?? null;

/** The playground theorem that IS this published proof, if there is one. */
export const playFor = (file: string, proof: string | undefined, plays: PlayEntry[]) =>
  plays.find((e) => e.name === file && (proof === undefined || e.theorem === proof)) ?? null;
