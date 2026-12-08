import { useEffect, useRef } from "react";
import {
  MAX_ACTIVE_WAVES,
  MAX_ACTIVE_DROPLETS,
  SKIM_DISTANCE_THRESHOLD,
  SKIM_COOLDOWN_MS,
  easeWaveOut,
  computeWaveOpacity,
  computeWaveRadius,
  createSplashWaves,
} from "@/lib/pondPhysics";

const syncCanvasSize = (canvas, ctx, width, height, dpr) => {
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
};

const drawStrokeArc = (ctx, x, y, radius, startAngle, endAngle, strokeStyle, lineWidth) => {
  if (radius <= 0 || lineWidth <= 0) return;
  ctx.beginPath();
  ctx.arc(x, y, radius, startAngle, endAngle);
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.stroke();
};

const renderWave = (diffCtx, colorCtx, wave, currentScrollY, now) => {
  const elapsed = now - wave.startTime;
  if (elapsed < 0) return true; // Queued staggered ripple waiting for release delay

  const t = elapsed / wave.duration;
  if (t >= 1) return false;

  const alpha = computeWaveOpacity(t, wave.peakAlpha);
  if (alpha <= 0.005) return true;

  const radius = computeWaveRadius(t, wave.minRadius, wave.maxRadius);
  const drawY = wave.y - (currentScrollY - wave.spawnScrollY);
  const crestWidth = Math.max(0.45, wave.baseLineWidth * (1 - 0.65 * easeWaveOut(t)));
  const FULL_CIRCLE = Math.PI * 2;

  // Monochrome water crest & meniscus band (inverted via mix-blend-difference so
  // ripples read as ink on white sections and moonlit white on black sections)
  drawStrokeArc(
    diffCtx,
    wave.x,
    drawY,
    radius,
    0,
    FULL_CIRCLE,
    `rgba(255, 255, 255, ${alpha * 0.13})`,
    crestWidth * 4.4
  );
  drawStrokeArc(
    diffCtx,
    wave.x,
    drawY,
    radius,
    0,
    FULL_CIRCLE,
    `rgba(255, 255, 255, ${alpha * 0.68})`,
    crestWidth
  );

  // Overhead light-catching specular rim highlights along opposite arcs
  drawStrokeArc(
    diffCtx,
    wave.x,
    drawY,
    radius,
    -Math.PI * 0.78,
    -Math.PI * 0.34,
    `rgba(255, 255, 255, ${Math.min(1, alpha * 0.92)})`,
    crestWidth * 1.45
  );
  drawStrokeArc(
    diffCtx,
    wave.x,
    drawY,
    radius,
    Math.PI * 0.24,
    Math.PI * 0.56,
    `rgba(255, 255, 255, ${alpha * 0.55})`,
    crestWidth * 1.15
  );

  // Chromatic cobalt caustic inset rendered in normal blend mode so cobalt
  // remains true blue over both black and white broadsheet sections
  const insetRadius = Math.max(1, radius - crestWidth * 1.15);
  drawStrokeArc(
    colorCtx,
    wave.x,
    drawY,
    insetRadius,
    0,
    FULL_CIRCLE,
    `rgba(0, 82, 255, ${alpha * wave.cobaltStrength * 0.55})`,
    Math.max(0.55, crestWidth * 0.9)
  );
  drawStrokeArc(
    colorCtx,
    wave.x,
    drawY,
    Math.max(1, radius - crestWidth * 0.5),
    -Math.PI * 0.72,
    -Math.PI * 0.38,
    `rgba(96, 165, 250, ${alpha * wave.cobaltStrength * 0.65})`,
    crestWidth * 1.2
  );

  return true;
};

const renderDroplet = (diffCtx, colorCtx, droplet, currentScrollY, now) => {
  const t = (now - droplet.startTime) / droplet.duration;
  if (t < 0) return true;
  if (t >= 1) return false;

  const drawY = droplet.y - (currentScrollY - droplet.spawnScrollY);
  const bounce = Math.sin(t * Math.PI);
  const radius = 1.5 + bounce * 9.5;
  const alpha = (1 - t) * 0.75;

  drawStrokeArc(
    diffCtx,
    droplet.x,
    drawY,
    radius,
    0,
    Math.PI * 2,
    `rgba(255, 255, 255, ${alpha * 0.65})`,
    1.2
  );

  colorCtx.save();
  colorCtx.beginPath();
  colorCtx.arc(droplet.x, drawY, Math.max(1, radius * 0.45), 0, Math.PI * 2);
  colorCtx.fillStyle = `rgba(0, 82, 255, ${alpha * 0.55})`;
  colorCtx.shadowColor = `rgba(96, 165, 250, ${alpha * 0.7})`;
  colorCtx.shadowBlur = 8;
  colorCtx.fill();
  colorCtx.restore();

  return true;
};

/**
 * Interactive Pond Ripple surface simulation.
 * Uses dual stacked canvases so monochrome crests invert across alternating
 * white/black sections while cobalt water caustics stay true blue.
 */
