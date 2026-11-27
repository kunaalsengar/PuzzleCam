import {
  FREEZE_HOLD_MS,
  FREEZE_GRACE_MS,
  FRAME_GRACE_MS,
  DRAG_LOSS_GRACE_MS,
  COUNTDOWN_SECONDS,
  FIST_HOLD_FRAMES,
  LOAD_TIMEOUT_MS,
  MEDIAPIPE_WASM_URL,
  HAND_LANDMARKER_MODEL_URL,
} from "./js/constants.js";
import {
  HandGestureTracker,
  computeHandFrame,
  drawTrackingMarkers,
  drawHandsOverBoard,
} from "./js/gestures.js";
import {
  applyBWInsideBox,
  captureMirroredPhotoboothCrop,
  exportPhotoStripPng,
} from "./js/photobooth.js";
import {
  createPuzzleState,
  createShatterState,
  createDragState,
  buildPuzzleFromCapture,
  reconcilePlacedState,
  startPieceDrag,
  updatePieceDrag,
  finishPieceDrag,
  drawBoardAndPieces,
  startShatterAnimation,
  updateAndDrawShatter,
} from "./js/puzzle.js";
import { GalleryStrip } from "./js/gallery.js";

const stageEl = document.getElementById("stage");
const videoEl = document.getElementById("webcam");
const canvas = document.getElementById("sceneCanvas");
const ctx = canvas.getContext("2d", { willReadFrequently: true });

const shutterFlashEl = document.getElementById("shutterFlash");
const statusDot = document.getElementById("statusDot");
const statusText = document.getElementById("statusText");
const cameraToggleBtn = document.getElementById("cameraToggleBtn");
const guideToggleBtn = document.getElementById("guideToggleBtn");

const progressBadge = document.getElementById("progressBadge");
const progressDots = document.getElementById("progressDots");
const progressText = document.getElementById("progressText");

const puzzleResetBtn = document.getElementById("puzzleResetBtn");
const puzzleSaveBtn = document.getElementById("puzzleSaveBtn");

const introOverlay = document.getElementById("introOverlay");
const startExperienceBtn = document.getElementById("startExperienceBtn");

const loadingOverlay = document.getElementById("loadingOverlay");
const loaderEyebrow = document.getElementById("loaderEyebrow");
const loaderTitle = document.getElementById("loaderTitle");
const loaderText = document.getElementById("loaderText");
const loaderBar = document.getElementById("loaderBar");
const loaderSteps = document.getElementById("loaderSteps");
const loaderHint = document.getElementById("loaderHint");
const loaderRetry = document.getElementById("loaderRetry");
const loaderBackBtn = document.getElementById("loaderBackBtn");

const guideModal = document.getElementById("guideModal");
const guideCloseBtn = document.getElementById("guideCloseBtn");
const guideDoneBtn = document.getElementById("guideDoneBtn");

const errorBanner = document.getElementById("errorBanner");

const galleryStripEl = document.getElementById("galleryStrip");
const galleryEmptyEl = document.getElementById("galleryEmpty");
const galleryCountEl = document.getElementById("galleryCount");
const gallerySlotsEl = document.getElementById("gallerySlots");
const stripCompleteMsgEl = document.getElementById("stripCompleteMsg");
const downloadStripBtn = document.getElementById("downloadStripBtn");
const resetAllBtn = document.getElementById("resetAllBtn");
const resetConfirmBar = document.getElementById("resetConfirmBar");
const resetCancelBtn = document.getElementById("resetCancelBtn");
const resetConfirmBtn = document.getElementById("resetConfirmBtn");

const gallery = new GalleryStrip({
  galleryStrip: galleryStripEl,
  galleryEmpty: galleryEmptyEl,
  galleryCount: galleryCountEl,
  gallerySlots: gallerySlotsEl,
  stripCompleteMsg: stripCompleteMsgEl,
  downloadStripBtn,
});

const gestureTracker = new HandGestureTracker();
const puzzle = createPuzzleState();
const shatter = createShatterState();
const drag = createDragState();

// Application state: "intro" | "tracking" | "countdown" | "puzzle" | "shattering" | "paused"
let appState = "intro";
let handLandmarker = null;
let activeStream = null;
let rafId = null;
let isBooting = false;
let cameraPaused = false;
let pausedDuringPuzzle = false;
let consecutiveDetectErrors = 0;

let fistHoldCounter = 0;
let requirePinchRelease = false;
const handPinchStartAt = { A: 0, B: 0 };

const freezeGate = {
  holding: false,
  since: 0,
  lastHeldAt: 0,
};

const lastSeenFrame = {
  box: null,
  at: 0,
};

const countdown = {
  active: false,
  startedAt: 0,
};

// Cache HUD values to avoid redundant DOM writes inside the 60fps loop.
const hudCache = {
  statusMsg: "",
  dotClass: "status-dot standby",
  progressKey: "",
  actionsKey: "",
};

