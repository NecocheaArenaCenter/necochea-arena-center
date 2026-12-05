import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { signOutAction } from "@/app/auth/actions";
import { getCurrentProfile } from "@/lib/auth/session";
import { getUserReservations, type UserReservation } from "@/lib/db/queries";

export const metadata: Metadata = {
  title: "Mis reservas",
};

const STATUS_LABELS: Record<UserReservation["status"], string> = {
  pending_payment: "Pendiente de pago",
  reserved: "Reservada",
  occupied: "Ocupada",
  completed: "Completada",
  cancelled: "Cancelada",
};

const PAYMENT_STATUS_LABELS: Record<UserReservation["paymentStatus"], string> = {
  pending: "Pago pendiente",
  approved: "Pago aprobado",
  rejected: "Pago rechazado",
  expired: "Pago vencido",
  refunded: "Reintegrado",
  partially_refunded: "Reintegro parcial",
};

const reservationDateFormatter = new Intl.DateTimeFormat("es-AR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function formatReservationDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return reservationDateFormatter.format(new Date(Date.UTC(year, month - 1, day, 12)));
}

function formatPrice(amount: number) {
  return `$${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(amount)}`;
}

function formatEndDate(reservation: UserReservation) {
  if (reservation.endDate === reservation.date) return "";
  return " - hasta " + formatReservationDate(reservation.endDate);
}

export default function ReservationsPage() {
  return (
    <Suspense fallback={<main className="account-page"><p>Cargando tus reservas...</p></main>}>
      <ReservationsContent />
    </Suspense>
  );
}

async function ReservationsContent() {
  await connection();

  const profile = await getCurrentProfile();
  if (!profile) {
    redirect("/login");
  }

  const reservations = await getUserReservations(profile.id);

  return (
    <main className="account-page">
      <header className="account-header">
        <Link className="brand" href="/" aria-label="Necochea Arena Center, inicio">
          <span className="brand__mark">N<span>A</span>C</span>
          <span className="brand__name">NECOCHEA<br />ARENA CENTER</span>
        </Link>
        <div className="account-header__actions">
          <Link className="auth-back-link" href="/cuenta">Mi perfil</Link>
          <form action={signOutAction}>
            <button className="auth-back-link account-logout" type="submit">Cerrar sesión</button>
          </form>
        </div>
      </header>

      <section className="account-content reservations-content">
        <p className="eyebrow"><span className="status-dot" /> TUS TURNOS</p>
        <h1>Mis <span>reservas</span>.</h1>
        <p className="account-intro">
          Estas son las reservas en las que participás como organizador o invitado.
        </p>

        {reservations.length === 0 ? (
          <div className="reservations-empty">
            <p>
              Todavía no tenés reservas registradas. Por ahora el formulario de reservas es una
              demostración y el administrador es quien crea las reservas reales.
            </p>
            <Link className="button button--primary" href="/#reservas">
              Nueva reserva <span aria-hidden="true">↗</span>
            </Link>
          </div>
        ) : (
          <>
            <Link className="button button--primary" href="/#reservas">
              Nueva reserva <span aria-hidden="true">↗</span>
            </Link>
            <div className="reservations-list">
              {reservations.map((reservation) => (
                <article className="reservation-card" key={reservation.id}>
                  <header className="reservation-card__header">
                    <div>
                      <h2>{formatReservationDate(reservation.date)}</h2>
                      <p className="reservation-card__time">
                        {reservation.startTime}–{reservation.endTime}{formatEndDate(reservation)}
                      </p>
                    </div>
                    <span className={`reservation-role reservation-role--${reservation.viewerRole}`}>
                      {reservation.viewerRole === "organizer" ? "Organizador" : "Invitado"}
                    </span>
                  </header>

                  <div className="reservation-card__status">
                    <span className={`reservation-status reservation-status--${reservation.status}`}>
                      {STATUS_LABELS[reservation.status]}
                    </span>
                    <span className={`reservation-payment reservation-payment--${reservation.paymentStatus}`}>
                      {PAYMENT_STATUS_LABELS[reservation.paymentStatus]}
                    </span>
                  </div>

                  <div className="reservation-boxes">
                    <span className="reservation-card__label">Boxes asignados</span>
                    <p>
                      {reservation.boxes.length > 0
                        ? reservation.boxes.map((box) => `${box.side}${box.number}`).join(", ")
                        : "Sin boxes asignados"}
                    </p>
                  </div>

                  <div className="reservation-players">
                    <span className="reservation-card__label">
                      {reservation.players.length}{" "}
                      {reservation.players.length === 1 ? "jugador" : "jugadores"}
                    </span>
                    <ul>
                      {reservation.players.map((player) => (
                        <li
                          className="reservation-player"
                          key={player.profileId ?? `guest-${player.position}`}
                        >
                          <span className="reservation-player__name">
                            {player.username}
                            {player.isOrganizer && (
                              <span className="reservation-player__organizer"> (organizador)</span>
                            )}
                            {player.isGuest && (
                              <span className="reservation-player__guest"> (invitado)</span>
                            )}
                          </span>
                          {player.isGuest ? null : (
                            <>
                              <span className="attendance-pill attendance-pill--pending">
                                Pendiente
                              </span>
                              <button
                                className="attendance-button"
                                type="button"
                                disabled
                                title="La confirmación de asistencia estará disponible en la próxima tanda."
                              >
                                Confirmo que voy
                              </button>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="reservation-card__footer">
                    <span className="reservation-card__label">Total</span>
                    <p className="reservation-total">{formatPrice(reservation.totalPriceArs)}</p>
                  </div>
                </article>
              ))}
            </div>
          </>
        )}

        <p className="reservations-note">
          La confirmación de asistencia todavía no está disponible porque aún no existe el dato en
          el sistema. Próxima tanda: vas a poder marcar quién va a cada turno.
        </p>
      </section>
    </main>
  );
}
