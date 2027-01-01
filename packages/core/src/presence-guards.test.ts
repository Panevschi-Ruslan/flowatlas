import { Project } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { readFields } from './field-reads.js';

/** Which reads of `reason` a check covers: those that run only where it was found, and no other (R243). */
const FIELDS = 'interface Req { id: string; reason: string; maybe?: string; parts: { at: string; maybe?: string }; list: string[] }\ndeclare function use(...of: unknown[]): string;\ndeclare function need(of: unknown): boolean;\ndeclare function fail(): never;\ndeclare const schema: { parse(of: unknown): unknown };\ndeclare const logger: { debug(...of: unknown[]): void };\n';
const readsIn = (body: string, param = 'v: Req', before = '', strict = true): string[] => {
  const file = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict, target: 9 } }).createSourceFile('a.ts', `${FIELDS}${before}function one(${param}) {\n${body}\n}`);
  const fn = file.getFunctionOrThrow('one');
  return readFields(fn, [{ param: 0, state: { kind: 'payload', prefix: [] } }], { idOf: () => 'one', isOwn: () => true, guards: true, followLists: true }).reads.map(
    ({ field, guarded, whenAbsent, countedOn, maybeChecked }) =>
      [field, guarded === true ? 'guarded' : 'bare', whenAbsent, countedOn === true ? 'counted on' : undefined, maybeChecked === true ? 'maybe checked' : undefined].filter(Boolean).join(' '),
  );
};
const isAllGuarded = (reads: readonly string[]): boolean => reads.length > 0 && reads.every((read) => read.includes(' guarded'));

