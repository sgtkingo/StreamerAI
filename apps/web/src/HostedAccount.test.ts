import { afterEach, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { waitFor } from "@testing-library/react";
import { browserScript, page } from "../../cloud/src/pages";
import {
  connectionPage,
  connectionScript,
  connectionStyles,
} from "../../cloud/src/connection-page";

it.each([
  ["manual", false],
  ["qr", false],
  ["manual", true],
  ["qr", true],
] as const)(
  "confirms the server before opening a %s invitation (WARP %s)",
  async (mode, requiresWarp) => {
    const key = "a".repeat(64);
    const origin = "https://home.example.test";
    const serverId = "1678ab34-478d-442d-ad10-b5c0d8c49375";
    const expiresAt = Date.now() + 300000;
    const warpTeam = mode === "qr" ? "family-1" : undefined;
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        Response.json({ origin, serverId, requiresWarp, warpTeam, expiresAt }),
      );
    vi.stubGlobal("fetch", fetcher);
    window.history.replaceState(
      {},
      "",
      "/connect" + (mode === "qr" ? "#" + key : ""),
    );
    document.body.innerHTML = new DOMParser().parseFromString(
      connectionPage,
      "text/html",
    ).body.innerHTML;
    new Function(connectionScript)();
    const code = document.querySelector<HTMLInputElement>("#code")!;
    if (mode === "manual") {
      code.value = "012345";
      document.querySelector("form")!.requestSubmit();
    }
    await waitFor(() =>
      expect(document.querySelector("#destination")).toHaveTextContent(origin),
    );
    expect(window.location.hash).toBe("");
    expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toEqual(
      mode === "qr" ? { key } : { code: "012345" },
    );
    const app = document.querySelector<HTMLAnchorElement>("#open-app")!;
    const warning = document.querySelector("#warp-required");
    if (requiresWarp) expect(warning).toBeVisible();
    else expect(warning).not.toBeVisible();
    expect(new URL(app.href).searchParams.get("warp")).toBe(
      requiresWarp ? "1" : null,
    );
    const params = new URL(app.href).searchParams;
    const withTeam = requiresWarp && mode === "qr";
    expect(params.get("warpTeam")).toBe(withTeam ? "family-1" : null);
    expect(params.get("expiresAt")).toBe(withTeam ? String(expiresAt) : null);
    if (withTeam)
      expect(document.querySelector("#warp-team")).toHaveTextContent(
        "family-1",
      );
    const browser = document.querySelector<HTMLAnchorElement>("#open-browser")!;
    expect(new URL(app.href).searchParams.get("invitation")).toBe(
      mode === "qr" ? key : "manual",
    );
    expect(new URL(browser.href).origin).toBe(origin);
    expect(new URLSearchParams(browser.hash.slice(1)).get("connect")).toBe(
      mode === "qr" ? key : "manual",
    );
    document.querySelector<HTMLButtonElement>("#back")!.click();
    expect(code).toHaveFocus();
    expect(code).toHaveValue("");
    expect(app).not.toHaveAttribute("href");
    expect(browser).not.toHaveAttribute("href");
  },
);

const appleStore = "https://apps.apple.com/app/id6443476492";
const playStore =
  "https://play.google.com/store/apps/details?id=com.cloudflare.cloudflareoneagent";
const enrollment = "cf1app://oneapp.cloudflare.com/team?name=family-1";
const androidIntent =
  "intent://oneapp.cloudflare.com/team?name=family-1#Intent;scheme=cf1app;package=com.cloudflare.cloudflareoneagent;S.browser_fallback_url=" +
  encodeURIComponent(playStore) +
  ";end";

