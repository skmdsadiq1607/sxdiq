import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

const { webGLState } = vi.hoisted(() => ({
  webGLState: {
    mode: "fallback",
    instance: null,
  },
}));

vi.mock("three", async (importOriginal) => {
  const actual = await importOriginal();
  class MockWebGLRenderer {
    constructor(...args) {
      if (webGLState.mode === "fallback") {
        throw new Error("Error creating WebGL context.");
      }
      return webGLState.instance(...args);
    }
  }
  return {
    ...actual,
    WebGLRenderer: MockWebGLRenderer,
  };
});

import PondRipple from "@/components/PondRipple";
import {
  MAX_SIMULTANEOUS_DROPS,
  DROP_LIFETIME_SEC,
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

describe("pondPhysics & photorealistic shaders", () => {
  it("scales simulation grid proportionally to viewport aspect ratio", () => {
    const desktop = computeSimulationSize(1920, 1080);
    expect(desktop.simWidth).toBe(420);
    expect(desktop.simHeight).toBe(236);

    const mobile = computeSimulationSize(390, 844);
    expect(mobile.simHeight).toBeGreaterThan(mobile.simWidth);
    expect(mobile.simWidth).toBeGreaterThanOrEqual(96);
  });

  it("computes dispersive wavefront propagation, displacement decay, and lens opacity", () => {
    expect(computeWaveFrontRadius(0, 1)).toBe(0);
    expect(computeWaveFrontRadius(1.0, 1)).toBeGreaterThan(computeWaveFrontRadius(0.25, 1));

    expect(computeDisplacementScale(0, 1)).toBe(0);
    expect(computeDisplacementScale(3.0, 1)).toBe(0);
    const earlyScale = computeDisplacementScale(0.15, 1);
    const lateScale = computeDisplacementScale(1.6, 1);
    expect(earlyScale).toBeGreaterThan(lateScale);
    expect(lateScale).toBeGreaterThan(0);

    expect(computeLensOpacity(0)).toBe(0);
    expect(computeLensOpacity(3.0)).toBe(0);
    expect(computeLensOpacity(0.2)).toBeGreaterThan(0);
  });

  it("maps client coordinates into scroll-tracked bottom-up shader pixels", () => {
    expect(toShaderCoordinates(320, 250, 100, 100, 900)).toEqual({
      x: 320,
      screenY: 250,
      glY: 650,
    });
    expect(toShaderCoordinates(320, 250, 100, 250, 900)).toEqual({
      x: 320,
      screenY: 100,
      glY: 800,
    });
  });

  it("allocates expired slots first and evicts oldest active drop under burst clicks", () => {
    const drops = Array.from({ length: MAX_SIMULTANEOUS_DROPS }, (_, idx) => ({
      startTimeMs: 1000 + idx * 100,
    }));
    expect(allocateDropSlot(drops, MAX_SIMULTANEOUS_DROPS, 3000, DROP_LIFETIME_SEC)).toBe(0);
    drops[5].startTimeMs = 0;
    expect(allocateDropSlot(drops, MAX_SIMULTANEOUS_DROPS, 4000, DROP_LIFETIME_SEC)).toBe(5);
  });

  it("provides smooth fallback 2D attenuation and safe normal map generation", () => {
    expect(easeWaveOut(0)).toBe(0);
    expect(easeWaveOut(1)).toBe(1);
    expect(computeFallbackOpacity(0)).toBe(0);
    expect(computeFallbackOpacity(DROP_LIFETIME_SEC)).toBe(0);
    expect(computeFallbackOpacity(0.4)).toBeGreaterThan(0);

    // Gracefully returns empty string when canvas 2d context is unavailable
    const ctxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    expect(createWaveNormalDataUrl(32)).toBe("");

    // Verifies valid neutral (128, 128, 128, 255) borders and radial gradient slope encoding
    const buffer = new Uint8ClampedArray(64 * 64 * 4);
    ctxSpy.mockReturnValue({
      createImageData: () => ({ data: buffer }),
      putImageData: vi.fn(),
    });
    const toDataUrlSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "toDataURL")
      .mockReturnValue("data:image/png;base64,MOCK");

    expect(createWaveNormalDataUrl(64)).toBe("data:image/png;base64,MOCK");
    // Top-left corner (0,0) must stay exactly neutral (128, 128, 128, 255) to prevent box edge seams
    expect([buffer[0], buffer[1], buffer[2], buffer[3]]).toEqual([128, 128, 128, 255]);
    // Outer wave crest slope along +X axis (pixel around x=52, y=32 -> r ≈ 0.64) diverges from neutral 128
    const midRightOffset = (32 * 64 + 52) * 4;
    expect(buffer[midRightOffset]).not.toBe(128);
    expect(buffer[midRightOffset + 3]).toBe(255);

    ctxSpy.mockRestore();
    toDataUrlSpy.mockRestore();
  });

  it("defines ping-pong PDE shaders without artificial blue paint and guards atan origin", () => {
    expect(POND_VERTEX_SHADER).toContain("varying vec2 vUv;");
    expect(POND_DROP_FRAGMENT_SHADER).toContain("uniform vec2 uDropCenter;");
    expect(POND_SIM_FRAGMENT_SHADER).toContain("uScrollShift");
    expect(POND_DISPLAY_FRAGMENT_SHADER).toContain("pow(max(dot(N, H1), 0.0), 150.0)");
    expect(POND_DISPLAY_FRAGMENT_SHADER).not.toContain("causticCobalt");
    expect(POND_ANALYTIC_FRAGMENT_SHADER).toContain("dist > 0.001 ? atan(delta.y, delta.x) : 0.0");
  });
});

