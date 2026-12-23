const CACHE_NAME = "stellarwork-v2";
const STATIC_ASSETS = ["/", "/manifest.json"];

function directives(headers, name) {
  return (headers.get(name) || "")
    .toLowerCase()
    .split(",")
    .map((part) => part.trim());
}

function hasDirective(headers, names) {
  return directives(headers, "cache-control").some((part) =>
    names.includes(part.split("=")[0].trim()),
  );
}

function canUseCache(request) {
  const url = new URL(request.url);
  return (
    request.method === "GET" &&
    (url.protocol === "https:" || url.protocol === "http:") &&
    !["no-store", "no-cache", "reload"].includes(request.cache) &&
    request.credentials !== "include" &&
    !["range", "authorization", "proxy-authorization", "cookie"].some((name) =>
      request.headers.has(name),
    ) &&
    !hasDirective(request.headers, ["no-store", "no-cache"]) &&
    !directives(request.headers, "pragma").includes("no-cache")
  );
}

function canStoreResponse(request, response) {
  if (
    !response ||
    response.status !== 200 ||
    response.redirected ||
    !["basic", "cors", "default"].includes(response.type)
  )
    return false;
  if (
    hasDirective(response.headers, [
      "no-store",
      "no-cache",
      "private",
      "must-revalidate",
      "proxy-revalidate",
    ])
  )
    return false;
  if (
    directives(response.headers, "cache-control").some((part) =>
      /^max-age\s*=\s*"?0"?$/.test(part),
    )
  )
    return false;
  if (
    directives(response.headers, "vary").some((name) =>
      ["*", "cookie", "authorization", "proxy-authorization"].includes(name),
    )
  )
    return false;
  // Cookie headers are not reliably exposed to workers. Credentialed requests
  // require an explicit public response before their contents may be reused.
  return (
    request.credentials === "omit" || hasDirective(response.headers, ["public"])
  );
}

async function updateCache(request, response) {
  try {
    const cache = await caches.open(CACHE_NAME);
    if (canStoreResponse(request, response)) {
      await cache.put(request, response.clone());
    } else {
      // A fresh private/no-store/error response must invalidate an older copy.
      await cache.delete(request);
    }
  } catch (error) {
    console.warn("Service worker cache update failed:", error);
  }
}

async function readCache(request) {
  try {
    const cache = await caches.open(CACHE_NAME);
    const response = await cache.match(request);
    if (canStoreResponse(request, response)) return response;
    if (response) await cache.delete(request);
  } catch (error) {
    console.warn("Service worker cache read failed:", error);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    Promise.all(
      STATIC_ASSETS.map(async (asset) => {
        try {
          // Never precache a personalized home page using the installer's cookies.
          const request = new Request(new URL(asset, self.location.origin), {
            credentials: "omit",
          });
          await updateCache(request, await fetch(request));
        } catch (error) {
          console.warn(`Failed to precache ${asset}:`, error);
        }
      }),
    ),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  // Returning without respondWith delegates unsafe requests to the browser,
  // including their HTTP cache mode, range semantics and authentication.
  if (!canUseCache(event.request)) return;
  const url = new URL(event.request.url);
  const isApiRequest =
    url.pathname.startsWith("/api/") ||
    url.hostname.includes("soroban") ||
    url.hostname.includes("stellar.org") ||
    url.hostname.includes("ipfs");
  event.respondWith(
    isApiRequest ? networkFirst(event.request) : cacheFirst(event.request),
  );
});

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    await updateCache(request, response);
    if (isCacheableResponse(response)) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await readCache(request);
    return (
      cached ||
      new Response(JSON.stringify({ error: "offline" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      })
    );
  }
}

async function cacheFirst(request) {
  const cached = await readCache(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    await updateCache(request, response);
    if (isCacheableResponse(response)) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    if (request.mode === "navigate") {
      const fallback = await readCache(
        new Request(new URL("/", self.location.origin), {
          credentials: "omit",
        }),
      );
      if (fallback) return fallback;
    }
    return new Response("Offline", { status: 503 });
  }
}

function isCacheableResponse(response) {
  return (
    response.ok &&
    response.status !== 206 &&
    (response.type === "basic" || response.type === "cors")
  );
}
