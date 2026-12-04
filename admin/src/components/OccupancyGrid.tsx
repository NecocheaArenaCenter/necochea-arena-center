import type { BoxInfo } from "../types";

const STATE_LABELS: Record<string, string> = {
  free: "Libre",
  occupied: "Ocupada",
  maintenance: "Mantenimiento",
};

export function OccupancyGrid({ boxes, compact = false }: { boxes: BoxInfo[]; compact?: boolean }) {
  if (boxes.length === 0) return null;
  return (
    <div className={`occ-grid ${compact ? "occ-grid--compact" : ""}`.trim()}>
      {boxes.map((box) => (
        <div
          key={box.id}
          className={`occ occ--${box.state}`}
          title={`${box.id}: ${STATE_LABELS[box.state] ?? box.state}`}
        >
          <span className="occ__id">{box.id}</span>
          <span className="occ__state">{STATE_LABELS[box.state] ?? box.state}</span>
        </div>
      ))}
    </div>
  );
}

export function OccupancyLegend() {
  return (
    <div className="legend">
      <span className="legend__item">
        <span className="legend__swatch occ--free" /> Libre
      </span>
      <span className="legend__item">
        <span className="legend__swatch occ--occupied" /> Ocupada
      </span>
      <span className="legend__item">
        <span className="legend__swatch occ--maintenance" /> Mantenimiento
      </span>
    </div>
  );
}