/** Index and element markers, which name no key of anything. */
const NOT_A_KEY = /(\[[^\]]*\])+$/;

/** What stands in a path for any key of a record. */
export const ANY_KEY = '*';

/** The keys a finding's path goes through: `items[].price` is `items`, then `price`. */
export const segmentsOf = (field: string): string[] =>
  field
    .split('.')
    .map((segment) => segment.replace(NOT_A_KEY, ''))
    .filter((segment) => segment !== '');
