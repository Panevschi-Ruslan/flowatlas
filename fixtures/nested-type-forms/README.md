# nested-type-forms fixture

A type behind each form that has no name of its own: a tuple, a record, an
object with any keys (R259). Two Nest repositories and one configuration, so
`flowatlas build` joins them, and each declares its own copy of every type.

Type-checked, never executed.

## The two ends

- `catalog` serves seven routes under `/prices` and the same seven under
  `/stocks`; `orders` calls each once.
- `Price` is the same at both ends. `Stock` has `units` as a number in
  `catalog` and as a string in `orders`.
- The forms: `[string, T]` and a list of it (`pairs`), `[T, ...T[]]` and
  `[...string[], T]` (`rows`), a generic that holds `[T, T?]` (`boxes`),
  `Record<string, T>` and `Record<string, T[]>` (`maps`), a record in a
  record (`tables`), `Record<'left' | 'right', T>` (`sides`), and an
  interface with nothing but `[code: string]: T` (`indexes`).

## What it proves

- No route under `/prices` has a finding: two types that are the same are
  the same in every form, though each repository has an id of its own for them.
- Every route under `/stocks` has one, at the place in the form where it is:
  `pair[1].units`, `row[].units`, `last[-1].units`, `byCode.*.units`,
  `table.*.*.units`, `sides.left.units`, `*.units`. The names say where: `[1]`
  is a place, `[-1]` the last, `[]` the one that repeats and `*` any key.
- The text and the hash of a type say `object` of a record; what is in it is in
  `meta.known` of its entry in `expected.project-graph.json`.