function setStatus(message, dotState = "standby") {
  const nextDotClass = dotState ? `status-dot ${dotState}` : "status-dot";
  if (hudCache.dotClass !== nextDotClass) {
    statusDot.className = nextDotClass;
    hudCache.dotClass = nextDotClass;
  }
  if (hudCache.statusMsg !== message) {
    statusText.textContent = message;
    hudCache.statusMsg = message;
  }
}

function updateProgressBadge() {
  const isPuzzle = appState === "puzzle";
  const placedCount = isPuzzle ? puzzle.pieces.filter((p) => p.placed).length : 0;
  const totalCount = puzzle.pieces.length || 9;
  const key = `${isPuzzle}:${placedCount}:${puzzle.solved}`;

  if (hudCache.progressKey !== key) {
    hudCache.progressKey = key;

    if (!isPuzzle) {
      progressBadge.classList.remove("visible", "solved");
    } else {
      progressText.textContent = `${placedCount} / ${totalCount} pieces placed`;
      progressBadge.classList.add("visible");
      progressBadge.classList.toggle("solved", puzzle.solved);

      if (progressDots) {
        const dots = progressDots.children;
        for (let i = 0; i < dots.length; i++) {
          const piece = puzzle.pieces[i];
          dots[i].classList.toggle("filled", Boolean(piece && piece.placed));
        }
      }
    }
  }

  const actionsKey = `${isPuzzle}:${puzzle.solved}`;
  if (hudCache.actionsKey !== actionsKey) {
    hudCache.actionsKey = actionsKey;
    if (puzzleResetBtn) {
      puzzleResetBtn.classList.toggle("hidden", !isPuzzle);
    }
    if (puzzleSaveBtn) {
      puzzleSaveBtn.classList.toggle("hidden", !isPuzzle);
      puzzleSaveBtn.disabled = !puzzle.solved;
    }
  }
}

function showBanner(message) {
  errorBanner.textContent = message;
  errorBanner.style.display = "block";
}

function hideBanner() {
  errorBanner.style.display = "none";
}

function triggerShutterFlash() {
  if (!shutterFlashEl) return;
  shutterFlashEl.classList.remove("active");
  // Force reflow so rapid consecutive captures replay the flash animation cleanly.
  void shutterFlashEl.offsetWidth;
  shutterFlashEl.classList.add("active");
}

function fitCanvasToWindow() {
  if (!stageEl || !canvas.width || !canvas.height) return;

  const vw = stageEl.clientWidth;
  const vh = stageEl.clientHeight;
  if (vw <= 0 || vh <= 0) return;

  const videoAspect = canvas.width / canvas.height;
  const containerAspect = vw / vh;

  // On narrow portrait mobile viewports receiving a wide landscape camera feed,
  // contain instead of aggressively cropping left/right edges so hand landmarks stay visible.
  const useContain = containerAspect < videoAspect * 0.72;

  let cssWidth;
  let cssHeight;
  if (useContain) {
    if (containerAspect > videoAspect) {
      cssHeight = vh;
      cssWidth = vh * videoAspect;
    } else {
      cssWidth = vw;
      cssHeight = vw / videoAspect;
    }
  } else {
    if (containerAspect > videoAspect) {
      cssWidth = vw;
      cssHeight = vw / videoAspect;
    } else {
      cssHeight = vh;
      cssWidth = vh * videoAspect;
    }
  }

  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;
}

if (typeof ResizeObserver !== "undefined" && stageEl) {
  const stageObserver = new ResizeObserver(() => fitCanvasToWindow());
  stageObserver.observe(stageEl);
} else {
  window.addEventListener("resize", fitCanvasToWindow);
}

function setLoaderStep(activeStep, stepStates = {}) {
  if (!loaderSteps) return;
  const items = loaderSteps.querySelectorAll("li");
  items.forEach((li) => {
    const key = li.dataset.step;
    li.classList.remove("active", "done", "error");
    if (stepStates[key]) {
      li.classList.add(stepStates[key]);
    } else if (key === activeStep) {
      li.classList.add("active");
    }
  });
}

function setLoaderLoading(eyebrow, title, text, hint, activeStep, stepStates) {
  loadingOverlay.classList.remove("hidden");
  loaderEyebrow.textContent = eyebrow;
  loaderTitle.textContent = title;
  loaderText.textContent = text;
  loaderText.classList.remove("is-error");
  loaderBar.classList.remove("paused");
  loaderHint.textContent = hint;
  loaderRetry.classList.add("hidden");
  loaderBackBtn.classList.add("hidden");
  setLoaderStep(activeStep, stepStates);
  hideBanner();
}

function showLoaderError({ eyebrow, title, message, hint, failedStep, stepStates }) {
  loadingOverlay.classList.remove("hidden");
  loaderEyebrow.textContent = eyebrow || "CONNECTION ISSUE";
  loaderTitle.textContent = title || "Unable to Start Camera";
  loaderText.textContent = message;
  loaderText.classList.add("is-error");
  loaderBar.classList.add("paused");
  loaderHint.textContent = hint || "";
  loaderRetry.classList.remove("hidden");
  loaderBackBtn.classList.remove("hidden");
  setLoaderStep(null, { ...stepStates, [failedStep]: "error" });
  setStatus("attention required", "");
}

