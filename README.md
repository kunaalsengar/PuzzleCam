# PuzzleCam — Gesture-Controlled Photo Experience

**Designed & Developed by Kunal Sengar**

> **CAPTURE → PLAY → SOLVE → COLLECT**
> A browser-native editorial photobooth powered by real-time dual-hand computer vision. Frame a shot using both hands, trigger a monochrome photobooth countdown with a double pinch, solve the resulting 3×3 tile puzzle in mid-air, and export your 3-frame collectible photo strip as a PNG.

---

## Overview

**PuzzleCam** runs entirely inside the browser using WebRTC (`getUserMedia`), HTML5 Canvas 2D, and Google's **MediaPipe Tasks Vision (`v0.10.14`)**. All video processing and 21-point hand landmark inference happen locally on your device — no backend server, no database, and no uploaded media.

---

## Screenshots

> _Placeholder slots — replace with captured screenshots from your local session before publishing._

| Desktop Studio & Intro | Live Two-Hand Capture | 3×3 Puzzle & Photo Strip |
|---|---|---|
| ![Intro Screen Placeholder](https://via.placeholder.com/480x280/0a0a08/f5c518?text=PuzzleCam+Intro+Screen) | ![Hand Frame Placeholder](https://via.placeholder.com/480x280/0a0a08/eae5d6?text=Two-Hand+Viewfinder) | ![Puzzle & Strip Placeholder](https://via.placeholder.com/480x280/faf8f2/1c1a16?text=3x3+Puzzle+%2B+Photo+Strip) |

---

## Key Features

- **Real-Time Dual-Hand Tracking**: Tracks up to two hands across 21 landmarks per hand using MediaPipe `HandLandmarker` (GPU delegate with automatic CPU fallback).
- **Hand-Frame Viewfinder**: Point both index fingers to dynamically size a live capture rectangle on the mirrored webcam stage.
- **Double-Pinch Capture & Countdown**: Pinch thumb and index finger on both hands to lock the capture box and launch a 3-second monochrome photobooth countdown with shutter flash.
- **Monochrome Photobooth Processing**: Converts the cropped portrait to high-contrast black-and-white (`alpha = 1.3`, `beta = 10`) with realistic Gaussian film grain (`std = 15`).
- **Interactive 3×3 Puzzle Mechanics**:
  - Splits each captured frame into 9 shuffled tiles.
  - Smooth velocity-adaptive landmark filtering and pinch hysteresis reduce jitter and accidental drops.
  - Snaps tiles into their matching grid cells, displaces overlapping tiles smoothly, and tracks real-time progress (`0 / 9` to `9 / 9`).
  - Supports touch/pointer dragging and quick-action buttons as a fallback on mobile and desktop.
- **Shatter Animation & 3-Photo Strip Export**:
  - Hold a closed fist on a solved puzzle to trigger a 6×6 physics shatter animation and save the print to the sidebar reel.
  - Collect up to **3** prints and download a bordered vertical photobooth strip (`puzzlecam-strip-<timestamp>.png`).
- **Polished Lifecycle & Error States**: Step-by-step initialization screen, clear permission/hardware/CDN error recovery, camera pause/resume control, and automatic webcam track cleanup on page exit.

---

## Gesture Controls

| Gesture | Phase | Action |
|---|---|---|
| **Point Both Index Fingers** | Live Viewfinder | Defines the corners of the rectangular capture area |
| **Both Hands Pinch (~0.25s)** | Live Viewfinder | Locks the frame and starts the 3-second countdown |
| **Single Hand Pinch** | Puzzle Board | Grabs and drags an unplaced tile across the 3×3 grid |
| **Touch / Mouse Drag** | Puzzle Board | Accessible fallback to drag tiles directly on the canvas |
| **Closed Fist (Hold ~12 frames)** | Puzzle Board (Solved) | Triggers shatter animation and saves portrait to the photo strip |
| **Closed Fist (Hold ~12 frames)** | Puzzle Board (Unsolved) | Resets the active board back to live hand framing |

---

## How the Experience Works

1. **Launch & Allow Camera**: Click **Start Experience** on the intro screen and grant webcam access.
2. **Frame Your Shot**: Raise both hands until your index fingertips define the photo frame.
3. **Hold Double Pinch**: Pinch thumb and index finger on both hands briefly to lock the frame and pose through the `3 → 2 → 1` countdown.
4. **Solve the 3×3 Puzzle**: Pinch over any unplaced tile (or drag with mouse/touch) to snap all 9 tiles into place.
5. **Save or Reset**: Hold a closed fist once all 9 tiles snap green to shatter-save the shot into the **Photo Strip** sidebar.
6. **Download Strip**: After collecting up to 3 prints, click **Download Strip (.png)** to save your vertical photobooth reel.

---

## Technology Stack

- **HTML5 & CSS3**: Editorial darkroom layout using CSS Custom Properties, Flexbox, Grid, and responsive mobile-first breakpoints
- **JavaScript (ES Modules)**: Vanilla modular architecture with zero frameworks or build tools
- **[MediaPipe Tasks Vision (`@mediapipe/tasks-vision@0.10.14`)](https://developers.google.com/mediapipe)**: `HandLandmarker` 21-point hand tracking via jsDelivr CDN
- **Canvas 2D API**: Mirrored video rendering, live B&W region preview, pixel-level photobooth filter, tile slicing, shatter physics, and PNG strip composition
- **WebRTC (`navigator.mediaDevices.getUserMedia`)**: Local webcam capture and track lifecycle management

---

## Project Structure

```text
puzzleCam/
├── index.html          # Main document, intro screen, stage HUD, and photo strip sidebar
├── app.js              # Session lifecycle, webcam/MediaPipe setup, render loop, and controls
├── css/
│   └── styles.css      # Responsive editorial darkroom styling and reduced-motion rules
├── js/
│   ├── constants.js    # Landmark indices, gesture thresholds, grid, filter, and CDN constants
│   ├── gestures.js     # Persistent hand slot matching, adaptive smoothing, pinch & fist logic
│   ├── photobooth.js   # B&W contrast/grain filter, mirrored capture, and PNG strip exporter
│   ├── puzzle.js       # 3x3 puzzle builder, snapping, displacement, rendering, and shatter physics
│   └── gallery.js      # 3-photo sidebar reel management, thumbnails, and state synchronization
├── README.md           # Project documentation
└── .gitignore          # Ignored local editor and OS files
```

---

## Installation & Running Locally

> **Important:** Because PuzzleCam uses ES Modules (`type="module"`) and `getUserMedia`, browsers block it when opened directly as a `file://` URL. Always run it from a local HTTP server (`localhost` or `127.0.0.1`).

### Option 1: VS Code Live Server (Recommended)

1. Open the `puzzleCam` folder in **Visual Studio Code**.
2. Install the **[Live Server](https://marketplace.visualstudio.com/items?itemName=ritwickdey.LiveServer)** extension (`ritwickdey.LiveServer`) from the VS Code Extensions Marketplace.
3. Open `index.html` in the editor and click **Go Live** in the bottom-right VS Code status bar (or right-click `index.html` → **Open with Live Server**).
4. Your browser will open at:
   ```text
   http://127.0.0.1:5500/index.html
   ```
   *(or `http://localhost:5500` depending on your Live Server settings).*

### Option 2: Python Local Server

```bash
cd puzzleCam
python3 -m http.server 8000
```

Then open `http://localhost:8000` in your browser.

---

## Webcam Permission Instructions

1. Click **Start Experience** on the PuzzleCam welcome screen.
2. When your browser displays the camera permission prompt, select **Allow**.
3. If you previously blocked camera access:
   - **Chrome / Edge**: Click the camera or tune/lock icon in the address bar → set **Camera** to **Allow** → click **Retry Connection**.
   - **Firefox**: Click the blocked-camera icon in the address bar → remove the block → click **Retry Connection**.
   - **Safari**: Open **Safari → Settings for This Website → Camera → Allow**, then reload or retry.

---

## Troubleshooting

### Camera does not turn on or shows "Camera Unavailable"
- Ensure no other application (Zoom, Microsoft Teams, Discord, FaceTime, OBS) is locking your webcam.
- Check OS-level privacy settings (e.g., **macOS System Settings → Privacy & Security → Camera**) to make sure your browser is permitted to access the camera.

### MediaPipe model fails to load or times out
- An active internet connection is required on startup to load the MediaPipe runtime (`cdn.jsdelivr.net`) and `hand_landmarker.task` (~10 MB from `storage.googleapis.com`).
- Disable strict ad-blockers, VPN rules, or corporate firewalls blocking either CDN domain, then click **Retry Connection**.

### App fails to load modules or camera API is unavailable
- Make sure you opened the page via `http://localhost` or `http://127.0.0.1` (VS Code Live Server), **not** by double-clicking `index.html` (`file://`).

### Pinch or fist gestures are inconsistent
- Ensure balanced front lighting so your hands contrast clearly against the background.
- Keep both hands fully inside the camera frame when sizing the capture box.
- Touch thumb tip and index fingertip cleanly until the yellow pinch ring appears.

---

## Browser Compatibility

| Browser | Status | Notes |
|---|---|---|
| **Google Chrome (Desktop)** | Recommended | Best WebGL/GPU delegate performance and webcam support |
| **Microsoft Edge (Desktop)** | Recommended | Chromium engine with full WebRTC & MediaPipe support |
| **Mozilla Firefox (Desktop)** | Supported | Runs smoothly; may automatically use CPU delegate fallback |
| **Apple Safari (macOS / iOS)** | Supported (Limited) | Requires user gesture (handled by **Start Experience**); slower WASM/CPU inference on older devices |
| **Mobile Browsers** | Supported | Responsive layout with touch-drag fallback for solving tiles |

---

## Developer

**Kunal Sengar**
Project: **PuzzleCam — Gesture-Controlled Photo Experience**

---

## License & Attribution

This project is licensed under the **MIT License**.

### Attribution
- Customized, modularized, and redesigned by **Kunal Sengar** as **PuzzleCam — Gesture-Controlled Photo Experience**.
- Built upon the original open-source `Puzzle` (`mishu006/Puzzle`) gesture photobooth puzzle concept, enhanced with refined UI/UX, modular architecture, adaptive landmark smoothing, lifecycle management, and responsive mobile support.
- Hand tracking powered by [Google MediaPipe Tasks Vision](https://developers.google.com/mediapipe) (`v0.10.14`, Apache 2.0 License).
