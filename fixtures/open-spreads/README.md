# open-spreads fixture

A desk service, a screen that calls it and a mail service that hears its events,
where part of what is sent is spread from something whose fields are not known.

Never executed.

## What it is for

R239: `{ ...payload, name: 'a' }` with `payload: object` has the type
`{ name: string }`, and was read as a body with that one field and no other. Every
field the server needs beside it was then an error. The expected contracts
report is the test. Every body and every answer needs a `name`, a text, and a
`count`, a number.

| Routes, answers and events | What is sent | What is said |
|---|---|---|
| `open/*` | `name`, or nothing, beside a spread of `object`, `any`, `unknown`, a record, an index signature, a type parameter, a union with one of these, a rest element, or by `Object.assign` | no error: `open-shape` as the reason, or unchecked where nothing is written |
| `open/replaced`, `open/replaced-assign` | `{ name: 1, ...payload }` and `Object.assign({ name: 1 }, payload)`: the spread may replace what is before it | no error on `name` either: `any-unknown-skip` |
| `wrong/*` | the same, with a number for `name` after the spread | the wrong `name`, and nothing of `count` |
| `known/*` | a spread of something whose fields are all known | the missing `count`, as before |
| `generic/*`, `answers/generic`, `desk.generic` | a type parameter: alone, spread, in a field or a list, `Partial<T>`, `keyof T`, a condition, a class's own | nothing is claimed of it, and `T` is never called a type |
| `generic/named`, `generic/named-partial`, `generic/wrong`, `desk.generic-wrong` | one whose constraint names a field | that field is compared, and nothing said of `count` |
| `generic/picked` | `Pick<T, 'name'>`, which names every field there is | the missing `count` |
| `filled/*-good`, `filled/box-default`, `desk.box-good` | a generic with the right argument in it, or its default | nothing |
| `filled/*-bad`, `filled/box-inside`, `desk.box-bad` | the same with a wrong one | the field the argument is in |
| `filled/box-unfilled` | `Box<T>`, of a parameter of the function | `name`, which is false: the database does not know that `T` is a parameter (R244) |
| `harder/*-good` | an argument with a way to go: swapped parameters, a default that is another parameter, a method's own `T`, another name, an interface that extends it, a record | nothing |
| `harder/*-bad`, `harder/alias-number` | the same with a wrong one, and a choice with one wrong | the field the argument is in; nothing for `record-bad`, since a record is any object |
| `harder/package` | a generic of a package that was not read | nothing: `type-missing` |
| `platform/error`, `platform/errors`, `platform/alone`, `platform/answers`, `desk.error` | an `Error`, which is a type and no parameter | the field, or the body |
| `platform/url` | a `URL`, which is text in JSON | nothing: `url-string` |
| `platform/number`, `platform/number-good` | `T extends number` | `name`, which is text; not `count` |
| `things/*` | the same to `shelf`, a FastAPI service | as above |
| `answers/open`, `answers/wrong`, `answers/part` | the same three for what a route answers | the same |
| `desk.open`, `desk.wrong`, `desk.part` | the same three for an event | the same |
