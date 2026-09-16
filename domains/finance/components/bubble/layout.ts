// ── Bubble layout ───────────────────────────────────────────────────────────
//
// Multi-band, size-correlated circle-packing layout for the redesigned
// budget bubble view. Pure TS, no external packing library.
//
// Hard rule: outward radius from the center bubble's edge correlates
// with peer size, descending — larger peers land in the innermost
// band (band1), smaller peers are actively pushed to band2/band3. The
// rule produces an irregular scatter rather than a uniform ring.
//
// Pinned nodes (Inversiones, Ahorros) are exempt from the size-based
// radius rule: they keep a reserved slot in band1, on the horizontal
// axis at y = cy, regardless of their size rank.

import type { BudgetTreeNode } from '../../hooks/useBudgetTree';
import { cupcakeBubble, type BubblePalette } from '@/shared/ui/theme/bubbleTokens';

// ── Tunables ───────────────────────────────────────────────────────────────

/** Maximum number of visible peers at any one level. Beyond this,
 *  the smallest remainder is collapsed into a single "+N más" bubble. */
export const MAX_VISIBLE_PEERS = 7;

/** Minimum radius for any peer bubble, in pixels. */
const MIN_PEER_R = 36;

/** Maximum radius for any peer bubble, as a fraction of the center
 *  bubble's radius. */
const MAX_PEER_R_RATIO = 0.88;

/** Fixed slot offset for the two pinned bubbles (Inversiones,
 *  Ahorros) on the horizontal axis at y = cy, relative to the
 *  centerR + maxR. */
const PINNED_AXIS_OFFSET = 24;

/** Inner-band minimum distance from the center bubble's edge, in
 *  pixels, before the first peer slot. */
const BAND1_INNER_MARGIN = 16;

/** Minimum gap between any two bubbles, in pixels. Visual breathing
 *  room — without this the edges look like they're touching. */
const BUBBLE_GAP = 12;

/** Minimum gap between a bubble and the canvas edge, in pixels. */
const EDGE_GAP = 12;

/** Number of candidate angles per band (~12° increments, with the
 *  per-band rotation offset accounting for the band identity). */
const CANDIDATES_PER_BAND = 30;

/** Per-candidate angle jitter, in degrees. Deterministic per index
 *  to keep the layout stable across re-renders. */
const ANGLE_JITTER_DEG = 2;

/** Per-band rotational offset, in degrees. Each band is rotated
 *  relative to the previous one so the angle rays don't align. */
const BAND_ROTATION_DEG = 6;

// ── Types ──────────────────────────────────────────────────────────────────

export type BubbleNode = {
  /** Stable id for React keys and the overflow-bubble synthesis. */
  id: string;
  name: string;
  /** P (planned) for the current level. The displayed "P:" label
   *  uses this raw value (can be 0 for budget-less categories
   *  with expenses). */
  P: number;
  /** R (realized) for the current level. The displayed "R:" label
   *  and the wave fill's ratio use this. */
  R: number;
  /** Size map input. The packer uses this (not `P`) to determine
   *  the bubble's radius, so a budget-less category with
   *  expenses (P=0, R≠0) still has a visible bubble. Defaults
   *  to `max(P, |R|, 1)` if not set. */
  sizeAmount?: number;
  /** Color for the bubble's base fill. */
  color: string;
  /** Whether this node has children (used for the tap behavior). */
  hasChildren: boolean;
  /** Category pillar classification. Used by the ratio calculation
   *  to scope no-budget overflow fill to expense categories only. */
  pillar?: 'income' | 'expense' | 'savings' | 'investment';
  /** Whether this node is an anchored peer (Inversiones / Ahorros),
   *  which always gets a guaranteed slot in band1. */
  isPinned?: boolean;
  /** Tag identifying the pinned slot, e.g. 'pinned-investment' or
   *  'pinned-savings'. */
  pinnedSlot?: 'investment' | 'savings';
  /** Tag identifying the overflow bubble, e.g. '+N más'. */
  isOverflow?: boolean;
  /** Items hidden behind the overflow bubble (only set when
   *  isOverflow=true). */
  overflowItems?: BubbleNode[];
  /** Tag identifying the collapse-back bubble, e.g. '‹ menos'. */
  isCollapse?: boolean;
};

export type PlacedBubble = {
  node: BubbleNode;
  x: number;
  y: number;
  r: number;
  band: 1 | 2 | 3;
};

