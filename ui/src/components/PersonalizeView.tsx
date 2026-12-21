import { convertFileSrc } from "@tauri-apps/api/core";
import { useState } from "react";

import { pickImage, type WeWallpaper } from "../fs/api";
import {
  DEFAULT_PERSONALIZE,
  motionMode,
  type PersonalizeSettings,
} from "../personalize/personalize";

const MOTION_LABELS = {
  full: "Полные",
  subtle: "Спокойные",
  off: "Выкл",
} as const;

interface PersonalizeViewProps {
  settings: PersonalizeSettings;
  /** Installed Wallpaper Engine workshop wallpapers for the Steam picker. */
  weLibrary: WeWallpaper[];
  onChange: (patch: Partial<PersonalizeSettings>) => void;
  onReset: () => void;
}

const WE_KIND_LABELS: Record<string, string> = {
  video: "видео",
  scene: "сцена",
  web: "web",
};

type ColorKey =
  | "accent"
  | "accentFg"
  | "fg"
  | "muted"
  | "windowTint"
  | "panelTint"
  | "folderIcon"
  | "fileIcon";

const COLOR_ROWS: Array<{ key: ColorKey; label: string; hint: string }> = [
  { key: "accent", label: "Акцент", hint: "Выделение, активная вкладка, фокус" },
  { key: "accentFg", label: "Текст на акценте", hint: "Буквы поверх акцентной заливки" },
  { key: "fg", label: "Основной текст", hint: "Имена файлов и заголовки" },
  { key: "muted", label: "Вторичный текст", hint: "Даты, размеры, подписи" },
  { key: "folderIcon", label: "Иконки папок", hint: "Цвет векторных папок" },
  { key: "fileIcon", label: "Иконки файлов", hint: "Цвет обычных файлов" },
];