async function mobileInvitation(
  userAgent: string,
  team: string | null,
  qr = false,
  requiresWarp = true,
  maxTouchPoints = 5,
) {
  vi.stubGlobal("navigator", { userAgent, maxTouchPoints });
  const result = {
    origin: "https://private.example.test:8445",
    serverId: "1678ab34-478d-442d-ad10-b5c0d8c49375",
    requiresWarp,
    warpTeam: team,
    expiresAt: Date.now() + 300000,
  };
  const fetcher = vi.fn().mockResolvedValue(Response.json(result));
  vi.stubGlobal("fetch", fetcher);
  window.history.replaceState(
    {},
    "",
    "/connect" + (qr ? "#" + "a".repeat(64) : ""),
  );
  document.body.innerHTML = new DOMParser().parseFromString(
    connectionPage,
    "text/html",
  ).body.innerHTML;
  const style = document.createElement("style");
  style.textContent = connectionStyles;
  document.body.append(style);
  new Function(connectionScript)();
  if (!qr) {
    document.querySelector<HTMLInputElement>("#code")!.value = "012345";
    document.querySelector("form")!.requestSubmit();
  }
  await waitFor(() =>
    expect(document.getElementById("heading")).not.toHaveTextContent("Finding"),
  );
  expect(fetcher).toHaveBeenCalledOnce();
  return {
    open: document.getElementById("warp-open"),
    store: document.getElementById("warp-store"),
    result,
  };
}

it.each([
  ["iPhone Safari", appleStore, enrollment, true],
  ["iPad Safari", appleStore, enrollment, false],
  ["Macintosh Safari", appleStore, enrollment, true],
  ["Android Chrome/145 Mobile", playStore, androidIntent, false],
  ["Android Chrome/145 Tablet", playStore, androidIntent, true],
  ["Android Firefox/145", playStore, enrollment, true],
] as const)(
  "offers team-only enrollment and a separate store on %s",
  async (ua, url, link, qr) => {
    const { open, store } = await mobileInvitation(ua, "family-1", qr);
    expect(open).toBeVisible();
    expect(open).toHaveAttribute("href", link);
    expect(store).toHaveAttribute("href", url);
    expect(store).toHaveAttribute("rel", "noopener noreferrer");
    const app = document.getElementById("open-app")!;
    expect(getComputedStyle(app).display).toBe(
      url === appleStore ? "none" : "block",
    );
    if (url === appleStore) expect(app).not.toHaveAttribute("href");
    expect(document.getElementById("open-browser")).toBeVisible();
    expect(location.hash).toBe("");
    document.getElementById("back")!.click();
    expect(open).not.toHaveAttribute("href");
    expect(store).not.toHaveAttribute("href");
  },
);

it("offers manual setup without a team and never exposes mobile actions for ordinary invitations", async () => {
  const manual = await mobileInvitation("iPhone", null);
  expect(manual.open).not.toBeVisible();
  expect(manual.store).toHaveAttribute("href", appleStore);
  expect(document.getElementById("warp-instructions")).toHaveTextContent(
    "Ask the server owner",
  );
  const ordinary = await mobileInvitation(
    "Android Chrome/145",
    "ignored",
    false,
    false,
  );
  expect(ordinary.open).not.toHaveAttribute("href");
  expect(ordinary.store).not.toHaveAttribute("href");
  expect(document.getElementById("warp-required")).not.toBeVisible();
});

it("rejects organization names that could add intent parameters", async () => {
  const { open, store } = await mobileInvitation(
    "Android Chrome/145",
    "team#Intent;package=other;end",
  );
  expect(document.getElementById("message")).toHaveTextContent(
    "Invalid Cloudflare organization",
  );
  expect(open).not.toHaveAttribute("href");
  expect(store).not.toHaveAttribute("href");
});

it("keeps the desktop flow on a Mac without a touchscreen", async () => {
  const { open, store } = await mobileInvitation(
    "Macintosh Safari",
    "family-1",
    false,
    true,
    0,
  );
  expect(open).not.toHaveAttribute("href");
  expect(store).not.toHaveAttribute("href");
  expect(document.getElementById("open-app")).toBeVisible();
  expect(document.getElementById("warp-desktop")).toBeVisible();
});

