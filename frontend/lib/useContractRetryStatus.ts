"use client";

import { useEffect, useRef, useState } from "react";
import {
  CIRCUIT_OPEN_EVENT,
  CONTRACT_RETRY_EVENT,
  FAILED_WRITE_QUEUE_EVENT,
  getCircuitCooldownRemainingMs,
  isCircuitOpen,
  loadFailedWriteQueue,
  type ContractRetryEventDetail,
} from "@/lib/contract-retry";

export interface ContractRetryStatus {
  isRetrying: boolean;
  attempt: number;
  maxRetries: number;
  countdownMs: number;
  operation: string;
  phase: ContractRetryEventDetail["phase"] | null;
  circuitOpen: boolean;
  circuitCooldownMs: number;
  queuedWriteCount: number;
}

const IDLE: ContractRetryStatus = {
  isRetrying: false,
  attempt: 0,
  maxRetries: 0,
  countdownMs: 0,
  operation: "",
  phase: null,
  circuitOpen: false,
  circuitCooldownMs: 0,
  queuedWriteCount: 0,
};

export function useContractRetryStatus(): ContractRetryStatus {
  const [status, setStatus] = useState<ContractRetryStatus>(() => ({
    ...IDLE,
    circuitOpen: isCircuitOpen(),
    circuitCooldownMs: getCircuitCooldownRemainingMs(),
    queuedWriteCount: loadFailedWriteQueue().length,
  }));

  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const backoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let isActive = true;

    const updateStatus = (
      update: (prev: ContractRetryStatus) => ContractRetryStatus,
    ) => {
      if (!isActive) return;
      setStatus((prev) => (isActive ? update(prev) : prev));
    };

    const clearRetryTimers = () => {
      if (countdownTimerRef.current !== null) {
        clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }
      if (backoffTimerRef.current !== null) {
        clearTimeout(backoffTimerRef.current);
        backoffTimerRef.current = null;
      }
    };

    const onRetry = (event: Event) => {
      const detail = (event as CustomEvent<ContractRetryEventDetail>).detail;
      if (!detail) return;
      clearRetryTimers();

      if (detail.phase === "exhausted") {
        updateStatus((prev) => ({
          ...prev,
          isRetrying: false,
          phase: "exhausted",
          attempt: detail.attempt,
          maxRetries: detail.maxRetries,
          countdownMs: 0,
          operation: detail.operation,
          queuedWriteCount: loadFailedWriteQueue().length,
        }));
        return;
      }

      if (detail.phase === "circuit_open") {
        updateStatus((prev) => ({
          ...prev,
          isRetrying: false,
          phase: "circuit_open",
          circuitOpen: true,
          circuitCooldownMs: detail.delayMs,
          operation: detail.operation,
        }));
        return;
      }

      if (detail.phase === "backoff") {
        let remaining = detail.delayMs;
        updateStatus((prev) => ({
          ...prev,
          isRetrying: true,
          phase: "backoff",
          attempt: detail.nextAttempt,
          maxRetries: detail.maxRetries,
          countdownMs: remaining,
          operation: detail.operation,
        }));

        countdownTimerRef.current = setInterval(() => {
          remaining = Math.max(0, remaining - 100);
          updateStatus((prev) =>
            prev.isRetrying ? { ...prev, countdownMs: remaining } : prev,
          );
          if (remaining === 0 && countdownTimerRef.current !== null) {
            clearInterval(countdownTimerRef.current);
            countdownTimerRef.current = null;
          }
        }, 100);

        backoffTimerRef.current = setTimeout(() => {
          backoffTimerRef.current = null;
          if (countdownTimerRef.current !== null) {
            clearInterval(countdownTimerRef.current);
            countdownTimerRef.current = null;
          }
          updateStatus((prev) =>
            prev.phase === "backoff" ? { ...prev, isRetrying: false, countdownMs: 0 } : prev,
          );
        }, detail.delayMs + 50);
      }
    };

    const refreshCircuit = () =>
      updateStatus((prev) => ({
        ...prev,
        circuitOpen: isCircuitOpen(),
        circuitCooldownMs: getCircuitCooldownRemainingMs(),
        queuedWriteCount: loadFailedWriteQueue().length,
      }));

    const onCircuitOpen = () => refreshCircuit();
    const onQueueUpdated = () =>
      updateStatus((prev) => ({
        ...prev,
        queuedWriteCount: loadFailedWriteQueue().length,
      }));

    window.addEventListener(CONTRACT_RETRY_EVENT, onRetry);
    window.addEventListener(CIRCUIT_OPEN_EVENT, onCircuitOpen);
    window.addEventListener(FAILED_WRITE_QUEUE_EVENT, onQueueUpdated);

    const circuitTimer = setInterval(refreshCircuit, 1000);

    return () => {
      isActive = false;
      window.removeEventListener(CONTRACT_RETRY_EVENT, onRetry);
      window.removeEventListener(CIRCUIT_OPEN_EVENT, onCircuitOpen);
      window.removeEventListener(FAILED_WRITE_QUEUE_EVENT, onQueueUpdated);
      clearInterval(circuitTimer);
      clearRetryTimers();
    };
  }, []);

  return status;
}