function withTimeout(promise, ms, timeoutMessage) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(timeoutMessage);
      err.code = "TIMEOUT";
      reject(err);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function stopWebcamStream() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }

  if (activeStream) {
    activeStream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignore track stop failures during teardown.
      }
    });
    activeStream = null;
  }

  if (videoEl) {
    videoEl.srcObject = null;
  }
}

async function initWebcam() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    const err = new Error(
      "This browser context does not support camera access (getUserMedia)."
    );
    err.code = "UNSUPPORTED";
    throw err;
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
    audio: false,
  });

  activeStream = stream;
  videoEl.srcObject = stream;

  const [videoTrack] = stream.getVideoTracks();
  if (videoTrack) {
    videoTrack.addEventListener("ended", () => {
      if (!cameraPaused && appState !== "intro") {
        stopWebcamStream();
        showLoaderError({
          eyebrow: "CAMERA DISCONNECTED",
          title: "Camera Stream Ended",
          message: "Your webcam connection was interrupted.",
          hint: "Reconnect your camera or close apps using it, then click Retry Connection.",
          failedStep: "camera",
          stepStates: {},
        });
      }
    });
  }

  await new Promise((resolve, reject) => {
    const onLoaded = async () => {
      try {
        await videoEl.play();
        resolve();
      } catch (playErr) {
        reject(playErr);
      }
    };

    if (videoEl.readyState >= 1) {
      onLoaded();
    } else {
      videoEl.onloadedmetadata = onLoaded;
    }
  });

  canvas.width = videoEl.videoWidth || 1280;
  canvas.height = videoEl.videoHeight || 720;
  fitCanvasToWindow();
}

async function initHandLandmarker() {
  setLoaderLoading(
    "STEP 2 OF 3",
    "Preparing PuzzleCam",
    "Loading MediaPipe Vision runtime…",
    "Fetching WebAssembly runtime from jsDelivr CDN.",
    "runtime",
    { camera: "done" }
  );

  let tasksVision;
  try {
    tasksVision = await withTimeout(
      import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14"),
      LOAD_TIMEOUT_MS,
      "Timed out loading MediaPipe Tasks Vision module."
    );
  } catch (importErr) {
    const err = new Error(
      "Could not load MediaPipe Tasks Vision from cdn.jsdelivr.net."
    );
    err.code = "MODEL_LOAD_FAILED";
    err.cause = importErr;
    throw err;
  }

  const { FilesetResolver, HandLandmarker } = tasksVision;

  let vision;
  try {
    vision = await withTimeout(
      FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL),
      LOAD_TIMEOUT_MS,
      "Timed out loading MediaPipe WASM runtime."
    );
  } catch (wasmErr) {
    const err = new Error(
      "Timed out initializing MediaPipe WASM runtime. Check your connection to cdn.jsdelivr.net."
    );
    err.code = "MODEL_LOAD_FAILED";
    err.cause = wasmErr;
    throw err;
  }

  setLoaderLoading(
    "STEP 3 OF 3",
    "Preparing PuzzleCam",
    "Loading HandLandmarker model (~10 MB)…",
    "Initializing GPU-accelerated 21-point dual-hand tracking.",
    "model",
    { camera: "done", runtime: "done" }
  );

  try {
    return await withTimeout(
      HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: HAND_LANDMARKER_MODEL_URL,
          delegate: "GPU",
        },
        runningMode: "video",
        numHands: 2,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.6,
        minTrackingConfidence: 0.6,
      }),
      LOAD_TIMEOUT_MS,
      "Timed out downloading HandLandmarker model with GPU delegate."
    );
  } catch (gpuErr) {
    console.warn("[PuzzleCam] GPU delegate failed, falling back to CPU…", gpuErr);
    setLoaderLoading(
      "STEP 3 OF 3",
      "Preparing PuzzleCam",
      "Loading HandLandmarker model (CPU fallback)…",
      "GPU delegate unavailable — switching to CPU inference.",
      "model",
      { camera: "done", runtime: "done" }
    );
  }

  try {
    return await withTimeout(
      HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: HAND_LANDMARKER_MODEL_URL,
          delegate: "CPU",
        },
        runningMode: "video",
        numHands: 2,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.6,
        minTrackingConfidence: 0.6,
      }),
      LOAD_TIMEOUT_MS,
      "Timed out downloading HandLandmarker model (~10 MB) on CPU."
    );
  } catch (cpuErr) {
    const err = new Error(
      "Unable to download or initialize the HandLandmarker model."
    );
    err.code = "MODEL_LOAD_FAILED";
    err.cause = cpuErr;
    throw err;
  }
}

