import {
  LM,
  HAND_CONNECTIONS,
  PINCH_THRESHOLD,
  PINCH_RELEASE_THRESHOLD,
  PINCH_CONFIRM_FRAMES,
  FRAME_PADDING,
} from "./constants.js";

const FIST_PAIRS = [
  [LM.INDEX_TIP, LM.INDEX_MCP],
  [LM.MIDDLE_TIP, LM.MIDDLE_MCP],
  [LM.RING_TIP, LM.RING_MCP],
  [LM.PINKY_TIP, LM.PINKY_MCP],
];

const SLOT_LABELS = ["A", "B"];
const SLOT_STALE_MS = 450;

export function dist2D(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

export function isPinching(landmarks) {
  return dist2D(landmarks[LM.THUMB_TIP], landmarks[LM.INDEX_TIP]) < PINCH_THRESHOLD;
}

export function isFist(landmarks) {
  const wrist = landmarks[LM.WRIST];
  let curled = 0;
  for (let i = 0; i < FIST_PAIRS.length; i++) {
    const [tipIdx, mcpIdx] = FIST_PAIRS[i];
    if (dist2D(landmarks[tipIdx], wrist) < dist2D(landmarks[mcpIdx], wrist)) {
      curled++;
    }
  }
  return curled >= 4;
}

export function computeHandFrame(indexPxA, indexPxB, canvasWidth, canvasHeight) {
  const minX = Math.min(indexPxA.x, indexPxB.x) - FRAME_PADDING;
  const maxX = Math.max(indexPxA.x, indexPxB.x) + FRAME_PADDING;
  const minY = Math.min(indexPxA.y, indexPxB.y) - FRAME_PADDING;
  const maxY = Math.max(indexPxA.y, indexPxB.y) + FRAME_PADDING;

  const x = Math.max(0, minX);
  const y = Math.max(0, minY);
  const width = Math.min(canvasWidth, maxX) - x;
  const height = Math.min(canvasHeight, maxY) - y;

  return { x, y, width, height };
}

function createEmptyLandmarks() {
  const arr = new Array(21);
  for (let i = 0; i < 21; i++) {
    arr[i] = { x: 0, y: 0 };
  }
  return arr;
}

function createSlot(label) {
  return {
    label,
    active: false,
    lastSeenAt: 0,
    handedness: null,
    smoothed: createEmptyLandmarks(),
    mirroredPx: createEmptyLandmarks(),
    pinching: false,
    pinchRaw: false,
    pinchFrames: 0,
    justConfirmedPinch: false,
    fist: false,
    indexPx: { x: 0, y: 0 },
    thumbPx: { x: 0, y: 0 },
    pinchMidPx: { x: 0, y: 0 },
  };
}

function readHandednessLabel(handednesses, index) {
  if (!handednesses || !handednesses[index] || !handednesses[index][0]) {
    return null;
  }
  return handednesses[index][0].categoryName || null;
}

export class HandGestureTracker {
  constructor() {
    this.slots = [createSlot(SLOT_LABELS[0]), createSlot(SLOT_LABELS[1])];
    this.activeSlots = [];
  }

  reset() {
    for (const slot of this.slots) {
      slot.active = false;
      slot.lastSeenAt = 0;
      slot.handedness = null;
      slot.pinching = false;
      slot.pinchRaw = false;
      slot.pinchFrames = 0;
      slot.justConfirmedPinch = false;
      slot.fist = false;
    }
    this.activeSlots.length = 0;
  }

  /**
   * Matches detected hands to persistent A/B slots, smooths landmarks with
   * velocity-adaptive EMA, and evaluates pinch hysteresis and fist gestures.
   */
  update(result, canvasWidth, canvasHeight, nowMs) {
    const hands = (result && result.landmarks) || [];
    const handednesses = (result && result.handednesses) || null;
    this.activeSlots.length = 0;

    for (const slot of this.slots) {
      slot.active = false;
      slot.justConfirmedPinch = false;
    }

    if (hands.length === 0) {
      return this.activeSlots;
    }

    const assignedSlotIdx = new Array(hands.length).fill(-1);
    const slotTaken = [false, false];

    // Prefer matching by recent wrist proximity / handedness so hands A and B do not swap mid-drag.
    for (let h = 0; h < hands.length && h < 2; h++) {
      const lm = hands[h];
      const hName = readHandednessLabel(handednesses, h);
      let bestSlot = -1;
      let bestScore = Infinity;

      for (let s = 0; s < 2; s++) {
        if (slotTaken[s]) continue;
        const slot = this.slots[s];
        if (nowMs - slot.lastSeenAt > SLOT_STALE_MS) continue;

        const wristDist = dist2D(lm[LM.WRIST], slot.smoothed[LM.WRIST]);
        const handedPenalty =
          hName && slot.handedness && hName !== slot.handedness ? 0.25 : 0;
        const score = wristDist + handedPenalty;

        if (score < 0.4 && score < bestScore) {
          bestScore = score;
          bestSlot = s;
        }
      }

      if (bestSlot !== -1) {
        assignedSlotIdx[h] = bestSlot;
        slotTaken[bestSlot] = true;
      }
    }

    for (let h = 0; h < hands.length && h < 2; h++) {
      if (assignedSlotIdx[h] !== -1) continue;
      for (let s = 0; s < 2; s++) {
        if (!slotTaken[s]) {
          assignedSlotIdx[h] = s;
          slotTaken[s] = true;
          break;
        }
      }
    }

    for (let h = 0; h < hands.length && h < 2; h++) {
      const slot = this.slots[assignedSlotIdx[h]];
      const rawLm = hands[h];
      const isFresh = nowMs - slot.lastSeenAt > SLOT_STALE_MS;

      let alpha = 1;
      if (!isFresh) {
        const motion = Math.max(
          dist2D(rawLm[LM.INDEX_TIP], slot.smoothed[LM.INDEX_TIP]),
          dist2D(rawLm[LM.WRIST], slot.smoothed[LM.WRIST])
        );
        // Smooth slow jitter aggressively while keeping rapid drags responsive.
        const t = Math.min(1, Math.max(0, (motion - 0.004) / 0.026));
        alpha = 0.34 + t * 0.48;
      }

      for (let i = 0; i < 21; i++) {
        const src = rawLm[i];
        const dst = slot.smoothed[i];
        if (alpha === 1) {
          dst.x = src.x;
          dst.y = src.y;
        } else {
          dst.x += (src.x - dst.x) * alpha;
          dst.y += (src.y - dst.y) * alpha;
        }

        const px = slot.mirroredPx[i];
        px.x = (1 - dst.x) * canvasWidth;
        px.y = dst.y * canvasHeight;
      }

      slot.active = true;
      slot.lastSeenAt = nowMs;
      slot.handedness = readHandednessLabel(handednesses, h);

      const indexPx = slot.mirroredPx[LM.INDEX_TIP];
      const thumbPx = slot.mirroredPx[LM.THUMB_TIP];
      slot.indexPx.x = indexPx.x;
      slot.indexPx.y = indexPx.y;
      slot.thumbPx.x = thumbPx.x;
      slot.thumbPx.y = thumbPx.y;
      slot.pinchMidPx.x = (indexPx.x + thumbPx.x) * 0.5;
      slot.pinchMidPx.y = (indexPx.y + thumbPx.y) * 0.5;

      slot.fist = isFist(slot.smoothed);

      const pinchDist = dist2D(slot.smoothed[LM.THUMB_TIP], slot.smoothed[LM.INDEX_TIP]);
      const prevPinching = slot.pinching;
      const nextRawPinch = prevPinching
        ? pinchDist < PINCH_RELEASE_THRESHOLD
        : pinchDist < PINCH_THRESHOLD;

      slot.pinchRaw = nextRawPinch && !slot.fist;
      if (slot.pinchRaw) {
        slot.pinchFrames += 1;
        slot.pinching = prevPinching || slot.pinchFrames >= PINCH_CONFIRM_FRAMES;
        if (!prevPinching && slot.pinching) {
          slot.justConfirmedPinch = true;
        }
      } else {
        slot.pinchFrames = 0;
        slot.pinching = false;
      }

      this.activeSlots.push(slot);
    }

    return this.activeSlots;
  }
}

export function isPointInBox(px, py, box) {
  if (!box) return false;
  return (
    px >= box.x &&
    px <= box.x + box.width &&
    py >= box.y &&
    py <= box.y + box.height
  );
}

export function drawHandSkeleton(ctx, landmarksPx, opts = {}) {
  const {
    strokeStyle = "rgba(255, 255, 255, 0.92)",
    dotStyle = "#ffffff",
    lineWidth = 2.6,
    glowColor = "rgba(255, 255, 255, 0.65)",
  } = opts;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = 8;
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;

  for (let i = 0; i < HAND_CONNECTIONS.length; i++) {
    const [iA, iB] = HAND_CONNECTIONS[i];
    const a = landmarksPx[iA];
    const b = landmarksPx[iB];
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  ctx.shadowBlur = 4;
  ctx.fillStyle = dotStyle;
  for (let i = 0; i < landmarksPx.length; i++) {
    const p = landmarksPx[i];
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function drawPinchReticle(ctx, slot, isDragging = false) {
  const target = isDragging ? slot.indexPx : slot.pinchMidPx;
  ctx.save();
  if (slot.pinching) {
    ctx.strokeStyle = isDragging ? "#5fae6e" : "#f5c518";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(target.x, target.y, isDragging ? 14 : 11, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = isDragging ? "#5fae6e" : "#f5c518";
    ctx.beginPath();
    ctx.arc(target.x, target.y, 4, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.strokeStyle = "rgba(234, 229, 214, 0.72)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(slot.indexPx.x, slot.indexPx.y, 6, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawTrackingMarkers(ctx, activeSlots) {
  for (let i = 0; i < activeSlots.length; i++) {
    const slot = activeSlots[i];
    drawPinchReticle(ctx, slot, false);
  }
}

export function drawHandsOverBoard(ctx, activeSlots, boardBox, activeDragHand) {
  if (!boardBox || activeSlots.length === 0) return;

  for (let i = 0; i < activeSlots.length; i++) {
    const slot = activeSlots[i];
    let overBoard = false;
    for (let j = 0; j < slot.mirroredPx.length; j++) {
      const p = slot.mirroredPx[j];
      if (isPointInBox(p.x, p.y, boardBox)) {
        overBoard = true;
        break;
      }
    }
    if (overBoard) {
      drawHandSkeleton(ctx, slot.mirroredPx);
      drawPinchReticle(ctx, slot, activeDragHand === slot.label);
    }
  }
}
