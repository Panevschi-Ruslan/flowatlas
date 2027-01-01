# Coverage: measuring the tool against repositories nobody here wrote

Every other number in this repository is measured against a fixture somebody
here wrote. A fixture is a controlled experiment, and it is worth exactly what
the person who wrote it knew to put in it. Reading real repositories by hand
finds what the fixtures miss, and a reading by hand cannot be repeated.

This is that measurement, made repeatable.

```sh
pnpm coverage                        # every target, from fresh clones
pnpm coverage --target <name>        # one of them
pnpm coverage:deps                   # again, with dependencies installed
pnpm coverage:render                 # re-write the reports from the cache
pnpm coverage:pin                    # move the pins to today's commits
pnpm coverage:gate                   # the read gate alone, over the fixtures
```

`coverage:render` is for changing the counting rule or the wording of a report.
It counts ground truth again over the clones already in the cache and re-writes
every report from the measurement kept beside each build. Nothing is cloned,
installed or built, so it takes a second instead of an hour.

**It is not part of `pnpm check`.** It clones other people's repositories and
takes minutes. Run it deliberately: before a release, and after any change to a
reader. Then read the diff. The one part of it that *is* in `pnpm check` is the
read gate, run over the fixtures (see below).

---

## What it measures, and against what

The targets are listed in `scripts/coverage/targets.local.json`, which is
gitignored: they are other people's repositories, and this project does not name
them. Copy
[`scripts/coverage/targets.example.json`](../scripts/coverage/targets.example.json)
to that path and list your own. Each target is a record: the repository, the
commit it is pinned at, the directories inside the clone to read, and a sentence
saying what the target is for, which is printed at the head of its report. A
number without a commit means nothing next month, so the commit is in the list
and in every report.

A target may also carry `exempt` and `baseline`, the same entries the fixtures
keep in `read-gate.mjs`: one file or subtree of that repository, one family, and
a `why`. They live with the target because they name files of it.

Nothing in that list says how a repository should be read. Each entry names
directories, and `flowatlas link` decides the type of each one by reading its
manifest, exactly as it would for anybody else. The file allows one override, a
service's `type`, because choosing a type is configuration a real user writes;
where it is used the report prints both what `link` guessed and what was set, so
a wrong guess stays visible. A target cannot be made to look better by writing a
cleverer configuration for it, because there is no other place to write one.

The harness measures the tool in the tree or it refuses. It runs the built
bundle, and a reader edited and not rebuilt is not in the bundle, so a run whose
sources are newer than `packages/cli/dist` is refused rather than answered. A fix
that looks as though it did nothing is the one result a coverage harness must
never produce by accident.

## The two states, and why both

A **fresh clone** has no `node_modules`. The checker resolves almost nothing
outside the repository, and that is what a stranger gets when they clone a
project and run this tool on it. It is a real question and the tool should
answer it well. A fresh report says on its face that it is a partial read and
that its figures are a floor: what it still reads is what the repository's own
source states.

**With dependencies installed** the checker can follow a type into a package,
and the answers differ a great deal. Each state gets its own report,
`<target>.md` and `<target>.with-deps.md` under `scripts/coverage/reports/`
(gitignored, for the same reason as the list), so neither hides behind the other.

Dependencies are installed with `--ignore-scripts`. Running strangers'
postinstall hooks on a developer's machine is not worth a coverage number, and
what an install is needed for here is resolvable types rather than generated
artefacts. Where that costs something real, such as a database client that a
postinstall hook generates and that is therefore not there, the report says so
instead of quietly filing it as a limit of the tool.

