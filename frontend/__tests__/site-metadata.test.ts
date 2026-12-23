import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockHeaders = vi.hoisted(() => vi.fn());

vi.mock("next/headers", () => ({
  headers: mockHeaders,
}));

import robots from "../app/robots";
import sitemap from "../app/sitemap";

describe("site metadata URLs", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "");
    mockHeaders.mockResolvedValue(new Headers());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("uses the configured base URL for robots and sitemap", async () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://preview.stellarwork.example/");
    mockHeaders.mockResolvedValue(new Headers({ host: "other.example" }));

    expect((await robots()).sitemap).toBe(
      "https://preview.stellarwork.example/sitemap.xml"
    );
    expect(
      (await sitemap()).every(
        ({ url }) =>
          new URL(url).origin === "https://preview.stellarwork.example",
      ),
    ).toBe(true);
  });

  it("derives the base URL from the request when configuration is missing", async () => {
    mockHeaders.mockResolvedValue(
      new Headers({
        host: "preview.stellarwork.example",
        "x-forwarded-proto": "https",
      })
    );

    expect((await robots()).sitemap).toBe(
      "https://preview.stellarwork.example/sitemap.xml"
    );
    expect(
      (await sitemap()).every(
        ({ url }) =>
          new URL(url).origin === "https://preview.stellarwork.example",
      ),
    ).toBe(true);
  });

  it("rejects an invalid configured base URL", async () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "javascript:alert(1)");

    await expect(robots()).rejects.toThrow(
      "NEXT_PUBLIC_BASE_URL must be an HTTP(S) URL",
    );
    await expect(sitemap()).rejects.toThrow(
      "NEXT_PUBLIC_BASE_URL must be an HTTP(S) URL",
    );
  });

  it("fails instead of emitting a production URL when neither config nor host is available", async () => {
    await expect(robots()).rejects.toThrow(
      "Cannot determine the site URL: set NEXT_PUBLIC_BASE_URL or provide a host header.",
    );
    await expect(sitemap()).rejects.toThrow(
      "Cannot determine the site URL: set NEXT_PUBLIC_BASE_URL or provide a host header.",
    );
  });
});
