// The chips' shared measures: a pill chip's height and gap, the base chip width and font, the width
// of a chip for a given glyph, and the FRONTIER lane's own (an open goal's next-step slot and the
// chips beside it). Read by the chips themselves and by the tree's own chip lane.
import { CHIP_LANE_H, NODE_FONT_PX, NODE_PAD, measureText } from "./layout";

/** A chip inside a pill (armed delete, proposal, selection, picker). */
export const CHIP_H = 15;

/** THE FRONTIER LANE under an open goal is a row of small TACTIC BOXES:
 the next-step slot and the `sorry`/`calc`/step chips beside it are each the
 box the tree would draw for that step — a one-line tactic's height
 (`CHIP_LANE_H`), the tree's code font at the tree's size, a tactic's own
 padding and corner, the same gap between them. Owner, 2026-12-22: a slot
 twice the width of a `sorry` chip in smaller text, one outlined and one not,
 did not read as a pair, and the `sorry` stripes were too small to notice. */
export const FRONTIER_H = CHIP_LANE_H;
export const FRONTIER_FONT_PX = NODE_FONT_PX;
/** Where a lane chip's text starts: a tactic box's own padding. */
export const LANE_PAD_X = NODE_PAD;
/** The gap between two chips in the lane. */
export const LANE_GAP = 8;
/** A lane chip carrying `glyph`, in the tree's code font. */
export const laneChipWidth = (glyph: string) =>
  Math.ceil(measureText(glyph, FRONTIER_FONT_PX)) + 2 * LANE_PAD_X;
/** The next-step slot: an EMPTY tactic box with a caret where the text would
 start. As wide as the `sorry` chip beside it, so the two read as a pair. */
export const SLOT_PAD_X = LANE_PAD_X;
export const slotWidth = () => laneChipWidth("sorry");

export const CHIP_GAP = 6;

export const CHIP_W_ADD = 20;

export const CHIP_FONT_PX = 10;

const CHIP_PAD_X = 6;

export const chipWidth = (glyph: string, fontPx: number) =>
  Math.max(CHIP_W_ADD, measureText(glyph, fontPx) + 2 * CHIP_PAD_X);