describe('a read a check covers (R243)', () => {
  it.each([
    ['in its branch', 'if (v.reason) {\nreturn use(v.reason);\n}'],
    ['in its other branch', 'if (v.reason === undefined) {\nreturn use();\n} else {\nreturn use(v.reason);\n}'],
    ['after one that leaves', 'if (v.reason == null) return;\nuse(v.reason);'],
    ['after one that leaves at its end', 'if (!v.reason) {\nuse();\nthrow new Error();\n}\nuse(v.reason);'],
    ['after one that leaves for something else too', 'if (!v.id || !v.reason) return;\nuse(v.reason);\nuse(v.id);'],
    ['after one whose other branch leaves', 'if (v.reason) {\nuse(1);\n} else {\nreturn;\n}\nuse(v.reason);'],
    ['in a function made after one that leaves', 'if (!v.reason) return;\nreturn () => {\nuse(v.reason);\n};'],
    ['right of it', 'return v.reason &&\nuse(v.reason);'],
    ['right of its absence', 'return !v.reason ||\nuse(v.reason);'],
    ['in the branch of a condition', "return v.reason !== undefined\n? use(v.reason)\n: '';"],
    ['with more asked than that', "if (v.reason && v.reason.length > 2) {\nuse(v.reason);\n}"],
    ['by its type', "if (typeof v.reason === 'string') {\nuse(v.reason);\n}"],
    ['by its key', "if ('reason' in v) {\nuse(v.reason);\n}"],
    ['by something read off it', "if (v.reason?.startsWith('a')) {\nuse(v.reason);\n}"],
    ['by a name for the check', 'const has = v.reason !== undefined;\nif (has) {\nuse(v.reason);\n}'],
    ['after it was given', "v.reason ??= 'none';\nuse(v.reason.trim());"],
    ['after it was given where it was not there', "if (!v.reason) v.reason = 'none';\nuse(v.reason.trim());"],
    ['by a local given one where it was not there', "let reason = v.reason;\nif (!reason) reason = 'none';\nuse(reason.trim());"],
    ['by a local given one in a block', "let reason = v.reason;\nif (reason === undefined) {\nreason = 'none';\n}\nuse(reason.trim());"],
    ['by a local given one by `??=`', "let reason = v.reason;\nreason ??= 'none';\nuse(reason.trim());"],
    ['by a local given one by `||=`', "let reason = v.reason;\nreason ||= 'none';\nuse(reason.trim());"],
    ['by a local given itself or another', "let reason = v.reason;\nreason = reason ?? 'none';\nuse(reason.trim());"],
    ['by a local given itself or another by a condition', "let reason = v.reason;\nreason = reason ? reason : 'none';\nuse(reason.trim());"],
    ['by a local given one in each branch', "let reason = v.reason;\nif (v.id) reason = 'a';\nelse reason = 'b';\nuse(reason.trim());"],
    ['by a local in the branch it was given one in', "let reason = v.reason;\nif (v.id) {\nreason = 'a';\nuse(reason.trim());\n}"],
    ['asked as the second of two', 'if (v.id && v.reason) {\nuse(v.reason.trim());\n}'],
    ['asked as the third of three', 'if (v.id && v.list && v.reason) {\nuse(v.reason.trim());\n}'],
    ['asked with another, where not both are there', 'if (!(v.id && v.reason)) return;\nuse(v.reason.trim());'],
    ['asked with another, where one is not', 'if (!v.id || !v.reason) return;\nuse(v.reason.trim());'],
    ['asked as the second of two in a condition', "return v.id && v.reason\n? use(v.reason.trim())\n: '';"],
    ['asked as the second of three handed on', 'return v.id && v.reason &&\nuse(v.reason.trim());'],
    ['asked by `Boolean`', 'const has = Boolean(v.reason);\nif (!has) return;\nuse(v.reason.trim());'],
    ['asked by `Array.isArray`', 'if (!Array.isArray(v.reason)) return;\nuse(v.reason.join());'],
    ['asked as the second of two by a name for both', 'const ok = v.id && v.reason;\nif (!ok) return;\nuse(v.reason.trim());'],
    ['asked by a name for both, around it', 'const ok = v.id && v.reason;\nif (ok) {\nuse(v.reason.trim());\n}'],
    ['asked by a name for both that another name asks', 'const ok = v.id && v.reason;\nconst go = v.list && ok;\nif (!go) return;\nuse(v.reason.trim());'],
    ['asked by a name for the absence of one', 'const isShort = !v.id || !v.reason;\nif (isShort) return;\nuse(v.reason.trim());'],
    ['asked by a name for not both', 'const isShort = !(v.id && v.reason);\nif (isShort) return;\nuse(v.reason.trim());'],
    ['asked by a name for `!!` of both', 'const ok = !!(v.id && v.reason);\nif (!ok) return;\nuse(v.reason.trim());'],
    ['asked by a name for `Boolean` of both', 'const ok = Boolean(v.id && v.reason);\nif (!ok) return;\nuse(v.reason.trim());'],
    ['by a local that holds it','const reason = v.reason;\nif (!reason) return;\nuse(reason);'],
    ['by a local taken out of it', 'const { reason } = v;\nif (!reason) return;\nuse(reason);'],
    ['by a value written for a local taken out of it', "const { reason = 'none' } = v;\nuse(reason.trim());"],
  ])('is one %s', (_name, body) => {
    const reads = readsIn(body);
    expect(reads.join()).toContain('reason');
    expect(isAllGuarded(reads)).toBe(true);
  });

  it('is one of a list that a filter before it went through', () => {
    const reads = readsIn('return v.filter((each) => each.reason).map((it) =>\nuse(it.reason.trim()));', 'v: Req[]');
    expect(isAllGuarded(reads)).toBe(true);
  });

  it.each([
    ['beside a value for when it is not there', "const a = v.reason ?? 'x';\nreturn a + v.reason.trim();"],
    ['on the same line as one', "return (v.reason ?? 'x') + v.reason.trim();"],
    ['on the same line before one', "return v.reason.trim() + (v.reason ?? 'x');"],
    ['after a check that goes on', 'if (v.reason) use(1);\nreturn v.reason.trim();'],
    ['where the check found nothing', 'if (!v.reason) {\nreturn use(v.reason.trim());\n}'],
    ['before the check', 'use(v.reason.trim());\nif (!v.reason) return;'],
    ['where only one of two was asked', 'if (v.reason || v.id) {\nuse(v.reason.trim());\n}'],
    ['where another branch checks', 'if (v.id) {\nif (!v.reason) return;\n}\nuse(v.reason.trim());'],
    ['where only `null` was asked for, which a field left out is not', 'if (v.reason === null) return;\nuse(v.reason.trim());'],
    ['after a condition that fails without it', "if (!v.reason.includes('@')) return;\nuse(v.reason);"],
    ['where either of two was enough, asked second', 'if (v.id || v.reason) {\nuse(v.reason.trim());\n}'],
    ['handed on as the second of two', 'return v.id && v.reason;'],
    ['held by a name for both that is returned', 'const ok = v.id && v.reason;\nif (!ok) return;\nreturn ok;'],
    ['held by a name for both that is sent', 'const ok = v.id && v.reason;\nuse(ok);\nif (!ok) return;'],
    ['held by a name for both that is written', 'const ok = v.id && v.reason;\nif (!ok) return;\nconst out = { ok };\nuse(out);'],
    ['held by a name for both that is never used', 'const ok = v.id && v.reason;\nuse(1);'],
    ['held by a name for both that a `let` gives', 'let ok = v.id && v.reason;\nif (!ok) return;\nuse(1);'],
    ['where a name for either of two was asked', 'const ok = v.id || v.reason;\nif (!ok) return;\nuse(v.reason.trim());'],
    ['written over another as it is', 'let id = v.id;\nid ||= v.reason;\nuse(id);'],
    ['by a local given nothing where it was not there', 'let reason: string | undefined = v.reason;\nif (!reason) reason = undefined;\nuse(reason!.trim());'],
    ['by a local given one in one branch only', "let reason = v.reason;\nif (v.id) reason = 'a';\nuse(reason.trim());"],
    ['by a local given one after it was used', "let reason = v.reason;\nuse(reason.trim());\nreason = 'a';"],
    ['by a local added to', "let reason = v.reason;\nreason += 'a';\nuse(1);"],
    ['by a local with one use that is bare', 'const reason = v.reason;\nif (reason) use(1);\nreturn reason.trim();'],
  ])('is not one %s', (_name, body) => {
    expect(readsIn(body)).toContain('reason bare');
  });

  it('says nothing is done without it where the condition itself fails', () => {
    expect(readsIn("if (!v.reason.includes('@')) return;\nuse(v.reason);")).toEqual(['reason bare', 'reason bare']);
    expect(readsIn("if (!v.reason?.includes('@')) return;\nuse(v.reason);")).toEqual(['reason guarded returns', 'reason guarded returns']);
  });

  it('says what the code does without it, by the field and by a local', () => {
    expect(readsIn('if (!v.reason) throw new Error();\nuse(v.reason);')).toEqual(['reason guarded throws', 'reason guarded throws']);
    expect(readsIn('const { reason } = v;\nif (!reason) return;\nuse(reason);')).toEqual(['reason guarded returns']);
    expect(readsIn('if (v.reason) {\nuse(v.reason);\n} else {\nthrow new Error();\n}')).toEqual(['reason guarded throws', 'reason guarded throws']);
    expect(readsIn('if (v.reason) use(1);')).toEqual(['reason guarded']);
    const byName = readsIn("const ok = v.id && v.reason;\nif (!ok) return '';\nreturn v.reason.trim();");
    expect(byName.filter((read) => read.startsWith('reason'))).toEqual(['reason guarded', 'reason guarded returns']);
  });
});

