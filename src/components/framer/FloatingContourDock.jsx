import { useEffect, useRef, useState } from "react";
import {
  motion,
  AnimatePresence,
  useMotionValue,
  useScroll,
  useSpring,
  useTransform,
  useReducedMotion,
} from "framer-motion";
import { User, Cpu, FolderGit2, Briefcase, Award, Mail, ArrowUp } from "lucide-react";

const DOCK_ITEMS = [
  { id: "about", label: "About", href: "#about", icon: User },
  { id: "skills", label: "Skills", href: "#skills", icon: Cpu },
  { id: "projects", label: "Projects", href: "#projects", icon: FolderGit2 },
  { id: "leadership", label: "Experience", href: "#leadership", icon: Briefcase },
  { id: "certifications", label: "Certifications", href: "#certifications", icon: Award },
  { id: "contact", label: "Contact", href: "#contact", icon: Mail },
];

const DockItem = ({ item, isActive, mouseX, prefersReduced }) => {
  const itemRef = useRef(null);
  const Icon = item.icon;

  const distance = useTransform(mouseX, (val) => {
    if (prefersReduced || val === Infinity || !itemRef.current) return 150;
    const rect = itemRef.current.getBoundingClientRect();
    return val - (rect.left + rect.width / 2);
  });

  const scaleRaw = useTransform(distance, [-110, 0, 110], [1, 1.28, 1]);
  const scale = useSpring(scaleRaw, { stiffness: 320, damping: 22, mass: 0.4 });

  return (
    <motion.a
      ref={itemRef}
      href={item.href}
      aria-label={item.label}
      style={prefersReduced ? undefined : { scale }}
      className={`relative flex items-center justify-center w-9 h-9 rounded-full transition-colors duration-200 group ${
        isActive ? "text-white" : "text-white/60 hover:text-white"
      }`}
    >
      {isActive && (
        <motion.span
          layoutId="contourDockActive"
          transition={{ type: "spring", stiffness: 420, damping: 32 }}
          className="absolute inset-0 rounded-full bg-[#0052FF] shadow-[0_0_16px_rgba(0,82,255,0.65)]"
        />
      )}
      <Icon size={15} className="relative z-10" />
      <span
        role="tooltip"
        className="pointer-events-none absolute -top-9 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-full bg-black/95 border border-white/15 font-mono text-[9px] uppercase tracking-wider text-white whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-200 shadow-lg"
      >
        {item.label}
      </span>
    </motion.a>
  );
};

/**
 * Adapted from Framer Marketplace's Contour Dock, Magnify Dock & Progress Scroll:
 * appears cleanly once scrolling past the Hero split screen with proximity scaling,
 * a sliding cobalt active indicator, and a circular scroll-progress back-to-top trigger.
 */
const FloatingContourDock = () => {
  const prefersReduced = useReducedMotion();
  const [visible, setVisible] = useState(false);
  const [activeId, setActiveId] = useState("about");
  const mouseX = useMotionValue(Infinity);

  const { scrollYProgress } = useScroll();
  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 26,
    restDelta: 0.001,
  });

  useEffect(() => {
    const handleScroll = () => {
      setVisible((window.scrollY || 0) > 360);
    };
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setActiveId(entry.target.id);
          }
        });
      },
      { rootMargin: "-30% 0px -60% 0px" }
    );

    DOCK_ITEMS.forEach(({ id }) => {
      const node = document.getElementById(id);
      if (node) observer.observe(node);
    });

    return () => observer.disconnect();
  }, []);

  const scrollToTop = () => {
    window.scrollTo({
      top: 0,
      behavior: prefersReduced ? "auto" : "smooth",
    });
  };

  return (
    <AnimatePresence>
      {visible && (
        <motion.nav
          aria-label="Quick section dock"
          data-testid="floating-contour-dock"
          initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.94 }}
          animate={prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
          exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.94 }}
          transition={{ type: "spring", stiffness: 320, damping: 28 }}
          onPointerMove={(e) => {
            if (e.pointerType !== "touch") mouseX.set(e.clientX);
          }}
          onPointerLeave={() => mouseX.set(Infinity)}
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 hidden md:flex items-center gap-1.5 px-3 py-2 rounded-full bg-black/85 backdrop-blur-2xl border border-white/15 shadow-[0_12px_40px_rgba(0,0,0,0.45)]"
        >
          {DOCK_ITEMS.map((item) => (
            <DockItem
              key={item.id}
              item={item}
              isActive={activeId === item.id}
              mouseX={mouseX}
              prefersReduced={prefersReduced}
            />
          ))}

          <div className="w-px h-5 bg-white/15 mx-1" aria-hidden="true" />

          {/* Circular Scroll Progress + Back to Top */}
          <button
            type="button"
            onClick={scrollToTop}
            aria-label="Back to top"
            data-testid="dock-scroll-top"
            className="relative flex items-center justify-center w-9 h-9 rounded-full text-white/75 hover:text-white transition-colors group"
          >
            <svg viewBox="0 0 36 36" className="absolute inset-0 w-full h-full -rotate-90" aria-hidden="true">
              <circle
                cx="18"
                cy="18"
                r="15"
                fill="none"
                stroke="rgba(255,255,255,0.14)"
                strokeWidth="1.75"
              />
              <motion.circle
                cx="18"
                cy="18"
                r="15"
                fill="none"
                stroke="#0052FF"
                strokeWidth="1.75"
                strokeLinecap="round"
                style={{ pathLength: smoothProgress }}
              />
            </svg>
            <ArrowUp size={13} className="relative z-10 group-hover:-translate-y-0.5 transition-transform" />
          </button>
        </motion.nav>
      )}
    </AnimatePresence>
  );
};

export default FloatingContourDock;
