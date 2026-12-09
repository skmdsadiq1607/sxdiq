export const MAX_SIMULTANEOUS_DROPS = 16;
export const MAX_OPTICAL_LENSES = 4;
export const DROP_LIFETIME_SEC = 3.5;
export const LENS_LIFETIME_SEC = 2.15;
export const SIM_FIXED_DT_MS = 1000 / 60;
export const SIM_WAVE_DAMPING = 0.985;

/**
 * Computes aspect-matched simulation FBO dimensions keeping GPU fill-rate light
 * while preserving circular wavefront geometry across desktop and mobile viewports.
 */
export const computeSimulationSize = (viewportWidth, viewportHeight, maxSide = 420) => {
  const safeW = Math.max(1, viewportWidth || 1);
  const safeH = Math.max(1, viewportHeight || 1);
  const scale = Math.min(0.45, maxSide / Math.max(safeW, safeH));
  return {
    simWidth: Math.max(96, Math.round(safeW * scale)),
    simHeight: Math.max(96, Math.round(safeH * scale)),
  };
};

/**
 * Computes wave propagation radius in CSS pixels synchronized with the
 * shallow-water PDE front propagation velocity.
 */
export const computeWaveFrontRadius = (ageSec, strength = 1.0) => {
  if (ageSec <= 0) return 0;
  return 185.0 * Math.pow(ageSec + 0.015, 0.76) * (0.94 + 0.08 * strength);
};

/**
 * Smooth SVG feDisplacementMap amplitude decay (in CSS pixels) so UI refraction
 * bends visibly on impact and settles naturally back to zero.
 */
export const computeDisplacementScale = (ageSec, strength = 1.0) => {
  if (ageSec <= 0 || ageSec >= LENS_LIFETIME_SEC) return 0;
  const rampIn = Math.min(1, ageSec / 0.09);
  const decay = Math.pow(1 - ageSec / LENS_LIFETIME_SEC, 1.45);
  return Math.max(0, 26 * strength * rampIn * decay);
};

export const computeLensOpacity = (ageSec) => {
  if (ageSec <= 0 || ageSec >= LENS_LIFETIME_SEC) return 0;
  const fadeIn = Math.min(1, ageSec / 0.07);
  const fadeOut = Math.pow(1 - ageSec / LENS_LIFETIME_SEC, 1.35);
  return Math.max(0, Math.min(1, fadeIn * fadeOut));
};

/**
 * Generates a static, seam-free 256x256 radial wave derivative normal map (RGBA8)
 * once on startup for SVG <feDisplacementMap>, avoiding per-frame PNG re-encoding.
 * Neutral (128, 128) spans the outer 8% border and center to prevent edge clipping.
 */
export const createWaveNormalDataUrl = (size = 256) => {
  if (typeof document === "undefined") return "";
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx || typeof ctx.createImageData !== "function") return "";

  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = size / 2;
  const rawDx = new Float32Array(size * size);
  const rawDy = new Float32Array(size * size);
  let maxSlope = 0.0001;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const idx = py * size + px;
      const nx = (px + 0.5 - half) / half;
      const ny = (py + 0.5 - half) / half;
      const r = Math.hypot(nx, ny);

      if (r <= 0.16 || r >= 0.92) continue;

      // Primary leading crest + softer inner capillary crest
      const u1 = r - 0.68;
      const s1 = 0.078;
      const g1 = Math.exp(-(u1 * u1) / (2 * s1 * s1));
      const dh1 = -(u1 / (s1 * s1)) * g1;

      const u2 = r - 0.46;
      const s2 = 0.068;
      const g2 = Math.exp(-(u2 * u2) / (2 * s2 * s2));
      const dh2 = -0.45 * (u2 / (s2 * s2)) * g2;

      // Cosine edge taper so displacement reaches exact zero smoothly at boundaries
      let window = 1.0;
      if (r < 0.26) {
        window = 0.5 - 0.5 * Math.cos(((r - 0.16) / 0.1) * Math.PI);
      } else if (r > 0.80) {
        window = 0.5 + 0.5 * Math.cos(((r - 0.80) / 0.12) * Math.PI);
      }

      const slope = (dh1 + dh2) * window;
      const dx = slope * (nx / r);
      const dy = slope * (ny / r);
      rawDx[idx] = dx;
      rawDy[idx] = dy;

      const mag = Math.max(Math.abs(dx), Math.abs(dy));
      if (mag > maxSlope) maxSlope = mag;
    }
  }

  for (let i = 0; i < size * size; i++) {
    const o = i * 4;
    data[o] = Math.max(0, Math.min(255, Math.round(128 + (rawDx[i] / maxSlope) * 127)));
    data[o + 1] = Math.max(0, Math.min(255, Math.round(128 + (rawDy[i] / maxSlope) * 127)));
    data[o + 2] = 128;
    data[o + 3] = 255;
  }

  ctx.putImageData(img, 0, 0);
  return typeof canvas.toDataURL === "function" ? canvas.toDataURL("image/png") : "";
};

export const toShaderCoordinates = (
  clientX,
  spawnClientY,
  spawnScrollY,
  currentScrollY,
  viewportHeight
) => {
  const screenY = spawnClientY - (currentScrollY - spawnScrollY);
  const glY = viewportHeight - screenY;
  return { x: clientX, screenY, glY };
};

export const allocateDropSlot = (drops, maxDrops = MAX_SIMULTANEOUS_DROPS, nowMs, maxAgeSec = DROP_LIFETIME_SEC) => {
  if (drops.length < maxDrops) {
    return drops.length;
  }

  let oldestIdx = 0;
  let oldestStart = Infinity;

  for (let i = 0; i < drops.length; i++) {
    const ageSec = (nowMs - drops[i].startTimeMs) / 1000;
    if (ageSec >= maxAgeSec) {
      return i;
    }
    if (drops[i].startTimeMs < oldestStart) {
      oldestStart = drops[i].startTimeMs;
      oldestIdx = i;
    }
  }

  return oldestIdx;
};

export const easeWaveOut = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 2.5);

export const computeFallbackOpacity = (ageSec, peakAlpha = 0.5) => {
  const t = ageSec / DROP_LIFETIME_SEC;
  if (t <= 0 || t >= 1) return 0;
  const fadeIn = t < 0.06 ? Math.sin((t / 0.06) * (Math.PI / 2)) : 1;
  const fadeOut = Math.pow(1 - t, 1.75);
  return Math.max(0, Math.min(1, peakAlpha * fadeIn * fadeOut));
};
