import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { activateUpdate } from "./activateUpdate";

class WaitingWorker extends EventTarget {
  state = "installed";
  postMessage = vi.fn();
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("waits for real activation and retries messages while the worker is still waiting", async () => {
  const worker = new WaitingWorker();
  const registration = {
    waiting: worker,
  } as unknown as ServiceWorkerRegistration;
  let finished = false;
  const operation = activateUpdate(
    registration,
    new AbortController().signal,
  ).then(() => {
    finished = true;
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(finished).toBe(false);
  expect(worker.postMessage).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1000);
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
  worker.state = "activated";
  worker.dispatchEvent(new Event("statechange"));
  await operation;
  expect(finished).toBe(true);
  await vi.advanceTimersByTimeAsync(5000);
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
});

it("reports a redundant worker and stops retries", async () => {
  const worker = new WaitingWorker();
  const registration = {
    waiting: worker,
  } as unknown as ServiceWorkerRegistration;
  const result = activateUpdate(
    registration,
    new AbortController().signal,
  ).catch((error: Error) => error);
  await vi.advanceTimersByTimeAsync(0);
  worker.state = "redundant";
  worker.dispatchEvent(new Event("statechange"));
  expect(((await result) as Error).message).toMatch(/could not be activated/);
  await vi.advanceTimersByTimeAsync(5000);
  expect(worker.postMessage).toHaveBeenCalledOnce();
});

it("stops posting SKIP_WAITING on cancellation and ignores late activation", async () => {
  const worker = new WaitingWorker();
  const controller = new AbortController();
  const result = activateUpdate(
    { waiting: worker } as unknown as ServiceWorkerRegistration,
    controller.signal,
  );
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  worker.state = "activated";
  worker.dispatchEvent(new Event("statechange"));
  await vi.advanceTimersByTimeAsync(5000);
  expect(worker.postMessage).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
