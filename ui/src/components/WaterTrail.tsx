import { useEffect, useRef } from "react";

import {
  TRAIL_MAX_LENGTH,
  appendTrailPoint,
  inkBlobs,
  trailColor,
  type TrailPoint,
} from "../glass/waterTrail";

/** Panels that read as water: the cursor leaves an ink trail over them. */
const WATER_ZONES = ".toolbar, .sidebar, .preview, .preview-drop";

interface WaterTrailProps {
  /** Hex colour of the trail (personalization). */
  color: string;
  /** Only the glass-clear theme has water panels. */
  enabled: boolean;
}

/**
 * Ink-in-water cursor trail drawn on a fixed canvas above the panels: a
 * diffusing plume of soft blobs along the last TRAIL_MAX_LENGTH px of the
 * cursor path. The frame is cleared and repainted from scratch every time, so
 * old ink never stacks up; it dissolves shortly after the cursor stops or
 * leaves the water.
 */
export function WaterTrail({ color, enabled }: WaterTrailProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const colorRef = useRef(color);
  colorRef.current = color;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null || !enabled) {
      return;
    }
    const ctx = canvas.getContext("2d");
    if (ctx === null) {
      return;
    }

    let points: TrailPoint[] = [];
    let frame = 0;
    let fadeFrame = 0;
    let fade = 1;
    let idleTimer = 0;

    const draw = (): void => {
      frame = 0;
      const width = window.innerWidth;
      const height = window.innerHeight;
      ctx.clearRect(0, 0, width, height);
      if (points.length === 0 || fade <= 0) {
        return;
      }
      const hex = colorRef.current;
      const blobs = inkBlobs(points, { maxLength: TRAIL_MAX_LENGTH });
      for (const blob of blobs) {
        const alpha = blob.alpha * fade;
        if (alpha <= 0.004) {
          continue;
        }
        // Soft radial falloff: dense pigment in the middle, dissolving edge.
        const paint = ctx.createRadialGradient(
          blob.x,
          blob.y,
          0,
          blob.x,
          blob.y,
          blob.radius,
        );
        paint.addColorStop(0, trailColor(hex, alpha));
        paint.addColorStop(0.6, trailColor(hex, alpha * 0.62));
        paint.addColorStop(1, trailColor(hex, 0));
        ctx.fillStyle = paint;
        ctx.beginPath();
        ctx.arc(blob.x, blob.y, blob.radius, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const schedule = (): void => {
      if (frame === 0) {
        frame = requestAnimationFrame(draw);
      }
    };

    const stopFade = (): void => {
      if (fadeFrame !== 0) {
        cancelAnimationFrame(fadeFrame);
        fadeFrame = 0;
      }
    };

    const startFade = (): void => {
      if (points.length === 0 || fadeFrame !== 0) {
        return;
      }
      const step = (): void => {
        fade -= 0.055;
        if (fade <= 0) {
          fade = 0;
          fadeFrame = 0;
          points = [];
          schedule();
          return;
        }
        draw();
        fadeFrame = requestAnimationFrame(step);
      };
      fadeFrame = requestAnimationFrame(step);
    };

    const armIdleFade = (): void => {
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(startFade, 420);
    };

    const resize = (): void => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      schedule();
    };

    const onPointerMove = (event: PointerEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      const zone = target?.closest(WATER_ZONES) ?? null;
      if (zone === null) {
        startFade();
        return;
      }
      stopFade();
      fade = 1;
      points = appendTrailPoint(points, { x: event.clientX, y: event.clientY }, TRAIL_MAX_LENGTH);
      armIdleFade();
      schedule();
    };

    const onPointerDown = (): void => startFade();
    const onLeave = (): void => startFade();

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      window.clearTimeout(idleTimer);
      stopFade();
      if (frame !== 0) {
        cancelAnimationFrame(frame);
      }
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, [enabled]);

  if (!enabled) {
    return null;
  }
  return <canvas ref={canvasRef} className="water-trail" aria-hidden="true" />;
}
