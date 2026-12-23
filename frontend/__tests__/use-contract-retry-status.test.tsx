import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTRACT_RETRY_EVENT } from "@/lib/contract-retry";
import { useContractRetryStatus } from "@/lib/useContractRetryStatus";

vi.mock("@/lib/contract-retry", () => ({
  CIRCUIT_OPEN_EVENT: "stellar-circuit-open",
  CONTRACT_RETRY_EVENT: "stellar-retry-attempt",
  FAILED_WRITE_QUEUE_EVENT: "stellarwork:failed-write-queue-updated",
  getCircuitCooldownRemainingMs: vi.fn(() => 0),
  isCircuitOpen: vi.fn(() => false),
  loadFailedWriteQueue: vi.fn(() => []),
}));

describe("useContractRetryStatus", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("replaces retry timers on new events and clears them on completion and unmount", () => {
    const { result, unmount } = renderHook(() => useContractRetryStatus());

    act(() => {
      window.dispatchEvent(
        new CustomEvent(CONTRACT_RETRY_EVENT, {
          detail: {
            phase: "backoff",
            attempt: 1,
            nextAttempt: 2,
            maxRetries: 3,
            delayMs: 1000,
            operation: "first",
          },
        }),
      );
    });

    act(() => {
      window.dispatchEvent(
        new CustomEvent(CONTRACT_RETRY_EVENT, {
          detail: {
            phase: "backoff",
            attempt: 2,
            nextAttempt: 3,
            maxRetries: 3,
            delayMs: 2000,
            operation: "second",
          },
        }),
      );
    });

    expect(vi.getTimerCount()).toBe(3);

    act(() => {
      vi.advanceTimersByTime(1050);
    });

    expect(result.current.isRetrying).toBe(true);
    expect(result.current.operation).toBe("second");

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(result.current.isRetrying).toBe(false);
    expect(vi.getTimerCount()).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