describe('a field that something not read may have checked (R243)', () => {
  it.each([
    ['the holder is handed to a function first', 'need(v);\nuse(v.reason.trim());'],
    ['a schema is handed the holder first', 'schema.parse(v);\nuse(v.reason.trim());'],
    ['a function that is handed the holder decides what runs beside it', 'need(v) || use();\nuse(v.reason.trim());'],
    ['a function that is handed the holder is left of it', 'return need(v) &&\nuse(v.reason.trim());'],
    ['a `catch` around it throws in one case only', 'try {\nuse(v.reason.trim());\n} catch (error) {\nif (use()) throw error;\n}'],
    ['a `catch` around it returns before it throws', 'try {\nuse(v.reason.trim());\n} catch (error) {\nif (use()) return;\nthrow error;\n}'],
    ['the holder is handed on and waited for', 'await need(v);\nuse(v.reason.trim());'],
    ['a function that is handed the holder is a condition around it', 'if (need(v)) {\nuse(v.reason.trim());\n}'],
    ['a function that is handed the holder is a condition that leaves', 'if (!need(v)) return;\nuse(v.reason.trim());'],
    ['it is handed on before it is taken out', 'need(v);\nconst { reason } = v;\nuse(reason.trim());'],
    ['a `catch` around it goes on', 'try {\nuse(v.reason.trim());\n} catch {\nuse(1);\n}'],
  ])('is said where %s', (_name, body) => {
    expect(readsIn(body)).toEqual(['reason bare maybe checked']);
  });

  it('is said of a field handed to a function and read after, by itself and by a local', () => {
    expect(readsIn('need(v.reason);\nuse(v.reason.trim());')).toEqual(['reason bare maybe checked', 'reason bare maybe checked']);
    expect(readsIn('const { reason } = v;\nneed(reason);\nuse(reason.trim());')).toEqual(['reason bare maybe checked']);
    expect(readsIn('const reason = v.reason;\nuse(reason.trim());\nneed(reason);')).toEqual(['reason bare']);
  });

  it('is not said of a field looked up by, whatever is done with it after', () => {
    expect(readsIn('const found = need(v.reason);\nuse(v.reason.trim());')).toEqual(['reason bare', 'reason bare']);
    expect(readsIn('const found = need(v.reason);\nneed(v.reason);\nuse(v.reason.trim());')).toEqual(['reason bare', 'reason bare maybe checked', 'reason bare maybe checked']);
    expect(readsIn('return need(v.reason) +\nuse(v.reason.trim());')).toEqual(['reason bare', 'reason bare']);
  });

  it('is not said of a field handed on and not read again', () => {
    expect(readsIn('need(v.reason);')).toEqual(['reason bare']);
    expect(readsIn('need(v.reason);\nuse(v.id);')).toEqual(['reason bare', 'id bare']);
  });

  it.each([
    ['it is handed on after', 'use(v.reason.trim());\nneed(v);'],
    ['it is handed on in a branch that is not around it', 'if (1 > use().length) {\nneed(v);\n}\nuse(v.reason.trim());'],
    ['it is handed on in a function made before', 'const later = () => need(v);\nuse(v.reason.trim());'],
    ['it is written to a log', 'console.log(v);\nlogger.debug(v);\nuse(v.reason.trim());'],
    ['it is made text of', 'const text = JSON.stringify(v);\nuse(v.reason.trim());'],
    ['the `catch` around it throws again', 'try {\nuse(v.reason.trim());\n} catch (error) {\nthrow error;\n}'],
    ['the `catch` around it throws again in each case', 'try {\nuse(v.reason.trim());\n} catch (error) {\nif (use()) throw error;\nelse {\nuse();\nthrow new Error();\n}\n}'],
    ['the `catch` around it calls what never returns', 'try {\nuse(v.reason.trim());\n} catch {\nfail();\n}'],
    ['the `catch` around it returns what never returns', 'try {\nuse(v.reason.trim());\n} catch {\nreturn fail();\n}'],
    ['what is made of the holder is held', 'const parsed = schema.parse(v);\nuse(v.reason.trim());'],
    ['what is made of the holder is waited for and held', 'const parsed = await need(v);\nuse(v.reason.trim());'],
    ['what is made of the holder is written', 'let found = true;\nfound = need(v);\nuse(v.reason.trim());'],
    ['the `catch` is one it stands in', 'try {\nuse();\n} catch {\nuse(v.reason.trim());\n}'],
  ])('is not said where %s', (_name, body) => {
    expect(readsIn(body)).toEqual(['reason bare']);
  });

  it('is not said of a read a check covers', () => {
    expect(readsIn('need(v);\nif (!v.reason) return;\nuse(v.reason);')).toEqual(['reason guarded returns', 'reason guarded returns']);
  });
});

