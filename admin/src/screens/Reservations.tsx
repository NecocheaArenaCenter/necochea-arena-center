import { fetchReservations } from "../api";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { Panel } from "../components/Panel";
import { PaymentBadge, StatusBadge } from "../components/StatusBadge";
import { money, shortDate } from "../format";
import { useApi } from "../useApi";

export function Reservations({ date }: { date: string }) {
  const { data, loading, error } = useApi(() => fetchReservations(date), [date]);
  const rows = data ?? [];

  return (
    <Panel
      title="Reservas"
      subtitle={shortDate(date) + " · " + rows.length + " registros (incluye canceladas)"}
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
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className="table__nowrap">{shortDate(row.date)}</td>
                    <td className="table__nowrap">
                      {row.start_time}–{row.end_time}
                    </td>
                    <td>
                      <span className="table__primary">@{row.organizer}</span>
                      <span className="table__secondary">{row.organizer_name}</span>
                    </td>
                    <td>
                      <span className="table__primary">{row.players.length}</span>
                      <span className="table__secondary">
                        {row.players.length > 0 ? row.players.join(", ") : "sin jugadores"}
                      </span>
                    </td>
                    <td className="table__nowrap">{row.boxes.join(", ") || "—"}</td>
                    <td>
                      <StatusBadge status={row.status} />
                    </td>
                    <td>
                      <PaymentBadge status={row.payment_status} />
                    </td>
                    <td className="table__num table__nowrap">{money(row.total_price_ars)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}
    </Panel>
  );
}