function classifyBootError(err) {
  const name = (err && err.name) || "";
  const code = (err && err.code) || "";

  if (code === "UNSUPPORTED") {
    return {
      eyebrow: "TRACKING UNAVAILABLE",
      title: "Browser Context Unsupported",
      message: err.message,
      hint: "Open PuzzleCam via http://localhost (e.g. VS Code Live Server) or HTTPS in Chrome, Edge, or Firefox.",
      failedStep: "camera",
      stepStates: {},
    };
  }

  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return {
      eyebrow: "PERMISSION REQUIRED",
      title: "Camera Permission Denied",
      message: "Webcam access was blocked by your browser.",
      hint: "Click the camera/lock icon in your browser address bar, allow Camera access, then click Retry Connection.",
      failedStep: "camera",
      stepStates: {},
    };
  }

  if (
    name === "NotFoundError" ||
    name === "DevicesNotFoundError" ||
    name === "NotReadableError" ||
    name === "TrackStartError" ||
    name === "OverconstrainedError"
  ) {
    return {
      eyebrow: "CAMERA UNAVAILABLE",
      title: "No Accessible Webcam",
      message:
        name === "NotReadableError" || name === "TrackStartError"
          ? "Your webcam is currently busy in another application."
          : "No webcam device was detected on this system.",
      hint: "Close other video apps (Zoom, Teams, Discord, OBS), verify your camera is connected, and click Retry Connection.",
      failedStep: "camera",
      stepStates: {},
    };
  }

  return {
    eyebrow: "MODEL LOADING FAILURE",
    title: "Hand Tracking Model Failed",
    message: (err && err.message) || "Failed to initialize hand tracking.",
    hint: "Verify internet connectivity and ensure cdn.jsdelivr.net and storage.googleapis.com are reachable.",
    failedStep: "model",
    stepStates: { camera: "done", runtime: "done" },
  };
}

function resetPuzzleOnly() {
  puzzle.boardBox = null;
  puzzle.pieces = [];
  puzzle.solved = false;
  puzzle.fullPhotoboothCanvas = null;

  appState = cameraPaused ? "paused" : "tracking";
  countdown.active = false;
  drag.activeHand = null;
  drag.source = null;
  drag.piece = null;
  drag.lostSince = 0;

  shatter.active = false;
  shatter.fragments = [];
  shatter.pendingCanvas = null;

  fistHoldCounter = 0;
  freezeGate.holding = false;
  freezeGate.since = 0;
  freezeGate.lastHeldAt = 0;
  lastSeenFrame.box = null;
  lastSeenFrame.at = 0;
  requirePinchRelease = false;

  updateProgressBadge();
}

function resetEverything() {
  gallery.reset();
  resetPuzzleOnly();
  hideResetConfirm();
  setStatus(cameraPaused ? "camera paused" : "strip reset — ready", cameraPaused ? "standby" : "live");
}

function startCountdown(frameBox) {
  puzzle.boardBox = { ...frameBox };
  appState = "countdown";
  countdown.active = true;
  countdown.startedAt = performance.now();
}

function finishCountdownAndCapture(box) {
  countdown.active = false;
  triggerShutterFlash();

  const cropCanvas = captureMirroredPhotoboothCrop(
    videoEl,
    canvas.width,
    canvas.height,
    box
  );

  buildPuzzleFromCapture(puzzle, cropCanvas, box);
  appState = "puzzle";
  fistHoldCounter = 0;
  requirePinchRelease = true;
  updateProgressBadge();
}

function drawLiveFrameOverlay(box, nowMs) {
  ctx.save();
  ctx.strokeStyle = "#f5c518";
  ctx.lineWidth = 2.5;
  ctx.strokeRect(box.x, box.y, box.width, box.height);

  const cornerLen = Math.min(20, Math.min(box.width, box.height) * 0.22);
  ctx.lineWidth = 4;
  const corners = [
    [box.x, box.y, 1, 1],
    [box.x + box.width, box.y, -1, 1],
    [box.x, box.y + box.height, 1, -1],
    [box.x + box.width, box.y + box.height, -1, -1],
  ];
  for (let i = 0; i < corners.length; i++) {
    const [cx, cy, dx, dy] = corners[i];
    ctx.beginPath();
    ctx.moveTo(cx, cy + cornerLen * dy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + cornerLen * dx, cy);
    ctx.stroke();
  }

  // Subtle top bar hold progress when both hands are pinching to freeze the shot
  if (freezeGate.holding) {
    const ratio = Math.min(1, (nowMs - freezeGate.since) / FREEZE_HOLD_MS);
    ctx.fillStyle = "rgba(245, 197, 24, 0.22)";
    ctx.fillRect(box.x, box.y, box.width * ratio, 5);
  }

  ctx.restore();
}