it("preserves the QR on return from the agent until it expires", async () => {
  const { result } = await mobileInvitation("iPhone", "family-1", true);
  const browser = document.getElementById("open-browser");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(browser).toHaveAttribute("href");
  vi.spyOn(Date, "now").mockReturnValue(result.expiresAt);
  window.dispatchEvent(new Event("pageshow"));
  expect(browser).not.toHaveAttribute("href");
  expect(document.getElementById("code")).toBeVisible();
  expect(document.getElementById("message")).toHaveTextContent("expired");
});

afterEach(() => {
  if (vi.isFakeTimers()) vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState({}, "", "/");
  document.body.innerHTML = "";
});

function login() {
  window.history.replaceState({}, "", "/login");
  const parsed = new DOMParser().parseFromString(
    page("login", true),
    "text/html",
  );
  document.body.innerHTML = parsed.body.innerHTML;
  document.body.dataset.page = "login";
  new Function(browserScript)();
  (document.getElementById("login-email") as HTMLInputElement).value =
    "owner@example.test";
}

it("keeps provider sign-in on the hosted page and explains local access in a quiet tip", () => {
  const document = new DOMParser().parseFromString(
    page("login", true),
    "text/html",
  );
  expect(document.querySelector("#google.google-button svg")).not.toBeNull();
  expect(
    document.querySelector("#email-form input[type=email]"),
  ).not.toBeNull();
  expect(document.querySelector(".login-tip h2")?.textContent).toBe(
    "Věděli jste, že?",
  );
  expect(document.querySelector(".login-tip")?.textContent).toContain(
    "bez registrace",
  );
  expect(document.body.textContent).not.toContain(
    "Apple přihlášení připravujeme.",
  );
});

it("keeps household PIN and device management on the home server", () => {
  const document = new DOMParser().parseFromString(
    page("account", true),
    "text/html",
  );
  expect(document.querySelector("#households")).not.toBeNull();
  expect(document.querySelector("#household-owner-form")).not.toBeNull();
  expect(document.querySelector("#master-pin-form")).toBeNull();
  expect(document.querySelector("#pin-resets")).toBeNull();
  expect(document.querySelector('a[href="/device"]')).not.toBeNull();
});

it("reveals the email sign-in form and focuses its input on request", () => {
  login();
  const fields = document.getElementById("email-fields")!;
  const button = document.getElementById("email-open")!;
  expect(fields).toHaveAttribute("hidden");
  expect(button).toHaveAttribute("aria-expanded", "false");
  button.click();
  expect(fields).not.toHaveAttribute("hidden");
  expect(button).toHaveAttribute("hidden");
  expect(document.getElementById("login-email")).toHaveFocus();
});

it("shows sign-in code feedback beside the form and permits a new code only after its countdown", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn().mockResolvedValue(Response.json({ success: true }));
  vi.stubGlobal("fetch", fetcher);
  login();
  const form = document.getElementById("email-form")!;
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  await vi.advanceTimersByTimeAsync(0);
  expect(document.getElementById("otp-form")).not.toHaveAttribute("hidden");
  expect(form).toHaveAttribute("hidden");
  expect(document.getElementById("verify-email")).toBeDisabled();
  expect(document.getElementById("login-feedback")!.textContent).toContain(
    "owner@example.test",
  );
  expect(document.getElementById("login-feedback")!.textContent).toContain(
    "Spam",
  );
  expect(document.getElementById("resend-email")).toHaveTextContent("60 s");
  document.getElementById("resend-email")!.click();
  expect(fetcher).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(document.getElementById("resend-email")).not.toBeDisabled();
  expect(document.getElementById("resend-email")).toHaveTextContent(
    "Poslat nový kód",
  );
  document.getElementById("resend-email")!.click();
  await vi.advanceTimersByTimeAsync(0);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("submits an eight-digit code once, allows a failed attempt to be corrected, and changes email", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ success: true }))
    .mockResolvedValueOnce(
      Response.json({ error: "invalid_otp" }, { status: 400 }),
    );
  vi.stubGlobal("fetch", fetcher);
  login();
  document
    .getElementById("email-form")!
    .dispatchEvent(new Event("submit", { cancelable: true }));
  await waitFor(() =>
    expect(document.getElementById("otp-form")).not.toHaveAttribute("hidden"),
  );
  const input = document.getElementById("login-otp") as HTMLInputElement;
  input.value = "1234567";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  expect(document.getElementById("verify-email")).toBeDisabled();
  expect(fetcher).toHaveBeenCalledTimes(1);
  input.value = "12345678";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
    email: "owner@example.test",
    otp: "12345678",
  });
  await waitFor(() =>
    expect(document.getElementById("login-feedback")).toHaveTextContent(
      "Kód není platný",
    ),
  );
  expect(document.getElementById("verify-email")).not.toBeDisabled();
  document.getElementById("change-email")!.click();
  expect(document.getElementById("otp-form")).toHaveAttribute("hidden");
  expect(document.getElementById("email-form")).not.toHaveAttribute("hidden");
  const email = document.getElementById("login-email") as HTMLInputElement;
  expect(email).toHaveFocus();
  expect(email.value).toBe("owner@example.test");
  email.value = "other@example.test";
  expect(email.value).toBe("other@example.test");
});

