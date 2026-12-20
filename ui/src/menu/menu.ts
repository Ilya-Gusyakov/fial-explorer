// Model of the app-styled context menu: a list of actions (and separators)
// built from the click target, plus viewport clamping for the popup position.
// The component (components/ContextMenu.tsx) only renders and navigates it.

export interface MenuAction {
  kind: "action";
  id: string;
  label: string;
  /** Keymap chord shown on the right, e.g. "F2". */
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  run: () => void;
}

export interface MenuSeparator {
  kind: "separator";
}

export type MenuItem = MenuAction | MenuSeparator;

export interface MenuPoint {
  x: number;
  y: number;
}

/**
 * Places a popup of `width`×`height` at the cursor, flipping it left/up when
 * it would overflow the viewport and clamping to a small edge margin.
 */
export function placeMenu(
  x: number,
  y: number,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 4,
): MenuPoint {
  let left = x;
  let top = y;
  if (left + width > viewportWidth - margin) {
    left = x - width;
  }
  if (top + height > viewportHeight - margin) {
    top = viewportHeight - height - margin;
  }
  return {
    x: Math.max(margin, left),
    y: Math.max(margin, top),
  };
}

export interface EntryMenuOptions {
  isDir: boolean;
  /** Several entries are selected: single-target verbs are hidden. */
  multiple?: boolean;
  hints?: {
    copy?: string;
    cut?: string;
    rename?: string;
    remove?: string;
    removePermanent?: string;
  };
  onOpen: () => void;
  onOpenTab: () => void;
  onOpenWindow: () => void;
  onCopy: () => void;
  onCut: () => void;
  onCopyPath: () => void;
  onRename: () => void;
  onDelete: () => void;
  onDeletePermanent: () => void;
  onProperties: () => void;
  onReveal: () => void;
  onShellMenu: () => void;
}

/** Context menu of a file or folder row. */
export function buildEntryMenu(options: EntryMenuOptions): MenuItem[] {
  const single = options.multiple !== true;
  const items: MenuItem[] = [];
  if (single) {
    items.push({
      kind: "action",
      id: "open",
      label: "Открыть",
      hint: "Enter",
      run: options.onOpen,
    });
    if (options.isDir) {
      items.push({
        kind: "action",
        id: "openTab",
        label: "Открыть в новой вкладке",
        run: options.onOpenTab,
      });
      items.push({
        kind: "action",
        id: "openWindow",
        label: "Открыть в новом окне",
        run: options.onOpenWindow,
      });
    }
    items.push({ kind: "separator" });
  }
  items.push(
    {
      kind: "action",
      id: "copy",
      label: "Копировать",
      hint: options.hints?.copy ?? "Ctrl+C",
      run: options.onCopy,
    },
    {
      kind: "action",
      id: "cut",
      label: "Вырезать",
      hint: options.hints?.cut ?? "Ctrl+X",
      run: options.onCut,
    },
    { kind: "action", id: "copyPath", label: "Копировать путь", run: options.onCopyPath },
    { kind: "separator" },
  );
  if (single) {
    items.push({
      kind: "action",
      id: "rename",
      label: "Переименовать",
      hint: options.hints?.rename ?? "F2",
      run: options.onRename,
    });
  }
  items.push(
    {
      kind: "action",
      id: "delete",
      label: "Удалить в корзину",
      hint: options.hints?.remove ?? "Delete",
      run: options.onDelete,
    },
    {
      kind: "action",
      id: "deletePermanent",
      label: "Удалить навсегда…",
      hint: options.hints?.removePermanent ?? "Shift+Delete",
      danger: true,
      run: options.onDeletePermanent,
    },
  );
  if (single) {
    items.push(
      { kind: "separator" },
      { kind: "action", id: "properties", label: "Свойства", run: options.onProperties },
      { kind: "action", id: "reveal", label: "Показать в Проводнике", run: options.onReveal },
      { kind: "action", id: "shellMenu", label: "Меню Windows…", run: options.onShellMenu },
    );
  } else {
    // The shell context menu understands several items at once.
    items.push(
      { kind: "separator" },
      { kind: "action", id: "shellMenu", label: "Меню Windows…", run: options.onShellMenu },
    );
  }
  return items;
}

export interface BackgroundMenuOptions {
  canPaste: boolean;
  onNewFolder: () => void;
  onPaste: () => void;
  onRefresh: () => void;
  onOpenWindow: () => void;
  onCopyPath: () => void;
  onProperties: () => void;
  onReveal: () => void;
  onShellMenu: () => void;
}

/** Context menu of the empty area of the file list. */
export function buildBackgroundMenu(options: BackgroundMenuOptions): MenuItem[] {
  return [
    { kind: "action", id: "newFolder", label: "Создать папку…", run: options.onNewFolder },
    {
      kind: "action",
      id: "paste",
      label: "Вставить",
      hint: "Ctrl+V",
      disabled: !options.canPaste,
      run: options.onPaste,
    },
    { kind: "separator" },
    { kind: "action", id: "refresh", label: "Обновить", run: options.onRefresh },
    { kind: "action", id: "openWindow", label: "Открыть в новом окне", run: options.onOpenWindow },
    { kind: "action", id: "copyPath", label: "Копировать путь", run: options.onCopyPath },
    { kind: "separator" },
    { kind: "action", id: "properties", label: "Свойства папки", run: options.onProperties },
    { kind: "action", id: "reveal", label: "Показать в Проводнике", run: options.onReveal },
    { kind: "action", id: "shellMenu", label: "Меню Windows…", run: options.onShellMenu },
  ];
}

export interface TextMenuOptions {
  onCut: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onSelectAll: () => void;
}

/** Context menu of a text field (the webview's own menu is disabled). */
export function buildTextMenu(options: TextMenuOptions): MenuItem[] {
  return [
    { kind: "action", id: "cut", label: "Вырезать", hint: "Ctrl+X", run: options.onCut },
    { kind: "action", id: "copy", label: "Копировать", hint: "Ctrl+C", run: options.onCopy },
    { kind: "action", id: "paste", label: "Вставить", hint: "Ctrl+V", run: options.onPaste },
    { kind: "separator" },
    { kind: "action", id: "selectAll", label: "Выделить всё", hint: "Ctrl+A", run: options.onSelectAll },
  ];
}
