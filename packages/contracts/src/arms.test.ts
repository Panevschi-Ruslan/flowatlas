import { parseTypeRef, type TypeEntry, type TypeRegistry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { diffRefs, diffTypes, type CompareOptions, type SharedReadings } from './compare.js';
import { field, object } from './test-graph.js';
import { DEFAULT_DEPTH } from './types.js';

/** What a repository declares: fields by their names, `?` behind one that may be left out, or the arms of a choice. `#Name` is a type of it. */
type Declared = Readonly<Record<string, Readonly<Record<string, string>> | readonly string[]>>;

const written = (repo: string, declared: Declared): TypeRegistry =>
  Object.fromEntries(
    Object.entries(declared).map(([name, own]): [string, TypeEntry] => {
      const at = (text: string): string => text.replace(/#(\w+)/g, `type:${repo}#$1`);
      const entry: TypeEntry = Array.isArray(own)
        ? { name, kind: 'union', declaredIn: '', structuralHash: `${repo}${name}`, members: own.map(at) }
        : { ...object(name, Object.entries(own).map(([key, type]) => field(key.replace('?', ''), at(type), key.endsWith('?')))), structuralHash: `${repo}${name}` };
      return [`type:${repo}#${name}`, { ...entry, declaredIn: `${repo}#src/types.ts` }];
    }),
  );

const saidOf = (sent: Declared, wanted: Declared, options: CompareOptions = { isWhole: true }): string[] => {
  const types = { ...written('web', sent), ...written('desk', wanted) };
  return diffRefs(parseTypeRef('type:web#Top'), parseTypeRef('type:desk#Top'), (id) => types[id], options)
    .diffs.map(({ kind, path, elsewhere }) => `${kind} ${path}${elsewhere === undefined ? '' : ` +${elsewhere}`}`)
    .sort();
};
const MODES: ReadonlyArray<readonly [string, CompareOptions]> = [['to its end', { isWhole: true }], ['as deep as asked', { depth: DEFAULT_DEPTH }]];

const JSONS: Readonly<Record<string, Declared>> = {
  'a value, a list and a record of itself': { Json: ['string', 'number', 'boolean', 'null', '#Json[]', 'Record<string,#Json>'] },
  'without a value of nothing': { Json: ['string', '#Json[]', 'Record<string,#Json>'] },
  'only a list': { Json: ['string', '#Json[]'] },
  'only a record': { Json: ['string', 'Record<string,#Json>'] },
  'a list and a record with names of their own': { Json: ['string', '#List', '#Held'], List: ['#Json[]'], Held: ['Record<string,#Json>'] },
  'an object with it and a list of lists': { Json: ['string', '{ in: #Json }', '#Json[][]'] },
};

describe('an alias with itself in it (R259)', () => {
  const top = { Top: { id: 'string', data: '#Json' } };
  it.each(Object.entries(JSONS))('fits itself: %s', (_name, json) => {
    for (const [mode, options] of MODES) expect(saidOf({ ...json, ...top }, { ...json, ...top }, options), mode).toEqual([]);
  });

  it('does not take what is in none of its arms, however far inside', () => {
    const json = JSONS['without a value of nothing'] as Declared;
    const more = { Json: ['string', 'number', '#Json[]', 'Record<string,#Json>'] };
    expect(saidOf({ ...more, ...top }, { ...json, ...top })).toEqual(['type_mismatch data']);
    expect(saidOf({ ...json, ...top }, { ...more, ...top })).toEqual([]);
  });

  it('takes a shape whose fields it takes, and none where one of them it does not', () => {
    const json = JSONS['without a value of nothing'] as Declared;
    const sending = (total: string): Declared => ({ Order: { id: 'string', lines: '#Line[]' }, Line: { sku: 'string', total }, Top: { id: 'string', data: '#Order' } });
    for (const [mode, options] of MODES) expect(saidOf(sending('string'), { ...json, ...top }, options), mode).toEqual([]);
    expect(saidOf(sending('boolean'), { ...json, ...top })).toEqual(['type_mismatch data']);
  });
});

describe('two choices with a name that are compared as the entries they are (R259)', () => {
  const saidOfEntries = (sent: readonly string[], wanted: readonly string[]): string[] => {
    const types = { ...written('web', { Json: sent }), ...written('desk', { Json: wanted }) };
    return MODES.flatMap(([, options]) => diffTypes(types['type:web#Json']!, types['type:desk#Json']!, (id) => types[id], options).diffs.map(({ kind, path }) => `${kind} ${path}`));
  };

  it.each(Object.entries(JSONS))('are the same though each has its own name inside it: %s', (_name, { Json }) => {
    if (JSON.stringify(Json).includes('#List')) return;
    expect(saidOfEntries(Json as readonly string[], Json as readonly string[])).toEqual([]);
  });

  it('are not where one may be what the other does not take', () => {
    expect(saidOfEntries(['string', 'number', '#Json[]'], ['string', '#Json[]'])).toEqual(['type_mismatch ', 'type_mismatch ']);
    expect(saidOfEntries(['string', '#Json[]'], ['string', 'number', '#Json[]'])).toEqual([]);
  });
});

describe('an intersection that leads to itself (R259)', () => {
  const FORMS: Readonly<Record<string, Declared>> = {
    'in a list': { Top: { deep: 'string', children: '(#Top&{ depth: number })[]' } },
    'by itself': { Top: { deep: 'string', 'child?': '#Top&{ depth: number }' } },
    'over a choice': { Top: { deep: 'string', 'to?': '(#Top|#Other)&{ at: string }' }, Other: { other: 'string', 'back?': '#Top&{ at: string }' } },
  };
  it.each(Object.entries(FORMS))('ends, with nothing said of two alike and what is wrong said: %s', (_name, declared) => {
    for (const [mode, options] of MODES) {
      expect(saidOf(declared, declared, options), mode).toEqual([]);
      const wrong = { ...declared, Top: { ...declared['Top'], deep: 'number' } } as Declared;
      expect(saidOf(declared, wrong, options), mode).toContain('type_mismatch deep');
    }
  });
});

describe('which arm of a choice what is sent is meant for (R259)', () => {
  const tree = (deep = 'string'): Declared => {
    const inside = '#Text|#Bold|#Link';
    return { Top: { node: inside }, Text: { text: 'string', inside }, Bold: { bold: 'string', deep, inside }, Link: { href: 'string', inside } };
  };

  it('is the one it is the same as, where each leads to all of them again', () => {
    for (const [mode, options] of MODES) expect(saidOf(tree(), tree(), options), mode).toEqual([]);
    expect(saidOf(tree(), tree('number')).filter((said) => !said.startsWith('type_mismatch node.deep'))).toEqual([]);
    expect(saidOf(tree(), tree('number'))).toHaveLength(1);
  });

  it('is the one with its fixed value, however much more is wrong in it than in another', () => {
    const paying = (card: Record<string, string>): Declared => ({ Top: { pay: '#Card|#Bank' }, Card: { kind: "'card'", ...card }, Bank: { kind: "'bank'", iban: 'string' } });
    const wanted = paying({ note: 'number', pan: 'string', cvc: 'string', name: 'string' });
    expect(saidOf(paying({ note: 'string', pan: 'string', cvc: 'string', name: 'string' }), wanted)).toEqual(['type_mismatch pay.note']);
    expect(saidOf(paying({ note: 'string' }), wanted)).toEqual(['missing_required pay.cvc', 'missing_required pay.name', 'missing_required pay.pan', 'type_mismatch pay.note']);
  });

  it('is the one of its name where no value tells, and else the one with the least wrong in all it leads to', () => {
    const paying = (name: string, wrong: string): Declared => ({ Top: { pay: `#${name}|#Bank` }, [name]: { by: '#Inside' }, Inside: { a: wrong, b: wrong }, Bank: { by: '#Other' }, Other: { c: 'string' } });
    expect(saidOf(paying('Card', 'string'), paying('Card', 'number'))).toEqual(['type_mismatch pay.by.a', 'type_mismatch pay.by.b']);
    // Of `Bank` one field is missing, and of `Paid` two are of another type.
    expect(saidOf(paying('Card', 'string'), paying('Paid', 'number'))).toEqual(['extra_field pay.by.a', 'extra_field pay.by.b', 'missing_required pay.by.c']);
  });
});

describe('which of two arms it is where each rule says another (R259)', () => {
  const choice = (arms: Declared): Declared => ({ ...arms, Top: { pay: Object.keys(arms).map((name) => `#${name}`).join('|') } });

  it('is the one of its fixed value before the one of its name and the one with the least wrong', () => {
    const sent = choice({ Card: { kind: "'card'", a: 'string', b: 'string' } });
    const wanted = choice({ Card: { kind: "'bank'", a: 'string', b: 'string' }, Plastic: { kind: "'card'", a: 'number', b: 'number' } });
    expect(saidOf(sent, wanted)).toEqual(['type_mismatch pay.a', 'type_mismatch pay.b']);
  });

  it('is the one with the least wrong before the first by its text', () => {
    const sent = choice({ Card: { a: 'string', b: 'string' } });
    expect(saidOf(sent, choice({ Any: { a: 'number', b: 'number' }, Zone: { a: 'string', b: 'number' } }))).toEqual(['type_mismatch pay.b']);
    expect(saidOf(sent, choice({ Any: { a: 'string', b: 'number' }, Zone: { a: 'number', b: 'number' } }))).toEqual(['type_mismatch pay.b']);
  });

  it('is the first by its text where nothing else tells, whichever was written first', () => {
    const sent = choice({ Card: { a: 'string', b: 'string' } });
    const [one, other] = [{ a: 'number', b: 'string' }, { a: 'string', b: 'number' }];
    expect(saidOf(sent, choice({ Any: one, Zone: other }))).toEqual(['type_mismatch pay.a']);
    expect(saidOf(sent, choice({ Zone: other, Any: one }))).toEqual(['type_mismatch pay.a']);
  });

  /** The same choice under a name, whose arms are kept in the order they are written in. */
  const named = (names: readonly string[], arms: Declared): Declared => ({ ...arms, Pay: names.map((name) => `#${name}`), Top: { pay: '#Pay' } });

  it('is the same one of a choice with a name, whichever arm is written first or renamed', () => {
    const sent = choice({ Card: { a: 'string' } });
    const said = ['extra_field pay.a', 'missing_required pay.b'];
    const [one, other] = [{ b: 'string' }, { c: 'string' }];
    expect(saidOf(sent, named(['Apple', 'Pear'], { Apple: other, Pear: one }))).toEqual(said);
    expect(saidOf(sent, named(['Pear', 'Apple'], { Apple: other, Pear: one }))).toEqual(said);
    expect(saidOf(sent, named(['Zebra', 'Pear'], { Zebra: other, Pear: one }))).toEqual(said);
  });

  it('is the one with the most of its fields before the one with the least wrong', () => {
    const sent = { Box: { v: 'string' }, Top: { slot: '#Box|{ key: number; map: #Box }' } };
    const wanted = { Box: { v: 'string' }, Top: { slot: '#Box|{ key: string; map: #Box }' } };
    expect(saidOf(sent, wanted)).toEqual(['type_mismatch slot.key']);
    // Of `Few` one field is missing, and of `Near` both are of another type.
    expect(saidOf(choice({ Card: { a: 'string', b: 'string' } }), choice({ Few: { z: 'string' }, Near: { a: 'number', b: 'number' } }))).toEqual(['type_mismatch pay.a', 'type_mismatch pay.b']);
  });
});

describe('an arm whose fixed value is another (R259)', () => {
  const of = (sent: Declared, wanted: Declared, meta: Record<string, unknown> = {}, options: CompareOptions = { isWhole: true }) => {
    const types = { ...written('web', sent), ...written('desk', wanted) };
    const withMeta = (id: string, entry: TypeEntry): TypeEntry => (id.endsWith('#Bank') && id.includes('desk') ? { ...entry, fields: (entry.fields ?? []).map((each) => (each.name === 'kind' ? { ...each, meta } : each)) } : entry);
    return diffRefs(parseTypeRef('type:web#Top'), parseTypeRef('type:desk#Top'), (id) => (types[id] === undefined ? undefined : withMeta(id, types[id] as TypeEntry)), options);
  };
  const sent: Declared = { Top: { pay: '#Card' }, Card: { kind: "'card'", 'next?': '#Deep' }, Deep: { x: 'string' } };
  const wanted: Declared = { Top: { pay: '#Bank|#Cash' }, Bank: { kind: "'bank'", 'next?': '#Deep' }, Cash: { kind: "'cash'" }, Deep: { x: 'string' } };
  const isBroken = ({ diffs }: { diffs: readonly { kind: string }[] }): boolean => diffs.some(({ kind }) => kind === 'type_mismatch' || kind === 'missing_required');

  it('does not take what is sent, and nothing in it is asked', () => {
    expect(isBroken(of(sent, wanted))).toBe(true);
    const at = Array.from({ length: 30 }, (_, i) => i);
    const many: Declared = { Top: { pay: at.map((i) => `#E${i}`).join('|') }, ...Object.fromEntries(at.flatMap((i): Array<[string, Record<string, string>]> => [[`E${i}`, { kind: `'${i}'`, in: `#D${i}` }], [`D${i}`, { [`p${i}`]: 'string' }]])) };
    const { diffs, rulesApplied } = of(many, many, {}, { isWhole: true, mostPairs: 100 });
    expect([diffs, rulesApplied]).toEqual([[], []]);
  });

  it('takes it where the field that tells is nothing the receiver reads', () => {
    expect(isBroken(of(sent, wanted, { exclude: true }))).toBe(false);
    // Nor is it the other one by its name then.
    const named: Declared = { Top: { pay: '#Cash' }, Cash: { kind: "'card'", 'next?': '#Deep' }, Deep: { x: 'string' } };
    expect(isBroken(of(named, wanted, { exclude: true }))).toBe(false);
    expect(isBroken(of(named, wanted))).toBe(true);
  });

  it('takes it at the top of a body where a pipe takes that field away', () => {
    const checked = { validators: ['IsString'] };
    const at = (name: string, value: string, meta: Record<string, unknown> = {}): TypeEntry => ({ ...object(name, [field('kind', value, false, meta), field('at', 'string', false, checked)]), structuralHash: name, declaredIn: `desk#src/${name}.ts` });
    // The one of the same name keeps the field, and refuses what is in it.
    const types: TypeRegistry = { ...written('web', { Cash: { kind: "'card'", at: 'string' } }), 'type:desk#Bank': at('Bank', "'bank'"), 'type:desk#Cash': at('Cash', "'cash'", checked) };
    const ask = (options: CompareOptions) => diffRefs(parseTypeRef('type:web#Cash'), parseTypeRef('type:desk#Bank|type:desk#Cash'), (id) => types[id], options);
    expect(isBroken(ask({ isWhole: true, whitelist: true }))).toBe(false);
    expect(isBroken(ask({ isWhole: true }))).toBe(true);
  });
});

describe('what comparisons of one check share (R259)', () => {
  // The arm that takes it is not the one of its name, so that a wrong answer names the wrong one.
  const sent: Declared = { Top: { pay: '#Cash' }, Cash: { at: '#Deep' }, Deep: { x: 'string' } };
  const wanted = (x: string): Declared => ({ Top: { pay: '#Bank|#Cash' }, Bank: { at: '#Deep' }, Cash: { c: 'string' }, Deep: { x } });
  const askedWith = (readings: SharedReadings) => (of: string, x: string, options: CompareOptions = {}) => {
    const types = { ...written('web', sent), ...written('desk', wanted(x)) };
    return diffRefs(parseTypeRef('type:web#Top'), parseTypeRef('type:desk#Top'), (id) => types[id], { isWhole: true, ...options, shared: { readings, of } }).diffs.map(({ kind, path }) => `${kind} ${path}`);
  };

  it('is nothing where an id stands for another type', () => {
    const ask = askedWith(new Map());
    expect(ask('other', 'number')).not.toEqual([]);
    expect(ask('', 'string')).toEqual([]);
  });

  it('is nothing of what is asked by another setting, or of one field by its path', () => {
    const types = { ...written('web', { Top: { pay: '#Card' }, Card: { at: 'Date' } }), ...written('desk', { Top: { pay: '#Bank|#Cash' }, Bank: { at: 'string' }, Cash: { c: 'string' } }) };
    const readings: SharedReadings = new Map();
    const ask = (options: CompareOptions) => diffRefs(parseTypeRef('type:web#Top'), parseTypeRef('type:desk#Top'), (id) => types[id], { isWhole: true, ...options, shared: { readings, of: '' } }).diffs.length;
    expect([ask({}), ask({ disableRules: ['date-string'] }), ask({})]).toEqual([0, 1, 0]);
    const kept = readings.size;
    ask({ missingRules: [{ path: 'pay', names: ['at'], rule: 'other', note: '' }] });
    ask({ emptyWrittenAt: ['pay'] });
    expect(readings.size).toBe(kept);
  });

  /** What each asks alone, and what they ask one after the other. */
  const asked = (types: TypeRegistry, sent: string, wanted: string, options: readonly CompareOptions[]): [number[], number[]] => {
    const readings: SharedReadings = new Map();
    const ask = (more: CompareOptions) => diffRefs(parseTypeRef(sent), parseTypeRef(wanted), (id) => types[id], { isWhole: true, ...more }).diffs.filter(({ kind }) => kind !== 'extra_field').length;
    return [options.map((each) => ask(each)), options.map((each) => ask({ ...each, shared: { readings, of: '' } }))];
  };

  it('is nothing of a body where one of two with nothing written has a pipe that takes fields away', () => {
    const checked = { validators: ['IsString'] };
    // The pipe takes `at` away before it is read as a number in `Bank`, which then takes the body; without one only `Cash` does.
    const at = (name: string, type: string, meta: Record<string, unknown> = {}): TypeEntry => ({ ...object(name, [field('at', type, false, meta), field('sku', 'string', false, checked)]), structuralHash: name, declaredIn: `desk#src/${name}.ts` });
    const types: TypeRegistry = { ...written('web', { Sent: { at: 'string', sku: 'string', more: 'string' } }), 'type:desk#Bank': at('Bank', 'number'), 'type:desk#Cash': at('Cash', 'string', checked) };
    const [alone, beside] = asked(types, 'type:web#Sent', 'type:desk#Bank|type:desk#Cash', [{ emptyIsWritten: true, whitelist: true }, { emptyIsWritten: true }]);
    expect(alone).toEqual([0, 0]);
    expect(beside).toEqual(alone);
  });

  it('is nothing of a type where a call writes one of its fields empty', () => {
    // Of `{}` nothing is known until it is one that was written, and then only `Later` takes it.
    const types = { ...written('web', { Top: { headers: '{}' } }), ...written('desk', { Held: { headers: '#Auth' }, Auth: { auth: 'string' }, Later: { headers: '#Maybe' }, Maybe: { 'auth?': 'string' } }) };
    const [alone, beside] = asked(types, 'type:web#Top', 'type:desk#Held|type:desk#Later', [{}, { emptyWrittenAt: ['headers'] }]);
    expect(alone).toEqual([0, 0]);
    expect(beside).toEqual(alone);
  });
});

describe('a fixed value that is made from other values (R259)', () => {
  it('tells nothing of which arm is meant', () => {
    const types: TypeRegistry = {
      ...written('web', { Cash: { kind: "'1'", at: 'string' } }),
      ...written('desk', { Bank: { iban: 'string' } }),
      'type:desk#One': { name: 'One', kind: 'enum', declaredIn: '', structuralHash: 'one', members: ['1'] },
      'type:desk#Cash': { ...object('Cash', [field('kind', 'type:desk#One', false, { converts: { number: ['string'] } }), field('at', 'string')]), structuralHash: 'desk' },
    };
    const { diffs } = diffRefs(parseTypeRef('type:web#Cash'), parseTypeRef('type:desk#Bank|type:desk#Cash'), (id) => types[id], { isWhole: true });
    expect(diffs.filter(({ kind, rule }) => kind !== 'extra_field' && rule === null)).toEqual([]);
  });
});

describe('a choice there are too many pairs in to know which arm is meant (R259)', () => {
  it('is said not to be compared, and nothing of it is said to be wrong', () => {
    const at = Array.from({ length: 12 }, (_, i) => i);
    const alike: Declared = { Top: { pay: at.map((i) => `#E${i}`).join('|') }, ...Object.fromEntries(at.flatMap((i): Array<[string, Record<string, string>]> => [[`E${i}`, { in: `#D${i}` }], [`D${i}`, { deep: `#L${i}` }], [`L${i}`, { [`p${i}`]: 'string' }]])) };
    const types = { ...written('web', alike), ...written('desk', alike) };
    const { diffs, rulesApplied } = diffRefs(parseTypeRef('type:web#Top'), parseTypeRef('type:desk#Top'), (id) => types[id], { isWhole: true, mostPairs: 60 });
    expect([diffs, rulesApplied]).toEqual([[], ['too-many-types:.']]);
  });
});

describe('a choice of many shapes (R259)', () => {
  const events = (count: number, deep = 'string'): Declared => {
    const at = Array.from({ length: count }, (_, i) => i);
    return { Top: { event: at.map((i) => `#Event${i}`).join('|') }, ...Object.fromEntries(at.map((i) => [`Event${i}`, { kind: `'${i}'`, sku: i === 3 ? deep : 'string', 'next?': '#Top' }])) };
  };
  const rulesOf = (sent: Declared, wanted: Declared): string[] => {
    const types = { ...written('web', sent), ...written('desk', wanted) };
    return diffRefs(parseTypeRef('type:web#Top'), parseTypeRef('type:desk#Top'), (id) => types[id], { isWhole: true }).rulesApplied;
  };

  it('is compared to its end, each with the one of its kind', () => {
    expect(saidOf(events(40), events(40))).toEqual([]);
    expect(saidOf(events(40), events(40, 'number'))).toEqual(['type_mismatch event.sku']);
    expect(rulesOf(events(40), events(40))).toEqual([]);
  });

  it('is said not to be compared where there are more, so that nothing found is no proof', () => {
    expect(rulesOf(events(101), events(101, 'number'))).toEqual(expect.arrayContaining([expect.stringMatching(/^too-many-types/), 'choice-too-wide']));
  });
});

describe('what is asked of a type where it stands (R259)', () => {
  it('is not asked of the same type elsewhere, by whichever way it was met first', () => {
    // Behind a pipe that strips what has no decorator, `note` is lost of the body, and not of what is inside it.
    const sent = { ...written('web', { Top: { name: 'string', note: 'string', 'next?': '#Top' } }) };
    const decorated = [field('name', 'string', false, { validators: ['IsString'] }), field('note', 'string'), field('next', 'type:desk#Top', true, { validators: ['ValidateNested'] })];
    const types: TypeRegistry = { ...sent, 'type:desk#Top': { ...object('Top', decorated), declaredIn: 'desk#src/types.ts' } };
    const { diffs } = diffRefs(parseTypeRef('type:web#Top'), parseTypeRef('type:desk#Top'), (id) => types[id], { isWhole: true, whitelist: true });
    expect(diffs.map(({ path, rule, elsewhere }) => [path, rule, elsewhere])).toEqual([['note', expect.stringContaining('whitelist'), undefined]]);
  });

  it('hides nothing of the same type further in, where another thing is wrong in it', () => {
    // Of the body `note` is lost, whatever it is; inside it is read, and is of another type.
    const sent = written('web', { Top: { name: 'string', note: 'number', 'next?': '#Top' } });
    const decorated = [field('name', 'string', false, { validators: ['IsString'] }), field('note', 'string'), field('next', 'type:desk#Top', true, { validators: ['ValidateNested'] })];
    const types: TypeRegistry = { ...sent, 'type:desk#Top': { ...object('Top', decorated), declaredIn: 'desk#src/types.ts' } };
    const { diffs } = diffRefs(parseTypeRef('type:web#Top'), parseTypeRef('type:desk#Top'), (id) => types[id], { isWhole: true, whitelist: true });
    expect(diffs.map(({ path, kind }) => `${kind} ${path}`).sort()).toEqual(['extra_field note', 'type_mismatch next.note']);
  });
});
