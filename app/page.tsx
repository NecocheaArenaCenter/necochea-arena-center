import { Fragment, Suspense } from "react";
import Image from "next/image";
import { connection } from "next/server";
import AuthDialog from "@/app/auth-dialog";
import BookingCalendarLoader from "@/app/booking-calendar-loader";
import GameCatalog from "@/app/game-catalog";
import NavScrollSpy from "@/app/nav-scrollspy";
import { getCurrentProfile } from "@/lib/auth/session";
import { getCatalogData, getSiteContacts, getSiteSettings, getUserAreaData } from "@/lib/db/queries";
import { formatSiteHours } from "@/lib/site-hours";
import { clampTeamSize } from "@/lib/booking/team-size";

function formatPrice(amount: number) {
  return `$${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(amount)}`;
}

function renderLines(value: string) {
  return value.split("\n").map((line, index) => (
    <Fragment key={index}>
      {index > 0 ? <br /> : null}
      {line}
    </Fragment>
  ));
}

function contactHref(value: string): string | null {
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)) return trimmed;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return `mailto:${trimmed}`;
  return null;
}

type HomePageProps = {
  searchParams: Promise<{ team?: string; cuenta?: string; reset?: string }>;
};

export default function Home({ searchParams }: HomePageProps) {
  return (
    <Suspense
      fallback={
        <main className="section" aria-busy="true">
          <p className="eyebrow">CARGANDO NECOCHEA ARENA CENTER…</p>
        </main>
      }
    >
      <HomeContent searchParams={searchParams} />
    </Suspense>
  );
}

