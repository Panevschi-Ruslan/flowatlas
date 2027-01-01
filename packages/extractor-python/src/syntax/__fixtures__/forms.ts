/**
 * The forms of Python the syntax module is asked about, one row a form.
 *
 * `read`: no statement of it is broken. `broken`: at least one is, and the row
 * says so because the grammar is known not to follow the form. Every row is
 * read between two neighbours by the test, which must be read whatever the row
 * itself says. Written by hand from the language reference; never executed.
 */
export type Verdict = 'read' | 'broken';

export type Form = readonly [name: string, source: string, verdict: Verdict];

/** What the reader cannot do without: each of these must be `read`. */
export const REQUIRED: readonly Form[] = [
  ['decorators with dotted names and arguments', '@app.get("/x", tags=["a"])\n@a.b.c\n@plain\ndef f(): pass\n', 'read'],
  ['async def', 'async def f(a):\n    return await g(a)\n', 'read'],
  ['positional-only and keyword-only', 'def f(a, /, b, *, c: int | None = None, **k: Any): pass\ndef g(*args: int, c=1): pass\n', 'read'],
  ['annotations with | and []', 'def f(a: dict[str, int] | None) -> tuple[int, ...]: ...\nx: list[int] | None = None\n', 'read'],
  ['string annotations', 'def f(a: "Item", b: list["Item"] | None = None) -> "Item": ...\n', 'read'],
  ['Annotated', 'def f(a: Annotated[int, Path(ge=1)], b: Item = Body(...)): pass\n', 'read'],
  ['walrus', 'if (n := f(1)) > 2:\n    pass\nx = [y := 1, y**2]\nprint(z := 3)\nwhile chunk := r.read(): pass\nq = {"a": (y := 1)}\n', 'read'],
  ['walrus after a bare if and elif', 'if m := f():\n    pass\nelif m := g():\n    pass\n', 'read'],
  ['f-string with the same quotes inside', 'x = f"a {d["k"]} {f"{y!r:>{w}}"}"\n', 'read'],
  ['f-string with a format', "x = f'{a:%Y-%m-%d} {{lit}} {b=}'\nz = f\"{x!r:^20}\"\nq = f\"{a,b}\"\n", 'read'],
  ['f-string over several lines', 'x = f"""\n{\n  a\n}\n{b:{c}.{d}}\n"""\n', 'read'],
  ['comprehensions', 'a = [x for x in y if x]\nb = {k: v for k, v in z.items()}\nc = {q for q in z}\nd = sum(i async for i in g())\ne = [a if b else c for x in y for z in x if z if q]\n', 'read'],
  ['match', 'match cmd:\n    case {"a": 1, **rest}:\n        pass\n    case Point(x=0) | [1, *_] if z:\n        pass\n    case (1, 2) as pair:\n        pass\n    case A.B | None | True | -1: pass\n    case _:\n        pass\n', 'read'],
  ['match, case and type as names', 'match = 1\nmatch.x()\nmatch(a)\ntype = 3\ntype(x)\ncase = 2\nprint(match[1])\nf(type=1, match=2)\nself.type = type\n', 'read'],
  ['annotated fields named type and match', 'class A:\n    type: str\n    match: int = 1\n    case: int\n', 'read'],
  ['except*', 'try:\n    pass\nexcept* ValueError as e:\n    pass\nexcept* (A, B):\n    pass\nfinally:\n    pass\n', 'read'],
  ['type alias', 'type X = int | str\ntype Y[T] = list[T]\n', 'read'],
  ['type parameters', 'def f[T](a: T) -> T: pass\nclass A[T: int, *Ts, **P](B): pass\n', 'read'],
  ['async with and async for', 'async def f():\n    async with a() as b, c() as d:\n        async for x in y: pass\n', 'read'],
  ['with over brackets and lines', 'with (\n    a as x,\n    b as y,\n):\n    pass\n', 'read'],
  ['backslash joins lines', 'x = 1 + \\\n   2\nassert a, \\\n   b\n', 'read'],
  ['brackets join lines', 'x = foo(\n  1,\n # c\n\n  2,\n)\ny = (\n    a\n    .b()\n    .c(d=1)\n)\n', 'read'],
  ['CRLF', 'def f():\r\n    x = 1\r\n\r\n    return x\r\ny = 1 + \\\r\n  2\r\n', 'read'],
  ['tabs', 'def f():\n\tif x:\n\t\ty = 1\n\treturn y\n', 'read'],
  ['triple quotes', 'x = """a\n"q" \n"""\ny = \'\'\'b\'\'\'\n', 'read'],
  ['raw and byte strings', 'a = r"\\d"\nb = b"x"\nc = rb"\\x"\nd = Rb\'x\'\ne = u"x"\nf = BR"""x"""\ng = fr"{x}\\d"\n', 'read'],
];

