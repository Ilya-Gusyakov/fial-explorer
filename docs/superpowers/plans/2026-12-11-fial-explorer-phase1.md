# Fial Explorer — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Работающий десктопный проводник для Windows: Rust-ядро с быстрым листингом и файловыми операциями, Tauri-оболочка, UI с темами, вкладками, клавиатурной навигацией, палитрой команд и превью.

**Architecture:** Вся логика файловой системы живёт в `crates/fx-core` — чистый Rust без Tauri, поэтому тестируется мгновенно через `cargo test` на временных директориях. `crates/fx-app` — тонкий слой Tauri-команд: сериализация, события прогресса, реестр отмены. Фронт (`ui/`) на React + TypeScript виртуализирует списки и полностью управляет внешним видом через CSS-переменные, конфиг и реестр команд.

**Tech Stack:** Rust 1.9x (stable), Tauri 2, React 19, TypeScript, Vite, Zustand, @tanstack/react-virtual, plain CSS с design-токенами, vitest + @testing-library/react, `tempfile` для тестов ядра, `trash`, `ignore`.

**Spec:** пользовательские требования зафиксированы в этом документе (отдельного spec-файла нет): Rust ради скорости и кастомизации; настраиваемыми должны быть темы, раскладка/вкладки, клавиши и действия, превью/метаданные, плагины; MVP — «всё сразу, но понемногу».

## Global Constraints

- Платформа: Windows 10/11 x64. Пути — UTF-8 lossy (`String::from_utf8_lossy`), без паник на нестандартных именах.
- Ядро (`fx-core`) не зависит от Tauri и от async-рантайма. Только синхронный код + `std::thread` на стороне оболочки.
- Прогресс и отмена файловых операций — через `FnMut(OpProgress) -> ControlFlow<()>`; `Break(())` = отмена, возвращается `FsError::Cancelled`. Никаких глобальных атомиков в ядре.
- Публичные типы ядра сериализуются в camelCase; enum-значения — в lowercase (`"dir"`, `"file"`, `"symlink"`; `"name"`, `"size"`, `"modified"`).
- `list_dir` не следует по junction/symlink-директориям при обходе — защита от циклов.
- UI-стили: никакого Tailwind. Только CSS-переменные с префиксом `--fx-` в `ui/src/theme/base.css`; тема = JSON, переопределяющий подмножество токенов в рантайме.
- Каждый коммит зелёный: `cargo test -p fx-core` и `npm run test` в `ui/` проходят.
- Относительные пути и имена — строго как указано в задачах; соседние задачи опираются на эти сигнатуры.

## Review Focus

- **Не-UTF8 и спецсимволы в именах** (`C:\temp\тест 🧪 ファイル.txt`): список и операции должны работать, имя показываться, операция не падать.
- **Запуск на системных папках** (`C:\Windows`, `C:\$Recycle.Bin`): нечитаемые записи пропускаются, `list_dir` возвращает остальное без ошибки целиком.
- **Копирование большой папки и отмена на середине**: отмена оставляет частично скопированное дерево, но не «зависшее» состояние в UI; следующий копипаст в ту же цель получает `DestinationExists`.
- **Symlink/junction на директорию внутри копируемого дерева**: не рекурсируем, не зависаем, дерево копируется до конца.
- **Коллизия по регистру на NTFS** (`File.txt` → `file.txt`): копирование в ту же папку должно получить `DestinationExists`, а не «две половинчатые копии».

---

### Task 1: Workspace, крейт fx-core, базовый листинг

**Files:**
- Create: `Cargo.toml` (workspace), `rust-toolchain.toml`, `.gitignore`
- Create: `crates/fx-core/Cargo.toml`, `crates/fx-core/src/lib.rs`, `crates/fx-core/src/entry.rs`, `crates/fx-core/src/error.rs`, `crates/fx-core/src/list.rs`
- Test: `crates/fx-core/tests/list.rs`

**Interfaces:**
- Produces: `Entry { name: String, path: String, kind: FileKind, size: u64, modified_ms: Option<i64>, hidden: bool }`, `FileKind { Dir, File, Symlink }`, `FsError` (см. Task 2), `ListOptions { show_hidden: bool, dirs_first: bool, sort: SortKey, descending: bool }`, `SortKey { Name, Size, Modified }`, `list_dir(&Path, &ListOptions) -> Result<Vec<Entry>, FsError>`, `natural_cmp(&str, &str) -> Ordering`.

