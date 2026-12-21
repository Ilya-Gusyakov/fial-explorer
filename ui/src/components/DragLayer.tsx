// Overlay of the drag controller: drop-zone frame, cursor ghost, action hint
// and the Alt-drag conversion ring. Rendered into <body> with pointer-events
// disabled so hit-testing stays on the real UI underneath.
import { createPortal } from "react-dom";

import { useDragView } from "../dnd/dragController";
import { DONUT_ITEM_RADIUS, sliceCenter } from "../dnd/donut";

function labelOf(id: string): string {
  return id.toUpperCase();
}

export function DragLayer() {
  const view = useDragView();
  if (
    view.box === null &&
    view.ghost === null &&
    view.hint === null &&
    view.donut === null
  ) {
    return null;
  }
  const donut = view.donut;
  const fontSize =
    donut !== null && donut.targets !== null && donut.targets.length > 8
      ? 10.5
      : donut !== null && donut.targets !== null && donut.targets.length > 6
        ? 11.5
        : 12.5;
  const centerText =
    donut === null
      ? ""
      : donut.targets === null
        ? "…"
        : donut.targets.length === 0
          ? ""
          : donut.hover >= 0 && donut.targets[donut.hover] !== undefined
            ? `→ ${labelOf(donut.targets[donut.hover] as string)}`
            : donut.paths.length > 1
              ? `${donut.paths.length} →`
              : "→";

  return createPortal(
    <div className="drag-layer" aria-hidden="true">
      {view.box !== null && (
        <div
          className="drag-overlay-box"
          style={{
            left: view.box.left,
            top: view.box.top,
            width: view.box.width,
            height: view.box.height,
          }}
        />
      )}
      {view.ghost !== null && (
        <div
          className="drag-ghost"
          style={{
            transform: `translate(${view.ghost.x + 14}px, ${view.ghost.y + 12}px)`,
          }}
        >
          <span className="drag-ghost__icon">
            <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M2.5 4.5h4l1.2 1.4h5.8v5.8c0 .7-.6 1.3-1.3 1.3H3.8c-.7 0-1.3-.6-1.3-1.3V4.5Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <span className="drag-ghost__title">{view.ghost.title}</span>
          {view.ghost.count > 1 && (
            <span className="drag-ghost__count">{view.ghost.count}</span>
          )}
        </div>
      )}
      {view.hint !== null && view.cursor !== null && (
        <div
          className="drag-hint"
          style={{
            transform: `translate(${view.cursor.x + 14}px, ${
              view.cursor.y + (view.external ? 18 : 44)
            }px)`,
          }}
        >
          {view.hint}
        </div>
      )}
      {donut !== null && (
        <div
          className="convert-donut"
          style={{ left: donut.center.x, top: donut.center.y }}
        >
          {centerText === "" ? null : (
            <div className="convert-donut__center">{centerText}</div>
          )}
          {donut.targets !== null && donut.targets.length === 0 ? (
            <div className="convert-donut__note">
              Нет общих форматов для конвертации
            </div>
          ) : null}
          {donut.targets !== null &&
            donut.targets.map((id, index) => {
              const point = sliceCenter(index, donut.targets?.length ?? 0, donut.center);
              return (
                <div
                  key={id}
                  className={
                    index === donut.hover
                      ? "convert-donut__item active"
                      : "convert-donut__item"
                  }
                  style={{
                    left: point.x - donut.center.x - DONUT_ITEM_RADIUS,
                    top: point.y - donut.center.y - DONUT_ITEM_RADIUS,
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
        </div>
      )}
    </div>,
    document.body,
  );
}