function drawCountdownOverlay(box, nowMs) {
  const elapsed = (nowMs - countdown.startedAt) / 1000;
  const remaining = COUNTDOWN_SECONDS - elapsed;

  if (remaining <= 0) {
    finishCountdownAndCapture(box);
    return;
  }

  applyBWInsideBox(ctx, canvas.width, canvas.height, box);

  ctx.save();
  ctx.fillStyle = "rgba(10, 10, 8, 0.42)";
  ctx.fillRect(box.x, box.y, box.width, box.height);

  ctx.strokeStyle = "#f5c518";
  ctx.lineWidth = 3;
  ctx.strokeRect(box.x, box.y, box.width, box.height);

  const n = Math.ceil(remaining);
  const frac = remaining - Math.floor(remaining);
  const cx = box.x + box.width * 0.5;
  const cy = box.y + box.height * 0.5;
  const ringRadius = Math.max(28, Math.min(box.width, box.height) * 0.24);

  // Subtle shutter ring countdown animation
  ctx.strokeStyle = "rgba(245, 197, 24, 0.24)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, ringRadius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = "#f5c518";
  ctx.beginPath();
  ctx.arc(
    cx,
    cy,
    ringRadius,
    -Math.PI / 2,
    -Math.PI / 2 + Math.PI * 2 * frac
  );
  ctx.stroke();

  ctx.font = `600 ${Math.max(42, Math.min(box.width, box.height) * 0.34)}px 'IBM Plex Mono', monospace`;
  ctx.fillStyle = "#f5c518";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(n), cx, cy + 2);
  ctx.restore();

  setStatus(`capturing in ${n}…`, "armed");
}

function drawFistHoldOverlay(box) {
  if (fistHoldCounter <= 0 || !box) return;
  const ratio = Math.min(1, fistHoldCounter / FIST_HOLD_FRAMES);
  const label = puzzle.solved
    ? `SAVING TO STRIP ${fistHoldCounter}/${FIST_HOLD_FRAMES}`
    : `RESETTING BOARD ${fistHoldCounter}/${FIST_HOLD_FRAMES}`;

  ctx.save();
  const barW = Math.min(260, Math.max(160, box.width * 0.65));
  const barH = 26;
  const x = box.x + (box.width - barW) * 0.5;
  const y = Math.min(canvas.height - barH - 10, box.y + box.height + 12);

  ctx.fillStyle = "rgba(10, 10, 8, 0.86)";
  ctx.fillRect(x, y, barW, barH);
  ctx.fillStyle = puzzle.solved ? "rgba(95, 174, 110, 0.32)" : "rgba(224, 83, 61, 0.32)";
  ctx.fillRect(x, y, barW * ratio, barH);

  ctx.strokeStyle = puzzle.solved ? "#5fae6e" : "#e0533d";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, barW, barH);

  ctx.fillStyle = "#eae5d6";
  ctx.font = "600 10.5px 'IBM Plex Mono', monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, x + barW * 0.5, y + barH * 0.5);
  ctx.restore();
}

function finishShatter() {
  shatter.active = false;
  shatter.fragments = [];
  let saved = false;
  if (shatter.pendingCanvas) {
    saved = gallery.addPhoto(shatter.pendingCanvas);
    shatter.pendingCanvas = null;
  }
  resetPuzzleOnly();
  setStatus(
    saved
      ? gallery.isFull()
        ? "strip complete — download PNG"
        : "saved to photo strip"
      : "strip is full",
    saved && gallery.isFull() ? "solved" : "live"
  );
}

function runPausedShatterLoop() {
  if (!cameraPaused || appState !== "shattering") return;
  ctx.fillStyle = "#0a0a08";
  ctx.fillRect(0, 0, canvas.width || 1, canvas.height || 1);
  const done = updateAndDrawShatter(ctx, shatter, performance.now());
  if (done) {
    finishShatter();
  } else {
    requestAnimationFrame(runPausedShatterLoop);
  }
}

function triggerSolvedSaveOrReset() {
  if (appState !== "puzzle") {
    resetPuzzleOnly();
    setStatus("reset (fist)", "live");
    return;
  }

  const reallySolved = reconcilePlacedState(puzzle);
  puzzle.solved = reallySolved;

  if (reallySolved && puzzle.fullPhotoboothCanvas && !gallery.isFull()) {
    shatter.pendingCanvas = puzzle.fullPhotoboothCanvas;
    startShatterAnimation(shatter, puzzle.fullPhotoboothCanvas, puzzle.boardBox);
    appState = "shattering";
    updateProgressBadge();
    if (cameraPaused) {
      requestAnimationFrame(runPausedShatterLoop);
    }
  } else {
    resetPuzzleOnly();
    setStatus(cameraPaused ? "camera paused" : "board reset (fist)", cameraPaused ? "standby" : "live");
  }
}

