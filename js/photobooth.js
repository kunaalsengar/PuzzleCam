import {
  PHOTOBOOTH_CONTRAST_ALPHA,
  PHOTOBOOTH_BRIGHTNESS_BETA,
  PHOTOBOOTH_NOISE_STD,
  STRIP_FILE_BORDER,
  STRIP_FILE_GAP,
  STRIP_FILE_BG,
} from "./constants.js";

// Precompute a pool of Box-Muller Gaussian samples with std = PHOTOBOOTH_NOISE_STD
// so live preview grain avoids 200k+ trig/log calls per frame without changing grain statistics.
const NOISE_POOL_SIZE = 16384;
const NOISE_POOL = new Float32Array(NOISE_POOL_SIZE);

for (let i = 0; i < NOISE_POOL_SIZE; i++) {
  const u1 = Math.random() || 1e-6;
  const u2 = Math.random();
  const z0 = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  NOISE_POOL[i] = z0 * PHOTOBOOTH_NOISE_STD;
}

export function applyPhotoboothEffect(imageData) {
  const d = imageData.data;
  let noiseIdx = Math.floor(Math.random() * NOISE_POOL_SIZE);
  const stride = 17;

  for (let i = 0; i < d.length; i += 4) {
    const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    let v = gray * PHOTOBOOTH_CONTRAST_ALPHA + PHOTOBOOTH_BRIGHTNESS_BETA;
    v += NOISE_POOL[noiseIdx];
    noiseIdx = (noiseIdx + stride) & (NOISE_POOL_SIZE - 1);
    if (v < 0) v = 0;
    else if (v > 255) v = 255;
    d[i] = d[i + 1] = d[i + 2] = v;
  }

  return imageData;
}

export function applyBWInsideBox(ctx, canvasWidth, canvasHeight, box) {
  const x = Math.max(0, Math.round(box.x));
  const y = Math.max(0, Math.round(box.y));
  const w = Math.min(canvasWidth - x, Math.round(box.width));
  const h = Math.min(canvasHeight - y, Math.round(box.height));
  if (w <= 0 || h <= 0) return;

  const region = ctx.getImageData(x, y, w, h);
  applyPhotoboothEffect(region);
  ctx.putImageData(region, x, y);
}

export function captureMirroredPhotoboothCrop(videoEl, canvasWidth, canvasHeight, box) {
  const mirroredFrame = document.createElement("canvas");
  mirroredFrame.width = canvasWidth;
  mirroredFrame.height = canvasHeight;
  const mirroredCtx = mirroredFrame.getContext("2d");

  mirroredCtx.save();
  mirroredCtx.translate(mirroredFrame.width, 0);
  mirroredCtx.scale(-1, 1);
  mirroredCtx.drawImage(videoEl, 0, 0, mirroredFrame.width, mirroredFrame.height);
  mirroredCtx.restore();

  const cropCanvas = document.createElement("canvas");
  cropCanvas.width = Math.max(1, Math.round(box.width));
  cropCanvas.height = Math.max(1, Math.round(box.height));
  const cropCtx = cropCanvas.getContext("2d");

  cropCtx.drawImage(
    mirroredFrame,
    box.x,
    box.y,
    box.width,
    box.height,
    0,
    0,
    cropCanvas.width,
    cropCanvas.height
  );

  const fullImageData = cropCtx.getImageData(0, 0, cropCanvas.width, cropCanvas.height);
  applyPhotoboothEffect(fullImageData);
  cropCtx.putImageData(fullImageData, 0, 0);

  return cropCanvas;
}

export function exportPhotoStripPng(entries) {
  if (!entries || entries.length === 0) return;

  const targetW = entries[0].canvas.width;
  const scaledHeights = entries.map((entry) =>
    Math.round(entry.canvas.height * (targetW / entry.canvas.width))
  );

  const footerPad = 28;
  const totalH =
    STRIP_FILE_BORDER * 2 +
    scaledHeights.reduce((sum, h) => sum + h, 0) +
    STRIP_FILE_GAP * (entries.length - 1) +
    footerPad;
  const totalW = targetW + STRIP_FILE_BORDER * 2;

  const stripCanvas = document.createElement("canvas");
  stripCanvas.width = totalW;
  stripCanvas.height = totalH;
  const stripCtx = stripCanvas.getContext("2d");

  stripCtx.fillStyle = STRIP_FILE_BG;
  stripCtx.fillRect(0, 0, totalW, totalH);

  let cursorY = STRIP_FILE_BORDER;
  entries.forEach((entry, i) => {
    const h = scaledHeights[i];
    stripCtx.drawImage(entry.canvas, STRIP_FILE_BORDER, cursorY, targetW, h);
    cursorY += h + STRIP_FILE_GAP;
  });

  stripCtx.save();
  stripCtx.fillStyle = "#5a554c";
  stripCtx.font = `600 ${Math.max(10, Math.round(targetW * 0.03))}px 'IBM Plex Mono', monospace`;
  stripCtx.textAlign = "center";
  stripCtx.textBaseline = "middle";
  stripCtx.fillText(
    "PUZZLECAM // KUNAL SENGAR",
    totalW / 2,
    totalH - STRIP_FILE_BORDER * 0.55
  );
  stripCtx.restore();

  stripCanvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `puzzlecam-strip-${Date.now()}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }, "image/png");
}
