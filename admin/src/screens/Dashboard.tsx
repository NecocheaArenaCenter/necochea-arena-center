import { Fragment, useState, type ChangeEvent } from "react";
import {
  ApiError,
  fetchBuffetReport,
  fetchGamesAnalytics,
  fetchOverview,
  fetchPendingWelcomes,
  updateReservationStatus,
} from "../api";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { BoxDayModal } from "../components/BoxDayModal";
import { KpiCard } from "../components/KpiCard";
import { OccupancyGrid, OccupancyLegend } from "../components/OccupancyGrid";
import { Panel } from "../components/Panel";
import { StatusBadge } from "../components/StatusBadge";
import { WelcomePendingModal } from "../components/WelcomePendingModal";
import { longDate, money, shortDate } from "../format";
import { useApi } from "../useApi";
import { useDataVersion } from "../useDataVersion";
import type { ReservationRow, ReservationStatus, Screen } from "../types";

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

export function Dashboard({
  date,
  onNavigate,
}: {
  date: string;
  onNavigate?: (screen: Screen) => void;
}) {
  const [refreshToken, setRefreshToken] = useState(0);
  const [detailBox, setDetailBox] = useState<string | null>(null);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const dataTick = useDataVersion(detailBox !== null || welcomeOpen);
  const { data, loading, error } = useApi(() => fetchOverview(date), [date, refreshToken, dataTick]);
  const pending = useApi(fetchPendingWelcomes, [refreshToken, dataTick]);
  const gamesAnalytics = useApi(() => fetchGamesAnalytics(30), [refreshToken, dataTick]);
  const buffet = useApi(() => fetchBuffetReport("today"), [refreshToken, dataTick]);
  const buffetOut = buffet.data?.alerts.out_of_stock.length ?? 0;
  const buffetLow = buffet.data?.alerts.low_stock.length ?? 0;
  const buffetAlerts = buffetOut + buffetLow;
  const buffetSales = buffet.data?.sales_count ?? 0;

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
            <KpiCard
              label="Bienvenidas pendientes"
              value={String(pending.data?.length ?? 0)}
              hint={pending.error ? "No se pudo leer" : "Enviar link por WhatsApp"}
              tone={(pending.data?.length ?? 0) > 0 ? "warn" : "default"}
              onClick={() => setWelcomeOpen(true)}
            />
            <KpiCard
              label="Buffet · hoy"
              value={buffetSales + (buffetSales === 1 ? " venta" : " ventas")}
              hint={
                buffet.data
                  ? buffetOut + " sin stock · " + buffetLow + " stock bajo · " + money(buffet.data.revenue_ars) + " · ir a Buffet"
                  : buffet.error
                    ? "No se pudo leer"
                    : "Cargando buffet..."
              }
              tone={buffetAlerts > 0 ? "warn" : "default"}
              onClick={() => onNavigate?.("buffet")}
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

          <Panel title="Juegos" subtitle="Últimos 30 días · reservas no canceladas">
            {gamesAnalytics.error ? (
              <span className="detail-muted">{gamesAnalytics.error}</span>
            ) : gamesAnalytics.loading || !gamesAnalytics.data ? (
              <span className="detail-muted">Cargando analítica de juegos...</span>
            ) : (
              <div className="game-analytics">
                <div>
                  <span className="panel__note">Top 5 por reservas</span>
                  {gamesAnalytics.data.top.length === 0 ? (
                    <p className="detail-muted">Sin reservas con juegos en el período.</p>
                  ) : (
                    <ul className="analytics-list">
                      {gamesAnalytics.data.top.map((game) => (
                        <li key={game.game_id}>
                          <span>
                            {game.title}
                            {game.is_active === 0 ? " · archivado" : ""}
                          </span>
                          <strong>{game.count}</strong>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <span className="panel__note">Activos sin reservas</span>
                  {gamesAnalytics.data.zero.length === 0 ? (
                    <p className="detail-muted">Todos los juegos activos tienen reservas.</p>
                  ) : (
                    <div className="chips">
                      {gamesAnalytics.data.zero.map((game) => (
                        <span key={game.game_id} className="chip chip--muted">
                          {game.title}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </Panel>
        </Fragment>
      ) : null}
      {detailBox ? (
        <BoxDayModal boxId={detailBox} date={date} onClose={() => setDetailBox(null)} />
      ) : null}
      {welcomeOpen ? (
        <WelcomePendingModal
          onClose={() => setWelcomeOpen(false)}
          onChanged={refresh}
        />
      ) : null}
    </div>
  );
}
