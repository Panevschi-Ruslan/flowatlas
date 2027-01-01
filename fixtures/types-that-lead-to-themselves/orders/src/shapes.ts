export interface PageLine {
  first: Part;
  id: string;
}
export interface PageBody {
  blocks: Block[];
  id: string;
}
export interface PageSettings {
  settings: Json;
  id: string;
}

export interface Section {
  children: ({ depth: number } & Section)[];
  title: string;
}

export type Part = Anchor | Word | Mark;
export interface Anchor {
  inside: null | Anchor | Word | Mark;
  href: string;
}
export interface Mark {
  inside: null | Anchor | Word | Mark;
  weight: number;
}
export interface Word {
  inside: null | Anchor | Word | Mark;
  value: string;
}

export type Block = Link | Text | Bold;
export interface Link {
  inside: Block[];
  href: string;
  kind: 'link';
}
export interface Bold {
  inside: Block[];
  weight: number;
  kind: 'bold';
}
export interface Text {
  inside: Block[];
  value: string;
  kind: 'text';
}

/** Anything that can be sent. */
export type Json = { [key: string]: Json } | Json[] | null | boolean | number | string;
