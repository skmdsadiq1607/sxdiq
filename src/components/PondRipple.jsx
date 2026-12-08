import { useEffect, useRef, useState } from "react";
import {
  WebGLRenderer,
  Scene,
  OrthographicCamera,
  PlaneGeometry,
  ShaderMaterial,
  Mesh,
  Vector2,
  Vector4,
} from "three";
import {
  MAX_SIMULTANEOUS_DROPS,
  MAX_OPTICAL_LENSES,
  DROP_LIFETIME_SEC,
  LENS_LIFETIME_SEC,
  LENS_BOX_PX,
  LENS_RING_PEAK_RATIO,
  computeWaveFrontRadius,
  computeLensOpacity,
  toShaderCoordinates,
  allocateDropSlot,
  easeWaveOut,
  computeFallbackOpacity,
} from "@/lib/pondPhysics";
import { POND_VERTEX_SHADER, POND_FRAGMENT_SHADER } from "@/lib/pondShader";

const LENS_HALF_PX = LENS_BOX_PX / 2;
const LENS_PEAK_RADIUS_PX = LENS_HALF_PX * LENS_RING_PEAK_RATIO;

const LENS_MASK_GRADIENT =
  "radial-gradient(circle, transparent 40%, rgba(0, 0, 0, 0.42) 52%, transparent 59%, rgba(0, 0, 0, 0.9) 68%, rgb(0, 0, 0) 72%, rgba(0, 0, 0, 0.45) 78%, transparent 88%)";

const isReducedMotionPreferred = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const updateOpticalLenses = (lensNodes, drops, nowMs, currentScrollY) => {
  if (!lensNodes || lensNodes.length === 0) return;

  // Gather active drops newest-first so recent clicks get optical DOM refraction lenses
  const active = [];
  for (let i = 0; i < drops.length; i++) {
    const d = drops[i];
    const ageSec = (nowMs - d.startTimeMs) / 1000;
    if (ageSec >= 0 && ageSec < LENS_LIFETIME_SEC) {
      active.push({ drop: d, ageSec });
    }
  }

  active.sort((a, b) => a.ageSec - b.ageSec);

  for (let i = 0; i < lensNodes.length; i++) {
    const node = lensNodes[i];
    if (!node) continue;
    if (i >= active.length) {
      if (node.style.display !== "none") {
        node.style.display = "none";
      }
      continue;
    }

    const { drop, ageSec } = active[i];
    const opacity = computeLensOpacity(ageSec);
    if (opacity <= 0.005) {
      node.style.display = "none";
      continue;
    }

    const frontRadius = computeWaveFrontRadius(ageSec, drop.strength);
    const scale = Math.max(0.06, frontRadius / LENS_PEAK_RADIUS_PX);
    const screenY = drop.spawnClientY - (currentScrollY - drop.spawnScrollY);
    const tx = drop.x - LENS_HALF_PX;
    const ty = screenY - LENS_HALF_PX;

    node.style.display = "block";
    node.style.opacity = opacity.toFixed(3);
    node.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
  }
};

const recordPointerDrop = (drops, event) => {
  if (typeof event.button === "number" && event.button > 0 && event.pointerType !== "touch") {
    return false;
  }

  const nowMs = performance.now();
  const slot = allocateDropSlot(drops, MAX_SIMULTANEOUS_DROPS, nowMs, DROP_LIFETIME_SEC);
  drops[slot] = {
    x: event.clientX,
    spawnClientY: event.clientY,
    spawnScrollY: window.scrollY || 0,
    startTimeMs: nowMs,
    strength: 0.94 + Math.random() * 0.16,
  };
  return true;
};

const drawFallbackArc = (ctx, x, y, radius, start, end, stroke, width) => {
  if (radius <= 0 || width <= 0) return;
  ctx.beginPath();
  ctx.arc(x, y, radius, start, end);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.stroke();
};

