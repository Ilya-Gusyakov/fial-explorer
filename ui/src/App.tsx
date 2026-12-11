import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

import { listDir, type Entry } from "./fs/api";

/**
 * Walking skeleton: prove the whole chain works — Tauri window, a Rust command,
 * entries serialised from the core, rendered as a plain list. Real lists, tabs
 * and themes arrive in later tasks.
 */
export default function App() {
  const [dir, setDir] = useState<string | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const home = await invoke<string>("fx_home_dir");
        const listed = await listDir(home);
        if (!cancelled) {
          setDir(home);
          setEntries(listed);
        }
      } catch (err) {
        if (!cancelled) {
          setError(String(err));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: "1rem" }}>
      <h1 style={{ fontSize: "1.1rem", margin: "0 0 0.5rem" }}>Fial Explorer</h1>
      {error !== null && <p role="alert">Ошибка: {error}</p>}
      <p style={{ color: "#666", margin: "0 0 0.5rem" }}>{dir ?? "Загрузка…"}</p>
      <ul style={{ margin: 0, paddingLeft: "1.2rem" }}>
        {entries.map((entry) => (
          <li key={entry.path}>
            {entry.kind === "dir" ? "[+] " : ""}
            {entry.name}
          </li>
        ))}
      </ul>
    </main>
  );
}
