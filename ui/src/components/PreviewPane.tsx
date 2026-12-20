// Right-hand preview panel: images render inline, text/code is read from the
// backend (256 KiB cap, bigger files are truncated), anything else gets a stub.
//
// Below the preview sits the "Заметки и теги" section (Phase 3): a note with a
// 500 ms debounced save, tag chips, and the folder color swatches. All of it
// works off `entry.path` and re-reads the meta on selection change; failures
// of the meta backend are logged to the console only — the preview itself must
// keep working without them.

import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";

import {
  addTag,
  getEntryMeta,
  readPreview,
  removeTag,
  setColor,
  setNote,
  type Entry,
  type EntryMeta,
} from "../fs/api";
import { colorToken, FOLDER_COLORS, hasMetaContent } from "../meta/meta";
import { previewKind } from "../preview/kind";
import { useStore } from "../state/store";
import { DocxPreview } from "./DocxPreview";

/** Must match `PREVIEW_MAX_BYTES` on the Rust side. */
export const PREVIEW_MAX_BYTES = 262_144;

/** Bumps the store's meta nonce after a successful meta write, so live views
 * (the list's color dots) re-query without a rescroll. */
function notifyMetaChanged(): void {
  useStore.getState().bumpMetaVersion();
}

/** Delay between the last keystroke and the note hitting `fx_meta_set_note`. */
const NOTE_DEBOUNCE_MS = 500;

/** What the section shows until (or when) the real meta fails to arrive. */
const EMPTY_META: EntryMeta = { note: null, color: null, tags: [] };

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

/** Notes and tags for one entry; reloads whenever the entry path changes. */
type NoteStatus = "idle" | "dirty" | "saving" | "saved" | "error";

const NOTE_STATUS_TEXT: Record<NoteStatus, string> = {
  idle: "",
  dirty: "Изменено…",
  saving: "Сохраняю…",
  saved: "Сохранено",
  error: "Не удалось сохранить",
};

function MetaSection({
  path,
  onMetaChange,
}: {
  path: string;
  onMetaChange?: (has: boolean) => void;
}) {
  const [meta, setMeta] = useState<EntryMeta>(EMPTY_META);
  const [noteDraft, setNoteDraft] = useState("");
  const [tagDraft, setTagDraft] = useState("");
  const [noteStatus, setNoteStatus] = useState<NoteStatus>("idle");

  // Tell the host whether the record has anything to show (note/tags/color):
  // the preview panel stays collapsed for records without preview and meta.
  useEffect(() => {
    onMetaChange?.(hasMetaContent(meta));
  }, [meta, onMetaChange]);
  // Mirrors of the state for the flush effect, which must run on the OLD
  // values when the path (or the whole section) goes away.
  const noteDraftRef = useRef("");
  const savedNoteRef = useRef<string | null>(null);
  noteDraftRef.current = noteDraft;
  savedNoteRef.current = meta.note;

  const saveNote = (text: string): Promise<void> =>
    setNote(path, text)
      .then(() => {
        setMeta((current) => ({
          ...current,
          note: text === "" ? null : text,
        }));
        notifyMetaChanged();
      })
      .catch((err) => {
        console.error("fx_meta_set_note failed", err);
      });

  // Re-read on selection change; a failure leaves the section functional but
  // empty (saves still go out and may succeed on the next attempt).
  useEffect(() => {
    let cancelled = false;
    // Do not show the previous entry's meta while the new one is loading.
    setMeta(EMPTY_META);
    setNoteDraft("");
    setTagDraft("");
    setNoteStatus("idle");
    getEntryMeta(path)
      .then((loaded) => {
        if (!cancelled) {
          setMeta(loaded);
          setNoteDraft(loaded.note ?? "");
          setTagDraft("");
        }
      })
      .catch((err) => {
        console.error("fx_meta_get failed", err);
        if (!cancelled) {
          setMeta(EMPTY_META);
          setNoteDraft("");
          setTagDraft("");
          setNoteStatus("idle");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  // Debounced note save. The guard keeps a settled note from re-saving, and
  // clearing the timer on every dep change (including a path switch) prevents
  // a stale save from landing on the newly selected entry.
  useEffect(() => {
    if (noteDraft === (meta.note ?? "")) {
      return;
    }
    setNoteStatus("dirty");
    const timer = setTimeout(() => {
      setNoteStatus("saving");
      void saveNote(noteDraft).then(() => {
        setNoteStatus("saved");
      });
    }, NOTE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
    // saveNote closes over the current path and setters.
  }, [noteDraft, meta.note, path]);

  /** Immediate save (Ctrl+Enter or blur): the user asked for it right now. */
  const saveNoteNow = (): void => {
    if (noteDraftRef.current === (savedNoteRef.current ?? "")) {
      return;
    }
    setNoteStatus("saving");
    void saveNote(noteDraftRef.current).then(() => {
      setNoteStatus("saved");
    });
  };

  // A selection switch (or closing the pane) must not swallow the typed note:
  // the debounced timer is cleared by the effect above, so the flush here
  // saves whatever differs from the stored value, using the OLD path.
  useEffect(() => {
    return () => {
      const draft = noteDraftRef.current;
      const saved = savedNoteRef.current ?? "";
      if (draft !== saved) {
        void setNote(path, draft)
          .then(notifyMetaChanged)
          .catch((err) => {
            console.error("fx_meta_set_note (flush) failed", err);
          });
      }
    };
  }, [path]);

  const submitTag = () => {
    const tag = tagDraft.trim();
    setTagDraft("");
    if (tag === "" || meta.tags.includes(tag)) {
      return;
    }
    addTag(path, tag)
      .then(() => {
        setMeta((current) => ({ ...current, tags: [...current.tags, tag] }));
        notifyMetaChanged();
      })
      .catch((err) => {
        console.error("fx_meta_add_tag failed", err);
      });
  };

  const dropTag = (tag: string) => {
    removeTag(path, tag)
      .then(() => {
        setMeta((current) => ({
          ...current,
          tags: current.tags.filter((item) => item !== tag),
        }));
        notifyMetaChanged();
      })
      .catch((err) => {
        console.error("fx_meta_remove_tag failed", err);
      });
  };

  const pickColor = (color: string | null) => {
    setColor(path, color)
      .then(() => {
        setMeta((current) => ({ ...current, color }));
        notifyMetaChanged();
      })
      .catch((err) => {
        console.error("fx_meta_set_color failed", err);
      });
  };

  return (
    <div className="meta">
      <div className="meta__title">
        <span>Заметки и теги</span>
        {noteStatus !== "idle" && (
          <span
            className={
              "meta__status" +
              (noteStatus === "error" ? " meta__status--error" : "")
            }
          >
            {NOTE_STATUS_TEXT[noteStatus]}
          </span>
        )}
      </div>
      <textarea
        className="meta__note"
        value={noteDraft}
        placeholder="Заметка (сохраняется автоматически)"
        onChange={(event) => setNoteDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            saveNoteNow();
          }
        }}
        onBlur={saveNoteNow}
      />
      <div className="meta__tags">
        {meta.tags.map((tag) => (
          <span key={tag} className="meta__tag">
            {tag}
            <button
              type="button"
              className="meta__tag-remove"
              aria-label={`Убрать тег ${tag}`}
              onClick={() => dropTag(tag)}
            >
              ×
            </button>
          </span>
        ))}
        <input
          className="meta__tag-input"
          value={tagDraft}
          placeholder="Тег + Enter"
          onChange={(event) => setTagDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              submitTag();
            }
          }}
        />
      </div>
      <div className="meta__colors" role="group" aria-label="Цвет папки">
        {FOLDER_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            className={
              "meta__swatch" + (meta.color === color ? " meta__swatch--active" : "")
            }
            style={{ background: colorToken(color) }}
            data-tip={color}
            aria-label={`Цвет ${color}`}
            onClick={() => pickColor(color)}
          />
        ))}
        <button
          type="button"
          className={
            "meta__swatch meta__swatch--none" +
            (meta.color === null ? " meta__swatch--active" : "")
          }
          data-tip="Без цвета"
          aria-label="Убрать цвет"
          onClick={() => pickColor(null)}
        />
      </div>
    </div>
  );
}

