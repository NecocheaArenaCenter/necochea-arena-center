import { useState } from "react";
import { fetchPcs } from "../api";
import { BoxDayModal } from "../components/BoxDayModal";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { Panel } from "../components/Panel";
import { PilotCard } from "../components/PilotCard";
import { StatusBadge } from "../components/StatusBadge";
import { longDate, shortDate } from "../format";
import { useApi } from "../useApi";
import type { PcInfo, PcState } from "../types";

const STATE_LABELS: Record<PcState, string> = {
  free: "Libre",
  in_use: "En uso",
  maintenance: "Mantenimiento",
  offline: "Offline",
};

const AGENT_LABELS: Record<string, string> = {
  not_configured: "No configurado",
  online: "En línea",
  offline: "Offline",
};

function PcCard({ pc, onDetail }: { pc: PcInfo; onDetail: (id: string) => void }) {
  return (
    <article className={"pc-card pc-card--" + pc.state}>
      <header className="pc-card__header">
        <div className="pc-card__identity">
          <span className="pc-card__id">{pc.id}</span>
          <span className="pc-card__side">
            Lado {pc.side} · PC {pc.number}
          </span>
        </div>
        <span className={"pc-card__state pc-card__state--" + pc.state}>
          {STATE_LABELS[pc.state] ?? pc.state}
        </span>
      </header>

      <div className="pc-card__agent">
        <span className={"chip " + (pc.agent.online ? "chip--ok" : "chip--warn")}>
          Agente: {AGENT_LABELS[pc.agent.status] ?? pc.agent.status}
        </span>
        <span className="pc-card__agent-note">
          {pc.agent.online ? "Reportando por LAN" : "Sin conexión"}
        </span>
      </div>

      <div className="pc-card__section">
        <span className="pc-card__label">Sesión actual</span>
        {pc.current_session ? (
          <div className="pc-card__session">
            <div className="pc-card__session-head">
              <span className="pc-card__time">
                {pc.current_session.start_time} - {pc.current_session.end_time}
              </span>
              <StatusBadge status={pc.current_session.status} />
            </div>
            <span className="pc-card__who">@{pc.current_session.organizer}</span>
          </div>
        ) : (
          <span className="pc-card__muted">Sin sesión activa</span>
        )}
      </div>

      <div className="pc-card__section">
        <span className="pc-card__label">Próximas reservas</span>
        {pc.next_reservations.length === 0 ? (
          <span className="pc-card__muted">Sin reservas próximas</span>
        ) : (
          <ul className="pc-card__next">
            {pc.next_reservations.map((row) => (
              <li key={row.reservation_id} className="pc-card__next-item">
                <span className="pc-card__next-date">{shortDate(row.date)}</span>
                <span className="pc-card__time">
                  {row.start_time} - {row.end_time}
                </span>
                <span className="pc-card__who">@{row.organizer}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="pc-card__section pc-card__section--controls">
        <span className="pc-card__label">Controles del agente</span>
        <div className="pc-card__actions">
          {pc.controls.actions.map((action) => (
            <button
              key={action.id}
              type="button"
              className="button button--sm"
              disabled
              title={pc.controls.note}
            >
              {action.label}
            </button>
          ))}
        </div>
        <p className="pc-card__note">{pc.controls.note}</p>
      </div>

      <button
        type="button"
        className="button button--ghost button--sm"
        onClick={() => onDetail(pc.id)}
      >
        Ver detalle del día
      </button>
    </article>
  );
}

export function Boxes({ date }: { date: string }) {
  const { data, loading, error } = useApi(() => fetchPcs(date), [date], { pollMs: 5000 });
  const [detailPc, setDetailPc] = useState<string | null>(null);
  const boxes = data?.boxes ?? [];
  const sideA = boxes.filter((box) => box.side === "A");
  const sideB = boxes.filter((box) => box.side === "B");

  return (
    <div className="stack">
      <FetchState loading={loading} error={error} />
      {data ? (
        <Panel
          title="Estado de las PCs"
          subtitle={longDate(date) + " · 12 boxes demo (A1-A6, B1-B6) + piloto DarioPC"}
          actions={
            <div className="chips">
              <span className="chip chip--ok">Libre</span>
              <span className="chip chip--accent">En uso</span>
              <span className="chip chip--warn">Mantenimiento</span>
              <span className="chip chip--muted">Offline</span>
            </div>
          }
        >
          <div className="callout callout--info">{data.note}</div>
          {data.pilot ? <PilotCard pilot={data.pilot} /> : null}
          {boxes.length === 0 ? (
            <EmptyState
              title="No se encontraron boxes"
              hint="Revisa que las migraciones estén aplicadas."
            />
          ) : (
            <div className="sides">
              <div>
                <h3 className="sides__title">Lado A</h3>
                <div className="pc-grid">
                  {sideA.map((pc) => (
                    <PcCard key={pc.id} pc={pc} onDetail={setDetailPc} />
                  ))}
                </div>
              </div>
              <div>
                <h3 className="sides__title">Lado B</h3>
                <div className="pc-grid">
                  {sideB.map((pc) => (
                    <PcCard key={pc.id} pc={pc} onDetail={setDetailPc} />
                  ))}
                </div>
              </div>
            </div>
          )}
          <p className="panel__note">
            {data.agent.note} El piloto DarioPC acepta comandos desde su tarjeta cuando el agente
            está en línea. Los 12 boxes demo (A1-A6, B1-B6) siguen de solo lectura: no envían
            comandos. Los avisos de 15 y 5 minutos del piloto son manuales: los dispara el operador,
            no un temporizador de reservas.
          </p>
        </Panel>
      ) : null}
      {detailPc ? (
        <BoxDayModal boxId={detailPc} date={date} onClose={() => setDetailPc(null)} />
      ) : null}
    </div>
  );
}