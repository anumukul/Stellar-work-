export type ContractTxOutcome = "success" | "pending" | "error" | "unknown";

/** Only an explicit terminal SUCCESS is counted as a successful contract call. */
export function contractTxOutcomeForStatus(status: unknown): ContractTxOutcome {
  switch (status) {
    case "SUCCESS":
      return "success";
    case "PENDING":
      return "pending";
    case "ERROR":
      return "error";
    default:
      return "unknown";
  }
}
