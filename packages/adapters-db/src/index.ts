/**
 * Where a chain of calls ends: data, cache, outgoing requests, configuration.
 *
 * The mechanism is in the core and is the same for all four. What lives here is
 * data: which package means which kind of leaf, and which of its methods reads
 * and which writes.
 */
export const PACKAGE_NAME = '@flowatlas/adapters-db';

export { extractLeaves, leavesPass } from './leaves-pass.js';
export { STORE_SCHEMES } from './server-schemes.js';
export {
  dataNameHints,
  dbAdapters,
  descriptorAliases,
  drizzleDescriptor,
  entityNamings,
  handovers,
  knexDescriptor,
  kyselyDescriptor,
  localBaseDescriptor,
  mongodbDescriptor,
  mongooseDescriptor,
  pgDescriptor,
  prismaDescriptor,
  sequelizeDescriptor,
  statementMethods,
  tableReadings,
  typeormDescriptor,
} from './descriptors/index.js';
export type { EntityNaming, Handover, StatementMethod, TableReading } from './descriptors/index.js';
export { entityTableName, locateTable, locateTableAt, statedEntityTable } from './descriptors/table.js';
export type { EntityDecorator, TableLocator } from './descriptors/table.js';
export { sqlOperation, sqlQueries, sqlTables, type SqlQuery } from './sql.js';
export { readConfig } from './leaves/config.js';
export type { ConfigRead, ConfigSource } from './leaves/config.js';
export { analyzeUrl } from './leaves/url.js';
export { graphqlCallsPass } from './graphql-calls.js';
export { procedureCallsPass } from './procedure-calls.js';
export { grpcCallsPass } from './grpc-calls.js';
export type { UrlInfo } from './leaves/url.js';
export { dataLayerOf } from './leaves/silence.js';
export type { DataLayer } from './leaves/silence.js';

import type { AdapterRegistry } from '@flowatlas/core';
import { dbAdapters } from './descriptors/index.js';

export const registerDbAdapters = (registry: AdapterRegistry): AdapterRegistry =>
  registry.registerAll('db', dbAdapters);
