import { useEffect, useState } from "react";

interface TipState {
  text: string;
  x: number;
  y: number;
  above: boolean;
}

/** Delay before a hint appears — long enough not to fire on accidental sweeps. */
const SHOW_DELAY_MS = 350;
/** Gap between the element and the tooltip. */
const OFFSET = 8;
/** Half of the tooltip max width, used to keep it inside the viewport. */
const EDGE_PAD = 160;

/**
 * One global tooltip layer for elements carrying `data-tip="…"`.
 *
 * Native `title` hints look foreign inside the glass UI (system font, long
 * delay, OS styling), so the app draws its own: a small frosted pill above
 * the hovered element (flipped below when there is no room above), clamped to
 * the viewport, without intercepting pointer events.
 */
export function TooltipLayer() {
  const [tip, setTip] = useState<TipState | null>(null);

  useEffect(() => {
    let timer: number | null = null;
    let current: HTMLElement | null = null;

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const hide = () => {
      clearTimer();
      current = null;
      setTip(null);
    };

    const show = (el: HTMLElement) => {
      const text = el.getAttribute("data-tip");
      if (text === null || text === "") {
        return;
      }
      const rect = el.getBoundingClientRect();
      const above = rect.top > 44;
      const rawX = rect.left + rect.width / 2;
      const x = Math.min(Math.max(rawX, EDGE_PAD), window.innerWidth - EDGE_PAD);
      const y = above ? rect.top - OFFSET : rect.bottom + OFFSET;
      setTip({ text, x, y, above });
    };

    const onOver = (event: MouseEvent) => {
      const target = event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-tip]")
        : null;
      if (target === current) {
        return;
      }
      clearTimer();
      current = target;
      setTip(null);
      if (target !== null) {
        timer = window.setTimeout(() => {
          timer = null;
          show(target);
        }, SHOW_DELAY_MS);
      }
    };

    const onOut = (event: MouseEvent) => {
      const from = event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-tip]")
        : null;
      if (from !== null && from === current) {
        hide();
      }
    };

    // Keyboard focus on a data-tip element gets the same hint immediately.
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-tip]")
        : null;
      if (target !== null && target !== current) {
        clearTimer();
        current = target;
        show(target);
      }
    };

    const onFocusOut = () => {
      if (current !== null) {
        hide();
      }
    };

    document.addEventListener("mouseover", onOver);
    document.addEventListener("mouseout", onOut);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    window.addEventListener("blur", hide);
    return () => {
      hide();
      document.removeEventListener("mouseover", onOver);
      document.removeEventListener("mouseout", onOut);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
      window.removeEventListener("blur", hide);
    };
  }, []);

  if (tip === null) {
    return null;
  }
  return (
    <div
      className={tip.above ? "tip" : "tip tip--below"}
      style={{ left: tip.x, top: tip.y }}
      role="tooltip"
    >
      {tip.text}
    </div>
  );
}
