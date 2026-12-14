// Example fial-explorer plugin: counts the files in the folder the host runs
// the command from. The sandbox hands the plugin a single `fx` object; every
// capability call is checked against the manifest permissions on the host.
fx.registerCommand({
  id: "count-files",
  title: "Пример: посчитать файлы",
  async run(activePath) {
    const listing = await fx.list(activePath);
    const files = listing.entries.filter((entry) => entry.kind === "file").length;
    return "Файлов: " + files;
  },
});
