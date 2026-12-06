import { Fragment } from "react";
import { fetchBoxDay } from "../api";
import { EmptyState } from "./EmptyState";
import { FetchState } from "./FetchState";
import { Modal } from "./Modal";
import { PaymentBadge, StatusBadge } from "./StatusBadge";
import { longDate, money } from "../format";
import { useApi } from "../useApi";

const BOX_STATE_LABELS: Record<string, string> = {
  free: "Libre todo el día",
  occupied: "En uso",
  maintenance: "Mantenimiento",
};

export function BoxDayModal({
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