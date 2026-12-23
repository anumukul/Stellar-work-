import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ServiceWorkerRegistration from "@/components/ServiceWorkerRegistration";

const { captureException } = vi.hoisted(() => ({
  captureException: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => ({
  captureException,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function mockRegistrationFailure(error: Error): void {
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { register: vi.fn().mockRejectedValue(error) },
  });
}

describe("ServiceWorkerRegistration", () => {
  it("reports production registration failures to Sentry without blocking rendering", async () => {
    const error = new Error("Service worker unavailable");
    mockRegistrationFailure(error);
    vi.stubEnv("NODE_ENV", "production");

    const { container } = render(<ServiceWorkerRegistration />);

    await vi.waitFor(() => {
      expect(captureException).toHaveBeenCalledWith(error, {
        level: "warning",
        tags: {
          component: "ServiceWorkerRegistration",
          operation: "register",
        },
      });
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("logs registration failures in development instead of sending telemetry", async () => {
    const error = new Error("Service worker unavailable");
    mockRegistrationFailure(error);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    render(<ServiceWorkerRegistration />);

    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalledWith("Service worker registration failed:", error);
    });
    expect(captureException).not.toHaveBeenCalled();
  });
});
