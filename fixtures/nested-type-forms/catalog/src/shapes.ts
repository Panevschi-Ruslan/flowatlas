/** The same at both ends. */
export interface Price {
  amount: number;
  currency: string;
}

/** `units` is a string at the other end. */
export interface Stock {
  units: number;
  shelf: string;
}

export interface Box<T> {
  held: T;
}

export interface PricePair {
  pair: [string, Price];
  pairs: [string, Price][];
}
export interface StockPair {
  pair: [string, Stock];
  pairs: [string, Stock][];
}

export interface PriceRow {
  row: [Price, ...Price[]];
  last: [...string[], Price];
}
export interface StockRow {
  row: [string, ...Stock[]];
  last: [...string[], Stock];
}

export interface PriceBox {
  box: Box<[Price, Price?]>;
}
export interface StockBox {
  box: Box<[Stock, Stock?]>;
}

export interface PriceMap {
  byCode: Record<string, Price>;
  lists: Record<string, Price[]>;
}
export interface StockMap {
  byCode: Record<string, Stock>;
  lists: Record<string, Stock[]>;
}

export interface PriceTable {
  table: Record<string, Record<string, Price>>;
}
export interface StockTable {
  table: Record<string, Record<string, Stock>>;
}

export interface PriceSides {
  sides: Record<'left' | 'right', Price>;
}
export interface StockSides {
  sides: Record<'left' | 'right', Stock>;
}

export interface PriceIndex {
  [code: string]: Price;
}
export interface StockIndex {
  [code: string]: Stock;
}
