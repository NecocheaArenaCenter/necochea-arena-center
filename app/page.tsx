import { Suspense } from "react";
import Image from "next/image";
import { connection } from "next/server";
import AuthDialog from "@/app/auth-dialog";
import BookingCalendarLoader from "@/app/booking-calendar-loader";
import GameCatalog from "@/app/game-catalog";
import { getCurrentProfile } from "@/lib/auth/session";
import { getCatalogData, getUserAreaData } from "@/lib/db/queries";

function formatPrice(amount: number) {
  return `$${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(amount)}`;
}

export default function Home() {
  return (
    <Suspense
      fallback={
        <main className="section" aria-busy="true">
          <p className="eyebrow">CARGANDO NECOCHEA ARENA CENTER…</p>
        </main>
      }
    >
      <HomeContent />
    </Suspense>
  );
}

async function HomeContent() {
  await connection();
  const [catalog, profile] = await Promise.all([getCatalogData(), getCurrentProfile()]);
  const userArea = profile ? await getUserAreaData(profile.id) : null;
  const { platforms, games, favorites, pricing: prices } = catalog;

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
          <a href="#juegos">Juegos</a>
          <a href="#reservas">Reservas</a>
          <a href="#precios">Precios</a>
          <a href="#contacto">Contacto</a>
        </nav>
        <AuthDialog profile={profile} userArea={userArea} />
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
              <b>09:00 — 23:00</b>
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
              <div><span className="detail-icon">◷</span><p><b>Turnos de una hora</b><br />De 09:00 a 23:00</p></div>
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
            <BookingCalendarLoader />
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
              href="#reservas"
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
              <div className="contact-info__item">
                <span className="contact-info__label">DIRECCIÓN</span>
                <p>71-3178<br />2262-217319<br />Necochea, Buenos Aires</p>
                <a href="https://maps.google.com/?q=71+3178+Necochea" target="_blank" rel="noreferrer">Ver en el mapa <span aria-hidden="true">↗</span></a>
              </div>
              <div className="contact-info__item">
                <span className="contact-info__label">HORARIO</span>
                <p>Todos los días<br />09:00 — 23:00 hs</p>
              </div>
              <div className="contact-info__item">
                <span className="contact-info__label">REDES Y WHATSAPP</span>
                <p>Próximamente<br />Estamos preparando nuestros canales.</p>
              </div>
            </div>
          </div>
          <div className="map-frame">
            <iframe
              title="Mapa de Necochea Arena Center en Necochea"
              src="https://maps.google.com/maps?q=71%203178%20Necochea&t=&z=15&ie=UTF8&iwloc=&output=embed"
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
            />
            <span className="map-frame__label">NECOCHEA · BUENOS AIRES</span>
          </div>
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
