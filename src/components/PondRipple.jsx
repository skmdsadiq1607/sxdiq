import { useEffect, useMemo, useRef, useState } from "react";
import {
  WebGLRenderer,
  WebGLRenderTarget,
  Scene,
  OrthographicCamera,
  PlaneGeometry,
  ShaderMaterial,
  Mesh,
  Vector2,
  Vector4,
  HalfFloatType,
  RGBAFormat,
  LinearFilter,
  ClampToEdgeWrapping,
} from "three";
import {
  MAX_SIMULTANEOUS_DROPS,
  MAX_OPTICAL_LENSES,
  DROP_LIFETIME_SEC,
  LENS_LIFETIME_SEC,
  SIM_FIXED_DT_MS,
  SIM_WAVE_DAMPING,
  computeSimulationSize,
  computeWaveFrontRadius,
  computeDisplacementScale,
  computeLensOpacity,
  createWaveNormalDataUrl,
  toShaderCoordinates,
  allocateDropSlot,
  easeWaveOut,
  computeFallbackOpacity,
} from "@/lib/pondPhysics";
import {
  POND_VERTEX_SHADER,
  POND_DROP_FRAGMENT_SHADER,
  POND_SIM_FRAGMENT_SHADER,
  POND_DISPLAY_FRAGMENT_SHADER,
  POND_ANALYTIC_FRAGMENT_SHADER,
} from "@/lib/pondShader";

const LENS_MASK_GRADIENT =
  "radial-gradient(circle, transparent 18%, rgba(0, 0, 0, 0.85) 34%, black 78%, transparent 94%)";
const LENS_CREST_STOP_RATIO = 0.68;

const isReducedMotionPreferred = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const recordPointerDrop = (drops, event) => {
  if (typeof event.button === "number" && event.button > 0 && event.pointerType !== "touch") {
    return null;
  }

  const nowMs = performance.now();
  const slot = allocateDropSlot(drops, MAX_SIMULTANEOUS_DROPS, nowMs, DROP_LIFETIME_SEC);
  const entry = {
    x: event.clientX,
    spawnClientY: event.clientY,
    spawnScrollY: window.scrollY || 0,
    startTimeMs: nowMs,
    strength: 0.94 + Math.random() * 0.14,
  };
  drops[slot] = entry;
  return entry;
};

/**
 * Updates pooled SVG displacement lenses so underlying DOM typography, borders,
 * and photos physically bend radially along active wavefronts without React re-renders.
 */
