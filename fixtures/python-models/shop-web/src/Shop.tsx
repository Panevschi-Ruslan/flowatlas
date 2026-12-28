import * as catalog from './catalog';
import * as stock from './stock';

export const Shop = () => <p>{[...Object.keys(catalog), ...Object.keys(stock)].join(', ')}</p>;