export type Layout = {
  /** Center position. The center bubble is always at this exact
   *  coordinate at every depth (the "centering rule"). */
  center: { x: number; y: number; r: number };
  peers: PlacedBubble[];
  /** The "‹ menos" collapse-back bubble (only present when the
   *  overflow set is currently expanded in place). */
  collapse?: PlacedBubble;
};

// ── Constants ──────────────────────────────────────────────────────────────

/** The literal screen position of the center bubble. Matches the
 *  mockup at bubble_redesign_mockup.html:520.
 *
 *  Expressed as a fraction of the canvas so the layout is
 *  resolution-independent. */
const CENTER_X_FRACTION = 0.5;
const CENTER_Y_FRACTION = 0.42;

// ── Public API ─────────────────────────────────────────────────────────────

/**
 * Lay out a single level: the center bubble + its peers.
 *
 * `pinned` is the subset of `peers` that always get a guaranteed
 * visible slot in band1 (Inversiones, Ahorros). `rest` is the rest
 * of the peer set, sorted externally by size (P) descending. The
 * packer trusts the input order and does not re-sort.
 *
 * The result is memoizable on `(canvasW, canvasH, pinned.length,
 * rest.length, peerSetHash)`.
 */
export function layoutBubbleLevel(args: {
  canvasW: number;
  canvasH: number;
  pinned: BubbleNode[];
  rest: BubbleNode[];
  /** Pre-sorted (largest first). Pinned nodes should NOT be in this
   *  list. */
  /** When the user has expanded the overflow bubble in place, this
   *  is the visible peer set (the overflow remainder) and a
   *  collapse-back bubble is added. */
  overflowExpandedItems?: BubbleNode[];
  /** Theme-keyed chrome palette. Defaults to cupcake (the historically
   *  rendered values) so unit tests exercise unchanged output. */
  palette?: BubblePalette;
}): Layout {
  const { canvasW, canvasH, pinned, rest } = args;
  const palette = args.palette ?? cupcakeBubble;

  if (canvasW < 10 || canvasH < 10) {
    return {
      center: { x: canvasW / 2, y: canvasH / 2, r: 0 },
      peers: [],
    };
  }

  const cx = canvasW * CENTER_X_FRACTION;
  const cy = canvasH * CENTER_Y_FRACTION;

  // The size range is derived from the *full* peer set (pinned + rest
  // + overflow-expanded if any), so the size band is consistent within
  // the level. The "‹ menos" collapse bubble and the overflow synthesis
  // both use the same `maxR` so they look like a normal peer.
  const sizeSource: BubbleNode[] = [
    ...pinned,
    ...rest,
    ...(args.overflowExpandedItems ?? []),
  ];
  const { maxR, centerR } = computeSizeRange(sizeSource, canvasW, canvasH);

  // Place pinned slots first in band1.
  const placed: PlacedBubble[] = [];
  // `occupied` is the same as `placed` plus a sentinel for the
  // center bubble. Used by `pickBestCandidate` for overlap
  // detection. The center isn't in `placed` because we don't
  // want it to show up in the returned `peers` array.
  const occupied: PlacedBubble[] = [];
  for (const node of pinned) {
    if (!node.isPinned) continue;
    const sign = node.pinnedSlot === 'investment' ? -1 : 1;
    const rawX = cx + sign * (centerR + maxR + PINNED_AXIS_OFFSET);
    const y = cy;
    // Clamp immediately so peers see the actual rendered position
    // (otherwise the post-placement edge-clamp can push pinned into
    // a peer that was placed assuming the unclamped position).
    const x = Math.max(maxR + EDGE_GAP, Math.min(canvasW - maxR - EDGE_GAP, rawX));
    const bubble: PlacedBubble = { node, x, y, r: maxR, band: 1 };
    placed.push(bubble);
    occupied.push(bubble);
  }
  // Center sentinel: included in `occupied` so peers check overlap
  // against it, but NOT in `placed` (so it's not returned as a
  // peer).
  occupied.push({
    node: {
      id: '__center_sentinel__',
      name: '__center__',
      P: 0,
      R: 0,
      color: '',
      hasChildren: false,
    },
    x: cx,
    y: cy,
    r: centerR,
    band: 1,
  });

  // Compute the band candidate set.
  const band1 = makeBandCandidates({
    cx,
    cy,
    centerR,
    maxR,
    band: 1,
    rotationDeg: 0,
  });
  const band2 = makeBandCandidates({
    cx,
    cy,
    centerR,
    maxR,
    band: 2,
    rotationDeg: BAND_ROTATION_DEG,
  });
  const band3 = makeBandCandidates({
    cx,
    cy,
    centerR,
    maxR,
    band: 3,
    rotationDeg: 2 * BAND_ROTATION_DEG,
  });

  // Remove pinned slots from band1's candidate set (so the greedy
  // packer doesn't place a regular peer on top of a pinned bubble).
  const band1Available = band1.filter(
    (c) =>
      !pinned.some((p) => {
        if (!p.isPinned) return false;
        const sign = p.pinnedSlot === 'investment' ? -1 : 1;
        const px = cx + sign * (centerR + maxR + PINNED_AXIS_OFFSET);
        return Math.abs(c.x - px) < 1 && Math.abs(c.y - cy) < 1;
      }),
  );

  // Apply the overflow rule if no in-place expansion is active.
  let visibleNonPinned: BubbleNode[];
  let overflowBubble: BubbleNode | null = null;
  if (args.overflowExpandedItems) {
    // In-place overflow expansion: render the items as peers and add
    // a "‹ menos" collapse-back bubble as the last item.
    visibleNonPinned = args.overflowExpandedItems;
    const collapse: BubbleNode = {
      id: '__collapse__',
      name: '‹ menos',
      P: 1,
      R: 0,
      color: palette.overflow,
      hasChildren: false,
      isCollapse: true,
    };
    // The collapse is sized like the smallest visible peer; this
    // matches the "‹ menos" mockup at bubble_redesign_mockup.html:731.
    const collapseR = Math.max(MIN_PEER_R, maxR * 0.6);
    const collapseBubble: PlacedBubble = {
      node: collapse,
      x: cx,
      y: cy + centerR + collapseR + BAND1_INNER_MARGIN + 40,
      r: collapseR,
      band: 1,
    };
    placed.push(collapseBubble);
    occupied.push(collapseBubble);
  } else {
    const overflowResult = applyOverflowRule(pinned, rest, palette);
    visibleNonPinned = overflowResult.visibleNonPinned;
    overflowBubble = overflowResult.overflowBubble;
  }

  // Compute the per-peer radius map once. Use `sizeAmount`
  // (max of P and |R|, floored at 1) so a budget-less category
  // with expenses (P=0, R≠0) still has a visible bubble. The
  // sort order also uses `sizeAmount` so larger expenses
  // cluster near the center.
  const peerAmounts = visibleNonPinned.map((n) => n.sizeAmount ?? n.P);
  const peerMinP = peerAmounts.length ? Math.min(...peerAmounts) : 0;
  const peerMaxP = peerAmounts.length ? Math.max(...peerAmounts) : 0;

  // Place visible non-pinned peers in descending-size order.
  const sortedNonPinned = [...visibleNonPinned].sort(
    (a, b) => (b.sizeAmount ?? b.P) - (a.sizeAmount ?? a.P),
  );
  for (let i = 0; i < sortedNonPinned.length; i++) {
    const node = sortedNonPinned[i];
    const r = sizeForAmount(
      node.sizeAmount ?? node.P,
      peerMinP,
      peerMaxP,
      MIN_PEER_R,
      maxR,
    );

    // Band eligibility based on size rank:
    //   top 1-2 largest (i < 2): band1 only
    //   mid-rank (i < 60% of total): band1 or band2
    //   smallest: any band, but band2/band3 preferred
    let eligibleBands: number[];
    const total = sortedNonPinned.length;
    if (i < 2 && total >= 4) {
      eligibleBands = [1];
    } else if (i < Math.floor(total * 0.6) + 2) {
      eligibleBands = [1, 2];
    } else {
      eligibleBands = [1, 2, 3];
    }

    const candidates = eligibleBands.flatMap((b) => {
      if (b === 1) return band1Available;
      if (b === 2) return band2;
      return band3;
    });

    const best = pickBestCandidate(candidates, occupied, r, cx, cy, canvasW, canvasH, node);
    if (best) {
      const bubble: PlacedBubble = { node, x: best.x, y: best.y, r, band: best.band };
      placed.push(bubble);
      occupied.push(bubble);
    } else {
      // No pre-computed band candidate fits. Spiral outward from
      // the center to find ANY non-overlapping position within the
      // canvas. If none exists, skip the bubble — better to drop
      // it than to render two bubbles on top of each other (the
      // coche/casa collision the user reported came from the old
      // fixed-position fallback that didn't check overlap).
      const spiral = findSpiralPosition(
        occupied, r, cx, cy, canvasW, canvasH, centerR,
      );
      if (spiral) {
        const bubble: PlacedBubble = {
          node,
          x: spiral.x,
          y: spiral.y,
          r,
          band: 1,
        };
        placed.push(bubble);
        occupied.push(bubble);
      }
      // else: bubble is silently dropped. At MAX_VISIBLE_PEERS=7
      // this should be extremely rare; the user would see fewer
      // bubbles than expected rather than overlapping ones.
    }
  }

  // If an overflow bubble was synthesized, place it as if it were the
  // next item in the size-sorted list.
  if (overflowBubble) {
    const r = Math.max(MIN_PEER_R, maxR * 0.6);
    const candidates = [...band1Available, ...band2, ...band3];
    const best = pickBestCandidate(candidates, occupied, r, cx, cy, canvasW, canvasH, overflowBubble);
    if (best) {
      const bubble: PlacedBubble = { node: overflowBubble, x: best.x, y: best.y, r, band: best.band };
      placed.push(bubble);
      occupied.push(bubble);
    }
  }

  // Apply edge-clamping: pull any placed bubble that ended up too
  // close to the canvas edge back inward.
  for (const p of placed) {
    p.x = Math.max(p.r + EDGE_GAP, Math.min(canvasW - p.r - EDGE_GAP, p.x));
    p.y = Math.max(p.r + EDGE_GAP, Math.min(canvasH - p.r - EDGE_GAP, p.y));
  }

  return {
    center: { x: cx, y: cy, r: centerR },
    peers: placed,
  };
}