- [ ] **Step 1: Создать workspace и крейт**

`Cargo.toml`:
```toml
[workspace]
resolver = "3"
members = ["crates/fx-core"]
```
`rust-toolchain.toml`: `[toolchain] channel = "stable"`. `.gitignore`: `/target`, `node_modules`, `/ui/dist`, `src-tauri/target`.

- [ ] **Step 2: Написать падающий тест листинга**

`crates/fx-core/tests/list.rs`:
```rust
use fx_core::{list_dir, FileKind, ListOptions, SortKey};
use std::fs;
use tempfile::tempdir;

fn opts() -> ListOptions { ListOptions { show_hidden: false, dirs_first: true, sort: SortKey::Name, descending: false } }

#[test]
fn lists_dirs_first_then_natural_name_order() {
    let d = tempdir().unwrap();
    for n in ["file10.txt", "file2.txt", "File1.txt"] { fs::write(d.path().join(n), b"x").unwrap(); }
    fs::create_dir(d.path().join("zdir")).unwrap();
    fs::create_dir(d.path().join("adir")).unwrap();

    let names: Vec<String> = list_dir(d.path(), &opts()).unwrap().into_iter().map(|e| e.name).collect();
    assert_eq!(names, ["adir", "zdir", "File1.txt", "file2.txt", "file10.txt"]);
}

#[test]
fn reports_kind_size_and_modified() {
    let d = tempdir().unwrap();
    fs::write(d.path().join("a.txt"), b"hello").unwrap();
    let e = &list_dir(d.path(), &opts()).unwrap()[0];
    assert_eq!(e.kind, FileKind::File);
    assert_eq!(e.size, 5);
    assert!(e.modified_ms.is_some());
}
```

- [ ] **Step 3: Прогнать и убедиться, что падает**

Run: `cargo test -p fx-core --test list`
Expected: FAIL — `unresolved import fx_core`.

- [ ] **Step 4: Реализовать типы и листинг**

`entry.rs` — структуры из Interfaces с `#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]` и `#[serde(rename_all = "camelCase")]` у `Entry`, `#[serde(rename_all = "lowercase")]` у `FileKind`.
`list.rs` — `natural_cmp` режет обе строки на серии цифр/не-цифр: не-цифровые серии сравниваются `to_lowercase()`, цифровые — по числу (сравнение длины после среза ведущих нулей, затем лексикографически), при полном равенстве чисел — raw-сравнение строк как tiebreak. `list_dir`: `fs::read_dir`, `DirEntry::file_type()` (symlink → `FileKind::Symlink`, не разыменовывать), имя через `to_string_lossy`, скрытость = dot-префикс или Windows-атрибут `0x2` (`std::os::windows::fs::MetadataExt::file_attributes`), сортировка с учётом `dirs_first`/`descending`, при `descending` инверсия применяется после группировки dir/file.

- [ ] **Step 5: Прогнать тесты**

Run: `cargo test -p fx-core --test list`
Expected: PASS, 2 passed.

- [ ] **Step 6: Коммит**

```bash
git add -A && git commit -m "feat(core): entry model, natural sort, list_dir"
```

---

### Task 2: Ошибки ядра и устойчивый листинг

**Files:**
- Create: `crates/fx-core/src/error.rs` (если ещё пуст — наполнить), Modify: `crates/fx-core/src/lib.rs`, `crates/fx-core/src/list.rs`
- Test: `crates/fx-core/tests/list_errors.rs`

**Interfaces:**
- Produces: `FsError` с вариантами `NotFound(String)`, `NotADirectory(String)`, `PermissionDenied(String)`, `DestinationExists(String)`, `Cancelled`, `Io(String)`; `impl FsError { pub fn kind(&self) -> &'static str }`; `impl serde::Serialize for FsError` → `{"kind":"notFound","message":"..."}`.

- [ ] **Step 1: Написать падающий тест**

