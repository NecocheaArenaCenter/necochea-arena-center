import { Fragment, useState } from "react";
import { fetchReservations } from "../api";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { Modal } from "../components/Modal";
import { Panel } from "../components/Panel";
import { PaymentBadge, StatusBadge } from "../components/StatusBadge";
import { money, shortDate } from "../format";
import { useApi } from "../useApi";
import type { ReservationRow } from "../types";

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: "Efectivo",
  transfer: "Transferencia",
  mercadopago: "MercadoPago",
};

function paymentMethodLabel(method: string | null): string {
  if (!method) return "sin método";
  return PAYMENT_METHOD_LABELS[method] ?? method;
}

function ReservationDetail({ row }: { row: ReservationRow }) {
  return (
    <Fragment>
      <dl className="detail-grid">
        <div className="detail-cell">
          <dt>Fecha</dt>
          <dd>{shortDate(row.date)}</dd>
        </div>
        <div className="detail-cell">
          <dt>Horario</dt>
          <dd>
            {row.start_time} - {row.end_time} ({row.duration_hours} h)
          </dd>
        </div>
        <div className="detail-cell">
          <dt>Organizador</dt>
          <dd>
            &#64;{row.organizer} · {row.organizer_name}
          </dd>
        </div>
        <div className="detail-cell">
          <dt>Jugadores</dt>
          <dd>{row.players.length > 0 ? row.players.join(", ") : "Sin jugadores"}</dd>
        </div>
        <div className="detail-cell">
          <dt>PCs</dt>
          <dd>{row.boxes.length > 0 ? row.boxes.join(", ") : "-"}</dd>
        </div>
        <div className="detail-cell">
          <dt>Estado</dt>
          <dd>
            <StatusBadge status={row.status} />
          </dd>
        </div>
        <div className="detail-cell">
          <dt>Estado del pago</dt>
          <dd>
            <PaymentBadge status={row.payment_status} />{" "}
            <span className="detail-muted">{paymentMethodLabel(row.payment_method)}</span>
          </dd>
        </div>
        <div className="detail-cell">
          <dt>Total</dt>
          <dd className="detail-amount">{money(row.total_price_ars)}</dd>
        </div>
        {row.notes ? (
          <div className="detail-cell detail-cell--wide">
            <dt>Notas</dt>
            <dd>{row.notes}</dd>
          </div>
        ) : null}
      </dl>
      <p className="panel__note">
        Detalle de solo lectura. No se modifica el estado de la reserva ni del pago desde este
        panel local.
      </p>
    </Fragment>
  );
}

export function Reservations({ date }: { date: string }) {
  const { data, loading, error } = useApi(() => fetchReservations(date), [date]);
  const [selected, setSelected] = useState<ReservationRow | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const rows = data ?? [];

  return (
    <Fragment>
      <Panel
        title="Reservas"
        subtitle={shortDate(date) + " · " + rows.length + " registros (incluye canceladas)"}
        actions={
          <button
            type="button"
            className="button button--primary"
            onClick={() => setNewOpen(true)}
            aria-label="Nueva reserva local"
          >
            <span className="button__plus" aria-hidden="true">
              +
            </span>
            Nueva reserva
          </button>
        }
      >
        <FetchState loading={loading} error={error} />
        {!loading && !error ? (
          rows.length === 0 ? (
            <EmptyState
              title="No hay reservas para esta fecha"
              hint="Prueba con otro día o registra reservas en el sitio público."
            />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Horario</th>
                    <th>Organizador</th>
                    <th>Jugadores</th>
                    <th>PCs</th>
                    <th>Estado</th>
                    <th>Pago</th>
                    <th className="table__num">Total</th>
                    <th>Detalle</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr
                      key={row.id}
                      className="table__row--clickable"
                      onClick={() => setSelected(row)}
                    >
                      <td className="table__nowrap">{shortDate(row.date)}</td>
                      <td className="table__nowrap">
                        {row.start_time} - {row.end_time}
                      </td>
                      <td>
                        <span className="table__primary">&#64;{row.organizer}</span>
                        <span className="table__secondary">{row.organizer_name}</span>
                      </td>
                      <td>
                        <span className="table__primary">{row.players.length}</span>
                        <span className="table__secondary">
                          {row.players.length > 0 ? row.players.join(", ") : "sin jugadores"}
                        </span>
                      </td>
                      <td className="table__nowrap">{row.boxes.join(", ") || "-"}</td>
                      <td>
                        <StatusBadge status={row.status} />
                      </td>
                      <td>
                        <PaymentBadge status={row.payment_status} />
                      </td>
                      <td className="table__num table__nowrap">{money(row.total_price_ars)}</td>
                      <td>
                        <button
                          type="button"
                          className="button button--sm"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelected(row);
                          }}
                        >
                          Ver
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}
      </Panel>

      {selected ? (
        <Modal
          title="Detalle de reserva"
          subtitle={
            shortDate(selected.date) + " · " + selected.start_time + " - " + selected.end_time
          }
          onClose={() => setSelected(null)}
          footer={
            <div className="modal__actions">
              <span className="modal__hint">Próxima tanda: requiere API de escritura</span>
              <button type="button" className="button" disabled aria-disabled="true">
                Se aprobó el pago
              </button>
            </div>
          }
        >
          <ReservationDetail row={selected} />
        </Modal>
      ) : null}

      {newOpen ? (
        <Modal
          title="Nueva reserva local"
          subtitle="Próxima tanda (requiere API de escritura)"
          onClose={() => setNewOpen(false)}
        >
          <div className="placeholder">
            <span className="chip chip--accent">Próximamente</span>
            <h3 className="placeholder__title">Crear reservas desde el panel</h3>
            <p className="placeholder__text">
              La creación de reservas necesita la API de escritura autenticada del admin
              completo. Este shell es de solo lectura y no envía formularios ni escribe en la
              base.
            </p>
            <ul className="placeholder__list">
              <li>Selección de fecha, franja y PCs disponibles.</li>
              <li>Jugadores y organizador con perfil real.</li>
              <li>Cálculo del total y estado de pago.</li>
            </ul>
          </div>
        </Modal>
      ) : null}
    </Fragment>
  );
}