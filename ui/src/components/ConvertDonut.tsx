import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { clearDragPayload, getDragPayload } from "../dnd/drag";
import {
  DONUT_ITEM_RADIUS,
  donutCenter,
  sliceAt,
  sliceCenter,
  type Point,
} from "../dnd/donut";
import { convertTargets } from "../fs/api";

interface ConvertDonutProps {
  /** Alt-drop on a format slice: convert `paths` into `target`. */
  onConvert: (paths: string[], target: string) => void;
}

interface DonutState {
  paths: string[];
  /** Target format ids in slice order; null while they are resolved. */
  targets: string[] | null;
  center: Point;
  hover: number;
}

function keyOf(paths: string[]): string {
  return paths.join("\u0000");
}

function labelOf(id: string): string {
  return id.toUpperCase();
}

/**
 * Filee-style conversion donut. While files are dragged inside the app with
 * Alt held, a ring of target formats opens at the cursor (clamped to the
 * viewport); dropping on a slice converts the dragged files, dropping
 * anywhere else cancels. The drop is consumed in the capture phase so the
 * regular folder / tab / sidebar transfer handlers underneath never fire
 * during an Alt drag, and the overlay is click-through (`pointer-events:
 * none`): hit-testing is done from coordinates by `sliceAt`.
 */
