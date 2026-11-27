import {
  GRID,
  SNAP_DISTANCE_RATIO,
  DISPLACE_ANIM_MS,
  SHATTER_COLS,
  SHATTER_ROWS,
  SHATTER_DURATION_MS,
} from "./constants.js";

function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function createPuzzleState() {
  return {
    boardBox: null,
    pieces: [],
    solved: false,
    tileW: 0,
    tileH: 0,
    fullPhotoboothCanvas: null,
  };
}

export function createShatterState() {
  return {
    active: false,
    startedAt: 0,
    lastFrameAt: 0,
    fragments: [],
    pendingCanvas: null,
  };
}

export function createDragState() {
  return {
    activeHand: null,
    source: null, // "hand" | "pointer" | null
    piece: null,
    offsetX: 0,
    offsetY: 0,
    lostSince: 0,
  };
}

export function isNearOwnCell(piece, box, tileW, tileH) {
  const correctX = box.x + piece.col * tileW;
  const correctY = box.y + piece.row * tileH;
  const dx = piece.x - correctX;
  const dy = piece.y - correctY;
  const tolerance = Math.min(tileW, tileH) * SNAP_DISTANCE_RATIO;
  return Math.hypot(dx, dy) < tolerance;
}

export function clampPieceToBoard(piece, box) {
  if (!box) return;
  piece.x = Math.min(Math.max(piece.x, box.x), box.x + box.width - piece.w);
  piece.y = Math.min(Math.max(piece.y, box.y), box.y + box.height - piece.h);
}

function animateDisplacement(piece, targetX, targetY, box, onSettled) {
  const startX = piece.x;
  const startY = piece.y;
  const startedAt = performance.now();

  piece.displacing = true;

  function step() {
    if (!piece.displacing) return;
    const t = Math.min(1, (performance.now() - startedAt) / DISPLACE_ANIM_MS);
    const eased = 1 - Math.pow(1 - t, 3);

    piece.x = startX + (targetX - startX) * eased;
    piece.y = startY + (targetY - startY) * eased;

    if (t < 1) {
      requestAnimationFrame(step);
    } else {
      piece.x = targetX;
      piece.y = targetY;
      piece.displacing = false;
      clampPieceToBoard(piece, box);
      if (onSettled) onSettled();
    }
  }

  requestAnimationFrame(step);
}

export function displaceCellOccupant(puzzle, piece, targetRow, targetCol) {
  const { boardBox: box, tileW, tileH } = puzzle;
  const cellX = box.x + targetCol * tileW;
  const cellY = box.y + targetRow * tileH;

  const occupant = puzzle.pieces.find((p) => {
    if (p === piece || p.displacing) return false;
    const cx = p.x + p.w / 2;
    const cy = p.y + p.h / 2;
    return (
      cx >= cellX &&
      cx < cellX + tileW &&
      cy >= cellY &&
      cy < cellY + tileH
    );
  });

  if (!occupant) return;
  if (occupant.row === targetRow && occupant.col === targetCol && occupant.placed) {
    return;
  }

  occupant.placed = false;

  const freeCells = [];
  for (let row = 0; row < GRID; row++) {
    for (let col = 0; col < GRID; col++) {
      if (row === targetRow && col === targetCol) continue;
      const cx0 = box.x + col * tileW;
      const cy0 = box.y + row * tileH;
      const taken = puzzle.pieces.some((p) => {
        if (p === occupant || p === piece || p.displacing) return false;
        const cx = p.x + p.w / 2;
        const cy = p.y + p.h / 2;
        return cx >= cx0 && cx < cx0 + tileW && cy >= cy0 && cy < cy0 + tileH;
      });
      if (!taken) freeCells.push({ row, col });
    }
  }

  const targetSlot =
    freeCells.length > 0
      ? freeCells[Math.floor(Math.random() * freeCells.length)]
      : { row: occupant.row, col: occupant.col };

  const jitterX = (Math.random() - 0.5) * tileW * 0.45;
  const jitterY = (Math.random() - 0.5) * tileH * 0.45;
  const targetX = box.x + targetSlot.col * tileW + jitterX;
  const targetY = box.y + targetSlot.row * tileH + jitterY;

  animateDisplacement(occupant, targetX, targetY, box, () => {
    puzzle.solved = reconcilePlacedState(puzzle);
  });
}

export function snapPieceToCell(puzzle, piece) {
  const { boardBox: box, tileW, tileH } = puzzle;
  displaceCellOccupant(puzzle, piece, piece.row, piece.col);
  piece.x = box.x + piece.col * tileW;
  piece.y = box.y + piece.row * tileH;
  if (!piece.placed) {
    piece.snappedAt = performance.now();
  }
  piece.placed = true;
}

