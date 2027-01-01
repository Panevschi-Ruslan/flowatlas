import { describe, expect, it } from 'vitest';
import { elsewhereOf, MOST_PLACES, placedOnce, placesOver, type Found, type Places, type Way } from './places.js';

const at = (shortest: string, ...others: string[]): Places => ({ shortest, others, count: others.length, isMore: false });

const once = (places: Record<string, Places>, ...rows: Array<[key: string, inside: string, same: string]>) =>
  placedOnce(
    rows.map(([key, inside, same]): Found<string> => ({ key, inside, same, value: key })),
    (key) => places[key] as Places,
  ).map(({ key, all, count }) => ({ key, all, ...elsewhereOf({ count }) }));

describe('what is found in pairs of types, said once (R259)', () => {
  it('is said at the nearest place, with the others beside it', () => {
    expect(once({ price: at('first', 'second.of') }, ['price', 'amount', 'amount'])).toEqual([{ key: 'price', all: ['first.amount', 'second.of.amount'], elsewhere: 1 }]);
  });

  it('is one where two pairs hold the same two types, whichever is read first', () => {
    const places = { far: at('a.b.c'), near: at('d') };
    const said = [{ key: 'near', all: ['d.amount', 'a.b.c.amount'], elsewhere: 1 }];
    expect(once(places, ['far', 'amount', 'amount'], ['near', 'amount', 'amount'])).toEqual(said);
    expect(once(places, ['near', 'amount', 'amount'], ['far', 'amount', 'amount'])).toEqual(said);
  });

  it('is not counted again where a type sent as a whole holds itself', () => {
    expect(once({ whole: at(''), part: at('next') }, ['whole', 'amount', 'amount'], ['part', 'amount', 'amount'])).toEqual([{ key: 'whole', all: ['amount', 'next.amount'] }]);
  });

  it('is at the same places in whatever order the fields are, where there are more than are told', () => {
    const ways = Array.from({ length: MOST_PLACES * 2 }, (_, i): Way => ({ at: `f${String(i).padStart(3, '0')}`, to: 'price' }));
    const placesOf = (fields: readonly Way[]): Places => placesOver((key) => (key === 'root' ? fields : []), 'root').placesOf('price');
    const [one, other] = [placesOf(ways), placesOf([...ways].reverse())];
    expect(one.others).toHaveLength(MOST_PLACES);
    expect(one.isMore).toBe(true);
    expect(other).toEqual(one);
  });

  it('stays two where what is wrong is not the same', () => {
    expect(once({ price: at('first') }, ['price', 'amount', 'amount'], ['price', 'unit', 'unit']).map(({ all }) => all)).toEqual([['first.amount'], ['first.unit']]);
  });
});
