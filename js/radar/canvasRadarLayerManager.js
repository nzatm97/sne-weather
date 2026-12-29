/**
 * Keeps radar imagery mounted in one canvas and swaps already-loaded images
 * inside that canvas. This avoids creating/removing a Leaflet image layer for
 * every animation frame, which is the main source of visible animation gaps.
 */
export class CanvasRadarLayerManager {
  constructor(map, canvas, options = {}) {
    this.map = map;
    this.canvas = canvas;
    this.context = canvas?.getContext('2d', { alpha: true });
    this.frames = [];
    this.currentIndex = 0;
    this.visible = true;
    this.opacity = options.opacity ?? 0.85;
    this.maxCachedFrames = options.maxCachedFrames ?? 20;
    this.prefetchAhead = options.prefetchAhead ?? 4;
    this.stateCallback = options.onStateChange;
    this.imageCache = new Map();
    this.activeImage = null;
    this.renderToken = 0;
    this.resizeObserver = null;

    if (this.canvas) {
      this.canvas.setAttribute('aria-hidden', 'true');
      this.resizeObserver = typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => this.redraw())
        : null;
      this.resizeObserver?.observe(this.canvas);
    }
    this.map?.on('move zoom resize', () => this.redraw());
  }

  setState(partial) {
    this.stateCallback?.(partial);
  }

  setFrames(frames) {
    this.clear();
    this.frames = Array.isArray(frames) ? frames : [];
    this.currentIndex = Math.max(0, this.frames.length - 1);
  }

  clear() {
    this.imageCache.clear();
    this.activeImage = null;
    this.clearCanvas();
  }

  clearCanvas() {
    if (!this.context || !this.canvas) return;
    this.context.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  frameUrl(index) {
    const frame = this.frames[index];
    return frame?.imageUrl || frame?.tileUrl || '';
  }

  async loadImage(index) {
    const url = this.frameUrl(index);
    if (!url) return null;
    const existing = this.imageCache.get(index);
    if (existing?.status === 'ready') {
      existing.touchedAt = Date.now();
      return existing.image;
    }
    if (existing?.promise) return existing.promise;

    const image = new Image();
    image.decoding = 'async';
    image.alt = '';
    const entry = { image, status: 'loading', touchedAt: Date.now(), promise: null };
    entry.promise = new Promise((resolve) => {
      let settled = false;
      const settle = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      image.onload = () => {
        entry.status = 'ready';
        entry.touchedAt = Date.now();
        settle(image);
      };
      image.onerror = () => {
        entry.status = 'error';
        this.imageCache.delete(index);
        settle(null);
      };
      image.src = url;
    });
    this.imageCache.set(index, entry);
    const loaded = await Promise.race([
      entry.promise,
      new Promise((resolve) => window.setTimeout(() => resolve(null), 12000))
    ]);
    if (!loaded) this.imageCache.delete(index);
    return loaded;
  }

  resizeCanvas() {
    if (!this.canvas || !this.map) return;
    const size = this.map.getSize();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(size.x * ratio));
    const height = Math.max(1, Math.round(size.y * ratio));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.canvas.style.width = `${size.x}px`;
      this.canvas.style.height = `${size.y}px`;
    }
    return { width, height, ratio };
  }

  imageRect(frame) {
    if (!frame?.bounds || !this.map) return null;
    const [[south, west], [north, east]] = frame.bounds;
    const topLeft = this.map.latLngToContainerPoint([north, west]);
    const bottomRight = this.map.latLngToContainerPoint([south, east]);
    return {
      x: Math.min(topLeft.x, bottomRight.x),
      y: Math.min(topLeft.y, bottomRight.y),
      width: Math.abs(bottomRight.x - topLeft.x),
      height: Math.abs(bottomRight.y - topLeft.y)
    };
  }

  drawImage(image, frame, alpha = 1) {
    if (!this.context || !image || !frame) return;
    const rect = this.imageRect(frame);
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.context.globalAlpha = alpha * this.opacity;
    this.context.imageSmoothingEnabled = true;
    this.context.drawImage(image, rect.x * ratio, rect.y * ratio, rect.width * ratio, rect.height * ratio);
  }

  redraw() {
    if (!this.context || !this.canvas || !this.visible || !this.activeImage) return;
    this.resizeCanvas();
    this.clearCanvas();
    this.drawImage(this.activeImage.image, this.frames[this.currentIndex]);
    this.context.globalAlpha = 1;
  }

  async ensureFrameReady(index) {
    const image = await this.loadImage(index);
    if (!image) {
      this.setState({ loading: false, error: 'A radar observation image failed to load.' });
      return null;
    }
    return image;
  }

  async setFrame(index, options = {}) {
    if (!this.frames.length || !this.visible) return this.currentIndex;
    const bounded = Math.max(0, Math.min(Number(index) || 0, this.frames.length - 1));
    const previousIndex = this.currentIndex;
    const previous = this.activeImage;
    const previousFrame = this.frames[previousIndex];
    this.currentIndex = bounded;
    this.setState({ loading: true, error: null });
    const image = await this.ensureFrameReady(bounded);
    if (!image) {
      this.currentIndex = previousIndex;
      return null;
    }
    const nextEntry = { image, touchedAt: Date.now() };
    this.activeImage = nextEntry;
    this.resizeCanvas();

    const animate = options.animate ?? true;
    const token = ++this.renderToken;
    if (!animate || !previous || previous.image === image) {
      this.redraw();
    } else {
      const start = performance.now();
      const duration = 260;
      const step = (now) => {
        if (token !== this.renderToken) return;
        const progress = Math.min(1, (now - start) / duration);
        const eased = progress * (2 - progress);
        this.resizeCanvas();
        this.clearCanvas();
        this.drawImage(previous.image, previousFrame, 1 - eased);
        this.drawImage(image, this.frames[bounded], eased);
        this.context.globalAlpha = 1;
        if (progress < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }

    this.evictOldEntries();
    this.prefetchFrom(bounded, this.prefetchAhead);
    this.setState({ loading: false, error: null });
    return bounded;
  }

  evictOldEntries() {
    if (this.imageCache.size <= this.maxCachedFrames) return;
    const candidates = [...this.imageCache.entries()]
      .filter(([index]) => index !== this.currentIndex)
      .sort((a, b) => a[1].touchedAt - b[1].touchedAt);
    while (this.imageCache.size > this.maxCachedFrames && candidates.length) {
      this.imageCache.delete(candidates.shift()[0]);
    }
  }

  async step(delta) {
    if (!this.frames.length) return this.currentIndex;
    return this.setFrame((this.currentIndex + delta + this.frames.length) % this.frames.length);
  }

  async prefetchFrom(startIndex, count = 4) {
    const jobs = [];
    for (let offset = 1; offset <= count; offset += 1) {
      const index = (startIndex + offset) % this.frames.length;
      jobs.push(this.loadImage(index));
    }
    await Promise.allSettled(jobs);
    this.evictOldEntries();
  }

  async prefetchAll() {
    const count = Math.min(this.frames.length, this.maxCachedFrames);
    const jobs = [];
    for (let offset = 0; offset < count; offset += 1) {
      jobs.push(this.loadImage((this.currentIndex + offset) % this.frames.length));
    }
    await Promise.allSettled(jobs);
    this.evictOldEntries();
  }

  setOpacity(opacity) {
    this.opacity = Math.min(1, Math.max(0, Number(opacity) || 0));
    this.redraw();
  }

  setVisible(visible) {
    this.visible = Boolean(visible);
    if (!this.visible) this.clearCanvas();
    else this.redraw();
  }
}