export function reconcilePlacedState(puzzle) {
  const { boardBox: box, tileW, tileH, pieces } = puzzle;
  if (!box || !pieces.length) return false;

  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    if (piece.displacing || piece.dragging) continue;
    if (isNearOwnCell(piece, box, tileW, tileH)) {
      if (!piece.placed) {
        piece.snappedAt = performance.now();
      }
      piece.x = box.x + piece.col * tileW;
      piece.y = box.y + piece.row * tileH;
      piece.placed = true;
    } else {
      piece.placed = false;
    }
  }

  return pieces.every((p) => p.placed);
}

export function buildPuzzleFromCapture(puzzle, cropCanvas, box) {
  const tileW = Math.floor(cropCanvas.width / GRID);
  const tileH = Math.floor(cropCanvas.height / GRID);
  const pieces = [];

  for (let row = 0; row < GRID; row++) {
    for (let col = 0; col < GRID; col++) {
      const sx = col * tileW;
      const sy = row * tileH;
      const w = col === GRID - 1 ? cropCanvas.width - sx : tileW;
      const h = row === GRID - 1 ? cropCanvas.height - sy : tileH;

      const pieceCanvas = document.createElement("canvas");
      pieceCanvas.width = w;
      pieceCanvas.height = h;
      pieceCanvas.getContext("2d").drawImage(cropCanvas, sx, sy, w, h, 0, 0, w, h);

      pieces.push({
        row,
        col,
        canvas: pieceCanvas,
        w,
        h,
        x: 0,
        y: 0,
        placed: false,
        dragging: false,
        displacing: false,
        snappedAt: 0,
      });
    }
  }

  const slots = [];
  for (let row = 0; row < GRID; row++) {
    for (let col = 0; col < GRID; col++) {
      slots.push({ row, col, x: box.x + col * tileW, y: box.y + row * tileH });
    }
  }

  // Ensure initial shuffle leaves most tiles unsorted so the user always gets a puzzle to play.
  for (let attempt = 0; attempt < 6; attempt++) {
    shuffleArray(slots);
    const matching = slots.filter((s, idx) => s.row === pieces[idx].row && s.col === pieces[idx].col).length;
    if (matching <= 3) break;
  }

  puzzle.boardBox = { ...box };
  puzzle.pieces = pieces;
  puzzle.tileW = tileW;
  puzzle.tileH = tileH;
  puzzle.fullPhotoboothCanvas = cropCanvas;

  pieces.forEach((piece, i) => {
    piece.x = slots[i].x;
    piece.y = slots[i].y;
    if (isNearOwnCell(piece, puzzle.boardBox, tileW, tileH)) {
      piece.x = puzzle.boardBox.x + piece.col * tileW;
      piece.y = puzzle.boardBox.y + piece.row * tileH;
      piece.placed = true;
    }
  });

  puzzle.solved = pieces.every((p) => p.placed);
}

export function findNearestUnplacedPiece(puzzle, px, py) {
  // First prefer direct hit inside an unplaced piece bounding box.
  for (let i = puzzle.pieces.length - 1; i >= 0; i--) {
    const piece = puzzle.pieces[i];
    if (piece.displacing || piece.placed) continue;
    if (
      px >= piece.x &&
      px <= piece.x + piece.w &&
      py >= piece.y &&
      py <= piece.y + piece.h
    ) {
      return piece;
    }
  }

  // Fallback: generous proximity radius around unplaced piece centers for pinch ergonomics.
  let best = null;
  let bestDist = Infinity;
  for (let i = 0; i < puzzle.pieces.length; i++) {
    const piece = puzzle.pieces[i];
    if (piece.displacing || piece.placed) continue;
    const cx = piece.x + piece.w * 0.5;
    const cy = piece.y + piece.h * 0.5;
    const d = Math.hypot(px - cx, py - cy);
    if (d < Math.max(piece.w, piece.h) * 0.68 && d < bestDist) {
      best = piece;
      bestDist = d;
    }
  }

  return best;
}

export function startPieceDrag(puzzle, drag, source, handLabel, px, py) {
  if (drag.piece) return false;
  const candidate = findNearestUnplacedPiece(puzzle, px, py);
  if (!candidate) return false;

  drag.source = source;
  drag.activeHand = handLabel;
  drag.piece = candidate;
  drag.offsetX = px - candidate.x;
  drag.offsetY = py - candidate.y;
  drag.lostSince = 0;
  candidate.dragging = true;
  candidate.placed = false;
  return true;
}

