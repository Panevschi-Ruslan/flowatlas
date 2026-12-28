# python-models fixture

Two FastAPI services whose bodies and answers are Pydantic models - `catalog` on
Pydantic 2, `stock` on Pydantic 1 - and two typed clients of both. Every request
of `shop-web` agrees with the service. Every request of `shop-api`, to the same
route, does not.

Never executed, and no Python need be installed to read it.

## What it is for

P438: what a client sends and expects, compared field by field with what a model
takes and gives. The expected contracts report is the test. `shop-web` has no
finding on any route. `shop-api` has the ones below, or none where the last
column says why. "Named" is `missing_required` for the name the other side has,
beside an `extra_field` for the one it does not.

### Which fields there have to be (`needs.py`)

| Route | What it is about | `shop-api` |
|---|---|---|
| `needs/default` | a default: may be left out of a request, always in the answer | leaves out `sku`: error. Reads a `price` nobody sends: error |
| `needs/nullable` | `Optional` with no default is required under 2 | leaves it out: error. Reads it as never null: error |
| `needs/closed` | `extra="forbid"` | sends `note`: error, `undeclared-refused` |

### Names (`names.py`)

| Route | What it is about | `shop-api` |
|---|---|---|
| `names/alias` | `alias` is the name on both sides | named, both ways |
| `names/validation` | `validation_alias` is for requests alone | named, both ways |
| `names/serialization` | `serialization_alias` is for answers alone | named, both ways |
| `names/excluded` | `exclude=True` is taken and not given | error both ways |
| `names/camel` | `alias_generator=to_camel` | one finding a direction, `names-differ-by-case`, for all of its fields |
| `names/computed` | a generator of its own | none: `type-unread`, and a `model-alias-unread` row |
| `names/either` | `populate_by_name`: either name will do | sends a third: named |
| `names/several` | `AliasChoices` | sends none of them: named |
| `names/inside` | `AliasPath`: the field is not compared, with a row | leaves out the other field: error |
| `names/source` | `response_model_by_alias=False` | named |

### Values (`values.py`)

| Route | What it is about | `shop-api` |
|---|---|---|
| `values/text` | `UUID`, `EmailStr`, `AnyUrl`, `constr`, `bytes` are text | an object for one: error. Reads a number: error |
| `values/number` | `int`, `float`, `conint` | text for an `int`: a warning, `converted`. An object: error |
| `values/exact` | `strict=True` | text for an `int`: error |
| `values/switch` | `bool` | text: a warning. Reads text: error |
| `values/moment` | `datetime` and `date` are text | a boolean: error. A number: a warning. Reads a number: error |
| `values/span` | `time` and `timedelta` are text under 2 | a boolean: error. Reads a number: error |
| `values/price` | `Decimal`: text or number taken, text given under 2 | a boolean: error. Reads a number: error |
| `values/many` | lists, sets, tuples of one kind, sequences | text for a list: error. Text in a list of numbers: a warning |
| `values/counts` | `dict[str, int]` | none: a record in a client's type is read as any object |
| `values/choice` | `Literal` and `StrEnum` | a value more, and a value less: errors |
| `values/union` | unions, and `Annotated` | null for what is not nullable: error, both ways |
| `values/open` | `Any`, `object`, a class of a package: not compared | leaves one out: error, its name is known |
| `values/prepared` | a validator that runs before: its field takes anything | leaves it out: error. The answer is still compared |
| `values/written` | a serializer: what it says it returns, else not compared | reads text for a number: error |

### Classes (`classes.py`)

| Route | What it is about | `shop-api` |
|---|---|---|
| `classes/inherited` | inherited fields, one replaced; no `ClassVar`, no private name | an object for the replaced one: error. Reads `_seen`: error |
| `classes/computed` | `computed_field` is in answers alone | reads it as text: error |
| `classes/generic` | `Page[Product]` | an error inside its items |
| `classes/root` | `RootModel`: the list itself | an error in its elements. Reads an object: error |
| `classes/dataclass` | a dataclass | leaves out `x`, reads `z`: errors |
| `classes/typed-dict` | a `TypedDict` | leaves out `size`: error. Reads as certain what may be missing: a warning |
| `classes/table` | an SQLModel table | leaves out `name`, reads `id` as never null: errors |
| `classes/namesake` | the second class called `Product`: `type:catalog#Product@app/classes.py` | named, both ways |

### Bodies and answers (`bodies.py`, `answers.py`)

| Route | What it is about | `shop-api` |
|---|---|---|
| `bodies/two` | two models: an object keyed by their names | sends them flat: errors |
| `bodies/embedded` | `Body(embed=True)` | sends it flat: error |
| `bodies/beside` | a model beside a path and a query parameter is the whole body | sends the path parameter in it: named |
| `bodies/form` | a form | none: `type-unread` |
| `answers/model` | `response_model` before the return annotation | reads the annotation: named |
| `answers/no-model`, `answers/response` | `response_model=None`, a `Response` | none: `no-type-on-sender` |
| `answers/made` | a response made by hand | none: `type-unread` |
| `answers/unset`, `answers/without-none` | `exclude_unset`, `exclude_none`: a field may be missing | reads it as certain: a warning |
| `answers/without`, `answers/only` | `exclude`, `include` | reads what is left out: error |

### Under Pydantic 1 (`stock`)

| Route | What it is about | `shop-api` |
|---|---|---|
| `nullable` | `Optional` with no default may be left out | an object for it: error. Reads it as never null: error |
| `needed` | `Optional` with `...` is required | leaves it out: error |
| `either` | `allow_population_by_field_name` | sends a third name: named |
| `pascal` | `pydantic.utils.to_camel` gives `UnitPrice` | one finding a direction, `names-differ-by-case` |
| `camel` | `to_lower_camel` gives `unitPrice` | the same |
| `offer` | `Decimal` and `timedelta` are numbers | reads text: errors |
| `text` | a number is made text | a warning, `converted` |
| `prepared` | `@validator(pre=True)` | leaves the field out: error |
| `closed` | `Extra.forbid` | sends `note`: error |
| `generic` | `GenericModel` | an error inside its items |

`shop-api` is read from its routes, so `index.ts` has one for each request.
