import type { Entry } from "../fs/api";
import { fileIconKind } from "../icons/fileIcon";

interface FileIconProps {
  entry: Entry;
  /** Shell icon of the associated app (PNG data URL) for "generic" files. */
  iconUrl?: string | null;
}

/**
 * File list icon: vector folder for directories, vector glyphs for system file
 * types (executable, library, installer, shortcut), the shell application icon
 * for everything else and a vector document as the last fallback.
 */
export function FileIcon({ entry, iconUrl }: FileIconProps) {
  if (entry.kind === "dir") {
    return <FolderIcon />;
  }
  const kind = fileIconKind(entry.name);
  if (kind !== "generic") {
    return <SystemIcon kind={kind} />;
  }
  if (iconUrl) {
    return (
      <img
        className="file-icon file-icon--img"
        src={iconUrl}
        alt=""
        draggable={false}
      />
    );
  }
  return <GenericIcon />;
}

function FolderIcon() {
  return (
    <svg className="file-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M1.4 4.2c0-.7.6-1.3 1.3-1.3h3.1c.4 0 .7.2 1 .5l1.1 1.3h5.4c.7 0 1.3.6 1.3 1.3v6.2c0 .7-.6 1.3-1.3 1.3H2.7c-.7 0-1.3-.6-1.3-1.3V4.2Z"
        fill="var(--fx-icon-folder, #e8b44c)"
      />
      <path
        d="M1.4 6.2h13.2v6c0 .7-.6 1.3-1.3 1.3H2.7c-.7 0-1.3-.6-1.3-1.3v-6Z"
        fill="#ffffff"
        opacity="0.16"
      />
    </svg>
  );
}

function SystemIcon({
  kind,
}: {
  kind: "executable" | "library" | "installer" | "shortcut";
}) {
  switch (kind) {
    case "executable":
      return (
        <svg className="file-icon" viewBox="0 0 16 16" aria-hidden="true">
          <rect
            x="1.6"
            y="2.6"
            width="12.8"
            height="10.8"
            rx="1.9"
            fill="none"
            stroke="var(--fx-icon-exe, #4c9aff)"
            strokeWidth="1.4"
          />
          <path
            d="M1.6 5.6h12.8"
            fill="none"
            stroke="var(--fx-icon-exe, #4c9aff)"
            strokeWidth="1.3"
          />
          <circle cx="4.1" cy="4.15" r="0.7" fill="var(--fx-icon-exe, #4c9aff)" />
          <circle cx="6.2" cy="4.15" r="0.7" fill="var(--fx-icon-exe, #4c9aff)" />
          <path
            d="m5.2 8.1 2.4 1.9-2.4 1.9"
            fill="none"
            stroke="var(--fx-icon-exe, #4c9aff)"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "library":
      return (
        <svg className="file-icon" viewBox="0 0 16 16" aria-hidden="true">
          <rect
            x="4.6"
            y="4.6"
            width="6.8"
            height="6.8"
            rx="1.2"
            fill="none"
            stroke="var(--fx-icon-lib, #b18cff)"
            strokeWidth="1.4"
          />
          <path
            d="M6.7 4.6V2.3M9.3 4.6V2.3M6.7 13.7v-2.3M9.3 13.7v-2.3M4.6 6.7H2.3M4.6 9.3H2.3M13.7 6.7h-2.3M13.7 9.3h-2.3"
            fill="none"
            stroke="var(--fx-icon-lib, #b18cff)"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </svg>
      );
    case "installer":
      return (
        <svg className="file-icon" viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M8 2.4v7.2M5.1 6.8 8 9.7l2.9-2.9"
            fill="none"
            stroke="var(--fx-icon-installer, #f08a3c)"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M2.6 10.6v1.8c0 .7.6 1.3 1.3 1.3h8.2c.7 0 1.3-.6 1.3-1.3v-1.8"
            fill="none"
            stroke="var(--fx-icon-installer, #f08a3c)"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      );
    case "shortcut":
      return (
        <svg className="file-icon" viewBox="0 0 16 16" aria-hidden="true">
          <rect
            x="2.4"
            y="6.2"
            width="7.4"
            height="7.4"
            rx="1.5"
            fill="none"
            stroke="var(--fx-icon-shortcut, #58c3ea)"
            strokeWidth="1.4"
          />
          <path
            d="M7.6 8.4 13 3M8.8 3H13v4.2"
            fill="none"
            stroke="var(--fx-icon-shortcut, #58c3ea)"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}

function GenericIcon() {
  return (
    <svg className="file-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M4.1 1.8h4.9l3.4 3.4v8.9c0 .1-.1.2-.2.2H4.1c-.1 0-.2-.1-.2-.2V2c0-.1.1-.2.2-.2Z"
        fill="none"
        stroke="var(--fx-icon-file, var(--fx-muted))"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path
        d="M9 1.8v3.4h3.4"
        fill="none"
        stroke="var(--fx-icon-file, var(--fx-muted))"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}