it.each([503, 429])(
  "shows sign-in send failure %i beside the form instead of offering an unsent code",
  async (status) => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json(
            { error: status === 429 ? "rate_limited" : "email_unavailable" },
            { status, headers: { "retry-after": "120" } },
          ),
        ),
    );
    login();
    document
      .getElementById("email-form")!
      .dispatchEvent(new Event("submit", { cancelable: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(document.getElementById("otp-form")).toHaveAttribute("hidden");
    expect(document.getElementById("login-feedback")!.textContent).toContain(
      status === 429 ? "2 min" : "nepodařilo odeslat",
    );
    if (status === 429) {
      expect(document.getElementById("send-email")).toBeDisabled();
      await vi.advanceTimersByTimeAsync(120_000);
    }
    expect(document.getElementById("send-email")).not.toBeDisabled();
  },
);

function portal(redirect?: ReturnType<typeof vi.fn>) {
  window.history.replaceState({}, "", "/account?account_id=owner-a");
  const parsed = new DOMParser().parseFromString(page("account"), "text/html");
  document.body.innerHTML = parsed.body.innerHTML;
  document.body.dataset.page = "account";
  if (redirect)
    new Function("location", browserScript)({
      search: window.location.search,
      origin: window.location.origin,
      assign: redirect,
      replace: redirect,
    });
  else new Function(browserScript)();
}

it("stops linking when the portal is signed in as a different owner", async () => {
  const fetcher = vi.fn().mockResolvedValue(
    Response.json({
      id: "owner-b",
      name: "Other owner",
      email: "other@example.test",
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  portal();
  await waitFor(() =>
    expect(document.getElementById("message")!.textContent).toContain(
      "jiný účet",
    ),
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(document.getElementById("link-google")).toHaveAttribute("hidden");
  expect(document.getElementById("enable-email")).toHaveAttribute("hidden");
  expect(document.getElementById("login-again")).toHaveAttribute(
    "href",
    "/login",
  );
});

it("shows existing Google enrollment and displays a resend limit next to its e-mail button", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      if (path === "/v1/account")
        return Response.json({
          id: "owner-a",
          name: "Owner",
          email: "owner@example.test",
        });
      if (path === "/v1/account/email-login")
        return Response.json({
          available: true,
          enabled: false,
          googleLinked: true,
        });
      if (path === "/v1/account/email-login/code")
        return Response.json(
          { error: "rate_limited" },
          { status: 429, headers: { "retry-after": "1200" } },
        );
      if (path === "/v1/households") return Response.json({ households: [] });
      if (path === "/v1/household-requests")
        return Response.json({ requests: [] });
      if (path === "/v1/profiles") return Response.json({ profiles: [] });
      if (path === "/v1/transfers") return Response.json({ transfers: [] });
      if (path === "/v1/merges") return Response.json({ merges: [] });
      if (path === "/v1/account/master-pin")
        return Response.json({ setupRequired: false });
      if (path === "/v1/account/pin-resets")
        return Response.json({ requests: [] });
      if (path === "/v1/device/pending") return Response.json({ pairings: [] });
      throw new Error("Unexpected request");
    }),
  );
  portal();
  await waitFor(() =>
    expect(document.getElementById("enable-email")).not.toHaveAttribute(
      "hidden",
    ),
  );
  expect(document.getElementById("link-google")).toHaveAttribute("hidden");
  expect(document.getElementById("google-status")!.textContent).toContain(
    "Účet je propojen",
  );
  document.getElementById("enable-email")!.click();
  await waitFor(() =>
    expect(document.getElementById("email-feedback")!.textContent).toContain(
      "20 min",
    ),
  );
  expect(document.getElementById("enable-email")).not.toBeDisabled();
});

function portalFetcher(failure?: string) {
  return vi.fn(async (path: string, options?: RequestInit) => {
    if (path === "/v1/account")
      return Response.json({
        id: "owner-a",
        name: "Owner",
        email: "owner@example.test",
      });
    if (path === "/v1/account/email-login" && options?.method !== "DELETE")
      return Response.json({
        available: true,
        enabled: true,
        googleLinked: true,
      });
    if (path === "/v1/account/email-login" && options?.method === "DELETE")
      return Response.json(
        { error: failure },
        { status: failure === "reauth_required" ? 403 : 409 },
      );
    if (path === "/v1/households")
      return Response.json({
        households: [
          {
            id: "home-1",
            name: "Home",
            hasBackup: true,
            lastBackupAt: Date.now(),
          },
        ],
      });
    if (path === "/v1/household-requests")
      return Response.json({ requests: [] });
    if (path === "/v1/households/home-1/pin-resets")
      return Response.json({ requests: [] });
    if (path === "/v1/households/home-1/profiles")
      return Response.json({ profiles: [] });
    if (
      path === "/v1/households/home-1/connection" &&
      options?.method === "DELETE"
    )
      return Response.json({ ok: true });
    throw new Error("Unexpected request " + path);
  });
}

function enableDialog() {
  const dialog = document.getElementById("confirm-dialog") as HTMLDialogElement;
  dialog.showModal = () => dialog.setAttribute("open", "");
  dialog.close = () => {
    dialog.removeAttribute("open");
    dialog.dispatchEvent(new Event("close"));
  };
  return dialog;
}

it("approves a server connection without creating a household Master PIN", async () => {
  vi.stubGlobal("crypto", webcrypto);
  const derive = vi.spyOn(webcrypto.subtle, "deriveBits");
  const fetcher = vi.fn(async (path: string) => {
    if (path === "/v1/account")
      return Response.json({ id: "owner-a", name: "Owner" });
    if (path.startsWith("/v1/device/verify?"))
      return Response.json({
        user_code: "ABCD-2345",
        device_name: "Home server",
        purpose: "login",
      });
    if (path === "/v1/device/claim" || path === "/v1/device/approve")
      return Response.json({ ok: true });
    throw new Error("Unexpected request " + path);
  });
  vi.stubGlobal("fetch", fetcher);
  window.history.replaceState({}, "", "/device?user_code=ABCD-2345");
  const parsed = new DOMParser().parseFromString(page("device"), "text/html");
  document.body.innerHTML = parsed.body.innerHTML;
  document.body.dataset.page = "device";
  new Function(browserScript)();
  await waitFor(() =>
    expect(document.getElementById("approval")).not.toHaveAttribute("hidden"),
  );
  document.getElementById("approve")!.click();
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      "/v1/device/approve",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ user_code: "ABCD-2345", approve: true }),
      }),
    ),
  );
  expect(derive).not.toHaveBeenCalled();
  expect(fetcher.mock.calls.some(([path]) => path.includes("master-pin"))).toBe(
    false,
  );
});

