// The hover preview of `brief` (2026-12-22): the words brief would hide fade
// where they stand. A CSS mask on the label, so it holds over any box ink
// (stripes, washes) and on both label paths, and nothing is laid out again.
import type { CSSProperties } from "react";
import { collapseLabel } from "./briefLabel";
import { LINE_H, NODE_FONT_PX, measureText } from "./layout";
import { lineOffsets } from "./taggedText";
import { DISABLED_OPACITY } from "./theme";

/** The label ranges `brief` does not keep: exactly the complement of
    `collapseLabel`'s `keep`, or null where brief leaves the label alone. */
export function briefGaps(
  label: string,
  form?: string,
): [number, number][] | null {
  const c = collapseLabel(label, form);
  if (!c) return null;
  const gaps: [number, number][] = [];
  let pos = 0;
  for (const k of c.keep) {
    if (k.srcAt > pos) gaps.push([pos, k.srcAt]);
    pos = Math.max(pos, k.srcAt + k.len);
  }
  if (pos < label.length) gaps.push([pos, label.length]);
  return gaps;
}

/** One gradient per drawn line, opaque where the words stay. */
export function briefFade(
  label: string,
  form: string | undefined,
  lines: { text: string; indent: number }[],
): CSSProperties | null {
  const gaps = briefGaps(label, form);
  const offs = gaps && lineOffsets(label, lines.map((l) => l.text));
  if (!gaps || !offs) return null;
  const faded = `rgba(0,0,0,${DISABLED_OPACITY})`;
  const layers = offs.map(([lo, hi], j) => {
    const x = (at: number) =>
      `${lines[j].indent + measureText(label.slice(lo, at), NODE_FONT_PX)}px`;
    const stops = ["#000 0"];
    for (const [ga, gb] of gaps) {
      const a = Math.max(ga, lo);
      const b = Math.min(gb, hi);
      if (a >= b) continue;
      stops.push(`#000 ${x(a)}`, `${faded} ${x(a)}`, `${faded} ${x(b)}`, `#000 ${x(b)}`);
    }
    stops.push("#000 100%");
    return `linear-gradient(to right, ${stops.join(", ")})`;
  });
  return {
    maskImage: layers.join(", "),
    maskSize: `100% ${LINE_H}px`,
    maskPosition: layers.map((_, j) => `0 ${j * LINE_H}px`).join(", "),
    maskRepeat: "no-repeat",
  };
}
