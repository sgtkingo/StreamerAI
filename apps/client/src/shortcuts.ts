type Key = Pick<
  KeyboardEvent,
  | "key"
  | "ctrlKey"
  | "altKey"
  | "shiftKey"
  | "metaKey"
  | "isComposing"
  | "repeat"
>;

export function shortcut(key: Key, playing: boolean, editing: boolean) {
  if (
    playing ||
    key.isComposing ||
    key.ctrlKey ||
    key.altKey ||
    key.shiftKey ||
    key.metaKey
  )
    return;
  if (key.key === "Escape") return key.repeat ? "ignore" : "quit";
  if (key.key === "Backspace" && !editing)
    return key.repeat ? "ignore" : "back";
}

export function installShortcuts(confirmQuit: () => void, back: () => void) {
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        !event.isTrusted ||
        event.defaultPrevented ||
        (event.key !== "Escape" && event.key !== "Backspace")
      )
        return;
      const target =
        event.target instanceof HTMLElement
          ? event.target
          : document.activeElement;
      const action = shortcut(
        event,
        !!document.querySelector(".video-player"),
        !!target?.closest('input,textarea,select,[role="textbox"],.pin-pad') ||
          (target instanceof HTMLElement && target.isContentEditable),
      );
      if (!action) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (action === "quit") confirmQuit();
      if (action === "back") back();
    },
    true,
  );
}

export function navigateBack() {
  // Title and episode details are overlays without a history entry. Reuse
  // their Escape handling, including nested dialogs and focus restoration.
  const selector =
    '[role="dialog"],[role="menu"],[role="alertdialog"],dialog[open]';
  const overlay = document.querySelector(selector);
  if (overlay) {
    const active = document.activeElement;
    (active?.closest(selector) ? active : overlay).dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
    return;
  }
  window.history.back();
}
