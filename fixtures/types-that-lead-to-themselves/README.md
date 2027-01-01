# types-that-lead-to-themselves fixture

Types that lead back to themselves through a choice, a list, a record and an
`&` (R259). Two Nest repositories and one configuration, so `flowatlas build`
joins them, and each declares its own copy of every type.

Type-checked, never executed.

## The two ends

- `catalog` serves four routes under `/pages`; `orders` calls each once.
- Every type is the same at both ends. `orders` declares them in another
  order, and names the arms of its choices in another order too.
- `Json`: a text, a number, a boolean, `null`, a list of itself or a record of
  itself.
- `Block`: `Text | Bold | Link`, each with a list of all three inside, told
  apart by `kind`. `Part` is the same with nothing that tells them apart but
  their fields.
- `Section`: a shape whose children are `(Section & { depth: number })[]`.

## What it proves

- No crossing has a finding, though none of these types has an end: two types
  that lead to themselves fit where nothing on the way says they do not.
- `flowatlas build` and `flowatlas contracts` end, whatever leads to what.