const renderFallbackFrame = (ctx, drops, nowMs, width, height, currentScrollY) => {
  ctx.clearRect(0, 0, width, height);
  let hasActive = false;

  for (let i = drops.length - 1; i >= 0; i--) {
    const drop = drops[i];
    const ageSec = (nowMs - drop.startTimeMs) / 1000;
    if (ageSec < 0 || ageSec >= DROP_LIFETIME_SEC) continue;

    hasActive = true;
    const t = ageSec / DROP_LIFETIME_SEC;
    const drawY = drop.spawnClientY - (currentScrollY - drop.spawnScrollY);
    const primaryR = computeWaveFrontRadius(ageSec, drop.strength);
    const alpha = computeFallbackOpacity(ageSec, 0.58);
    const lineW = Math.max(0.5, 2.2 * (1 - 0.65 * easeWaveOut(t)));

    // Outer shadow trough + crest + overhead directional specular reflection
    drawFallbackArc(ctx, drop.x, drawY, primaryR + 2.5, 0, Math.PI * 2, `rgba(10, 20, 42, ${alpha * 0.22})`, lineW * 2.4);
    drawFallbackArc(ctx, drop.x, drawY, primaryR, 0, Math.PI * 2, `rgba(255, 255, 255, ${alpha * 0.52})`, lineW);
    drawFallbackArc(ctx, drop.x, drawY, primaryR, -Math.PI * 0.78, -Math.PI * 0.34, `rgba(255, 255, 255, ${Math.min(1, alpha * 0.9)})`, lineW * 1.35);
    drawFallbackArc(ctx, drop.x, drawY, Math.max(1, primaryR - 1.5), 0, Math.PI * 2, `rgba(0, 82, 255, ${alpha * 0.45})`, lineW * 0.85);

    if (ageSec > 0.14) {
      const innerR = 86.0 * Math.pow(ageSec - 0.14, 0.78) * (0.94 + 0.08 * drop.strength);
      const innerAlpha = alpha * 0.55;
      drawFallbackArc(ctx, drop.x, drawY, innerR, 0, Math.PI * 2, `rgba(96, 165, 250, ${innerAlpha})`, Math.max(0.45, lineW * 0.75));
    }
  }

  return hasActive;
};

/**
 * Interactive Three.js + GLSL pond water ripple simulation overlay.
 * Combines a transparent WebGL dispersive shallow-water shader (Fresnel highlights,
 * Snell caustics, trough shadows, and wave interference across up to 16 clicks)
 * with synchronized masked GPU optical lens waves that bend underlying UI contrast/focus.
 * Automatically sleeps when no ripples are active and falls back cleanly without WebGL.
 */
