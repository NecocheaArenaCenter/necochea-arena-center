import { useState } from "react";
import { ApiError, createGame, updateGame } from "../api";
import type { Game, GameInput, Platform } from "../types";
import { Modal } from "./Modal";

const LEARNING_CURVES = ["Baja", "Media", "Alta", "Muy alta", "Variable"];

function splitList(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function GameFormModal({
  game,
  platforms,
  defaultPlatformId,
  onClose,
  onSaved,
}: {
  game?: Game | null;
  platforms: Platform[];
  defaultPlatformId?: string | null;
  onClose: () => void;
  onSaved: (game: Game) => void;
}) {
  const editing = Boolean(game);
  const [title, setTitle] = useState(game?.title ?? "");
  const [tagline, setTagline] = useState(game?.tagline ?? "");
  const [genre, setGenre] = useState(game?.genre ?? "");
  const [subgenre, setSubgenre] = useState(game?.subgenre ?? "");
  const [duration, setDuration] = useState(game?.average_match_duration ?? "");
  const [learningCurve, setLearningCurve] = useState(game?.learning_curve ?? "Media");
  const [official, setOfficial] = useState((game?.official_tournaments ?? 0) === 1);
  const [imagePath, setImagePath] = useState(game?.image_path ?? "/images/games/placeholder.svg");
  const [accessNote, setAccessNote] = useState(game?.access_note ?? "");
  const [isActive, setIsActive] = useState((game?.is_active ?? 1) === 1);
  const [isFeatured, setIsFeatured] = useState((game?.is_featured ?? 0) === 1);
  const [position, setPosition] = useState(game ? String(game.position) : "");
  const [platformIds, setPlatformIds] = useState<string[]>(
    game?.platform_ids ?? (defaultPlatformId ? [defaultPlatformId] : [])
  );
  const [formats, setFormats] = useState((game?.formats ?? []).join(", "));
  const [perspectives, setPerspectives] = useState((game?.perspectives ?? []).join(", "));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  function clearField(name: string) {
    setFields((previous) => {
      if (!previous[name]) return previous;
      const next = { ...previous };
      delete next[name];
      return next;
    });
  }

  function togglePlatform(id: string) {
    setPlatformIds((previous) =>
      previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id]
    );
    clearField("platform_ids");
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFields({});
    if (platformIds.length === 0) {
      setError("Elegí al menos una plataforma.");
      setFields({ platform_ids: "Elegí al menos una plataforma." });
      return;
    }
    setSubmitting(true);
    try {
      const payload: GameInput = {
        title: title.trim(),
        tagline: tagline.trim(),
        genre: genre.trim(),
        subgenre: subgenre.trim(),
        average_match_duration: duration.trim(),
        learning_curve: learningCurve,
        official_tournaments: official ? 1 : 0,
        access_note: accessNote.trim(),
        image_path: imagePath.trim(),
        is_active: isActive ? 1 : 0,
        is_featured: isFeatured ? 1 : 0,
        platform_ids: platformIds,
        formats: splitList(formats),
        perspectives: splitList(perspectives),
        ...(position.trim() === "" ? {} : { position: Number(position) }),
      };
      const saved = game ? await updateGame(game.id, payload) : await createGame(payload);
      onSaved(saved);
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
      title={editing ? "Editar juego" : "Agregar juego"}
      subtitle="El juego aparece en el sitio público cuando está activo"
      onClose={onClose}
      className="modal--wide"
      footer={
        <div className="modal__actions">
          <button type="button" className="button" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button
            type="submit"
            form="game-form"
            className="button button--primary"
            disabled={submitting}
          >
            {submitting ? "Guardando..." : editing ? "Guardar cambios" : "Agregar juego"}
          </button>
        </div>
      }
    >
      <form id="game-form" className="form" onSubmit={submit}>
        {error ? <div className="callout callout--error">{error}</div> : null}

        <div className="form-grid">
          <label className="form-field">
            <span className="form-field__label">Título</span>
            <input
              value={title}
              maxLength={120}
              required
              onChange={(event) => {
                setTitle(event.target.value);
                clearField("title");
              }}
            />
            {fields.title ? <span className="field-error">{fields.title}</span> : null}
          </label>
          <label className="form-field">
            <span className="form-field__label">Eslogan</span>
            <input value={tagline} maxLength={160} onChange={(event) => setTagline(event.target.value)} />
          </label>
          <label className="form-field">
            <span className="form-field__label">Género</span>
            <input
              value={genre}
              maxLength={60}
              required
              onChange={(event) => {
                setGenre(event.target.value);
                clearField("genre");
              }}
            />
            {fields.genre ? <span className="field-error">{fields.genre}</span> : null}
          </label>
          <label className="form-field">
            <span className="form-field__label">Subgénero</span>
            <input value={subgenre} maxLength={60} onChange={(event) => setSubgenre(event.target.value)} />
          </label>
          <label className="form-field">
            <span className="form-field__label">Duración promedio</span>
            <input
              value={duration}
              maxLength={40}
              placeholder="Ej. 30-45 min"
              onChange={(event) => setDuration(event.target.value)}
            />
          </label>
          <label className="form-field">
            <span className="form-field__label">Curva de aprendizaje</span>
            <select value={learningCurve} onChange={(event) => setLearningCurve(event.target.value)}>
              {LEARNING_CURVES.map((curve) => (
                <option key={curve} value={curve}>
                  {curve}
                </option>
              ))}
            </select>
            {fields.learning_curve ? (
              <span className="field-error">{fields.learning_curve}</span>
            ) : null}
          </label>
          <label className="form-field">
            <span className="form-field__label">Ruta de imagen</span>
            <input
              value={imagePath}
              maxLength={300}
              placeholder="/images/games/juego.png"
              onChange={(event) => setImagePath(event.target.value)}
            />
            {fields.image_path ? <span className="field-error">{fields.image_path}</span> : null}
          </label>
          <label className="form-field">
            <span className="form-field__label">Posición</span>
            <input
              type="number"
              min={0}
              value={position}
              onChange={(event) => setPosition(event.target.value)}
            />
            {fields.position ? <span className="field-error">{fields.position}</span> : null}
          </label>
        </div>

        <fieldset className="form-fieldset">
          <legend>Plataformas</legend>
          <div className="form-checkbox-grid">
            {platforms.map((platform) => (
              <label key={platform.id} className="checkbox-row">
                <input
                  type="checkbox"
                  checked={platformIds.includes(platform.id)}
                  onChange={() => togglePlatform(platform.id)}
                />
                {platform.name}
              </label>
            ))}
          </div>
          {fields.platform_ids ? (
            <span className="field-error">{fields.platform_ids}</span>
          ) : null}
        </fieldset>

        <div className="form-grid">
          <label className="form-field">
            <span className="form-field__label">Formatos (separados por coma)</span>
            <input
              value={formats}
              placeholder="1v1, 2v2, 5v5"
              onChange={(event) => setFormats(event.target.value)}
            />
            {fields.formats ? <span className="field-error">{fields.formats}</span> : null}
          </label>
          <label className="form-field">
            <span className="form-field__label">Perspectivas (separadas por coma)</span>
            <input
              value={perspectives}
              placeholder="Primera persona, Tercera persona"
              onChange={(event) => setPerspectives(event.target.value)}
            />
            {fields.perspectives ? (
              <span className="field-error">{fields.perspectives}</span>
            ) : null}
          </label>
        </div>

        <label className="form-field">
          <span className="form-field__label">Nota de acceso (opcional)</span>
          <textarea
            rows={2}
            maxLength={300}
            value={accessNote}
            onChange={(event) => setAccessNote(event.target.value)}
          />
          {fields.access_note ? <span className="field-error">{fields.access_note}</span> : null}
        </label>

        <div className="form-grid">
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(event) => setIsActive(event.target.checked)}
            />
            Activo en el sitio
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={isFeatured}
              onChange={(event) => setIsFeatured(event.target.checked)}
            />
            Destacado
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={official}
              onChange={(event) => setOfficial(event.target.checked)}
            />
            Torneos oficiales
          </label>
        </div>
      </form>
    </Modal>
  );
}
