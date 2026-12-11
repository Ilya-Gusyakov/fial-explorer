import { useEffect, useRef, useState } from "react";

interface PromptDialogProps {
  title: string;
  /** Secondary text, e.g. a confirmation warning; omitted for plain inputs. */
  description?: string;
  /** When given, the dialog shows a prefilled text field (rename). */
  value?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: (value: string) => void;
  onClose: () => void;
}

/**
 * Modal input/confirmation dialog: Enter confirms, Escape and Cancel close.
 * Used for rename (with a field) and permanent-delete confirmation (text only).
 */
export function PromptDialog({
  title,
  description,
  value,
  confirmLabel = "ОК",
  cancelLabel = "Отмена",
  onConfirm,
  onClose,
}: PromptDialogProps) {
  const [text, setText] = useState(value ?? "");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  return (
    <div
      className="dialog__overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="dialog"
        role="dialog"
        aria-label={title}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onConfirm(text);
          } else if (event.key === "Escape") {
            onClose();
          }
        }}
      >
        <div className="dialog__title">{title}</div>
        {description !== undefined && (
          <div className="dialog__description">{description}</div>
        )}
        {value !== undefined && (
          <input
            ref={inputRef}
            className="dialog__input"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        )}
        <div className="dialog__buttons">
          <button type="button" className="dialog__button" onClick={onClose}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className="dialog__button dialog__button--primary"
            onClick={() => onConfirm(text)}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