const PondRipple = () => {
  const webglCanvasRef = useRef(null);
  const fallbackCanvasRef = useRef(null);
  const lensNodesRef = useRef([]);
  const dropsRef = useRef([]);
  const [useFallback, setUseFallback] = useState(false);

  useEffect(() => {
    if (isReducedMotionPreferred()) return;
    if (useFallback) return;

    const canvas = webglCanvasRef.current;
    if (!canvas) return;
    const lensNodes = lensNodesRef.current;

    let renderer;
    let scene;
    let camera;
    let geometry;
    let material;
    let animId = null;
    let isRunning = false;
    let disposed = false;

    const dropUniforms = Array.from(
      { length: MAX_SIMULTANEOUS_DROPS },
      () => new Vector4(0, 0, -1, 1)
    );

    try {
      renderer = new WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: "high-performance",
        depth: false,
        stencil: false,
      });

      const gl = renderer.getContext();
      if (!gl || gl.isContextLost()) {
        throw new Error("WebGL context unavailable");
      }

      renderer.setClearColor(0x000000, 0);

      scene = new Scene();
      camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
      geometry = new PlaneGeometry(2, 2);
      material = new ShaderMaterial({
        vertexShader: POND_VERTEX_SHADER,
        fragmentShader: POND_FRAGMENT_SHADER,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        premultipliedAlpha: false,
        uniforms: {
          uResolution: { value: new Vector2(window.innerWidth, window.innerHeight) },
          uMaxAge: { value: DROP_LIFETIME_SEC },
          uDrops: { value: dropUniforms },
        },
      });

      const quad = new Mesh(geometry, material);
      scene.add(quad);

      // Force immediate GLSL compilation so any shader/GPU failure triggers clean fallback before interaction
      renderer.compile(scene, camera);
    } catch {
      geometry?.dispose();
      material?.dispose();
      renderer?.dispose();
      setUseFallback(true);
      return undefined;
    }

    const syncViewportSize = () => {
      const width = window.innerWidth;
      const height = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);
      material.uniforms.uResolution.value.set(width, height);
    };

    syncViewportSize();

    const clearFrameAndSleep = () => {
      for (let i = 0; i < MAX_SIMULTANEOUS_DROPS; i++) {
        dropUniforms[i].set(0, 0, -1, 1);
      }
      renderer.clear();
      updateOpticalLenses(lensNodes, [], performance.now(), window.scrollY || 0);
      isRunning = false;
    };

    const renderLoop = () => {
      if (disposed) return;

      const nowMs = performance.now();
      const currentScrollY = window.scrollY || 0;
      const viewportHeight = window.innerHeight;
      const drops = dropsRef.current;

      let activeCount = 0;
      for (let i = 0; i < MAX_SIMULTANEOUS_DROPS; i++) {
        const d = drops[i];
        if (!d) {
          dropUniforms[i].set(0, 0, -1, 1);
          continue;
        }

        const ageSec = (nowMs - d.startTimeMs) / 1000;
        if (ageSec < 0 || ageSec >= DROP_LIFETIME_SEC) {
          dropUniforms[i].set(0, 0, -1, 1);
          continue;
        }

        const { x, glY } = toShaderCoordinates(
          d.x,
          d.spawnClientY,
          d.spawnScrollY,
          currentScrollY,
          viewportHeight
        );
        dropUniforms[i].set(x, glY, ageSec, d.strength);
        activeCount++;
      }

      updateOpticalLenses(lensNodes, drops, nowMs, currentScrollY);

      if (activeCount > 0) {
        renderer.render(scene, camera);
        animId = requestAnimationFrame(renderLoop);
      } else {
        clearFrameAndSleep();
      }
    };

    const startLoop = () => {
      if (!isRunning && !disposed) {
        isRunning = true;
        animId = requestAnimationFrame(renderLoop);
      }
    };

    const handlePointerDown = (e) => {
      if (recordPointerDrop(dropsRef.current, e)) {
        startLoop();
      }
    };

    const handleContextLost = (event) => {
      event.preventDefault();
      if (animId) cancelAnimationFrame(animId);
      isRunning = false;
      setUseFallback(true);
    };

    window.addEventListener("resize", syncViewportSize);
    window.addEventListener("pointerdown", handlePointerDown, { passive: true });
    canvas.addEventListener("webglcontextlost", handleContextLost);

    return () => {
      disposed = true;
      if (animId) cancelAnimationFrame(animId);
      window.removeEventListener("resize", syncViewportSize);
      window.removeEventListener("pointerdown", handlePointerDown);
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      updateOpticalLenses(lensNodes, [], performance.now(), window.scrollY || 0);
      geometry.dispose();
      material.dispose();
      renderer.dispose();
    };
  }, [useFallback]);

  // Graceful Canvas 2D fallback if WebGL is unavailable or context was lost
  useEffect(() => {
    if (isReducedMotionPreferred()) return;
    if (!useFallback) return;

    const canvas = fallbackCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const lensNodes = lensNodesRef.current;

    let animId = null;
    let isRunning = false;
    let width = window.innerWidth;
    let height = window.innerHeight;

    const handleResize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    handleResize();

    const renderLoop = () => {
      const nowMs = performance.now();
      const currentScrollY = window.scrollY || 0;
      const drops = dropsRef.current;
      const hasActive = renderFallbackFrame(ctx, drops, nowMs, width, height, currentScrollY);

      updateOpticalLenses(lensNodes, drops, nowMs, currentScrollY);

      if (hasActive) {
        animId = requestAnimationFrame(renderLoop);
      } else {
        ctx.clearRect(0, 0, width, height);
        isRunning = false;
      }
    };

    const handlePointerDown = (e) => {
      if (!recordPointerDrop(dropsRef.current, e)) return;

      if (!isRunning) {
        isRunning = true;
        animId = requestAnimationFrame(renderLoop);
      }
    };

    window.addEventListener("resize", handleResize);
    window.addEventListener("pointerdown", handlePointerDown, { passive: true });

    return () => {
      if (animId) cancelAnimationFrame(animId);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("pointerdown", handlePointerDown);
      updateOpticalLenses(lensNodes, [], performance.now(), window.scrollY || 0);
    };
  }, [useFallback]);

  return (
    <>
      {/* Synchronized optical refraction lens pool (subtly distorts underlying UI typography & images along wave crests) */}
      <div
        aria-hidden="true"
        data-testid="pond-ripple-lens-layer"
        className="fixed inset-0 pointer-events-none z-[9997] overflow-hidden"
      >
        {Array.from({ length: MAX_OPTICAL_LENSES }).map((_, idx) => (
          <div
            key={idx}
            ref={(el) => {
              lensNodesRef.current[idx] = el;
            }}
            data-testid={`pond-optical-lens-${idx}`}
            style={{
              display: "none",
              width: `${LENS_BOX_PX}px`,
              height: `${LENS_BOX_PX}px`,
              borderRadius: "9999px",
              backdropFilter: "blur(2.2px) contrast(1.16) brightness(1.06) saturate(1.12)",
              WebkitBackdropFilter: "blur(2.2px) contrast(1.16) brightness(1.06) saturate(1.12)",
              maskImage: LENS_MASK_GRADIENT,
              WebkitMaskImage: LENS_MASK_GRADIENT,
              willChange: "transform, opacity",
            }}
            className="absolute top-0 left-0 pointer-events-none origin-center"
          />
        ))}
      </div>

      {useFallback ? (
        <canvas
          ref={fallbackCanvasRef}
          aria-hidden="true"
          data-testid="pond-ripple-fallback-canvas"
          className="fixed inset-0 w-full h-full pointer-events-none z-[9998]"
        />
      ) : (
        <canvas
          ref={webglCanvasRef}
          aria-hidden="true"
          data-testid="pond-ripple-webgl-canvas"
          className="fixed inset-0 w-full h-full pointer-events-none z-[9998]"
        />
      )}
    </>
  );
};

export default PondRipple;
