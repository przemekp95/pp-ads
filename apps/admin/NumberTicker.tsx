// Adapted from Dillion Verma / Magic UI via 21st.dev. MIT, see public/MagicUI-LICENSE.txt.
import { locale } from "./language.js";
import { useEffect, useRef } from "react";
import { useMotionValue, useReducedMotion, useSpring } from "motion/react";
export function NumberTicker({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const source = useMotionValue(value);
  const spring = useSpring(source, { damping: 32, stiffness: 280 });
  const reduce = useReducedMotion();
  useEffect(() => {
    source.set(value);
  }, [source, value]);
  useEffect(
    () =>
      spring.on("change", (latest) => {
        if (ref.current && !reduce)
          ref.current.textContent = Math.round(latest).toLocaleString(locale());
      }),
    [spring, reduce],
  );
  return (
    <>
      <span aria-hidden="true" ref={ref}>
        {value.toLocaleString(locale())}
      </span>
      <span className="sr">{value}</span>
    </>
  );
}