export function updatePieceDrag(drag, px, py) {
  if (!drag.piece) return;
  drag.piece.x = px - drag.offsetX;
  drag.piece.y = py - drag.offsetY;
  drag.lostSince = 0;
}

export function finishPieceDrag(puzzle, drag) {
  if (!drag.piece) return false;

  const piece = drag.piece;
  piece.dragging = false;

  if (isNearOwnCell(piece, puzzle.boardBox, puzzle.tileW, puzzle.tileH)) {
    snapPieceToCell(puzzle, piece);
  } else {
    clampPieceToBoard(piece, puzzle.boardBox);
    const box = puzzle.boardBox;
    const cx = piece.x + piece.w * 0.5;
    const cy = piece.y + piece.h * 0.5;
    const dropCol = Math.min(
      GRID - 1,
      Math.max(0, Math.floor((cx - box.x) / puzzle.tileW))
    );
    const dropRow = Math.min(
      GRID - 1,
      Math.max(0, Math.floor((cy - box.y) / puzzle.tileH))
    );
    displaceCellOccupant(puzzle, piece, dropRow, dropCol);
  }

  drag.activeHand = null;
  drag.source = null;
  drag.piece = null;
  drag.lostSince = 0;
  puzzle.solved = reconcilePlacedState(puzzle);
  return true;
}

function drawPiece(ctx, piece, nowMs) {
  ctx.save();
  if (piece.dragging) {
    ctx.shadowColor = "rgba(245, 197, 24, 0.85)";
    ctx.shadowBlur = 16;
  }

  ctx.drawImage(piece.canvas, piece.x, piece.y, piece.w, piece.h);

  const justSnapped = piece.placed && nowMs - piece.snappedAt < 340;
  if (piece.dragging) {
    ctx.strokeStyle = "#f5c518";
    ctx.lineWidth = 2.8;
  } else if (justSnapped) {
    ctx.strokeStyle = "#8ee09c";
    ctx.lineWidth = 3;
  } else {
    ctx.strokeStyle = piece.placed ? "#5fae6e" : "rgba(234, 229, 214, 0.55)";
    ctx.lineWidth = 1.4;
  }

  ctx.strokeRect(piece.x, piece.y, piece.w, piece.h);
  ctx.restore();
}

export function drawBoardAndPieces(ctx, puzzle, drag, nowMs) {
  const box = puzzle.boardBox;
  if (!box) return;

  ctx.save();
  ctx.fillStyle = "#080807";
  ctx.fillRect(box.x, box.y, box.width, box.height);

  // Subtle 3x3 guide grid
  ctx.strokeStyle = "rgba(245, 197, 24, 0.2)";
  ctx.lineWidth = 1;
  for (let i = 1; i < GRID; i++) {
    ctx.beginPath();
    ctx.moveTo(box.x + i * puzzle.tileW, box.y);
    ctx.lineTo(box.x + i * puzzle.tileW, box.y + box.height);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(box.x, box.y + i * puzzle.tileH);
    ctx.lineTo(box.x + box.width, box.y + i * puzzle.tileH);
    ctx.stroke();
  }

  // Highlight hovered cell while dragging a piece
  if (drag && drag.piece) {
    const cx = drag.piece.x + drag.piece.w * 0.5;
    const cy = drag.piece.y + drag.piece.h * 0.5;
    const hoverCol = Math.min(GRID - 1, Math.max(0, Math.floor((cx - box.x) / puzzle.tileW)));
    const hoverRow = Math.min(GRID - 1, Math.max(0, Math.floor((cy - box.y) / puzzle.tileH)));
    ctx.fillStyle = "rgba(245, 197, 24, 0.08)";
    ctx.fillRect(
      box.x + hoverCol * puzzle.tileW,
      box.y + hoverRow * puzzle.tileH,
      puzzle.tileW,
      puzzle.tileH
    );
  }
  ctx.restore();

  // Render in three passes to eliminate per-frame array allocations and sorting:
  // 1) placed pieces, 2) unplaced stationary/displacing pieces, 3) active dragged piece on top.
  let draggingPiece = null;
  for (let i = 0; i < puzzle.pieces.length; i++) {
    const p = puzzle.pieces[i];
    if (p.dragging) {
      draggingPiece = p;
    } else if (p.placed) {
      drawPiece(ctx, p, nowMs);
    }
  }
  for (let i = 0; i < puzzle.pieces.length; i++) {
    const p = puzzle.pieces[i];
    if (!p.dragging && !p.placed) {
      drawPiece(ctx, p, nowMs);
    }
  }
  if (draggingPiece) {
    drawPiece(ctx, draggingPiece, nowMs);
  }

  ctx.save();
  ctx.strokeStyle = puzzle.solved ? "#5fae6e" : "#f5c518";
  ctx.lineWidth = 3;
  ctx.strokeRect(box.x, box.y, box.width, box.height);

  if (puzzle.solved) {
    ctx.fillStyle = "rgba(95, 174, 110, 0.16)";
    ctx.fillRect(box.x, box.y, box.width, box.height);

    const fontSize = Math.max(13, Math.min(22, box.width * 0.048));
    const label = "SOLVED — HOLD FIST TO SAVE";
    ctx.font = `600 ${fontSize}px 'IBM Plex Mono', monospace`;
    const metrics = ctx.measureText(label);
    const pillW = Math.min(box.width - 16, metrics.width + 26);
    const pillH = fontSize + 18;
    const cx = box.x + box.width * 0.5;
    const cy = box.y + box.height * 0.5;

    ctx.fillStyle = "rgba(10, 10, 8, 0.84)";
    ctx.fillRect(cx - pillW * 0.5, cy - pillH * 0.5, pillW, pillH);
    ctx.strokeStyle = "#5fae6e";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx - pillW * 0.5, cy - pillH * 0.5, pillW, pillH);

    ctx.fillStyle = "#5fae6e";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, cx, cy, pillW - 12);
  }
  ctx.restore();
}

