import { useEffect, useMemo, useRef, useState } from "react";
import type { Profile } from "../types";

export function UserAutocomplete({
  id,
  label,
  value,
  profiles,
  exclude,
  placeholder,
  error,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  profiles: Profile[];
  exclude?: string[];
  placeholder?: string;
  error?: string;
  onChange: (username: string) => void;
}) {
  const [text, setText] = useState(value);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setText(value);
  }, [value]);

  useEffect(() => {
    const handle = window.setTimeout(() => setDebouncedQuery(query), 150);
    return () => window.clearTimeout(handle);
  }, [query]);

  useEffect(() => {
    setHighlighted(0);
  }, [debouncedQuery, open]);


  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setText(value);
      }
    }
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open, value]);

  const excludeSet = useMemo(
    () => new Set((exclude ?? []).map((name) => name.toLowerCase())),
    [exclude]
  );

  const matches = useMemo(() => {
    const needle = debouncedQuery.trim().toLowerCase();
    return profiles
      .filter((profile) => {
        const username = profile.username.toLowerCase();
        if (username === value.toLowerCase()) return false;
        if (excludeSet.has(username)) return false;
        if (!needle) return true;
        return (
          username.includes(needle) || profile.full_name.toLowerCase().includes(needle)
        );
      })
      .slice(0, 8);
  }, [profiles, debouncedQuery, excludeSet, value]);

  const matchesLength = matches.length;

  const selectedProfile = useMemo(
    () =>
      profiles.find((profile) => profile.username.toLowerCase() === value.toLowerCase()) ??
      null,
    [profiles, value]
  );

  function commit(profile: Profile) {
    setText(profile.username);
    setQuery("");
    setOpen(false);
    onChange(profile.username);
  }

  function clear() {
    setText("");
    setQuery("");
    setOpen(false);
    onChange("");
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setQuery("");
        return;
      }
      setHighlighted((index) => Math.min(index + 1, Math.max(matchesLength - 1, 0)));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlighted((index) => Math.max(index - 1, 0));
      return;
    }
    if (event.key === "Enter" && open && matches[highlighted]) {
      event.preventDefault();
      commit(matches[highlighted]);
      return;
    }
    if (event.key === "Escape") {
      setOpen(false);
      setText(value);
    }
  }

  return (
    <div className="form-field autocomplete" ref={containerRef}>
      <span className="form-field__label">{label}</span>
      <div className="autocomplete__control">
        <input
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-listbox`}
          aria-autocomplete="list"
          autoComplete="off"
          value={text}
          placeholder={placeholder ?? "Buscá un usuario..."}
          onFocus={() => {
            setOpen(true);
            setQuery("");
          }}
          onChange={(event) => {
            setText(event.target.value);
            setQuery(event.target.value);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          aria-invalid={error ? true : undefined}
        />
        {text || value ? (
          <button
            type="button"
            className="autocomplete__clear"
            onClick={clear}
            aria-label={`Limpiar ${label}`}
          >
            ×
          </button>
        ) : null}
      </div>
      {open ? (
        matches.length > 0 ? (
          <ul className="autocomplete__list" role="listbox" id={`${id}-listbox`}>
            {matches.map((profile, index) => (
              <li key={profile.id} role="option" aria-selected={index === highlighted}>
                <button
                  type="button"
                  className={
                    "autocomplete__option" +
                    (index === highlighted ? " autocomplete__option--active" : "")
                  }
                  tabIndex={-1}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setHighlighted(index)}
                  onClick={() => commit(profile)}
                >
                  <span className="autocomplete__username">&#64;{profile.username}</span>
                  <span className="autocomplete__name">{profile.full_name}</span>
                  {profile.is_demo ? <span className="badge badge--demo">demo</span> : null}
                </button>
              </li>
            ))}
          </ul>
        ) : profiles.length > 0 ? (
          <span className="form-hint">Sin coincidencias.</span>
        ) : null
      ) : null}
      {selectedProfile ? (
        <span className="form-hint">
          Seleccionado: &#64;{selectedProfile.username}
          {selectedProfile.is_demo ? " · demo" : ""}
        </span>
      ) : null}
      {error ? <span className="field-error">{error}</span> : null}
    </div>
  );
}