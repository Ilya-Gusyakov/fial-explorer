# Fial Explorer — Phase 3 Implementation Plan

**Goal:** SQLite-стор метаданных (теги, заметки, цветные папки) поверх файловой системы и v1 плагинов: JS-модули из папки plugins, исполняемые в изолированном скрытом WebView с ограниченным API и реестром разрешений.

**Rule:** всё, что не зафиксировано в этом плане как контракт, меняется только по согласованию. Контракты — часть публичного интерфейса: соседние задачи опираются на них дословно.

## Global constraints (унаследованы)

- Ядро (`fx-core`) без Tauri и async-рантайма. Новый крейт `fx-meta` — тоже чистая библиотека.
- serde camelCase, enum-теги lowercase, ошибки с стабильным `kind`.
- Каждый коммит зелёный: `cargo test --workspace`, clippy `-D warnings`, fmt, `npm test`, `npm run build`.
- TDD: падающий тест → минимальная реализация.

## Task 1: fx-meta — SQLite-стор метаданных

**Files:** Create `crates/fx-meta/` (Cargo.toml, src/lib.rs, тесты `crates/fx-meta/tests/`); workspace `Cargo.toml` members += `crates/fx-meta`.

**Deps:** `rusqlite = { version = "0.37", features = ["bundled"] }` (bundled — без системного sqlite). serde derive для типов.

**Schema v1 (миграция с `PRAGMA user_version`):**

```sql
CREATE TABLE IF NOT EXISTS entry_meta (
  path  TEXT PRIMARY KEY,
  note  TEXT,
  color TEXT
);
CREATE TABLE IF NOT EXISTS tags (
  path TEXT NOT NULL,
  tag  TEXT NOT NULL,
  PRIMARY KEY (path, tag)
);
```

**API (контракт, не менять):**

```rust
pub struct MetaStore;              // не Send-обёртка: владеет Connection
impl MetaStore {
    pub fn open(db_path: &Path) -> Result<Self, FsError>;   // создаёт схему, user_version=1
    pub fn get(&self, path: &str) -> Result<EntryMeta, FsError>;
    pub fn set_note(&self, path: &str, note: Option<String>) -> Result<(), FsError>;
    pub fn set_color(&self, path: &str, color: Option<String>) -> Result<(), FsError>;
    pub fn add_tag(&self, path: &str, tag: String) -> Result<(), FsError>;
    pub fn remove_tag(&self, path: &str, tag: String) -> Result<(), FsError>;
}
#[derive(Serialize, Deserialize, PartialEq, Eq, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct EntryMeta { pub note: Option<String>, pub color: Option<String>, pub tags: Vec<String> }
```

- Цвета — только из пресета, валидация на `set_color`: `["red","orange","yellow","green","blue","purple","gray"]`, иное значение → `FsError::InvalidName` (kind `invalidName`). `None` сбрасывает.
- Путь — ключ как есть (нормализация не входит в v1, документируется в док-комментарии).
- Ошибки БД → `FsError::Io`. Повторный `add_tag` того же тега — `Ok` (INSERT OR IGNORE).
- Тесты: open дважды не теряет данные (персистентность между открытиями — временный файл), CRUD тегов/заметки/цвета, невалидный цвет, `get` несуществующего пути → дефолтная `EntryMeta`, миграция: файл с user_version=2 отвергается как неизвестная будущая версия (`FsError::Io` с текстом про версию).

## Task 2: Tauri-команды метаданных

**Files:** `crates/fx-app/src/commands.rs`, `main.rs`.

**Контракт команд (camelCase args):**

- `fx_meta_get(path: String) -> EntryMeta`
- `fx_meta_set_note(path: String, note: Option<String>) -> ()`
- `fx_meta_set_color(path: String, color: Option<String>) -> ()`
- `fx_meta_add_tag(path: String, tag: String) -> ()`
- `fx_meta_remove_tag(path: String, tag: String) -> ()`

State: `MetaState(Mutex<Option<MetaStore>>)`, DB в `app.path().app_config_dir()/meta.db`, ленивое открытие при первом вызове (или в setup — на усмотрение исполнителя, тесты не зависят от Tauri: чистая обёртка над MetaStore покрыта в fx-meta).

## Task 3: UI метаданных

**Files:** `ui/src/fs/api.ts` (+тест), `ui/src/meta/meta.ts` (+тест: пресет цветов, валидация), `ui/src/components/PreviewPane.tsx`, `ui/src/components/FileList.tsx`, `ui/src/app.css`.

**Контракт:**

- Пресет цветов: `export const FOLDER_COLORS = ["red","orange","yellow","green","blue","purple","gray"] as const;` и `colorToken(color: string): string` → CSS-переменная `var(--fx-color-red)` и т.п.; токены `--fx-color-*` добавляются в `app.css` (7 значений, различимых и на светлой, и на тёмной теме).
- `PreviewPane`: ниже превью секция «Заметки и теги» (когда выбрана запись):
  - textarea заметки, сохранение с дебаунсом 500 мс через `fx_meta_set_note` (пустая строка → `None`);
  - теги: чипы с кнопкой удаления (×) и поле ввода + Enter добавляет (`fx_meta_add_tag`); пустой ввод игнорируется;
  - цвета: 7 свотчей + «нет» (клик → `fx_meta_set_color`);
  - все три блока работают от `entry.path`; при смене выбора — перечитать через `fx_meta_get`.
