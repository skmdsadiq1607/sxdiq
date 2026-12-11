import { motion, useMotionTemplate, useMotionValue, useReducedMotion } from "framer-motion";

/**
 * Adapted from Framer Marketplace's BorderGlow & Bento Spotlight Grid:
 * tracks pointer position with MotionValues (0 React re-renders) to project
 * an edge-sensitive cobalt border glow and subtle interior spotlight.
 */
const SpotlightCard = ({
  children,
  className = "",
  isWhiteBg = false,
  spotlightColor = "rgba(0, 82, 255, 0.14)",
  borderGlowColor = "rgba(0, 82, 255, 0.65)",
  whileInView,
  initial,
  viewport,
  transition,
  whileHover,
  onClick,
  onMouseEnter,
  onMouseLeave,
}) => {
  const prefersReduced = useReducedMotion();
  const mouseX = useMotionValue(-1000);
  const mouseY = useMotionValue(-1000);

  const handlePointerMove = (e) => {
    if (prefersReduced || e.pointerType === "touch") return;
    const rect = e.currentTarget.getBoundingClientRect();
    mouseX.set(e.clientX - rect.left);
    mouseY.set(e.clientY - rect.top);
  };

  const handlePointerLeave = (e) => {
    mouseX.set(-1000);
    mouseY.set(-1000);
    onMouseLeave?.(e);
  };

  const surfaceSpot = isWhiteBg ? "rgba(0, 71, 171, 0.075)" : spotlightColor;
  const spotBg = useMotionTemplate`radial-gradient(280px circle at ${mouseX}px ${mouseY}px, ${surfaceSpot}, transparent 75%)`;
  const borderBg = useMotionTemplate`radial-gradient(220px circle at ${mouseX}px ${mouseY}px, ${borderGlowColor}, transparent 70%)`;

  return (
    <motion.div
      initial={initial}
      whileInView={whileInView}
      viewport={viewport}
      transition={transition}
      whileHover={prefersReduced ? undefined : whileHover}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onMouseEnter={onMouseEnter}
      onClick={onClick}
      className={`relative group overflow-hidden ${className}`}
    >
      {/* Dynamic border glow perimeter */}
      {!prefersReduced && (
        <motion.div
          aria-hidden="true"
          style={{
            background: borderBg,
            WebkitMask: "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
            WebkitMaskComposite: "xor",
            maskComposite: "exclude",
            padding: "1px",
          }}
          className="pointer-events-none absolute inset-0 rounded-[inherit] opacity-0 group-hover:opacity-100 transition-opacity duration-300 z-20"
        />
      )}

      {/* Subtle cursor-following interior spotlight */}
      {!prefersReduced && (
        <motion.div
          aria-hidden="true"
          style={{ background: spotBg }}
          className="pointer-events-none absolute inset-0 rounded-[inherit] opacity-0 group-hover:opacity-100 transition-opacity duration-300 z-0"
        />
      )}

      <div className="relative z-10 h-full w-full flex flex-col justify-between">
        {children}
      </div>
    </motion.div>
  );
};

export default SpotlightCard;
