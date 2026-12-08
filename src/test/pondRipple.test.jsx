import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import PondRipple from "@/components/PondRipple";
import {
  easeWaveOut,
  computeWaveOpacity,
  computeWaveRadius,
  createSplashWaves,
} from "@/lib/pondPhysics";

describe("pondPhysics", () => {
  it("eases wave expansion briskly then decelerates smoothly", () => {
    expect(easeWaveOut(0)).toBe(0);
    expect(easeWaveOut(1)).toBe(1);
    const mid = easeWaveOut(0.5);
    expect(mid).toBeGreaterThan(0.5);
    expect(easeWaveOut(-0.2)).toBe(0);
    expect(easeWaveOut(1.5)).toBe(1);
  });

  it("computes smooth wave fade-in and attenuation fade-out", () => {
    expect(computeWaveOpacity(0, 0.8)).toBe(0);
    expect(computeWaveOpacity(1, 0.8)).toBe(0);
    const early = computeWaveOpacity(0.03, 0.8);
    const peakNearStart = computeWaveOpacity(0.1, 0.8);
    const late = computeWaveOpacity(0.85, 0.8);
    expect(early).toBeGreaterThan(0);
    expect(peakNearStart).toBeGreaterThan(early);
    expect(peakNearStart).toBeGreaterThan(late);
    expect(late).toBeGreaterThan(0);
  });

  it("interpolates radius accurately from minRadius to maxRadius", () => {
    expect(computeWaveRadius(0, 4, 160)).toBe(4);
    expect(computeWaveRadius(1, 4, 160)).toBe(160);
  });

  it("creates 4 staggered waves for a stone drop and 2 subtle waves for cursor skim", () => {
    const dropWaves = createSplashWaves(200, 300, 120, 1000, true);
    expect(dropWaves).toHaveLength(4);
    expect(dropWaves[0].startTime).toBe(1000);
    expect(dropWaves[1].startTime).toBeGreaterThan(dropWaves[0].startTime);
    expect(dropWaves[3].startTime).toBeGreaterThan(dropWaves[2].startTime);
    expect(dropWaves[0].maxRadius).toBeGreaterThan(dropWaves[3].maxRadius);
    expect(dropWaves[0].spawnScrollY).toBe(120);

    const skimWaves = createSplashWaves(200, 300, 0, 2000, false);
    expect(skimWaves).toHaveLength(2);
    expect(skimWaves[0].peakAlpha).toBeLessThan(dropWaves[0].peakAlpha);
    expect(skimWaves[0].maxRadius).toBeLessThan(dropWaves[0].maxRadius);
  });
});

describe("PondRipple component", () => {
  let mockCtx;
  let rafCallback;

  beforeEach(() => {
    vi.useFakeTimers();
    rafCallback = null;
    mockCtx = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
    };

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(mockCtx);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallback = cb;
      return 42;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("renders dual pointer-transparent canvases with blend difference and normal layers", () => {
    render(<PondRipple />);

    const diffCanvas = screen.getByTestId("pond-ripple-diff-canvas");
    const colorCanvas = screen.getByTestId("pond-ripple-color-canvas");

    expect(diffCanvas).toHaveClass("pointer-events-none", "mix-blend-difference");
    expect(colorCanvas).toHaveClass("pointer-events-none");
    expect(colorCanvas).not.toHaveClass("mix-blend-difference");
    expect(diffCanvas).toHaveAttribute("aria-hidden", "true");
    expect(colorCanvas).toHaveAttribute("aria-hidden", "true");
  });

  it("spawns and renders pond ripples on pointerdown and stops loop cleanly on unmount", () => {
    const { unmount } = render(<PondRipple />);

    const pointerDown = new Event("pointerdown");
    Object.assign(pointerDown, { clientX: 400, clientY: 250, button: 0, pointerType: "mouse" });
    window.dispatchEvent(pointerDown);

    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(typeof rafCallback).toBe("function");

    // Advance clock 50ms into first wave and run animation frame
    vi.advanceTimersByTime(50);
    rafCallback(performance.now());

    expect(mockCtx.clearRect).toHaveBeenCalled();
    expect(mockCtx.arc).toHaveBeenCalled();
    expect(mockCtx.stroke).toHaveBeenCalled();

    unmount();
    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(42);
  });

  it("ignores secondary mouse button clicks", () => {
    render(<PondRipple />);

    const rightClick = new Event("pointerdown");
    Object.assign(rightClick, { clientX: 100, clientY: 100, button: 2, pointerType: "mouse" });
    window.dispatchEvent(rightClick);

    expect(window.requestAnimationFrame).not.toHaveBeenCalled();
  });
});