- `FileList`: строка-опция для записи с `color` (выясняется через батч-мета — см. ниже) рисует цветную точку перед именем (`<span class="row-dot">`). **Батч:** `fx_meta_get` на каждую строку — недопустимо; добавляется команда `fx_meta_get_many(paths: String[]) -> EntryMetaBulk { [path]: EntryMeta }` (объект-словарь). FileList запрашивает мету видимой страницы: контрактом разрешено запрашивать по требованию при рендере (виртуализатор уже знает видимые строки) без кэша на v1, повторные запросы допустимы.
- `fx_meta_get_many` добавляется в Task 2 (та же транзакция, словарь в camelCase).

## Task 4: Плагины v1

**Files:** `crates/fx-app/src/plugins.rs`, `crates/fx-app/src/commands.rs` (команды), `ui/src/plugins/` (мост и палитра), `ui/src/commands/CommandPalette.tsx`, `ui/src/config/config.ts`.

**Манифест** (контракт): `<app_config_dir>/plugins/<id>/plugin.json`:

```json
{ "id": "example", "name": "Example", "version": "0.1.0",
  "entry": "main.js", "permissions": ["fs.read", "fs.list", "ui.command"] }
```

- `id` — имя папки, `[a-z0-9-]+`; невалидный манифест плагин пропускается с `eprintln!`, не валид весь список.
- Разрешения: только три значения из манифеста. Бэкенд проверяет каждое проксированное обращение.

**Команды (контракт):**

- `fx_plugins_rescan() -> Vec<PluginInfo>` — сканирует папку, возвращает `{ id, name, version, permissions, accepted }` (accepted — из конфига).
- `fx_plugins_accept(id: String) -> ()` — отметить принятым (в config.json поле `acceptedPlugins: { [id]: manifestHash }`; hash — простая сумма/длина манифеста не годится: считать `sha2`? v1: хранить version+entry в конфиге и сверять при загрузке, несовпадение → снова «не принят»).
- `fx_plugin_api(pluginId: String, api: String, argsJson: String) -> String` — единственный вход плагина в мир; проверяет permission (нет права → `FsError::PermissionDenied` с kind `permissionDenied`), исполняет: `fs.read` → `fx_read_preview`-подобное чтение текста ≤256 КиБ; `fs.list` → `fx_list_dir` c дефолтными опциями; `ui.command` → регистрация команды (см. мост). Ответ — JSON-строка.

**Исполнение:** один скрытый WebView (`WebviewWindowBuilder` → label `plugin-sandbox`, невидимый, без меню), грузит статическую страницу `plugin-sandbox.html` из `ui/` (в dev — devUrl, в prod — вшитая). Хост → песочница: событие `fx://plugin-load` (id, manifest, entryCode). Песочница выполняет код плагина внутри `new Function` c переданным `fx`-объектом-прокси (каждый вызов → `invoke("fx_plugin_api", ...)`), собирает зарегистрированные команды и шлёт их хосту событием `fx://plugin-commands`. Запуск команды из палитры → событие `fx://plugin-run` (id, commandId) → плагин выполняет обработчик, результат строкой шлёт `fx://plugin-result` → хост показывает тост в статусбаре (существующий error-канал или новый `.toast`).

**Разрешения на v1:** при `rescan`, если плагин не принят (нет записи в config или манифест изменился) — он НЕ загружается, в `PluginInfo.accepted = false`; принятие — вручную через палитру (команда `plugins.review` → диалог «Плагин X просит права: …» с кнопками Принять/Отклонить) — если диалоговая работа раздувает задачу, допустимо v1: принятие через команду палитры `plugins.accept.<id>` без диалога, но запись в конфиг обязательна. Исполняется только принятое.

**Тесты (обязательные):** парсинг манифеста (валид/невалид/нет entry/неизвестное право), permission-проверка `fx_plugin_api` (без права → denied; с правом → исполняет — `fs.list` на tempdir), rescan с двумя плагинами (один сломанный), accepted-логика по конфигу. Фронт: мост-хелпер (чистые функции: список команд из события, дедуп по id) в `ui/src/plugins/bridge.ts`.

## Merge order

`feat/meta-store` → `feat/meta-ui` → `feat/plugins`. Конфликты ожидаются в `commands.rs`, `api.ts`, `App.tsx`, `CommandPalette.tsx`, `app.css`, `config.ts`.

## Roadmap после Phase 3

- Цветные папки в контекстном меню, поиск по тегам, индексация меты в fuzzy-поиск.
- Плагины: маркет плагинов, песочница с разрешениями по вызовам (per-call prompt), теплая перезагрузка.
