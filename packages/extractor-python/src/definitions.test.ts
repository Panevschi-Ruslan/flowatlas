import { describe, expect, it } from 'vitest';
import { definitionsAfter, definitionsAt, stateAt, workOn, type Definition } from './definitions.js';
import { parseModule, walk, type Expression, type Statement } from './syntax/index.js';

type Name = Extract<Expression, { kind: 'name' }>;

const bodyOf = (lines: readonly string[]): readonly Statement[] => parseModule(`${lines.join('\n')}\n`).body;

/** Each place `name` is read or given something. */
const placesOf = (body: readonly Statement[], name: string): readonly Name[] => {
  const found: Name[] = [];
  walk(body, (node) => {
    if (node.kind === 'name' && node.id === name) found.push(node);
  });
  return found;
};

const said = (all: readonly Definition[]): readonly string[] =>
  all.map((each) => {
    if (each.how === 'value' || each.how === 'added') return `${each.how} ${each.value.kind === 'number' ? each.value.text : each.value.kind}`;
    if (each.how === 'imported') return `imported ${each.path}`;
    return each.how === 'starred' ? `starred ${each.path} (${said(each.to).join(', ')})` : each.how;
  });

const many = (count: number, line: (i: number) => readonly string[]): readonly string[] => Array.from({ length: count }, (_, i) => line(i)).flat();
const under = (opens: string, lines: readonly string[]): readonly string[] => [opens, ...lines.map((line) => `    ${line}`)];

/** What it takes to say what a name is at every place it stands. */
const askedEverywhere = (lines: readonly string[]): { readonly gone: number; readonly held: number } => {
  const body = bodyOf(lines);
  for (const place of placesOf(body, 'name')) {
    stateAt(body, 'name', place);
    definitionsAt(body, 'name', place, 8);
  }
  definitionsAfter(body, 'name');
  return workOn(body);
};

describe('the work of following a name, counted and not timed (P441)', () => {
  const conditions = (count: number): readonly string[] => many(count, (i) => [`if flags[${i}]:`, `    name = name.where(${i})`]);
  const added = (count: number): readonly string[] => many(count, (i) => [`if flags[${i}]:`, `    name += "${i}"`]);

  it.each<[string, (count: number) => readonly string[]]>([
    ['in a loop', (count) => under('for each in all:', conditions(count))],
    ['in a loop in a loop', (count) => under('for each in all:', under('for own in each:', conditions(count)))],
    ['in a try in a loop', (count) => under('for each in all:', [...under('try:', conditions(count)), 'except ValueError:', '    pass'])],
    ['in a while and its else', (count) => [...under('while all:', conditions(count)), ...under('else:', conditions(count))]],
    ['in an if', (count) => under('if all:', conditions(count))],
    ['in a finally', (count) => [...under('try:', conditions(count)), ...under('finally:', conditions(count))]],
    ['in a loop each', (count) => many(count, (i) => ['for each in all:', `    name = name.where(${i})`])],
    ['in a try each', (count) => under('for each in all:', many(count, (i) => ['try:', `    name = name.where(${i})`, 'except ValueError:', '    pass']))],
    ['added to', (count) => under('for each in all:', added(count))],
    ['in a case each', (count) => under('for each in all:', ['try:', ...under('match each:', many(count, (i) => [`case ${i}:`, `    name = name.where(${i})`])).map((line) => `    ${line}`), 'except ValueError:', '    pass'])],
    ['imported in a try each', (count) => under('for each in all:', many(count, (i) => ['try:', `    from shop${i} import name`, 'except ImportError:', '    pass']))],
    ['with an import of everything in an if each', (count) => under('for each in all:', many(count, (i) => [`if flags[${i}]:`, `    from shop${i} import *`]))],
    ['with an import of everything in a try each', (count) => under('for each in all:', many(count, (i) => ['try:', `    from shop${i} import *`, 'except ImportError:', '    pass']))],
    ['with an import of everything in a case each', (count) => ['try:', ...under('match each:', many(count, (i) => [`case ${i}:`, `    from shop${i} import *`])).map((line) => `    ${line}`), 'finally:', '    name']],
    ['with an import of everything each', (count) => many(count, (i) => [`from shop${i} import *`])],
    ['with a break each', (count) => under('for each in all:', many(count, (i) => [`if flags[${i}]:`, `    name = name.where(${i})`, '    break']))],
    ['with a continue each', (count) => under('for each in all:', many(count, (i) => [`if flags[${i}]:`, `    name = name.where(${i})`, '    continue']))],
    ['in each part of a try', (count) => under('for each in all:', ['try:', 'except ValueError:', 'else:', 'finally:'].flatMap((opens) => under(opens, conditions(count / 4))))],
  ])('grows with the lines: %s', (_, body) => {
    for (const count of [400, 800, 1_600]) {
      const { gone, held } = askedEverywhere(['name = 1', ...body(count)]);
      // The first lines are followed anew each, up to a fixed number; then so many for each further one.
      expect(gone).toBeLessThan(100_000 + 20 * count);
      expect(held).toBeLessThan(100_000 + 20 * count);
    }
  });

  const stars = (count: number): readonly string[] => many(count, (i) => [`if flags[${i}]:`, `    from shop${i} import *`]);

  it.each<[string, (count: number) => readonly string[], (inner: readonly string[]) => readonly string[]]>([
    ['loop', conditions, (inner) => under('for each in all:', inner)],
    ['try', conditions, (inner) => [...under('try:', inner), 'except ValueError:', '    pass']],
    ['loop with imports of everything', stars, (inner) => under('for each in all:', inner)],
    ['try with imports of everything', stars, (inner) => [...under('try:', inner), 'except ValueError:', '    pass']],
  ])('does not double with each %s inside another', (_, lines, opens) => {
    const deep = (depth: number): readonly string[] => (depth === 0 ? lines(400) : opens(deep(depth - 1)));
    const work = (depth: number): number => askedEverywhere(['name = 1', ...deep(depth)]).gone;
    expect(work(10) / work(5)).toBeLessThan(5);
  });

  it('holds no more under an import of everything than is at hand, and says that there is more', () => {
    const body = bodyOf(['name = 1', ...many(100, (i) => [`if flags[${i}]:`, `    name = ${i}`]), 'from shop import *']);
    const [star, more] = definitionsAfter(body, 'name');
    expect(more).toBeUndefined();
    expect(star?.how === 'starred' ? said(star.to) : []).toHaveLength(33);
    expect(star?.how === 'starred' ? star.to.at(-1) : undefined).toEqual({ how: 'lost' });
  });
});