async function HomeContent({ searchParams }: HomePageProps) {
  await connection();
  const { team, cuenta, reset } = await searchParams;
  const initialTeamSize = clampTeamSize(team);
  const [catalog, contacts, settings, profile] = await Promise.all([
    getCatalogData(),
    getSiteContacts(),
    getSiteSettings(),
    getCurrentProfile(),
  ]);
  const userArea = profile ? await getUserAreaData(profile.id) : null;
  const resetMode = Boolean(profile) && reset === "1";
  const requestedAccountView =
    cuenta === "perfil" || cuenta === "reservas" || cuenta === "cambiar-password"
      ? cuenta
      : null;
  let accountView: "perfil" | "reservas" | "cambiar-password" | null = null;
  if (profile && requestedAccountView) {
    if (resetMode || profile.mustChangePassword) {
      accountView = "cambiar-password";
    } else {
      accountView = requestedAccountView === "cambiar-password" ? "perfil" : requestedAccountView;
    }
  }
  const { platforms, games, favorites, pricing: prices } = catalog;

  const contactByKey = new Map(contacts.map((contact) => [contact.key, contact]));
  const addressContact = contactByKey.get("address");
  const mapContact = contactByKey.get("map");
  const mapQuery = mapContact?.value.trim() || "71 3178 Necochea";
  const mapHref = `https://maps.google.com/?q=${encodeURIComponent(mapQuery)}`;
  const mapEmbed = `https://maps.google.com/maps?q=${encodeURIComponent(mapQuery)}&t=&z=15&ie=UTF8&iwloc=&output=embed`;
  const socialContacts = contacts.filter(
    (contact) => contact.key !== "address" && contact.key !== "hours" && contact.key !== "map"
  );

  return (
    <>
      <header className="site-header">
        <a className="brand" href="#home" aria-label="Necochea Arena Center, inicio">
          <Image
            className="brand__logo"
            src="/images/logo-nac.png"
            alt="Necochea Arena Center"
            width={2156}
            height={729}
            sizes="(max-width: 680px) 155px, (max-width: 950px) 185px, 205px"
          />
        </a>
        <nav className="main-nav" aria-label="Navegación principal">
          <a href="#home">Home</a>
          <NavScrollSpy />
          <a href="#reservas">Reservas</a>
          <a href="#precios">Precios</a>
          <a href="#contacto">Contacto</a>
        </nav>
        <AuthDialog
          key={accountView ? `${accountView}-${resetMode ? "reset" : "normal"}` : "home"}
          profile={profile}
          userArea={userArea}
          initialAccountView={accountView}
          initialResetMode={resetMode}
        />
      </header>

      <main>
        <section className="hero" id="home" aria-labelledby="hero-title">
          <div className="hero__media">
            <Image
              className="hero__image"
              src="/images/home-nac.png"
              alt=""
              fill
              preload
              sizes="100vw"
            />
          </div>
          <div className="hero__content">
            <p className="eyebrow"><span className="status-dot" /> GAMING CENTER · NECOCHEA</p>
            <h1 id="hero-title">Tu próxima<br />partida <span>empieza acá.</span></h1>
            <p className="hero__tagline">
              EL JUEGO SE VIVE <span>MEJOR EN EQUIPO.</span>
            </p>
            <div className="hero__actions">
              <a className="button button--primary" href="#juegos">Explorar juegos <span aria-hidden="true">↗</span></a>
              <a className="button button--ghost" href="#reservas">Conocé las reservas</a>
            </div>
            <div className="hero__hours">
              <span>TODOS LOS DÍAS</span>
              <b>{settings.openingTime} — {settings.closingTime}</b>
            </div>
          </div>
          <div className="hero__bottom">
            <span>01 — 05 <i /></span>
            <a href="#juegos">DESLIZÁ PARA EXPLORAR <span aria-hidden="true">↓</span></a>
          </div>
          <span className="hero__vertical" aria-hidden="true">NECOCHEA · BUENOS AIRES</span>
        </section>

        <section className="section games-section" id="juegos" aria-labelledby="games-title">
          <div className="section-heading">
            <div>
              <p className="eyebrow"><span className="section-number">02</span> ELEGÍ TU PRÓXIMA PARTIDA</p>
              <h2 id="games-title">Tus juegos.<br /><span>Tu arena.</span></h2>
            </div>
          </div>

          <GameCatalog
            platforms={platforms}
            games={games}
            favorites={favorites}
            favoriteProfileId={profile?.id ?? null}
          />
          <aside className="game-catalog-invite" aria-labelledby="game-catalog-invite-title">
            <span className="game-catalog-invite__mark" aria-hidden="true">+</span>
            <div className="game-catalog-invite__content">
              <p className="eyebrow">EL CATÁLOGO SIGUE CRECIENDO</p>
              <h3 id="game-catalog-invite-title">
                ¿Tu team compite en otro juego? <span>¡Sumalo a la casa!</span>
              </h3>
              <p>
                Si el juego que juegan no está en nuestro catálogo, acérquense al local.
                Configuramos las máquinas para que tengan su espacio de entrenamiento y competencia.
              </p>
            </div>
          </aside>
        </section>

        <section className="section reservations-section" id="reservas" aria-labelledby="reservations-title">
          <div className="reservations-copy">
            <p className="eyebrow"><span className="section-number">03</span> ARMÁ TU EQUIPO</p>
            <h2 id="reservations-title">El próximo<br />turno es <span>tuyo.</span></h2>
            <p className="section-intro">
              Elegí el día, encontrá tus PCs disponibles y reservá junto a tus amigos.
              Cada integrante ocupa su propio puesto; vos organizás el equipo.
            </p>
            <div className="reservation-details">
              <div><span className="detail-icon">◷</span><p><b>Turnos de una hora</b><br />De {settings.openingTime} a {settings.closingTime}</p></div>
              <div><span className="detail-icon">⌘</span><p><b>Hasta 6 jugadores</b><br />Reservá para todo el team</p></div>
            </div>
            <p className="coming-soon">
              Consultá la disponibilidad por día y elegí una PC para iniciar una reserva de prueba.
            </p>
          </div>

          <Suspense
            fallback={
              <div className="booking-calendar booking-calendar--loading" aria-live="polite">
                Cargando disponibilidad…
              </div>
            }
          >
            <BookingCalendarLoader initialTeamSize={initialTeamSize} />
          </Suspense>
        </section>

        <section className="section pricing-section" id="precios" aria-labelledby="prices-title">
          <div className="section-heading">
            <div>
              <p className="eyebrow"><span className="section-number">04</span> JUGÁ A TU MANERA</p>
              <h2 id="prices-title">Un plan para<br /><span>cada equipo.</span></h2>
            </div>
            <p className="section-intro">
              Precios claros por hora. Si reservás más tiempo, el valor se calcula por cada hora del turno.
            </p>
          </div>
          <div className="price-grid">
            {prices.map((price) => (
            <a
              className={`price-card ${price.isFeatured ? "price-card--featured" : ""}`}
              key={price.playerCount}
              href={`?team=${price.playerCount}#calendario`}
              data-player-count={price.playerCount}
              aria-label={`${price.label}: ${formatPrice(price.hourlyPriceArs)} por hora. Ver disponibilidad y reservar`}
            >
              <span className="price-card__players">{price.label}</span>
              <p className="price-card__amount">{formatPrice(price.hourlyPriceArs)}<span> / hora</span></p>
              {price.isFeatured && (
                <span className="price-card__note">EL FAVORITO DEL TEAM</span>
              )}
            </a>
            ))}
          </div>
          <p className="pricing-note"><span>*</span> El valor total corresponde al precio por hora multiplicado por la duración del turno.</p>
          <a className="button button--primary pricing-cta" href="#reservas">Quiero reservar <span aria-hidden="true">↗</span></a>
        </section>

        <section className="contact-section" id="contacto" aria-labelledby="contact-title">
          <div className="contact-content">
            <div>
              <p className="eyebrow"><span className="section-number">05</span> ENCONTRANOS</p>
              <h2 id="contact-title">Nos vemos<br /><span>en la arena.</span></h2>
            </div>
            <div className="contact-info">
              {addressContact ? (
                <div className="contact-info__item">
                  <span className="contact-info__label">DIRECCIÓN</span>
                  <p>{renderLines(addressContact.value)}</p>
                  {mapContact ? (
                    <a href={mapHref} target="_blank" rel="noreferrer">Ver en el mapa <span aria-hidden="true">↗</span></a>
                  ) : null}
                </div>
              ) : null}
              <div className="contact-info__item">
                <span className="contact-info__label">HORARIO</span>
                <p>{formatSiteHours(settings.openingTime, settings.closingTime)}</p>
              </div>
              <div className="contact-info__item">
                <span className="contact-info__label">REDES Y WHATSAPP</span>
                <p>
                  {socialContacts.length === 0 ? (
                    <Fragment>
                      Próximamente
                      <br />
                      Estamos preparando nuestros canales.
                    </Fragment>
                  ) : (
                    socialContacts.map((contact, index) => {
                      const href = contactHref(contact.value);
                      return (
                        <Fragment key={contact.id}>
                          {index > 0 ? <br /> : null}
                          <b>{contact.label}:</b>{" "}
                          {href ? (
                            <a href={href} target="_blank" rel="noreferrer">
                              {contact.value}
                            </a>
                          ) : (
                            contact.value
                          )}
                        </Fragment>
                      );
                    })
                  )}
                </p>
              </div>
            </div>
          </div>
          {mapContact ? (
            <div className="map-frame">
              <iframe
                title="Mapa de Necochea Arena Center en Necochea"
                src={mapEmbed}
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
              />
              <span className="map-frame__label">NECOCHEA · BUENOS AIRES</span>
            </div>
          ) : null}
        </section>
      </main>

      <footer className="site-footer">
        <a className="brand brand--footer" href="#home" aria-label="Volver al inicio">
          <Image
            className="brand__logo"
            src="/images/logo-nac.png"
            alt=""
            width={2156}
            height={729}
            sizes="96px"
          />
        </a>
        <p>EL JUEGO SE VIVE MEJOR EN EQUIPO.</p>
        <a href="#home">VOLVER ARRIBA ↑</a>
        <span>© 2026 NAC</span>
      </footer>
    </>
  );
}
