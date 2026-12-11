// Right-hand preview panel: images render inline, text/code is read from the
// backend (256 KiB cap, bigger files are truncated), anything else gets a stub.
//
// File operations are out of scope here (Task 11).

import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

import { readPreview, type Entry } from "../fs/api";
import { previewKind } from "../preview/kind";

/** Must match `PREVIEW_MAX_BYTES` on the Rust side. */
export const PREVIEW_MAX_BYTES = 262_144;

type TextState =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "ok"; content: string }
  | { state: "error"; message: string };

/** Tauri errors arrive as objects; the message field is the readable part. */
function errorMessage(err: unknown): string {
  if (typeof err === "object" && err !== null && "message" in err) {
    const message = String((err as { message: unknown }).message);
    if (message !== "") {
      return message;
    }
  }
  return String(err);
}

export function PreviewPane({ entry }: { entry: Entry | null }) {
  const kind = entry === null ? "none" : previewKind(entry);
  const [text, setText] = useState<TextState>({ state: "idle" });

  const path = entry?.path;
  useEffect(() => {
    if (path === undefined) {
      return;
    }
    let cancelled = false;
    setText({ state: "loading" });
    readPreview(path)
      .then((content) => {
        if (!cancelled) {
          setText({ state: "ok", content });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setText({ state: "error", message: errorMessage(err) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  if (entry === null || kind === "none") {
    return (
      <div className="preview">
        <div className="preview__empty">Нет превью</div>
      </div>
    );
  }

  if (kind === "image") {
    return (
      <div className="preview">
        <div className="preview__name">{entry.name}</div>
        <div className="preview__body">
          <img
            className="preview__image"
            src={convertFileSrc(entry.path)}
            alt={entry.name}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="preview">
      <div className="preview__name">{entry.name}</div>
      {entry.size > PREVIEW_MAX_BYTES && (
        <div className="preview__note">Показаны первые 256 КиБ</div>
      )}
      <div className="preview__body preview__text">
        {text.state === "loading" || text.state === "idle" ? (
          <span className="preview__empty">Читаю…</span>
        ) : text.state === "error" ? (
          <span className="preview__empty preview__error">{text.message}</span>
        ) : (
          text.content
        )}
      </div>
    </div>
  );
}
