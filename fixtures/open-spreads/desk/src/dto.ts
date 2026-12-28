export interface Wanted {
  name: string;
  count: number;
}

export interface Outer {
  item: Wanted;
}

export interface Noted {
  name: string;
  note: string;
}

export interface Counts {
  name: string;
  counts: Record<string, string>;
}

export interface Listed {
  items: Wanted[];
}

export interface Branch {
  name: string;
  count: number;
  children: Branch[];
}

export interface Failed {
  name: string;
  error: string;
}

export interface Box<T> {
  name: T;
  count: number;
}

export interface Page<T> {
  items: T[];
}