// ── Internals ──────────────────────────────────────────────────────────────

function computeSizeRange(
  sizeSource: BubbleNode[],
  canvasW: number,
  canvasH: number,
): { minR: number; maxR: number; centerR: number } {
  const centerR = Math.max(
    56,
    Math.min(canvasW, canvasH) * 0.17,
  );
  const maxR = Math.max(MIN_PEER_R + 4, centerR * MAX_PEER_R_RATIO);
  // `sizeSource` is currently unused for sizing — the per-level
  // size map is derived from the per-level peer set in the
  // caller. Kept in the signature for future use (e.g. if the
  // size range needs to account for the largest pending-recurring
  // contribution to keep the wave level visually consistent).
  void sizeSource;
  return { minR: MIN_PEER_R, maxR, centerR };
}

function sizeForAmount(
  P: number,
  minP: number,
  maxP: number,
  minR: number,
  maxR: number,
): number {
  if (maxP === minP) return (minR + maxR) / 2;
  const t = (P - minP) / (maxP - minP);
  return minR + t * (maxR - minR);
}

type Candidate = { x: number; y: number; band: 1 | 2 | 3 };

function makeBandCandidates(args: {
  cx: number;
  cy: number;
  centerR: number;
  maxR: number;
  band: 1 | 2 | 3;
  rotationDeg: number;
}): Candidate[] {
  const { cx, cy, centerR, maxR, band, rotationDeg } = args;
  const inner = centerR + BAND1_INNER_MARGIN;
  const band1Max = inner + maxR;
  const band2Max = band1Max + maxR;
  const band3Max = band2Max + maxR;
  let minDist: number;
  let maxDist: number;
  if (band === 1) {
    minDist = inner;
    maxDist = band1Max;
  } else if (band === 2) {
    minDist = band1Max;
    maxDist = band2Max;
  } else {
    minDist = band2Max;
    maxDist = band3Max;
  }
  const rotationRad = (rotationDeg * Math.PI) / 180;
  const out: Candidate[] = [];
  for (let i = 0; i < CANDIDATES_PER_BAND; i++) {
    const baseAngle = (i / CANDIDATES_PER_BAND) * 2 * Math.PI;
    // Deterministic per-index jitter, ±ANGLE_JITTER_DEG.
    const jitterRad =
      ((((i * 2654435761) % 1000) / 1000) * 2 - 1) *
      ((ANGLE_JITTER_DEG * Math.PI) / 180);
    const angle = baseAngle + rotationRad + jitterRad;
    const dist = (minDist + maxDist) / 2;
    out.push({
      x: cx + dist * Math.cos(angle),
      y: cy + dist * Math.sin(angle),
      band,
    });
  }
  return out;
}

