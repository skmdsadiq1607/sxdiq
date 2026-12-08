export const MAX_SIMULTANEOUS_DROPS = 16;
export const MAX_OPTICAL_LENSES = 5;
export const DROP_LIFETIME_SEC = 3.2;
export const LENS_LIFETIME_SEC = 2.05;
export const LENS_BOX_PX = 640;
export const LENS_RING_PEAK_RATIO = 0.72; // Matches radial-gradient crest stop at 72%

/**
 * Computes dispersive primary wavefront radius in CSS pixels at elapsed age (seconds).
 * Matches the GLSL `frontRadius` trajectory so Three.js surface lighting and DOM
 * optical refraction lenses stay locked frame-for-frame.
 */
export const computeWaveFrontRadius = (ageSec, strength = 1.0) => {
  if (ageSec <= 0) return 0;
  return 158.0 * Math.pow(ageSec + 0.015, 0.8) * (0.94 + 0.08 * strength);
};

/**
 * Smooth lens envelope: brisk ramp-in after impact and gradual viscous decay.
 */
export const computeLensOpacity = (ageSec) => {
  if (ageSec <= 0 || ageSec >= LENS_LIFETIME_SEC) return 0;
  const fadeIn = Math.min(1, ageSec / 0.08);
  const fadeOut = Math.pow(1 - ageSec / LENS_LIFETIME_SEC, 1.5);
  return Math.max(0, Math.min(1, fadeIn * fadeOut * 0.92));
};

/**
 * Converts a viewport client pointer coordinate into scroll-tracked screen Y
 * and Three.js / WebGL bottom-up CSS pixel Y.
 */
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

/**
 * Selects an inactive slot or overwrites the oldest drop so rapid multi-clicks
 * continue generating crisp simultaneous ripples without stalling.
 */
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

/**
 * Fallback 2D easing helpers for non-WebGL browsers/environments.
 */
export const easeWaveOut = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 2.5);

export const computeFallbackOpacity = (ageSec, peakAlpha = 0.65) => {
  const t = ageSec / DROP_LIFETIME_SEC;
  if (t <= 0 || t >= 1) return 0;
  const fadeIn = t < 0.06 ? Math.sin((t / 0.06) * (Math.PI / 2)) : 1;
  const fadeOut = Math.pow(1 - t, 1.65);
  return Math.max(0, Math.min(1, peakAlpha * fadeIn * fadeOut));
};
