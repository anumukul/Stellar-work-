// @vitest-environment node
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const serviceWorkerSource = readFileSync(
  new URL("../public/sw.js", import.meta.url),
  "utf-8",
);
const origin = "https://stellarwork.test";
type WorkerEvent = {
  request?: Request;
  respondWith?: (response: Promise<Response>) => void;
  waitUntil?: (promise: Promise<unknown>) => void;
};

function harness() {
  const listeners = new Map<string, (event: WorkerEvent) => void>();
  const cache = {
    match: vi
      .fn<(request: Request) => Promise<Response | undefined>>()
      .mockResolvedValue(undefined),
    add: vi.fn().mockResolvedValue(undefined),
    put: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(true),
  };
  const caches = {
    open: vi.fn().mockResolvedValue(cache),
    match: cache.match,
    keys: vi.fn().mockResolvedValue(["stellarwork-v1", "stellarwork-v2"]),
    delete: vi.fn().mockResolvedValue(true),
  };
  const fetch = vi
    .fn<(request: Request) => Promise<Response>>()
    .mockResolvedValue(new Response("fresh"));
  const warn = vi.fn();
  runInNewContext(serviceWorkerSource, {
    self: {
      addEventListener: (
        type: string,
        listener: (event: WorkerEvent) => void,
      ) => listeners.set(type, listener),
      location: { origin },
      skipWaiting: vi.fn(),
      clients: { claim: vi.fn() },
    },
    caches,
    fetch,
    Request,
    Response,
    URL,
    console: { warn },
  });
  function dispatch(request: Request) {
    let response: Promise<Response> | undefined;
    const respondWith = vi.fn((promise: Promise<Response>) => {
      response = promise;
    });
    listeners.get("fetch")!({ request, respondWith });
    return { respondWith, response };
  }
  async function lifecycle(type: string) {
    let pending: Promise<unknown> | undefined;
    listeners.get(type)!({
      waitUntil: (promise) => {
        pending = promise;
      },
    });
    await pending;
  }
  return { cache, caches, fetch, warn, dispatch, lifecycle };
}

function request(path = "/asset.js", init: RequestInit = {}) {
  return new Request(new URL(path, origin), { credentials: "omit", ...init });
}

describe("service worker install and activation", () => {
  it("continues installation when an individual precache asset fails", async () => {
    const sw = harness();
    sw.fetch.mockImplementation(async (req) => {
      if (new URL(req.url).pathname === "/manifest.json")
        throw new Error("Asset unavailable");
      return new Response("home");
    });
    await sw.lifecycle("install");
    expect(
      sw.fetch.mock.calls.map(([req]) => new URL(req.url).pathname).sort(),
    ).toEqual(["/", "/manifest.json"]);
    expect(
      sw.fetch.mock.calls.every(([req]) => req.credentials === "omit"),
    ).toBe(true);
    expect(sw.cache.put).toHaveBeenCalledTimes(1);
    expect(sw.warn).toHaveBeenCalledWith(
      "Failed to precache /manifest.json:",
      expect.any(Error),
    );
  });

  it("does not precache private responses and removes the old unsafe cache", async () => {
    const sw = harness();
    sw.fetch.mockResolvedValue(
      new Response("private", { headers: { "Cache-Control": "private" } }),
    );
    await sw.lifecycle("install");
    expect(sw.cache.put).not.toHaveBeenCalled();
    await sw.lifecycle("activate");
    expect(sw.caches.delete).toHaveBeenCalledExactlyOnceWith("stellarwork-v1");
  });
});

describe("unsafe requests bypass both strategies", () => {
  for (const path of ["/asset.js", "/api/jobs"]) {
    it.each<RequestInit>([
      { method: "POST", body: "change" },
      { method: "HEAD" },
      { cache: "no-store" },
      { cache: "no-cache" },
      { cache: "reload" },
      { credentials: "include" },
      { headers: { Range: "bytes=0-10" } },
      { headers: { Authorization: "Bearer test-only" } },
      { headers: { "Proxy-Authorization": "test-only" } },
      { headers: { Cookie: "session=test-only" } },
      { headers: { "Cache-Control": "max-age=60, No-Store" } },
      { headers: { Pragma: "no-cache" } },
    ])(`does not intercept ${path} with %j`, (init) => {
      const sw = harness();
      expect(
        sw.dispatch(request(path, init)).respondWith,
      ).not.toHaveBeenCalled();
      expect(sw.fetch).not.toHaveBeenCalled();
      expect(sw.caches.open).not.toHaveBeenCalled();
    });
  }
  it("does not intercept non-HTTP URLs", () => {
    expect(
      harness().dispatch(new Request("data:text/plain,hello")).respondWith,
    ).not.toHaveBeenCalled();
  });
});