function pickBestCandidate(
  candidates: Candidate[],
  occupied: PlacedBubble[],
  selfR: number,
  cx: number,
  cy: number,
  canvasW: number,
  canvasH: number,
  selfNode: BubbleNode,
): Candidate | null {
  let best: Candidate | null = null;
  let bestScore = -Infinity;

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];

    // Edge penalty: stay at least selfR + EDGE_GAP from every
    // canvas edge.
    const edgeDist = Math.min(
      c.x - selfR - EDGE_GAP,
      canvasW - c.x - selfR - EDGE_GAP,
      c.y - selfR - EDGE_GAP,
      canvasH - c.y - selfR - EDGE_GAP,
    );
    if (edgeDist < 0) continue;
    const edgeScore = edgeDist;

    // Overlap penalty: must be at least selfR + otherR + BUBBLE_GAP
    // from every already-placed peer, the center sentinel, and
    // the collapse bubble. (The center sentinel is in `occupied`
    // so the regular check applies.) Any candidate that overlaps
    // is SKIPPED entirely — the packer should not place a bubble
    // on top of another, even if the overlap is "small".
    let overlapPenalty = 0;
    let hasOverlap = false;
    for (const p of occupied) {
      const dx = c.x - p.x;
      const dy = c.y - p.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const minDist = selfR + p.r + BUBBLE_GAP;
      if (dist < minDist) {
        hasOverlap = true;
        break;
      }
      // Reward distance to already-placed peers (encourages spread,
      // not stacking).
      overlapPenalty -= (dist - minDist) * 0.3;
    }
    if (hasOverlap) continue;

    // Band preference: small bubbles prefer outer bands, large
    // bubbles prefer inner bands. We don't have band info on the
    // node, so we use the candidate's own band as a soft hint.
    const bandPreference = c.band === 1 ? 0 : c.band === 2 ? 0.5 : 0.8;

    // Angular evenness penalty: avoid all peers at 0/90/180/270.
    const angle = Math.atan2(c.y - cy, c.x - cx);
    const anglePenalty =
      Math.min(
        Math.abs(((angle * 180) / Math.PI) % 90),
        90 - Math.abs(((angle * 180) / Math.PI) % 90),
      ) * 0.05;

    const score =
      edgeScore - overlapPenalty + bandPreference - anglePenalty;

    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  void selfNode;
  return best;
}

