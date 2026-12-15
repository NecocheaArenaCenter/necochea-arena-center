"use client";

import { useEffect, useState } from "react";

const SECTION_IDS = ["home", "juegos", "reservas", "precios", "contacto"] as const;
const LAST_SECTION_ID = SECTION_IDS[SECTION_IDS.length - 1];

type NavLinkProps = {
  sectionId: string;
  href: string;
  label: string;
  activeId: string | null;
};

function NavLink({ sectionId, href, label, activeId }: NavLinkProps) {
  const active = activeId === sectionId;
  return (
    <a
      href={href}
      className={active ? "is-active" : undefined}
      aria-current={active ? "location" : undefined}
    >
      {label}
    </a>
  );
}

/**
 * Renders the main nav links and highlights the section currently filling the
 * viewport below the fixed header. Scrolled to the document bottom, the last
 * link (Contacto) stays active. Anchor scrolling (#catalogo) is left untouched.
 */
export function NavScrollSpy() {
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    let frame = 0;

    const update = () => {
      frame = 0;
      const header = document.querySelector<HTMLElement>(".site-header");
      const offset = header ? header.getBoundingClientRect().height : 0;
      const root = document.documentElement;
      const atBottom =
        root.scrollHeight > window.innerHeight + 1 &&
        window.scrollY + window.innerHeight >= root.scrollHeight - 1;

      if (atBottom) {
        setActiveId(LAST_SECTION_ID);
        return;
      }

      let next: string | null = null;
      for (const sectionId of SECTION_IDS) {
        const section = document.getElementById(sectionId);
        if (!section) continue;
        const rect = section.getBoundingClientRect();
        if (rect.top <= offset && rect.bottom > offset) {
          next = sectionId;
        }
      }
      setActiveId(next);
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
    <>
      <NavLink sectionId="home" href="#home" label="Home" activeId={activeId} />
      <NavLink sectionId="juegos" href="#catalogo" label="Juegos" activeId={activeId} />
      <NavLink sectionId="reservas" href="#reservas" label="Reservas" activeId={activeId} />
      <NavLink sectionId="precios" href="#precios" label="Precios" activeId={activeId} />
      <NavLink sectionId="contacto" href="#contacto" label="Contacto" activeId={activeId} />
    </>
  );
}

export default NavScrollSpy;