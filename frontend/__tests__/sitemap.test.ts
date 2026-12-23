import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockHeaders = vi.hoisted(() => vi.fn());

vi.mock("next/headers", () => ({
  headers: mockHeaders,
}));

import sitemap from "../app/sitemap";

describe("sitemap", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://sitemap.fixture.test");
    mockHeaders.mockResolvedValue(new Headers());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("includes every public static route with stable source dates", async () => {
    const entries = await sitemap();

    expect(entries.map((entry) => new URL(entry.url).pathname)).toEqual([
      "/",
      "/post-job",
      "/compare",
      "/fee-calculator",
      "/earnings-estimator",
      "/help",
      "/templates",
      "/legal/privacy",
      "/legal/terms",
    ]);
    expect(entries.every((entry) => typeof entry.lastModified === "string")).toBe(
      true,
    );
  });

  it("does not include private routes", async () => {
    const paths = (await sitemap()).map((entry) => new URL(entry.url).pathname);

    expect(paths).not.toContain("/dashboard");
    expect(paths).not.toContain("/admin");
    expect(paths).not.toContain("/settings");
    expect(paths).not.toContain("/messages");
  });
});
