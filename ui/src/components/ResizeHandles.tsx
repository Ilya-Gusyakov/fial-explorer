import { getCurrentWindow } from "@tauri-apps/api/window";

type ResizeDir =
  | "North"
  | "South"
  | "West"
  | "East"
  | "NorthWest"
  | "NorthEast"
  | "SouthWest"
  | "SouthEast";

const HANDLES: Array<{ dir: ResizeDir; className: string }> = [
  { dir: "North", className: "resize-handle resize-handle--n" },
  { dir: "South", className: "resize-handle resize-handle--s" },
  { dir: "West", className: "resize-handle resize-handle--w" },
  { dir: "East", className: "resize-handle resize-handle--e" },
  { dir: "NorthWest", className: "resize-handle resize-handle--nw" },
  { dir: "NorthEast", className: "resize-handle resize-handle--ne" },
  { dir: "SouthWest", className: "resize-handle resize-handle--sw" },
  { dir: "SouthEast", className: "resize-handle resize-handle--se" },
];

/**
 * Invisible edge and corner grips for resizing the window. The native resize
 * border is clipped away (the acrylic backdrop is clipped to the client area
 * so no grey frame appears around the app), so the edges live in the UI and
 * hand the drag over to Tauri's startResizeDragging.
 */
export function ResizeHandles() {
  const appWindow = getCurrentWindow();
  return (
    <>
      {HANDLES.map(({ dir, className }) => (
        <div
          key={dir}
          className={className}
          aria-hidden="true"
          onPointerDown={(event) => {
            if (event.button !== 0) {
              return;
            }
            event.preventDefault();
            void appWindow.startResizeDragging(dir);
          }}
        />
      ))}
    </>
  );
}
