# fial-explorer

A fast, fully customizable file manager for Windows. Rust core, Tauri shell, HTML/CSS interface.

## Why

Windows Explorer is fast enough at listing files and rigid at everything else. This project splits the two concerns:

- **`crates/fx-core`** is a plain Rust library with no GUI dependency. Listing, renaming, copying, moving, deleting and searching live here, so they are unit-tested in milliseconds against temp directories instead of through a UI.
- **`crates/fx-app`** is a thin Tauri 2 shell: commands in, typed errors out, progress events streamed to the UI.
- **`ui/`** is React + TypeScript. Everything visual — themes, layout, keybindings, previews — is data, not code you recompile.

## Status

Phase 1 complete: walking skeleton, core operations, UI shell. Verified: `cargo test -p fx-core` (31 tests), `cargo clippy -D warnings`, `cargo fmt --check`, `npm test` (81 tests). Next phases live in [the plan](docs/superpowers/plans/2026-12-11-fial-explorer-phase1.md).

Working now: directory listing with natural sort, hidden filtering, typed errors, rename, mkdir.

## Requirements

- Windows 10/11 x64
- Rust stable (tested on 1.100) with the MSVC toolchain
- Node.js 20+ (UI only)
- WebView2 runtime (ships with Windows 11)

## Development

```powershell
git clone https://github.com/Ilya-Gusyakov/fial-explorer.git
cd fial-explorer

cargo test -p fx-core          # core tests, no GUI needed
cargo clippy -p fx-core --all-targets -- -D warnings
cargo fmt --check
```

## Design rules

- Core code never depends on Tauri or on an async runtime.
- Cancellation and progress flow through a callback (`FnMut(OpProgress) -> ControlFlow<()>`), so operations stay testable without a window.
- Every public type serializes to camelCase with lowercase enum tags; error JSON has a stable `kind` field the UI switches on.
- UI styling is CSS custom properties (`--fx-*`), never utility classes: themes are swapped at runtime without a rebuild.

## License

TBD.
