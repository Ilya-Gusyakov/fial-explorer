# Example plugin

A minimal fial-explorer plugin: one command that counts the files in the
folder the host runs it from (permission `fs.list`), registered through the
sandbox bridge (`ui.command`).

## Install

Copy the folder into the app config dir under `plugins/example`:

```powershell
Copy-Item -Recurse docs\examples\example-plugin `
  "$env:APPDATA\com.fial.explorer\plugins\example"
```

Then start the app and run "Принять плагин Example" in the command palette
(Ctrl+K), followed by "Example: Пример: посчитать файлы". The result appears
as a toast in the status bar, for example `Файлов: 12`.

## Uninstall

Remove the folder `plugins/example` (and its `acceptedPlugins` entry in
`config.json` stays harmless: the next rescan skips the missing plugin).