function handlePuzzleHands(activeSlots, nowMs) {
  if (requirePinchRelease) {
    const anyPinching = activeSlots.some((s) => s.pinching);
    if (!anyPinching) {
      requirePinchRelease = false;
    }
  }

  for (let i = 0; i < activeSlots.length; i++) {
    const slot = activeSlots[i];
    if (slot.justConfirmedPinch) {
      handPinchStartAt[slot.label] = nowMs;
    }

    if (drag.source === "pointer") continue;

    if (slot.pinching) {
      if (drag.activeHand === null && !requirePinchRelease) {
        const recentPinch =
          slot.justConfirmedPinch || nowMs - handPinchStartAt[slot.label] < 180;
        if (recentPinch) {
          startPieceDrag(
            puzzle,
            drag,
            "hand",
            slot.label,
            slot.indexPx.x,
            slot.indexPx.y
          );
        }
      } else if (drag.activeHand === slot.label && drag.piece) {
        updatePieceDrag(drag, slot.indexPx.x, slot.indexPx.y);
      }
    } else if (drag.activeHand === slot.label && drag.piece) {
      finishPieceDrag(puzzle, drag);
    }
  }

  if (drag.source === "hand" && drag.activeHand && drag.piece) {
    const handStillActive = activeSlots.some((s) => s.label === drag.activeHand);
    if (!handStillActive) {
      if (drag.lostSince === 0) {
        drag.lostSince = nowMs;
      } else if (nowMs - drag.lostSince > DRAG_LOSS_GRACE_MS) {
        finishPieceDrag(puzzle, drag);
      }
    }
  }

  if (!drag.piece) {
    puzzle.solved = reconcilePlacedState(puzzle);
  }
  updateProgressBadge();
}

function processResults(result, nowMs) {
  if (appState === "shattering") {
    const done = updateAndDrawShatter(ctx, shatter, nowMs);
    setStatus("saving to strip…", "armed");
    if (done) {
      finishShatter();
    }
    return;
  }

  const activeSlots = gestureTracker.update(
    result,
    canvas.width,
    canvas.height,
    nowMs
  );
  const noHands = activeSlots.length === 0;

  if (noHands) {
    fistHoldCounter = 0;

    if (freezeGate.holding && nowMs - freezeGate.lastHeldAt > FREEZE_GRACE_MS) {
      freezeGate.holding = false;
    }

    if (drag.source === "hand" && drag.piece) {
      if (drag.lostSince === 0) {
        drag.lostSince = nowMs;
      } else if (nowMs - drag.lostSince > DRAG_LOSS_GRACE_MS) {
        finishPieceDrag(puzzle, drag);
      }
    }

    if (appState === "tracking") {
      const sinceLastSeen = nowMs - lastSeenFrame.at;
      if (!gallery.isFull() && lastSeenFrame.box && sinceLastSeen < FRAME_GRACE_MS) {
        applyBWInsideBox(ctx, canvas.width, canvas.height, lastSeenFrame.box);
        drawLiveFrameOverlay(lastSeenFrame.box, nowMs);
      }
      setStatus(
        gallery.isFull()
          ? "strip complete — download or reset"
          : "show both hands to frame",
        gallery.isFull() ? "solved" : ""
      );
      return;
    }

    if (appState === "countdown") {
      drawCountdownOverlay(puzzle.boardBox, nowMs);
      return;
    }

    if (appState === "puzzle") {
      if (!drag.piece) {
        puzzle.solved = reconcilePlacedState(puzzle);
      }
      updateProgressBadge();
      drawBoardAndPieces(ctx, puzzle, drag, nowMs);
      setStatus(
        puzzle.solved
          ? "puzzle solved — hold fist to save"
          : "pinch or drag tiles to solve",
        puzzle.solved ? "solved" : ""
      );
    }
    return;
  }

  const anyFist = activeSlots.some((slot) => slot.fist);
  const draggingNow = drag.piece !== null;

  if (anyFist && !draggingNow && appState === "puzzle") {
    fistHoldCounter += 1;
    if (fistHoldCounter >= FIST_HOLD_FRAMES) {
      fistHoldCounter = 0;
      triggerSolvedSaveOrReset();
      return;
    }
  } else {
    fistHoldCounter = 0;
  }

  if (appState === "tracking") {
    if (gallery.isFull()) {
      setStatus("strip complete — download or reset", "solved");
      return;
    }

    if (activeSlots.length === 2) {
      const [slotA, slotB] = activeSlots;
      const frameBox = computeHandFrame(
        slotA.indexPx,
        slotB.indexPx,
        canvas.width,
        canvas.height
      );

      if (frameBox.width > 4 && frameBox.height > 4) {
        applyBWInsideBox(ctx, canvas.width, canvas.height, frameBox);
        drawLiveFrameOverlay(frameBox, nowMs);
        lastSeenFrame.box = frameBox;
        lastSeenFrame.at = nowMs;
      }

      drawTrackingMarkers(ctx, activeSlots);

      const bothPinching = slotA.pinching && slotB.pinching;
      if (bothPinching && frameBox.width > 40 && frameBox.height > 40) {
        if (!freezeGate.holding) {
          freezeGate.holding = true;
          freezeGate.since = nowMs;
        }
        freezeGate.lastHeldAt = nowMs;
        setStatus("hold both pinches…", "armed");

        if (nowMs - freezeGate.since > FREEZE_HOLD_MS) {
          freezeGate.holding = false;
          startCountdown(frameBox);
        }
      } else {
        if (freezeGate.holding && nowMs - freezeGate.lastHeldAt > FREEZE_GRACE_MS) {
          freezeGate.holding = false;
        }
        setStatus("tracking both hands", "live");
      }
    } else {
      if (freezeGate.holding && nowMs - freezeGate.lastHeldAt > FREEZE_GRACE_MS) {
        freezeGate.holding = false;
      }
      const sinceLastSeen = nowMs - lastSeenFrame.at;
      if (lastSeenFrame.box && sinceLastSeen < FRAME_GRACE_MS) {
        applyBWInsideBox(ctx, canvas.width, canvas.height, lastSeenFrame.box);
        drawLiveFrameOverlay(lastSeenFrame.box, nowMs);
      }
      drawTrackingMarkers(ctx, activeSlots);
      setStatus("1 hand visible — show both hands", "live");
    }
    return;
  }

  if (appState === "countdown") {
    drawCountdownOverlay(puzzle.boardBox, nowMs);
    return;
  }

  if (appState === "puzzle") {
    handlePuzzleHands(activeSlots, nowMs);
    drawBoardAndPieces(ctx, puzzle, drag, nowMs);
    drawHandsOverBoard(ctx, activeSlots, puzzle.boardBox, drag.activeHand);
    drawFistHoldOverlay(puzzle.boardBox);

    if (puzzle.solved) {
      setStatus(
        fistHoldCounter > 0
          ? `saving… hold fist (${fistHoldCounter}/${FIST_HOLD_FRAMES})`
          : "puzzle solved — hold fist to save",
        "solved"
      );
    } else {
      setStatus(
        fistHoldCounter > 0
          ? `resetting… hold fist (${fistHoldCounter}/${FIST_HOLD_FRAMES})`
          : "pinch or drag tiles to solve",
        "live"
      );
    }
  }
}

