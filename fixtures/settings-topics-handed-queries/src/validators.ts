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
