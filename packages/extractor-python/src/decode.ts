/**
 * The text of a source file (P435): UTF-8 unless a comment on one of its first
 * two lines names another encoding, as the language has it.
 */
const DECLARED = /^[ \t\f]*#.*?coding[:=][ \t]*([-\w.]+)/;
/** The second line is asked only under a first that is empty or a comment. */
const NOTHING_YET = /^[ \t\f]*(#.*)?$/;

/** The names Python has for an encoding, by the one the platform knows; both with `-` for `_`. */
const ALIASES: Readonly<Record<string, readonly string[]>> = {
  'utf-8': ['utf8', 'u8', 'utf', 'cp65001', 'utf-8-sig', 'utf8-ucs2', 'utf8-ucs4'],
  latin1: ['latin-1', 'latin', 'l1', 'iso-8859-1', 'iso8859-1', 'iso8859', '8859', 'cp819', 'iso-ir-100', 'csisolatin1'],
  ascii: ['us-ascii', 'us', '646', 'ansi-x3.4-1968', 'iso646-us', 'iso-ir-6', 'cp367', 'csascii'],
};
const NAMED: ReadonlyMap<string, string> = new Map(
  Object.entries(ALIASES).flatMap(([name, aliases]) => [name, ...aliases].map((alias): [string, string] => [alias, name])),
);

const encodingOf = (written: string): string => {
  const name = written.toLowerCase().replaceAll('_', '-');
  return NAMED.get(name) ?? name.replace(/^cp-?(125\d|874)$/, 'windows-$1').replace(/^iso8859-/, 'iso-8859-').replace(/^latin-?9$|^l9$/, 'iso-8859-15');
};

const declaredIn = (bytes: Uint8Array): string => {
  const [first = '', second = ''] = Buffer.from(bytes.subarray(0, 400)).toString('latin1').split(/\r\n?|\n/, 2);
  const name = DECLARED.exec(first)?.[1] ?? (NOTHING_YET.test(first) ? DECLARED.exec(second)?.[1] : undefined);
  return name === undefined ? 'utf-8' : encodingOf(name);
};

/** The text of the bytes, or why there is none. */
export const decodeSource = (bytes: Uint8Array): { readonly text: string } | { readonly problem: string } => {
  const encoding = declaredIn(bytes);
  // The platform takes these two for windows-1252, which gives other letters and refuses nothing.
  if (encoding === 'latin1') return { text: Buffer.from(bytes).toString('latin1') };
  if (encoding === 'ascii') {
    return bytes.some((byte) => byte > 0x7f)
      ? { problem: 'it says it is ASCII and holds bytes that are not' }
      : { text: Buffer.from(bytes).toString('latin1') };
  }
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(encoding, { fatal: true });
  } catch {
    return { problem: `it names an encoding this does not know, ${encoding}` };
  }
  try {
    return { text: decoder.decode(bytes) };
  } catch {
    return { problem: `its bytes are not ${encoding}` };
  }
};
