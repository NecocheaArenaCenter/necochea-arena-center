import { Fragment, useState, type ChangeEvent } from "react";
import {
  ApiError,
  fetchBoxDay,
  fetchOverview,
  updateReservationStatus,
} from "../api";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { KpiCard } from "../components/KpiCard";
import { Modal } from "../components/Modal";
import { OccupancyGrid, OccupancyLegend } from "../components/OccupancyGrid";
import { Panel } from "../components/Panel";
import { PaymentBadge, StatusBadge } from "../components/StatusBadge";
import { longDate, money, shortDate } from "../format";
import { useApi } from "../useApi";
import type { ReservationRow, ReservationStatus } from "../types";

type StatusAction = { value: ReservationStatus; label: string };

// Mirrors the transition table enforced by POST /api/reservations/:id/status.
const NEXT_STATUS: Record<ReservationStatus, StatusAction[]> = {
  pending_payment: [
    { value: "reserved", label: "Aprobar pago · Reservada" },
    { value: "cancelled", label: "Cancelada" },
  ],
  reserved: [
    { value: "occupied", label: "En curso" },
    { value: "completed", label: "Completada" },
    { value: "cancelled", label: "Cancelada" },
  ],
  occupied: [
    { value: "completed", label: "Completada" },
    { value: "cancelled", label: "Cancelada" },
  ],
  completed: [],
  cancelled: [],
};

const BOX_STATE_LABELS: Record<string, string> = {
  free: "Libre todo el día",
  occupied: "En uso",
  maintenance: "Mantenimiento",
};

function describeError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

