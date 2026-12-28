import { fetchHealth } from "./api";
import { Boxes } from "./screens/Boxes";
import { Buffet } from "./screens/Buffet";
import { Calendar } from "./screens/Calendar";
import { Closures } from "./screens/Closures";
import { Content } from "./screens/Content";
import { Dashboard } from "./screens/Dashboard";
import { Games } from "./screens/Games";
import { Mensajes } from "./screens/Mensajes";
import { Reservations } from "./screens/Reservations";
import { Users } from "./screens/Users";
import { longDate, todayISO } from "./format";
import { useApi } from "./useApi";
import { useDataVersion } from "./useDataVersion";
import type { Screen } from "./types";
import { useState } from "react";

const NAV: { id: Screen; label: string; icon: string; soon?: boolean }[] = [
  { id: "dashboard", label: "Dashboard", icon: "dashboard" },
  { id: "reservations", label: "Reservas", icon: "calendar" },
  { id: "calendar", label: "Calendario", icon: "calendar" },
  { id: "boxes", label: "PCs", icon: "monitor" },
  { id: "games", label: "Juegos", icon: "games" },
  { id: "content", label: "Contenido web", icon: "content" },
  { id: "users", label: "Usuarios", icon: "users" },
  { id: "messages", label: "Mensajes", icon: "content" },
  { id: "closures", label: "Cierres", icon: "closures" },
  { id: "buffet", label: "Buffet", icon: "buffet" },
];

const TITLES: Record<Screen, { title: string; subtitle: string }> = {
  dashboard: { title: "Dashboard", subtitle: "Próximas reservas y ocupación de PCs" },
  reservations: { title: "Reservas", subtitle: "Bandeja diaria · escrituras locales" },
  calendar: { title: "Calendario", subtitle: "Vista mensual y diaria de reservas \u00b7 solo lectura" },
  boxes: { title: "PCs", subtitle: "Estado, sesiones y controles (agente pendiente)" },
  games: { title: "Juegos", subtitle: "Catálogo por plataforma" },
  content: { title: "Contenido web", subtitle: "Catálogo, tarifas y datos del sitio" },
  users: { title: "Usuarios", subtitle: "Perfiles registrados y demo" },
  messages: { title: "Mensajes", subtitle: "Catálogo de plantillas de WhatsApp" },
  closures: { title: "Cierres", subtitle: "Cierre diario y mensual · ingresos, gastos y neto" },
  buffet: { title: "Buffet", subtitle: "Venta rápida, productos, stock y reportes · separado de Cierres" },
};

const DATE_SCREENS: Screen[] = ["dashboard", "reservations", "boxes"];

