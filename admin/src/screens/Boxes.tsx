import { fetchBoxes } from "../api";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { OccupancyLegend } from "../components/OccupancyGrid";
import { Panel } from "../components/Panel";
import { StatusBadge } from "../components/StatusBadge";
import { longDate } from "../format";
import { useApi } from "../useApi";
import type { BoxInfo } from "../types";

const STATE_LABELS: Record<string, string> = {
  free: "Libre",
  occupied: "Ocupada",
  maintenance: "Mantenimiento",
};

function BoxCard({ box }: { box: BoxInfo }) {
  return (
    <article className={"box-card box-card--" + box.state}>
      <header className="box-card__header">
        <span className="box-card__id">{box.id}</span>
        <span className={"box-card__state box-card__state--" + box.state}>
          {STATE_LABELS[box.state] ?? box.state}
        </span>
      </header>
      {box.windows.length === 0 && box.maintenance.length === 0 ? (
        <p className="box-card__empty">Sin reservas ni mantenimiento</p>
      ) : (
        <ul className="box-card__windows">
          {box.windows.map((window) => (
            <li key={window.reservation_id} className="box-card__window">
              <span className="box-card__time">
                {window.start_time}–{window.end_time}
              </span>
              <span className="box-card__who">@{window.organizer}</span>
              <StatusBadge status={window.status} />
            </li>
          ))}
          {box.maintenance.map((window) => (
            <li key={window.maintenance_id} className="box-card__window">
              <span className="box-card__time">
                {window.start_time}–{window.end_time}
              </span>
              <span className="box-card__who">Mantenimiento</span>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

export function Boxes({ date }: { date: string }) {
  const { data, loading, error } = useApi(() => fetchBoxes(date), [date]);
  const boxes = data ?? [];
  const sideA = boxes.filter((box) => box.side === "A");
  const sideB = boxes.filter((box) => box.side === "B");

  return (
    <div className="stack">
      <FetchState loading={loading} error={error} />
      {!loading && !error ? (
        <>
          <Panel
            title="Estado de las PCs"
            subtitle={longDate(date) + " · 12 boxes (A1–A6, B1–B6)"}
            actions={<OccupancyLegend />}
          >
            {boxes.length === 0 ? (
              <EmptyState title="No se encontraron boxes" hint="Revisa que las migraciones estén aplicadas." />
            ) : (
              <div className="sides">
                <div>
                  <h3 className="sides__title">Lado A</h3>
                  <div className="box-grid">
                    {sideA.map((box) => (
                      <BoxCard key={box.id} box={box} />
                    ))}
                  </div>
                </div>
                <div>
                  <h3 className="sides__title">Lado B</h3>
                  <div className="box-grid">
                    {sideB.map((box) => (
                      <BoxCard key={box.id} box={box} />
                    ))}
                  </div>
                </div>
              </div>
            )}
            <p className="panel__note">
              Vista por fecha: la PC aparece ocupada si tiene al menos una reserva no cancelada
              ese día. No distingue franjas horarias superpuestas en esta versión.
            </p>
          </Panel>
        </>
      ) : null}
    </div>
  );
}