function UpcomingStatusControl({
  row,
  onChanged,
}: {
  row: ReservationRow;
  onChanged: () => void;
}) {
  const actions = NEXT_STATUS[row.status] ?? [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleChange(event: ChangeEvent<HTMLSelectElement>) {
    const next = event.target.value as ReservationStatus;
    if (!next) return;
    setBusy(true);
    setError(null);
    try {
      await updateReservationStatus(row.id, next);
      onChanged();
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="upcoming__status">
      <StatusBadge status={row.status} />
      {actions.length > 0 ? (
        <select
          className="status-select"
          aria-label={`Cambiar estado de la reserva de @${row.organizer}`}
          value=""
          disabled={busy}
          onChange={handleChange}
        >
          <option value="">{busy ? "Guardando..." : "Cambiar estado"}</option>
          {actions.map((action) => (
            <option key={action.value} value={action.value}>
              {action.label}
            </option>
          ))}
        </select>
      ) : null}
      {error ? (
        <span className="upcoming__error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

function BoxDayModal({
  boxId,
  date,
  onClose,
}: {
  boxId: string;
  date: string;
  onClose: () => void;
}) {
  const { data, loading, error } = useApi(() => fetchBoxDay(boxId, date), [boxId, date]);

  return (
    <Modal
      title={`PC ${boxId}`}
      subtitle={longDate(date)}
      onClose={onClose}
      footer={
        <div className="modal__actions">
          <button type="button" className="button" onClick={onClose}>
            Cerrar
          </button>
        </div>
      }
    >
      <FetchState loading={loading} error={error} />
      {data ? (
        <Fragment>
          <div className="box-day__summary">
            <span className="box-day__side">
              Lado {data.box.side} · PC {data.box.number}
            </span>
            <span className={"box-day__state box-day__state--" + data.state}>
              {BOX_STATE_LABELS[data.state] ?? data.state}
            </span>
          </div>
          {data.maintenance.length > 0 ? (
            <div className="callout callout--warn">
              Mantenimiento:{" "}
              {data.maintenance
                .map((window) => window.start_time + "-" + window.end_time)
                .join(", ")}
            </div>
          ) : null}
          {data.reservations.length === 0 ? (
            <EmptyState
              title="Libre todo el día"
              hint="No hay reservas para esta PC en la fecha seleccionada."
            />
          ) : (
            <ul className="box-day-list">
              {data.reservations.map((row) => (
                <li
                  key={row.id}
                  className={
                    "box-day-item" +
                    (row.status === "cancelled" ? " box-day-item--cancelled" : "")
                  }
                >
                  <div className="box-day-item__head">
                    <span className="box-day-item__time">
                      {row.start_time} - {row.end_time}
                    </span>
                    <StatusBadge status={row.status} />
                    <PaymentBadge status={row.payment_status} />
                  </div>
                  <span className="box-day-item__organizer">
                    @{row.organizer}
                    {row.organizer_name ? " · " + row.organizer_name : ""}
                  </span>
                  <span className="box-day-item__meta">
                    Jugadores:{" "}
                    {row.players.length > 0 ? row.players.join(", ") : "sin jugadores"}
                  </span>
                  <span className="box-day-item__meta">Total: {money(row.total_price_ars)}</span>
                </li>
              ))}
            </ul>
          )}
        </Fragment>
      ) : null}
    </Modal>
  );
}

export function Dashboard({ date }: { date: string }) {
  const [refreshToken, setRefreshToken] = useState(0);
  const [detailBox, setDetailBox] = useState<string | null>(null);
  const { data, loading, error } = useApi(() => fetchOverview(date), [date, refreshToken]);

  function refresh() {
    setRefreshToken((token) => token + 1);
  }

  return (
    <div className="stack">
      <FetchState loading={loading} error={error} />
      {data ? (
        <Fragment>
          <div className="kpis">
            <KpiCard
              label="Reservas del día"
              value={String(data.kpis.reservations)}
              hint={
                data.kpis.pending > 0
                  ? data.kpis.pending + " con pago pendiente"
                  : "Sin pagos pendientes"
              }
            />
            <KpiCard
              label="PCs ocupadas"
              value={data.kpis.occupied + " / " + data.kpis.totalBoxes}
              hint={data.kpis.free + " libres · " + data.kpis.maintenance + " en mantenimiento"}
              tone={data.kpis.occupied > 0 ? "accent" : "default"}
            />
          </div>

          <div className="grid-2">
            <Panel
              title="Próximas reservas"
              subtitle="Las siguientes 5 desde hoy (no canceladas)"
            >
              {data.upcoming.length === 0 ? (
                <EmptyState
                  title="No hay reservas próximas"
                  hint="Cuando se registren reservas van a aparecer acá."
                />
              ) : (
                <ul className="upcoming">
                  {data.upcoming.map((row) => (
                    <li key={row.id} className="upcoming__item">
                      <div className="upcoming__when">
                        <span className="upcoming__date">{shortDate(row.date)}</span>
                        <span className="upcoming__time">
                          {row.start_time} - {row.end_time}
                        </span>
                      </div>
                      <div className="upcoming__body">
                        <span className="upcoming__organizer">
                          &#64;{row.organizer}
                          {row.organizer_name ? (
                            <span className="upcoming__name"> · {row.organizer_name}</span>
                          ) : null}
                        </span>
                        <span className="upcoming__meta">
                          Jugadores: {row.players.length > 0 ? row.players.join(", ") : "sin jugadores"}
                        </span>
                        <span className="upcoming__meta">
                          PCs: {row.boxes.length > 0 ? row.boxes.join(", ") : "-"}
                        </span>
                      </div>
                      <div className="upcoming__side">
                        <UpcomingStatusControl row={row} onChanged={refresh} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="Ocupación de PCs" subtitle={longDate(date)}>
              <OccupancyGrid
                boxes={data.boxes}
                compact
                onSelect={(box) => setDetailBox(box.id)}
              />
              <OccupancyLegend />
              <p className="panel__note">
                Tocá una PC para ver sus reservas del día. Estado por fecha: una PC se muestra
                ocupada si tiene al menos una reserva no cancelada ese día.
              </p>
            </Panel>
          </div>
        </Fragment>
      ) : null}
      {detailBox ? (
        <BoxDayModal boxId={detailBox} date={date} onClose={() => setDetailBox(null)} />
      ) : null}
    </div>
  );
}
