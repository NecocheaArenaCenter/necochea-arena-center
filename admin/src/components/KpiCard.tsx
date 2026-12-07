export function KpiCard({
  label,
  value,
  hint,
  tone = "default",
  onClick,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "accent" | "warn";
  onClick?: () => void;
}) {
  const body = (
    <>
      <span className="kpi__label">{label}</span>
      <span className="kpi__value">{value}</span>
      {hint ? <span className="kpi__hint">{hint}</span> : null}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className={`kpi kpi--${tone} kpi--clickable`}
        onClick={onClick}
      >
        {body}
      </button>
    );
  }

  return <article className={`kpi kpi--${tone}`}>{body}</article>;
}