export function startShatterAnimation(shatter, sourceCanvas, box) {
  const cols = SHATTER_COLS;
  const rows = SHATTER_ROWS;
  const fragW = sourceCanvas.width / cols;
  const fragH = sourceCanvas.height / rows;
  const fragments = [];

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const sx = col * fragW;
      const sy = row * fragH;

      const fragCanvas = document.createElement("canvas");
      fragCanvas.width = Math.max(1, Math.ceil(fragW));
      fragCanvas.height = Math.max(1, Math.ceil(fragH));
      fragCanvas
        .getContext("2d")
        .drawImage(sourceCanvas, sx, sy, fragW, fragH, 0, 0, fragCanvas.width, fragCanvas.height);

      const cx = box.x + sx + fragW / 2;
      const cy = box.y + sy + fragH / 2;
      const boardCx = box.x + box.width / 2;
      const boardCy = box.y + box.height / 2;
      const dirX = cx - boardCx;
      const dirY = cy - boardCy;
      const dirLen = Math.max(1, Math.hypot(dirX, dirY));
      const speed = 90 + Math.random() * 160;

      fragments.push({
        canvas: fragCanvas,
        x: cx,
        y: cy,
        w: fragW,
        h: fragH,
        vx: (dirX / dirLen) * speed + (Math.random() - 0.5) * 40,
        vy: (dirY / dirLen) * speed + (Math.random() - 0.5) * 40 - 60,
        rotation: 0,
        rotationSpeed: (Math.random() - 0.5) * 6,
        gravity: 220 + Math.random() * 80,
      });
    }
  }

  const now = performance.now();
  shatter.fragments = fragments;
  shatter.active = true;
  shatter.startedAt = now;
  shatter.lastFrameAt = now;
}

export function updateAndDrawShatter(ctx, shatter, nowMs) {
  const elapsedMs = nowMs - shatter.startedAt;
  const t = Math.min(1, elapsedMs / SHATTER_DURATION_MS);

  if (t >= 1) {
    return true;
  }

  const dt = Math.min(0.05, Math.max(0.001, (nowMs - shatter.lastFrameAt) / 1000));
  shatter.lastFrameAt = nowMs;
  const fadeStart = 0.45;

  ctx.save();
  for (let i = 0; i < shatter.fragments.length; i++) {
    const frag = shatter.fragments[i];
    frag.x += frag.vx * dt;
    frag.y += frag.vy * dt;
    frag.vy += frag.gravity * dt;
    frag.rotation += frag.rotationSpeed * dt;

    const alpha =
      t < fadeStart ? 1 : Math.max(0, 1 - (t - fadeStart) / (1 - fadeStart));
    const scale = 1 - t * 0.25;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(frag.x, frag.y);
    ctx.rotate(frag.rotation);
    ctx.scale(scale, scale);
    ctx.drawImage(frag.canvas, -frag.w / 2, -frag.h / 2, frag.w, frag.h);
    ctx.restore();
  }
  ctx.restore();

  return false;
}
