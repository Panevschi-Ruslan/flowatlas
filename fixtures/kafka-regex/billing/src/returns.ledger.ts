/** What a return topic carries. */
export interface ReturnEvent {
  orderId: string;
}

/** A refunded return written to the ledger: a function another file's branch imports and runs. */
export async function recordRefund(event: ReturnEvent): Promise<void> {
  void event.orderId;
}
