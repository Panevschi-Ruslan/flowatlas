/**
 * Reading a query string. It is in the core (P441), since the reader of another
 * language reads the same text and may be built on no other extractor.
 */
export { isValuePosition, SQL_VALUE_HOLE, sqlIsBatch, sqlIsConditional, sqlOperation, sqlQueries, sqlTables, type SqlQuery } from '@flowatlas/core';