function drawVideoFrame() {
  ctx.save();
  ctx.translate(canvas.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
  ctx.restore();
}

function renderLoop() {
  if (cameraPaused || appState === "intro" || appState === "paused") {
    rafId = null;
    return;
  }

  if (videoEl.readyState >= 2 && handLandmarker) {
    const nowMs = performance.now();
    drawVideoFrame();

    try {
      const result = handLandmarker.detectForVideo(videoEl, nowMs);
      if (consecutiveDetectErrors > 0) {
        consecutiveDetectErrors = 0;
        hideBanner();
      }
      processResults(result, nowMs);
    } catch (detectErr) {
      consecutiveDetectErrors += 1;
      if (consecutiveDetectErrors >= 5) {
        showBanner(
          "Hand tracking encountered an error. Check camera lighting or pause and resume camera."
        );
      }
      processResults({ landmarks: [] }, nowMs);
    }
  }

  rafId = requestAnimationFrame(renderLoop);
}

async function boot() {
  if (isBooting) return;
  isBooting = true;
  cameraPaused = false;
  consecutiveDetectErrors = 0;

  introOverlay.classList.add("hidden");
  setLoaderLoading(
    "STEP 1 OF 3",
    "Preparing PuzzleCam",
    "Initializing webcam…",
    "Please allow camera access in your browser prompt.",
    "camera",
    {}
  );
  setStatus("initializing camera…", "armed");

  let settled = false;
  const watchdogMs = LOAD_TIMEOUT_MS * 2 + 5000;
  const watchdog = setTimeout(() => {
    if (!settled) {
      showLoaderError({
        eyebrow: "STARTUP TIMEOUT",
        title: "Loading Took Too Long",
        message: "Initialization timed out waiting for camera or model.",
        hint: "Check your internet connection and camera permissions, then click Retry Connection.",
        failedStep: activeStream ? "model" : "camera",
        stepStates: activeStream ? { camera: "done" } : {},
      });
    }
  }, watchdogMs);

  try {
    if (!activeStream) {
      await initWebcam();
    }

    if (!handLandmarker) {
      handLandmarker = await initHandLandmarker();
    }

    settled = true;
    clearTimeout(watchdog);
    loadingOverlay.classList.add("hidden");
    cameraToggleBtn.classList.remove("hidden");
    cameraToggleBtn.textContent = "Pause Cam";
    cameraToggleBtn.setAttribute("aria-label", "Pause camera");

    appState = pausedDuringPuzzle && puzzle.pieces.length > 0 ? "puzzle" : "tracking";
    pausedDuringPuzzle = false;
    gestureTracker.reset();
    updateProgressBadge();
    setStatus(
      appState === "puzzle"
        ? puzzle.solved
          ? "puzzle solved — hold fist to save"
          : "pinch or drag tiles to solve"
        : "ready — show both hands",
      "live"
    );
    rafId = requestAnimationFrame(renderLoop);
  } catch (err) {
    settled = true;
    clearTimeout(watchdog);
    if (err && err.code !== "MODEL_LOAD_FAILED") {
      stopWebcamStream();
    }
    showLoaderError(classifyBootError(err));
  } finally {
    isBooting = false;
  }
}

function redrawPausedPuzzle() {
  if (!cameraPaused || appState !== "puzzle") return;
  ctx.fillStyle = "#0a0a08";
  ctx.fillRect(0, 0, canvas.width || 1, canvas.height || 1);
  drawBoardAndPieces(ctx, puzzle, drag, performance.now());
}

function toggleCameraPause() {
  if (appState === "intro" || isBooting) return;

  if (!cameraPaused) {
    cameraPaused = true;
    stopWebcamStream();
    if (appState === "countdown") {
      countdown.active = false;
    }
    pausedDuringPuzzle = appState === "puzzle";
    if (!pausedDuringPuzzle) {
      appState = "paused";
    }
    ctx.fillStyle = "#0a0a08";
    ctx.fillRect(0, 0, canvas.width || 1, canvas.height || 1);
    if (pausedDuringPuzzle) {
      drawBoardAndPieces(ctx, puzzle, drag, performance.now());
    }
    cameraToggleBtn.textContent = "Resume Cam";
    cameraToggleBtn.setAttribute("aria-label", "Resume camera");
    setStatus("camera paused", "standby");
    showBanner("Camera paused — webcam stream stopped. Click Resume Cam to continue.");
  } else {
    hideBanner();
    boot();
  }
}

function getCanvasPointerCoords(event) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return { x: 0, y: 0 };
  return {
    x: ((event.clientX - rect.left) / rect.width) * canvas.width,
    y: ((event.clientY - rect.top) / rect.height) * canvas.height,
  };
}

