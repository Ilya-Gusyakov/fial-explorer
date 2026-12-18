import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { placeMenu, type MenuItem } from "../menu/menu";

interface ContextMenuProps {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target.isContentEditable
  );
}

/**
 * App-styled context menu: a glass panel using the same tokens as the palette.
 * The menu model comes from menu/menu.ts; this component positions it at the
 * cursor (flipping inside the viewport), renders it and handles navigation.
 * It renders into document.body so the app's rounded, clipped root cannot
 * clip it.
 */
export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const activeRef = useRef(-1);

  function activate(index: number): void {
    activeRef.current = index;
    setActiveIndex(index);
  }

  // Measure after the first paint, then clamp/flip inside the viewport.
  useLayoutEffect(() => {
    const rect = menuRef.current?.getBoundingClientRect();
    if (rect === undefined) {
      return;
    }
    setPos(placeMenu(x, y, rect.width, rect.height, window.innerWidth, window.innerHeight));
  }, [x, y]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current !== null && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      // Inside a text field the arrows move the caret, not the highlight.
      if (isEditableTarget(event.target)) {
        return;
      }
      const actionIndexes = items
        .map((item, index) => (item.kind === "action" && !item.disabled ? index : -1))
        .filter((index) => index >= 0);
      if (actionIndexes.length === 0) {
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        const current = actionIndexes.indexOf(activeRef.current);
        const nextIndex =
          current < 0
            ? step > 0
              ? 0
              : actionIndexes.length - 1
            : (current + step + actionIndexes.length) % actionIndexes.length;
        const next = actionIndexes[nextIndex];
        if (next !== undefined) {
          activate(next);
        }
      } else if (event.key === "Enter") {
        const item = items[activeRef.current];
        if (item !== undefined && item.kind === "action" && !item.disabled) {
          event.preventDefault();
          onClose();
          item.run();
        }
      }
    };
    const onDismiss = () => onClose();
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onDismiss);
    window.addEventListener("resize", onDismiss);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onDismiss);
      window.removeEventListener("resize", onDismiss);
    };
  }, [items, onClose]);

  const left = pos?.x ?? x;
  const top = pos?.y ?? y;

  return createPortal(
    <div
      ref={menuRef}
      className="ctx-menu"
      role="menu"
      style={{ left, top, visibility: pos === null ? "hidden" : "visible" }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {items.map((item, index) =>
        item.kind === "separator" ? (
          <div key={`sep-${index}`} className="ctx-menu__sep" role="separator" />
        ) : (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            className={
              (item.danger ? "ctx-menu__item ctx-menu__item--danger" : "ctx-menu__item") +
              (index === activeIndex ? " active" : "")
            }
            onMouseEnter={() => activate(index)}
            onClick={() => {
              onClose();
              item.run();
            }}
          >
            <span className="ctx-menu__label">{item.label}</span>
            {item.hint !== undefined && (
              <span className="ctx-menu__hint">{item.hint}</span>
            )}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}
