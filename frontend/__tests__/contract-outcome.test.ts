import { describe, expect, it } from "vitest";
import { contractTxOutcomeForStatus } from "../lib/contract-outcome";

describe("contract transaction metric outcomes", () => {
  it.each([
    ["SUCCESS", "success"],
    ["ERROR", "error"],
    ["PENDING", "pending"],
    ["UNEXPECTED", "unknown"],
    [undefined, "unknown"],
  ] as const)("maps %s to %s", (status, outcome) => {
    expect(contractTxOutcomeForStatus(status)).toBe(outcome);
  });
});