const PondRipple = () => {
  const diffCanvasRef = useRef(null);
  const colorCanvasRef = useRef(null);

  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    const diffCanvas = diffCanvasRef.current;
    const colorCanvas = colorCanvasRef.current;
    if (!diffCanvas || !colorCanvas) return;

    const diffCtx = diffCanvas.getContext("2d");
    const colorCtx = colorCanvas.getContext("2d");
    if (!diffCtx || !colorCtx) return;

    let animId = null;
    let isRunning = false;
    let dpr = window.devicePixelRatio || 1;
    let width = window.innerWidth;
    let height = window.innerHeight;

    const handleResize = () => {
      dpr = window.devicePixelRatio || 1;
      width = window.innerWidth;
      height = window.innerHeight;
      syncCanvasSize(diffCanvas, diffCtx, width, height, dpr);
      syncCanvasSize(colorCanvas, colorCtx, width, height, dpr);
    };

    handleResize();
    window.addEventListener("resize", handleResize);

    const waves = [];
    const droplets = [];
    let lastSkimPos = { x: -1000, y: -1000 };
    let lastSkimTime = 0;

    const pushWave = (wave) => {
      if (waves.length >= MAX_ACTIVE_WAVES) {
        waves.shift();
      }
      waves.push(wave);
    };

    const startLoop = () => {
      if (!isRunning) {
        isRunning = true;
        animId = requestAnimationFrame(render);
      }
    };

    const render = () => {
      const now = performance.now();
      diffCtx.clearRect(0, 0, width, height);
      colorCtx.clearRect(0, 0, width, height);

      const currentScrollY = window.scrollY || 0;

      for (let i = waves.length - 1; i >= 0; i--) {
        if (!renderWave(diffCtx, colorCtx, waves[i], currentScrollY, now)) {
          waves.splice(i, 1);
        }
      }

      for (let i = droplets.length - 1; i >= 0; i--) {
        if (!renderDroplet(diffCtx, colorCtx, droplets[i], currentScrollY, now)) {
          droplets.splice(i, 1);
        }
      }

      if (waves.length > 0 || droplets.length > 0) {
        animId = requestAnimationFrame(render);
      } else {
        isRunning = false;
      }
    };

    const spawnDrop = (x, y) => {
      const now = performance.now();
      const scrollY = window.scrollY || 0;
      const newWaves = createSplashWaves(x, y, scrollY, now, true);
      newWaves.forEach(pushWave);

      if (droplets.length >= MAX_ACTIVE_DROPLETS) {
        droplets.shift();
      }
      droplets.push({
        x,
        y,
        spawnScrollY: scrollY,
        startTime: now,
        duration: 320,
      });

      startLoop();
    };

    const handlePointerDown = (e) => {
      // Ignore secondary/right mouse buttons while accepting primary click & touch
      if (typeof e.button === "number" && e.button > 0 && e.pointerType !== "touch") return;
      spawnDrop(e.clientX, e.clientY);
    };

    const handlePointerMove = (e) => {
      // Avoid creating noisy skim wakes while touch-scrolling on mobile
      if (e.pointerType === "touch") return;

      const x = e.clientX;
      const y = e.clientY;
      const now = performance.now();

      if (lastSkimPos.x === -1000) {
        lastSkimPos = { x, y };
        lastSkimTime = now;
        return;
      }

      const dx = x - lastSkimPos.x;
      const dy = y - lastSkimPos.y;
      const dist = Math.hypot(dx, dy);

      if (dist >= SKIM_DISTANCE_THRESHOLD && now - lastSkimTime >= SKIM_COOLDOWN_MS) {
        const scrollY = window.scrollY || 0;
        const skimWaves = createSplashWaves(x, y, scrollY, now, false);
        skimWaves.forEach(pushWave);
        lastSkimPos = { x, y };
        lastSkimTime = now;
        startLoop();
      }
    };

    window.addEventListener("pointerdown", handlePointerDown, { passive: true });
    window.addEventListener("pointermove", handlePointerMove, { passive: true });

    // Subtle welcome droplet right after hero split reveal settles
    const welcomeTimer = window.setTimeout(() => {
      if ((window.scrollY || 0) < 80) {
        spawnDrop(window.innerWidth / 2, window.innerHeight / 2);
      }
    }, 1350);

    return () => {
      window.clearTimeout(welcomeTimer);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("pointermove", handlePointerMove);
      if (animId) cancelAnimationFrame(animId);
    };
  }, []);

  return (
    <>
      <canvas
        ref={diffCanvasRef}
        aria-hidden="true"
        data-testid="pond-ripple-diff-canvas"
        className="fixed inset-0 pointer-events-none z-[9997] mix-blend-difference"
      />
      <canvas
        ref={colorCanvasRef}
        aria-hidden="true"
        data-testid="pond-ripple-color-canvas"
        className="fixed inset-0 pointer-events-none z-[9998]"
      />
    </>
  );
};

export default PondRipple;