it("starts a household merge after confirmation without requesting approval", async () => {
  const base = portalFetcher();
  const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
    if (path === "/v1/households")
      return Response.json({
        households: [
          { id: "home-1", name: "Home" },
          { id: "home-2", name: "Cottage" },
          { id: "home-3", name: "Merged", mergedInto: "home-1" },
        ],
      });
    if (
      path === "/v1/households/home-2/pin-resets" ||
      path === "/v1/households/home-3/pin-resets"
    )
      return Response.json({ requests: [] });
    if (path === "/v1/households/home-1/merge")
      return Response.json({ ok: true });
    return base(path, options);
  });
  vi.stubGlobal("fetch", fetcher);
  portal();
  const dialog = enableDialog();
  await waitFor(() =>
    expect(document.querySelector("#merge-household option")).not.toBeNull(),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  const target = document.getElementById(
    "merge-target-household",
  ) as HTMLSelectElement;
  expect([...target.options].map((option) => option.value)).toEqual(["home-2"]);
  expect(
    (document.getElementById("profile-target-household") as HTMLSelectElement)
      .value,
  ).toBe("home-2");
  document
    .getElementById("household-merge-form")!
    .dispatchEvent(new Event("submit", { cancelable: true }));
  expect(dialog).toHaveTextContent("Home → Cottage");
  expect(fetcher).not.toHaveBeenCalledWith(
    "/v1/households/home-1/merge",
    expect.anything(),
  );
  document.getElementById("confirm-action")!.click();
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      "/v1/households/home-1/merge",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ targetHouseholdId: "home-2" }),
      }),
    ),
  );
  await waitFor(() =>
    expect(
      document.getElementById("household-operation-feedback"),
    ).toHaveTextContent("Domácnosti byly sloučeny"),
  );
  const source = document.getElementById(
    "merge-household",
  ) as HTMLSelectElement;
  source.value = "home-2";
  source.dispatchEvent(new Event("change"));
  expect([...target.options].map((option) => option.value)).toEqual(["home-1"]);
});