/**
 * Spiral fallback: when `pickBestCandidate` returns null (no
 * pre-computed band candidate fits), search for ANY non-overlapping
 * position within the canvas by spiraling outward from the center.
 * This is the last line of defense against bubble collisions — the
 * previous fixed-position fallback (cx, cy + centerR + r + margin)
 * did NOT check overlap and caused the coche/casa collision the user
 * reported. If no non-overlapping spot exists within the canvas, we
 * return null and the caller skips the bubble (better to drop a
 * bubble than to render two on top of each other).
 */
function findSpiralPosition(
  occupied: PlacedBubble[],
  selfR: number,
  cx: number,
  cy: number,
  canvasW: number,
  canvasH: number,
  centerR: number,
): { x: number; y: number } | null {
  const minRadiusFromCenter = centerR + selfR + BUBBLE_GAP;
  // Use the LONGER dimension (not the shorter) as the spiral's
  // upper bound — the canvas is rectangular (e.g. 390×520), so
  // the vertical has far more room than the horizontal. The
  // per-candidate edge check below filters out positions that
  // exceed the shorter dimension. Using `Math.min` here was
  // too conservative and caused the spiral to give up before
  // exploring the vertical space where large bubbles DO fit.
  const maxRadiusFromCenter = Math.max(canvasW, canvasH) / 2 - selfR - EDGE_GAP;
  if (maxRadiusFromCenter < minRadiusFromCenter) return null;

  // Spiral in rings of increasing radius, checking 24 angles per ring.
  const ANGLE_STEPS = 24;
  const RADIUS_STEP = Math.max(8, selfR * 0.25);
  for (let radius = minRadiusFromCenter; radius <= maxRadiusFromCenter; radius += RADIUS_STEP) {
    for (let a = 0; a < ANGLE_STEPS; a++) {
      const angle = (a / ANGLE_STEPS) * Math.PI * 2;
      const x = cx + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius;
      // Edge check.
      if (x - selfR - EDGE_GAP < 0) continue;
      if (x + selfR + EDGE_GAP > canvasW) continue;
      if (y - selfR - EDGE_GAP < 0) continue;
      if (y + selfR + EDGE_GAP > canvasH) continue;
      // Overlap check against every occupied bubble.
      let overlaps = false;
      for (const p of occupied) {
        const dx = x - p.x;
        const dy = y - p.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const minDist = selfR + p.r + BUBBLE_GAP;
        if (dist < minDist) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) return { x, y };
    }
  }
  return null;
}