canvas.addEventListener("pointerdown", (event) => {
  if (appState !== "puzzle" || drag.piece) return;
  const pt = getCanvasPointerCoords(event);
  if (startPieceDrag(puzzle, drag, "pointer", "POINTER", pt.x, pt.y)) {
    redrawPausedPuzzle();
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture may fail in synthetic test events; ignore safely.
    }
  }
});

canvas.addEventListener("pointermove", (event) => {
  if (appState !== "puzzle" || drag.source !== "pointer" || !drag.piece) return;
  const pt = getCanvasPointerCoords(event);
  updatePieceDrag(drag, pt.x, pt.y);
  redrawPausedPuzzle();
});

function endPointerDrag(event) {
  if (drag.source !== "pointer") return;
  finishPieceDrag(puzzle, drag);
  updateProgressBadge();
  redrawPausedPuzzle();
  try {
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
  } catch {
    // Ignore release errors.
  }
}

canvas.addEventListener("pointerup", endPointerDrag);
canvas.addEventListener("pointercancel", endPointerDrag);

function openGuideModal() {
  guideModal.classList.remove("hidden");
}

function closeGuideModal() {
  guideModal.classList.add("hidden");
}

function showResetConfirm() {
  if (gallery.getEntries().length === 0 && appState === "tracking") {
    resetEverything();
    return;
  }
  resetConfirmBar.classList.remove("hidden");
  resetAllBtn.classList.add("hidden");
}

function hideResetConfirm() {
  resetConfirmBar.classList.add("hidden");
  resetAllBtn.classList.remove("hidden");
}

startExperienceBtn.addEventListener("click", () => {
  boot();
});

loaderRetry.addEventListener("click", () => {
  boot();
});

loaderBackBtn.addEventListener("click", () => {
  stopWebcamStream();
  loadingOverlay.classList.add("hidden");
  introOverlay.classList.remove("hidden");
  cameraToggleBtn.classList.add("hidden");
  appState = "intro";
  setStatus("standby", "standby");
});

cameraToggleBtn.addEventListener("click", toggleCameraPause);
guideToggleBtn.addEventListener("click", openGuideModal);
guideCloseBtn.addEventListener("click", closeGuideModal);
guideDoneBtn.addEventListener("click", closeGuideModal);

guideModal.addEventListener("click", (event) => {
  if (event.target === guideModal) {
    closeGuideModal();
  }
});

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !guideModal.classList.contains("hidden")) {
    closeGuideModal();
  }
});

if (puzzleResetBtn) {
  puzzleResetBtn.addEventListener("click", () => {
    resetPuzzleOnly();
    setStatus("board reset — ready to shoot", "live");
  });
}

if (puzzleSaveBtn) {
  puzzleSaveBtn.addEventListener("click", () => {
    if (appState === "puzzle" && puzzle.solved) {
      triggerSolvedSaveOrReset();
    }
  });
}

downloadStripBtn.addEventListener("click", () => {
  exportPhotoStripPng(gallery.getEntries());
});

resetAllBtn.addEventListener("click", showResetConfirm);
resetCancelBtn.addEventListener("click", hideResetConfirm);
resetConfirmBtn.addEventListener("click", resetEverything);

function cleanupResources() {
  stopWebcamStream();
  if (handLandmarker && typeof handLandmarker.close === "function") {
    try {
      handLandmarker.close();
    } catch {
      // Ignore close errors during page unload.
    }
    handLandmarker = null;
  }
}

window.addEventListener("pagehide", cleanupResources);
window.addEventListener("beforeunload", cleanupResources);

updateProgressBadge();
setStatus("standby", "standby");