An install that fails is never written down as a measurement. `--install`
refuses that target, leaves its report alone, exits non-zero and names the
package manager and what it said, because a report carrying fresh-clone figures
under an installed heading is a lie about the state it was taken in. A build that
crashes is different, and is covered under [Failing is data](#failing-is-data).

## Ground truth, by one rule

A denominator that depends on who held the pen is not a denominator, so there is
one rule, written once in prose beside the code that implements it:
[`scripts/coverage/counting-rule.mjs`](../scripts/coverage/counting-rule.mjs).

Ground truth is the number of **declaration sites** that a fixed set of textual
probes finds in a service's source files. A source file is a file the repository
tracks in git, inside the service's **extent**, with a source extension, outside
tests and build output. Nothing git does not carry is counted, so the same file
list is counted whether or not the dependencies are installed.

What a test is comes from one place, `isTestFile` in
[`packages/core/src/test-files.ts`](../packages/core/src/test-files.ts), which
the tool reads by as well: a file one of whose name's dot-separated parts is
`test`, `spec` or `e2e` (`orders.test.ts`, `app.e2e-spec.ts`,
`booking.integration-test.ts`), or a file under a directory only tests live in
(`__tests__`, `playwright`, `e2e` and a few more). The tool does not read a test,
and the rule does not count one, so neither can expect of the other what it
never looked at.

For a service whose reader is the Python one, the source files are its `.py`
files and no others, without what that reader leaves out: `venv`, `env`,
`__pycache__`, `site-packages`, build output, and tests by the names pytest
gives them (`test_*.py`, `*_test.py`, `conftest.py`, `tests/`). A `.py` file of
any other service is not counted. A service is a Python one by its declared
type, or by `fastapi` in its manifest where no `package.json` with dependencies
is beside it. See [Python](#python-what-is-read-and-what-is-not).

A probe reads code, not comments. A call shown in a doc comment is somebody
describing a declaration rather than making one, so every file of code has its
comments blanked before a probe sees it, with every line kept where it was.

The extent is the service's own directory plus the workspace packages it
declares at run time, which is what the tool itself reads as one service.
[`scripts/coverage/extent.mjs`](../scripts/coverage/extent.mjs) works it out
from the repository's own manifests and never by asking the tool. That is on
purpose: a denominator computed by the code being measured cannot disagree with
it, and a reader that stopped walking a package early would lose the same package
from both sides of the fraction and still read a hundred per cent. The price is
two implementations of one question, and invariant I14 in `pnpm invariants` holds
them to each other over every fixture, failing on any disagreement and naming
the packages each side claims.

A probe is a named pattern. A `line` probe counts every match in a file, and may
name the file it must be in: an HTTP verb exported for a file-system router is
counted in a file the router serves (`route.ts`, `+server.ts`) and not in the
module it was imported from. A `file` probe counts a whole file once, which is
how a router that keeps the address in the directory name is counted at all. Each probe belongs to one of
eight families: `routes`, `screens`, `clicks`, `requests`, `bases` (client
instances and functions run before every request), `listens` (servers started
on a port), `data` and `models`.

A pattern is as narrow as the shape a person reads. A verb on an application or
a router whose address is a name, `app.get(ORDERS, handler)`, is a route; the
same verb handed one name and a trailing comma, `app.get(\n  Token,\n)` over
three lines, is a lookup with no handler, and is not counted.

A file a bundler wrote is not counted at all. A script (`.js`, `.jsx`, `.mjs`,
`.cjs`) one of whose first two hundred lines is longer than 2,000 characters is
a bundle's output whatever it is called: nobody writes such a line by hand, and
the declarations in it - a minified framework committed as `index.mjs`, say -
are somebody else's. `.min.js` says so by its name; this rule needs no name.

**Every probe runs against every repository.** A probe that does not apply
returns zero there, and that zero is part of the answer rather than a gap in it.
No probe is switched on or off per target, and none was added because one
repository needed a number to come out right. A probe that is wrong is wrong
everywhere at once. Every report prints the per-probe counts, so a figure that
looks wrong can be checked against the pattern that produced it in one step.

Where a repository writes a family in a style no probe knows, the denominator is
zero and the report says "no denominator: the rule has no probe for it" rather
than "nothing of this kind here", because the two read the same in a table and
mean opposite things.

## The numbers, and why these ones

A route is at three different numbers and only the last two are coverage:

| | means |
|---|---|
| **discovered** | the tool placed an entry point at an address |
| **with a body attached** | it also found the handler the framework will run |
| **whose body reaches anything** | that handler goes on to call, query, request, publish, cache or read a setting |

A repository can have every one of its routes discovered and the code behind
half of them read. A report that printed only the first number would call that
full coverage, which is why `build` prints the first two apart as well.

The rest of a report is the same shape: requests **found** beside requests
**joined**, channels beside channels with both ends, query sites beside query
sites that name a table, addresses told apart only by the application that
serves them, and the unresolved rows grouped by reason and level. Where the tool
finds more than the rule can see, the figure is printed as a sentence rather
than as a fraction above one.

A call both halves of a full-stack application read - a browser request and a
request between services at one place, each naming the other under
`meta.sameCall` - is one call, and is counted once: in a row of its own,
*requests read by both halves, counted once*, joined where either half joined.
The browser and service rows leave it out, so the three add up to the calls
found, and the comparison with the counting rule's request sites adds all three.

Node and edge totals are deliberately absent. They move whenever any reader
learns to record one more thing, which would make every report in the directory
a diff with no news in it.

## Whether a join is right: the hand labels

Every figure above counts what was found and what joined. A join to the wrong
way in counts exactly as a join to the right one does, so a reader that learned
to match a request onto the nearest route with a similar path would raise every
figure and lower the truth. Only a key written by somebody who read the code can
tell the two apart.

A target may have one: `scripts/coverage/labels/<target>.json`, gitignored like
the list of targets because it names other people's files.
[`scripts/coverage/labels.example.json`](../scripts/coverage/labels.example.json)
shows the format. Each label is a call site - a file, the line its call starts
on, optionally a column and a piece of the line's text - and the answer: the way
in it reaches (`http POST /api/cart`, `graphql Mutation.placeOrder`,
`rpc orders.get`, `channel mail` with a job name), `none` for a call that leaves
the system and must join nothing, or `unread-ok` for one nothing can know
statically, where a row is the right answer. Write the labels from the source,
before looking at what the graph says: a key copied from the tool's output
agrees with the tool and measures nothing.

A report of a target with labels gains a section, *Against the hand labels*: per
kind of label, how many came out right, right and also joined elsewhere, wrong,
missed, falsely joined and not found, with precision (the right joins over every
join made at a labelled site) and recall (the labels whose way in was reached
over those expecting one), and then every label that was not right, by file and
line, with what was expected and what was got. A label whose text has moved is
followed to the nearest line still holding it, and says so; one whose file or
text is gone is listed as a site not found rather than dropped, because a key
that quietly shrinks measures less every run. `scripts/coverage/labels.mjs`
holds the rules, and the labels are judged again by `coverage:render`.

Two rules keep a label from being scored against the wrong half of an answer.
A call both halves of a full-stack application read is judged against each half
and takes the better outcome, so it is right where either half joined the right
way in. And a GraphQL request whose document could not be read, joined only to
the endpoint it goes through, is a call of nothing the graph names: for
`unread-ok` it is right where a row stands at the site, as for a request joined
to nothing - the row saying why the fields are unread, where the reader wrote
one - and missed where none does, rather than falsely joined.

The section is a finding, not a gate: a wrong join is a reader to fix, and a
run that failed on one would get its labels deleted instead.

## A system split across repositories

A front end in one repository and its back end in another, or services each in
a repository of its own, is one target written with `repositories` in place of
`repository`, `commit`, `read` and `types`. Each entry has those four and a
`name`, the directory its clone gets under the target's, so the repositories sit
side by side and every read directory of every one of them is linked as one
project - which is the only way a request in one can join the way in another
serves. `--pin` pins each of them.

Everything else speaks one spelling of a path: relative to the target's
directory, so for such a target a path starts with the repository's `name`. The
counting rule counts each repository over its own extent, worked out inside its
own clone, because a workspace never reaches into the checkout beside it; the
read gate, its exemptions and baseline, the hand labels and I14 use the same
paths. The report names every repository with its commit and adds a section,
*Across repositories*: per repository, its services, files, ways in and the
counting rule's route sites, the requests it sends and how many joined a way in
**of another repository**, and the messages it sends that another repository
consumes. A call both halves of a full-stack application read is one request
there too, counted at its browser half with what either half reached. A report
of one repository gains neither section.

## Services declared by a document

A system written in several languages is read only as far as the readers go.
A service in another language is configured the way a user configures it, by
the contract the repository shares with it, so a target may list them:

```json
"documents": [
  { "name": "cart", "kind": "protobuf", "path": "pb/shop.proto", "services": ["CartService"], "baseUrlEnv": ["CART_ADDR"] }
]
```

Each entry becomes a service of the generated configuration, `document: {
kind, path, services }` with `baseUrlEnv` and `hosts` beside it where given;
`path` is relative to the target's directory, or, for a target of several
repositories, written on the repository it is in and relative to its clone.
It is configuration and not tuning: it says what the code cannot - which
service answers a contract it never implements here - and the report lists
each as `<kind> document` among the services it read by. A name that is not
one plain word, a document with no `kind` or `path`, a name given twice, or a
list that is empty is refused before anything is cloned.

## Python: what is read, and what is not

A service of type `fastapi` is parsed, never run. As of the releases that hold
these tickets:

| Read | Since |
|---|---|
| routes on the application: every verb, `api_route` with its methods | P435 |
| routers in other modules, `include_router` and `mount` with their prefixes, an application a function makes | P436 |
| `Depends` and `Security`, and which of them is a guard; middleware | P436 |
| functions, methods and the calls between them | P436 |
| the manifest, the source of one function or method, `NOTE:` and the like in `#` comments and descriptions | P437 |
| requests by `httpx`, `httpx2`, `requests` and `aiohttp`, on the module, a client or a session, with what they send as JSON and the model that checks the answer | P439 |
| settings: `os.environ`, `os.getenv`, `BaseSettings` of Pydantic 1 and 2, `Config` of Starlette, `config` of decouple | P439 |
| where the service listens: `uvicorn.run`, and `uvicorn`, `gunicorn`, `hypercorn` and `fastapi run` in a Dockerfile, a compose file or a `Procfile` | P439 |
| tables of SQLAlchemy 1.4 and 2 and of SQLModel, and the statements on them; SQL as text, in `text(…)` or on a connection of `asyncpg`, `psycopg`, `psycopg2`, `sqlite3` or `databases` | P441 |
| channels of Kafka (`aiokafka`, `kafka-python`, `confluent-kafka`), RabbitMQ (`aio-pika`, `pika`) and Redis (`redis`), and of FastStream on each | P440 |
| tasks of Celery, who sends them and their schedules | P440 |

A request whose address or client is not read is a row with its place. One that
a function makes for its callers (`_request(method, path)`) is read at each call
of that function, one step up, as a best guess; further up it is a row. A call
that may be on one of several objects is read for each of them. What it leads to
is certain only where each of them was read and they all ask for the same;
otherwise it is a guess, with a row where one was not read or they differ. The
first 200 calls are read, and a row says how many were left out. Something nobody
knows for a client is a row where it is handed an `http` address, and a dict, a
cache or a session of a database is nothing. An address is known only while
nothing changes it: one set from outside its object, in a class built on the one
that uses it, or given twice is followed where it can be one thing, and a row
where it can be several. A class that is loaded, annotated, handed over, kept in
a list or a dict or given another name counts as one there may be objects of,
as one that is made does. A model is the type of an answer only where nothing
else can be: it is the one model the function makes of that answer, with nothing
before it but `raise_for_status()` or an `if` on a failure that raises, or
directly in the branch of a test for `200`, `201`, `ok` or `is_success`, and the
answer is used for nothing else. Every other answer has no type. A value that
depends on itself in more ways than 20,000 steps go through is a row or no claim.
Not followed: a list of addresses, one kept in a database or found in another answer, `urllib.request`, `urllib3`, generated clients, a shell script that
starts the server, the `bind` of a `gunicorn` settings file.

A client, a producer or an application of Celery that is one of several things,
`client = Fake() if testing else httpx.Client()`, or that an `import *` which is
not read may have replaced, is a row at each call on it. The body of a `with`
runs to its end unless the `with` is known to stop an exception: `suppress`,
`pytest.raises`, the scopes of `anyio` and `trio` that end by a time, an attempt
of `tenacity` or `stamina`, and a class or a function of the service whose own
code does so. One of another package that does is not known, and is taken to let
it through.

A table has the name written for it: in `__tablename__`, in `Table("…")`, by
SQLModel's own rule, or by a `declared_attr` that gives `cls.__name__.lower()`.
Where any other function works the name out there is one row, at the class, with
the number of queries it leaves without a table. The schema is no part of the
name, and a name in SQL text is taken in small letters. A class built on another
with a table of its own is read from and added to both. `cls`, `cls()` and `self`
in a method of a class with others built on it are on a table only where all of
those are.

A query is drawn where it runs, on what an annotation or what made it says is a
session, a connection or an engine; the same methods on anything else are
nothing. The statement is followed through variables and one step into a
function of the service, with the methods that one goes on from by `super()`. One that goes on under many `if`s is one query with the
table it began with; past several hundred of them it may be one row. A class chosen by a
condition, `select(A if new else B)`, is a guess for each of the two. One of
several statements on other tables is a row, and each of them is drawn where it
is built, as a best guess, as is every statement that is not seen run: one
handed to a function that runs it for its callers. A class handed to a function
that makes the statement, `wipe(Order)`, is read at each call, one step up. A statement that changes a
table and reads others is two queries.

What these do not say is not said: `selectinload` and other options that load
more, loading by an attribute, `ON DELETE CASCADE`, triggers, a condition that the
function is handed, a method of a model that asks for itself, a `backref`, a table
read from the database with `autoload_with`, a file of SQL. `MERGE`, several
statements in one text and a `WITH` that changes something are rows. Migrations
of Alembic are left out.

A channel is known by its name alone, in every language: one name used on two
transports, or on two brokers, is one channel. A producer handed to a function
is read at each call of that function, one step up, as a best guess; the first
200 calls are read, and a row says how many were left out. A producer whose type
nobody says is nothing: annotate it. Not followed: a topic taken from a list as
the program runs, the prefix of a FastStream router (a row says so), streams and
lists of Redis, SQS, SNS, Pub/Sub, NATS and MQTT, and the results of tasks. A
task is joined to a sender in another service by its name, whichever broker each
of them is on, and a TypeScript service that sends one is not read.

Not read: Django's models, Tortoise, Peewee, Beanie, Motor, Redis as a cache;
`dramatiq`, `arq`, `rq` and `taskiq` (a row says so); Flask, Django and
Starlette on its own; Conda files; a route on a socket (a row says so); an
address decided when the program runs (a row says so). A project of these is
joined by its [OpenAPI document](#services-declared-by-a-document).

**A route added to a router after the router was included** is taken as served,
as recent releases of FastAPI serve it. Older releases copy a router's routes at
the moment of the inclusion and do not serve it. The graph then holds a route
that service does not answer.

`app.api_route(…)` is counted by no probe, so a service written with it can read
more routes than the rule counts. A test client's `client.get("/…")` in a file
that is no test is counted as a request.

## The read gate

Every measurement is also an assertion, held in
[`scripts/coverage/read-gate.mjs`](../scripts/coverage/read-gate.mjs):

**A file the counting rule found sites of a family in must yield, for that
family, a node, or a row naming the file.**

*For that family* is meant literally (R160). Each family has one row in the
`GATED` table in `read-gate.mjs` saying what answers it: the node types, the
edge kinds and the row reasons that belong to it. That table is the authority;
this is a summary of it.

| family | nodes | edges (through a node of the family) | row reasons |
|---|---|---|---|
| `routes` | `entry` | `handles`, `guarded_by` | a route, its application or module, its description, a procedure router, a gRPC service or a method its contract and its server disagree on (`route-path-dynamic`, `route-handler-unread`, `module-controllers-unread`, `procedure-router-unread`, `grpc-method-unimplemented`, ...) |
| `screens` | `ui_component` | none | `route-config-unread`, `route-loader-unread`, `framework-layer-overridden` |
| `clicks` | `ui_action` | `handles`, `triggers` | a template or its handler (`template-not-found`, `handler-not-found`, `route-link-dynamic`, ...) |
| `requests` | `ui_api_call`, `http_out` | none | the request reader (`api-path-dynamic`, `api-client-base-unread`, `dynamic-http-url`, ...), anywhere in the graph |
| `data` | `db_query`, `cache_op` | `queries`, `caches` | the database reader (`unknown-db-package`, `db-layer-unread`, `dynamic-table-name`, `sql-parse-failed`, ...) |
| `models` | `table` | none | the database reader saying why no table could be named (`unknown-db-package`, `db-layer-unread`, `db-package-unread`, `dynamic-table-name`), anywhere in the graph |

An edge speaks for a family only when its kind is that family's *and* one of its
ends is a node of that family, so `handles` from an entry answers routes, from a
button answers clicks, and from a message consumer answers neither. Every other
edge kind (`calls`, `injects`, `imports`, `reads_config`, `emits`, `consumes`,
`http_calls`, `hits`) speaks for nothing, and so does a row whose reason belongs
to no family or that the table has never heard of. One reason speaks for every
family: `file-not-parsed`, because a file the parser could not read was read by
no reader at all. Before R160 anything said about a file spoke for all of its
families, and about 174 of one target's data files passed on a call between two of
their functions.

That is all it asks. A reader that saw a file and could say nothing useful about
it is allowed to say so; a reader that said nothing at all is the defect. It
catches the failure no count can: two controllers lost inside a repository whose
other four hundred were read still leave a family that yielded nodes, and only a
question asked file by file notices them. `routes`, `screens`, `clicks` and
`data` are asked per file. `requests` and `models` are asked only of the graph
as a whole: a request is recorded where it is written, which is often a caller
of the file the probe sees, and a table node carries no file in this graph
model - it records where a table is used, never where it is declared. For those
two, sites anywhere with neither a node of the family nor one of its rows
anywhere is the failure. A row answers there as a node does on purpose: a model
declared against a package no descriptor knows yields `unknown-db-package` rows
and no table, which is the honest output where a table would be a guess, and
the exemption that once stood in for it is gone. `bases` and `listens` are
counted for the report and asked nothing.

It runs in two places. Over the fixtures it reads every expected graph a fixture
commits - `expected.graph.json`, `expected.project-graph.json`, or both - costs a
second, needs nothing cloned, and is the last step of `pnpm fixtures:check`, so
`pnpm check` fails on it. A project graph places each service at the directory its
own `services` summary names, exactly as the harness places a target's. Until
R160 a fixture keeping only a project graph was skipped. Over a coverage target it
reads the graph just built and fails the run.

Over a target the graph and the rule spell a path differently: the rule names a
file relative to the clone, the graph relative to the service that read it. Each
node, row and edge is translated with its own service - an edge with the service
of the end that belongs to one, since a channel or a third party is shared by the
whole project. Output that no configured service can be named for is placed in no
file and fails the run, rather than being taken as read at the clone's root. That
translation is tested on its own in `scripts/coverage/read-gate.test.mjs`, with
services that are not at the root.

**A service declared only by a document has no source, so its output is set
aside.** The build summarises such a service (an `openapi` or `document` entry
with no repository) with `type: "declared"`. Its nodes, rows and the edges it drew
are filed at the document, which the counting rule does not count, under a
directory two such services may share. They are neither placed, which could land
on a real file with the same path, nor reported as unplaced, which would fail a
project for reading the document it was asked to read. They are counted: the
gate prints how many outputs of how many document-only services it set aside.
The rule reads the graph's own `services`, never a fixture's or a target's name.

Three lists in that file say what the assertion does not cover, each entry with
a reason beside it:

- **`EXEMPT`** is a file, or a subtree written `dir/**`, that legitimately yields
  neither a node nor a row for one family, never for all of them. Each entry is a
  sentence somebody has to be willing to defend, and an entry that no longer
  applies fails the gate, because an exemption nobody has removed is an exemption
  nobody has re-read.
- **`BASELINE`** is known red. A gate that is already failing cannot report a new
  failure, because non-zero means "the thing I already know about" to everybody
  who runs it. So a known failure is enumerated exactly: a target, a state, a
  family, a subtree and a count. A run then fails on the difference, which is one
  more file unread, a file unread where no entry reaches, or a count that dropped
  because somebody fixed something and left the excuse behind. It is empty today,
  and stays in the file so the next known failure has somewhere honest to go.
- **`BLIND`** is what the assertion cannot see, as data rather than prose: each
  entry is one kind of failure, with the ticket that established it and what was
  measured. The gate prints how many there are beside `read gate ok`, and a
  report renders the same list, because `ok` is a sentence about one assertion
  and a reader who is never told what it excludes is the person it misleads.
  Today there are four: a family written in a style the rule has no probe for,
  where the check is vacuous; two applications colliding, where the file that
  loses is still named by a `handles` edge from an entry and so counts as spoken
  for its routes; a wrong value,
  such as a route placed at the wrong address, which is a node in the right file
  for the right family; and one of several declarations in a file being dropped,
  which would need a per-file comparison of sites against nodes and is recorded
  as deliberately not done.

## Reading it as a diff

The reports stay on the machine that measured, and are written so that two runs
compare as a diff (`git diff --no-index`, or any diff tool):

- no timestamp, and no run-to-run identifiers;
- rows ordered by name, never by size, so one row growing does not reorder a
  table and mark every line as changed;
- wall clock and peak memory printed as bands rather than figures. The figures
  worth having are "seconds or minutes" and "one gigabyte or four", and a band
  says that much and no more, where an exact figure moves between two runs of
  the same commit because something else shared the machine.

A reader should be able to look at the diff of a coverage run and see the one
thing that moved.

## Failing is data

A target whose build crashes or runs out of heap is recorded as the result of the
measurement, with the exit code and what the tool said, rather than as an error
of the harness. It never skips a target for failing.

A tool that dies on a real repository is the single most important thing a
coverage report can say. A harness that hid it behind a stack trace of its own
would be worse than no harness at all.

## The cache

Clones live in `.coverage-cache/` at the root of the checkout, which is
gitignored. A second run re-uses them, so only the first is slow. Everything in
it is derived from `targets.local.json`, and it is safe to delete at any time:

```sh
rm -rf .coverage-cache
```

## Moving the pins

```sh
pnpm coverage:pin
```

resolves each repository's default branch to a commit and writes it back into
`targets.local.json`. Do it deliberately and on its own: re-pinning and
re-measuring at once produces a diff in which nobody can tell which numbers moved
because the tool changed and which moved because somebody else's repository did.

---

## What is read of a Pydantic model

The types of a FastAPI service come from its source alone; no Python is run. The
rule is a list of what is recognised, and everything else is not compared, with
the reason on the entry or the edge.

| Read | Not compared, and says so |
|---|---|
| `BaseModel` through the service's own classes, generic ones with their argument, `RootModel`, dataclasses, `TypedDict`, `Enum`, SQLModel | a base or a decorator of another package, a metaclass, a core schema of its own, `create_model` |
| `alias`, `validation_alias`, `serialization_alias`, `AliasChoices`, `populate_by_name`, the three generators of Pydantic | an alias or a generator that is computed, `AliasPath` |
| defaults, `Optional`, `exclude`, `extra`, `strict`, `computed_field` | an `Optional` with no default where nothing says the version of Pydantic |
| the standard library's and Pydantic's own types | `Any`, a type variable, a class of another package, a tuple of several types |
| validators that run after, as a decorator or assigned (`_n = field_validator("tags")(split)`), also made by a function of the service | a field with one that runs before or around it, in requests; a model with one, all of it; what a decorator or a call in the class body that was not followed names, or all of the model |
| fields of a plain class mixed in, under version 2 (version 1 has none of them) | a field that such a class and a model above both have, or that is given a value by such a class |
| the settings of several bases: the rightmost wins in version 2, the leftmost in version 1 | settings where the two differ and nothing says the version, or that are under a condition |
| a serializer that says what it returns | one that does not, `json_encoders` |
| one body, several, `embed`, dependencies that ask for part of one | a form, a dependency or a parameter that was not found |
| `response_model`, the return annotation, `exclude_*`, `include`, `exclude`, `by_alias`; names on a list are of its items only in version 1, and `__all__` in version 2 | names on a set, for one item alone, or that leave out every item; a response made by hand, a response class that is not JSON, a stream, a route class of its own |

Limits on a value (`gt=0`, `min_length`) are not types and are not compared, nor
are the answers of other statuses (`responses={...}`).
