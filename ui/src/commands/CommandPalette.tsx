import { useEffect, useMemo, useState, type KeyboardEvent } from "react";

import { search } from "./registry";

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

const MAX_RESULTS = 8;

/** Ctrl+K overlay: fuzzy search over the command registry. */
export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const results = useMemo(() => search(query).slice(0, MAX_RESULTS), [query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
    }
  }, [open]);

  if (!open) {
    return null;
  }

  function commit(index: number): void {
    const command = results[index];
    if (command === undefined) {
      return;
    }
    onClose();
    command.run();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => Math.min(results.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      commit(active);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  }

  return (
    <div className="palette" onKeyDown={onKeyDown}>
      <input
        className="palette__input"
        autoFocus
        placeholder="Команда…"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
      />
      <ul className="palette__list">
        {results.map((command, index) => (
          <li
            key={command.id}
            className={index === active ? "palette__item active" : "palette__item"}
            data-tip={command.id}
            onMouseDown={(event) => {
              event.preventDefault();
              commit(index);
            }}
          >
            {command.title}
          </li>
        ))}
      </ul>
    </div>
  );
}