```rust
use fx_core::{list_dir, FsError, ListOptions, SortKey};
use std::fs;
use tempfile::tempdir;

fn opts() -> ListOptions { ListOptions { show_hidden: false, dirs_first: true, sort: SortKey::Name, descending: false } }

#[test]
fn missing_path_is_not_found() {
    let err = list_dir(std::path::Path::new("C:/definitely/not/here"), &opts()).unwrap_err();
    assert!(matches!(err, FsError::NotFound(_)), "got {err:?}");
}

#[test]
fn file_is_not_a_directory() {
    let d = tempdir().unwrap();
    let f = d.path().join("a.txt");
    fs::write(&f, b"x").unwrap();
    assert!(matches!(list_dir(&f, &opts()), Err(FsError::NotADirectory(_))));
}

#[test]
fn broken_symlink_is_listed_not_fatal() {
    let d = tempdir().unwrap();
    fs::write(d.path().join("ok.txt"), b"x").unwrap();
    std::os::windows::fs::symlink_file(d.path().join("gone.txt"), d.path().join("broken.lnk")).unwrap();
    let names: Vec<String> = list_dir(d.path(), &opts()).unwrap().into_iter().map(|e| e.name).collect();
    assert_eq!(names, ["broken.lnk", "ok.txt"]);
}

#[test]
fn error_serializes_with_kind() {
    let v = serde_json::to_value(FsError::NotFound("C:/x".into())).unwrap();
    assert_eq!(v["kind"], "notFound");
    assert_eq!(v["message"], "not found: C:/x");
}
```

- [ ] **Step 2: Убедиться, что падает** — `cargo test -p fx-core --test list_errors` → FAIL.

- [ ] **Step 3: Реализовать**

`thiserror`-enum + `kind()` + ручной `Serialize` (create_object + "kind"/"message"). В `list_dir`: `fs::metadata` → NotFound/NotADirectory, `PermissionDenied` из `io::ErrorKind::PermissionDenied`; ошибки отдельных записей логируются в `eprintln!` и пропускаются.

- [ ] **Step 4: PASS** — `cargo test -p fx-core` → все тесты зелёные.

- [ ] **Step 5: Коммит** — `git commit -am "feat(core): typed fs errors with stable serialization"`

---

### Task 3: rename_path и create_dir

**Files:** Create `crates/fx-core/src/ops.rs`, Modify `lib.rs`; Test: `crates/fx-core/tests/ops_basic.rs`

**Interfaces:**
- Produces: `rename_path(src: &Path, new_name: &str) -> Result<PathBuf, FsError>`, `create_dir(parent: &Path, name: &str) -> Result<PathBuf, FsError>`, новый вариант `FsError::InvalidName(String)` с `kind() == "invalidName"` и сообщением `invalid name: {0}`.

