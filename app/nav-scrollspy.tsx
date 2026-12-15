"use client";

import { useEffect, useState } from "react";

const SECTION_ID = "juegos";

/**
 * Highlights the Juegos nav link while the games section fills the viewport
 * below the fixed header. Anchor scrolling (#catalogo) is left untouched.
 */
export function NavScrollSpy() {
  const [active, setActive] = useState(false);

  useEffect(() => {
    const section = document.getElementById(SECTION_ID);
    if (!section) return;

    let frame = 0;

    const update = () => {
      frame = 0;
      const header = document.querySelector<HTMLElement>(".site-header");
      const offset = header ? header.getBoundingClientRect().height : 0;
      const rect = section.getBoundingClientRect();
      setActive(rect.top <= offset && rect.bottom > offset);
    };

    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    };

    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("hashchange", schedule);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("hashchange", schedule);
    };
  }, []);

  return (
    <a
      href="#catalogo"
      className={active ? "is-active" : undefined}
      aria-current={active ? "location" : undefined}
    >
      Juegos
    </a>
  );
}

export default NavScrollSpy;