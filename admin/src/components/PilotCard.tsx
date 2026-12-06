import { useState, type FormEvent } from "react";
import { sendAgentCommand } from "../api";
import type {
  PcCommandStatus,
  PcCommandType,
  PcPilot,
  PilotAgentState,
} from "../types";

// The 15/5 warnings are operator-triggered presets in the pilot, not reservation timers.
const PRESET_WARNING_SECONDS = 30;

const STATE_LABELS: Record<PilotAgentState, string> = {
  idle: "Libre",
  locked: "Bloqueada",
  warning: "Aviso",
  rebooting: "Reiniciando",
};

const COMMAND_LABELS: Record<PcCommandType, string> = {
  status: "Estado",
  lock: "Bloquear",
  unlock: "Desbloquear",
  warning: "Mostrar aviso",
  ping: "Ping",
  reboot: "Reiniciar",
};

const COMMAND_STATUS_LABELS: Record<PcCommandStatus, string> = {
  pending: "Pendiente",
  sent: "Enviado",
  acked: "Confirmado",
  failed: "Falló",
};

function formatUptime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "—";
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function ageLabel(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "sin reportes";
  return `hace ${Math.floor(seconds)}s`;
}

export function PilotCard({ pilot }: { pilot: PcPilot }) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [feedbackTone, setFeedbackTone] = useState<"ok" | "error">("ok");
  const [warningText, setWarningText] = useState("");
  const [warningSeconds, setWarningSeconds] = useState(20);

  if (!pilot) return null;

  const title = pilot.display_name || pilot.hostname || pilot.agent_id || "DarioPC";
  const registerCommand = `npm run agent:register -- --id ${pilot.agent_id} --display-name "${pilot.agent_id}" --ip 192.168.1.8`;
  const onlineChip = pilot.online
    ? { className: "chip chip--ok", label: "En línea" }
    : pilot.registered
      ? { className: "chip chip--warn", label: "Offline" }
      : { className: "chip chip--muted", label: "Sin registrar" };
  const stateLabel = pilot.state ? STATE_LABELS[pilot.state] ?? pilot.state : "Sin estado";
  const stateClass = pilot.state ? ` pilot-card__state--${pilot.state}` : "";
  const lastCommand = pilot.commands[0] ?? null;
  const disabled = busy || !pilot.online || !pilot.registered;

  const send = (type: PcCommandType, payload?: Record<string, unknown>) => {
    if (disabled) return;
    setBusy(true);
    setFeedback("");
    const body = payload ? { type, payload } : { type };
    void sendAgentCommand(pilot.agent_id, body).then(
      () => {
        setFeedbackTone("ok");
        setFeedback(`Comando «${COMMAND_LABELS[type]}» enviado.`);
        setBusy(false);
      },
      (error: unknown) => {
        setFeedbackTone("error");
        setFeedback(`No se pudo enviar «${COMMAND_LABELS[type]}»: ${
          error instanceof Error ? error.message : String(error)
        }`);
        setBusy(false);
      }
    );
  };

  const sendWarning = (text: string, seconds: number) => {
    send("warning", { text, seconds });
  };

  const onWarningPreset = (type: "15" | "5") => {
    const text = `Quedan ${type} minutos de sesión.`;
    sendWarning(text, PRESET_WARNING_SECONDS);
  };

  const onSubmitWarning = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = warningText.trim();
    if (!text) {
      setFeedbackTone("error");
      setFeedback("Escribí el texto del aviso.");
      return;
    }
    if (text.length > 200) {
      setFeedbackTone("error");
      setFeedback("El texto del aviso no puede superar los 200 caracteres.");
      return;
    }
    const seconds = Math.trunc(Number(warningSeconds));
    if (!Number.isFinite(seconds) || seconds < 1 || seconds > 120) {
      setFeedbackTone("error");
      setFeedback("Los segundos del aviso deben estar entre 1 y 120.");
      return;
    }
    sendWarning(text, seconds);
  };

  const onReboot = () => {
    if (disabled) return;
    if (!window.confirm(`¿Reiniciar ${title} ahora?`)) {
      return;
    }
    send("reboot");
  };

  return (
    <article className={"pilot-card" + (pilot.online ? "" : " pilot-card--offline")}>
      <header className="pilot-card__head">
        <div className="pilot-card__identity">
          <h3 className="pilot-card__title">{title}</h3>
          <span className="pilot-card__subtitle">Piloto · agente en la PC spare</span>
        </div>
        <div className="chips">
          <span className={onlineChip.className}>{onlineChip.label}</span>
          <span className={"pilot-card__state" + stateClass}>{stateLabel}</span>
          <span className="chip chip--muted">{ageLabel(pilot.last_seen_age_seconds)}</span>
        </div>
      </header>

      {!pilot.registered ? (
        <div className="callout callout--warn pilot-card__register">
          <p>
            El piloto todavía no está registrado en el admin. Corré este comando en la PC spare para
            darlo de alta:
          </p>
          <code className="pilot-card__command">{registerCommand}</code>
        </div>
      ) : null}

      <div className="pilot-card__body">
        <div className="pilot-card__main">
          <dl className="pilot-card__meta">
            <div>
              <dt>Host</dt>
              <dd>{pilot.hostname ?? "—"}</dd>
            </div>
            <div>
              <dt>IP</dt>
              <dd>{pilot.ip ?? "—"}</dd>
            </div>
            <div>
              <dt>Modo</dt>
              <dd>{pilot.agent_mode ?? "—"}</dd>
            </div>
            <div>
              <dt>Versión</dt>
              <dd>{pilot.version ?? "—"}</dd>
            </div>
            <div>
              <dt>Uptime</dt>
              <dd>{formatUptime(pilot.uptime_seconds)}</dd>
            </div>
            <div>
              <dt>Comandos pendientes</dt>
              <dd>{pilot.pending_commands}</dd>
            </div>
          </dl>

          <p className="pilot-card__last-command">
            {lastCommand ? (
              <>
                Último comando: {COMMAND_LABELS[lastCommand.type] ?? lastCommand.type} ·{" "}
                {COMMAND_STATUS_LABELS[lastCommand.status] ?? lastCommand.status}
                {lastCommand.error ? (
                  <span className="pilot-card__error"> · Error: {lastCommand.error}</span>
                ) : null}
              </>
            ) : (
              "Sin comandos enviados todavía"
            )}
          </p>

          <div className="pilot-card__actions">
            <button
              type="button"
              className="button"
              disabled={disabled}
              onClick={() => send("status")}
            >
              Estado
            </button>
            <button
              type="button"
              className="button"
              disabled={disabled}
              onClick={() => send("lock")}
            >
              Bloquear
            </button>
            <button
              type="button"
              className="button"
              disabled={disabled}
              onClick={() => send("unlock")}
            >
              Desbloquear
            </button>
            <button
              type="button"
              className="button"
              disabled={disabled}
              onClick={() => onWarningPreset("15")}
            >
              Aviso 15 min
            </button>
            <button
              type="button"
              className="button"
              disabled={disabled}
              onClick={() => onWarningPreset("5")}
            >
              Aviso 5 min
            </button>
            <button type="button" className="button" disabled={disabled} onClick={() => send("ping")}>
              Ping
            </button>
            <button
              type="button"
              className="button button--danger"
              disabled={disabled}
              onClick={onReboot}
            >
              Reiniciar
            </button>
          </div>

          <p className="pilot-card__note">
            Los avisos de 15 y 5 minutos son manuales: los dispara el operador desde acá. Los
            temporizadores automáticos de reservas quedan fuera de este piloto.
          </p>
        </div>

        <form className="pilot-card__form" onSubmit={onSubmitWarning}>
          <span className="pilot-card__label">Mostrar aviso</span>
          <div className="form-field">
            <label className="form-field__label" htmlFor="pilot-warning-text">
              Texto del aviso (máx. 200)
            </label>
            <input
              id="pilot-warning-text"
              type="text"
              maxLength={200}
              value={warningText}
              placeholder="Quedan 10 minutos de sesión."
              onChange={(event) => setWarningText(event.target.value)}
              disabled={disabled}
            />
          </div>
          <div className="form-field">
            <label className="form-field__label" htmlFor="pilot-warning-seconds">
              Segundos en pantalla (1 a 120)
            </label>
            <input
              id="pilot-warning-seconds"
              type="number"
              min={1}
              max={120}
              step={1}
              value={warningSeconds}
              onChange={(event) => setWarningSeconds(Number(event.target.value))}
              disabled={disabled}
            />
          </div>
          <button type="submit" className="button" disabled={disabled}>
            Mostrar aviso
          </button>
        </form>
      </div>

      <p
        className={
          "pilot-card__feedback" + (feedbackTone === "error" ? " pilot-card__feedback--error" : "")
        }
        role="status"
        aria-live="polite"
      >
        {feedback}
      </p>
    </article>
  );
}
