import { afterEach, expect, it, vi } from "vitest";
import { watchForUpdate } from "./updateWorker";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("offers an existing waiting update even when the page has no controller", async () => {
  vi.stubEnv("PROD", true);
  const registration = Object.assign(new EventTarget(), {
    waiting: new EventTarget(),
    active: new EventTarget(),
  });
  const register = vi.fn(async () => registration);
  vi.stubGlobal("navigator", { serviceWorker: { register, controller: null } });
  const ready = vi.fn();
  const stop = watchForUpdate(ready);
  await Promise.resolve();
  expect(register).toHaveBeenCalledWith("/sw.js");
  expect(ready).toHaveBeenCalledWith(registration);
  stop?.();
});

it("ignores first installation, observes later updates and detaches on cleanup", async () => {
  vi.stubEnv("PROD", true);
  const registration = Object.assign(new EventTarget(), {
    installing: new EventTarget(),
    waiting: null as EventTarget | null,
    active: null as EventTarget | null,
  });
  vi.stubGlobal("navigator", {
    serviceWorker: { register: async () => registration },
  });
  const ready = vi.fn();
  const stop = watchForUpdate(ready);
  await Promise.resolve();
  registration.waiting = registration.installing;
  registration.installing.dispatchEvent(new Event("statechange"));
  expect(ready).not.toHaveBeenCalled();
  registration.active = registration.waiting;
  registration.waiting = null;
  registration.installing = new EventTarget();
  registration.dispatchEvent(new Event("updatefound"));
  registration.waiting = registration.installing;
  registration.installing.dispatchEvent(new Event("statechange"));
  expect(ready).toHaveBeenCalledOnce();
  stop?.();
  registration.installing.dispatchEvent(new Event("statechange"));
  registration.dispatchEvent(new Event("updatefound"));
  expect(ready).toHaveBeenCalledOnce();
});