- [ ] **Step 1: Тест** — `crates/fx-core/tests/ops_basic.rs`:
```rust
#[test] fn rename_returns_new_path_and_old_disappears()
#[test] fn rename_rejects_empty_separators_and_dot_dot()  // "", "a/b", "a\\b", "..", "../evil" → Err(InvalidName)
#[test] fn rename_onto_existing_name_is_refused()        // DestinationExists, цель не тронута
#[test] fn create_dir_creates_and_returns_path()
#[test] fn create_dir_existing_is_destination_exists()
```
- [ ] **Step 2: FAIL** — `cargo test -p fx-core --test ops_basic`.
- [ ] **Step 3: Реализация** — `FsError::InvalidName` (вариант, `kind`, Display) в `error.rs`; валидация имени до вызова `fs::rename` / `fs::create_dir` (пустая строка, `..`, `/`, `\`, `\0`); путь результата — `src.parent().join(new_name)`; `AlreadyExists` от ОС маппится в `DestinationExists`, прочие ошибки в `NotFound`/`PermissionDenied`/`Io` по `io::ErrorKind`.
- [ ] **Step 4: PASS** — `cargo test -p fx-core`, затем clippy `-D warnings` и `fmt --check`.
- [ ] **Step 5: Коммит** — `feat(core): rename and create_dir with name validation`.

---

### Task 4: Копирование и перемещение с прогрессом и отменой

**Files:** Modify `crates/fx-core/src/ops.rs`; Test `crates/fx-core/tests/ops_copy.rs`

**Interfaces:**
- Produces: `OpProgress { bytes_done: u64, bytes_total: Option<u64>, current: String }`, `copy_path(src: &Path, dst: &Path, on_progress: &mut dyn FnMut(OpProgress) -> ControlFlow<()>) -> Result<(), FsError>`, `move_path(...) -> Result<(), FsError>` с той же сигнатурой колбэка.

- [ ] **Step 1: Тесты**
```rust
#[test] fn copy_file_reports_monotonic_progress_and_copies_bytes()
#[test] fn copy_dir_tree_recreates_structure()
#[test] fn cancel_mid_copy_returns_cancelled()          // Break на первом прогрессе
#[test] fn copy_onto_existing_destination_is_refused()  // DestinationExists, цель не тронута
#[test] fn copy_refuses_case_insensitive_collision()     // File.txt → file.txt в той же папке = DestinationExists
#[test] fn copy_skips_symlinked_dirs()                  // junction внутри дерева не рекурсируется
#[test] fn move_moves_file_and_removes_source()
#[test] fn broken_symlink_inside_tree_fails_copy_instead_of_silently_skipping()
#[test] fn rename_failure_classification_triggers_fallback() // юнит: is_fallback_error(CrossesDevices|PermissionDenied) == true
```
- [ ] **Step 2: FAIL**.
- [ ] **Step 3: Реализация** — `dst.exists()`-проверка до начала (иначе Windows `rename`/копирование молча перезапишет); буфер 256 КиБ, `bytes_total` из предварительного обхода дерева (без symlink-директорий), `current` = путь текущего файла, `bytes_done` монотонно растёт на общую длину; ошибки дочерних записей и поддеревьев **пробрасываются** (тихая потеря данных недопустима), глушится только намеренный скип symlink-директорий; `move_path`: сначала `fs::rename`, при `is_fallback_error(&err)` (`CrossesDevices`/`ErrorKind::Other` с raw_os_error 17 или 32) — `copy_path` + `fs::remove_file`/`remove_dir_all`. Отмена — `fs::remove_dir_all` частичной цели не делаем, просто возвращаем `Cancelled`.
- [ ] **Step 4: PASS**.
- [ ] **Step 5: Коммит** — `feat(core): streaming copy/move with progress and cancellation`.

---

### Task 5: Удаление (корзина и навсегда)

**Files:** Modify `ops.rs`; Test `crates/fx-core/tests/ops_delete.rs`

**Interfaces:**
- Produces: `delete_path(path: &Path, permanent: bool) -> Result<(), FsError>`.

- [ ] **Step 1: Тест** — `permanent=true` удаляет дерево; `permanent=false` на tempfile уходит через `trash::delete` (проверяем только `Ok(())`, содержимое корзины не инспектируем); удаление отсутствующего → `NotFound`.
- [ ] **Step 2: FAIL** → **Step 3: реализация через `trash` crate** → **Step 4: PASS** → **Step 5: коммит** `feat(core): delete with recycle bin`.

---

### Task 6: Рекурсивный поиск

**Files:** Create `crates/fx-core/src/search.rs`; Test `crates/fx-core/tests/search.rs`

**Interfaces:**
- Produces: `SearchOptions { max_results: usize, case_sensitive: bool, include_hidden: bool }`, `search_dir(root: &Path, query: &str, &SearchOptions) -> Result<Vec<Entry>, FsError>`. Подстрока, не fuzzy. `max_results` режет результат, не ошибка.

- [ ] **Step 1: Тесты** — находит файл на глубине 2; регистронезависимо по умолчанию; `max_results=1` возвращает ровно 1; пустой запрос → пустой результат без обхода.
- [ ] **Step 2: FAIL** → **Step 3: реализация на `ignore::WalkBuilder` с `follow_links(false)`** → **Step 4: PASS** → **Step 5: коммит** `feat(core): recursive substring search`.

---

### Task 7: Tauri-оболочка и walking skeleton

**Files:** Create `crates/fx-app/Cargo.toml`, `crates/fx-app/src/main.rs`, `crates/fx-app/src/commands.rs`, `crates/fx-app/tauri.conf.json`, `crates/fx-app/build.rs`; Create `ui/package.json`, `ui/vite.config.ts`, `ui/index.html`, `ui/src/main.tsx`, `ui/src/App.tsx`, `ui/src/fs/api.ts`; Test `ui/src/fs/api.test.ts`

**Interfaces:**
- Produces (Tauri commands, camelCase args): `fx_list_dir(path: String, options: ListOptions) -> Result<Vec<Entry>, FsError>`, `fx_home_dir() -> String`, `fx_rename(src: String, newName: String) -> Result<String, FsError>`, `fx_create_dir(parent: String, name: String) -> Result<String, FsError>`, `fx_delete(path: String, permanent: bool) -> Result<(), FsError>`, `fx_copy(src: String, dst: String, opId: u64) -> Result<(), FsError>`, `fx_move(...)`, `fx_cancel_op(opId: u64)`, `fx_search(root: String, query: String, options: SearchOptions) -> Result<Vec<Entry>, FsError>`, `fx_load_config() -> String`, `fx_save_config(json: String) -> Result<(), String>`.
- Produces (фронт): `listDir(path, partialOpts?): Promise<Entry[]>` и типы, зеркалящие ядро.
- Events: `fx://op-progress` → `{ opId: number, bytesDone: number, bytesTotal: number | null, current: string }`.

- [ ] **Step 1: Тест фронтового клиента** — `listDir` вызывает `invoke("fx_list_dir", { path, options })` с дефолтами `{showHidden:false, dirsFirst:true, sort:"name", descending:false}` (мок `@tauri-apps/api/core`).
- [ ] **Step 2: FAIL** — `npm test`.
- [ ] **Step 3: Скаффолд** — добавить `"crates/fx-app"` в `members` корневого `Cargo.toml`; `tauri.conf.json` (identifier `com.fial.explorer`, devUrl `http://localhost:1420`, frontendDist `../ui/dist`, окно 1280x800, `withGlobalTauri: false`); `commands.rs` — тонкие обёртки, копирование/перемещение в `std::thread::spawn` с реестром `Mutex<HashMap<u64, Arc<AtomicBool>>>`, прогресс шлёт `app.emit("fx://op-progress", payload)`; `App.tsx` — читает `fx_home_dir`, рисует список имён.
- [ ] **Step 4: PASS + сборка** — `npm test` зелёный, `cargo build -p fx-app` успешен, `npm run tauri dev` открывает окно со списком домашней папки (проверяю глазами, скрин не нужен).
- [ ] **Step 5: Коммит** — `feat(app): tauri shell with core commands end-to-end`.

---

### Task 8: Виртуализированный список, вкладки, клавиатурная навигация

**Files:** Create `ui/src/state/store.ts`, `ui/src/components/FileList.tsx`, `ui/src/components/Tabs.tsx`, `ui/src/keyboard/useKeymap.ts`; Test `ui/src/keyboard/keymap.test.ts`

**Interfaces:**
- Produces: `matchChord(e: KeyboardEvent, chord: string): boolean` (`"Ctrl+Shift+P"`, `"Alt+ArrowUp"`), `useTabs(): { tabs, activeId, openTab(path), closeTab(id), activate(id) }`, `<FileList entries selection onActivate onSelectionChange />` c виртуализацией `@tanstack/react-virtual`, высота строки из `--fx-row-h`.

- [ ] **Step 1: Тесты keymap** — `Ctrl+Shift+P` матчится, `Ctrl+P` нет; `ArrowUp` без модификаторов матчится при `key="ArrowUp"`; неизвестный chord → `false`.
- [ ] **Step 2: FAIL** → **Step 3: реализация** → **Step 4: PASS**.
- [ ] **Step 5: Ручная проверка** — 50 000 файлов в тестовой папке: прокрутка без фризов, `ArrowUp/Down/Enter/Backspace` работают, двойной клик открывает папку в новой вкладке, `Ctrl+W` закрывает.
- [ ] **Step 6: Коммит** — `feat(ui): virtualized list, tabs, keyboard nav`.

---

### Task 9: Темы, конфиг, палитра команд

**Files:** Create `ui/src/theme/base.css`, `ui/src/theme/apply.ts`, `ui/src/theme/themes.json`, `ui/src/commands/registry.ts`, `ui/src/commands/CommandPalette.tsx`, `ui/src/config/config.ts`; Test `ui/src/theme/apply.test.ts`, `ui/src/commands/registry.test.ts`

**Interfaces:**
- Produces: токены `--fx-bg --fx-fg --fx-muted --fx-border --fx-accent --fx-row-h --fx-radius --fx-font-ui --fx-font-mono`; `applyTheme(theme: Theme): void` (пишет в `document.documentElement.style`, сбрасывает предыдущие только из своего набора); `Theme { name: string; base: "dark" | "light"; tokens: Record<string, string> }`; `registry.register({ id, title, run })`, `registry.search(query): Command[]` (fuzzy по `title`), `registry.run(id)`.
- Config: `AppConfig { version: 1; theme: string; keymap: Record<string, string>; tabs: string[]; activeTab: number }`, `loadConfig()`/`saveConfig()` через `fx_load_config`/`fx_save_config`, дебаунс записи 500 мс.

- [ ] **Step 1: Тесты** — `applyTheme` ставит `--fx-bg` из темы и не оставляет токенов прошлой темы; `registry.search("them")` находит команду `theme.toggle`; `registry.run` вызывает ровно один раз.
- [ ] **Step 2: FAIL** → **Step 3: реализация** (две встроенные темы: `midnight`, `paper`; смена по `theme.toggle` в палитре, `Ctrl+K` открывает палитру) → **Step 4: PASS**.
- [ ] **Step 5: Ручная проверка** — перезапуск приложения сохраняет тему, набор вкладок и размер панелей.
- [ ] **Step 6: Коммит** — `feat(ui): theme tokens, persisted config, command palette`.

---

### Task 10: Панель превью

**Files:** Create `ui/src/components/PreviewPane.tsx`, `ui/src/preview/kind.ts`; Test `ui/src/preview/kind.test.ts`

**Interfaces:**
- Produces: `previewKind(entry: Entry): "image" | "text" | "none"` (по расширению, список `IMAGE_EXTS`, `TEXT_EXTS`), `<PreviewPane entry />` — картинка через `convertFileSrc`, текст ≤ 256 КиБ с моно-шрифтом и счётчиком «обрезано».

- [ ] **Step 1: Тест** — `.png/.webp` → image, `.rs/.ts/.md` → text, `.exe` → none, файл без расширения → none.
- [ ] **Step 2: FAIL** → **Step 3: реализация** → **Step 4: PASS** → **Step 5: Ручная проверка на картинке и на `Cargo.toml`** → **Step 6: Коммит** `feat(ui): preview pane for images and text`.

---

### Task 11: Файловые операции в UI с прогрессом

**Files:** Create `ui/src/components/OpProgress.tsx`, `ui/src/fs/ops.ts`; Test `ui/src/fs/ops.test.ts`

**Interfaces:**
- Produces: `copyEntries(paths, dst, onProgress)`, `moveEntries`, `deleteEntries(paths, permanent)`, `runOp` — генерирует `opId`, подписывается на `fx://op-progress`, отписывается при завершении; UI: `F2` rename, `Delete` → корзина, `Shift+Delete` → навсегда, `Ctrl+C/Ctrl+X/Ctrl+V` с индикатором байтов в статусбаре и кнопкой «Отмена».

- [ ] **Step 1: Тест** — `runOp` передаёт `opId` в `fx_copy`, эмитит прогресс в переданный колбэк и снимает listener после resolve.
- [ ] **Step 2: FAIL** → **Step 3: реализация** → **Step 4: PASS**.
- [ ] **Step 5: Ручная проверка** — копирование 1 ГБ папки: прогресс растёт, отмена возвращает UI в рабочее состояние, ошибка `DestinationExists` показывается тостом.
- [ ] **Step 6: Коммит** — `feat(ui): file operations with progress and cancel`.

---

## Roadmap после Phase 1

- **Phase 2:** fuzzy-поиск по имени с индексом (`tantivy` или собственный), панель закладок, несколько панелей-сплит, горячие клавиши из конфига в UI-настройках.
- **Phase 3:** SQLite-стор метаданных (теги, заметки, цветные папки), плагины: JS-модули из `plugins/`, исполняемые в изолированном WebView с ограниченным API (`fs.read`, `fs.list`, `ui.registerCommand`), реестр разрешений на плагин.
- **Phase 4:** verbatim-пути >260 символов, WSL/диски, контекстное меню Windows-шелла, линковка контекстного меню Explorer.
