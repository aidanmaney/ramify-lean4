import type { ReactNode } from "react";
import { getCodeFontFamily } from "./layout";
import { quotedTickRuns, tickRuns } from "./ticks";

/** `text` with its `…` spans drawn in the code font (the rule: ticks.ts).
 `quoted`: the text is Lean's, not ours, so only a sure span counts. */
export function CodeText({
  text,
  quoted = false,
}: {
  text: string;
  quoted?: boolean;
}): ReactNode {
  const runs = quoted ? quotedTickRuns(text) : tickRuns(text);
  if (runs.length === 1) return text;
  const fam = getCodeFontFamily();
  return runs.map((r, i) =>
    i % 2 === 0 ? (
      r
    ) : (
      <code
        key={i}
        // The infoview gives `code` a chip of its own: none here (ticks.ts).
        style={{
          fontFamily: fam,
          fontSize: "0.94em",
          textTransform: "none",
          background: "none",
          padding: 0,
          color: "inherit",
        }}
      >
        {r}
      </code>
    ),
  );
}