describe('a check that is held, switched over or in a loop (R243)', () => {
  it.each([
    ['a name for the answer leaves', 'const ok = need(v);\nif (!ok) return;\nuse(v.reason.trim());'],
    ['a name for the answer is around it', 'const ok = need(v);\nif (ok) {\nuse(v.reason.trim());\n}'],
    ['a name for its opposite leaves', 'const isShort = !need(v);\nif (isShort) return;\nuse(v.reason.trim());'],
    ['a name for the answer is waited for', 'const ok = await need(v);\nif (!ok) return;\nuse(v.reason.trim());'],
    ['a name for it with another leaves', 'const ok = v.id === "a" && need(v);\nif (!ok) return;\nuse(v.reason.trim());'],
    ['a name of a name leaves', 'const ok = need(v);\nconst go = ok && use() !== "";\nif (!go) return;\nuse(v.reason.trim());'],
    ['a name that is another for it leaves', 'const ok = need(v);\nconst go = ok;\nif (!go) return;\nuse(v.reason.trim());'],
    ['a name for it is compared', 'const ok = need(v);\nif (ok === false) return;\nuse(v.reason.trim());'],
    ['a name for it is left of the read', 'const ok = need(v);\nreturn ok &&\nuse(v.reason.trim());'],
    ['a name for it throws as a statement', 'const ok = need(v);\nok || fail();\nuse(v.reason.trim());'],
    ['a `case` of `switch (true)` asks it', 'switch (true) {\ncase !need(v): return;\ndefault: use(v.reason.trim());\n}'],
    ['a `case` before the read leaves', 'switch (true) {\ncase !need(v): return;\n}\nuse(v.reason.trim());'],
    ['the condition of a `for` asks it', 'for (let at = 0; need(v) && at < 2; at++) {\nuse(v.reason.trim());\n}'],
  ])('may be a check that was not read where %s', (_name, body) => {
    expect(readsIn(body).filter((read) => read.startsWith('reason'))).toEqual(['reason bare maybe checked']);
  });

  it.each([
    ['the name is asked after the read', 'const ok = need(v);\nuse(v.reason.trim());\nif (!ok) return;'],
    ['the name is never asked', 'const ok = need(v);\nuse(v.reason.trim());'],
    ['the name is asked and handed on', 'const found = need(v);\nif (!found) return;\nuse(found);\nuse(v.reason.trim());'],
    ['the name is asked and answered', 'const found = need(v);\nif (!found) return;\nuse(v.reason.trim());\nreturn found;'],
    ['a `let` holds it', 'let ok = need(v);\nif (!ok) return;\nok = true;\nuse(v.reason.trim());'],
    ['a name for something else is asked', 'const ok = need(v.id);\nif (!ok) return;\nuse(v.reason.trim());'],
  ])('is none where %s', (_name, body) => {
    expect(readsIn(body).filter((read) => read.startsWith('reason'))).toEqual(['reason bare']);
  });

  it('is said of the read that is handed on, where its answer is only asked', () => {
    expect(readsIn('const ok = need(v.reason);\nif (!ok) return;\nuse(v.reason.trim());')).toEqual(['reason bare maybe checked', 'reason bare maybe checked']);
  });

  it.each([
    ['a `case` that leaves', 'switch (true) {\ncase !v.reason: return;\ndefault: return use(v.reason.trim());\n}', 'guarded returns'],
    ['a `case` that throws', 'switch (true) {\ncase v.reason === undefined: throw new Error();\ndefault:\nuse(v.reason.trim());\n}', 'guarded throws'],
    ['a `case` that leaves, after the whole', 'switch (true) {\ncase !v.reason: return;\ncase v.id === "a": use(1);\n}\nuse(v.reason.trim());', 'guarded returns'],
    ['a `case` with a block that leaves', 'switch (true) {\ncase !v.reason: {\nuse(1);\nreturn;\n}\n}\nuse(v.reason.trim());', 'guarded returns'],
    ['two of them for one thing', 'switch (true) {\ncase !v.reason:\ncase !v.id:\nreturn;\n}\nuse(v.reason.trim());', 'guarded returns'],
    ['its own `case`', 'switch (true) {\ncase Boolean(v.reason):\nuse(v.reason.trim());\n}', 'guarded'],
    ['its own `case`, with another', 'switch (true) {\ncase v.id === "a" && v.reason !== undefined:\nuse(v.reason.trim());\n}', 'guarded'],
    ['an earlier `case`, in the condition of the next', 'switch (true) {\ncase !v.reason: return;\ncase v.reason.length > 2: use(1);\n}', 'guarded returns'],
    ['the condition of a `for`', 'for (let at = 0; v.reason && at < 2; at++) {\nuse(v.reason.trim());\n}', 'guarded'],
    ['the condition of a `for` that asks nothing else', 'for (; v.reason; ) {\nuse(v.reason.trim());\n}', 'guarded'],
    ['the condition of a `for`, in its step', 'for (let at = 0; v.reason && at < 2; at +=\nv.reason.length) {\nuse(1);\n}', 'guarded'],
    ['a branch that ends the process', 'if (!v.reason) process.exit(1);\nuse(v.reason.trim());', 'guarded throws'],
    ['a branch that ends the process at its end', 'if (!v.reason) {\nuse(1);\nprocess.exit();\n}\nuse(v.reason.trim());', 'guarded throws'],
    ['a branch that calls what never returns', 'if (!v.reason) fail();\nuse(v.reason.trim());', 'guarded throws'],
    ['a branch that waits for what never returns', 'if (!v.reason) await fail();\nuse(v.reason.trim());', 'guarded throws'],
  ])('covers what runs after it: %s', (_name, body, said) => {
    const reads = readsIn(body).filter((read) => read.startsWith('reason'));
    expect(new Set(reads)).toContain(`reason ${said}`);
    expect(isAllGuarded(reads)).toBe(true);
  });

  it.each([
    ['a `case` that ends the switch alone', 'switch (true) {\ncase !v.reason: break;\n}\nuse(v.reason.trim());'],
    ['a `case` that goes on into the next', 'switch (true) {\ncase !v.reason: use(1);\ncase v.id === "a": use(v.reason.trim());\n}'],
    ['a `case` another one comes before', 'switch (true) {\ncase v.id === "a": break;\ncase !v.reason: return;\n}\nuse(v.reason.trim());'],
    ['the `case` before, which is another', 'switch (true) {\ncase Boolean(v.reason): use(1);\ncase v.id === "a": use(v.reason.trim());\n}'],
    ['the `case` for its absence', 'switch (true) {\ncase !v.reason: use(v.reason.trim());\n}'],
    ['a `case` of a switch over something else', 'switch (v.id) {\ncase v.reason: return;\n}\nuse(v.reason.trim());'],
    ['the condition of a `for`, after it', 'for (let at = 0; v.reason && at < 2; at++) use(1);\nuse(v.reason.trim());'],
    ['the condition of a `for`, before it', 'for (let at =\nv.reason.length; v.reason && at < 2; at++) use(1);'],
    ['a branch that ends nothing', 'if (!v.reason) use(1);\nuse(v.reason.trim());'],
    ['a function that would end the process', 'if (!v.reason) use(() => process.exit(1));\nuse(v.reason.trim());'],
  ])('does not cover what runs without it: %s', (_name, body) => {
    expect(readsIn(body)).toContain('reason bare');
  });

  it.each([
    ['is not known here', '', 'guarded throws'],
    ['is declared for the whole project', 'declare const process: { exit(code?: number): void };\n', 'guarded throws'],
    ['is the module', "import process from 'node:process';\n", 'guarded throws'],
    ['is all of the module', "import * as process from 'process';\n", 'guarded throws'],
    ['is another that is written here', 'const process = { exit(code: number) {\nuse(code);\n} };\n', 'bare'],
    ['is another that is imported', "import { process } from './steps';\n", 'bare'],
    ['is another that never returns', 'const process = { exit(code: number): never {\nthrow new Error(String(code));\n} };\n', 'guarded throws'],
  ])('asks what `process` is, which %s', (_name, before, said) => {
    const reads = readsIn('if (!v.reason) process.exit(1);\nuse(v.reason.trim());', 'v: Req', before);
    expect(reads.filter((read) => read.startsWith('reason')).at(-1)).toBe(`reason ${said}`);
  });

  it('does not take a `process` that was handed in for the one of Node', () => {
    const reads = readsIn('if (!v.reason) process.exit(1);\nuse(v.reason.trim());', 'v: Req, process: { exit(code: number): void }');
    expect(reads).toContain('reason bare');
  });
});

