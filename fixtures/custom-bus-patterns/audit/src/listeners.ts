import { EventBus, LedgerBus } from './bus.js';

/** Every tenant's events and ledger entries, each subscribed by a `*` in the middle segment. */
export class AuditListener {
  constructor(
    private readonly bus: EventBus,
    private readonly ledger: LedgerBus,
  ) {}

  start(): void {
    // A pattern: the bus is described as subscribing by `:`-separated segments.
    this.bus.subscribe('tenant:*:events', (payload) => this.onTenantEvent(payload));
    // This bus says nothing about patterns: the whole `*` segment is taken as one, saying so (R222).
    this.ledger.subscribe('ledger:*:entries', (payload) => this.onLedgerEntry(payload));
  }

  onTenantEvent(payload: unknown): void {
    void payload;
  }

  onLedgerEntry(payload: unknown): void {
    void payload;
  }
}
