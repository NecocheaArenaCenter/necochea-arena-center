import type { BoxInfo } from "../types";

const STATE_LABELS: Record<string, string> = {
  free: "Libre",
  occupied: "Ocupada",
  maintenance: "Mantenimiento",
};

export function OccupancyGrid({
  boxes,
  compact = false,
  onSelect,
}: {
  boxes: BoxInfo[];
  compact?: boolean;
  onSelect?: (box: BoxInfo) => void;
}) {
  if (boxes.length === 0) return null;
  return (
    <div className={`occ-grid ${compact ? "occ-grid--compact" : ""}`.trim()}>
      {boxes.map((box) => {
        const stateLabel = STATE_LABELS[box.state] ?? box.state;
        const className = `occ occ--${box.state}${onSelect ? " occ--clickable" : ""}`;
        const content = (
          <>
            <span className="occ__id">{box.id}</span>
            <span className="occ__state">{stateLabel}</span>
          </>
        );
        if (!onSelect) {
          return (
            <div key={box.id} className={className} title={`${box.id}: ${stateLabel}`}>
              {content}
            </div>
          );
        }
        return (
          <button
            type="button"
            key={box.id}
            className={className}
            title={`${box.id}: ${stateLabel}`}
            aria-label={`PC ${box.id}: ${stateLabel}. Ver reservas del día`}
            onClick={() => onSelect(box)}
          >
            {content}
          </button>
        );
      })}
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
