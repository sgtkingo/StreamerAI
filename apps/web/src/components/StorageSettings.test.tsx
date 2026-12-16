import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { StreamerApi } from "../api/client";
import { StorageSettings } from "./StorageSettings";

it("manages writable destinations and limits independently of library folders", async () => {
  const user = userEvent.setup();
  const first = {
    path: "/data/Downloads",
    id: "a",
    totalBytes: 8 * 1024 ** 3,
    freeBytes: 4 * 1024 ** 3,
    writable: true,
    savedCount: 2,
    activeCount: 0,
  };
  const second = { ...first, path: "/media/Filmy", id: "b", savedCount: 0 };
  const settings = {
    limitBytes: null,
    maxConcurrent: 2,
    usedBytes: 1024 ** 3,
    roots: [first],
  };
  const api = {
    getLocalFolders: vi.fn(),
    addLocalFolder: vi.fn(),
    getDownloadStorage: vi.fn().mockResolvedValue(settings),
    addDownloadDestination: vi
      .fn()
      .mockResolvedValue({ ...settings, roots: [first, second] }),
    configureDownloadStorage: vi
      .fn()
      .mockImplementation(async (options) => ({
        ...settings,
        ...options,
        roots: [second, first],
      })),
    browseServerFolders: vi
      .fn()
      .mockResolvedValue({ path: second.path, parent: "/media", folders: [] }),
    removeDownloadDestination: vi.fn().mockResolvedValue(settings),
  } as unknown as StreamerApi;
  render(<StorageSettings api={api} />);
  const button = (name: string) => screen.getByRole("button", { name });
  expect(await screen.findByText(first.path)).toBeVisible();
  expect(button("Remove " + first.path)).toBeDisabled();
  await user.click(button("Browse"));
  await user.click(
    await screen.findByRole("button", { name: "Use this folder" }),
  );
  expect(api.addDownloadDestination).toHaveBeenCalledWith(second.path);
  await user.click(button("Make default"));
  expect(api.configureDownloadStorage).toHaveBeenCalledWith({
    maxConcurrent: 2,
    limitBytes: null,
    defaultId: "b",
  });
  await user.type(screen.getByLabelText("Storage limit (GB)"), "8");
  await user.selectOptions(
    screen.getByLabelText("Simultaneous downloads"),
    "3",
  );
  await user.click(button("Save limits"));
  expect(api.configureDownloadStorage).toHaveBeenLastCalledWith({
    limitBytes: 8 * 1024 ** 3,
    maxConcurrent: 3,
  });
  await user.click(button("Remove " + second.path));
  expect(api.removeDownloadDestination).toHaveBeenCalledWith("b");
  expect(api.getLocalFolders).not.toHaveBeenCalled();
  expect(api.addLocalFolder).not.toHaveBeenCalled();
});
