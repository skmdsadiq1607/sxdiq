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
  computeWaveFrontRadius,
  computeLensOpacity,
  toShaderCoordinates,
  allocateDropSlot,
  easeWaveOut,
  computeFallbackOpacity,
} from "@/lib/pondPhysics";
import { POND_VERTEX_SHADER, POND_FRAGMENT_SHADER } from "@/lib/pondShader";

describe("pondPhysics & shader", () => {
  it("computes dispersive expanding radius from click impact", () => {
    expect(computeWaveFrontRadius(0, 1)).toBe(0);
    const early = computeWaveFrontRadius(0.25, 1);
    const mid = computeWaveFrontRadius(1.0, 1);
    const late = computeWaveFrontRadius(2.5, 1);
    expect(early).toBeGreaterThan(0);
    expect(mid).toBeGreaterThan(early);
    expect(late).toBeGreaterThan(mid);
  });

  it("ramps optical lens opacity in and dissipates to 0 cleanly", () => {
    expect(computeLensOpacity(0)).toBe(0);
    expect(computeLensOpacity(3.0)).toBe(0);
    const peak = computeLensOpacity(0.15);
    const fading = computeLensOpacity(1.5);
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeGreaterThan(fading);
    expect(fading).toBeGreaterThan(0);
  });

  it("maps client coordinates into scroll-tracked bottom-up shader pixels", () => {
    const atSpawn = toShaderCoordinates(320, 250, 100, 100, 900);
    expect(atSpawn).toEqual({ x: 320, screenY: 250, glY: 650 });

    const afterScroll = toShaderCoordinates(320, 250, 100, 250, 900);
    expect(afterScroll).toEqual({ x: 320, screenY: 100, glY: 800 });
  });

  it("allocates unused or expired slots before evicting oldest drop", () => {
    const drops = Array.from({ length: MAX_SIMULTANEOUS_DROPS }, (_, idx) => ({
      startTimeMs: 1000 + idx * 100,
    }));

    expect(allocateDropSlot(drops, MAX_SIMULTANEOUS_DROPS, 3000, DROP_LIFETIME_SEC)).toBe(0);

    drops[5].startTimeMs = 0;
    expect(allocateDropSlot(drops, MAX_SIMULTANEOUS_DROPS, 4000, DROP_LIFETIME_SEC)).toBe(5);
  });

  it("provides smooth fallback 2D easing and opacity attenuation", () => {
    expect(easeWaveOut(0)).toBe(0);
    expect(easeWaveOut(1)).toBe(1);
    expect(computeFallbackOpacity(0)).toBe(0);
    expect(computeFallbackOpacity(DROP_LIFETIME_SEC)).toBe(0);
    expect(computeFallbackOpacity(0.5)).toBeGreaterThan(0);
  });

  it("guards atan origin in GLSL fragment shader and defines water refraction uniforms", () => {
    expect(POND_VERTEX_SHADER).toContain("varying vec2 vUv;");
    expect(POND_FRAGMENT_SHADER).toContain("uniform vec4 uDrops[MAX_DROPS];");
    expect(POND_FRAGMENT_SHADER).toContain("refract(-V, N, 1.0 / 1.333)");
    expect(POND_FRAGMENT_SHADER).toContain("dist > 0.001 ? atan(delta.y, delta.x) : 0.0");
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

  it("stays idle until clicked and gracefully falls back when WebGL is unavailable", () => {
    webGLState.mode = "fallback";
    const { unmount } = render(<PondRipple />);

    const canvas = screen.getByTestId("pond-ripple-fallback-canvas");
    expect(canvas).toHaveClass("pointer-events-none");
    expect(screen.getByTestId("pond-ripple-lens-layer")).toHaveClass("pointer-events-none");
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();

    const clickEvent = new Event("pointerdown");
    Object.assign(clickEvent, { clientX: 420, clientY: 280, button: 0, pointerType: "mouse" });
    window.dispatchEvent(clickEvent);

    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(120);
    rafCallback();

    expect(mock2dCtx.clearRect).toHaveBeenCalled();
    expect(mock2dCtx.arc).toHaveBeenCalled();
    expect(mock2dCtx.stroke).toHaveBeenCalled();

    unmount();
    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(77);
  });

  it("renders Three.js WebGL shader pass on click, wakes optical lenses, sleeps after fade, and disposes resources", () => {
    const disposeRenderer = vi.fn();
    const renderScene = vi.fn();
    const compileScene = vi.fn();
    const clearRenderer = vi.fn();

    webGLState.mode = "webgl";
    webGLState.instance = () => ({
      getContext: () => ({ isContextLost: () => false }),
      setClearColor: vi.fn(),
      setPixelRatio: vi.fn(),
      setSize: vi.fn(),
      compile: compileScene,
      render: renderScene,
      clear: clearRenderer,
      dispose: disposeRenderer,
    });

    const { unmount } = render(<PondRipple />);

    expect(screen.getByTestId("pond-ripple-webgl-canvas")).toHaveClass("pointer-events-none");
    expect(compileScene).toHaveBeenCalledTimes(1);
    expect(renderScene).not.toHaveBeenCalled();

    // Right-click should be ignored
    const rightClick = new Event("pointerdown");
    Object.assign(rightClick, { clientX: 50, clientY: 50, button: 2, pointerType: "mouse" });
    window.dispatchEvent(rightClick);
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();

    // Primary click spawns drop
    const click = new Event("pointerdown");
    Object.assign(click, { clientX: 500, clientY: 300, button: 0, pointerType: "mouse" });
    window.dispatchEvent(click);
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);

    // Advance 150ms -> Three.js renders and optical lens activates
    vi.advanceTimersByTime(150);
    rafCallback();
    expect(renderScene).toHaveBeenCalledTimes(1);
    const lens0 = screen.getByTestId("pond-optical-lens-0");
    expect(lens0.style.display).toBe("block");

    // Advance past full drop lifetime (>3.2s) -> shader sleeps & clears
    vi.advanceTimersByTime(3500);
    rafCallback();
    expect(clearRenderer).toHaveBeenCalled();
    expect(lens0.style.display).toBe("none");

    unmount();
    expect(disposeRenderer).toHaveBeenCalledTimes(1);
  });
});