it("disables transfers and merges when no other owned household is available", async () => {
  vi.stubGlobal("fetch", portalFetcher());
  portal();
  await waitFor(() =>
    expect(
      document.querySelector("#merge-target-household option"),
    ).not.toBeNull(),
  );
  for (const formId of ["household-profile-form", "household-merge-form"]) {
    const form = document.getElementById(formId) as HTMLFormElement;
    const target = form.querySelector<HTMLSelectElement>(
      "select[id$='target-household']",
    )!;
    expect(target).toBeDisabled();
    expect(target).toHaveValue("");
    expect(form.querySelector("button[type=submit]")).toBeDisabled();
  }
});

it("shows an internal encrypted merge as work to finish instead of an approval request", async () => {
  const base = portalFetcher();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, options?: RequestInit) => {
      if (path === "/v1/household-requests")
        return Response.json({
          requests: [
            {
              id: "merge-1",
              kind: "merge",
              requiresLocalImport: true,
              source_account_id: "owner-a",
              target_account_id: "owner-a",
              source_name: "Home",
              target_name: "Cottage",
            },
          ],
        });
      return base(path, options);
    }),
  );
  portal();
  await waitFor(() =>
    expect(document.getElementById("household-operations")).not.toHaveAttribute(
      "hidden",
    ),
  );
  expect(
    document.getElementById("household-operations-list"),
  ).toHaveTextContent("Home → Cottage");
  expect(
    document.getElementById("household-operations-list"),
  ).toHaveTextContent("Master PINu");
  expect(document.getElementById("household-requests")).toHaveTextContent(
    "Žádné čekající žádosti.",
  );
  expect(document.getElementById("household-requests")).not.toHaveTextContent(
    "Home → Cottage",
  );
});