describe("response caching policy", () => {
  for (const path of ["/asset.js", "/api/jobs"]) {
    it.each([
      { "Cache-Control": "public, NO-STORE" },
      { "Cache-Control": 'private="Set-Cookie", max-age=60' },
      { "Cache-Control": "no-cache" },
      { "Cache-Control": "must-revalidate" },
      { "Cache-Control": "public, max-age=0" },
      { Vary: "Accept-Encoding, Cookie" },
      { Vary: "Authorization" },
      { Vary: "*" },
    ])(
      `returns but does not store unsafe ${path} response %j`,
      async (headers) => {
        const sw = harness();
        const response = new Response("fresh", { headers });
        sw.fetch.mockResolvedValue(response);
        expect(await sw.dispatch(request(path)).response).toBe(response);
        expect(sw.cache.put).not.toHaveBeenCalled();
        expect(sw.cache.delete).toHaveBeenCalled();
      },
    );
    it.each([206, 401, 404, 500])(
      `does not store status %i for ${path}`,
      async (status) => {
        const sw = harness();
        sw.fetch.mockResolvedValue(new Response("body", { status }));
        expect((await sw.dispatch(request(path)).response)?.status).toBe(
          status,
        );
        expect(sw.cache.put).not.toHaveBeenCalled();
      },
    );
  }

  it.each(["opaque", "opaqueredirect", "error"])(
    "does not store %s responses",
    async (type) => {
      const sw = harness();
      const response = new Response("unreadable");
      Object.defineProperty(response, "type", { value: type });
      sw.fetch.mockResolvedValue(response);
      await sw.dispatch(request()).response;
      expect(sw.cache.put).not.toHaveBeenCalled();
    },
  );

  it("requires explicit public permission when cookies may be attached", async () => {
    const sw = harness();
    await sw.dispatch(request("/page", { credentials: "same-origin" }))
      .response;
    expect(sw.cache.put).not.toHaveBeenCalled();
    sw.fetch.mockResolvedValue(
      new Response("public", {
        headers: { "Cache-Control": "public, max-age=60" },
      }),
    );
    await sw.dispatch(request("/page", { credentials: "same-origin" }))
      .response;
    expect(sw.cache.put).toHaveBeenCalledTimes(1);
  });

  it("retains normal Vary matching and cache-first hits for safe assets", async () => {
    const sw = harness();
    const req = request("/asset.js", {
      headers: { Accept: "text/javascript" },
    });
    const cached = new Response("cached", { headers: { Vary: "Accept" } });
    sw.cache.match.mockResolvedValue(cached);
    expect(await sw.dispatch(req).response).toBe(cached);
    expect(sw.cache.match).toHaveBeenCalledWith(req);
    expect(sw.fetch).not.toHaveBeenCalled();
  });

  it("writes a cloned safe response and preserves the network body", async () => {
    const sw = harness();
    const response = await sw.dispatch(request()).response;
    expect(await response?.text()).toBe("fresh");
    expect(sw.cache.put).toHaveBeenCalledTimes(1);
    expect(await (sw.cache.put.mock.calls[0][1] as Response).text()).toBe(
      "fresh",
    );
  });

  it("rejects unsafe cached entries instead of exposing their body", async () => {
    const sw = harness();
    sw.cache.match.mockResolvedValue(
      new Response("secret", { headers: { "Cache-Control": "private" } }),
    );
    expect(await (await sw.dispatch(request()).response)?.text()).toBe("fresh");
    expect(sw.cache.delete).toHaveBeenCalled();
  });

  it("does not replace a good network response when cache.put rejects", async () => {
    const sw = harness();
    sw.cache.put.mockRejectedValue(new Error("Quota exceeded"));
    expect(
      await (await sw.dispatch(request("/api/jobs")).response)?.text(),
    ).toBe("fresh");
    expect(sw.warn).toHaveBeenCalled();
  });
});

describe("offline behavior", () => {
  it("keeps network-first API fallback to a safe cached response", async () => {
    const sw = harness();
    sw.fetch.mockRejectedValue(new Error("offline"));
    sw.cache.match.mockResolvedValue(new Response("cached-api"));
    expect(
      await (await sw.dispatch(request("/api/jobs")).response)?.text(),
    ).toBe("cached-api");
  });
  it("returns the existing JSON 503 when API cache is missing", async () => {
    const sw = harness();
    sw.fetch.mockRejectedValue(new Error("offline"));
    const response = await sw.dispatch(request("/api/jobs")).response;
    expect(response?.status).toBe(503);
    expect(await response?.json()).toEqual({ error: "offline" });
  });
  it("uses a safe home fallback for offline navigation", async () => {
    const sw = harness();
    sw.fetch.mockRejectedValue(new Error("offline"));
    sw.cache.match.mockImplementation(async (req) =>
      new URL(req.url).pathname === "/" ? new Response("home") : undefined,
    );
    const req = request("/missing");
    Object.defineProperty(req, "mode", { value: "navigate" });
    expect(await (await sw.dispatch(req).response)?.text()).toBe("home");
  });
});
