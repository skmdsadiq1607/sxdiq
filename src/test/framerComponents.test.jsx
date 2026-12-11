import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import SpotlightCard from "@/components/framer/SpotlightCard";
import Tilt3DCard from "@/components/framer/Tilt3DCard";
import MagneticButton from "@/components/framer/MagneticButton";
import ScrambleText from "@/components/framer/ScrambleText";
import FloatingContourDock from "@/components/framer/FloatingContourDock";

describe("Framer Marketplace adapted components", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("SpotlightCard renders children and forwards hover lifecycle events cleanly", () => {
    const onEnter = vi.fn();
    const onLeave = vi.fn();
    render(
      <SpotlightCard isWhiteBg={true} onMouseEnter={onEnter} onMouseLeave={onLeave} className="rounded-3xl">
        <span>Spotlight Content</span>
      </SpotlightCard>
    );

    const content = screen.getByText("Spotlight Content");
    expect(content).toBeInTheDocument();

    const card = content.parentElement.parentElement;
    fireEvent.mouseEnter(card);
    expect(onEnter).toHaveBeenCalledTimes(1);

    fireEvent.pointerMove(card, { clientX: 50, clientY: 60, pointerType: "mouse" });
    fireEvent.pointerLeave(card);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it("Tilt3DCard handles pointer tilt interactions and reduced motion gracefully", () => {
    const { rerender } = render(
      <Tilt3DCard maxTilt={6}>
        <div>Project Preview</div>
      </Tilt3DCard>
    );
    const preview = screen.getByText("Project Preview");
    fireEvent.pointerMove(preview.parentElement, { clientX: 10, clientY: 20, pointerType: "mouse" });
    fireEvent.pointerLeave(preview.parentElement);
    expect(preview).toBeInTheDocument();

    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }));

    rerender(
      <Tilt3DCard>
        <div>Reduced Motion Preview</div>
      </Tilt3DCard>
    );
    expect(screen.getByText("Reduced Motion Preview")).toBeInTheDocument();
  });

  it("MagneticButton wraps actionable triggers cleanly with pointer tracking", () => {
    render(
      <MagneticButton shimmerTone="light">
        <button type="button">Launch Demo</button>
      </MagneticButton>
    );
    const btn = screen.getByRole("button", { name: "Launch Demo" });
    fireEvent.pointerMove(btn.parentElement, { clientX: 40, clientY: 20, pointerType: "mouse" });
    fireEvent.pointerLeave(btn.parentElement);
    expect(btn).toBeInTheDocument();
  });

  it("ScrambleText preserves text and cleans up active animation frames on unmount", () => {
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(55);
    const cancelSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const { unmount } = render(<ScrambleText text="Projects" />);
    const el = screen.getByText("Projects");
    fireEvent.mouseEnter(el);
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);

    unmount();
    expect(cancelSpy).toHaveBeenCalledWith(55);
  });
});

describe("FloatingContourDock", () => {
  beforeEach(() => {
    Object.defineProperty(window, "scrollY", { value: 0, writable: true, configurable: true });
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("stays hidden at Hero top and reveals with scroll-to-top action after scrolling", () => {
    render(<FloatingContourDock />);
    expect(screen.queryByTestId("floating-contour-dock")).not.toBeInTheDocument();

    act(() => {
      window.scrollY = 500;
      window.dispatchEvent(new Event("scroll"));
    });

    const dock = screen.getByTestId("floating-contour-dock");
    expect(dock).toBeInTheDocument();

    const backToTopBtn = screen.getByTestId("dock-scroll-top");
    fireEvent.click(backToTopBtn);
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
  });
});
