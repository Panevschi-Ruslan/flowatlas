/**
 * The name of a channel as it is read where it is written (P440): one text, a
 * setting, or nothing with why. Several texts are none, whichever is likelier.
 */
import { looksSecret } from '@flowatlas/core';
import { joinedParts, type Asked, type Located, type Part, type Values } from './settings.js';

export type Via = 'literal' | 'const' | 'template' | 'config';

export type Name =
  /** `variable` is the setting it is the default of. */
  | { readonly is: 'known'; readonly name: string; readonly via: Via; readonly variable?: string }
  /** A setting the code gives no default. */
  | { readonly is: 'setting'; readonly variable: string }
  | { readonly is: 'unread'; readonly why: string; readonly asked?: Asked }
  /** Written as nothing: an empty text, or `None`. */
  | { readonly is: 'none' };

/** A name with an address or a password in it is somebody's mistake, and is not to be in a graph. */
const ADDRESS = /:\/\/|:[^/\s]*@|(?:password|passwd|pwd|secret|token)\s*=/i;
const MAX_NAME = 500;

const unread = (why: string, asked?: Asked): Name => ({ is: 'unread', why, ...(asked === undefined ? {} : { asked }) });

type Setting = Extract<Part, { is: 'setting' }>;

/** Every name that is drawn passes here, whatever it is the name of. */
const nameIn = (text: string, via: Via, variable?: string): Name => {
  const name = text.trim();
  if (name === '') return { is: 'none' };
  if (ADDRESS.test(name)) return unread('what is there is an address and no name');
  if (name.length > MAX_NAME || name.startsWith('channel:')) return unread('what is there is no name the graph can hold');
  return { is: 'known', name, via, ...(variable === undefined ? {} : { variable }) };
};

export const nameOf = (located: Located | undefined, values: Values): Name => {
  if (located === undefined) return { is: 'none' };
  const { value, place } = located;
  const thing = values.of(value, place);
  if (thing.is === 'none') return { is: 'none' };
  if (thing.is === 'unread') return unread(thing.why ?? (thing.asked === undefined ? 'it is worked out as the program runs' : `it is handed to the function as ${thing.asked.name}`), thing.asked);
  if (thing.is !== 'value') return unread('it is worked out as the program runs');
  const parts = joinedParts(thing.parts);
  const hole = parts.find((each) => each.is === 'hole');
  if (hole?.is === 'hole') return unread(hole.why ?? 'a part of it is put in as the program runs', hole.asked);
  const settings = parts.filter((each): each is Setting => each.is === 'setting');
  const [setting] = settings;
  if (setting === undefined) return nameIn(parts.map((each) => (each.is === 'text' ? each.text : '')).join(''), value.kind === 'string' ? 'literal' : value.kind === 'fstring' || value.kind === 'binary' ? 'template' : 'const');
  const secret = settings.find(({ key, also = [] }) => [key, ...also].some(looksSecret));
  if (secret !== undefined) return unread(`it is read from ${secret.key}, whose name is that of a secret`);
  const missing = settings.find((each) => each.default === undefined);
  if (missing === undefined) return nameIn(parts.map((each) => (each.is === 'text' ? each.text : each.is === 'setting' ? (each.default ?? '') : '')).join(''), 'config', setting.key);
  return parts.length === 1 && setting.also === undefined ? { is: 'setting', variable: setting.key } : unread(`it is made of the setting ${missing.key}, which has no value in the code`);
};

export const askedIn = (name: Name): Asked | undefined => (name.is === 'unread' ? name.asked : undefined);