describe('a value put in for a field where the compiler does not say what may be missing (R243)', () => {
  const FALLBACKS = 'interface Kept { always: string; maybe?: string; or: string | null }\ndeclare const kept: Kept;\ndeclare function text(): string;\ndeclare function find(): string | undefined;\ndeclare function wait(): Promise<string | null>;\ndeclare const names: Map<string, string>;\ndeclare const untyped;\nfunction written() {\nreturn "none";\n}\nfunction either() {\nif (kept) return "none";\n}\n';
  const readsLoosely = (value: string): string[] => readsIn(`if (!v.reason) v.reason = ${value};\nuse(v.reason.trim());`, 'v: Req', FALLBACKS, false);

  it.each(["'none'", '`none ${1}`', "'a' + kept.or", 'kept.always', 'text()', 'text().trim()', 'written()', 'String(kept.maybe)', "kept.maybe ?? 'none'", "kept ? 'a' : text()"])('is there after %s', (value) => {
    expect(readsLoosely(value)).toEqual(['reason guarded', 'reason guarded']);
  });

  it.each(['undefined', 'null', 'kept.maybe', 'kept.or', 'find()', 'await wait()', "names.get('a')", 'v.maybe', "kept ? 'a' : find()"])('is not there after %s, which may be nothing as it is declared', (value) => {
    expect(readsLoosely(value).filter((read) => read.startsWith('reason'))).toEqual(['reason guarded', 'reason bare']);
  });

  it.each(['untyped', 'untyped.of', 'either()', "names['a']"])('is not known to be there after %s', (value) => {
    expect(readsLoosely(value)).toEqual(['reason guarded', 'reason bare maybe checked']);
  });

  it.each(['v.maybe?.trim()', 'v.maybe?.trim().at(0)', 'holder?.kept.always', 'holder?.kept.text()', "holder?.names['a']", '(holder?.kept!).always'])('is not there after %s, where a `?.` on the way may end it', (value) => {
    const holder = 'declare const holder: { kept: { always: string; text(): string }; names: Record<string, string> } | undefined;\n';
    const reads = readsIn(`if (!v.reason) v.reason = ${value};\nuse(v.reason.trim());`, 'v: Req', `${FALLBACKS}${holder}`, false);
    // What stands after a pair of brackets is read whatever is in them, or the code stops there.
    expect(reads.filter((read) => read.startsWith('reason'))).toEqual(['reason guarded', value.startsWith('(') ? 'reason guarded' : 'reason bare']);
  });

  it.each([
    ['is declared as one that may be missing', 'const { maybe: other } = v;', 'reason bare'],
    ['is inside one that is taken apart', 'const { parts: { maybe: other } } = v;', 'reason bare'],
    ['may be `null`', 'const { or: other } = kept;', 'reason bare'],
    ['may be `null`, with a value for when it is missing', "const { or: other = 'none' } = kept;", 'reason bare'],
    ['is always there', 'const { always: other } = kept;', 'reason guarded'],
    ['has a value for when it is missing', "const { maybe: other = 'none' } = kept;", 'reason guarded'],
    ['is written over later', 'let { maybe: other } = kept;\nother = text();', 'reason bare maybe checked'],
    ['is of a list', "const [other] = ['a'];", 'reason bare maybe checked'],
    ['is of what nothing is known of', 'const { other } = untyped;', 'reason bare maybe checked'],
  ])('is asked of the field a name was taken out of, which %s', (_name, taken, said) => {
    const reads = readsIn(`${taken}\nif (!v.reason) v.reason = other;\nuse(v.reason.trim());`, 'v: Req', FALLBACKS, false);
    expect(reads.filter((read) => read.startsWith('reason')).at(-1)).toBe(said);
  });

  it('is asked of the field a parameter takes out', () => {
    const reads = readsIn('if (!v.reason) v.reason = maybe;\nuse(v.reason.trim());', 'v: Req, { maybe }: Kept', FALLBACKS, false);
    expect(reads.filter((read) => read.startsWith('reason')).at(-1)).toBe('reason bare');
  });

  it('is asked of the compiler where it says so', () => {
    const strictly = (value: string): string[] => readsIn(`if (!v.reason) v.reason = ${value};\nuse(v.reason.trim());`, 'v: Req', FALLBACKS);
    expect(strictly('text()')).toEqual(['reason guarded', 'reason guarded']);
    expect(strictly('find()')).toEqual(['reason guarded', 'reason bare']);
  });
});

describe('a field that may be left out and is counted on (R243)', () => {
  it.each([
    ['said to be there', 'return v.maybe!.trim();', 'maybe bare counted on'],
    ['said to be there and handed on', 'return use(v.maybe!);', 'maybe bare counted on'],
    ['said to be there by a local', 'const maybe = v.maybe;\nreturn maybe!.trim();', 'maybe bare counted on'],
    ['handed on as it is', 'return use(v.maybe);', 'maybe bare'],
    ['said to be there in a `try` that goes on', 'try {\nreturn v.maybe!.trim();\n} catch {\nreturn use();\n}', 'maybe bare counted on maybe checked'],
    ['read past a check','if (!v.maybe) return;\nreturn v.maybe!.trim();', 'maybe guarded returns'],
    ['read with a question mark', 'return v.maybe?.trim();', 'maybe guarded'],
  ])('is so where it is %s', (_name, body, said) => {
    expect(new Set(readsIn(body))).toEqual(new Set([said]));
  });

  it('is not so where it is always there', () => {
    expect(readsIn('return v.reason!.trim();')).toEqual(['reason bare']);
  });
});
