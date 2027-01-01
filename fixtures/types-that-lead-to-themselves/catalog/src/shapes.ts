/** Anything that can be sent. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export interface Text {
  kind: 'text';
  value: string;
  inside: Block[];
}
export interface Bold {
  kind: 'bold';
  weight: number;
  inside: Block[];
}
export interface Link {
  kind: 'link';
  href: string;
  inside: Block[];
}
export type Block = Text | Bold | Link;

export interface Word {
  value: string;
  inside: Word | Mark | Anchor | null;
}
export interface Mark {
  weight: number;
  inside: Word | Mark | Anchor | null;
}
export interface Anchor {
  href: string;
  inside: Word | Mark | Anchor | null;
}
export type Part = Word | Mark | Anchor;

export interface Section {
  title: string;
  children: (Section & { depth: number })[];
}

export interface PageSettings {
  id: string;
  settings: Json;
}
export interface PageBody {
  id: string;
  blocks: Block[];
}
export interface PageLine {
  id: string;
  first: Part;
}