/** Lines about another name, enough of them to have everything kept once it was asked about. */
const REST = under('for each in all:', many(400, (i) => [`if flags[${i}]:`, `    other = other.where(${i})`]));

describe('every way to a line is seen, and no other', () => {
  /** What the name may be on the line `seen(name)`. */
  const seen = (lines: readonly string[], isKept: boolean): readonly string[] => {
    const body = bodyOf(isKept ? [...lines, ...REST] : lines);
    for (const place of placesOf(body, 'other')) stateAt(body, 'other', place);
    const line = lines.findIndex((each) => each.trim() === 'seen(name)') + 1;
    const [place] = placesOf(body, 'name').filter((each) => each.line === line);
    if (place === undefined) throw new Error('nothing asks for the name');
    return [...said(definitionsAt(body, 'name', place))].sort();
  };

  it.each<[string, readonly string[], readonly string[]]>([
    ['a finally, after what the else gives', ['name = 1', 'try:', '    run()', 'except ValueError:', '    pass', 'else:', '    name = 2', 'finally:', '    seen(name)'], ['value 1', 'value 2']],
    ['a finally, after an else that stops halfway', ['name = 1', 'try:', '    run()', 'except ValueError:', '    pass', 'else:', '    name = 2', '    run()', '    name = 3', 'finally:', '    seen(name)'], ['value 1', 'value 2', 'value 3']],
    ['a finally, after each part', ['name = 1', 'try:', '    name = 2', 'except ValueError:', '    name = 3', 'except KeyError:', '    name = 4', 'else:', '    name = 5', 'finally:', '    seen(name)'], ['value 1', 'value 2', 'value 3', 'value 4', 'value 5']],
    ['a finally, after an else that returns', ['name = 1', 'try:', '    run()', 'except ValueError:', '    pass', 'else:', '    if each:', '        name = 2', '        return', 'finally:', '    seen(name)'], ['value 1', 'value 2']],
    ['a finally, after an else that never runs', ['name = 1', 'try:', '    return', 'except ValueError:', '    pass', 'else:', '    name = 2', 'finally:', '    seen(name)'], ['value 1']],
    ['a finally, after an except that gives the name its error', ['name = 1', 'try:', '    run()', 'except ValueError as name:', '    pass', 'finally:', '    seen(name)'], ['lost', 'value 1']],
    ['the lines after a try with all four', ['name = 1', 'try:', '    run()', 'except ValueError:', '    name = 2', 'else:', '    name = 3', 'finally:', '    run()', 'seen(name)'], ['value 2', 'value 3']],
    ['an except, after a case that raises', ['name = 1', 'try:', '    match each:', '        case "a":', '            name = 2', '            raise ValueError', '        case _:', '            pass', 'except ValueError:', '    seen(name)'], ['value 1', 'value 2']],
    ['a finally, after a case that returns', ['name = 1', 'try:', '    match each:', '        case "a":', '            name = 2', '            return', 'finally:', '    seen(name)'], ['value 1', 'value 2']],
    ['an except, after a case that sets it back', ['name = 1', 'try:', '    match each:', '        case "a":', '            name = 2', '            run()', '            name = 3', 'except ValueError:', '    seen(name)'], ['value 1', 'value 2', 'value 3']],
    ['a finally, after a case in the else', ['name = 1', 'try:', '    run()', 'except ValueError:', '    pass', 'else:', '    match each:', '        case "a":', '            name = 2', '            return', 'finally:', '    seen(name)'], ['value 1', 'value 2']],
    ['an except, after a case that adds to it, and not to what another left', ['name = 1', 'try:', '    match each:', '        case "a":', '            raise ValueError', '        case "b":', '            name += 2', '            raise ValueError', 'except ValueError:', '    seen(name)'], ['added 2', 'value 1']],
    ['an except, after a case that captures it', ['name = 1', 'try:', '    match each:', '        case name:', '            raise ValueError', 'except ValueError:', '    seen(name)'], ['lost', 'value 1']],
    ['an except, after a case nested in others', ['name = 1', 'try:', '    if each:', '        match each:', '            case "a":', '                for own in each:', '                    match own:', '                        case "b":', '                            name = 2', '                            raise ValueError', 'except ValueError:', '    seen(name)'], ['value 1', 'value 2']],
    ['a case, after one whose if said no to what it captured', ['name = 1', 'match each:', '    case name if run():', '        pass', '    case _:', '        seen(name)'], ['lost', 'value 1']],
    ['the if of a case, after what it captures', ['name = 1', 'match each:', '    case name if (', '        seen(name)', '    ):', '        pass'], ['lost']],
    ['an except, after a with that gives it and raises', ['name = 1', 'try:', '    with 2 as name:', '        raise ValueError', 'except ValueError:', '    seen(name)'], ['value 1', 'value 2']],
    ['an except, after a loop that gives it and raises', ['name = 1', 'try:', '    for name in each:', '        raise ValueError', 'except ValueError:', '    seen(name)'], ['lost', 'value 1']],
    ['an except, after an if whose condition gives it and whose ways all raise', ['name = 1', 'try:', '    if (name := 2):', '        raise ValueError', '    else:', '        raise ValueError', 'except ValueError:', '    seen(name)'], ['value 1', 'value 2']],
    ['an except, after a while whose condition gives it', ['name = 1', 'try:', '    while (name := 2):', '        raise ValueError', 'except ValueError:', '    seen(name)'], ['lost', 'value 1']],
    ['the lines of a while whose condition gives it', ['name = 1', 'while name := run():', '    seen(name)'], ['lost']],
    ['an except, after a case that imports it', ['name = 1', 'try:', '    match each:', '        case "a":', '            from shop import name', '            raise ValueError', 'except ValueError:', '    seen(name)'], ['imported shop.name', 'value 1']],
    ['an except, after a case that imports everything', ['name = 1', 'try:', '    match each:', '        case "a":', '            from shop import *', '            raise ValueError', 'except ValueError:', '    seen(name)'], ['starred shop (value 1)', 'value 1']],
    ['an import of everything, over what each way left', ['if each:', '    from shop import name', 'else:', '    name = 2', 'from orders import *', 'seen(name)'], ['starred orders (imported shop.name, value 2)']],
    ['after a loop, an import of everything before a break', ['name = 1', 'for each in all:', '    if each:', '        from shop import *', '        break', '    raise ValueError', 'seen(name)'], ['starred shop (value 1)', 'value 1']],
    ['after a loop, an import before a break, and not what goes on to a raise',['name = 1', 'for each in all:', '    if each:', '        from shop import name', '        break', '    from orders import *', '    raise ValueError', 'seen(name)'], ['imported shop.name', 'value 1']],
    ['a finally, after an import of everything in a with that gives it', ['name = 1', 'try:', '    with 2 as name:', '        from shop import *', '        raise ValueError', 'finally:', '    seen(name)'], ['starred shop (value 2)', 'value 1', 'value 2']],
    ['an except, and nothing of what only who checks types reads', ['name = 1', 'try:', '    if TYPE_CHECKING:', '        from shop import name', '    else:', '        name = 2', '    run()', 'except ValueError:', '    seen(name)'], ['value 1', 'value 2']],
    ['after a loop, what a break left', ['name = 1', 'for each in all:', '    if each:', '        name = 2', '        break', '    name = 3', 'seen(name)'], ['value 1', 'value 2', 'value 3']],
    ['after a loop that ends in a raise, what a break left', ['name = 1', 'for each in all:', '    if each:', '        name = 2', '        break', '    raise ValueError', 'seen(name)'], ['value 1', 'value 2']],
    ['the next round, what a continue left', ['name = 1', 'for each in all:', '    seen(name)', '    if each:', '        name = 2', '        continue', '    name = 3'], ['value 1', 'value 2', 'value 3']],
    ['the next round, and nothing of a break', ['name = 1', 'for each in all:', '    seen(name)', '    if each:', '        name = 2', '        break', '    raise ValueError'], ['value 1']],
    ['after a loop, a break under the else of one inside it', ['name = 1', 'for each in all:', '    for own in each:', '        pass', '    else:', '        name = 2', '        break', '    raise ValueError', 'seen(name)'], ['value 1', 'value 2']],
    ['after a loop, what each finally gives on the way of a break', ['name = 1', 'for each in all:', '    try:', '        try:', '            if each:', '                name = 2', '                break', '        finally:', '            name = 3', '    finally:', '        run()', '    raise ValueError', 'seen(name)'], ['value 1', 'value 3']],
    ['after a loop, a break in a finally, past that one', ['name = 1', 'for each in all:', '    try:', '        run()', '    finally:', '        if each:', '            name = 2', '            break', '        name = 3', '    raise ValueError', 'seen(name)'], ['value 1', 'value 2']],
    ['after a loop, nothing of a break of one inside it that is given another', ['name = 1', 'for each in all:', '    for own in each:', '        name = 2', '        break', '    name = 3', 'seen(name)'], ['value 1', 'value 3']],
  ])('%s', (_, lines, expected) => {
    expect(seen(lines, false)).toEqual(expected);
    expect(seen(lines, true)).toEqual(expected);
  });
});

