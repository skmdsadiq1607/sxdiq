export const MAX_ACTIVE_WAVES = 48;
export const MAX_ACTIVE_DROPLETS = 16;
export const SKIM_DISTANCE_THRESHOLD = 52;
export const SKIM_COOLDOWN_MS = 115;

/**
 * Shallow-water wave dispersion easing: brisk outward burst on impact
 * followed by smooth viscous deceleration as wave circumference expands.
 */
export const easeWaveOut = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 2.5);

/**
 * Computes ripple opacity with a fast sine fade-in (avoiding harsh initial pops
 * on staggered rings) and a gradual power-law attenuation tail.
 */
export const computeWaveOpacity = (t, peakAlpha) => {
  if (t <= 0 || t >= 1) return 0;
  const fadeIn = t < 0.07 ? Math.sin((t / 0.07) * (Math.PI / 2)) : 1;
  const fadeOut = Math.pow(1 - t, 1.55);
  return Math.max(0, Math.min(1, peakAlpha * fadeIn * fadeOut));
};

export const computeWaveRadius = (t, minRadius, maxRadius) =>
  minRadius + (maxRadius - minRadius) * easeWaveOut(t);

/**
 * Generates staggered concentric wave trains mimicking pebble drops (4 waves)
 * or calm surface skimming (2 subtle waves) on cursor glide.
 */
export const createSplashWaves = (x, y, scrollY, now, isDrop = true) => {
  if (isDrop) {
    const spreadScale = 0.92 + Math.random() * 0.16;
    const baseSpecs = [
      { delay: 0, maxRadius: 175, duration: 1750, lineWidth: 2.3, peakAlpha: 0.72, cobalt: 0.65 },
      { delay: 120, maxRadius: 140, duration: 1600, lineWidth: 1.85, peakAlpha: 0.56, cobalt: 0.8 },
      { delay: 255, maxRadius: 102, duration: 1420, lineWidth: 1.45, peakAlpha: 0.44, cobalt: 0.95 },
      { delay: 410, maxRadius: 64, duration: 1180, lineWidth: 1.1, peakAlpha: 0.32, cobalt: 0.6 },
    ];

    return baseSpecs.map((spec) => ({
      x,
      y,
      spawnScrollY: scrollY,
      startTime: now + spec.delay,
      duration: spec.duration,
      minRadius: 3,
      maxRadius: spec.maxRadius * spreadScale,
      baseLineWidth: spec.lineWidth,
      peakAlpha: spec.peakAlpha,
      cobaltStrength: spec.cobalt,
    }));
  }

  const skimScale = 0.88 + Math.random() * 0.24;
  return [
    {
      x,
      y,
      spawnScrollY: scrollY,
      startTime: now,
      duration: 1080,
      minRadius: 2,
      maxRadius: 56 * skimScale,
      baseLineWidth: 1.35,
      peakAlpha: 0.36,
      cobaltStrength: 0.55,
    },
    {
      x,
      y,
      spawnScrollY: scrollY,
      startTime: now + 115,
      duration: 920,
      minRadius: 2,
      maxRadius: 34 * skimScale,
      baseLineWidth: 1.0,
      peakAlpha: 0.26,
      cobaltStrength: 0.7,
    },
  ];
};
