import { useEffect, useRef } from "react";

import { humanizePermissions, type PluginRescanInfo } from "../plugins/bridge";

interface PluginReviewDialogProps {
  /** The plugin whose permissions the user is about to judge. */
  plugin: PluginRescanInfo;
  /** Accept: record the plugin in the config and load it into the sandbox. */
  onAccept: () => void;
  /** Decline: close without touching the config. */
  onDecline: () => void;
}

/**
 * Modal review of one plugin's requested permissions. Accepting records the
 * plugin in the config (see `fx_plugins_accept`); declining closes the dialog
 * and changes nothing.
 */
export function PluginReviewDialog({
  plugin,
  onAccept,
  onDecline,
}: PluginReviewDialogProps) {
  const declineRef = useRef<HTMLButtonElement>(null);

  // The refusal button takes focus first: accepting a plugin by a stray Enter
  // should not be the default path.
  useEffect(() => {
    declineRef.current?.focus();
  }, []);

  return (
    <div
      className="plugin-review__overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onDecline();
        }
      }}
    >
      <div
        className="plugin-review"
        role="dialog"
        aria-label="Обзор прав плагина"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            onDecline();
          }
        }}
      >
        <div className="plugin-review__title">Обзор прав плагина</div>
        <div className="plugin-review__body">
          <div className="plugin-review__name">
            Плагин "{plugin.name}" (v{plugin.version}) просит права:
          </div>
          <ul className="plugin-review__permissions">
            {humanizePermissions(plugin.permissions).map((permission) => (
              <li key={permission} className="plugin-review__permission">
                {permission}
              </li>
            ))}
          </ul>
        </div>
        <div className="plugin-review__buttons">
          <button
            ref={declineRef}
            type="button"
            className="dialog__button"
            onClick={onDecline}
          >
            Отклонить
          </button>
          <button
            type="button"
            className="dialog__button dialog__button--primary"
            onClick={onAccept}
          >
            Принять
          </button>
        </div>
      </div>
    </div>
  );
}
