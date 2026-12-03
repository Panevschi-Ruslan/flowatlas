import { cleanEnv, str } from 'envalid';

// Validators built by helpers of the repository: the default is one call deep.
const topic = (fallback: string) => str({ default: fallback, desc: 'a stock topic' });
const changes = () => str({ default: 'stock.changed', desc: 'stock changes' });
// Two calls deep: not read, and the row says so.
const archived = () => topic('stock.archived');

const validators = {
  RESTOCK_TOPIC: topic('stock.restocked'),
  CHANGES_TOPIC: changes(),
  ARCHIVE_TOPIC: archived(),
};

export const stockEnv = cleanEnv(process.env, validators, { reporter: null });

// Keys listed once in a `const` and mapped to a validator: each is declared (R218).
const LEDGER_KEYS = ['LEDGER_TOPIC', 'LEDGER_RETRY_TOPIC'] as const;
export const ledgerEnv = cleanEnv(process.env, Object.fromEntries(LEDGER_KEYS.map((key) => [key, str()])));

// Pairs written in place, a default in the validator.
export const receiptsEnv = cleanEnv(process.env, Object.fromEntries([['RECEIPTS_TOPIC', str({ default: 'receipts.issued' })]]));

// Keys worked out when the code runs: none is declared, and the row says the keys were computed.
const keysFor = (area: string) => [`${area.toUpperCase()}_TOPIC`];
export const returnsEnv = cleanEnv(process.env, Object.fromEntries(keysFor('returns').map((key) => [key, str()])));