function applyOverflowRule(
  pinned: BubbleNode[],
  rest: BubbleNode[],
  palette: BubblePalette,
): { visibleNonPinned: BubbleNode[]; overflowBubble: BubbleNode | null } {
  // Pinned nodes do not count against the visible-peer budget.
  const room = MAX_VISIBLE_PEERS - pinned.length;
  if (rest.length <= room) {
    return { visibleNonPinned: rest, overflowBubble: null };
  }
  // Take the largest (room - 1) for placement; the (room)-th slot is
  // the "+N más" overflow synthesis.
  const visible = rest.slice(0, Math.max(0, room - 1));
  const hidden = rest.slice(Math.max(0, room - 1));
  if (hidden.length === 0) {
    return { visibleNonPinned: visible, overflowBubble: null };
  }
  const hiddenP = hidden.reduce(
    (s, n) => s + (n.sizeAmount ?? n.P),
    0,
  );
  const overflowBubble: BubbleNode = {
    id: '__overflow__',
    name: `+${hidden.length} más`,
    P: hidden.reduce((s, n) => s + n.P, 0), // raw sum, can be 0
    R: 0,
    sizeAmount: hiddenP || 1,
    color: palette.overflow,
    hasChildren: false,
    isOverflow: true,
    overflowItems: hidden,
  };
  return { visibleNonPinned: visible, overflowBubble };
}

// ── Tree → BubbleNode mapping ─────────────────────────────────────────────

/**
 * Map a `BudgetTreeNode` from the engine to a `BubbleNode` consumable
 * by the packer. Filters out empty containers and computes the
 * magnitude (`sizeAmount`) used for sizing — `sizeAmount` is the
 * larger of `P` or `|R|`, so a category with expenses but no
 * budget (`P=0, R≠0`) is still sized to a visible bubble, while
 * `P` (the displayed "P:" label value) is the raw planned amount
 * (which can be 0).
 *
 * When `pillar` is given, P/R are taken from the node's
 * pillar-scoped `byPillar` aggregate instead of the signed
 * cross-pillar sum — so a mixed-pillar parent (e.g. "Calderon",
 * an expense parent with an income subcategory) shows only the
 * side the caller is browsing (the outer expense bubble shows
 * 44.13, not the 405.87 income−expense net). The caller still
 * applies the per-leaf R override afterwards where applicable.
 */
export function treeNodeToBubble(
  node: BudgetTreeNode,
  pillar?: 'income' | 'expense' | 'savings' | 'investment',
  isPinned?: { slot: 'investment' | 'savings' },
  palette: BubblePalette = cupcakeBubble,
): BubbleNode | null {
  const scoped = pillar ? node.byPillar?.[pillar] : undefined;
  const planned = scoped ? scoped.planned : node.planned;
  const realized = scoped ? scoped.realized : node.realized;
  // Skip empty containers (no planned, no realized, no children).
  // The canvas decides what to show for these at the navigation level
  // (they show as peers with a "no data" label, but the packer
  // doesn't include them in the size-sorted set).
  const hasNoActivity =
    planned === 0 && realized === 0 && node.childIds.length === 0;
  if (hasNoActivity && !isPinned) {
    return null;
  }
  return {
    id: node.categoryId,
    name: node.name,
    // Display `P` is the raw planned amount — can be 0 for
    // budget-less categories with expenses. The wave fill's
    // ratio formula falls back to NO_BUDGET_OVERFLOW_RATIO for
    // expense categories (P=0, R≠0), rendering a full overflow
    // fill; other categories with P=0 show no wave.
    P: planned,
    R: realized,
    // The size map uses `sizeAmount` (max of P and |R|, floored
    // at 1) so a budget-less category with expenses still has a
    // visible bubble.
    sizeAmount: Math.max(planned, Math.abs(realized), 1),
    color: node.color ?? palette.fallback,
    hasChildren: node.childIds.length > 0,
    pillar: node.pillar,
    ...(isPinned ? { isPinned: true, pinnedSlot: isPinned.slot } : {}),
  };
}
