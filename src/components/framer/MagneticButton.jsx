import { motion, useMotionValue, useReducedMotion, useSpring } from "framer-motion";

/**
 * Adapted from Framer Marketplace's Magnetic Button & Shimmer Line Button:
 * pulls softly toward the pointer using spring physics on desktop and adds an
 * optional subtle shimmer sweep across the button surface without breaking clicks.
 */
const MagneticButton = ({
  children,
  className = "",
  strength = 0.24,
  maxOffset = 8,
  shimmer = true,
  shimmerTone = "light",
  as = "div",
  ...rest
}) => {
  const prefersReduced = useReducedMotion();
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);

  const x = useSpring(rawX, { stiffness: 320, damping: 22, mass: 0.5 });
  const y = useSpring(rawY, { stiffness: 320, damping: 22, mass: 0.5 });

  const handlePointerMove = (e) => {
    if (prefersReduced || e.pointerType === "touch") return;
    const rect = e.currentTarget.getBoundingClientRect();
    const dx = (e.clientX - (rect.left + rect.width / 2)) * strength;
    const dy = (e.clientY - (rect.top + rect.height / 2)) * strength;
    rawX.set(Math.max(-maxOffset, Math.min(maxOffset, dx)));
    rawY.set(Math.max(-maxOffset, Math.min(maxOffset, dy)));
  };

  const handlePointerLeave = () => {
    rawX.set(0);
    rawY.set(0);
  };

  const MotionTag = as === "span" ? motion.span : motion.div;
  const shimmerGradient =
    shimmerTone === "dark"
      ? "linear-gradient(110deg, transparent 35%, rgba(0, 82, 255, 0.22) 50%, transparent 65%)"
      : "linear-gradient(110deg, transparent 35%, rgba(255, 255, 255, 0.28) 50%, transparent 65%)";

  return (
    <MotionTag
      style={prefersReduced ? undefined : { x, y }}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className={`relative inline-flex group/mag ${className}`}
      {...rest}
    >
      {children}
      {shimmer && !prefersReduced && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-full overflow-hidden"
        >
          <span
            style={{ background: shimmerGradient }}
            className="block w-full h-full -translate-x-full group-hover/mag:translate-x-full transition-transform duration-700 ease-out"
          />
        </span>
      )}
    </MotionTag>
  );
};

export default MagneticButton;
