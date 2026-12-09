import { useEffect, useRef, useState } from "react";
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
  MAX_PENDING_IMPULSES,
  DROP_LIFETIME_SEC,
  SIM_FIXED_DT_MS,
  SIM_WAVE_DAMPING,
  SIM_MAX_SIDE_PX,
  isReducedMotionPreferred,
  isConstrainedPerformanceEnvironment,
  computeSimulationSize,
  shouldSpawnCursorDrop,
  toShaderCoordinates,
  allocateDropSlot,
} from "@/lib/pondPhysics";
import {
  POND_VERTEX_SHADER,
  POND_DROP_FRAGMENT_SHADER,
  POND_SIM_FRAGMENT_SHADER,
  POND_DISPLAY_FRAGMENT_SHADER,
  POND_ANALYTIC_FRAGMENT_SHADER,
} from "@/lib/pondShader";

const createDropEntry = (x, y, strength, radius) => ({
  x,
  spawnClientY: y,
  spawnScrollY: window.scrollY || 0,
  startTimeMs: performance.now(),
  strength,
  radius,
});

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
  const complete =
    typeof gl.checkFramebufferStatus === "function"
      ? gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
      : true;
  renderer.setRenderTarget(null);
  probe.dispose();
  return complete;
};

/**
 * Zero-animation static fallback displayed when `prefers-reduced-motion` is enabled,
 * device hardware/network performance is constrained, or WebGL is unavailable.
 */
const StaticPondFallback = () => (
  <div
    aria-hidden="true"
    data-testid="pond-ripple-static-fallback"
    className="fixed inset-0 pointer-events-none z-[9998] overflow-hidden flex items-center justify-center mix-blend-difference"
  >
    <svg
      viewBox="0 0 400 400"
      className="w-[min(68vw,420px)] h-[min(68vw,420px)] opacity-80"
      fill="none"
    >
      <circle cx="200" cy="200" r="56" stroke="rgba(255, 255, 255, 0.08)" strokeWidth="0.8" />
      <circle cx="200" cy="200" r="108" stroke="rgba(0, 82, 255, 0.14)" strokeWidth="0.9" />
      <circle cx="200" cy="200" r="168" stroke="rgba(255, 255, 255, 0.05)" strokeWidth="0.7" />
    </svg>
  </div>
);

/**
 * Restrained interactive pond-water ripple overlay matched to the monochrome +
 * cobalt portfolio palette.
 *
 * - Mouse/pen cursor movement gently triggers soft expanding droplets (throttled & capped).
 * - Touchscreens ignore continuous drag movement and respond solely on tap.
 * - Sleeps `requestAnimationFrame` whenever ripples settle or tab becomes hidden.
 * - Degrades cleanly to `StaticPondFallback` on reduced motion, weak devices, or missing WebGL.
 */
const PondRipple = () => {
  const webglCanvasRef = useRef(null);
  const dropsRef = useRef([]);
  const [useStaticFallback, setUseStaticFallback] = useState(
    () => isReducedMotionPreferred() || isConstrainedPerformanceEnvironment()
  );

  // Listen dynamically to OS reduced-motion preference changes
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return undefined;
    }

    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncPreference = () => {
      setUseStaticFallback(mediaQuery.matches || isConstrainedPerformanceEnvironment());
    };

    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", syncPreference);
      return () => mediaQuery.removeEventListener("change", syncPreference);
    }
    mediaQuery.addListener?.(syncPreference);
    return () => mediaQuery.removeListener?.(syncPreference);
  }, []);

  useEffect(() => {
    if (useStaticFallback) return undefined;

    const canvas = webglCanvasRef.current;
    if (!canvas) return undefined;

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
          window.innerHeight,
          SIM_MAX_SIDE_PX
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
            uRadius: { value: 0.028 },
            uStrength: { value: 0.28 },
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
      setUseStaticFallback(true);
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
        const { simWidth, simHeight } = computeSimulationSize(width, height, SIM_MAX_SIDE_PX);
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
    let lastCursorPos = { x: -1000, y: -1000 };
    let lastCursorDropMs = 0;

    const clearFrameAndSleep = () => {
      if (animId) {
        cancelAnimationFrame(animId);
        animId = null;
      }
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
      pendingImpulses.length = 0;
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
        dropMaterial.uniforms.uRadius.value = imp.radius;
        dropMaterial.uniforms.uStrength.value = imp.strength;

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

    const enqueueDrop = (x, y, strength, radius) => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;

      const drops = dropsRef.current;
      const entry = createDropEntry(x, y, strength, radius);
      const slot = allocateDropSlot(drops, MAX_SIMULTANEOUS_DROPS, entry.startTimeMs, DROP_LIFETIME_SEC);
      drops[slot] = entry;
      activeUntilMs = entry.startTimeMs + DROP_LIFETIME_SEC * 1000;

      if (usePingPong) {
        if (pendingImpulses.length >= MAX_PENDING_IMPULSES) {
          pendingImpulses.shift();
        }
        pendingImpulses.push(entry);
      }

      startLoop();
    };

    const handlePointerMove = (e) => {
      // Touchscreens trigger ripples only on tap, ignoring continuous drag swipes
      if (e.pointerType === "touch") return;

      const nowMs = performance.now();
      if (!shouldSpawnCursorDrop(e.clientX, e.clientY, nowMs, lastCursorPos, lastCursorDropMs)) {
        return;
      }

      lastCursorPos = { x: e.clientX, y: e.clientY };
      lastCursorDropMs = nowMs;
      enqueueDrop(e.clientX, e.clientY, 0.24, 0.025);
    };

    const handlePointerDown = (e) => {
      if (typeof e.button === "number" && e.button > 0 && e.pointerType !== "touch") return;
      enqueueDrop(e.clientX, e.clientY, 0.4, 0.032);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        clearFrameAndSleep();
      }
    };

    const handleContextLost = (event) => {
      event.preventDefault();
      clearFrameAndSleep();
      setUseStaticFallback(true);
    };

    window.addEventListener("resize", syncViewportSize);
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("pointerdown", handlePointerDown, { passive: true });
    document.addEventListener("visibilitychange", handleVisibilityChange);
    canvas.addEventListener("webglcontextlost", handleContextLost);

    return () => {
      disposed = true;
      if (animId) cancelAnimationFrame(animId);
      window.removeEventListener("resize", syncViewportSize);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      dropMaterial?.dispose();
      simMaterial?.dispose();
      displayMaterial?.dispose();
      analyticMaterial?.dispose();
      rtA?.dispose();
      rtB?.dispose();
      geometry.dispose();
      renderer.dispose();
    };
  }, [useStaticFallback]);

  if (useStaticFallback) {
    return <StaticPondFallback />;
  }

  return (
    <canvas
      ref={webglCanvasRef}
      aria-hidden="true"
      data-testid="pond-ripple-webgl-canvas"
      className="fixed inset-0 w-full h-full pointer-events-none z-[9998]"
    />
  );
};

export default PondRipple;
