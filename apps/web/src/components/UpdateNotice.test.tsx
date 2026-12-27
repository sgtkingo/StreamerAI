import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UpdateNotice } from "./UpdateNotice";
import { useUpdateSave } from "./updateSave";
import { trackUpdateWrite } from "../update-writes";

const shared = vi.hoisted(() => ({
  notify: (() => undefined) as (worker?: ServiceWorker) => void,
  reload: vi.fn(),
}));
vi.mock("./updateWorker", () => ({
  watchForUpdate: (
    ready: (registration: ServiceWorkerRegistration) => void,
  ) => {
    shared.notify = (worker) =>
      ready({
        waiting: worker ?? null,
        active: Object.assign(new EventTarget(), { state: "activated" }),
      } as unknown as ServiceWorkerRegistration);
  },
  reloadPage: shared.reload,
}));
beforeEach(() => {
  vi.stubGlobal("BroadcastChannel", undefined);
  shared.reload.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function PendingSetting({ save }: { save: () => Promise<void> }) {
  useUpdateSave(true, save);
  return <input aria-label="Setting" />;
}

it("keeps the app mounted on HTTP LAN servers without crypto.randomUUID", async () => {
  vi.stubGlobal("crypto", {
    getRandomValues: crypto.getRandomValues.bind(crypto),
  });
  render(
    <>
      <main>StreamerAI</main>
      <UpdateNotice />
    </>,
  );
  expect(screen.getByRole("main")).toBeVisible();
  act(() => shared.notify());
  fireEvent.click(screen.getByRole("button", { name: "Update now" }));
  await waitFor(() => expect(shared.reload).toHaveBeenCalledOnce());
});

it("saves on one click without a separate saved-work confirmation", async () => {
  let finish!: () => void;
  const save = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  render(
    <>
      <PendingSetting save={save} />
      <UpdateNotice />
    </>,
  );
  act(() => shared.notify());
  fireEvent.input(screen.getByLabelText("Setting"), {
    target: { value: "changed" },
  });
  expect(
    screen.queryByRole("button", { name: "I have saved my changes" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Update now" }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(shared.reload).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Updating…" })).toBeDisabled();
  await act(async () => finish());
  await waitFor(() => expect(shared.reload).toHaveBeenCalledOnce());
});

it("keeps the page open on save failure and allows a single-click retry", async () => {
  const save = vi
    .fn(async () => undefined)
    .mockRejectedValueOnce(new Error("offline"));
  render(
    <>
      <PendingSetting save={save} />
      <UpdateNotice />
    </>,
  );
  act(() => shared.notify());
  fireEvent.click(screen.getByRole("button", { name: "Update now" }));
  await screen.findByRole("alert");
  expect(shared.reload).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Retry update" }));
  await waitFor(() => expect(shared.reload).toHaveBeenCalledOnce());
});

it("does not mistake search or login fields for settings or submit arbitrary forms", async () => {
  const submit = vi.fn((event: React.FormEvent) => event.preventDefault());
  render(
    <>
      <form onSubmit={submit}>
        <input aria-label="Search" />
        <input aria-label="Login PIN" type="password" />
      </form>
      <UpdateNotice />
    </>,
  );
  act(() => shared.notify());
  fireEvent.input(screen.getByLabelText("Search"), {
    target: { value: "film" },
  });
  fireEvent.input(screen.getByLabelText("Login PIN"), {
    target: { value: "1234" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Update now" }));
  await waitFor(() => expect(shared.reload).toHaveBeenCalledOnce());
  expect(submit).not.toHaveBeenCalled();
});

it("reloads after activation without a controllerchange and unlocks if navigation stalls", async () => {
  vi.useFakeTimers();
  const worker = Object.assign(new EventTarget(), {
    state: "installed",
    postMessage: vi.fn(),
  });
  const root = document.createElement("div");
  root.id = "root";
  document.body.append(root);
  render(
    <>
      <main>App</main>
      <UpdateNotice />
    </>,
    { container: root },
  );
  const app = screen.getByRole("main");
  app.inert = false;
  act(() => shared.notify(worker as unknown as ServiceWorker));
  fireEvent.click(screen.getByRole("button", { name: "Update now" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  expect(app.inert).toBe(true);
  expect(screen.getByRole("status")).toHaveTextContent("Activating the update");
  expect(worker.postMessage).toHaveBeenCalledOnce();
  expect(shared.reload).not.toHaveBeenCalled();
  worker.state = "activated";
  await act(async () => {
    worker.dispatchEvent(new Event("statechange"));
  });
  expect(shared.reload).toHaveBeenCalledOnce();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10_000);
  });
  expect(screen.getByRole("alert")).toHaveTextContent(/did not reload/);
  expect(screen.getByRole("button", { name: "Retry update" })).toBeEnabled();
  expect(app.inert).toBe(false);
  expect(shared.reload).toHaveBeenCalledOnce();
});

it("recovers from a stalled worker and retries after a page cache restore", async () => {
  vi.useFakeTimers();
  const worker = Object.assign(new EventTarget(), {
    state: "installed",
    postMessage: vi.fn(),
  });
  render(<UpdateNotice />);
  act(() => shared.notify(worker as unknown as ServiceWorker));
  fireEvent.click(screen.getByRole("button", { name: "Update now" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(21_000);
  });
  expect(screen.getByRole("alert")).toHaveTextContent(
    /Activation took too long/,
  );
  const attempts = worker.postMessage.mock.calls.length;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3_000);
  });
  expect(worker.postMessage).toHaveBeenCalledTimes(attempts);
  act(() => {
    worker.state = "activated";
    worker.dispatchEvent(new Event("statechange"));
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new Event("pageshow"));
  });
  expect(shared.reload).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Retry update" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  expect(shared.reload).toHaveBeenCalledOnce();
});

it("does not save or reload late when a pending API write outlives the update", async () => {
  vi.useFakeTimers();
  let finish!: () => void;
  const write = trackUpdateWrite(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  const save = vi.fn(async () => undefined);
  render(
    <>
      <PendingSetting save={save} />
      <UpdateNotice />
    </>,
  );
  act(() => shared.notify());
  fireEvent.click(screen.getByRole("button", { name: "Update now" }));
  expect(screen.getByRole("status")).toHaveTextContent("Saving changes");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(31_000);
  });
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Saving changes took too long",
  );
  finish();
  await write;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(100);
  });
  expect(save).not.toHaveBeenCalled();
  expect(shared.reload).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Retry update" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  expect(save).toHaveBeenCalledOnce();
  expect(shared.reload).toHaveBeenCalledOnce();
});