it("requires confirmation before deleting the cloud account and redirects to reauthenticate", async () => {
  const base = portalFetcher();
  const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
    if (path === "/v1/account" && options?.method === "DELETE")
      return Response.json({ error: "reauth_required" }, { status: 403 });
    return base(path, options);
  });
  vi.stubGlobal("fetch", fetcher);
  const redirect = vi.fn();
  portal(redirect);
  const dialog = enableDialog();
  await waitFor(() =>
    expect(document.getElementById("delete-account")).toBeEnabled(),
  );
  await waitFor(() =>
    expect(
      document.querySelector("#households-list .approval-card"),
    ).not.toBeNull(),
  );
  document.getElementById("delete-account")!.click();
  expect(dialog).toHaveTextContent(
    "Místní data na domácích serverech zůstanou zachována",
  );
  document.getElementById("confirm-cancel")!.click();
  await Promise.resolve();
  expect(fetcher).not.toHaveBeenCalledWith(
    "/v1/account",
    expect.objectContaining({ method: "DELETE" }),
  );
  document.getElementById("delete-account")!.click();
  document.getElementById("confirm-action")!.click();
  await waitFor(() =>
    expect(redirect).toHaveBeenCalledWith("/login?account_id=owner-a"),
  );
});

it("asks before disconnecting a household server and keeps its data when cancelled", async () => {
  const fetcher = portalFetcher();
  vi.stubGlobal("fetch", fetcher);
  portal();
  const dialog = enableDialog();
  const findButton = () =>
    Array.from(
      document.querySelectorAll<HTMLButtonElement>("#households-list button"),
    )[0];
  await waitFor(() => expect(findButton()).toBeDefined());
  findButton().click();
  expect(dialog).toHaveAttribute("open");
  document.getElementById("confirm-cancel")!.click();
  await waitFor(() => expect(findButton()).toBeEnabled());
  expect(fetcher).not.toHaveBeenCalledWith(
    "/v1/households/home-1/connection",
    expect.anything(),
  );
  findButton().click();
  document.getElementById("confirm-action")!.click();
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      "/v1/households/home-1/connection",
      expect.objectContaining({ method: "DELETE" }),
    ),
  );
});

it("redirects to reauthenticate when household disconnect requires it", async () => {
  const base = portalFetcher();
  const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
    if (
      path === "/v1/households/home-1/connection" &&
      options?.method === "DELETE"
    )
      return Response.json({ error: "reauth_required" }, { status: 403 });
    return base(path, options);
  });
  vi.stubGlobal("fetch", fetcher);
  const redirect = vi.fn();
  portal(redirect);
  enableDialog();
  const disconnect = await waitFor(() => {
    const button = Array.from(
      document.querySelectorAll<HTMLButtonElement>("#households-list button"),
    ).find((item) => item.textContent === "Odpojit server");
    expect(button).toBeDefined();
    return button!;
  });
  disconnect.click();
  document.getElementById("confirm-action")!.click();
  await waitFor(() =>
    expect(redirect).toHaveBeenCalledWith("/login?account_id=owner-a"),
  );
});

it("shows a disconnected server while keeping the household visible", async () => {
  const base = portalFetcher();
  let connected = true;
  const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
    if (path === "/v1/households")
      return Response.json({
        households: [
          { id: "home-1", name: "Home", serverConnected: connected },
        ],
      });
    if (
      path === "/v1/households/home-1/connection" &&
      options?.method === "DELETE"
    ) {
      connected = false;
      return Response.json({ ok: true });
    }
    return base(path, options);
  });
  vi.stubGlobal("fetch", fetcher);
  portal();
  enableDialog();
  await waitFor(() =>
    expect(document.querySelector("#households-list button")).not.toBeNull(),
  );
  document.querySelector<HTMLButtonElement>("#households-list button")!.click();
  document.getElementById("confirm-action")!.click();
  await waitFor(() =>
    expect(document.getElementById("households-list")).toHaveTextContent(
      "Server není připojen ke cloudu",
    ),
  );
  expect(document.getElementById("households-list")).toHaveTextContent("Home");
  expect(
    document.querySelector(
      "#households-list button[aria-label^='Smazat domácnost']",
    ),
  ).not.toBeNull();
  expect(
    Array.from(document.querySelectorAll("#households-list button")).some(
      (button) => button.textContent === "Odpojit server",
    ),
  ).toBe(false);
});

