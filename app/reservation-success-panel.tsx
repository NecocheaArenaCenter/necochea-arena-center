import Link from "next/link";
import type { PublicReservationDetails } from "@/app/reservations/actions";

function formatPrice(amount: number) {
  return `$${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(amount)}`;
}

function formatCalendarDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("es-AR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

export default function ReservationSuccessPanel({
  reservation,
}: {
  reservation: PublicReservationDetails;
}) {
  return (
    <section className="booking-success-panel" aria-labelledby="booking-success-title">
      <div className="booking-success-panel__header">
        <div>
          <span className="booking-calendar__eyebrow">RESERVA CREADA</span>
          <h4 id="booking-success-title">Pendiente de pago</h4>
        </div>
      </div>
      <p className="booking-success-panel__note">
        La reserva queda pendiente hasta que confirmemos la transferencia.
      </p>
      <dl className="booking-success-panel__details">
        <div>
          <dt>Fecha y hora</dt>
          <dd>
            {formatCalendarDate(reservation.date)} - {reservation.startTime} a {reservation.endTime}
            {" "}({reservation.durationHours} {reservation.durationHours === 1 ? "hora" : "horas"})
          </dd>
        </div>
        <div>
          <dt>Estado</dt>
          <dd>Pendiente de pago</dd>
        </div>
        <div>
          <dt>PCs asignadas</dt>
          <dd>{reservation.boxIds.join(", ")}</dd>
        </div>
        <div>
          <dt>Jugadores</dt>
          <dd>{reservation.players.map((username) => "@" + username).join(", ")}</dd>
        </div>
        <div>
          <dt>Juegos</dt>
          <dd>
            {reservation.games.length > 0 ? (
              <ol className="booking-success-panel__games">
                {reservation.games.map((game, index) => (
                  <li key={game.id}>
                    {game.title}
                    {index === 0 ? <em>Primario</em> : null}
                  </li>
                ))}
              </ol>
            ) : (
              "Sin juegos seleccionados"
            )}
          </dd>
        </div>
        <div>
          <dt>Total</dt>
          <dd>{formatPrice(reservation.totalPriceArs)}</dd>
        </div>
        <div>
          <dt>Alias de transferencia</dt>
          <dd>
            <strong>{reservation.transferAlias}</strong>
          </dd>
        </div>
      </dl>
      {reservation.warning ? (
        <p className="booking-feedback booking-feedback--warning" role="status">
          {reservation.warning}
        </p>
      ) : null}
      <div className="booking-success-panel__instructions">
        <p>
          Transferí <strong>{formatPrice(reservation.totalPriceArs)}</strong> al alias{" "}
          <strong>{reservation.transferAlias}</strong> y enviá el comprobante por WhatsApp para
          que confirmemos tu reserva.
        </p>
        <p>Las PCs asignadas ya quedan bloqueadas mientras esperamos la confirmación.</p>
      </div>
      <div className="booking-success-panel__actions">
        <Link className="button button--primary" href="/?cuenta=reservas">
          Ver mis reservas <span aria-hidden="true">↗</span>
        </Link>
      </div>
    </section>
  );
}
