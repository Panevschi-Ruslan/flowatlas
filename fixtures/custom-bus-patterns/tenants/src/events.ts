import { EventBus, LedgerBus } from './bus.js';

/** What a tenant's event carries. */
export interface TenantEvent {
  tenantId: string;
  detail: string;
}

const bus = new EventBus();
const ledger = new LedgerBus();

/** A tenant's event, on a name built from the tenant: its middle part is not read. */
export const announce = (tenantId: string, detail: string): void => {
  const event: TenantEvent = { tenantId, detail };
  bus.publish(`tenant:${tenantId}:events`, event);
};

/** The first tenant's event, on a name written whole. */
export const announceFirst = (detail: string): void => {
  bus.publish('tenant:a:events', { tenantId: 'a', detail });
};

/** A ledger entry, the same two ways, on the bus with no pattern syntax. */
export const record = (tenantId: string, amount: number): void => {
  ledger.publish(`ledger:${tenantId}:entries`, { tenantId, amount });
};

export const recordFirst = (amount: number): void => {
  ledger.publish('ledger:a:entries', { tenantId: 'a', amount });
};
