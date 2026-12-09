import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  createReservation,
  fetchAvailability,
  fetchGames,
  fetchPricing,
  fetchProfiles,
  fetchSettings,
} from "../api";
import { useApi } from "../useApi";
import type {
  AvailabilityPayload,
  CreateReservationPayload,
  Game,
  PricingTier,
  ReservationRow,
  TeamPlayerInput,
} from "../types";
import { money } from "../format";
import { Modal } from "./Modal";
import { UserAutocomplete } from "./UserAutocomplete";

const DURATIONS = [1, 2, 3, 4, 5, 6];
const BOX_IDS = ["A1", "A2", "A3", "A4", "A5", "A6", "B1", "B2", "B3", "B4", "B5", "B6"];
const FALLBACK_TIERS: PricingTier[] = Array.from({ length: 6 }, (_, index) => ({
  player_count: index + 1,
  label: `Team ${index + 1}`,
  hourly_price_ars: 0,
  is_featured: 0,
}));

type TeamSlot = {
  kind: "registered" | "guest";
  username: string;
  guestName: string;
  guestPhone: string;
};

function createEmptySlot(): TeamSlot {
  return { kind: "registered", username: "", guestName: "", guestPhone: "" };
}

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
  const pricingState = useApi(fetchPricing, []);
  const gamesState = useApi(fetchGames, []);
  const profiles = profilesState.data ?? [];
  const settings = settingsState.data;
  const pricing = pricingState.data ?? [];
  const teamOptions = pricing.length > 0 ? pricing : FALLBACK_TIERS;
  const availableGames: Game[] = (gamesState.data?.games ?? []).filter(
    (game) => game.is_active === 1
  );

  const [teamSize, setTeamSize] = useState(2);
  const [organizer, setOrganizer] = useState("");
  const [slots, setSlots] = useState<TeamSlot[]>([createEmptySlot()]);
  const [formDate, setFormDate] = useState(date);
  const [startTime, setStartTime] = useState("10:00");
  const [duration, setDuration] = useState(1);
  const [selectedGameIds, setSelectedGameIds] = useState<string[]>([]);
  const [autoBoxes, setAutoBoxes] = useState(true);
  const [boxIds, setBoxIds] = useState<string[]>([]);
  const [paymentApproved, setPaymentApproved] = useState(false);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [availability, setAvailability] = useState<AvailabilityPayload | null>(null);
  const [availabilityError, setAvailabilityError] = useState<string | null>(null);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);

  useEffect(() => {
    setFormDate(date);
  }, [date]);

  useEffect(() => {
    setSlots((previous) => {
      const target = teamSize - 1;
      if (previous.length === target) return previous;
      const next = previous.slice(0, target);
      while (next.length < target) next.push(createEmptySlot());
      return next;
    });
    setBoxIds((previous) => previous.slice(0, teamSize));
  }, [teamSize]);

  // Refresh availability whenever the interval (date/start/duration) or the
  // requested team size changes. The endpoint caps the team by the PCs free for
  // the whole interval and suggests a contiguous-first allocation.
  useEffect(() => {
    let alive = true;
    setAvailabilityLoading(true);
    setAvailabilityError(null);
    fetchAvailability(formDate, startTime, duration, teamSize)
      .then((data) => {
        if (!alive) return;
        setAvailability(data);
        setAvailabilityLoading(false);
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setAvailability(null);
        setAvailabilityLoading(false);
        setAvailabilityError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      alive = false;
    };
  }, [formDate, startTime, duration, teamSize]);

  // Keep the chosen team size within the PCs actually free for the interval.
  useEffect(() => {
    if (!availability) return;
    const next = availability.maxTeamSize >= 1 ? availability.maxTeamSize : 1;
    if (next < teamSize) setTeamSize(next);
  }, [availability, teamSize]);

  // Drop manually selected PCs that stopped being free for the interval.
  useEffect(() => {
    if (!availability) return;
    const free = new Set(availability.freeBoxes.map((box) => box.id));
    setBoxIds((previous) => {
      const next = previous.filter((id) => free.has(id));
      return next.length === previous.length ? previous : next;
    });
  }, [availability]);

  const tier = useMemo(
    () => teamOptions.find((option) => option.player_count === teamSize) ?? null,
    [teamOptions, teamSize]
  );
  const totalEstimate = tier ? tier.hourly_price_ars * duration : null;
  const maxTeamSize = availability ? availability.maxTeamSize : teamOptions.length;

  const organizerExclude = useMemo(
    () =>
      slots
        .filter((slot) => slot.kind === "registered" && slot.username)
        .map((slot) => slot.username),
    [slots]
  );

  function registeredExclude(index: number) {
    return [
      organizer,
      ...slots
        .filter((slot, position) => position !== index && slot.kind === "registered")
        .map((slot) => slot.username),
    ].filter(Boolean);
  }

  function clearField(name: string) {
    setFields((previous) => {
      if (!previous[name]) return previous;
      const next = { ...previous };
      delete next[name];
      return next;
    });
  }

  function setOrganizerValue(username: string) {
    setOrganizer(username);
    clearField("organizer_username");
    clearField("team_players");
    clearField("player_usernames");
  }

  function setSlotAt(index: number, patch: Partial<TeamSlot>) {
    setSlots((previous) =>
      previous.map((slot, position) => (position === index ? { ...slot, ...patch } : slot))
    );
    clearField("team_players");
    clearField("player_usernames");
  }

  function setSlotKind(index: number, kind: TeamSlot["kind"]) {
    setSlotAt(index, { kind });
  }

  function toggleGame(gameId: string) {
    setSelectedGameIds((previous) =>
      previous.includes(gameId)
        ? previous.filter((value) => value !== gameId)
        : [...previous, gameId]
    );
    clearField("game_ids");
  }

  function toggleBox(boxId: string) {
    setBoxIds((previous) => {
      if (previous.includes(boxId)) return previous.filter((value) => value !== boxId);
      if (previous.length >= teamSize) return previous;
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

    if (availability && availability.maxTeamSize < teamSize) {
      setError("No hay PCs libres suficientes para ese horario y duración.");
      setFields({ team_size: "Elegí un equipo más chico o cambiá el horario." });
      return;
    }

    if (!organizer) {
      setError("Elegí un organizador.");
      setFields({ organizer_username: "Elegí un organizador." });
      return;
    }
    if (slots.length !== teamSize - 1) {
      setError(`Completá los ${teamSize} jugadores del equipo (incluido el organizador).`);
      setFields({ team_players: "Faltan jugadores en el equipo." });
      return;
    }

    const registeredNames: string[] = [];
    const teamPlayers: TeamPlayerInput[] = [];
    for (let index = 0; index < slots.length; index += 1) {
      const slot = slots[index];
      if (slot.kind === "guest") {
        const name = slot.guestName.trim();
        if (!name) {
          setError(`Completá el nombre del invitado de la celda ${index + 2}.`);
          setFields({ team_players: "Faltan nombres de invitados." });
          return;
        }
        teamPlayers.push({
          kind: "guest",
          name,
          ...(slot.guestPhone.trim() ? { phone: slot.guestPhone.trim() } : {}),
        });
        continue;
      }
      const username = slot.username.trim();
      if (!username) {
        setError(`Completá el jugador de la celda ${index + 2} o marcalo como invitado.`);
        setFields({ team_players: "Faltan jugadores registrados." });
        return;
      }
      registeredNames.push(username);
      teamPlayers.push({ kind: "registered", username });
    }

    const allRegistered = [organizer, ...registeredNames];
    const lowered = allRegistered.map((name) => name.toLowerCase());
    if (new Set(lowered).size !== lowered.length) {
      setError("Hay jugadores registrados repetidos en el equipo.");
      setFields({ team_players: "Un jugador registrado está repetido." });
      return;
    }
    const known = new Set(profiles.map((profile) => profile.username.toLowerCase()));
    if (lowered.some((name) => !known.has(name))) {
      setError("Todos los jugadores registrados deben ser perfiles existentes.");
      setFields({ team_players: "Hay un jugador registrado que no existe." });
      return;
    }
    if (!autoBoxes && boxIds.length !== teamSize) {
      setError(`Elegí exactamente ${teamSize} PC(s) o usá la asignación automática.`);
      return;
    }
    if (!autoBoxes && availability) {
      const free = new Set(availability.freeBoxes.map((box) => box.id));
      if (boxIds.some((id) => !free.has(id))) {
        setError("Elegiste PCs ocupadas o en mantenimiento para ese horario.");
        setFields({ box_ids: "Hay PCs no disponibles seleccionadas." });
        return;
      }
    }

    const payload: CreateReservationPayload = {
      date: formDate,
      start_time: startTime,
      duration_hours: Number(duration),
      organizer_username: organizer,
      team_players: teamPlayers,
      team_size: teamSize,
      game_ids: selectedGameIds,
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
      subtitle="Elegí el tamaño del equipo y asigná a cada jugador"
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
            disabled={
              submitting ||
              availabilityLoading ||
              (availability !== null && availability.maxTeamSize < teamSize)
            }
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
        {pricingState.error ? (
          <div className="callout callout--error">
            No se pudieron cargar las tarifas: {pricingState.error}
          </div>
        ) : null}
        {error ? <div className="callout callout--error">{error}</div> : null}

        <div className="form-grid">
          <label className="form-field">
            <span className="form-field__label">Tamaño del equipo</span>
            <select
              value={teamSize}
              onChange={(event) => setTeamSize(Number(event.target.value))}
            >
              {teamOptions.map((option) => {
                const unavailable = option.player_count > maxTeamSize;
                return (
                  <option
                    key={option.player_count}
                    value={option.player_count}
                    disabled={unavailable}
                  >
                    {option.label} · {money(option.hourly_price_ars)}/h
                    {unavailable ? " · sin PCs libres" : ""}
                  </option>
                );
              })}
            </select>
            {fields.team_size ? <span className="field-error">{fields.team_size}</span> : null}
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
          <legend>Juegos (opcional · el organizador elige por el grupo)</legend>
          <div className="game-picker">
            {availableGames.map((game) => {
              const index = selectedGameIds.indexOf(game.id);
              const selected = index >= 0;
              return (
                <label
                  key={game.id}
                  className={"game-option" + (selected ? " game-option--selected" : "")}
                >
                  <input
                    type="checkbox"
                    checked={selected}
                    onChange={() => toggleGame(game.id)}
                  />
                  <span className="game-option__title">{game.title}</span>
                  {index === 0 ? (
                    <span className="chip chip--accent chip--inline">Primario</span>
                  ) : null}
                  {index > 0 ? (
                    <span className="chip chip--muted chip--inline">{index + 1}</span>
                  ) : null}
                </label>
              );
            })}
          </div>
          {availableGames.length === 0 ? (
            <p className="form-hint">No hay juegos activos en el catálogo.</p>
          ) : null}
          <p className="form-hint">
            El primero seleccionado es el juego primario; se precargará en las PCs de la reserva.
          </p>
          {selectedGameIds.length > 0 ? (
            <button
              type="button"
              className="button button--sm"
              onClick={() => {
                setSelectedGameIds([]);
                clearField("game_ids");
              }}
            >
              Limpiar selección
            </button>
          ) : null}
          {fields.game_ids ? <span className="field-error">{fields.game_ids}</span> : null}
        </fieldset>

        <div className="callout availability-summary">
          {availabilityLoading ? (
            <span>Calculando PCs libres para el intervalo...</span>
          ) : availability ? (
            <>
              <span>
                PCs libres: <strong>{availability.freeCount}</strong> de {availability.totalBoxes}{" "}
                (A: {availability.perSide.A} / B: {availability.perSide.B}) · mayor bloque contiguo:{" "}
                {availability.bestRun} · máximo {availability.maxTeamSize} jugadores.
              </span>
              <span>Sugerencia: {availability.suggestedBoxes.join(", ") || "sin PCs libres"}</span>
            </>
          ) : (
            <span>{availabilityError ?? "Sin datos de disponibilidad."}</span>
          )}
        </div>
        {availability && !availability.contiguous && availability.warning ? (
          <div className="callout callout--warn">{availability.warning}</div>
        ) : null}

        <fieldset className="form-fieldset">
          <legend>
            Equipo ({teamSize} {teamSize === 1 ? "jugador" : "jugadores"} · el organizador
            cuenta)
          </legend>
          <div className="team-cells">
            <UserAutocomplete
              id="team-organizer"
              label="Celda 1 · Organizador (obligatorio)"
              value={organizer}
              profiles={profiles}
              exclude={organizerExclude}
              placeholder="Buscar organizador..."
              error={fields.organizer_username}
              onChange={setOrganizerValue}
            />
            {slots.map((slot, index) => (
              <div className="team-cell" key={index}>
                <div className="team-cell__header">
                  <span className="team-cell__label">
                    Celda {index + 2} · Jugador {index + 2}
                  </span>
                  <div
                    className="team-toggle"
                    role="group"
                    aria-label={`Tipo de jugador ${index + 2}`}
                  >
                    <button
                      type="button"
                      className={
                        "team-toggle__btn" + (slot.kind === "registered" ? " is-active" : "")
                      }
                      aria-pressed={slot.kind === "registered"}
                      onClick={() => setSlotKind(index, "registered")}
                    >
                      Registrado
                    </button>
                    <button
                      type="button"
                      className={"team-toggle__btn" + (slot.kind === "guest" ? " is-active" : "")}
                      aria-pressed={slot.kind === "guest"}
                      onClick={() => setSlotKind(index, "guest")}
                    >
                      Invitado
                    </button>
                  </div>
                </div>
                {slot.kind === "registered" ? (
                  <UserAutocomplete
                    id={`team-player-${index}`}
                    label="Nick registrado"
                    value={slot.username}
                    profiles={profiles}
                    exclude={registeredExclude(index)}
                    placeholder="Buscar jugador..."
                    onChange={(username) => setSlotAt(index, { username })}
                  />
                ) : (
                  <div className="team-guest">
                    <label className="form-field">
                      <span className="form-field__label">Nombre del invitado</span>
                      <input
                        value={slot.guestName}
                        maxLength={80}
                        placeholder="Ej. Pedro (sin cuenta)"
                        onChange={(event) => setSlotAt(index, { guestName: event.target.value })}
                      />
                    </label>
                    <label className="form-field">
                      <span className="form-field__label">Teléfono (opcional)</span>
                      <input
                        value={slot.guestPhone}
                        maxLength={40}
                        placeholder="Opcional"
                        onChange={(event) => setSlotAt(index, { guestPhone: event.target.value })}
                      />
                    </label>
                  </div>
                )}
              </div>
            ))}
          </div>
          {fields.team_players ? (
            <span className="field-error">{fields.team_players}</span>
          ) : null}
          {fields.player_usernames ? (
            <span className="field-error">{fields.player_usernames}</span>
          ) : null}
          {fields.team_size ? <span className="field-error">{fields.team_size}</span> : null}
        </fieldset>

        <div className="price-summary" aria-live="polite">
          <div>
            <span className="price-summary__label">Equipo</span>
            <strong>{tier ? tier.label : `Team ${teamSize}`}</strong>
          </div>
          <div>
            <span className="price-summary__label">Precio por hora</span>
            <strong>{tier ? `${money(tier.hourly_price_ars)}/h` : "-"}</strong>
          </div>
          <div>
            <span className="price-summary__label">Total estimado · {duration} h</span>
            <strong>{totalEstimate !== null ? money(totalEstimate) : "-"}</strong>
          </div>
        </div>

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
              {BOX_IDS.map((boxId) => {
                const free = availability
                  ? availability.freeBoxes.some((box) => box.id === boxId)
                  : true;
                const limitReached = !boxIds.includes(boxId) && boxIds.length >= teamSize;
                return (
                  <label
                    key={boxId}
                    className={"box-option" + (free ? "" : " box-option--disabled")}
                  >
                    <input
                      type="checkbox"
                      checked={boxIds.includes(boxId)}
                      disabled={!free || limitReached}
                      onChange={() => toggleBox(boxId)}
                    />
                    {boxId}
                  </label>
                );
              })}
            </div>
          ) : null}
          <p className="form-hint">
            {autoBoxes
              ? "El servidor elige PCs libres para todo el intervalo (mantenimiento y reservas incluidas)."
              : `Elegí ${teamSize} PC(s), una por jugador.`}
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