function NavIcon({ name }: { name: string }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (name === "dashboard") {
    return (
      <svg {...common}>
        <rect x="2" y="2" width="5" height="5" rx="1" />
        <rect x="9" y="2" width="5" height="5" rx="1" />
        <rect x="2" y="9" width="5" height="5" rx="1" />
        <rect x="9" y="9" width="5" height="5" rx="1" />
      </svg>
    );
  }
  if (name === "calendar") {
    return (
      <svg {...common}>
        <rect x="2" y="3" width="12" height="11" rx="2" />
        <path d="M2 7h12M5 1v3M11 1v3" />
      </svg>
    );
  }
  if (name === "monitor") {
    return (
      <svg {...common}>
        <rect x="1.5" y="2.5" width="13" height="9" rx="1.5" />
        <path d="M5 14h6M8 11.5V14" />
      </svg>
    );
  }
  if (name === "games") {
    return (
      <svg {...common}>
        <rect x="1.5" y="5" width="13" height="7" rx="3" />
        <path d="M4.5 8.5h2M5.5 7.5v2M10.5 8.5h.01M12 9.8h.01" />
      </svg>
    );
  }
  if (name === "users") {
    return (
      <svg {...common}>
        <circle cx="8" cy="6" r="2.5" />
        <path d="M3 14c0-2.5 2.2-4 5-4s5 1.5 5 4" />
      </svg>
    );
  }
  if (name === "closures") {
    return (
      <svg {...common}>
        <path d="M2 13V3M2 13h12" />
        <path d="M5 11l2.5-3 2 1.6L13 5" />
      </svg>
    );
  }
  if (name === "buffet") {
    return (
      <svg {...common}>
        <path d="M3 5h10l-1 7H4z" />
        <path d="M6 5V3.5h4V5M5 14h6" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M4 2h5l3 3v9H4z" />
      <path d="M9 2v3h3M6 8h4M6 11h4" />
    </svg>
  );
}

export function App() {
  const [screen, setScreen] = useState<Screen>("dashboard");
  const [date, setDate] = useState<string>(todayISO());
  const healthTick = useDataVersion();
  const health = useApi(fetchHealth, [healthTick]);
  const meta = TITLES[screen];
  const subtitle =
    screen === "reservations"
      ? date === todayISO()
        ? "Hoy, mañana y próxima semana · escrituras locales"
        : longDate(date) + " · vista de una fecha · escrituras locales"
      : DATE_SCREENS.indexOf(screen) >= 0
        ? longDate(date) + " · " + meta.subtitle
        : meta.subtitle;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand__mark">NAC</span>
          <span className="brand__text">
            <span className="brand__title">Panel local</span>
            <span className="brand__subtitle">Administración</span>
          </span>
        </div>

        <nav className="nav" aria-label="Secciones">
          {NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              className={
                "nav__item" +
                (screen === item.id ? " nav__item--active" : "") +
                (item.soon ? " nav__item--soon" : "")
              }
              onClick={() => setScreen(item.id)}
              aria-current={screen === item.id ? "page" : undefined}
            >
              <NavIcon name={item.icon} />
              <span className="nav__label">{item.label}</span>
              {item.soon ? <span className="nav__chip">próximamente</span> : null}
            </button>
          ))}
        </nav>

        <div className="sidebar__footer">
          <div className="status-line">
            <span
              className={
                "status-dot " +
                (health.error ? "status-dot--error" : health.loading ? "status-dot--idle" : "status-dot--ok")
              }
            />
            {health.error
              ? "API sin conexión"
              : health.loading
                ? "Conectando..."
                : "Base conectada"}
          </div>
          <p className="sidebar__meta">
            {health.data ? health.data.counts.reservations + " reservas en la base" : "SQLite local"}
          </p>
          <p className="sidebar__meta sidebar__meta--strong">Escrituras locales · 127.0.0.1</p>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="topbar__heading">
            <h1 className="topbar__title">{meta.title}</h1>
            <p className="topbar__subtitle">{subtitle}</p>
          </div>
          {DATE_SCREENS.indexOf(screen) >= 0 ? (
            <div className="date-control">
              <label className="date-control__label" htmlFor="admin-date">
                Fecha
              </label>
              <input
                id="admin-date"
                className="date-control__input"
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value || todayISO())}
              />
              <button type="button" className="button" onClick={() => setDate(todayISO())}>
                Hoy
              </button>
            </div>
          ) : null}
        </header>

        <div className="content">
          {screen === "dashboard" ? <Dashboard date={date} onNavigate={setScreen} /> : null}
          {screen === "reservations" ? (
            <Reservations date={date} onToday={() => setDate(todayISO())} />
          ) : null}
          {screen === "calendar" ? <Calendar /> : null}
          {screen === "boxes" ? <Boxes date={date} /> : null}
          {screen === "games" ? <Games /> : null}
          {screen === "content" ? <Content /> : null}
          {screen === "users" ? <Users /> : null}
          {screen === "messages" ? <Mensajes /> : null}
          {screen === "closures" ? <Closures /> : null}
          {screen === "buffet" ? <Buffet /> : null}
        </div>

        <footer className="app-footer">
          <span>Necochea Arena Center · Admin local (SQLite compartida)</span>
          <span>Option A: mismo PC y misma base · no exponer el admin en red</span>
        </footer>
      </main>
    </div>
  );
}