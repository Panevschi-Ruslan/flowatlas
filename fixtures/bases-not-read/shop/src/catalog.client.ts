/** A path that begins with a slash takes the place of the path of its base: `/items`, and not `/api/items`. */
export const itemsOf = async (): Promise<unknown> => (await fetch(new URL('/items', process.env.CATALOG_URL))).json();

/** One that does not goes behind the last slash of its base, in the place of what follows it: `/search`. */
export const searchOf = async (): Promise<unknown> => (await fetch(new URL('search', process.env.CATALOG_URL))).json();

/** Put together, both paths stay: `/api/health`. */
export const healthOf = async (): Promise<unknown> => (await fetch(`${process.env.CATALOG_URL}/health`)).json();