const updateOpticalLenses = (lensNodes, dispNodes, drops, nowMs, currentScrollY) => {
  if (!lensNodes || lensNodes.length === 0) return;

  const active = [];
  for (let i = 0; i < drops.length; i++) {
    const d = drops[i];
    if (!d) continue;
    const ageSec = (nowMs - d.startTimeMs) / 1000;
    if (ageSec >= 0 && ageSec < LENS_LIFETIME_SEC) {
      active.push({ drop: d, ageSec });
    }
  }

  active.sort((a, b) => a.ageSec - b.ageSec);

  for (let i = 0; i < lensNodes.length; i++) {
    const node = lensNodes[i];
    const dispNode = dispNodes ? dispNodes[i] : null;
    if (!node) continue;

    if (i >= active.length) {
      if (node.style.display !== "none") node.style.display = "none";
      if (dispNode) dispNode.setAttribute("scale", "0");
      continue;
    }

    const { drop, ageSec } = active[i];
    const opacity = computeLensOpacity(ageSec);
    const scalePx = computeDisplacementScale(ageSec, drop.strength);

    if (opacity <= 0.005 || scalePx <= 0.05) {
      node.style.display = "none";
      if (dispNode) dispNode.setAttribute("scale", "0");
      continue;
    }

    const crestRadius = computeWaveFrontRadius(ageSec, drop.strength);
    const outerRadius = Math.max(24, crestRadius / LENS_CREST_STOP_RATIO);
    const diameter = Math.round(outerRadius * 2);
    const screenY = drop.spawnClientY - (currentScrollY - drop.spawnScrollY);
    const tx = drop.x - outerRadius;
    const ty = screenY - outerRadius;

    node.style.display = "block";
    node.style.width = `${diameter}px`;
    node.style.height = `${diameter}px`;
    node.style.opacity = opacity.toFixed(3);
    node.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`;
    if (dispNode) {
      dispNode.setAttribute("scale", scalePx.toFixed(2));
    }
  }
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
    if (!drop) continue;
    const ageSec = (nowMs - drop.startTimeMs) / 1000;
    if (ageSec < 0 || ageSec >= DROP_LIFETIME_SEC) continue;

    hasActive = true;
    const t = ageSec / DROP_LIFETIME_SEC;
    const drawY = drop.spawnClientY - (currentScrollY - drop.spawnScrollY);
    const primaryR = computeWaveFrontRadius(ageSec, drop.strength);
    const alpha = computeFallbackOpacity(ageSec, 0.45);
    const lineW = Math.max(0.45, 1.8 * (1 - 0.65 * easeWaveOut(t)));

    drawFallbackArc(ctx, drop.x, drawY, primaryR + 1.5, 0, Math.PI * 2, `rgba(10, 14, 22, ${alpha * 0.14})`, lineW * 1.8);
    drawFallbackArc(ctx, drop.x, drawY, primaryR, -Math.PI * 0.78, -Math.PI * 0.34, `rgba(255, 255, 255, ${Math.min(0.85, alpha * 0.9)})`, lineW * 1.15);
    drawFallbackArc(ctx, drop.x, drawY, primaryR, Math.PI * 0.24, Math.PI * 0.56, `rgba(255, 255, 255, ${alpha * 0.45})`, lineW * 0.9);
  }

  return hasActive;
};

const createSimulationTarget = (width, height) =>
  new WebGLRenderTarget(width, height, {
    type: HalfFloatType,
    format: RGBAFormat,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    wrapS: ClampToEdgeWrapping,
    wrapT: ClampToEdgeWrapping,
    depthBuffer: false,
    stencilBuffer: false,
  });

const checkFloatPingPongSupport = (renderer, gl) => {
  if (!renderer.capabilities?.isWebGL2) return false;
  const hasFloatExt =
    gl.getExtension("EXT_color_buffer_float") ||
    gl.getExtension("EXT_color_buffer_half_float");
  if (!hasFloatExt) return false;

  const probe = createSimulationTarget(8, 8);
  renderer.setRenderTarget(probe);
  renderer.clear();
  const status =
    typeof gl.checkFramebufferStatus === "function"
      ? gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
      : true;
  renderer.setRenderTarget(null);
  probe.dispose();
  return status;
};

/**
 * Photorealistic Pond Ripple Overlay.
 *
 * Architecture:
 * - Tier 1 (WebGL2 Float Ping-Pong FBO): Solves the 2D shallow-water PDE across an
 *   aspect-matched GPU grid using a 9-point isotropic Laplacian, scroll advection,
 *   and crystal-clear Fresnel/specular surface shading (no opaque painted blue rings).
 * - Tier 2 (WebGL Backup): Analytic multi-drop interference shader if float FBOs are unsupported.
 * - Tier 3 (2D Fallback): Lightweight Canvas specular fallback if WebGL is unavailable.
 * - Synchronized SVG <feDisplacementMap> backdrop lens pool bends underlying UI typography
 *   and images radially in Chromium along expanding wavefronts, auto-sleeping when calm.
 */
const PondRipple = () => {
  const webglCanvasRef = useRef(null);
  const fallbackCanvasRef = useRef(null);
  const lensNodesRef = useRef([]);
  const dispMapRefs = useRef([]);
  const dropsRef = useRef([]);
  const [useFallback, setUseFallback] = useState(false);

  const waveNormalUrl = useMemo(() => createWaveNormalDataUrl(256), []);

  useEffect(() => {
    if (isReducedMotionPreferred()) return;
    if (useFallback) return;

    const canvas = webglCanvasRef.current;
    if (!canvas) return;
    const lensNodes = lensNodesRef.current;
    const dispNodes = dispMapRefs.current;

    let renderer;
    let scene;
    let camera;
    let geometry;
    let mesh;
    let rtA = null;
    let rtB = null;
    let dropMaterial = null;
    let simMaterial = null;
    let displayMaterial = null;
    let analyticMaterial = null;
    let usePingPong = false;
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

      usePingPong = checkFloatPingPongSupport(renderer, gl);

      if (usePingPong) {
        const { simWidth, simHeight } = computeSimulationSize(
          window.innerWidth,
          window.innerHeight
        );
        rtA = createSimulationTarget(simWidth, simHeight);
        rtB = createSimulationTarget(simWidth, simHeight);

        dropMaterial = new ShaderMaterial({
          vertexShader: POND_VERTEX_SHADER,
          fragmentShader: POND_DROP_FRAGMENT_SHADER,
          uniforms: {
            tWater: { value: rtA.texture },
            uDropCenter: { value: new Vector2(0.5, 0.5) },
            uAspect: { value: window.innerWidth / Math.max(1, window.innerHeight) },
            uRadius: { value: 0.036 },
            uStrength: { value: 0.52 },
          },
          depthTest: false,
          depthWrite: false,
        });

        simMaterial = new ShaderMaterial({
          vertexShader: POND_VERTEX_SHADER,
          fragmentShader: POND_SIM_FRAGMENT_SHADER,
          uniforms: {
            tWater: { value: rtA.texture },
            uTexel: { value: new Vector2(1 / simWidth, 1 / simHeight) },
            uDamping: { value: SIM_WAVE_DAMPING },
            uScrollShift: { value: 0 },
          },
          depthTest: false,
          depthWrite: false,
        });

        displayMaterial = new ShaderMaterial({
          vertexShader: POND_VERTEX_SHADER,
          fragmentShader: POND_DISPLAY_FRAGMENT_SHADER,
          transparent: true,
          premultipliedAlpha: false,
          depthTest: false,
          depthWrite: false,
          uniforms: {
            tWater: { value: rtA.texture },
            uTexel: { value: new Vector2(1 / simWidth, 1 / simHeight) },
          },
        });

        mesh = new Mesh(geometry, displayMaterial);
        scene.add(mesh);
        renderer.compile(scene, camera);
      } else {
        analyticMaterial = new ShaderMaterial({
          vertexShader: POND_VERTEX_SHADER,
          fragmentShader: POND_ANALYTIC_FRAGMENT_SHADER,
          transparent: true,
          premultipliedAlpha: false,
          depthTest: false,
          depthWrite: false,
          uniforms: {
            uResolution: { value: new Vector2(window.innerWidth, window.innerHeight) },
            uMaxAge: { value: DROP_LIFETIME_SEC },
            uDrops: { value: dropUniforms },
          },
        });

        mesh = new Mesh(geometry, analyticMaterial);
        scene.add(mesh);
        renderer.compile(scene, camera);
      }
    } catch {
      dropMaterial?.dispose();
      simMaterial?.dispose();
      displayMaterial?.dispose();
      analyticMaterial?.dispose();
      rtA?.dispose();
      rtB?.dispose();
      geometry?.dispose();
      renderer?.dispose();
      setUseFallback(true);
      return undefined;
    }

    let readTarget = rtA;
    let writeTarget = rtB;
    const swapTargets = () => {
      const tmp = readTarget;
      readTarget = writeTarget;
      writeTarget = tmp;
    };

    const syncViewportSize = () => {
      const width = window.innerWidth;
      const height = Math.max(1, window.innerHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);

      if (usePingPong && dropMaterial && simMaterial && displayMaterial) {
        const { simWidth, simHeight } = computeSimulationSize(width, height);
        readTarget.setSize(simWidth, simHeight);
        writeTarget.setSize(simWidth, simHeight);
        dropMaterial.uniforms.uAspect.value = width / height;
        simMaterial.uniforms.uTexel.value.set(1 / simWidth, 1 / simHeight);
        displayMaterial.uniforms.uTexel.value.set(1 / simWidth, 1 / simHeight);
      } else if (analyticMaterial) {
        analyticMaterial.uniforms.uResolution.value.set(width, height);
      }
    };

    syncViewportSize();

    const pendingImpulses = [];
    let activeUntilMs = 0;
    let lastFrameMs = 0;
    let simAccumulatorMs = 0;
    let prevScrollY = window.scrollY || 0;

    const clearFrameAndSleep = () => {
      if (usePingPong && readTarget && writeTarget) {
        renderer.setRenderTarget(readTarget);
        renderer.clear();
        renderer.setRenderTarget(writeTarget);
        renderer.clear();
        renderer.setRenderTarget(null);
      } else {
        for (let i = 0; i < MAX_SIMULTANEOUS_DROPS; i++) {
          dropUniforms[i].set(0, 0, -1, 1);
        }
      }
      renderer.clear();
      updateOpticalLenses(lensNodes, dispNodes, [], performance.now(), window.scrollY || 0);
      isRunning = false;
      simAccumulatorMs = 0;
    };

    const injectPendingDrops = () => {
      if (!usePingPong || pendingImpulses.length === 0) return;

      const width = Math.max(1, window.innerWidth);
      const height = Math.max(1, window.innerHeight);
      const currentScrollY = window.scrollY || 0;

      while (pendingImpulses.length > 0) {
        const imp = pendingImpulses.shift();
        const { x, glY } = toShaderCoordinates(
          imp.x,
          imp.spawnClientY,
          imp.spawnScrollY,
          currentScrollY,
          height
        );

        dropMaterial.uniforms.tWater.value = readTarget.texture;
        dropMaterial.uniforms.uDropCenter.value.set(x / width, glY / height);
        dropMaterial.uniforms.uStrength.value = 0.52 * imp.strength;

        mesh.material = dropMaterial;
        renderer.setRenderTarget(writeTarget);
        renderer.render(scene, camera);
        swapTargets();
      }
      renderer.setRenderTarget(null);
    };

    const stepSimulationPingPong = (nowMs) => {
      const currentScrollY = window.scrollY || 0;
      const dtMs = lastFrameMs > 0 ? Math.min(64, Math.max(0, nowMs - lastFrameMs)) : SIM_FIXED_DT_MS;
      lastFrameMs = nowMs;
      simAccumulatorMs += dtMs;

      injectPendingDrops();

      let scrollApplied = false;
      const height = Math.max(1, window.innerHeight);

      while (simAccumulatorMs >= SIM_FIXED_DT_MS) {
        const scrollShiftUv = !scrollApplied ? (currentScrollY - prevScrollY) / height : 0;
        scrollApplied = true;
        prevScrollY = currentScrollY;

        simMaterial.uniforms.tWater.value = readTarget.texture;
        simMaterial.uniforms.uScrollShift.value = scrollShiftUv;

        mesh.material = simMaterial;
        renderer.setRenderTarget(writeTarget);
        renderer.render(scene, camera);
        swapTargets();

        simAccumulatorMs -= SIM_FIXED_DT_MS;
      }

      mesh.material = displayMaterial;
      displayMaterial.uniforms.tWater.value = readTarget.texture;
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
    };

    const stepAnalyticShader = (nowMs) => {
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

      if (activeCount > 0) {
        renderer.render(scene, camera);
      }
      return activeCount > 0;
    };

    const renderLoop = () => {
      if (disposed) return;

      const nowMs = performance.now();
      const currentScrollY = window.scrollY || 0;
      updateOpticalLenses(lensNodes, dispNodes, dropsRef.current, nowMs, currentScrollY);

      let keepRunning;
      if (usePingPong) {
        keepRunning = nowMs < activeUntilMs || pendingImpulses.length > 0;
        if (keepRunning) {
          stepSimulationPingPong(nowMs);
        }
      } else {
        keepRunning = stepAnalyticShader(nowMs);
      }

      if (keepRunning) {
        animId = requestAnimationFrame(renderLoop);
      } else {
        lastFrameMs = 0;
        clearFrameAndSleep();
      }
    };

    const startLoop = () => {
      if (!isRunning && !disposed) {
        isRunning = true;
        lastFrameMs = performance.now();
        simAccumulatorMs = SIM_FIXED_DT_MS;
        prevScrollY = window.scrollY || 0;
        animId = requestAnimationFrame(renderLoop);
      }
    };

    const handlePointerDown = (e) => {
      const entry = recordPointerDrop(dropsRef.current, e);
      if (!entry) return;

      activeUntilMs = entry.startTimeMs + DROP_LIFETIME_SEC * 1000;
      if (usePingPong) {
        pendingImpulses.push(entry);
      }
      startLoop();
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
      updateOpticalLenses(lensNodes, dispNodes, [], performance.now(), window.scrollY || 0);
      dropMaterial?.dispose();
      simMaterial?.dispose();
      displayMaterial?.dispose();
      analyticMaterial?.dispose();
      rtA?.dispose();
      rtB?.dispose();
      geometry.dispose();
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
    const dispNodes = dispMapRefs.current;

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

      updateOpticalLenses(lensNodes, dispNodes, drops, nowMs, currentScrollY);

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
      updateOpticalLenses(lensNodes, dispNodes, [], performance.now(), window.scrollY || 0);
    };
  }, [useFallback]);

  return (
    <>
      {waveNormalUrl && (
        <svg
          aria-hidden="true"
          className="fixed w-0 h-0 pointer-events-none overflow-hidden"
          style={{ position: "fixed", width: 0, height: 0 }}
        >
          <defs>
            {Array.from({ length: MAX_OPTICAL_LENSES }).map((_, idx) => (
              <filter
                key={idx}
                id={`pond-refract-${idx}`}
                x="0%"
                y="0%"
                width="100%"
                height="100%"
                colorInterpolationFilters="sRGB"
              >
                <feImage
                  href={waveNormalUrl}
                  x="0"
                  y="0"
                  width="100%"
                  height="100%"
                  preserveAspectRatio="none"
                  result="waveMap"
                />
                <feDisplacementMap
                  ref={(el) => {
                    dispMapRefs.current[idx] = el;
                  }}
                  in="SourceGraphic"
                  in2="waveMap"
                  scale="0"
                  xChannelSelector="R"
                  yChannelSelector="G"
                />
              </filter>
            ))}
          </defs>
        </svg>
      )}

      {/* Optical UI displacement lens pool: curves underlying typography & photos along wave crests */}
      <div
        aria-hidden="true"
        data-testid="pond-ripple-lens-layer"
        className="fixed inset-0 pointer-events-none z-[9997] overflow-hidden"
      >
        {Array.from({ length: MAX_OPTICAL_LENSES }).map((_, idx) => {
          const filterVal = waveNormalUrl ? `url(#pond-refract-${idx})` : undefined;
          return (
            <div
              key={idx}
              ref={(el) => {
                lensNodesRef.current[idx] = el;
              }}
              data-testid={`pond-optical-lens-${idx}`}
              style={{
                display: "none",
                borderRadius: "9999px",
                overflow: "hidden",
                backdropFilter: filterVal,
                WebkitBackdropFilter: filterVal,
                maskImage: LENS_MASK_GRADIENT,
                WebkitMaskImage: LENS_MASK_GRADIENT,
                willChange: "transform, width, height, opacity",
              }}
              className="absolute top-0 left-0 pointer-events-none"
            />
          );
        })}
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
