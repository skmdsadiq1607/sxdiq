import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

const { webGLState } = vi.hoisted(() => ({
  webGLState: {
    mode: "webgl",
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

describe("pondPhysics & shader treatment", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("caps simulation grid dimensions while matching viewport aspect ratio", () => {
    const desktop = computeSimulationSize(1920, 1080);
    expect(desktop.simWidth).toBe(360);
    expect(desktop.simHeight).toBe(203);

    const mobile = computeSimulationSize(390, 844);
    expect(mobile.simHeight).toBeGreaterThan(mobile.simWidth);
    expect(mobile.simWidth).toBeGreaterThanOrEqual(96);
  });

  it("throttles cursor movement by minimum travel distance and cooldown", () => {
    expect(shouldSpawnCursorDrop(100, 100, 1000, { x: -1000, y: -1000 }, 0)).toBe(true);
    // Too soon (< 140ms) even with large move
    expect(shouldSpawnCursorDrop(300, 300, 1050, { x: 100, y: 100 }, 1000)).toBe(false);
    // Too close (< 46px) after cooldown
    expect(shouldSpawnCursorDrop(120, 110, 1200, { x: 100, y: 100 }, 1000)).toBe(false);
    // Far enough and cooled down
    expect(shouldSpawnCursorDrop(160, 110, 1200, { x: 100, y: 100 }, 1000)).toBe(true);
  });

  it("maps pointer coordinates to scroll-tracked bottom-up shader pixels", () => {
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

  it("caps simultaneous ripples and recycles expired or oldest slots", () => {
    const drops = Array.from({ length: MAX_SIMULTANEOUS_DROPS }, (_, idx) => ({
      startTimeMs: 1000 + idx * 100,
    }));
    expect(allocateDropSlot(drops, MAX_SIMULTANEOUS_DROPS, 2000, DROP_LIFETIME_SEC)).toBe(0);
    drops[3].startTimeMs = 0;
    expect(allocateDropSlot(drops, MAX_SIMULTANEOUS_DROPS, 3500, DROP_LIFETIME_SEC)).toBe(3);
  });

  it("detects constrained device performance hints safely", () => {
    expect(isConstrainedPerformanceEnvironment()).toBe(false);

    vi.spyOn(navigator, "hardwareConcurrency", "get").mockReturnValue(2);
    expect(isConstrainedPerformanceEnvironment()).toBe(true);
  });

  it("uses restrained monochrome + subtle cobalt sheen in display shader", () => {
    expect(POND_VERTEX_SHADER).toContain("varying vec2 vUv;");
    expect(POND_DROP_FRAGMENT_SHADER).toContain("uDropCenter");
    expect(POND_SIM_FRAGMENT_SHADER).toContain("uScrollShift");
    expect(POND_DISPLAY_FRAGMENT_SHADER).toContain("cobaltCol");
    expect(POND_DISPLAY_FRAGMENT_SHADER).toContain("clamp(whiteAlpha + cobaltAlpha + darkAlpha, 0.0, 0.56)");
    expect(POND_ANALYTIC_FRAGMENT_SHADER).toContain("#define MAX_DROPS 8");
  });
});

describe("PondRipple component", () => {
  let rafCallback;

  beforeEach(() => {
    vi.useFakeTimers();
    rafCallback = null;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallback = cb;
      return 91;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("creates soft ripples on mouse movement, throttles rapid moves, sleeps on fade, and disposes", () => {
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

    const canvas = screen.getByTestId("pond-ripple-webgl-canvas");
    expect(canvas).toHaveClass("pointer-events-none");
    expect(compileScene).toHaveBeenCalledTimes(1);
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();

    // Touch move on touchscreens must NOT spawn continuous cursor trails
    const touchMove = new Event("pointermove");
    Object.assign(touchMove, { clientX: 200, clientY: 200, pointerType: "touch" });
    window.dispatchEvent(touchMove);
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();

    // Mouse move triggers ripple drop and wakes rAF loop
    const mouseMove1 = new Event("pointermove");
    Object.assign(mouseMove1, { clientX: 220, clientY: 220, pointerType: "mouse" });
    window.dispatchEvent(mouseMove1);
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(18);
    rafCallback();
    // 1 drop injection + 2 fixed-timestep sim steps + 1 display pass = 4 renders
    expect(renderScene).toHaveBeenCalledTimes(4);
    expect(setRenderTarget).toHaveBeenCalled();

    // Advance past 2.8s lifetime -> clears FBOs & backbuffer and sleeps
    vi.advanceTimersByTime(3000);
    rafCallback();
    expect(clearRenderer).toHaveBeenCalled();

    unmount();
    expect(disposeRenderer).toHaveBeenCalledTimes(1);
  });

  it("triggers ripples on touch tap via pointerdown", () => {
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

    const touchTap = new Event("pointerdown");
    Object.assign(touchTap, { clientX: 180, clientY: 320, button: 0, pointerType: "touch" });
    window.dispatchEvent(touchTap);
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(80);
    rafCallback();
    expect(renderScene).toHaveBeenCalledTimes(1);

    unmount();
    expect(disposeRenderer).toHaveBeenCalledTimes(1);
  });

  it("renders static non-animated fallback when prefers-reduced-motion is enabled", () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }));

    render(<PondRipple />);

    const fallback = screen.getByTestId("pond-ripple-static-fallback");
    expect(fallback).toHaveClass("pointer-events-none");
    expect(screen.queryByTestId("pond-ripple-webgl-canvas")).not.toBeInTheDocument();
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();
  });

  it("renders static non-animated fallback when device performance is limited or WebGL fails", () => {
    webGLState.mode = "fallback";
    render(<PondRipple />);

    expect(screen.getByTestId("pond-ripple-static-fallback")).toHaveClass("pointer-events-none");
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();
  });
});
