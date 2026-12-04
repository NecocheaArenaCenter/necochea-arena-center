import { fetchHealth, fetchSettings } from "../api";
import { FetchState } from "../components/FetchState";
import { Panel } from "../components/Panel";
import { money } from "../format";
import { useApi } from "../useApi";

function SettingRow({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="setting-row">
      <span className="setting-row__label">{label}</span>
      <span className="setting-row__value">{value}</span>
      {hint ? <span className="setting-row__hint">{hint}</span> : null}
    </div>
  );
}

export function Settings() {
  const settingsState = useApi(fetchSettings, []);
  const healthState = useApi(fetchHealth, []);
  const settings = settingsState.data;
  const health = healthState.data;
  const alias = settings?.transfer_alias.trim() ?? "";
  const aliasLabel = alias.length > 0 ? alias : "sin configurar";

  const message =
    "Buenos días! juan, realizaste una reserva para jugar con pedro, luis. " +
    "Te recordamos que para confirmar la reserva tenés que abonar " +
    money(20000) +
    " a este alias: " +
    aliasLabel +
    ". Una vez confirmada la misma se cambiará el estado de las PCs en el calendario " +
    "online. Gracias por elegirnos.";

  return (
    <div className="stack">
      <FetchState loading={settingsState.loading} error={settingsState.error} />
      {settings ? (
        <div className="grid-2">
          <Panel title="Parámetros del sitio" subtitle="Lectura desde site_settings">
            <div className="settings-list">
              <SettingRow label="Apertura" value={settings.opening_time} />
              <SettingRow label="Cierre" value={settings.closing_time} />
              <SettingRow
                label="Duración del turno"
                value={settings.slot_duration_minutes + " minutos"}
              />
              <SettingRow
                label="Horas extra de admin"
                value={settings.allow_admin_extra_hours === 1 ? "Habilitadas" : "Deshabilitadas"}
              />
              <SettingRow
                label="Alias de transferencia"
                value={aliasLabel}
                hint={alias.length === 0 ? "Configurar para habilitar transferencias" : undefined}
              />
            </div>
            <p className="panel__note">
              Vista de solo lectura. La edición de parámetros y la carga del alias
              llegan con el admin completo de F2+.
            </p>
          </Panel>

          <Panel
            title="Mensaje de reserva"
            subtitle="Preview de la plantilla de copiar/pegar del organizador"
          >
            <pre className="message-preview">{message}</pre>
            <div className="message-meta">
              <span className="chip chip--muted">{"{organizador}"}</span>
              <span className="chip chip--muted">{"{lista_jugadores}"}</span>
              <span className="chip chip--muted">{"{monto}"}</span>
              <span className={"chip " + (alias.length > 0 ? "chip--ok" : "chip--warn")}>
                {"{alias}"} = {aliasLabel}
              </span>
            </div>
            {alias.length === 0 ? (
              <p className="callout callout--warn">
                El alias está vacío: la plantilla lo muestra como “sin
                configurar” y la opción transferencia permanece deshabilitada.
              </p>
            ) : null}
            <p className="panel__note">
              MercadoPago no está implementado: el pago por transferencia se coordina
              manualmente y este mensaje es solo el texto para copiar y pegar.
            </p>
          </Panel>
        </div>
      ) : null}

      <Panel title="Conexión" subtitle="Base SQLite local abierta en modo solo lectura">
        <FetchState loading={healthState.loading} error={healthState.error} />
        {health ? (
          <>
            <div className="settings-list">
              <SettingRow label="Archivo" value={health.database} />
              <SettingRow label="Modo" value="readOnly" />
              <SettingRow
                label="Contenido"
                value={
                  health.counts.profiles +
                  " perfiles · " +
                  health.counts.games +
                  " juegos · " +
                  health.counts.boxes +
                  " boxes · " +
                  health.counts.reservations +
                  " reservas"
                }
              />
              <SettingRow
                label="Migraciones"
                value={health.migrations.map((migration) => migration.name).join(", ")}
              />
            </div>
          </>
        ) : null}
      </Panel>
    </div>
  );
}