export function PreviewPane({
  entry,
  onMetaContentChange,
}: {
  entry: Entry | null;
  onMetaContentChange?: (has: boolean) => void;
}) {
  const kind = entry === null ? "none" : previewKind(entry);
  const [text, setText] = useState<TextState>({ state: "idle" });

  const path = entry?.path;
  useEffect(() => {
    if (path === undefined || kind !== "text") {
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
  }, [path, kind]);

  if (entry === null) {
    return null;
  }

  if (kind === "none") {
    // No preview: the panel is only shown when the record has meta or the
    // user opened it explicitly (palette command); then it is just the meta.
    return (
      <div className="preview" key={entry.path}>
        <div className="preview__name">{entry.name}</div>
        <MetaSection path={entry.path} onMetaChange={onMetaContentChange} />
      </div>
    );
  }

  if (kind === "image") {
    return (
      <div className="preview" key={entry.path}>
        <div className="preview__name">{entry.name}</div>
        <div className="preview__body preview__body--image">
          <img
            className="preview__image"
            src={convertFileSrc(entry.path)}
            alt={entry.name}
          />
        </div>
        <MetaSection path={entry.path} onMetaChange={onMetaContentChange} />
      </div>
    );
  }

  if (kind === "pdf") {
    // The webview's built-in PDF viewer renders the document over the asset
    // protocol URL, so pages, zoom and scrolling come for free.
    return (
      <div className="preview" key={entry.path}>
        <div className="preview__name">{entry.name}</div>
        <div className="preview__body preview__body--pdf">
          <iframe
            className="preview__pdf"
            src={convertFileSrc(entry.path)}
            title={entry.name}
          />
        </div>
        <MetaSection path={entry.path} onMetaChange={onMetaContentChange} />
      </div>
    );
  }

  if (kind === "docx") {
    // Word documents render as A4 sheets (headings, formatting, lists,
    // tables) — paginated on the client from the backend's HTML fragment.
    return (
      <div className="preview" key={entry.path}>
        <div className="preview__name">{entry.name}</div>
        <div className="preview__body preview__body--docx">
          <DocxPreview path={entry.path} />
        </div>
        <MetaSection path={entry.path} onMetaChange={onMetaContentChange} />
      </div>
    );
  }

  return (
    <div className="preview" key={entry.path}>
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
      <MetaSection path={entry.path} onMetaChange={onMetaContentChange} />
    </div>
  );
}
