export function SettingRow({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="setting-row">
      <span className="setting-row__label">{label}</span>
      <span className="setting-row__value">{value}</span>
      {hint ? <span className="setting-row__hint">{hint}</span> : null}
    </div>
  );
}