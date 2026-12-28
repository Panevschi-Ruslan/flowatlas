/**
 * Tells the core which schemes a store's and a broker's address is written
 * with (R247), which the core cannot name. Whether `a:b/c@d` holds a password
 * hangs on it, so it is said as this module loads, before anything is read,
 * written or shown, and imported by what every way in goes through: the
 * command itself (the `extract` child of a build and the graph server too),
 * the readers a build and a comparison open, and what packs and installs a
 * team's graph.
 */
import { BROKER_SCHEMES } from '@flowatlas/adapters-broker';
import { STORE_SCHEMES } from '@flowatlas/adapters-db';
import { rememberServerSchemes } from '@flowatlas/core';

rememberServerSchemes([...STORE_SCHEMES, ...BROKER_SCHEMES]);