/** Personalization tab: colours and glass density, applied live. */
export function PersonalizeView({
  settings,
  weLibrary,
  onChange,
  onReset,
}: PersonalizeViewProps) {
  const isDefault =
    (Object.keys(DEFAULT_PERSONALIZE) as Array<keyof PersonalizeSettings>).every(
      (key) => settings[key] === DEFAULT_PERSONALIZE[key],
    );
  const [pickError, setPickError] = useState<string | null>(null);
  const [showLibrary, setShowLibrary] = useState(false);
  const [libraryQuery, setLibraryQuery] = useState("");
  const selectedWe =
    settings.weId === ""
      ? null
      : (weLibrary.find((item) => item.id === settings.weId) ?? null);
  const hasWallpaperSource = settings.weId !== "" || settings.wallpaper !== "";
  const needle = libraryQuery.trim().toLowerCase();
  const visibleLibrary =
    needle === ""
      ? weLibrary
      : weLibrary.filter((item) => item.title.toLowerCase().includes(needle));

  function chooseWallpaper(): void {
    setPickError(null);
    pickImage()
      .then((path) => {
        if (path !== null) {
          onChange({ wallpaper: path, weId: "" });
        }
      })
      .catch((error: unknown) => {
        setPickError(String(error));
      });
  }

  return (
    <div className="personalize">
      <div className="personalize__inner">
        <section className="personalize__section">
          <h2 className="personalize__heading">Цвета</h2>
          <div className="personalize__rows">
            {COLOR_ROWS.map((row) => (
              <label key={row.key} className="personalize__row">
                <span className="personalize__label">
                  {row.label}
                  <span className="personalize__hint">{row.hint}</span>
                </span>
                <span className="personalize__control">
                  <code className="personalize__value">{settings[row.key]}</code>
                  <input
                    type="color"
                    className="personalize__color"
                    value={settings[row.key]}
                    onChange={(event) => onChange({ [row.key]: event.target.value })}
                  />
                </span>
              </label>
            ))}
          </div>
        </section>

        <section className="personalize__section">
          <h2 className="personalize__heading">Фон окна</h2>
          <div className="personalize__rows">
            <label className="personalize__row">
              <span className="personalize__label">
                Оттенок
                <span className="personalize__hint">Единый тон окна поверх рабочего стола</span>
              </span>
              <span className="personalize__control">
                <code className="personalize__value">{settings.windowTint}</code>
                <input
                  type="color"
                  className="personalize__color"
                  value={settings.windowTint}
                  onChange={(event) => onChange({ windowTint: event.target.value })}
                />
              </span>
            </label>
            <label className="personalize__row">
              <span className="personalize__label">
                Плотность
                <span className="personalize__hint">Больше — окно темнее и менее прозрачное</span>
              </span>
              <span className="personalize__control">
                <input
                  type="range"
                  className="personalize__range"
                  min={0.2}
                  max={0.95}
                  step={0.01}
                  value={settings.windowOpacity}
                  onChange={(event) =>
                    onChange({ windowOpacity: Number(event.target.value) })
                  }
                />
                <code className="personalize__value">
                  {Math.round(settings.windowOpacity * 100)}%
                </code>
              </span>
            </label>
          </div>
        </section>

        <section className="personalize__section">
          <h2 className="personalize__heading">Стекло панелей</h2>
          <div className="personalize__rows">
            <label className="personalize__row">
              <span className="personalize__label">
                Оттенок
                <span className="personalize__hint">Заливка тулбара, сайдбара и превью</span>
              </span>
              <span className="personalize__control">
                <code className="personalize__value">{settings.panelTint}</code>
                <input
                  type="color"
                  className="personalize__color"
                  value={settings.panelTint}
                  onChange={(event) => onChange({ panelTint: event.target.value })}
                />
              </span>
            </label>
            <label className="personalize__row">
              <span className="personalize__label">
                Плотность
                <span className="personalize__hint">Насколько плотно стекло закрывает содержимое</span>
              </span>
              <span className="personalize__control">
                <input
                  type="range"
                  className="personalize__range"
                  min={0.1}
                  max={0.9}
                  step={0.01}
                  value={settings.panelOpacity}
                  onChange={(event) =>
                    onChange({ panelOpacity: Number(event.target.value) })
                  }
                />
                <code className="personalize__value">
                  {Math.round(settings.panelOpacity * 100)}%
                </code>
              </span>
            </label>
          </div>
        </section>

        <section className="personalize__section">
          <h2 className="personalize__heading">Обои домашней страницы</h2>
          <div className="personalize__rows">
            <div className="personalize__row">
              <span className="personalize__label">
                Источник
                <span className="personalize__hint">
                  {settings.weId !== ""
                    ? selectedWe !== null
                      ? `Wallpaper Engine: ${selectedWe.title} (${WE_KIND_LABELS[selectedWe.kind] ?? selectedWe.kind}${
                          selectedWe.kind === "video"
                            ? ""
                            : ", превью-кадром"
                        })`
                      : "Wallpaper Engine: элемент не найден"
                    : settings.wallpaper === ""
                      ? "Фон вкладок; файл не выбран"
                      : settings.wallpaper}
                </span>
              </span>
              <span className="personalize__control personalize__control--buttons">
                <button
                  type="button"
                  className="dialog__button"
                  onClick={chooseWallpaper}
                >
                  Файл…
                </button>
                <button
                  type="button"
                  className="dialog__button"
                  data-tip="Обои из установленной библиотеки Steam (Wallpaper Engine)"
                  onClick={() => setShowLibrary((open) => !open)}
                >
                  Steam{weLibrary.length > 0 ? ` (${weLibrary.length})` : ""}
                </button>
                {hasWallpaperSource && (
                  <button
                    type="button"
                    className="dialog__button"
                    onClick={() => onChange({ wallpaper: "", weId: "" })}
                  >
                    Убрать
                  </button>
                )}
              </span>
            </div>
            <label className="personalize__row">
              <span className="personalize__label">
                Масштаб
                <span className="personalize__hint">
                  «Авто» не растягивает маленькие картинки сверх их размера —
                  вокруг мягкий фон
                </span>
              </span>
              <span className="personalize__control">
                <select
                  className="personalize__select"
                  aria-label="Масштаб обоев"
                  disabled={!hasWallpaperSource}
                  value={settings.wallpaperFit}
                  onChange={(event) =>
                    onChange({
                      wallpaperFit: event.target.value as PersonalizeSettings["wallpaperFit"],
                    })
                  }
                >
                  <option value="auto">Авто (без пикселей)</option>
                  <option value="cover">Заполнить окно</option>
                  <option value="fit">Вписать целиком</option>
                </select>
              </span>
            </label>
            {showLibrary && (
              <div className="we-library">
                <input
                  className="we-library__search"
                  placeholder="Поиск по библиотеке Wallpaper Engine…"
                  spellCheck={false}
                  aria-label="Поиск по библиотеке Wallpaper Engine"
                  value={libraryQuery}
                  onChange={(event) => setLibraryQuery(event.target.value)}
                />
                {weLibrary.length === 0 ? (
                  <div className="we-library__empty">
                    Установленные обои Wallpaper Engine не найдены
                  </div>
                ) : visibleLibrary.length === 0 ? (
                  <div className="we-library__empty">Ничего не найдено</div>
                ) : (
                  <div className="we-library__grid">
                    {visibleLibrary.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={
                          item.id === settings.weId
                            ? "we-card active"
                            : "we-card"
                        }
                        data-tip={`${item.title} · ${WE_KIND_LABELS[item.kind] ?? item.kind}`}
                        onClick={() => {
                          onChange({ weId: item.id });
                          setShowLibrary(false);
                        }}
                      >
                        <span className="we-card__preview">
                          {item.preview !== null ? (
                            <img
                              src={convertFileSrc(item.preview)}
                              alt=""
                              loading="lazy"
                              draggable={false}
                            />
                          ) : (
                            <span className="we-card__noimg">нет превью</span>
                          )}
                        </span>
                        <span className="we-card__title">{item.title}</span>
                        <span className="we-card__kind">
                          {WE_KIND_LABELS[item.kind] ?? item.kind}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {pickError !== null && (
              <div className="personalize__error">{pickError}</div>
            )}
            <label className="personalize__row">
              <span className="personalize__label">
                Размытие
                <span className="personalize__hint">
                  Мягкость картинки; на домашней — только нижняя половина
                </span>
              </span>
              <span className="personalize__control">
                <input
                  type="range"
                  className="personalize__range"
                  min={0}
                  max={24}
                  step={1}
                  disabled={!hasWallpaperSource}
                  value={settings.wallpaperBlur}
                  onChange={(event) =>
                    onChange({ wallpaperBlur: Number(event.target.value) })
                  }
                />
                <code className="personalize__value">
                  {Math.round(settings.wallpaperBlur)}px
                </code>
              </span>
            </label>
            <label className="personalize__row">
              <span className="personalize__label">
                Затемнение
                <span className="personalize__hint">Чтобы карточки читались поверх обоев</span>
              </span>
              <span className="personalize__control">
                <input
                  type="range"
                  className="personalize__range"
                  min={0}
                  max={0.9}
                  step={0.05}
                  disabled={!hasWallpaperSource}
                  value={settings.wallpaperDim}
                  onChange={(event) =>
                    onChange({ wallpaperDim: Number(event.target.value) })
                  }
                />
                <code className="personalize__value">
                  {Math.round(settings.wallpaperDim * 100)}%
                </code>
              </span>
            </label>
            <label className="personalize__row">
              <span className="personalize__label">
                Акрил поверх обоев
                <span className="personalize__hint">
                  Матовое размытие с подкраской поверх картинки
                </span>
              </span>
              <span className="personalize__control">
                <input
                  type="range"
                  className="personalize__range"
                  min={0}
                  max={1}
                  step={0.05}
                  disabled={!hasWallpaperSource}
                  value={settings.acrylic}
                  onChange={(event) =>
                    onChange({ acrylic: Number(event.target.value) })
                  }
                />
                <code className="personalize__value">
                  {settings.acrylic <= 0.01
                    ? "Выкл"
                    : `${Math.round(settings.acrylic * 100)}%`}
                </code>
              </span>
            </label>
          </div>
        </section>

        <section className="personalize__section">
          <h2 className="personalize__heading">Анимации</h2>
          <div className="personalize__rows">
            <label className="personalize__row">
              <span className="personalize__label">
                Интенсивность
                <span className="personalize__hint">
                  Полные · спокойные · выключены (0%)
                </span>
              </span>
              <span className="personalize__control">
                <input
                  type="range"
                  className="personalize__range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings.motion}
                  onChange={(event) =>
                    onChange({ motion: Number(event.target.value) })
                  }
                />
                <code className="personalize__value">
                  {MOTION_LABELS[motionMode(settings.motion)]}
                </code>
              </span>
            </label>
          </div>
        </section>

        <div className="personalize__footer">
          <button
            type="button"
            className="dialog__button"
            disabled={isDefault}
            onClick={onReset}
          >
            Сбросить к значениям темы
          </button>
        </div>
      </div>
    </div>
  );
}
