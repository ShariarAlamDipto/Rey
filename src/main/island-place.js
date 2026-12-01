'use strict';
// Where the island sits along the top edge. Positions are stored as the island's CENTRE, so a
// change to the window's width can never push a saved island off-centre.

const SNAP_PX = 24; // a drag that ends this close to the middle snaps to it

/** Left edge for an island of `width` centred at `cx` inside `area`, snapped to the middle when close. */
function islandLeft(cx, width, area) {
  const middle = area.x + area.width / 2;
  const centre = Math.abs(cx - middle) <= SNAP_PX ? middle : cx;
  const left = Math.round(centre - width / 2);
  return Math.min(Math.max(left, area.x), area.x + area.width - width);
}

/** The saved centre, or null to start centred. Old saves held a left edge ({x}) and are dropped. */
function savedCentre(pos) {
  return pos && Number.isFinite(pos.cx) ? pos.cx : null;
}

module.exports = { islandLeft, savedCentre, SNAP_PX };
