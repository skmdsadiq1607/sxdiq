export const MAX_SIMULTANEOUS_DROPS = 8;
export const MAX_PENDING_IMPULSES = 6;
export const DROP_LIFETIME_SEC = 2.8;
export const CURSOR_MIN_DIST_PX = 46;
export const CURSOR_COOLDOWN_MS = 140;
export const SIM_FIXED_DT_MS = 1000 / 60;
export const SIM_WAVE_DAMPING = 0.982;
export const SIM_MAX_SIDE_PX = 360;

/**
 * Checks user OS reduced-motion preference safely across browser and test runtimes.
 */
export const isReducedMotionPreferred = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Detects severely resource-constrained devices (Data Saver, <=2 CPU cores, <=2GB RAM)
 * so the site degrades to a zero-overhead static visual fallback.
 */
export const isConstrainedPerformanceEnvironment = () => {
  if (typeof navigator === "undefined") return false;
  if (navigator.connection?.saveData === true) return true;
  if (typeof navigator.hardwareConcurrency === "number" && navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 2) {
    return true;
  }
  if (typeof navigator.deviceMemory === "number" && navigator.deviceMemory > 0 && navigator.deviceMemory <= 2) {
    return true;
  }
  return false;
};

/**
 * Computes aspect-matched simulation FBO dimensions keeping GPU fill-rate restrained
 * while preserving circular wavefront geometry across desktop and mobile screens.
 */
export const computeSimulationSize = (viewportWidth, viewportHeight, maxSide = SIM_MAX_SIDE_PX) => {
  const safeW = Math.max(1, viewportWidth || 1);
  const safeH = Math.max(1, viewportHeight || 1);
  const scale = Math.min(0.42, maxSide / Math.max(safeW, safeH));
  return {
    simWidth: Math.max(96, Math.round(safeW * scale)),
    simHeight: Math.max(96, Math.round(safeH * scale)),
  };
};

/**
 * Throttles continuous mousemove drops so cursor movement disturbs the pond gently
 * without flooding the screen or obscuring underlying text and links.
 */
export const shouldSpawnCursorDrop = (
  x,
  y,
  nowMs,
  lastPos,
  lastTimeMs,
  minDist = CURSOR_MIN_DIST_PX,
  cooldownMs = CURSOR_COOLDOWN_MS
) => {
  if (lastPos.x === -1000 || lastPos.y === -1000) return true;
  if (nowMs - lastTimeMs < cooldownMs) return false;
  return Math.hypot(x - lastPos.x, y - lastPos.y) >= minDist;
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

/**
 * Selects an inactive drop slot or recycles the oldest slot, keeping active
 * simultaneous ripples strictly capped at maxDrops.
 */
export const allocateDropSlot = (
  drops,
  maxDrops = MAX_SIMULTANEOUS_DROPS,
  nowMs,
  maxAgeSec = DROP_LIFETIME_SEC
) => {
  if (drops.length < maxDrops) {
    return drops.length;
  }

  let oldestIdx = 0;
  let oldestStart = Infinity;

  for (let i = 0; i < drops.length; i++) {
    const d = drops[i];
    if (!d) return i;
    const ageSec = (nowMs - d.startTimeMs) / 1000;
    if (ageSec >= maxAgeSec) {
      return i;
    }
    if (d.startTimeMs < oldestStart) {
      oldestStart = d.startTimeMs;
      oldestIdx = i;
    }
  }

  return oldestIdx;
};