it("confirms cloud household deletion and preserves it on cancellation", async () => {
  const base = portalFetcher();
  let deleted = false;
  const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
    if (path === "/v1/households/home-1" && options?.method === "DELETE") {
      deleted = true;
      return Response.json({ ok: true });
    }
    if (path === "/v1/households" && deleted)
      return Response.json({ households: [] });
    return base(path, options);
  });
  vi.stubGlobal("fetch", fetcher);
  portal();
  const dialog = enableDialog();
  await waitFor(() =>
    expect(
      document.querySelector("#households-list .household-delete"),
    ).not.toBeNull(),
  );
  const trash = document.querySelector<HTMLButtonElement>(
    "#households-list .household-delete",
  )!;
  expect(trash).toHaveAccessibleName("Smazat domácnost Home z cloudu");
  trash.click();
  expect(dialog).toHaveTextContent("Home");
  expect(dialog).toHaveTextContent("Místní domácnost zůstane na serveru");
  document.getElementById("confirm-cancel")!.click();
  await waitFor(() => expect(trash).toBeEnabled());
  expect(deleted).toBe(false);
  trash.click();
  document.getElementById("confirm-action")!.click();
  await waitFor(() => expect(deleted).toBe(true));
  await waitFor(() =>
    expect(document.getElementById("households-list")).not.toHaveTextContent(
      "Home",
    ),
  );
});

it.each([["last_sign_in_method", "Poslední způsob přihlášení nelze odebrat"]])(
  "shows %s when disabling a sign-in method",
  async (failure, expected) => {
    const fetcher = portalFetcher(failure);
    vi.stubGlobal("fetch", fetcher);
    portal();
    enableDialog();
    await waitFor(() =>
      expect(document.getElementById("disable-email")).not.toHaveAttribute(
        "hidden",
      ),
    );
    document.getElementById("disable-email")!.click();
    expect(fetcher).not.toHaveBeenCalledWith(
      "/v1/account/email-login",
      expect.objectContaining({ method: "DELETE" }),
    );
    document.getElementById("confirm-action")!.click();
    await waitFor(() =>
      expect(document.getElementById("email-feedback")).toHaveTextContent(
        expected,
      ),
    );
    expect(document.getElementById("disable-email")).not.toHaveAttribute(
      "hidden",
    );
    expect(document.getElementById("reauth-help")).toBeNull();
  },
);

it("redirects to reauthenticate when a method change requires it", async () => {
  vi.stubGlobal("fetch", portalFetcher("reauth_required"));
  const redirect = vi.fn();
  portal(redirect);
  enableDialog();
  await waitFor(() =>
    expect(document.getElementById("disable-email")).not.toHaveAttribute(
      "hidden",
    ),
  );
  expect(redirect).not.toHaveBeenCalled();
  document.getElementById("disable-email")!.click();
  document.getElementById("confirm-action")!.click();
  await waitFor(() =>
    expect(redirect).toHaveBeenCalledWith("/login?account_id=owner-a"),
  );
});

it.each(["enable-email", "confirm-email", "link-google"])(
  "offers reauthentication when %s needs a fresh session",
  async (action) => {
    const base = portalFetcher();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string, options?: RequestInit) => {
        if (
          path === "/v1/account/email-login" &&
          options?.method !== "DELETE"
        ) {
          return Response.json({
            available: true,
            enabled: false,
            googleLinked: action !== "link-google",
          });
        }
        if (
          [
            "/v1/account/email-login/code",
            "/v1/account/email-login/confirm",
            "/api/auth/link-social",
          ].includes(path)
        ) {
          return Response.json({ error: "reauth_required" }, { status: 403 });
        }
        return base(path, options);
      }),
    );
    const redirect = vi.fn();
    portal(redirect);
    const target = action === "link-google" ? "link-google" : "enable-email";
    await waitFor(() =>
      expect(document.getElementById(target)).not.toHaveAttribute("hidden"),
    );
    if (action === "confirm-email") {
      document
        .getElementById("enable-email-form")!
        .dispatchEvent(new Event("submit", { cancelable: true }));
    } else {
      document.getElementById(target)!.click();
    }
    await waitFor(() =>
      expect(redirect).toHaveBeenCalledWith("/login?account_id=owner-a"),
    );
  },
);
