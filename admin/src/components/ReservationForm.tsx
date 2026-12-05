import { useEffect, useMemo, useState } from "react";
import { ApiError, createReservation, fetchProfiles, fetchSettings } from "../api";
import { useApi } from "../useApi";
import type { CreateReservationPayload, ReservationRow } from "../types";
import { Modal } from "./Modal";

const DURATIONS = [1, 2, 3, 4, 5, 6];
const BOX_IDS = ["A1", "A2", "A3", "A4", "A5", "A6", "B1", "B2", "B3", "B4", "B5", "B6"];

export function ReservationForm({
  date,
  onClose,
  onCreated,
}: {
  date: string;
  onClose: () => void;
  onCreated: (row: ReservationRow) => void;
}) {
  const profilesState = useApi(fetchProfiles, []);
  const settingsState = useApi(fetchSettings, []);
  const profiles = profilesState.data ?? [];
  const settings = settingsState.data;

  const [organizer, setOrganizer] = useState("");
  const [playerNames, setPlayerNames] = useState<string[]>([]);
  const [formDate, setFormDate] = useState(date);
  const [startTime, setStartTime] = useState("10:00");
  const [duration, setDuration] = useState(1);
  const [autoBoxes, setAutoBoxes] = useState(true);
  const [boxIds, setBoxIds] = useState<string[]>([]);
  const [paymentApproved, setPaymentApproved] = useState(false);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!organizer && profiles.length > 0) setOrganizer(profiles[0].username);
  }, [organizer, profiles]);

  useEffect(() => {
    setFormDate(date);
  }, [date]);

  const playerCount = useMemo(() => {
    const names = new Set(playerNames.map((name) => name.toLowerCase()));
    if (organizer) names.add(organizer.toLowerCase());
    return names.size;
  }, [organizer, playerNames]);

  useEffect(() => {
    setBoxIds((previous) => previous.slice(0, playerCount));
  }, [playerCount]);

  function clearField(name: string) {
    setFields((previous) => {
      if (!previous[name]) return previous;
      const next = { ...previous };
      delete next[name];
      return next;
    });
  }

  function togglePlayer(username: string) {
    setPlayerNames((previous) =>
      previous.includes(username)
        ? previous.filter((value) => value !== username)
        : [...previous, username]
    );
    clearField("player_usernames");
  }

  function toggleBox(boxId: string) {
    setBoxIds((previous) => {
      if (previous.includes(boxId)) return previous.filter((value) => value !== boxId);
      if (previous.length >= playerCount) return previous;
      return [...previous, boxId];
    });
    clearField("box_ids");
  }

  function switchAutoBoxes(enabled: boolean) {
    setAutoBoxes(enabled);
    if (enabled) setBoxIds([]);
    clearField("box_ids");
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFields({});

    if (!organizer) {
      setError("Elegí un organizador.");
      return;
    }
    if (playerCount < 1 || playerCount > 6) {
      setError("La reserva debe tener entre 1 y 6 jugadores (incluido el organizador).");
      return;
    }
    if (!autoBoxes && boxIds.length !== playerCount) {
      setError(`Elegí exactamente ${playerCount} PC(s) o usá la asignación automática.`);
      return;
    }

    const payload: CreateReservationPayload = {
      date: formDate,
      start_time: startTime,
      duration_hours: Number(duration),
      organizer_username: organizer,
      player_usernames: playerNames,
      payment_approved: paymentApproved,
      ...(autoBoxes ? {} : { box_ids: boxIds }),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    };

    setSubmitting(true);
    try {
      const created = await createReservation(payload);
      onCreated(created);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
        setFields(caught.fields ?? {});
      } else {
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title="Nueva reserva local"
      subtitle="Escribe en la SQLite compartida (Option A)"
      onClose={onClose}
      className="modal--wide"
      footer={
        <div className="modal__actions">
          <span className="modal__hint">
            Las reservas del admin quedan con origen <strong>admin</strong>.
          </span>
          <button type="button" className="button" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button
            type="submit"
            form="reservation-form"
            className="button button--primary"
            disabled={submitting}
          >
            {submitting ? "Guardando..." : "Crear reserva"}
          </button>
        </div>
      }
    >
      <form id="reservation-form" className="form" onSubmit={submit}>
        {profilesState.error ? (
          <div className="callout callout--error">
            No se pudieron cargar los perfiles: {profilesState.error}
          </div>
        ) : null}
        {error ? <div className="callout callout--error">{error}</div> : null}

        <div className="form-grid">
          <label className="form-field">
            <span className="form-field__label">Organizador</span>
            <select
              value={organizer}
              onChange={(event) => {
                setOrganizer(event.target.value);
                clearField("organizer_username");
              }}
              required
            >
              <option value="" disabled>
                {profilesState.loading ? "Cargando perfiles..." : "Elegí un perfil"}
              </option>
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.username}>
                  &#64;{profile.username} · {profile.full_name}
                  {profile.is_demo ? " (demo)" : ""}
                </option>
              ))}
            </select>
            {fields.organizer_username ? (
              <span className="field-error">{fields.organizer_username}</span>
            ) : null}
          </label>

          <label className="form-field">
            <span className="form-field__label">Fecha</span>
            <input
              type="date"
              value={formDate}
              onChange={(event) => setFormDate(event.target.value)}
              required
            />
            {fields.date ? <span className="field-error">{fields.date}</span> : null}
          </label>

          <label className="form-field">
            <span className="form-field__label">Hora de inicio</span>
            <input
              type="time"
              value={startTime}
              step={settings ? settings.slot_duration_minutes * 60 : 3600}
              onChange={(event) => setStartTime(event.target.value)}
              required
            />
            {fields.start_time ? <span className="field-error">{fields.start_time}</span> : null}
          </label>

          <label className="form-field">
            <span className="form-field__label">Duración</span>
            <select
              value={duration}
              onChange={(event) => setDuration(Number(event.target.value))}
            >
              {DURATIONS.map((hours) => (
                <option key={hours} value={hours}>
                  {hours} {hours === 1 ? "hora" : "horas"}
                </option>
              ))}
            </select>
            {fields.duration_hours ? (
              <span className="field-error">{fields.duration_hours}</span>
            ) : null}
          </label>
        </div>

        <fieldset className="form-fieldset">
          <legend>
            Jugadores <span className="form-hint">({playerCount}/6 · el organizador cuenta)</span>
          </legend>
          <div className="player-grid">
            {profiles.map((profile) => {
              const selected = playerNames.includes(profile.username);
              const disabled = !selected && playerCount >= 6;
              return (
                <label
                  key={profile.id}
                  className={
                    "player-option" +
                    (selected ? " player-option--selected" : "") +
                    (disabled ? " player-option--disabled" : "")
                  }
                >
                  <input
                    type="checkbox"
                    checked={selected}
                    disabled={disabled}
                    onChange={() => togglePlayer(profile.username)}
                  />
                  <span className="player-option__name">&#64;{profile.username}</span>
                  <span className="player-option__meta">
                    {profile.full_name}
                    {profile.is_demo ? " · demo" : ""}
                  </span>
                </label>
              );
            })}
          </div>
          {fields.player_usernames ? (
            <span className="field-error">{fields.player_usernames}</span>
          ) : null}
        </fieldset>
        <fieldset className="form-fieldset">
          <legend>PCs</legend>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={autoBoxes}
              onChange={(event) => switchAutoBoxes(event.target.checked)}
            />
            Asignar automáticamente las PCs libres (recomendado)
          </label>
          {!autoBoxes ? (
            <div className="box-picker">
              {BOX_IDS.map((boxId) => (
                <label key={boxId} className="box-option">
                  <input
                    type="checkbox"
                    checked={boxIds.includes(boxId)}
                    disabled={!boxIds.includes(boxId) && boxIds.length >= playerCount}
                    onChange={() => toggleBox(boxId)}
                  />
                  {boxId}
                </label>
              ))}
            </div>
          ) : null}
          <p className="form-hint">
            {autoBoxes
              ? "El servidor elige PCs libres para todo el intervalo (mantenimiento y reservas incluidas)."
              : `Elegí ${playerCount} PC(s), una por jugador.`}
          </p>
          {fields.box_ids ? <span className="field-error">{fields.box_ids}</span> : null}
        </fieldset>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={paymentApproved}
            onChange={(event) => setPaymentApproved(event.target.checked)}
          />
          Pago aprobado (crea la reserva como reservada)
        </label>

        <label className="form-field">
          <span className="form-field__label">Notas (opcional)</span>
          <textarea
            rows={2}
            maxLength={500}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
          {fields.notes ? <span className="field-error">{fields.notes}</span> : null}
        </label>
        {settings ? (
          <p className="form-hint">
            Horario de atención: {settings.opening_time} - {settings.closing_time}. Turnos de{" "}
            {settings.slot_duration_minutes} min. Las reservas que cruzan medianoche escriben slots
            en ambos días.
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
