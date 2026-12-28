import { changed, rename, withRule, type WireRule } from './rule.js';

/** An address is a string once it is JSON: a `URL` writes itself out as text, as a `Date` does. */
export const urlString: WireRule = {
  id: 'url-string',
  describe: 'a URL is serialised as a string',
  normalise: (view) => {
    const type = rename(view.type, 'URL', 'string');
    return changed(view.type, type) ? withRule({ ...view, type }, 'url-string') : view;
  },
};
