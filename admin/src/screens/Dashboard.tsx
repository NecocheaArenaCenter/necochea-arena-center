import { fetchOverview } from "../api";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { KpiCard } from "../components/KpiCard";
import { OccupancyGrid, OccupancyLegend } from "../components/OccupancyGrid";
import { Panel } from "../components/Panel";
import { StatusBadge } from "../components/StatusBadge";
import { longDate, money, shortDate } from "../format";
import { useApi } from "../useApi";

export function Dashboard({ date }: { date: string }) {
  const { data, loading, error } = useApi(() => fetchOverview(date), [date]);

  return (
    <div className="stack">
      <FetchState loading={loading} error={error} />
      {data ? (
        <>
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
            <KpiCard
              label="Ingreso estimado"
              value={money(data.kpis.revenue)}
              hint="Suma de reservas no canceladas"
              tone="accent"
            />
            <KpiCard
              label="Próximas reservas"
              value={String(data.upcoming.length)}
              hint="Siguientes 5 desde hoy"
              tone={data.upcoming.length > 0 ? "default" : "warn"}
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
                          {row.start_time}–{row.end_time}
                        </span>
                      </div>
                      <div className="upcoming__body">
                        <span className="upcoming__organizer">@{row.organizer}</span>
                        <span className="upcoming__meta">
                          {row.players.length} jugadores · {row.boxes.join(", ")}
                        </span>
                      </div>
                      <div className="upcoming__side">
                        <StatusBadge status={row.status} />
                        <span className="upcoming__amount">{money(row.total_price_ars)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="Ocupación de PCs" subtitle={longDate(date)}>
              <OccupancyGrid boxes={data.boxes} compact />
              <OccupancyLegend />
              <p className="panel__note">
                Estado por fecha: una PC se muestra ocupada si tiene al menos una reserva no
                cancelada ese día.
              </p>
            </Panel>
          </div>

          <Panel
            title="Resumen del día"
            subtitle={
              shortDate(date) +
              " · " +
              data.kpis.reservations +
              " reservas activas · " +
              data.kpis.cancelled +
              " canceladas"
            }
          >
            <div className="summary-row">
              <div className="summary-cell">
                <span className="summary-cell__value">{data.kpis.reservations}</span>
                <span className="summary-cell__label">Activas</span>
              </div>
              <div className="summary-cell">
                <span className="summary-cell__value">{data.kpis.pending}</span>
                <span className="summary-cell__label">Pago pendiente</span>
              </div>
              <div className="summary-cell">
                <span className="summary-cell__value">{data.kpis.cancelled}</span>
                <span className="summary-cell__label">Canceladas</span>
              </div>
              <div className="summary-cell">
                <span className="summary-cell__value">{money(data.kpis.revenue)}</span>
                <span className="summary-cell__label">Ingreso estimado</span>
              </div>
            </div>
          </Panel>
        </>
      ) : null}
    </div>
  );
}