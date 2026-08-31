import { useEffect, useRef, useState, type ReactNode } from "react";
import { fast02, easings } from "@carbon/motion";

/**
 * Reveal-on-scroll wrapper using Carbon's official motion tokens
 * (`durationFast02` = 150ms, `easings.entrance.expressive`).
 * Fades + translates content up once it enters the viewport.
 */
export function Reveal({
  children,
  delay = 0,
  direction = "up",
}: {
  children: ReactNode;
  delay?: number;
  direction?: "up" | "left" | "right";
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { threshold: 0.15 },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const offset =
    direction === "up" ? "translateY(24px)" : direction === "left" ? "translateX(-24px)" : "translateX(24px)";

  return (
    <div
      ref={ref}
      style={{
        opacity: visible ? 1 : 0,
        transform: visible ? "none" : offset,
        transition: `opacity ${fast02} ${easings.entrance.expressive}, transform ${fast02} ${easings.entrance.expressive}`,
        transitionDelay: `${delay}ms`,
        willChange: "opacity, transform",
      }}
    >
      {children}
    </div>
  );
}