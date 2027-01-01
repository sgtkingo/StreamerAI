import { afterEach, expect, it, vi } from "vitest";
import { shortcut, navigateBack } from "../src/shortcuts.js";

const key = {
  key: "Escape",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  isComposing: false,
  repeat: false,
};
afterEach(() => {
  vi.unstubAllGlobals();
});
it("requests confirmation for Escape and direct navigation for Backspace", () => {
  expect(shortcut(key, false, false)).toBe("quit");
  expect(shortcut({ ...key, key: "Backspace" }, false, false)).toBe("back");
  expect(shortcut({ ...key, key: "Backspace" }, false, true)).toBeUndefined();
});
it.each(["Escape", "Backspace"])(
  "leaves %s to playback and avoids repeated actions",
  (name) => {
    const event = { ...key, key: name };
    expect(shortcut(event, true, false)).toBeUndefined();
    expect(shortcut({ ...event, repeat: true }, false, false)).toBe("ignore");
    for (const modifier of [
      "altKey",
      "ctrlKey",
      "metaKey",
      "shiftKey",
      "isComposing",
    ])
      expect(
        shortcut({ ...event, [modifier]: true }, false, false),
      ).toBeUndefined();
  },
);
it("backs out of details before using page history", () => {
  const back = vi.fn();
  const dispatchEvent = vi.fn();
  vi.stubGlobal("window", { history: { back } });
  vi.stubGlobal(
    "KeyboardEvent",
    class {
      constructor(type: string, init: KeyboardEventInit) {
        Object.assign(this, init, { type });
      }
    },
  );
  vi.stubGlobal("document", {
    querySelector: vi.fn().mockReturnValueOnce({ dispatchEvent }),
  });
  navigateBack();
  expect(dispatchEvent).toHaveBeenCalledWith(
    expect.objectContaining({ key: "Escape", bubbles: true }),
  );
  expect(back).not.toHaveBeenCalled();
  navigateBack();
  expect(back).toHaveBeenCalledOnce();
});
