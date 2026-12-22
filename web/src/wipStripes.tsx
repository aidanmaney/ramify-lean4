// WORK IN PROGRESS, drawn as construction stripes (owner, 2026-12-22: the
// dashed `sorry` chip "looks amateurish… maybe construction stripes?"). One
// pattern, in user space, so stripes line up across every box that wears it:
// the `sorry` frontier chip and a `sorry`/`admit` step already in the tree,
// so the chip looks like what it inserts. Quiet diagonal bands of the
// theme's warning ink (`--ptw-warn`) over the box's own fill. The word on top
// crosses the bands, so it is drawn in the tree's own text ink, never the
// `sorry` token's red (3.1:1 on a band in the owner's theme): the stripes say
// "unfinished", the word only has to be read. `probe contrast` holds it.

const WIP_ID = "ptw-wip-stripes";

/** The pattern's fill, for any `<rect>` in the frame. */
export const WIP_FILL = `url(#${WIP_ID})`;

/** Band width and period, px. */
const BAND = 4;
const PERIOD = 10;
/** How strong the bands are over the box's fill. */
export const WIP_OPACITY = 0.18;

/** Render once per view, beside `SquigglePatterns`; the id is document-wide,
 so every svg in the frame can use it. */
export function WipPattern() {
  return (
    <defs>
      <pattern
        id={WIP_ID}
        patternUnits="userSpaceOnUse"
        width={PERIOD}
        height={PERIOD}
        patternTransform="rotate(45)"
      >
        <rect
          x={0}
          y={0}
          width={BAND}
          height={PERIOD}
          fill="var(--ptw-warn)"
          fillOpacity={WIP_OPACITY}
        />
      </pattern>
    </defs>
  );
}
