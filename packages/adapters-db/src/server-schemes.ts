/**
 * The schemes a store's address is written with, `postgres://user:password@db`:
 * what the core is told to look for a password in where nothing else says
 * there is one (R247). Lower case, without what a driver adds after a `+`.
 */
export const STORE_SCHEMES: readonly string[] = [
  'bolt',
  'cassandra',
  'clickhouse',
  'cockroachdb',
  'couchbase',
  'couchbases',
  'libsql',
  'mariadb',
  'memcached',
  'mongodb',
  'mssql',
  'mysql',
  'neo4j',
  'oracle',
  'postgres',
  'postgresql',
  'redis',
  'rediss',
  'sqlserver',
  'valkey',
  'valkeys',
];