/** Ordinary code beside the list above, so a gap in it is known too. */
export const ORDINARY: readonly Form[] = [
  ['lambda', 'f = lambda: 0\ng = lambda x, *a, y=1, **k: x\nh = lambda *, k: k\nx = sorted(a, key=lambda i: (i.a, -i.b))\n', 'read'],
  ['return, yield, raise', 'def f():\n    x = yield\n    x = yield from g()\n    yield a, b\n    yield\n    raise A from B\n    return *a, b\n', 'read'],
  ['slices', 'a[1:2, ::3, ...]\na[:]\na[-1]\nx[a, b] = 1\nx[a:b] += 1\n', 'read'],
  ['assignment', 'a = b = c\na, b = 1, 2\na, *b = c\n(a, b) = c\n[a, b] = c\nself.x: int = 1\na @= b\na //= 2\na **= 2\na >>= 1\n', 'read'],
  ['conditional and logic', 'x = a if b else c\nif not a and b or c in d and e not in f and g is not h: pass\nf(not a, *b, **c)\nf(x for x in y)\nx = (yield)\nx = a < b < c\n', 'read'],
  ['small statements on a line', 'pass; pass\nx = 1; y = 2;\nif a: b = 1; c = 2\nelse: d = 3\n', 'read'],
  ['del, global, nonlocal, assert', 'del a, b[0], c.d\ndel (a, b)\nglobal a, b\nnonlocal c\nassert x\n', 'read'],
  ['imports', 'import a.b.c as d, e\nfrom . import x\nfrom .. import y as z\nfrom .a.b import (c, d as e,)\nfrom ... import q\nfrom .... import q\nfrom a import *\nfrom x import (\n  a,\n  b # c\n)\n', 'read'],
  ['for', 'for a, (b, c) in d: pass\nelse: pass\nfor x in 1, 2: pass\nfor i, in x: pass\nfor a.b in c: pass\n', 'read'],
  ['classes', 'class A(B, metaclass=M, x=1):\n    """doc"""\n    a: int = 1\n    @property\n    def b(self): ...\nclass C: ...\nclass D(): pass\n', 'read'],
  ['numbers', 'a = 1_000 + 0xFF + 1e10 + 1j + .5 + 5. + 0b1 + 0o7\n', 'read'],
  ['print as a name', 'print("a")\nprint(a, file=b)\nprint("a" % b)\nx.print("a")\nf(print=1)\nprint\n', 'read'],
  ['strings side by side', 'x = "a" "b" f"c{d}"\nx = ("a"\n   "b")\n', 'read'],
  ['comments at any depth', '# a\n\ndef f():\n    # c\n    pass\n    # d\n# e\n    x = 1\n\nif a:\n    pass\n# c\nelse:\n    pass\n', 'read'],
  ['unpacking in displays', 'x = {**a, "b": 1, **c}\ny = {*a, 1}\nz = [*a, *b]\nw = (*a, b)\nt = (1,)\nu = ()\n', 'read'],
  ['names beyond ASCII', 'été = "ü"\nclass Ñ: pass\n', 'read'],
  ['with over a name, a call and brackets', 'with a as b: pass\nwith a.b(), c: pass\nwith (a): pass\nwith (a, b): pass\n', 'read'],
];

/**
 * Gaps of the grammar, and what each one gives: two of those expected from
 * reading it are followed after all, and the last ones were found by running it.
 */
export const KNOWN_GAPS: readonly Form[] = [
  ['with over bracketed calls', 'with (open(a) as x, open(b) as y):\n    pass\n', 'read'],
  ['a decorator that is a subscript', '@buttons[0].clicked\ndef f(): pass\n', 'broken'],
  ['a decorator that is a call of a call', '@app.get("/a")(x)\ndef f(): pass\n', 'broken'],
  ['a default of a type parameter', 'def f[T = int](a): pass\n', 'broken'],
  ['a template string', 'x = t"hello {name}"\n', 'broken'],
  ['except with two types and no brackets', 'try:\n    pass\nexcept A, B:\n    pass\n', 'read'],
  ['except with three types and no brackets', 'try:\n    pass\nexcept A, B, C:\n    pass\n', 'broken'],
  ['an unpacking in a subscript', 'x: tuple[*Ts] = 1\n', 'broken'],
  ['an unpacking as an annotation', 'def f(*args: *Ts): pass\n', 'broken'],
  ['match over several subjects', 'match a, b:\n    case 1, 2:\n        pass\n', 'broken'],
  ['lambda with a positional-only mark', 'i = lambda a, /, b: a\n', 'broken'],
  ['for over an unpacking', 'for x in *a, b: pass\n', 'broken'],
  ['with that names several values or a field', 'with a() as (b, c): pass\nwith a() as b.c: pass\n', 'broken'],
  ['print as a name given a value', 'print = 1\n', 'broken'],
];
