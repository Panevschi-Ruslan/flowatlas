export const ACCOUNT_BILLED = 'account.billed';
export const ACCOUNT_CLOSED = 'account.closed';

export type BatchEventName = typeof ACCOUNT_BILLED | typeof ACCOUNT_CLOSED | `account.${string}`;

export enum RecordAction {
  Created = 'created',
  Updated = 'updated',
  Deleted = 'deleted',
}

// A record's event: its entity, then what happened to it.
export const recordEventName = (entity: string, action: string) => `${entity}.${action}`;

// The same, handed one object.
export const auditEventName = ({ entity, action }: { entity: string; action: string }) => `audit.${entity}.${action}` as const;

// Joined with `+`.
export function stockEventName(warehouse: string): string {
  return 'stock.' + warehouse + '.counted';
}