export function ConvertDonut({ onConvert }: ConvertDonutProps) {
  const [donut, setDonut] = useState<DonutState | null>(null);
  const onConvertRef = useRef(onConvert);
  onConvertRef.current = onConvert;

  useEffect(() => {
    // Authoritative mirror of the donut state for the window listeners; the
    // React state exists only to render it.
    let active: DonutState | null = null;
    let lastPos: Point | null = null;
    const cache = new Map<string, string[]>();
    const pending = new Set<string>();

    const show = (next: DonutState | null): void => {
      active = next;
      setDonut(next);
    };

    const close = (): void => {
      if (active !== null) {
        show(null);
      }
    };

    const requestTargets = (paths: string[]): void => {
      const key = keyOf(paths);
      if (cache.has(key) || pending.has(key)) {
        return;
      }
      pending.add(key);
      convertTargets(paths)
        .then((targets) => {
          cache.set(key, targets);
        })
        .catch((error: unknown) => {
          console.error("fx_convert_targets failed", error);
          cache.set(key, []);
        })
        .finally(() => {
          pending.delete(key);
          if (
            active !== null &&
            keyOf(active.paths) === key &&
            active.targets === null
          ) {
            show({ ...active, targets: cache.get(key) ?? [], hover: -1 });
          }
        });
    };

    const openAt = (paths: string[], x: number, y: number): void => {
      requestTargets(paths);
      const key = keyOf(paths);
      if (active !== null && keyOf(active.paths) === key) {
        // The ring stays parked where it opened; the pointer travels from
        // the hub out to a slice, so later dragovers only move the highlight.
        const hover =
          active.targets === null
            ? -1
            : sliceAt(x, y, active.center, active.targets.length);
        if (hover !== active.hover) {
          show({ ...active, hover });
        }
        return;
      }
      const center = donutCenter(x, y, window.innerWidth, window.innerHeight);
      const targets = cache.get(key) ?? null;
      const hover =
        targets === null ? -1 : sliceAt(x, y, center, targets.length);
      show({ paths, targets, center, hover });
    };

    const onDragStart = (event: DragEvent): void => {
      // A new drag begins: forget the previous drag's target lists. The row's
      // React handler has already published the new payload before this
      // bubble-phase listener runs.
      cache.clear();
      pending.clear();
      if (event.clientX !== 0 || event.clientY !== 0) {
        lastPos = { x: event.clientX, y: event.clientY };
      }
    };

    const onDrag = (event: DragEvent): void => {
      if (event.clientX !== 0 || event.clientY !== 0) {
        lastPos = { x: event.clientX, y: event.clientY };
      }
      const payload = getDragPayload();
      if (payload !== null && event.altKey && lastPos !== null) {
        openAt(payload.paths, lastPos.x, lastPos.y);
      }
    };

    const onDragOver = (event: DragEvent): void => {
      const payload = getDragPayload();
      if (payload === null) {
        return;
      }
      lastPos = { x: event.clientX, y: event.clientY };
      if (!event.altKey) {
        // Plain drag: hide the donut and let the regular drop targets run.
        close();
        return;
      }
      event.preventDefault();
      if (event.dataTransfer !== null) {
        event.dataTransfer.dropEffect = "copy";
      }
      // Capture phase: folder rows, tabs and the sidebar must not highlight
      // or spring-open while the conversion donut is up.
      event.stopPropagation();
      openAt(payload.paths, event.clientX, event.clientY);
    };

    const onDrop = (event: DragEvent): void => {
      const payload = getDragPayload();
      if (payload === null) {
        return;
      }
      if (!event.altKey && active === null) {
        return;
      }
      // An Alt-drag drop belongs to the donut: it either picks a slice or
      // cancels, never moves files into whatever folder happens to be under
      // the cursor.
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      const current = active;
      let target: string | null = null;
      if (
        event.altKey &&
        current !== null &&
        keyOf(current.paths) === keyOf(payload.paths) &&
        current.targets !== null
      ) {
        const index = sliceAt(
          event.clientX,
          event.clientY,
          current.center,
          current.targets.length,
        );
        target = current.targets[index] ?? null;
      }
      close();
      clearDragPayload();
      if (target !== null) {
        onConvertRef.current(payload.paths, target);
      }
    };

    const onDragEnd = (): void => {
      lastPos = null;
      close();
    };

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Alt") {
        return;
      }
      const payload = getDragPayload();
      if (payload !== null && lastPos !== null) {
        openAt(payload.paths, lastPos.x, lastPos.y);
      }
    };

    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.key === "Alt") {
        close();
      }
    };

    const onBlur = (): void => {
      close();
    };

    window.addEventListener("dragstart", onDragStart);
    window.addEventListener("drag", onDrag);
    window.addEventListener("dragover", onDragOver, true);
    window.addEventListener("drop", onDrop, true);
    window.addEventListener("dragend", onDragEnd);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("dragstart", onDragStart);
      window.removeEventListener("drag", onDrag);
      window.removeEventListener("dragover", onDragOver, true);
      window.removeEventListener("drop", onDrop, true);
      window.removeEventListener("dragend", onDragEnd);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  if (donut === null) {
    return null;
  }
  const { paths, targets, center, hover } = donut;
  const count = paths.length;
  const fontSize =
    targets !== null && targets.length > 8 ? 10.5 : targets !== null && targets.length > 6 ? 11.5 : 12.5;
  const centerText =
    targets === null
      ? "…"
      : targets.length === 0
        ? ""
        : hover >= 0 && targets[hover] !== undefined
          ? `→ ${labelOf(targets[hover])}`
          : count > 1
            ? `${count} →`
            : "→";

  return createPortal(
    <div
      className="convert-donut"
      style={{ left: center.x, top: center.y }}
      aria-hidden="true"
    >
      {centerText === "" ? null : (
        <div className="convert-donut__center">{centerText}</div>
      )}
      {targets !== null && targets.length === 0 ? (
        <div className="convert-donut__note">Нет общих форматов</div>
      ) : null}
      {targets !== null &&
        targets.map((id, index) => {
          const point = sliceCenter(index, targets.length, center);
          return (
            <div
              key={id}
              className={
                index === hover
                  ? "convert-donut__item active"
                  : "convert-donut__item"
              }
              style={{
                left: point.x - center.x - DONUT_ITEM_RADIUS,
                top: point.y - center.y - DONUT_ITEM_RADIUS,
                width: DONUT_ITEM_RADIUS * 2,
                height: DONUT_ITEM_RADIUS * 2,
                fontSize,
                animationDelay: `${index * 22}ms`,
              }}
            >
              {labelOf(id)}
            </div>
          );
        })}
    </div>,
    document.body,
  );
}
