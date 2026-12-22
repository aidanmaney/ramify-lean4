// The OVERLAY layer's pieces (HTML rewrite, stage 4). The overlays are HTML
// elements placed in the tree's own coordinates; what is still drawn as
// vector ink (the pills' chips, which are shared with the nodes' frontier
// chips, and the mark tab over an editor) sits in an `OverlayInk` island —
// the node layer's idiom: a 1px svg at the origin that paints past its own
// box and takes no pointer events but where its children ask for them.
import type { CSSProperties, ReactNode } from "react";

export function OverlayInk({ children }: { children: ReactNode }) {
  return (
    <svg
      width={1}
      height={1}
      overflow="visible"
      style={{ position: "absolute", left: 0, top: 0, pointerEvents: "none" }}
    >
      <g style={{ pointerEvents: "auto" }}>{children}</g>
    </svg>
  );
}

/** A dashed rule `dash` on, `gap` off — SVG's `strokeDasharray` exactly,
 which a CSS `dashed` border is not (its dash length is the browser's). The
 rule is centred on the line it draws, as a stroke is. */
function dashedRule(
  color: string,
  dash: number,
  gap: number,
  vertical: boolean,
): CSSProperties {
  return {
    backgroundImage: `repeating-linear-gradient(${
      vertical ? "to bottom" : "to right"
    }, ${color} 0 ${dash}px, transparent ${dash}px ${dash + gap}px)`,
  };
}

/** A horizontal or vertical dashed segment from (x0, y0) to (x1, y1), one
 coordinate shared, `sw` wide. */
export function DashedSegment({
  x0,
  y0,
  x1,
  y1,
  color,
  sw = 1,
  dash,
  gap,
}: {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  color: string;
  sw?: number;
  dash: number;
  gap: number;
}) {
  const vertical = x0 === x1;
  const style: CSSProperties = vertical
    ? {
        left: x0 - sw / 2,
        top: Math.min(y0, y1),
        width: sw,
        height: Math.abs(y1 - y0),
      }
    : {
        left: Math.min(x0, x1),
        top: y0 - sw / 2,
        width: Math.abs(x1 - x0),
        height: sw,
      };
  return (
    <div
      style={{
        position: "absolute",
        ...style,
        ...dashedRule(color, dash, gap, vertical),
        // A run drawn right-to-left starts its dashes at its START, as the
        // path's did: the pattern is mirrored for it.
        transform:
          (vertical ? y1 < y0 : x1 < x0)
            ? vertical
              ? "scaleY(-1)"
              : "scaleX(-1)"
            : undefined,
      }}
    />
  );
}
