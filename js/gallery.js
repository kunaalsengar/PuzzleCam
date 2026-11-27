import { STRIP_MAX_PHOTOS } from "./constants.js";

function formatShotTime(timestamp) {
  const date = new Date(timestamp);
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export class GalleryStrip {
  constructor(elements) {
    this.elStrip = elements.galleryStrip;
    this.elEmpty = elements.galleryEmpty;
    this.elCount = elements.galleryCount;
    this.elSlots = elements.gallerySlots;
    this.elCompleteMsg = elements.stripCompleteMsg;
    this.elDownloadBtn = elements.downloadStripBtn;
    this.entries = [];
  }

  isFull() {
    return this.entries.length >= STRIP_MAX_PHOTOS;
  }

  getEntries() {
    return this.entries;
  }

  addPhoto(snapshotCanvas) {
    if (this.isFull()) return false;

    const entry = { canvas: snapshotCanvas, time: Date.now() };
    this.entries.push(entry);
    this.#renderThumb(entry, this.entries.length);
    this.#syncHeaderAndActions();
    return true;
  }

  reset() {
    this.entries.length = 0;
    this.elStrip.innerHTML = "";
    if (this.elEmpty) {
      this.elEmpty.style.display = "";
      this.elStrip.appendChild(this.elEmpty);
    }
    this.#syncHeaderAndActions();
  }

  #renderThumb(entry, index) {
    if (this.elEmpty) {
      this.elEmpty.style.display = "none";
    }

    const print = document.createElement("div");
    print.className = "print";

    const thumbCanvas = document.createElement("canvas");
    const thumbW = 240;
    const scale = thumbW / entry.canvas.width;
    thumbCanvas.width = thumbW;
    thumbCanvas.height = Math.max(1, Math.round(entry.canvas.height * scale));
    thumbCanvas
      .getContext("2d")
      .drawImage(entry.canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);

    const meta = document.createElement("div");
    meta.className = "print-meta";

    const label = document.createElement("span");
    label.className = "print-label";
    label.textContent = `SHOT #${String(index).padStart(2, "0")}`;

    const time = document.createElement("span");
    time.className = "print-time";
    time.textContent = formatShotTime(entry.time);

    meta.appendChild(label);
    meta.appendChild(time);
    print.appendChild(thumbCanvas);
    print.appendChild(meta);

    // Append in chronological top-to-bottom order so sidebar matches PNG strip export.
    this.elStrip.appendChild(print);
    this.elStrip.scrollTop = this.elStrip.scrollHeight;
  }

  #syncHeaderAndActions() {
    const count = this.entries.length;
    if (this.elCount) {
      this.elCount.textContent = `${count} / ${STRIP_MAX_PHOTOS}`;
    }

    if (this.elSlots) {
      const pips = this.elSlots.children;
      for (let i = 0; i < pips.length; i++) {
        pips[i].classList.toggle("filled", i < count);
      }
    }

    if (this.elCompleteMsg) {
      this.elCompleteMsg.classList.toggle("visible", count >= STRIP_MAX_PHOTOS);
    }

    if (this.elDownloadBtn) {
      this.elDownloadBtn.disabled = count === 0;
    }
  }
}