describe("PondRipple component", () => {
  let mock2dCtx;
  let rafCallback;

  beforeEach(() => {
    vi.useFakeTimers();
    rafCallback = null;
    mock2dCtx = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
    };

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((type) => {
      if (type === "2d") return mock2dCtx;
      return null;
    });
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallback = cb;
      return 77;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("Tier 1: runs Three.js Ping-Pong FBO simulation on WebGL2 float GPUs, sleeps cleanly, and disposes", () => {
    const setRenderTarget = vi.fn();
    const compileScene = vi.fn();
    const renderScene = vi.fn();
    const clearRenderer = vi.fn();
    const disposeRenderer = vi.fn();

    webGLState.mode = "webgl";
    webGLState.instance = () => ({
      capabilities: { isWebGL2: true },
      getContext: () => ({
        isContextLost: () => false,
        getExtension: (name) => (name === "EXT_color_buffer_half_float" ? {} : null),
        FRAMEBUFFER: 36160,
        FRAMEBUFFER_COMPLETE: 36053,
        checkFramebufferStatus: () => 36053,
      }),
      setClearColor: vi.fn(),
      setPixelRatio: vi.fn(),
      setSize: vi.fn(),
      setRenderTarget,
      compile: compileScene,
      render: renderScene,
      clear: clearRenderer,
      dispose: disposeRenderer,
    });

    const { unmount } = render(<PondRipple />);

    expect(screen.getByTestId("pond-ripple-webgl-canvas")).toHaveClass("pointer-events-none");
    expect(compileScene).toHaveBeenCalledTimes(1);
    expect(renderScene).not.toHaveBeenCalled();

    // Right-click ignored
    const rightClick = new Event("pointerdown");
    Object.assign(rightClick, { clientX: 50, clientY: 50, button: 2, pointerType: "mouse" });
    window.dispatchEvent(rightClick);
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();

    // Click launches ping-pong impulse + sim + display render passes
    const click = new Event("pointerdown");
    Object.assign(click, { clientX: 600, clientY: 350, button: 0, pointerType: "mouse" });
    window.dispatchEvent(click);
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(18);
    rafCallback();
    // 1 drop injection + 2 fixed-timestep sim substeps + 1 screen display = 4 render calls
    expect(renderScene).toHaveBeenCalledTimes(4);
    expect(setRenderTarget).toHaveBeenCalled();

    // Optical refraction lens wakes cleanly during ripple window
    const lens0 = screen.getByTestId("pond-optical-lens-0");
    expect(lens0.style.display).toBe("block");

    // Advance past 3.5s dissipation -> sleeps cleanly & hides lenses
    vi.advanceTimersByTime(3600);
    rafCallback();
    expect(clearRenderer).toHaveBeenCalled();
    expect(lens0.style.display).toBe("none");

    unmount();
    expect(disposeRenderer).toHaveBeenCalledTimes(1);
  });

  it("Tier 2: falls back to analytic multi-drop GLSL shader when float FBO is unavailable", () => {
    const renderScene = vi.fn();
    const clearRenderer = vi.fn();
    const disposeRenderer = vi.fn();

    webGLState.mode = "webgl";
    webGLState.instance = () => ({
      capabilities: { isWebGL2: false },
      getContext: () => ({
        isContextLost: () => false,
        getExtension: () => null,
      }),
      setClearColor: vi.fn(),
      setPixelRatio: vi.fn(),
      setSize: vi.fn(),
      compile: vi.fn(),
      render: renderScene,
      clear: clearRenderer,
      dispose: disposeRenderer,
    });

    const { unmount } = render(<PondRipple />);

    const click = new Event("pointerdown");
    Object.assign(click, { clientX: 300, clientY: 200, button: 0, pointerType: "touch" });
    window.dispatchEvent(click);

    vi.advanceTimersByTime(120);
    rafCallback();
    expect(renderScene).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(3600);
    rafCallback();
    expect(clearRenderer).toHaveBeenCalled();

    unmount();
    expect(disposeRenderer).toHaveBeenCalledTimes(1);
  });

  it("Tier 3: degrades gracefully to Canvas 2D fallback when WebGL is unsupported", () => {
    webGLState.mode = "fallback";
    const { unmount } = render(<PondRipple />);

    const canvas = screen.getByTestId("pond-ripple-fallback-canvas");
    expect(canvas).toHaveClass("pointer-events-none");
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();

    const clickEvent = new Event("pointerdown");
    Object.assign(clickEvent, { clientX: 420, clientY: 280, button: 0, pointerType: "mouse" });
    window.dispatchEvent(clickEvent);

    vi.advanceTimersByTime(120);
    rafCallback();

    expect(mock2dCtx.clearRect).toHaveBeenCalled();
    expect(mock2dCtx.arc).toHaveBeenCalled();
    expect(mock2dCtx.stroke).toHaveBeenCalled();

    unmount();
    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(77);
  });
});
