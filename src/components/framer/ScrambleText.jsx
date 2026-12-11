import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";

const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#@%";

/**
 * Adapted from Framer Marketplace's Magnetic Scramble / Scramble Focus Nav:
 * smoothly resolves glyph characters back to the exact target text on hover
 * while preserving character length so layout never shifts.
 */
const ScrambleText = ({ text, className = "" }) => {
  const prefersReduced = useReducedMotion();
  const [displayText, setDisplayText] = useState(text);
  const frameRef = useRef(null);

  useEffect(() => {
    setDisplayText(text);
  }, [text]);

  useEffect(() => {
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    };
  }, []);

  const triggerScramble = () => {
    if (prefersReduced || !text) return;
    if (frameRef.current) cancelAnimationFrame(frameRef.current);

    const startTime = performance.now();
    const duration = 280;

    const tick = (now) => {
      const progress = Math.min(1, (now - startTime) / duration);
      const revealedCount = Math.floor(progress * text.length);

      let next = "";
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === " " || i < revealedCount) {
          next += ch;
        } else {
          next += GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
        }
      }

      setDisplayText(next);

      if (progress < 1) {
        frameRef.current = requestAnimationFrame(tick);
      } else {
        setDisplayText(text);
      }
    };

    frameRef.current = requestAnimationFrame(tick);
  };

  return (
    <span onMouseEnter={triggerScramble} className={className}>
      {displayText}
    </span>
  );
};

export default ScrambleText;
