import { Fragment } from "react";
import { fetchOverview } from "../api";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { KpiCard } from "../components/KpiCard";
import { OccupancyGrid, OccupancyLegend } from "../components/OccupancyGrid";
import { Panel } from "../components/Panel";
import { StatusBadge } from "../components/StatusBadge";
import { longDate, shortDate } from "../format";
import { useApi } from "../useApi";

export function Dashboard({ date }: { date: string }) {
  const { data, loading, error } = useApi(() => fetchOverview(date), [date]);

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
                        <StatusBadge status={row.status} />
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
        </Fragment>
      ) : null}
    </div>
  );
}