describe('a name is the same where what is before a line is kept as where it is followed anew', () => {
  const read = (lines: readonly string[]): readonly (readonly string[])[] => {
    const body = bodyOf(lines);
    for (const place of placesOf(body, 'other')) stateAt(body, 'other', place);
    expect(workOn(body).gone > 100_000).toBe(lines.length > REST.length);
    return placesOf(body, 'name').map((place) => said(definitionsAt(body, 'name', place)));
  };

  it.each<[string, readonly string[]]>([
    ['a loop', ['name = 1', 'for each in all:', '    name', '    name = 2', '    name', 'else:', '    name', 'name']],
    ['a loop that gives it an item', ['name = 1', 'for name in all:', '    name', '    name = 2', 'name']],
    ['a loop that leaves something not known', ['name = 1', 'for each in all:', '    name', '    for name in each:', '        pass', 'name']],
    ['a while', ['name = 1', 'while name:', '    if each:', '        name = 2', '    else:', '        name = 3', '    name', 'name']],
    ['a try', ['name = 1', 'try:', '    name = 2', '    name = 3', 'except ValueError:', '    name', 'else:', '    name', '    name = 4', 'finally:', '    name', 'name']],
    ['a return', ['name = 1', 'for each in all:', '    if each:', '        name = 2', '        return', '    name', 'name']],
    ['a value given in a condition', ['name = 1', 'for each in all:', '    if each and (name := 2):', '        name', '        name = 3', '    name', 'name']],
    ['a loop in a loop', ['name = 1', 'for each in all:', '    name', '    for own in each:', '        name', '        name = 2', '    name', '    name = 3', 'name']],
    ['imports', ['name = 1', 'for each in all:', '    name', '    try:', '        from shop import name', '        name', '    except ImportError:', '        from orders import *', '    name', 'name']],
    ['something added', ['name = 1', 'for each in all:', '    name += 2', '    name', 'name += 3', 'name']],
  ])('%s', (_, lines) => {
    expect(read([...lines, ...REST])).toEqual(read(lines));
  });

  it('names every value a name may have, past those at hand', () => {
    const lines = ['name = -1', 'for each in all:', ...many(100, (i) => [`    if flags[${i}]:`, `        name = ${i}`]), 'name'];
    const all = read([...lines, ...REST]);
    expect(all.at(-1)).toEqual(read(lines).at(-1));
    expect(all.at(-1)).toHaveLength(101);
  });
});
