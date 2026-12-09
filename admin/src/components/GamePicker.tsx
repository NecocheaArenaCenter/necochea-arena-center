import type { Game } from "../types";
import { addGame, removeGame, setPrimaryGame } from "../game-picker-logic";

export type PickerGame = Pick<Game, "id" | "title" | "is_active" | "platforms">;

/**
 * Shared reservation game picker (F26).
 *
 * A duration-style primary select labelled "¿A qué van a jugar?" chooses the
 * primary game (position 0). An optional second select appends additional games
 * as compact removable chips. The primary chip carries a "Primario" badge;
 * removing it promotes the next chip. Archived games are never offered but a
 * previously selected one stays visible so callers can render/clear it.
 */
export function GamePicker({
  games,
  value,
  onChange,
  idPrefix = "game-picker",
}: {
  games: readonly PickerGame[];
  value: readonly string[];
  onChange: (ids: string[]) => void;
  idPrefix?: string;
}) {
  const selectable = games.filter((game) => game.is_active !== 0);
  const allById = new Map(games.map((game) => [game.id, game]));
  const selected = new Set(value);
  const available = selectable.filter((game) => !selected.has(game.id));

  function optionGroups(list: readonly PickerGame[]) {
    const hasPlatforms = list.some((game) => (game.platforms?.length ?? 0) > 0);
    if (!hasPlatforms) {
      return (
        <>
          {list.map((game) => (
            <option key={game.id} value={game.id}>
              {game.title}
            </option>
          ))}
        </>
      );
    }
    const groups = new Map<string, PickerGame[]>();
    for (const game of list) {
      const platform = game.platforms?.[0] ?? "Otros";
      const bucket = groups.get(platform);
      if (bucket) bucket.push(game);
      else groups.set(platform, [game]);
    }
    return (
      <>
        {Array.from(groups.entries()).map(([platform, group]) => (
          <optgroup key={platform} label={platform}>
            {group.map((game) => (
              <option key={game.id} value={game.id}>
                {game.title}
              </option>
            ))}
          </optgroup>
        ))}
      </>
    );
  }

  const primaryId = value[0] ?? "";
  const primaryMissing = primaryId !== "" && !allById.has(primaryId);

  return (
    <div className="game-picker">
      <div className="game-picker__grid">
        <label className="form-field" htmlFor={idPrefix + "-primary"}>
          <span className="form-field__label">¿A qué van a jugar?</span>
          <select
            id={idPrefix + "-primary"}
            value={primaryId}
            onChange={(event) => onChange(setPrimaryGame(value, event.target.value || null))}
          >
            <option value="">- Sin juego -</option>
            {primaryMissing ? (
              <option value={primaryId} disabled>
                {primaryId} (archivado)
              </option>
            ) : null}
            {optionGroups(selectable)}
          </select>
        </label>

        <label className="form-field" htmlFor={idPrefix + "-additional"}>
          <span className="form-field__label">¿Van a jugar otro juego? (opcional)</span>
          <select
            id={idPrefix + "-additional"}
            value=""
            onChange={(event) => onChange(addGame(value, event.target.value))}
            disabled={available.length === 0}
          >
            <option value="">
              {available.length === 0 ? "- Ya están todos elegidos -" : "- Agregar otro juego -"}
            </option>
            {optionGroups(available)}
          </select>
        </label>
      </div>

      {value.length > 0 ? (
        <div className="game-picker__chips">
          {value.map((id, index) => {
            const game = allById.get(id);
            const title = game?.title ?? id;
            return (
              <span
                key={id}
                className={"game-chip" + (index === 0 ? " game-chip--primary" : "")}
              >
                <span className="game-chip__title">{title}</span>
                {index === 0 ? <span className="chip chip--accent">Primario</span> : null}
                <button
                  type="button"
                  className="game-chip__remove"
                  aria-label={"Quitar " + title}
                  onClick={() => onChange(removeGame(value, id))}
                >
                  {"\u00d7"}
                </button>
              </span>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}