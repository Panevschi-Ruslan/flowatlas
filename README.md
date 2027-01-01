# flowatlas

[![check](https://github.com/Panevschi-Ruslan/flowatlas/actions/workflows/check.yml/badge.svg)](https://github.com/Panevschi-Ruslan/flowatlas/actions/workflows/check.yml)
[![npm](https://img.shields.io/npm/v/@flowatlas/cli)](https://www.npmjs.com/package/@flowatlas/cli)
[![node](https://img.shields.io/node/v/@flowatlas/cli)](https://nodejs.org)
[![licence](https://img.shields.io/npm/l/@flowatlas/cli)](LICENSE)

One map of a project that lives in several repositories.

**A command-line tool that reads several TypeScript repositories with the
compiler's own checker, without running them, and joins them into one graph you
can query — from a terminal or from a coding agent over the Model Context
Protocol.** It knows NestJS and Angular, React and Next.js, Vue and Nuxt, Svelte and SvelteKit, Remix,
plain pages and the scripts they load, GraphQL, gRPC,
Express, Fastify, Koa and Hono, Medusa, Strapi, Gatsby, tRPC, oRPC and Telegraf; TypeORM, Prisma, Drizzle, Mongoose,
Sequelize, Kysely, Knex, MongoDB and node-postgres; Redis, Kafka, RabbitMQ,
NATS, MQTT, BullMQ and socket.io; AWS functions, APIs, queues and workflows as Terraform,
the Serverless Framework, the CDK, SAM and CloudFormation deploy them, and the
charts, kustomizations and helmfiles that route a request in a cluster; and
OpenAPI and AsyncAPI documents for the services whose source you do not have. A
service written in Python with FastAPI is read too, with the tables it asks
through SQLAlchemy, SQLModel or SQL as text, its channels on Kafka, RabbitMQ and
Redis and its Celery tasks: parsed, never run, and with no Python installed.

Each repository is read on its own, then the readings are joined: a request made
in one service is matched to the route that answers it in another, a message
published in one is matched to whatever handles it, and a button in a browser is
matched to the endpoint it calls. The result is a single graph you can walk from
a click to the collection it writes.

```sh
npm install -g @flowatlas/cli
flowatlas init --dir .   # find the repositories under here, or this monorepo's applications
flowatlas build          # read them all and join them
flowatlas doctor         # what it could not read, and the one thing to change
```

### Why not the tools you already have

`madge`, `dependency-cruiser` and `nx graph` draw the imports inside one
repository, which is the thing a compiler can already see. Nothing in a
repository's import graph says that `this.http.get(this.config.get('ORDERS_URL')
+ '/orders/' + id)` in the gateway reaches `@Get(':id')` in a different
checkout. That join is the whole of this tool; the rest of the graph exists to
make it reachable from both ends.

If your project is one repository, you do not need this.

---

## Why it exists

A service in isolation is readable. Five services are not, and no single
repository contains the answer to the questions that actually matter:

- If I change this method, which routes break, and whose?
- Which service calls this endpoint, and does it still exist?
- Who handles this event, and does anyone?
- Which settings does this one request actually depend on?
- What does the browser call that the server no longer serves?

A person answers these by grepping across checkouts and holding the result in
their head. An agent cannot do even that, because it only sees the repository it
is sitting in. flowatlas answers them from one graph, and offers that graph to an
agent over the Model Context Protocol so a session working in one repository can
reason about all of them.

---

## What it reads, answers and finds

**What it reads.** Every way in: routes, procedures, GraphQL fields, gRPC
methods, bot commands and buttons, scheduled jobs, message handlers, the
screens a front end's router registers, and functions a deployment declares;
the guards, pipes and interceptors in front of each, and what each can fail
with. Then what the code behind them does: the requests it sends, with the
parts each sends (body, query, headers, and what a client's instance and
interceptors add to every request), the messages it publishes and the types
of message a consumer chooses (a `switch` and its `default`, an `if` chain and
its `else`, a table of handlers), the fields each handler reads (also through
a cast or a message parsed from text, and whether it checks first that a
field is there), the fields of an answer each client reads (an Angular
template's `?.`, `@if` and `*ngIf` counted as a check), the tables it reads
and writes, and the settings it reads. Methods the framework calls itself
(Nest's and Angular's lifecycle hooks) are ways in too, and an answer reshaped
on the way out by an interceptor (an envelope, fields a serializer leaves out)
is compared as it goes over the wire. [Where it stands](#where-it-stands) lists
every shape, each with its fixture.

**What it answers.** Who calls this, across every repository and up to every
way in; what breaks if it changes; where a request lands; who handles a
message type, on every channel that carries it (`alsoOn`); which code reads a
field; how A reaches B; is it dead. Each answer says whether every row runs
(`reach`), and says `settled` or `complete: true` only when it is the whole
answer, so one call is the end of the question. From a terminal
([commands](#commands)) or from an assistant over MCP
([the graph server](docs/mcp.md)), with a guide, a hook after each search and
each edit, and *prompt cards*, the graph's answer for what a prompt names
before the first turn ([`agents install`](docs/mcp.md#tell-the-assistant-when-to-ask)).

**What it finds.** `flowatlas findings` lists what looks broken between the
services first, each kind gated on the fact that makes it a defect and
carrying its precision: a call to a route that does not exist, a field read
and never sent (with the field it was likely renamed from), a field of an
answer a client reads that the route never returns, a type of message nothing
publishes, contract breaks, the one write route left open among guarded ones,
a setting no deployment sets (with the setting it was likely renamed to), a
literal route an earlier parameter route answers first, stream events and bot
buttons nobody handles, a status a client expects and the route never
answers, requests the server's CORS settings refuse, and queue and workflow
settings that contradict the code. Then likely N+1 loops, unguarded routes
and one-ended channels ([every kind](docs/CLI.md#flowatlas-findings)).

---

## Measured on the demo project

The demo project is [`fixtures/multi-repo`](fixtures/multi-repo), the same one
the walkthrough on the [project page](https://panevschi-ruslan.github.io/flowatlas/)
is recorded against. It is synthetic: four repositories, three NestJS services
(`gateway`, `orders`, `billing`) and an Angular frontend (`web`), with a shared
package of types between them, written for the test suite. It holds every kind
of join the linker makes exactly once, including the ones that fail, so the
figures are small and the rows that did not join are there on purpose. Anyone
can rebuild them from a checkout. Measured with 0.6.0.

| | |
|---|---|
| Source read | 27 files, 962 lines of TypeScript |
| Cold build | 1.2 s |
| Rebuild with nothing changed | 0.3 s |
| Graph | 130 nodes, 114 edges |
| **Edges that cross a repository boundary** | **12** |

That last row is the point. Twelve connections that no compiler in any of
those four checkouts can see, because each one only ever reads its own.

**Where the edges come from.** 104 were read from the code, 5 were inferred and
marked `heuristic`, and 5 were declared by an annotation. Every edge says which
of the three it is.

**Ways in.** 15 HTTP routes and 2 message handlers. Something in the project
reaches 7 of the routes. Nothing it can see calls the other 8, and
`flowatlas dead` lists each with the reason. One route is claimed by two
handlers.

**What joined across the boundaries.** Two columns, because the first build of
any project is not the one to judge it by and quoting only the second would be
selling you something:

| | first build | configured |
|---|---|---|
| Browser requests matched to the route that answers them | 4 of 13 | 6 of 13 |
| Calls between services matched to a route | 3 of 7 | 3 of 7 |
| Routes something in the project reaches | 6 | 7 |
| Message channels with both a publisher and a handler | 1 of 3 | 1 of 3 |
| Edges that cross a repository boundary | 10 | 12 |
| Edges inferred and marked `heuristic` | 10 | 5 |
| Types read from the shared package | 0 | 4 |

The first build already joins three of the seven calls between services, but two
of them only by guessing the service from the name of the setting, and it says so.
The configuration behind the second column, the fixture's own
`flowatlas.config.json`, names the settings key that addresses a service
(`baseUrlEnv`), the key a frontend's requests are rooted at and where it points
(`apiBaseEnv`, `apiTarget`), and the shared package of types
(`sharedPackages`). Nothing can work those out for you: a string in one
repository and a route in another are joined by a fact only the person who
deployed them knows. `flowatlas doctor` names what is missing, with the file and
the line that wants it. The four calls that stay unjoined are the fixture's
deliberate ones: a route the target renamed, a setting no service claims, a
third party, and an address built at run time.

**What it found once they were joined.**

| | |
|---|---|
| Names declared more than one way in two repositories | 1 |
| Channels published to and handled nowhere | 1 |
| Channels handled and published to nowhere | 1 |
| Contract errors, over 7 compared boundaries | 0 |
| Front-end requests for a route nothing serves | 2 |

**What it says it cannot see.** 11 findings to act on, over 13 rows, and 2
places static reading cannot reach at all. None of it is guessed at; each row
carries a file, a line and a reason.

To reproduce, from a checkout after `pnpm install && pnpm -r build`:

```sh
repo=$PWD
scripts/demo/reset.sh            # the fixture as four git repositories, in /tmp/flowatlas-demo
cd /tmp/flowatlas-demo && export PATH="$PWD/.bin:$PATH"
flowatlas init --dir . --yes && flowatlas build && flowatlas stats    # the first column
cp "$repo/fixtures/multi-repo/flowatlas.config.json" . && flowatlas build && flowatlas stats    # the second
flowatlas doctor                 # the findings, grouped by reason, with what to change
# the edges that cross a repository boundary
node -e 'const g=require("./.flowatlas/project-graph.json"),r=new Map(g.nodes.map(n=>[n.id,n.repo]));console.log(g.edges.filter(e=>r.get(e.from)&&r.get(e.to)&&r.get(e.from)!==r.get(e.to)).length)'
```

`flowatlas stats` and `flowatlas doctor` print the same figures for your own
project.

### Measured with an assistant

Whether an assistant answers questions about a multi-repository project better
with flowatlas than without it is measured by a benchmark in this repository:
a generated project with its own answer key, four arms (with and without the
graph, from one repository and from all of them) and three more that each
change one thing of the graph arm (the terminal instead of a server, prompt
cards, fewer tools upfront), the questions where the graph should not help
asked beside the ones where it should, and the expectations written down
before the first run ([docs/benchmark.md](docs/benchmark.md)). Its graph arms
are set up as `flowatlas agents install --instructions --hook` sets up a
project.

<!-- benchmark:start -->
No run has been recorded yet; the figures appear here, quoted from the report,
after the first full run.
<!-- benchmark:end -->

#### On a private product (not reproducible)

Run 2026-12-06: flowatlas 0.8.0, Claude Code 2.1.333 with Claude Sonnet 5.5, prompt cards on (`flowatlas agents
install --instructions --hook`). **One session per question**: 25 questions, 4 setups, 100 sessions in all.

A private 5-repository product, asked 25 questions of these kinds (who calls this, what breaks if it
changes, is it dead, which code handles this message, does a payload carry what its consumer reads, where a setting is
used, plus plain text and single-repository lookups). Every answer was scored against a key written by hand from the code,
not by a model. The code is private, so this run cannot be repeated by a reader; the generated project above can.

##### All five repositories open

| | Claude Code | Claude Code + flowatlas | Change |
|---|---|---|---|
| Fully correct answers | 22 / 25 | **24 / 25** | |
| Tokens per question, median | 123k | **26k** | −79% (4.7× fewer) |
| Tokens per question, average | 121k | **48k** | −61% |
| Questions answered in 1–2 turns | 2 / 25 | **20 / 25** | |
| Turns per question, average | 5.8 | **2.2** | 2.6× fewer |
| Tool calls per question, average | 4.8 | **1.2** | 4× fewer |
| Time per question, average | 14 s | **6 s** | 2.3× faster |
| Output tokens per question, average | 1,432 | **439** | −69% |
| Cost of the 25 questions | $2.15 | **$1.25** | −42% |

##### One repository open, asked about the whole product

| | Claude Code | Claude Code + flowatlas |
|---|---|---|
| Fully correct answers | 6 / 25 (mean score 0.24) | **24 / 25** |
| Tokens per question, median | 85k | **26k** (−69%) |
| Tokens per question, average | 95k | **42k** (−55%) |
| Turns per question, average | 4.9 | **1.8** |

##### Tokens per question by kind (five repositories open, average)

| Kind | Claude Code | + flowatlas | Change |
|---|---|---|---|
| Reach: blast radius, callers, dead code | 145k | **53k** | −63% |
| Messages and who handles them | 156k | **34k** | −78% |
| Contracts and settings | 105k | **46k** | −56% |
| Single-repository and text lookups | 59k | **44k** | −25% |

The same questions on 2026-11-25 (flowatlas 0.7.0, Claude Code 2.1.331) gave 163k against 49k on average, −70%.
Claude Code without the graph has become leaner since (163k → 121k a question), while the graph arm held (49k → 48k)
and its median halved (51k → 26k): 14 of 25 questions are now answered in the first request, against 10. The one
question not fully right with the graph is the same in both setups: the graph names every way in that breaks, but calls
a bot's own route a webhook rather than the bot's way in, so from one repository the assistant left that bot out, and
with every repository open it listed the route's controller beside it.

Most of the tokens are the context the assistant sends again on every turn, read from its cache at a lower price, which
is why the cost falls less than the tokens. Building the graph is not counted: on this product the first build took 20 s
for all five repositories and a rebuild after a change reads only the files that changed (about 6 s), by hand, with
`flowatlas build --watch` or with the git hooks of `flowatlas hook install`.

One pass of one session per question is a pilot, not a study: a single long session moves an average by several
thousand tokens.

---

## Install

Node 22.12 or newer.

```sh
npm install -g @flowatlas/cli
npm install -D @flowatlas/markers   # only if you annotate calls
```

The command is `flowatlas` whichever way you install it. To run it without
installing anything:

```sh
npx @flowatlas/cli build
```

From a checkout of this repository instead:

```sh
pnpm install
pnpm -r build
pnpm flowatlas <command>            # or: cd packages/cli && npm link
```

---

## Getting started

```sh
flowatlas init --dir .          # find the repositories under here, or this monorepo's applications
flowatlas build                 # read them all and join them
flowatlas flow "POST /orders"   # follow one request through
```

![one click in a browser, followed into a third repository](docs/media/04-flow.gif)

![the Map of four repositories coloured by p95, the busiest way in opened in Steps and as a waterfall, Not joined, the search, and one route's types in the Graph](docs/media/14-map-tour.gif)

That is one button in an Angular template, followed through the gateway, into the
orders service, to the row it reads. Three repositories, and `unresolved on this
path: 0` says nothing along it was guessed.

[**The walkthrough**](https://panevschi-ruslan.github.io/flowatlas/) does the whole
thing from an empty directory, with a recording of every step. The same thing as
markdown is [docs/getting-started.md](docs/getting-started.md), and
[docs/workflow.md](docs/workflow.md) is which command to reach for at each step of
a change, from before you start to after it runs.

`init` writes `flowatlas.config.json`, works out each repository's name and kind
from its manifest - a directory of plain pages and scripts with none is
offered as `browser` - and registers the graph server in every one of them so an
agent in any repository can query the whole project. A repository that declares
a workspace is proposed as the applications in it, one service each, with the
packages they import read as part of whichever service declares them.

`flowatlas link ../admin-api ../bot ../web` is the same thing with the
repositories named rather than discovered, for when they are not all in one
place. Adding a sixth later is one more `link`.

> `init` with no `--dir` looks in the *parent* directory, which is what you want
> when the configuration lives inside one of the repositories. Pass `--dir .`
> when it lives above them, or at the root of one monorepo: a directory holding
> `.git` or declaring a workspace is read as the one repository it is, its
> applications proposed. With no `--dir` at such a root whose parent holds no
> other repository, `init` reads the root itself, and its first line says which
> folder it chose and the `--dir` for the other. When `init` finds nothing it says where it looked and
> writes nothing; `build` of a configuration with no services says so and exits
> non-zero, and inside a checkout it never takes another project's
> configuration from a folder above it.

`build` writes three files under the output directory, `.flowatlas` by default:

| File | What it is |
|---|---|
| `project-graph.json` | the whole graph, and the canonical artefact |
| `link-report.json` | what joined, what did not, and why |
| `graph.db` | the same graph as SQLite, which every query reads |

Beside them it keeps `cache.json` (what the next build may reuse),
`stand-ins.json` (what was read in place of packages that are not installed:
their source in another repository, or a shape file), `freshness.json` (each
service's checkout, so an answer says when the code moved since), and the
indexes the assistant hooks read (`names.json`, `card-names.json`,
`edits.json`). The commands that answer add their own: `doctor.json`,
`contracts.json`, `rules.json`, `observed.json` after `flowatlas observe`,
`accepted.json` after `flowatlas accept`, and `diff.json` or
`check.<env>.json` after a comparison. Every file and its version is in
[docs/formats.md](docs/formats.md).

What it keeps between builds, each service's own graph and file hashes, is in the
same directory under `services/`. Nothing is written into the repositories it
reads.

---

## Commands

### Building

| Command | What it does |
|---|---|
| `flowatlas link <repo...>` | put repositories into one project |
| `flowatlas unlink <name...>` | take them out again |
| `flowatlas init` | find repositories beside this one and ask |
| `flowatlas build` | read every repository and join them |
| `flowatlas extract <repo>` | read one repository on its own |
| `flowatlas mcp` | serve the graph to an assistant over stdio; `--install` registers it in every repository |
| `flowatlas agents install\|status\|remove` | tell each assistant when to ask the graph: a skill, a Cursor rule, and with `--instructions` and `--hook` a block in `AGENTS.md` and `CLAUDE.md` and the Claude Code hooks |
| `flowatlas hook install\|status\|remove` | git hooks that rebuild the graph in the background after a checkout, a merge or a rebase |

`build` reads each repository in its own process, records a hash per source file,
and skips a repository whose files have not moved. Useful flags:

```sh
flowatlas build --watch            # rebuild on every change, project held open
flowatlas build --service admin    # this repository, the rest from the cache
flowatlas build --skip-frontend    # servers only
flowatlas build --no-cache         # read everything again
flowatlas build --timing           # how long each phase took
```

On the demo project measured above: 1.2 seconds cold, 0.3 seconds when nothing
changed, and about a second when one file did, because the service holding it is
read again and the others come from the cache.

### Asking

| Command | Answers |
|---|---|
| `flowatlas flow <entry>` | follow one way in through every service it reaches |
| `flowatlas impact <symbol>` | every way in, in any service, that could break if a symbol changes: the graph server's `impact` answer |
| `flowatlas channel <name>` | who publishes to a channel and who handles it |
| `flowatlas path <from> <to>` | how one node reaches another, by the shortest ways, across services; says when it is the other way round |
| `uses: Panevschi-Ruslan/flowatlas/action@v0.8.1` | the GitHub Action: one pull request comment, kept up to date, saying what the change reaches across the repositories and whether it breaks a contract or a rule ([CI](docs/ci.md#the-action)) |
| `flowatlas publish` / `flowatlas pull` | one graph for the team: CI publishes it, anybody pulls it and asks the whole project from one checkout; `build --on-pulled` and `diff --pulled` put your branch against everyone's main ([guide](docs/team.md)) |
| `flowatlas report` | the page to read first: the services, what crosses between them, what most depends on, what is worth a second look, what was not read, and questions to ask; `--output .` writes ARCHITECTURE.md |
| `flowatlas explain <name>` | everything the graph knows about one name, in the Markdown the graph server and the page's *Copy as prompt* write |
| `flowatlas types [--drift]` | the type registry, and names two repositories disagree about |
| `flowatlas contracts` | what each service sends against what the other declares, field by field |
| `flowatlas stats` | what the graph is made of |
| `flowatlas cycles` | circular dependencies, cross-service ones first |
| `flowatlas dead` | entries, channels and providers nothing appears to reach; probes, webhooks and callbacks folded apart, and `likely-dead` where a request read in part could still reach the route |
| `flowatlas config <selector>` | the settings one flow depends on |
| `flowatlas hotspots` | what the most things point at |
| `flowatlas visualise` | the whole graph as one page you can open |
| `flowatlas observe <file...>` | which joins real traffic went through, how long each step took and how it answered, from trace files you already have (OTLP JSON or protobuf, @nestjs/observe, Zipkin, Jaeger, a browser HAR, AWS exports), or a directory of HAR files an end-to-end test run left; runs add up over a window. `--listen` takes the same from exporters posting to `127.0.0.1:4318` while the service runs, and `--diff` compares two observed files. **[Run time in five minutes](docs/run-time.md)**: Playwright's `recordHar`, your e2e tests, `flowatlas observe test-results` |
| `flowatlas shapes --suggest` | which packages that are not installed are used the most, with the names used of each; `--out` writes a starter shape file per package |
| `flowatlas patterns test\|explain\|suggest` | the project's own extraction patterns: run their tests, explain a near miss part by part, write starters |

### Checking

| Command | Answers |
|---|---|
| `flowatlas findings` | what looks broken between the services first, then the rest of what the reading found, ranked, each with its precision; `--fail-on high` stops a pipeline on the defects that are nearly always right |
| `flowatlas doctor` | what could not be read, what the annotations get wrong, what has drifted |
| `flowatlas rules` | which joins between services break the architecture rules the configuration writes down |
| `flowatlas accept <reason\|gap-id>` | accept a known gap, or every gap like it by rule, so checks show only new ones |
| `flowatlas check-change` | what the working tree breaks across repositories, against the built graph (or `--base`), before it is committed: lost joins, new contract errors and findings, the ways in it reaches |
| `flowatlas diff <base> [head]` | what a branch changes, who would notice, and what it breaks; `--env prod` compares with what an environment runs |
| `flowatlas check --env <name>` | can this be deployed: every service read at the ref the environment runs, the one being shipped in its place, and what that would break |
| `flowatlas deployed set\|show` | the pins file `check` reads: which ref of each service runs in each environment |
| `flowatlas spec` | an OpenAPI document of each service's routes and an AsyncAPI document of its channels, written from the graph; `spec diff <base>` sorts an API change into breaking kinds with the callers each breaks; `spec --against <service>=<file>` says where a committed document no longer describes the code |
| `flowatlas export backstage\|structurizr` | the map as a Backstage catalogue (`consumesApis` and `dependsOn` from the joins) or a Structurizr workspace (containers and one dynamic view per flow); `--check` fails when a committed copy is out of date |
| `flowatlas cache <action>` | list, prune or clear the graphs `diff` keeps per commit |
| `flowatlas docs [paths...]` | whether the Markdown blocks that describe a flow still say what the graph says; `--write` regenerates them |

`doctor` is the one to run after a first build. It groups every finding by
reason, and each row carries the file, the line and what to do about it. When
requests, packages and channels point at one name no service answers to, it
opens with the repository that is probably missing, and the `flowatlas link`
command that adds the directory that looks like it:

```sh
flowatlas doctor --section desync      # calls that no longer match a route
flowatlas doctor --service gateway     # narrow every section to one repository
flowatlas doctor --strict              # exit 1 on a broken annotation or a contract error
flowatlas doctor --unresolved          # what it could not follow, by cause and package
flowatlas doctor --missing             # the repository the project probably lacks, and the evidence
flowatlas link --suggested --dry-run   # the directory beside the others that fits it
flowatlas shapes --suggest             # which missing packages to describe, with the names used of each
flowatlas patterns suggest             # starter rules for the in-house wrappers it could not follow
flowatlas patterns test                # run your pattern files' tests before a build reads them
flowatlas doctor --accept              # write today's numbers as the baseline
```

With a baseline, `--strict` fails only on growth, which is what makes it usable
on a project that starts with findings. A gap you have looked at and decided to
live with can be accepted on its own instead, with a note, and `doctor`, the
page and the graph server leave it out of what to act on:

```sh
flowatlas accept channel-dynamic --service billing --note 'one channel per tenant'
flowatlas accept route-unguarded --path 'GET /api/public/*' --note 'public catalogue' --dry-run
```

Who may call, write, publish to or consume what can be written down as rules
in the configuration - "the browser reaches only the gateway", "only orders
writes the orders table", "only billing consumes `invoice.*`" - by service, tag,
table and channel, and `flowatlas rules` says which joins break one, at the
line where the fix goes. They are checked over the edges between repositories,
which a single repository's import rules never see; `doctor --strict` and
`diff --fail-on-rule-break` fail on a new violation, and a rule naming a service
that does not exist is never a pass:

```json
"rules": [
  { "name": "frontends-reach-only-edge", "tags": { "source": "frontend", "mayReach": ["edge"] } },
  { "name": "only-orders-writes-orders",
    "only": { "from": { "service": "orders" }, "to": { "table": "orders" }, "op": "write" } }
]
```

Some graphs are not worth a verdict, and `doctor` refuses them with exit 2
whatever flags it was given: a graph a failed build wrote, a graph with nothing
in it, one a service was read into and contributed nothing to, and one where most
of a service's ways in were read as far as their addresses and no further. In
each of those, every check would answer "nothing wrong" about code nobody read,
and a baseline accepted over them would accept the blindness.

A guard in an answer means that the code was recognised as a check in front of
the route that turns away a caller without a credential. It is no proof that
nobody gets past it. One that was not recognised for certain is marked
`heuristic`, or `(probable)`, wherever a route's guards are listed, and
`doctor` lists those with the reason where it is known.

Four of `doctor`'s findings are about the gate in front of a route rather than
the route itself: `route-unguarded`, a route with no guard or middleware in
front of it that reaches stored data; `route-shadowed`, a route a worker
answers before the application whose guards would have run; `route-wildcard-only`,
a request nothing but a catch-all serves; and `whitelist-strip`, a field sent to
a receiver whose whitelisting `ValidationPipe` removes it on arrival. App-wide
guards (`APP_GUARD`, `useGlobalGuards`) count, a `@Public()`-style decorator the
project wrote is read as the opt-out it is, and a route that checks the caller
in its own body is `route-checked-in-body` rather than unguarded, also when the
exception comes from a helper that picks it from a table
(`throw toHttpError(check)`). A route is public only where something says so in
words: a decorator, `doctor.publicRoutes`, or `/** @flowatlas-public <why> */`
on the handler or its controller, which is listed at `info` with its reason. Routes that
are public by decision go in `doctor.publicRoutes` or are accepted by rule, and
a decorator that cannot be followed goes in `doctor.skipGuardDecorators`; all of
it is in [the command reference](docs/CLI.md). `diff` answers the other question a build
asks: given this branch, which entry points in which repositories would notice.
Its output is markdown because it is meant for a pull request comment, and
`--fail-on-contract-break` turns a new disagreement into a failure. `findings`,
`doctor`, `contracts`, `rules`, `dead`, `cycles`, `diff`, `check`, `spec diff`
and `spec --against` also write `--format sarif`, a SARIF 2.1.0 log GitHub code scanning shows on the lines of a pull request and
keeps open until the finding is fixed.
[docs/ci.md](docs/ci.md) is the whole recipe.

A page can name a flow in a block of two HTML comments, which no Markdown
renderer shows, and `flowatlas docs --write` fills it from the graph - the tree,
a flowchart, a sequence diagram, a contract table, the prompt text, or a tour
with a note slot under each step that the next regeneration keeps:

```md
## Placing an order

<!-- flowatlas:flow id="POST /orders" view="sequence" -->
<!-- /flowatlas:flow -->
```

`flowatlas docs --check` exits 1 when the flow a block describes gained or lost
a step since it was written, naming the step, or when its route is gone; moving
or reformatting code never fails it. `diff` lists the blocks a branch makes
stale, and the graph server tells an agent which pages describe the flow it is
changing.

An entry can be named the way you would say it out loud. All three of these mean
the same route:

```sh
flowatlas flow "POST /orders/12345"
flowatlas flow "POST /orders/:param"
flowatlas flow "entry:orders:http:POST:/orders/:param"
```

A procedure is named by its id, `entry:api:rpc:orders.list`, and a service with
two applications serving one path puts the application in the id,
`entry:api@WorkerModule:http:GET:/health`; a shorter name that matches either
comes back with the ids to choose from.

`flow`, `impact` and `channel` take `--detail 0..3` and
`--format tree|json|mermaid` (and `flow` also `sequence`), so the same
walk is read in a terminal, parsed by a script, or pasted into a document as a
diagram. Every flag of every command is in the [command reference](docs/CLI.md).
Output is bounded and says what it cut, and which flag shows more:

```
… truncated: 12 more nodes (raise --max-nodes)
```

The three are not interchangeable if something has to reason about the answer.
All render the same walk, but a tree is by far the cheapest to read, roughly a
twelfth of the JSON for the same trace, because JSON repeats every key and every
full node id. JSON is the one to use when a program parses it, since only it and
the server carry node ids. Mermaid names every edge and its confidence, so a
diagram is not lossy, but it drops locations and ids: it is for a person looking
at a pull request.

### Seeing it

```sh
flowatlas visualise                     # writes graph.html next to the configuration
flowatlas visualise --out map.html --title "Ledger"
flowatlas visualise --diff main         # add a Changes tab against a ref
flowatlas visualise --observed-diff before.json after.json   # add a Run time changes tab
```

One file with the graph inside it: no server and nothing to install. It asks
Google Fonts for two typefaces and falls back to your own if it cannot reach
them, so it reads offline and is not free of a third party until that is
inlined. It opens on a Map of the whole project - one box per service, in
columns by call order from the front ends (or by what each is for), with queues
between the columns and each service's stores under it, joined by what passes
between them and counted, with families of services that open and close and a
layer for the packages they are built from - then lists every way in, follows
any one of them across service boundaries, and has a tab each for every crossing
and for everything that did not join. The Graph tab draws the
neighbourhood of any node the search or a click opens, with its details one click away, and
walks on from there in either direction. It folds the plumbing round a route,
groups a busy table's callers, finds a path between two nodes and what reaches
one, marks the nodes with problems, and keeps a view as a link. Hovering a node
shows what it takes and gives back - a method's parameters by name and type, a
route's body, query and response - and any type opens to its fields.

**Steps** shows one way in as a list in call order, indented by depth: each
step with its table, address or channel, calls run side by side or once per
item of a loop, failure paths in red, where the chain breaks, what the way in
can fail with and the lines each step logs. *Copy as prompt* copies it as Markdown for an
assistant. **Not joined** lists everything that did not join, grouped by cause and
package under *Couldn't join*, with what the code itself risks under *Risks*
and what was accepted under *Accepted*.
**Busiest** ranks the methods most things lean on, with the ways in that reach
each. **Changes**, with `--diff`, lists what a branch adds and removes, the
removed routes something still calls, and shapes that moved. **Traces**, once
`flowatlas observe` kept samples, opens the slowest and the latest failing
request of each way in as a tree on its own time axis, and **Run time changes**,
with `--observed-diff`, compares two observed files from before and after a
deploy. One search box
above the tabs (`/`) finds a route, channel, table, type, gap, class, exception or
node and goes to it, marked; `?` lists every key and ⌘K the commands; see
[`docs/CLI.md`](docs/CLI.md#flowatlas-visualise).

It is a report you can click, not a viewer you keep running. A page generated
from a build can be attached to a review or kept beside a decision; a UI that
has to be alive to answer anything is the thing this project set out not to
build.

### Serving it to an agent

```sh
flowatlas mcp --install       # register in every repository of the project
flowatlas mcp                 # serve over stdio, which the editor does for you
```

`flowatlas agents install` tells each assistant when to ask the graph rather
than search: a skill for Claude Code, a rule for Cursor, and with
`--instructions` a block in `AGENTS.md`, `CLAUDE.md` and Copilot's
instructions. `--hook` adds three Claude Code hooks: after a search, what lies
in the repositories it could not see (who calls the route it found); after an
edit that takes out a name another repository uses, who uses it; and before a
prompt's first turn, the graph's answer for what the prompt names (*prompt
cards*; `--no-prompt-cards` leaves that one out). `--shared` puts them in the
committed `.claude/settings.json`
([the graph server](docs/mcp.md#tell-the-assistant-when-to-ask)).
In Claude Code the nine core tools load upfront, so a session spends no turn on
a ToolSearch call for them; `"mcp": { "alwaysLoad": false }` or
`flowatlas mcp --no-always-load` keeps every tool deferred, and
`"mcp": { "upfront": [...] }` (or `--upfront`) loads fewer of them
([the core tools, loaded upfront](docs/mcp.md#the-core-tools-loaded-upfront)).
An assistant with a shell and no graph server gets the commands instead with
`flowatlas agents install --terminal`. `--review-skill` adds
`/flowatlas-review-change`, a Claude Code skill a person starts: it reads each
place a change reaches and names the one fact the change is safe because of
([review a change past its callers](docs/mcp.md#review-a-change-past-its-callers-p431)).

`--install` writes `.mcp.json` into each repository, merging rather than
overwriting so any servers already there survive. After that, `claude mcp list`
shows `flowatlas`, and a session has these twenty-seven tools, beside three
prompts and the `flowatlas://` resources. Only the tools the project can answer
are listed: the run-time ones appear after `flowatlas observe`, `check_rules`
once rules are configured, `what_changed` after `flowatlas diff` or `check --env`, and the
channel and type tools once the graph holds one, without restarting anything
(`flowatlas mcp --all-tools` lists all of them):

| Tool | Answers |
|---|---|
| `start_here` | counts per service, the commonest gaps, and the entry ids to begin from |
| `list_entries` | every way in — routes, procedures, bot triggers, jobs, message handlers — filtered by service, kind or path |
| `get_flow` | one entry followed through every service it reaches |
| `who_calls` | what reaches a symbol, across repositories |
| `impact` | every entry point that can reach a symbol, and whose |
| `who_emits` / `who_consumes` | both ends of a message channel |
| `get_type` | the shape of a type, with what it refers to |
| `type_usage` | every way in, crossing, channel and call that takes or returns a type, and the types holding it |
| `check_contract` | whether two services still agree about what crosses |
| `get_spec` | a service's routes as OpenAPI or channels as AsyncAPI, or one operation with the schemas it uses |
| `find_symbol` | fuzzy search, by substring or camel-case initials |
| `search` | one query over routes, channels, tables, types, gaps, failures and classes |
| `what_changed` | the last `flowatlas diff`, read back |
| `check_change` | the working tree against the built graph before it is committed: lost joins, new contract errors and findings, the ways in the change reaches |
| `get_source` | the code of one symbol, and the only tool returning code |
| `describe_for_prompt` | an entry, channel, symbol or gap, or a whole class, file or service, as bounded Markdown to paste into a prompt; the page's *Copy as prompt* writes the same text |
| `cant_follow` | why the reading stopped: every step it could not follow, by cause and by package |
| `dead` | whether a node is dead, with what could make that wrong, or a service's dead rows, verdict first, with how many it judged |
| `findings` | what looks broken between the services first (missing routes, fields never sent or returned, types never published, contract breaks, settings not set, CORS, …), each with its precision and nearest fix, then likely N+1 loops, unguarded routes and one-ended channels |
| `check_rules` | the architecture rules in the configuration: each violation and where it crosses |
| `test_pattern` | a draft extraction pattern run over code by the build's own reader: what it draws, or why it is refused |
| `hot_paths` / `slow_steps` / `trace_for` | after `flowatlas observe`: the ways in traffic used most, the steps it was slowest on, and one slow and one failing request step by step |
| `undeclared_failures` / `never_seen` | after `flowatlas observe`: statuses traffic got that the code never declares, and what the code runs that traffic never touched |

Every row carries an `id` the next tool takes as it is, and every answer ends
with `next`: the calls that take the ids it returned.

Answers are compact JSON, also sent as `structuredContent`, and every tool is
read-only. The tools that thin their rows take `detail` and `maxNodes`, and a
list that was cut says the `offset` of its next page. Source leaves through
`get_source` and nowhere else, a page of at most 400 lines at a time, so asking
for a trace never drags in the body of every method on the path.

[**docs/mcp.md**](docs/mcp.md) is the whole thing: setup per client (Claude
Code, Cursor, VS Code, Claude Desktop), what each tool takes, the order to call
them in, and what to check when a client will not list the server.

---

## Configuration

`flowatlas.config.json` names the repositories and how they reach each other.
`flowatlas link` writes it; you edit it when the tool cannot work something out.

```jsonc
{
  "services": [
    {
      "name": "admin-api",
      "repo": "../admin-api",
      "type": "nestjs",
      // settings keys other services use to address this one
      "baseUrlEnv": ["ADMIN_API_URL", "ADMIN_API_BASE"]
    },
    { "name": "bot", "repo": "../bot", "type": "nestjs" },
    {
      "name": "web",
      "repo": "../web",
      "type": "angular",
      // which service a browser's settings key points at
      "apiTarget": { "apiUrl": "admin-api" }
    }
  ],

  // packages whose types are one declaration, not two copies
  "sharedPackages": ["@acme/contracts"],

  "adapters": {
    "auto": true,
    // a repository base of your own, and where its classes state their table
    "db": { "localBaseClasses": [{ "name": "BaseRepository", "tableProperty": "collectionName" }] },
    // a client class of your own the reader could not follow to a request
    "frontend": { "localClientClasses": ["ApiClient"] },
    "broker": {
      "custom": [
        {
          "name": "in-house-bus",
          "channelKind": "channel",
          "producers": [
            { "receiverType": ["EventBusService"], "method": "publish",
              "channelArg": 0, "payloadArg": 1, "kind": "event" }
          ],
          "consumers": []
        }
      ]
    }
  },

  "output": ".flowatlas",
  "types": { "maxDepth": 3 }
}
```

The two keys that matter most:

**`baseUrlEnv`** is what turns a request into an edge. A service declares the
settings keys other services use to address it; when a request is rooted at one
of them, it resolves to that service's route. Without it, the setting's value is
looked for in what the repositories write down - example environment files,
those at a workspace's top for its packages, an Angular application's
`environments/` files, a compose file, `serverless.yml`, `wrangler` variables,
the code's own fallback - and its host matched to a service by name or by
`services[].hosts`, and a port of this machine to the service listening there; only the
address is kept, never a secret, and such a join is `heuristic`. A request whose
setting is given nowhere is recorded but joined to nothing.

**`sharedPackages`** is what stops one declaration looking like two. A type both
repositories import from a shared package is merged into one registry entry, so
comparing a contract compares the same thing rather than a copy against itself.
The packages of a service's own repository are read without being named here.

**`readTestDirectories`**, on a service, names directories called like tests
(`fixtures`, `e2e`, `test`, …) that hold code the application runs. Every other
such directory is left out and reported with a row, so you see what to name.

**`builtInShapes`** (default `true`) lets a repository with nothing installed
still read the packages it is written against: where `rxjs`, the NestJS
packages, `@nestjs/passport`, `@angular/core` or `@angular/common/http` do not
resolve, a few hand-written declarations stand in, and an installed package
always wins. **`packageSources`** (default `true`) reads a package that is not
installed from its source, when a repository the project reads is that package,
and **`shapes`** names `.d.ts` shape files of the project's own for the rest;
`flowatlas shapes --suggest --out <dir>` writes starters for the packages most
places need. **`settingFiles`** turns reading base addresses from the
repositories' own files off (`read: false`) or picks one environment
(`environment`), and names the cluster overlays (`overlays`) and the values
files a chart is installed with (`chartValues`) where several could be read.
Every key is in [the command reference](docs/CLI.md#configuration).

---

## Switches

What is on unless you turn it off, and what happens only when asked. The whole
list, with every check's failing switch, is [in the command
reference](docs/CLI.md#switches).

| On by default | Turned off with |
|---|---|
| registering the graph server in each repository | `init --no-mcp`, `link --no-mcp` |
| the build cache: a repository whose files have not moved is not read again | `build --no-cache` |
| the nine core tools load upfront in Claude Code | `mcp --no-always-load`, `"mcp": { "alwaysLoad": false }`; `--upfront` or `mcp.upfront` loads fewer |
| the graph server offers its `flowatlas://` resources | `mcp --no-resources`, `"mcp": { "resources": false }` |
| a session lists only the tools the project can answer | `mcp --all-tools`, `"mcp": { "tools": "all" }` |
| prompt cards, whenever the hooks are installed | `agents install --hook --no-prompt-cards` |
| hand-written shapes for packages that are not installed, and a package read from the repository that is its source | `"builtInShapes": false`, `"packageSources": false` |
| base addresses read from the repositories' own files | `"settingFiles": { "read": false }` |
| colour on a terminal | `--no-color`, `NO_COLOR` |

| Off until asked | Turned on with |
|---|---|
| each assistant's guide (a skill, a Cursor rule) | `agents install` (or `init --agents`) |
| a block in `AGENTS.md`, `CLAUDE.md`, Copilot's instructions | `agents install --instructions` |
| the Claude Code search, edit and prompt hooks; in the committed settings | `agents install --hook`; `--shared` |
| the guide for an assistant with a shell and no graph server | `agents install --terminal` |
| a skill a person starts to review a change past its callers | `agents install --review-skill` (or `init --agents --review-skill`) |
| git hooks that rebuild after a checkout, a merge or a rebase | `hook install` (or `init --git-hooks`); `--on commit` adds commits |
| rebuilding on every change; building in the background | `build --watch`; `build --background` |
| a rebuild started by a stale answer; the team's graph pulled at start | `"mcp": { "rebuild": "on-change" }`; `"mcp": { "pull": "on-start" }` |
| failing a pipeline on a finding, a check or a change | `findings --fail-on high`, `doctor --strict`, `contracts --fail-on error`, `diff --fail-on-contract-break` and its siblings |
| SARIF for code scanning | `--format sarif` on `findings`, `doctor`, `contracts`, `rules`, `dead`, `cycles`, `diff`, `check` and `spec` |
| the question log, kept on this machine | `"log": { "questions": true }` or `FLOWATLAS_LOG_QUESTIONS=1` |
| a receiver for traces while the service runs | `observe --listen` |

---

## How it works

Four steps, each independently inspectable.

**1. Read each repository.** A repository is parsed with its own TypeScript
program and walked by an extractor chosen by its kind. NestJS knows about
modules, injection, controllers, guards and interceptors; Angular knows about
components, templates, services and the router. Both produce the same shapes,
because the model knows nothing about either.

The kind picks the reader, not the frameworks. A repository may hold as many as
it likes — a Nest application with a worker declaring routes in front of it, a
bot library beside the container — and each is recognised by an adapter detected
from that repository's manifest and from the manifests of the workspace packages
it declares. A route declared by a worker is an entry point on the same terms as
one declared by a controller, and so is a procedure in a tRPC tree, a file under
a Next.js or Medusa router, and a message handler.

A repository whose dependencies are not installed is still read. The checker
resolves nothing outside it, but the source still says what it means: an import
names the package, `express()` makes an application, an annotation names a
client's type and a model class names its table. What is read that way is marked
`heuristic`, and the run says once, plainly, that the read was partial - save
an application the framework's own maker makes right there (`const app =
express()`, imported from the package itself), which is the value rather
than an account of it, so its routes are as sure as typed ones.
Looking up the directories above a file of a repository for a configuration
or a package stops at the repository, widened to the workspace that declares
it a member, or at the top of its checkout, and never reads in the home
directory or at the root of the file system; outside any checkout it stops
at what the build was asked to read. The checker resolves no import from a
`node_modules` or `@types` above the top of the checkout a service is in, so
a package installed above the repository lends it nothing.

**2. Find the leaves.** A chain of calls ends somewhere: a database, a cache, an
outgoing request, a settings key, a message published. Which one it is comes from
*the type of the receiver*, never its name, which is why a variable called
`orderRepo` whose type is local proves nothing and one called `x` whose type
comes from a database package proves everything.

An address is followed back to where it was decided, not read where it is used.
It arrives as a constructor argument, sits in a property, is reshaped by a
`replace` and a ternary, and only then reaches a template. All of that is
followed. A request made inside a shared client is attributed to the callers,
because the client knows the base and only the caller knows the path.

**3. Join them.** A request rooted at a settings key resolves to the service that
declares it, then to the route that answers it. Matching is exact on normalised
segments: a literal fills a hole, a hole never fills a literal, and where two
routes both answer, the one that spells out a segment wins — and a catch-all,
which opens the whole of the rest of the address, loses to both. A genuine tie is
refused rather than guessed. An address is an address within one application,
so where one service holds two applications serving the same path, a request
written inside one of them reaches its own, and a request from outside names both
and chooses neither. A procedure call is joined by its dotted path, in the
caller's own service or one its configuration names, and nowhere else.
Publishers meet handlers on the channel between them. Where a service is found
but its route is not, that is recorded as drift, because it is drift.

**4. Answer questions.** The joined graph is written as JSON and as SQLite. Every
query, from the terminal or from an agent, reads the database and bounds its own
answer.

### What it tells you it cannot see

The point is precision, not coverage. Anything that cannot be resolved is
recorded with a reason and a location rather than guessed at or dropped:

| Reason | What it means |
|---|---|
| `target-route-not-found` | the service is known, the route is not: real drift |
| `unknown-base-url-env` | a settings key no service claims |
| `ambiguous-route` | two routes answer equally and no order the reader could read decides |
| `route-shadowed-by-earlier` | a parameter route registered first in the same router answers every request for this one, so it never runs |
| `ambiguous-route-application` | two applications in one service serve it; deployment decides |
| `ambiguous-route-target` | the request could go to more than one service, and more than one serves it |
| `dynamic-http-url` | the address is built at run time and cannot be read |
| `api-client-base-unread` | the base a client instance is made with, or one its interceptor puts in front, was not read: requests through the interceptor keep a hole there, requests through the instance keep the path they write |
| `route-handler-unread` | a way in was found and the code behind it was not |
| `route-mount-unread` | the route was read, the prefix it is mounted under was not |
| `db-layer-unread` | a class of the project's own looks like a data layer nobody named |
| `marker-route-not-found` | an annotation points at a route that is gone |

Those are a handful of close to three hundred; the whole list, grouped by what each is
about, is in [the command reference](docs/CLI.md#the-reasons-a-row-can-carry).
`flowatlas doctor` groups them with what to do, `flowatlas stats` counts them
and `flowatlas dead` explains the routes nothing calls: the ones something
outside the project calls on purpose (a probe, a webhook, a provider's
callback, a route declared public) are folded into a line of their own, and a
route a partly read request could still reach is `likely-dead`, with that
request named.

A reader that could read nothing says so as well. A file the parser gave up on
is a `file-not-parsed` row; a service a reader opened and put nothing in the
graph from is named by `build` and refused by `doctor`; a reading that placed
some routes and not the rest says how many. The one failure this tool is built
not to have is silence that reads as a clean result.

An edge is never drawn on a guess *silently*. Some are drawn on a guess and say
so: on the demo project measured above, 104 edges were read from the code and 5
were inferred and carry `confidence: "heuristic"`. An inference is a guess with
its reasoning attached, and the field is there so you can filter on it, not so
the word can be avoided. What cannot be inferred either is recorded as
unresolved with a file, a line and a reason.

A guess also never outranks what is written. A port a framework only assumes,
one an example environment file or a file nothing is read loading offers, or
one the code writes as a fallback places a request only at a service that
serves it, and where a service is at that port firmly, every guess at it is
dropped. A base that is one of several settings is asked of the services that
may be behind it: each side of a condition nobody settles is asked alike, and
the one service that serves the request is the join, named as chosen among the
others; an `A || B` chain keeps the join its first setting gives where that
service serves the request, and asks the later settings' services in order
where it does not, a condition later in the chain being one tier of its
branches; and a setting several services claim asks each of them. Where two of
them serve it, the row names both and neither is chosen.

### When reading is not enough

Some addresses genuinely cannot be read. Annotate the call and the graph believes
you, recording the edge with `confidence: "marker"` so it is clear which edges
were told rather than found:

```ts
import { CallsService } from '@flowatlas/markers';

@CallsService('admin-api', 'POST /orders')
async submit(order: Order) {
  return this.transport.send(this.route, order);
}
```

Every edge carries how much to trust it, strongest first: `static` was read from
the code, `marker` was asserted by an annotation in the code, `declared` was
asserted by a document about code that is not here, `heuristic` was inferred —
from a name, from what the source states where the types were not installed
(other than an application the framework's own maker makes right there), or
from an assumption the edge names. A fifth word, `runtime`, is reserved for an
edge observed while the code runs, and nothing here produces it yet:
`flowatlas observe` reads trace files you already have and marks which of the
static joins real traffic went through, without drawing any edge of its own.

A join is no stronger than the weaker of its two ends. A request read in full
that reaches a route a document declared is `declared`; one that reaches a route
read off an application recognised only from an account its source gives of
it is `heuristic`; and one
joined by taking a mount every committed environment file leaves empty as empty
is `heuristic` and carries the settings it assumed.

---

## Where it stands

Working, checked against real multi-repository projects, and held to a fixture
for every shape below. Each fixture's README says what it exists to
prove, and the path is given so you can run it.

- **Routes declared by a decorator.** NestJS controllers, with modules,
  injection and the whole wrapping layer, and the address the framework prints
  at start-up: the global prefix and URI versioning, read wherever the
  repository sets them rather than only in the entry file
  (`fixtures/nest-addressing`); a decorator imported from a subpath of the
  package, or under an alias (`fixtures/nest-subpath-imports`); a token an
  alias, a configuring method or a settings library provides, and a module a
  literal condition or a function of the repository chooses
  (`fixtures/nest-followed-tokens`).
- **Routes registered by a call.** Express, Fastify, Koa and Hono, with the
  routers each route is mounted through and the middleware in front of it
  (`fixtures/express-service`, `fixtures/fastify-service`,
  `fixtures/koa-service`, `fixtures/hono-worker`); an application declared by a
  chain (`fixtures/express-chained-app`); a list of paths
  (`fixtures/express-path-array`); a mount through a published helper
  (`fixtures/koa-mount-helper`); one mount over a registry of applications that
  plugins fill (`fixtures/koa-plugin-registry`); koa-router's
  `register(path, ['get', 'post'], [...])` (`fixtures/koa-router-register`); a
  named handler handed to a
  wrapper the repository wrote (`fixtures/express-wrapped-handler`); and an
  application recognised from what the source states when the framework's types
  are not installed: one the framework's own maker makes right there - held
  by a `const`, a `let` nothing assigns again, a field only its class's
  constructor writes or a parameter whose default every caller leaves - as
  sure as a typed one, any other reading marked `heuristic`
  (`fixtures/express-not-installed`, `fixtures/express-maker-direct-and-stated`). A
  framework nobody here has heard of can be described in configuration, in the
  same schema the four shipped ones are written in (`fixtures/custom-http`).
- **Routes declared by where a file is.** A file-system router is four values —
  its root, which file names declare a route, the prefix in front and which
  segment spellings it honours — so Next.js (app router, pages router, API
  routes), Medusa, SvelteKit (`+server`, a page's `load` and form actions),
  Nuxt (its pages and Nitro's `server/api` with the verb in the file name) and
  Remix / React Router (flat routes, `app/routes.ts`, `flatRoutes()`) are rows
  of one reading (`fixtures/react-next`, `fixtures/medusa-fs-router`,
  `fixtures/sveltekit-server-routes`, `fixtures/nuxt-full-stack`,
  `fixtures/remix-flat-routes`, `fixtures/react-router-config`).
- **Strapi and Gatsby.** A Strapi application's ways in are its APIs' routes
  files - a core router as the routes Strapi builds for its content type's
  schema, custom routes with the controller action each names, their policies
  drawn as guards and their middlewares in front - the routers of the plugins
  Strapi enables, local or installed, as it mounts them (an installed one
  shipping only a bundled build read through the wrappers rollup, esbuild,
  rolldown or webpack writes), the routes an extension adds to a plugin
  and the actions or whole controllers it writes, and the routes code
  registers on Strapi's server; its port is `config/server`'s under the
  environment's override. A plugin a fresh clone has not installed, known by
  its name, its lockfile entry or the key that enables it, is one row saying
  so. A Gatsby site's functions under `src/api` are ways in at `/api/...`, a
  local or an installed plugin's too, and under the path prefix where `gatsby
  serve --prefix-paths` serves them (`fixtures/framework-routes-in-place-writes`,
  `fixtures/plugin-routes-instances-config-ports`,
  `fixtures/installed-plugins-server-routes-config-packages`,
  `fixtures/bundled-plugins-unread-dependencies-whole-controllers`,
  `fixtures/key-reads-places-webpack-plugins`).
- **GraphQL, both halves.** A field a resolver answers is a way in, read from
  NestJS and type-graphql resolvers, resolver maps and the schema; a client's
  operation (Apollo Client, urql, graphql-request, apollo-angular) joins the
  endpoint by its address and then the fields it selects, root fields and
  field resolvers alike, `static`, at the line of the selection. Selections are
  compared with the schema as a contract, and a service can be declared by its
  SDL in place of its source (`fixtures/graphql-gateway`). Through a federation
  gateway or router, each field is planned into the subgraph that resolves it,
  entity hops to the owner's reference resolver included, from a supergraph
  file or from the subgraphs `IntrospectAndCompose` names
  (`fixtures/graphql-federation`, `fixtures/graphql-federation-composed`);
  an entity interface and the `@interfaceObject` that adds to it, an argument
  a `@fromContext` fills, and a subgraph found by the port its server listens
  on are planned too, and the router's `@authenticated`, `@requiresScopes`
  and `@policy` are checks in front of the fields they guard
  (`fixtures/graphql-federation-interfaces`) - on the resolver that answers a
  field with no resolver of its own, for that field only - and an entity
  interface whose owner can say no type of it is a finding
  (`fixtures/graphql-federation-gaps`); a field using `@requires` that does not
  ask at least what the fields it requires ask is a finding, scopes compared by
  which implies which (`fixtures/graphql-requires-scopes`). An operation a
  server posts as `JSON.stringify({ query })`, with any of the usual `fetch`
  packages, joins its root fields (`fixtures/lambda-graphql-values-posted`); a
  method of a GraphQL Code Generator SDK - `getSdk`, re-exported under another
  name or reached through a barrel, the SWR hooks it writes and
  typescript-apollo-angular's services - is the operation it sends, read from
  the codegen's documents where nobody committed its output
  (`fixtures/graphql-codegen-sdk`, `fixtures/rewrite-branches-composed-sends`,
  `fixtures/locale-links-registries-sdk-grpc`); and a function handed to
  `flow`, `pipe`, `compose` or Remeda's `piped` is called wherever the
  composition is (`fixtures/interceptor-sdk-composition-grpc`).
- **Components in files of their own format.** A `.vue` or `.svelte` file's
  scripts are read by the checker as TypeScript, every position named by the
  component file at its own line, and the event bindings of its markup are the
  clicks a person makes: a function of the script, a method of the Options
  API, an action of a Pinia or Vuex store. Vue Router's routes, lazy ones
  included, and Nuxt's and SvelteKit's pages make components screens
  (`fixtures/vue-spa`, `fixtures/nuxt-full-stack`, `fixtures/svelte-components`).
  A fresh clone resolves what the framework would have generated for it:
  Nuxt's `~`, `@` and `#shared`, SvelteKit's `$lib` and `kit.alias`, Nuxt 4's
  `app/` layout, and the composables and utilities Nuxt imports for a file that
  uses them with no import line, each said once as a note
  (`fixtures/nuxt4-layout`). A Nuxt layer in the repository or its workspace -
  a directory of `layers/`, or an `extends` entry by path or workspace package,
  nested ones too - is read as part of the application: its pages, routes,
  composables and aliases, the higher layer's where two give one, said as a
  note (`fixtures/nuxt-layers`). A Nuxt module of the repository is read for
  what it adds when the application builds - the names of a directory it adds,
  the routes it serves, the pages and aliases it adds - and `dir.pages`,
  `dir.shared`, `$production` and SvelteKit's `kit.files.routes` move what is
  read where the configuration says (`fixtures/nuxt-modules`,
  `fixtures/sveltekit-routes-dir`). A child component in markup is a call of
  it - by an import, `components: {}`, `app.component(...)`, JSX, and in Nuxt
  by the path of a file of `components/`, a layer's or a module's - so a
  screen reaches what its children request, and a Nuxt page goes through its
  route middleware and its layout in the order the router runs them; a module's
  `addServerScanDir` is a server directory, and a condition of its options is
  decided where the configuration writes them (`fixtures/vue-components`,
  `fixtures/nuxt-components`). A SvelteKit page goes through its layouts and
  their loads up the route tree, `@` resets included; a component library a
  plugin installs is the library's, `defineAsyncComponent` is the child it
  loads, a plugin's `addRouteMiddleware` is a route middleware in the page's
  order, Nitro's plugins stand in front of every route, and its tasks are ways
  in that `runTask` and `scheduledTasks` reach by name
  (`fixtures/sveltekit-layouts`, `fixtures/vue-plugins`,
  `fixtures/nuxt-plugins-tasks`). A middleware `app.vue`'s setup adds is in
  every page's order and one a component adds is said; Nuxt UI and a prefix
  the application sets for PrimeVue or Nuxt UI are the libraries' names; and
  tasks a build without Nitro's tasks flag never registers are marked so
  (`fixtures/nuxt-startup-names`). A `navigateTo` or a `<NuxtLink>` joins the
  page it shows, by its address or its name, and one out of the application or
  to no page is said (`fixtures/nuxt-navigation`). A verb a helper built, aliased or re-exported is
  read as the handler it names (`fixtures/next-reexport`,
  `fixtures/next-hollow`), and a server action built by `next-safe-action` or
  `zsa` is a boundary with its callers (`fixtures/next-actions`). A TanStack
  Start server function, `createServerFn(...).handler(fn)`, is one too, with
  its verb and its middleware, and an MCP server's tools, prompts and resources
  are ways in by the names they are registered under
  (`fixtures/start-functions-mcp-tools`); an MCP client's `callTool`,
  `getPrompt` and `readResource` are requests joined to them across services,
  a name written in part or carried by a registry's records is read as far as
  the source states it, and a server function handed to a client the
  repository builds is called from that client (`fixtures/mcp-clients-registries`).
- **Pages and navigations.** A navigation is a call to the page it shows on
  every router - Vue Router's, Next's and React Router's `push`, SvelteKit's
  `goto`, Angular's `navigate`, a `redirect` and the link components - and one
  out of the application or to no page is said (`fixtures/front-end-navigations`).
  A route's path or a navigation's address a helper of the repository hands
  back is read with the call's arguments, a screen through any lazy loader,
  and a condition nothing settles is one page per branch, each a guess
  (`fixtures/front-end-route-helpers`). A route table written over a list, or
  read off a registry of the repository's own - kept in a module's `Map` or
  list, a class's static or instance field wherever a module adds to it, a
  store handed in, or the object a factory makes, read per instance, and
  reached through an import, a parameter, a component's props or another
  class's field - places one page per entry it reads, whether the entries are
  handed back whole, filtered, mapped, flat-mapped, reduced or as
  `Object.entries` pairs whose key spells the path, step after step and in
  the caller's own view of them. A store an adding function writes under a
  key (`this.pages[name] = entry`, `map.set(path, Screen)`, an object written
  per call from its parameters) keeps each entry under the key its call
  hands; a step may take a pair's entry or a list's item apart with a
  pattern, nested and with defaults; a route or a link written straight over
  `Object.keys(...)` is one per key; and a list's items, put together by a
  spread, a `concat` or a `map` too, keep their places. A receiver that may
  hold several instances is read as each, and the entries not read are
  counted at the route in a `route-entries-unread` row saying why; Angular's guards and resolvers are
  drawn from the screen in the order the router runs them; and an address
  written without the locale prefix a middleware or next-intl puts in front
  lands on the page under it, said as a note (`fixtures/front-end-route-branches`,
  `fixtures/registry-stores-address-props-vite`,
  `fixtures/registry-reach-views-handed-links`,
  `fixtures/registry-fields-caller-views`,
  `fixtures/caller-steps-handed-instances`,
  `fixtures/composed-steps-props-factories`, `fixtures/pair-keys-instances`,
  `fixtures/keyed-stores-pair-patterns`,
  `fixtures/key-reads-places-webpack-plugins`).
  A link component of the application's own is read through to the link it
  renders, the address each use hands it included, and a prop of any name it
  puts after a segment written out whole is an address under that segment,
  or a query to that segment's page where a use hands one
  (`fixtures/locale-links-registries-sdk-grpc`,
  `fixtures/composed-steps-props-factories`).
- **Procedures.** A tRPC tree is read on the server as one way in per procedure,
  addressed by the dotted path its callers write, with the guards inherited
  through the procedure it was built from (`fixtures/trpc-router`); a tree or a
  procedure declared where nothing serves or names it is said
  (`fixtures/next-workspace-api`); and the
  client's `trpc.orders.list.useQuery(…)` is a request joined to it
  (`fixtures/trpc-join`). An oRPC router is read by the same walk: a plain
  object or `os.router(…)` with the guards it installs, a contract-first
  `implement(contract)` with its input, output, errors and route read off the
  contract, and, under an `OpenAPIHandler`, each procedure's REST route too. A
  client's `client.orders.list(input)` or `orpc.orders.list.queryOptions(…)`
  joins it in the service its link's URL names (`fixtures/orpc-next`,
  `fixtures/orpc-contract`). A server's own oRPC or tRPC client - a NestJS
  provider's, a worker's - is read the same way: each call is a request
  between services, joined to the procedure of the service its link's setting
  or host names, and tRPC's `links: [...]` chains are read in a browser too
  (`fixtures/rpc-server-to-server`). `contracts` compares what each call hands
  and reads back with the procedure's declared input and answer, as it compares
  a request body; a tRPC link's path is checked against where the tree is
  mounted; a client built in a DI factory and injected by its token is followed
  to the client; and an Angular application's clients are read by the same
  reader (`fixtures/rpc-contracts`). A plain request to a procedure's REST route
  is compared with the input the route assembles from its path, query,
  headers and body - a query built in code (`URLSearchParams`, `HttpParams`,
  a wrapper's own, keys held in constants, an address joined with `+`) read as
  one written out, and the headers a detailed input declares compared from its
  end, with the ones a client's interceptors and hooks add, in a browser or on
  a server - and its answer with the
  procedure's output, a detailed answer's headers with the ones its caller
  reads off it; a client typed from an
  `AppRouter` a workspace package exports is compared through it, and joins the
  service that mounts the tree; Fastify's and Hono's tRPC mounts are read; and a
  client a module's `forRoot` / `forRootAsync` builds is followed to its address
  (`fixtures/rpc-shared-types`).
- **gRPC.** Each method a server implements is a way in keyed
  `grpc:<package>.<Service>/<Method>`, named by the repository's `.proto`
  files wherever they are kept: `addService` with a loaded contract, generated
  code or a generated name nobody committed, and a NestJS controller's
  `@GrpcMethod`. A client's calls - generated, loaded, promisified, injected or
  NestJS's `getService` - join the service their address names, and a service
  written in another language is declared by its contract; a plain JavaScript
  server is read too (`fixtures/grpc-shared-contract`,
  `fixtures/nest-grpc-services`). A contract's messages are the payload of
  every method, so `contracts` compares what a call writes and reads back with
  them, under the field names the loader's `keepCase` chooses; the health and
  reflection services a package hands a server are drawn; and a method the
  contract declares that nothing implements, a member it does not declare and a
  handler reading a field its message lacks are findings
  (`fixtures/grpc-contract-messages`, `fixtures/interceptor-sdk-composition-grpc`,
  `fixtures/locale-links-registries-sdk-grpc`).
- **Applications.** Two applications in one service — a NestJS API and a worker,
  or a second Next.js application under `examples/` — serving the same path are
  two entries, and a request written inside one reaches its own
  (`fixtures/nest-two-applications`, `fixtures/next-nested-apps`,
  `fixtures/next-caller-application`).
- **Monorepos.** A service is an application together with the workspace
  packages it declares at run time — not a member's devDependencies — and each
  package is compiled with its own path aliases (`fixtures/next-monorepo`,
  `fixtures/nest-dev-sibling`, `fixtures/workspace-package-paths`). Detection
  reads the workspace, not the leaf manifest (`fixtures/workspace-leaf`), and a
  framework a service has only through a member is named on `build`'s
  `at arm's length` line (`fixtures/next-sibling-nest-types`). `init` proposes
  one service per application in a workspace. A FastAPI service is found by its
  `pyproject.toml`, `requirements.txt`, `Pipfile` or `setup.cfg`, and a Python
  project nothing here reads is named with the way to join it by its OpenAPI
  document (`fixtures/python-setup`). A workspace that keeps one
  manifest for everything - applications under `apps/` and libraries under
  `libs/` with none of their own, as a Nest CLI, Nx or Angular workspace does -
  is linked one application at a time (`flowatlas link apps/orders`), built with
  the root's manifest and the libraries its code imports through the tsconfig's
  `paths` (`fixtures/workspace-one-manifest`). A front end that declares its
  API's workspace package only to import its types does not take the API's
  ways in as its own (`fixtures/service-package-types`), and the environment
  and compose files at a workspace's top give its packages the settings their
  own files do not (`fixtures/workspace-env-greedy-sides`).
- **Data layers** for TypeORM, Prisma, Drizzle, Mongoose, Sequelize (including
  models declared with decorators), Kysely, Knex, node-postgres and MongoDB, and
  a repository base named in the configuration (`fixtures/nest-typeorm`,
  `fixtures/nest-prisma`, `fixtures/nest-drizzle`, `fixtures/nest-mongoose`,
  `fixtures/nest-sequelize`, `fixtures/nest-sequelize-typescript`,
  `fixtures/nest-kysely`, `fixtures/nest-knex`, `fixtures/nest-pg`). Where the
  table is named in the call — `from(users)`, `knex('orders')`,
  `selectFrom('asset')`, `@Table({ tableName })` — it is read from there, and a
  table assembled at run time is reported rather than guessed at. A query in a
  module of exported functions is read like one in a class
  (`fixtures/fn-data-layer`). Without `node_modules` the data layer is read from
  what the source states, at `heuristic` (`fixtures/db-not-installed`). A
  workspace package that re-exports a library's client needs nothing
  (`fixtures/nest-prisma-wrapper`); one that wraps it in classes of its own is
  named in the rows it produces until you name it in the configuration
  (`fixtures/nest-workspace-wrapper`). A Prisma client that was never generated
  is followed through the import that binds it, and a model is mapped to its
  table by the schema's `@@map` (`fixtures/prisma-not-generated`), imported by
  the path the tsconfig's `baseUrl` or `paths` place it at too
  (`fixtures/nest-prisma-base-url`). Knex reached
  through an ORM manager's `getKnex()` is read as knex
  (`fixtures/nest-mikro-orm-knex`), and so is the SQL handed to `knex.raw`
  (`fixtures/nest-knex-raw`) or, when written out whole, to TypeORM's `query`
  (`fixtures/loops-worth-fixing`). A MongoDB collection is read where the driver's
  chain names it, `db.collection('orders').find()`, and a repository base of
  your own reads the table each subclass states in a property you name
  (`fixtures/nest-mongo-tables`). Redis and cache-manager, outgoing requests and
  settings keys are leaves too.
- **Channels** for Kafka, RabbitMQ, NATS, MQTT, NestJS TCP, BullMQ and Redis pub/sub — both clients, and
  every spelling of a subscribe verb, `pSubscribe` and `sSubscribe` among them
  (`fixtures/nest-kafka`, `fixtures/nest-rabbitmq`, `fixtures/nest-bullmq`,
  `fixtures/nest-redis-pubsub`, `fixtures/nest-redis-v4`); a Redis pattern
  subscription, and a NestJS handler on the Redis transport with `wildcards`
  on, joins every channel its glob selects (`fixtures/redis-patterns`). Events emitted in
  one process (`@nestjs/event-emitter`, `eventemitter2`) are each service's
  own channels, and with the emitter's `wildcard` on, `@OnEvent('order.*')`
  is joined to every event it selects (`fixtures/nest-event-emitter`); a
  listener marked by a decorator of the repository's own that applies
  `@OnEvent`, and an event name a helper of its own computes, are read too
  (`fixtures/own-decorator-listeners`). A NestJS client or
  handler is read under the transport it is registered with - TCP, the
  framework's default, where none is written, its message patterns drawn as
  channels and never as Kafka topics (`fixtures/nest-tcp`) - and a NATS
  `orders.*` or `orders.>`, or an MQTT `orders/+/created` or `orders/#`, joins
  every subject or topic it hears, a queue group or shared subscription kept on
  its consumer (`fixtures/nest-nats`, `fixtures/nest-mqtt`). A native Kafka
  producer and consumer are read too, and a consumer subscribed by a regular
  expression joins every topic it selects, each branch of a choice on the
  topic in its handler drawn on the topics it chooses (`fixtures/kafka-regex`).
  A worker written on the client alone, with no web framework - a `kafkajs`
  consumer group, an `amqplib` queue consumer, a NATS or MQTT subscriber, a
  BullMQ worker - is its own type, `worker`, read for its publishes and its
  subscriptions, which are its ways in; `sendToQueue` and `consume` on a plain
  `amqplib` channel are joined by the queue's name, and a consumer of a queue
  to what each `bindQueue(queue, exchange, key)` routes to it
  (`fixtures/plain-workers`). A RabbitMQ
  binding's key is read by its exchange's type: a pattern scoped to the
  exchange on a topic exchange, every publish to it on a fanout one, a name on
  a direct one (`fixtures/rabbit-topics`); a binding written in one service
  feeds the queue's consumer in another, and an exchange's type declared in
  one service is read in every other (`fixtures/rabbit-services`). A queue a service
  runs through a layer of its own is read where each caller names it: the
  broker's call is followed out through the layer's parameters and the queue
  its instance was built with, to the decorator that asked the container for
  that instance and the provider that built it, and a job named after its
  handler's class (`SendMailJob.name`) is that job at both ends
  (`fixtures/nest-queue-wrapper`). So is a BullMQ queue a base class keeps
  from what each class extending it hands `super(...)`, one a field is set to
  where it is declared or another module writes once, the job records a layer
  builds, plans and splits, followed out to the callers that decide them, a
  flow's tree of jobs, and a worker's processor, handed in by each subclass or
  written at its construction with the calls it makes; a job named off an
  error a `catch` is handed is read from what the `try` block throws
  (`fixtures/job-queue-layers`, `fixtures/job-flows-from-callers`,
  `fixtures/job-batches-planned-by-a-layer`,
  `fixtures/declared-queues-and-handed-paths`,
  `fixtures/choices-carried-and-errors-caught`,
  `fixtures/shared-queues-and-resource-grants`). A queue kept in a field is
  followed however the field is reached and written: through what stands for
  its class under `any` or an alias, by a key (`this['queue']`), by
  `Object.assign` inside or outside the class or over a parameter typed as
  nothing that callers hand an instance, by each class extending it and
  each `super(...)` its options are handed down, and through a name that may
  stand for either of two classes, each field's channels named
  (`fixtures/aliased-fields-workspace-domains-table-grants`,
  `fixtures/alias-reads-keyed-fields-dotted-workspaces`,
  `fixtures/assigned-fields-either-class-unset-context`,
  `fixtures/untyped-callers-framework-held-outside-writes`). socket.io is read
  from both ends under the namespace each end is on, whether a gateway declares
  it or the server opens it with `io.of('/live')` (`fixtures/socket-channels`,
  `fixtures/socket-namespaces`), and in a React application too: a socket kept
  in a field or a variable and opened later with `io(`${base}/live`)`, with
  `socket.io-client` not installed, its events read at each caller of the
  class's own `on(event, cb)` helper, at a module's top (`<file>:top`) and in
  every member of every class, a class component's constructor included, a
  class named where it is held as the broker reader names it, and one opened
  through a factory of the repository's own, `openAuthedSocket('/alerts')`
  returning `io(`${base}${namespace}`)`, on the namespace its caller hands it
  (`fixtures/browser-socket-field`); the same in a Svelte, SvelteKit, Vue or
  plain browser application, a component's script included, a socket opened
  with its options alone (`io({ path })`) on the root namespace and each call
  of a chain (`socket.on(a, f).on(b, g)`) on the socket it starts from; and a
  server's `serverSideEmit` to the other servers of its cluster joins the `on`
  of their server (`fixtures/sveltekit-browser-socket`). An in-house bus is described in configuration,
  with locators for a name written as an option or stated once on a class, and a
  payload path for a message inside an envelope (`fixtures/object-channels`,
  `fixtures/fn-broker`). A publish is read wherever it is written, and a channel
  template whose varying part is a closed set of strings is folded into the
  channels it reaches (`fixtures/folded-channels`). The reply to a
  request-reply message is compared with what the handler returns, the way an
  HTTP response is (`fixtures/multi-repo-contracts`).
- **Browsers.** Angular templates, services and the router, lazy routes
  included (`fixtures/angular-basic`, `fixtures/angular-lazy-routes`); React
  components and hooks; requests made through the platform's `fetch`, `axios`,
  a pass-through wrapper, a base whose resource a subclass decides, or a client
  class the project wrote itself, recognised by following its verbs to the
  network or named in the configuration (`fixtures/angular-client-wrapper`,
  `fixtures/react-local-client`, `fixtures/react-client-base`). A request
  through a client instance (`axios.create`, `ofetch.create`, `ky.create`) or
  an Angular interceptor carries the base it puts in front, so it joins the
  service at that base (`fixtures/client-instance-base`); so does one whose
  base an axios interceptor, an ofetch `onRequest` hook or a ky
  `beforeRequest` hook sets, and a server's request to a host a configured
  service is reached at joins that service (`fixtures/client-interceptor-base`).
  An interceptor that rewrites the address - a host written in front, a prefix
  chosen by a test of the address - is applied to the requests whose address
  passes the test, and one that cannot be read leaves a hole in front of each
  request rather than a join by its path alone (`fixtures/angular-interceptor-host`,
  `fixtures/rewrite-branches-composed-sends`,
  `fixtures/interceptor-sdk-composition-grpc`). `XMLHttpRequest` is read as
  `fetch` is and sent wherever its receiver goes, and a request on a receiver
  the compiler knows nothing of is read by what each caller hands it, each
  caller's base its own (`fixtures/handed-receivers`,
  `fixtures/receivers-handed-on`). Instances with different bases are followed
  out along the calls the address came out through - held in a parameter, a
  field the constructor fills, a member of an object handed in, or a field
  whose type names the client - to each caller that hands one, a request in a
  method of the receiver's own class placed at the callers of that method;
  in plain JavaScript a method called on a receiver typed as nothing is found
  by what the receiver may hold, through a member of an object, a function's
  answer or an element of a list too; and a request in a method only a
  framework calls - a component's lifecycle method, a custom element's
  `connectedCallback` - is placed where each instance is handed to what
  registers it. An instance the framework makes is read as the one it is: an
  element with a component as its tag is that component's instance, its
  attributes the props - a component wrapped in `memo` or `forwardRef`
  included, a prop handed through a spread of a rest, the whole props or an
  object written in place followed - and a class a NestJS module lists as a
  provider is the instance the injector makes, handed what the module
  provides (`useValue`, `useClass`, `useFactory`, `useExisting`,
  `@Dependencies`), in core's search for a method's calls too. A local
  client's base written on its instances outside the class is its base
  (`fixtures/ports-kept-receivers-in-fields`,
  `fixtures/typed-held-clients-callers-out`,
  `fixtures/untyped-callers-framework-held-outside-writes`,
  `fixtures/framework-made-receiver-parts`,
  `fixtures/wrapped-spread-providers-tops`). A call both halves of a full-stack
  application read is drawn on the side it runs on, by its file's name or
  directive or by what reaches it, and on both, paired, where both do
  (`fixtures/workspace-env-greedy-sides`, `fixtures/settings-chains-paired-calls`).
  A base read through a chain of settings, a condition nobody settles - one
  later in a chain read as one tier of its branches - or a setting several
  services claim is asked of each service its settings may name, the one
  serving the request the join (`fixtures/settings-branches-helpers`,
  `fixtures/branch-settings-offered-ports`,
  `fixtures/chain-candidates-written-fallback`,
  `fixtures/claimants-nested-chain-env-port`,
  `fixtures/chain-condition-tier-container-env`). A browser holding a stream
  open is a request like any other (`fixtures/sse-stream`).
- **Where a server listens.** A request to `localhost:<port>` joins the
  service whose server listens there, as its code (`app.listen(3001)`, Hono's
  `serve({ port })`, NestJS's bootstrap) or its framework's configuration
  (`devServer.port`, `next dev -p`) says, and a hook written on one call
  (`useFetch(url, { onRequest })`) is that call's (`fixtures/listen-port-joins`).
  A port or a host a caller hands (`health(3000)`, `health(4000)`) is one
  request per caller, each joined where it lands, and a number a module or a
  class keeps (`static port = 4700`) is read in a port's place; a number a
  caller hands glued to a host with no colon (`` `http://localhost${port}` ``
  handed 4600) is read as spelled, `localhost4600`, said to be no port and,
  after `localhost` or an address of numbers, joined to no route - an address
  written out whole as `localhost4600` is a host of that name like any other
  (`fixtures/ports-handed-by-callers`,
  `fixtures/ports-kept-receivers-in-fields`). The port is read wherever it is
  decided: a Vite, SvelteKit, Astro or Angular dev server's configuration and
  scripts, a port handed to the function that starts the server
  (`start(3001)`), a settings object, `registerAs` or convict default, a
  setting the service's example environment file fills, and a compose or
  `docker run` mapping, reconciled with the code so `localhost:3001` and
  `orders:3000` are one service, each edge saying its side
  (`fixtures/port-sources-joins`). A full-stack framework's own server listens
  on its documented port where nothing writes one - Next, Nuxt, Nitro, Remix
  and React Router on 3000, the ones run through Vite's dev server on 5173,
  Astro on 4321, Gatsby's `develop` and `serve` on 8000 and 9000, Strapi on
  1337 and `fastify start` on 3000 - and where its command, its `-p`,
  `FASTIFY_PORT` or `--config` file, Strapi's `config/server`, or the
  environment file `dotenv`, NestJS's `ConfigModule`, `--env-file` or Bun
  loads sets the port, there, several loaded files taken in each loader's own
  order (Bun's by the mode and `--env-file` of the command running it,
  however its environment gives the mode - written before it, exported
  earlier, after `cross-env` or `env`, handed down by a script running
  another, a Dockerfile's `ENV` or a compose service's `environment` - with
  `bunfig.toml`'s `env = false` read, a server `Bun.serve` starts included,
  and a server several scripts start in different modes heard at each); a
  port kept in a configuration a setter merges, changed in place
  (`Object.assign(config, ...)`, `config.server.port = 4000`), read per
  instance, handed in by each caller or written as `PORT ?? 3000` is read too.
  A port only assumed, offered by an example file or by a committed file
  nothing is read loading, or written as a fallback is a guess: it places a
  request only at a service that serves it, and is dropped where a service is
  at that port firmly (`fixtures/framework-ports-chains`,
  `fixtures/assumed-port-requests`, `fixtures/env-file-ports`,
  `fixtures/held-config-ports`, `fixtures/registry-stores-address-props-vite`,
  `fixtures/claimants-nested-chain-env-port`,
  `fixtures/env-order-framework-ports`,
  `fixtures/framework-routes-in-place-writes`,
  `fixtures/unloaded-env-image-environment`,
  `fixtures/bun-env-modes-cdk-workspace-lockfile`,
  `fixtures/script-modes-workspace-make-fields`). A container's environment is
  its image's Dockerfile - where a `docker build -t`, a compose `build:` or a
  Skaffold artifact builds it - under its `env_file`s and its `environment`; a
  compose file is filled from the `.env` beside it, the files `--env-file` or
  `COMPOSE_ENV_FILES` name and what the shell running the command exports,
  an `environment:` entry written with no value taking what those give the
  name, with the files it `include:`s - resolved from the including
  project's directory, as compose resolves them - and the services it
  `extends:` read with it. A script or a Makefile that exports a port before
  it starts a server places the server there: a Makefile's own `export`s,
  `.EXPORT_ALL_VARIABLES`, the `*.mk` files it includes and a target's
  variables, handed to the targets it builds; `env X=v` and `cross-env`; a
  program of the project's own it runs - a `package.json` `bin`, a shell
  script, a package script - read where its file listens; and another
  package's script it runs through `pnpm --filter`, `npm -w`, `yarn
  workspace` or `bun --filter`. A cluster workload's pods take the config
  maps it names over its image, a `Secret` by its names only, its values
  never read or kept, a port only it gives naming the Secret, key and
  manifest. An image nothing of the project builds is a row rather than a
  fetch (`fixtures/chain-condition-tier-container-env`,
  `fixtures/unloaded-env-image-environment`, `fixtures/compose-include-shell-env`,
  `fixtures/container-script-environment`, `fixtures/script-modes-workspace-make-fields`). A
  request a server's proxy forwards joins where it is forwarded: Vite's
  `server.proxy`, an Angular dev server's proxy configuration, Nuxt's
  `devProxy` and route rules, Next's `rewrites()` and Create React App's
  `"proxy"` (`fixtures/dev-proxy-joins`). A cluster's `Service` routing
  `orders:80` to its pods' port, `docker run` in a Makefile or script, a
  workspace tool's serve target and a NestJS `ConfigType` settings object say
  where a service listens too, and a request on a network to a port only the
  machine or the pods have is a finding (`fixtures/cluster-port-joins`). A
  chart is rendered with its values and the values its install command gives,
  a kustomization is built over its bases with its patches (the overlay the
  environment names), and a request to a public host an `Ingress` or an
  `HTTPRoute` routes joins the service behind it at the rewritten path, as a
  request to a node port or a `kubectl port-forward` does
  (`fixtures/cluster-route-joins`); a proxy key written as a pattern, a
  `router`, a target read from a setting, a proxy forwarding to another proxy
  and a Next server's own requests with no host are followed too
  (`fixtures/proxy-chain-joins`). A `helmfile`, a chart's dependencies, a
  kustomization's charts, generated config maps and replacements, an
  `Ingress` rule with no host and the install commands of GitHub workflows and
  GitLab jobs are read (`fixtures/cluster-install-joins`), and a Next or Nitro
  server's own `fetch('/api/x')` is a finding where it will not work, while
  Nitro's `$fetch` joins its own route in process
  (`fixtures/own-origin-requests`). A kustomization's transformers,
  generators, configurations and name references, a helmfile's sub-helmfiles,
  release templates and `--include-needs`, and a chart's packed dependencies
  and `import-values` are read as the tools that install them read them, and
  what those tools fetch or run when they do is a row saying so
  (`fixtures/cluster-transformer-joins`, `fixtures/cluster-templating-needs`).
- **Plain pages.** A directory with no manifest that holds a page and the
  scripts it loads, and nothing that builds them, is a front end of the type
  `browser`, which `init` and `link` offer. Its classic scripts share their
  globals; an object's methods, a prototype's members, a getter or a setter,
  what a wrapper run at once hands to `window` or `module.exports`, the
  wrapper itself, the top of a script that writes a call outside all of them,
  or only `new`s a constructor or builds a handler nothing keeps
  (`boot.js:top`), and a handler the page runs once it has loaded
  (`DOMContentLoaded`, `load`, `pageshow`, `readystatechange`, jQuery's
  `$(fn)` and jQuery 1's `$(window).load(fn)`) are functions of their own,
  the requests written in them drawn from them and joined where the page
  calls them, a `new` drawn to the constructor it runs. jQuery's `$.ajax` and its kin, superagent, ky, unfetch and axios
  are the installed client where a script tag loads them, a CommonJS script
  requires them, a comment declares them or the ESLint configuration lists
  them as globals for that script - through its `extends`, a shareable
  configuration or a plugin's configuration installed in the repository,
  however the plugin builds it (spread, `Object.assign`, written after it,
  by a function, through `module.exports`), and the modules or members of a
  module a flat configuration takes in, each under the files it is named
  for; called with none of these, directly or through a wrapper's parameter,
  an `api-client-global-undeclared` row says so, naming what the linter
  configuration names and could not follow. What jQuery's `data` and
  superagent's `.send` hand a `GET` is its query
  (`fixtures/browser-gateway-address`, `fixtures/script-members`,
  `fixtures/script-wrappers`, `fixtures/script-ready-handlers`,
  `fixtures/script-load-events`, `fixtures/script-tops-plugin-configs`,
  `fixtures/script-tops-built-configs`, `fixtures/wrapped-spread-providers-tops`).
- **Bots.** Telegraf, both the decorator style and the imperative one, and a
  table of handlers the project keeps itself (`fixtures/nest-telegraf`,
  `fixtures/bot-registry`).
- **Documents.** A service whose source you do not have is declared by an
  OpenAPI or AsyncAPI document, and joins and compares like any other end at
  `declared` confidence (`fixtures/multi-repo-declared`,
  `fixtures/multi-repo-asyncapi`).
- **Serverless on AWS, wired in Terraform.** Lambda functions and the API
  Gateway routes in front of them are read from the `.tf` files that deploy
  them, through local modules and the public ones that ship described, with
  each function named by what it is deployed as (`fixtures/lambda-terraform-rest`,
  `fixtures/lambda-terraform-modules`, `fixtures/multi-repo-lambda`,
  `fixtures/lambda-wrapped-handlers`). A Step Functions state machine is a way
  in whose states are its steps, read from `*.asl.json` or from however the
  Terraform writes its definition (`fixtures/stepfunctions-asl-files`,
  `fixtures/stepfunctions-terraform`, `fixtures/multi-repo-stepfunctions`).
  Publishing through the SDK to EventBridge, SQS and SNS meets the rule,
  subscription or mapping the deployment declares, and a queue named by
  `process.env` is completed from the function's environment block
  (`fixtures/aws-sdk-publishers`, `fixtures/aws-sdk-not-installed`,
  `fixtures/eventbridge-terraform`, `fixtures/sqs-sns-terraform`,
  `fixtures/multi-repo-events`). Code that starts a workflow or invokes a
  function by its deployed name is joined to it, whether it calls the SDK or a
  helper of the project's own, read or described - one that records what to
  start in one call and starts it by id in the next as well - so a route leads
  into the workflow it starts (`fixtures/start-workflow-sdk`,
  `fixtures/start-workflow-helper`, `fixtures/start-workflow-by-record`).
- **Serverless on AWS, declared with the Serverless Framework, the CDK, SAM or
  CloudFormation.** A `serverless.yml` (or `.yaml`, `.json`, `.ts`, `.js`), a
  CDK app in TypeScript, an AWS SAM `template.yaml` and a plain CloudFormation
  template under any name are read into the same functions, routes,
  subscribers, streams and workflows the Terraform reader gives - one
  deployment written all five ways reads as one graph
  (`fixtures/terraform-orders`, `fixtures/serverless-orders`,
  `fixtures/cdk-orders`, `fixtures/sam-orders`,
  `fixtures/cloudformation-orders`), and a stack's `Fn::ImportValue` of
  another stack's export in the same repository is what that export names
  (`fixtures/cloudformation-shapes`). The framework's variables are
  resolved where the files settle them; the CDK app is followed from the entry
  `cdk.json` names, through its constructs, helpers, loops and conditions,
  without being run or installed, a context value no file sets read as one
  `cdk deploy -c` may give rather than as nothing
  (`fixtures/assigned-fields-either-class-unset-context`); a SAM template is read with its parameters
  from `samconfig.toml`, its conditions, `Globals`, loops and nested
  applications. A queue or a function the platform names when it is deployed
  is named by its declaration, so everything in the deployment that points at
  it joins (`fixtures/serverless-shapes`, `fixtures/cdk-shapes`,
  `fixtures/sam-shapes`). What one repository exports as an output and
  another imports - an API's id or root, a queue's ARN, an API's URL - is
  joined on the export's name: routes hung from another repository's API get
  its full path and are reached at its address, and an imported queue is the
  producer's queue (`fixtures/multi-repo-exports`). A `serverless-compose.yml`
  is read as one deployment of the services it lists, its params and
  `${service.Output}` references included (`fixtures/serverless-compose`).
  A parameter of the account one deployment writes and another reads by name
  is joined the same way, Terraform's included; a CDK app's stacks read what
  each other export as the value itself; a template's parameter file is read;
  and a mapping or a destination whose import does not say what it reads is
  read as each thing it may be until the publisher says which
  (`fixtures/multi-repo-parameters`). A template deployed by sceptre or rain
  is read with the values and the stack name its stack configuration or
  command gives, a parameter file in YAML is read, a rule's target or a
  subscription's endpoint of an import is read as what the publisher says it
  is, and a name built of several imports is written once every part is joined
  (`fixtures/multi-repo-shared-values`). The CDK and Terraform read such names
  too, Terraform over another configuration's state outputs as well; a
  sceptre stack is read with its groups' parameters, its Jinja rendered from
  the pipeline that launches it and its stack outputs joined; rain is read
  from pipelines and scripts (`fixtures/multi-repo-deploy-values`). A
  mapping's failure destination is read wherever it is written -
  CloudFormation, SAM, Serverless and the CDK's `onFailure` - even when both
  ends are imports; sceptre's Jinja statements, filters and other resolvers are
  run where the files decide them, and Terraform's `%{ if }` / `%{ for }`
  directives around an import are read part by part, every way a condition
  nothing decides goes (`fixtures/multi-repo-failure-values`).
  Every reader records where API Gateway serves an API's routes - its region's
  gateway host, under each stage a parameter, a workspace or the command may
  choose, and the custom domain a mapping puts it under, one a Terraform
  workspace names read for every workspace (`**.api.example.com`, a name with
  dots in it included) - so a request written
  out as `https://<id>.execute-api.<region>.amazonaws.com/<stage>/<path>`
  joins the one API served there (`fixtures/browser-gateway-address`,
  `fixtures/gateway-served-everywhere`,
  `fixtures/gateway-served-at-deploy-choices`,
  `fixtures/declared-queues-and-handed-paths`,
  `fixtures/alias-reads-keyed-fields-dotted-workspaces`); a greedy `{proxy+}` is a
  catch-all (`fixtures/workspace-env-greedy-sides`). A send whose address only the
  running code decides is drawn, as a guess, to each queue, topic, bus, table,
  stream or bucket its function is granted by name - a SAM policy template,
  an IAM role or policy, a service file's role statements, a Terraform role's
  policies, a CDK grant, a role handed to a function, and the grant the CDK
  writes into a resource's own policy for an imported role of another account
  or one that asks for it (`addGrantsToResources`) - a table's and a stream's
  as the `aws-cdk-lib` version the repository, or the workspace that declares
  it a member, pins decides, a bus's only for a role that asks, from the
  version that writes it - while a grant on `*` draws nothing and says so,
  and a version left open or a statement id not read leaves the grant unread,
  saying why (`fixtures/bun-env-modes-cdk-workspace-lockfile`,
  `fixtures/sam-policy-grants`,
  `fixtures/serverless-iam-grants`, `fixtures/terraform-role-grants`,
  `fixtures/cdk-grants`, `fixtures/cdk-imported-role-grants`,
  `fixtures/shared-queues-and-resource-grants`,
  `fixtures/aliased-fields-workspace-domains-table-grants`). A table written through a
  repository base class is the one each class extending it names
  (`fixtures/sam-repository-tables`).
- **Guards.** Everything in front of a way in is a node and an ordered
  `guarded_by` edge — NestJS guards, interceptors and pipes, call-registered
  middleware, a procedure's `.use(…)`, a file-system router's declarative list —
  and four checks report a route whose gate is missing, bypassed, a catch-all,
  or silently stripping a field (`fixtures/nest-guards`). A NestJS route says
  which guard covers it and from where - app-wide, a module, its controller or
  itself - and which opt-out decorator switches one off
  (`fixtures/nest-route-access`).
- **What a way in can fail with.** A NestJS route lists the exceptions its
  handler and the code it calls throw, a guard's refusal and the framework's
  pipes, each with the status it is answered with (`fixtures/nest-failures`):
  a validation 400 only where a class is validated, a domain error's own
  status where an exception filter reads it, a guard's 403 only where it can
  say no, and every status that is only a default marked assumed
  (`fixtures/nest-fails-accurate`); and what an interceptor's `catchError`
  makes of an error on its way out: another exception, the same one, or a
  value that means the request does not fail (`fixtures/nest-fails-intercepted`).
  A loop that runs a query, request or publish once per item is one
  `query-in-loop` row naming everything it reaches, ranked by how many ways in
  reach it; loops bounded on purpose (chunks, pages, cursors, retries, literal
  lists, batch calls, migrations) are set aside and counted, and per-item
  writes and sends are notes (`fixtures/loops-worth-fixing`). Calls side by
  side are marked, and every step carries
  the lines it logs as templates, never values (`fixtures/nest-query-loop`,
  `fixtures/nest-jobs-logs`).
- **Reading with nothing installed.** Built-in declaration shapes stand in for
  the NestJS, passport, Angular and rxjs packages a fresh clone lacks, and a
  base address no `baseUrlEnv` claims is read from the repository's own files
  (`fixtures/multi-repo-base-urls`). What still cannot be followed is grouped
  by cause and package, so the one package to install is named
  (`fixtures/cant-follow`). An internal package nobody installed is read from
  its source when a repository of the project is that package, and from a
  shape file the project lists under `shapes` when none is;
  `flowatlas shapes --suggest` says which to write and with which names
  (`fixtures/uninstalled-internal-packages`).
- **Your own extraction patterns.** An in-house bus, HTTP client or data kit is
  described once in a YAML file of code patterns -
  `$BUS.emit({ topic: $CHANNEL, data: $PAYLOAD })` on a `ShopBus` publishes to
  `$CHANNEL` - with tests beside each rule. `flowatlas patterns test` runs
  them by the build's own reader, `explain` shows a near miss part by part, and
  `suggest` writes starters from the places the reader could not follow; the
  build compiles each rule into the descriptions it already reads
  (`fixtures/house-patterns`).
- **Comparing** what each side of a boundary declares, field by field, with the
  rules of the JSON wire applied so a date meeting a string is not a finding
  (`fixtures/multi-repo-contracts`).
- **Types of message, and the fields each side reads.** A consumer's choice of
  a message type is read wherever it is made: a `switch` and its `default`, an
  `if` chain and its `else`, a caller's branch, a parameter's declared type, a
  table of handlers picked by a key or a prefix, a dispatch handed a message
  parsed from text and held in a cast (`fixtures/space-message-types`,
  `fixtures/handler-table-dispatch`, `fixtures/pilot-left-open`). The fields
  each handler reads are recorded under the types it is chosen for, with
  whether it checks first that a field is there; the fields of an answer each
  browser client reads are followed into templates and props, an Angular
  template's checks counted, and an interceptor's envelope or a serializer's
  excluded fields put between the route and the client
  (`fixtures/fields-read-and-sent`, `fixtures/answer-fields-read`,
  `fixtures/findings-that-agree`). Where a type's name is written only where
  it is sent, "no code selects it" is settled rather than unsure
  (`fixtures/answers-that-settle`).
- **Findings.** What looks broken between the services first, each kind gated
  on its evidence and carrying its precision, a candidate whose evidence does
  not hold counted under `heldBack` with why: missing routes, fields never
  sent or never returned, types never published, the open write among
  guarded ones, settings not set or likely renamed, routes an earlier one
  shadows, stream events, bot buttons, statuses and CORS
  (`fixtures/findings-between-services`, `fixtures/boundary-mismatches`,
  `fixtures/findings-settings-guards-helper`, `fixtures/route-order`).
- **Honesty about itself.** A graph nobody could report on — a failed build, an
  empty graph, a service that contributed nothing, a service whose ways in were
  mostly read no further than their addresses — makes `doctor` exit 2. A read
  without dependencies says so once. A file the parser gave up on, a
  description that matched nothing and a reading that placed only some routes
  are each a row rather than a smaller graph (`fixtures/unreadable-file`,
  `fixtures/next-hollow`).
- **Serving** the graph to an agent, to a terminal in three formats, and to a
  browser as one generated page; **rebuilding** only what changed, with a watch
  mode, and noticing when dependencies were installed since; **reporting** every
  finding as one list with a baseline and gaps accepted one by one or by rule;
  **comparing revisions**, so a branch reports which entry points in which
  other repositories would notice it; and **laying traces over the graph**, so
  a join real traffic went through says so (`fixtures/multi-repo/traces`).

Known gaps in what it can read:

- A repository built on anything but the frameworks above. Astro and Solid are
  recognised by name and their code is read by nothing - of Astro, only the
  port its server listens on: `init` and `build` both say which
  repository and which framework, and the graph is smaller than the project by
  exactly that much. Remix and React Router are read for their file routes,
  loads and actions, and for their React components.
- A port decided where reading stops - defaults loaded from a path built at
  run time - is an info `listen-port-unread` row rather than a port guessed.
- What a framework adds beyond its documented defaults. SvelteKit's `$lib`
  and Nuxt's `~` are read as each documents them when `.svelte-kit/` and
  `.nuxt/` are not there, and the names Nuxt imports from `composables/` and
  `utils/` as imports; a Nuxt layer fetched when the application builds
  (`github:`, a URL), installed from a registry or named in code is a row and
  is not read; what a module installed from a registry adds at build time is
  not known (it is named in a note), nor what a module of the repository adds
  with an argument written as code (a row); a tag, a layout or a route
  middleware named by code, or by a name nothing registers, is a row (a
  component of a library the table of common ones does not know is one too,
  naming the plugin that may register it); only the production build is read
  (`nuxt.options.dev` is false in a module's condition),
  another environment's differences said in a note; and a
  setting written as code is read as its default and named in a row.
- A file-system router nobody has described — `@fastify/autoload`, or a
  convention of the repository's own. The reader says it cannot tell such a
  repository from a library that merely depends on the framework, rather than
  calling it clean.
- Middleware installed in a different file from the routes it covers, because
  the order it runs in is the order modules are evaluated in, and nothing here
  reads that. A mount through a helper the repository wrote itself, whose prefix
  no description can place: the route is a row naming the call.
- A handler built at run time: a factory handed a function, a wrapper handed a
  list, a verb a package's helper assembles. The way in is found; the code
  behind it is a `route-handler-unread` or `route-handler-anonymous` row, and
  past half of a service's ways in `doctor` refuses the graph.
- In a Next.js repository, a layout, which decides what surrounds a screen
  rather than what crosses a boundary, and a `middleware.ts` whose matcher is a
  regular expression, which is reported rather than treated as coverage nobody
  checked. A server action built by a helper no description names is counted in
  one row.
- What a procedure's caller sends, compared with what the procedure takes. A
  real input is nearly always a validation schema whose type is the library's
  inference, so every procedure boundary is listed as unchecked with that reason
  rather than as agreeing.
- A socket read back out of a collection the program keeps itself. Which
  namespace it was opened on is somebody's bookkeeping, not a value the
  transport carries, so the publish stays on the root.
- A query written at the top level of a module, which runs when the module is
  imported and belongs to no function anybody can name. It is a
  `db-call-at-module-level` row rather than absent.
- A client whose type was erased. `(manager as any).getKnex()` may be an ORM's
  manager and may be anything with a method of that name, so the query is not
  read, and a `db-handover-unstated` row says which type to state.
- Test code. A file named as a test (`*.test.ts`, `*.spec.ts`,
  `*.integration-test.ts`) is not read, and neither is a directory named like
  one (`test`, `tests`, `e2e`, `fixtures`, `playwright`, `__tests__` and a few
  more). Each such directory is an `info` row with its file count, so a
  `fixtures` directory that holds runtime code is visible, and
  `readTestDirectories` reads it (`fixtures/nest-test-directories`).
- A data layer this repository declares and does not name. Where a query goes
  through a repository class of the project's own, the class is what says which
  table is meant, and `adapters.db.localBaseClasses` is where a reader names it,
  with `tableProperty` saying which property of each class states its table.
  Until it is named, those calls are rows saying so, naming the workspace package
  the class comes from where it comes from one, rather than queries nobody
  checked. Three shapes need no naming: a base whose own queries hand
  `this.<field>` to the library's table argument, a helper of the class that
  hands out the collection, and a TypeORM entity class handed to a manager
  (`manager.find(Rating)`, named by its `@Entity(...)`). A call the graph already
  draws into a repository method of the service's own is not a row: its queries
  are read where the method writes them, and `flowatlas stats` counts it.
- An address built entirely at run time, where no part of it is written down,
  and a route whose address begins with a part read from a setting that some
  committed environment file sets, or that no committed environment file
  mentions. Each is reported rather than guessed at.
- Which of two applications serving one address a request from another service
  reaches. That is decided by deployment and written in no source, so both are
  named and neither is chosen.
- A helper whose tail depends on whether an argument is empty, where the caller
  passed something nobody can read. Both branches are real, so the path is
  reported as far as they agree and no further.
- A path accumulated into a reassignable variable across `if` statements is
  deliberately not followed, because reading the wrong branch would invent an
  edge.
- A channel whose name only exists as run-time data on both sides.
- A class of the repository's own read for a client's base whose instances
  are given different bases outside it is split per instance only where the
  value each write is made on can be followed to the `new` it holds; a write
  on a value that cannot be may be any instance's, and the disagreement it
  makes is a row. A rest of props beside a member written by a computed key
  is not said to lack any member.
- An application the framework's own maker makes is as sure as a typed one
  only where every write of what holds it and every caller handing it on can
  be read. A write on a receiver typed as nothing, a function handed round as
  a value, a module loaded through a promise's `then` or re-exported before
  it is loaded lazily, and a CommonJS `module.exports = function (app)` keep
  it `heuristic`, with every route mounted under it; and a parameter with no
  annotation and no default is not recognised from its callers at all.
- A bundle whose helpers are of no shape known - a loader of its own, not
  a wrapper, webpack's table or an export or interop helper as bundlers write
  them, renamed or not - is a row saying where the follow stopped, and a key
  enabling a Strapi plugin no package is named after, beside several
  dependencies not installed, names each of them as a candidate: the install
  is what tells which.
- The places of a list added to across modules are read only where every
  module adding to it is reached by static imports from one entry point and
  adds outside any function; one loaded by `import()`, reached from several
  entry points or adding inside a function is a row. An import whose names
  are used only as types is taken to load its module, as `import type` is
  not; and a module loaded through `require()` is not in the order.
- A port a cluster `Secret` gives is not known, by policy, so the request
  gets a row rather than a join. A program's listen is found in its file and
  the files it imports by a relative path or by the name of a package of the
  workspace; one a build writes is a row. A Makefile conditional on a
  variable only the environment gives has both branches read, and a compose
  value only the shell gives (`NODE_ENV: ${MODE}` with no `.env` value) is
  read as Bun's default mode; each is a row. A `node` in an image built on
  Bun's own is read as Node, with a row, since the image's files are not
  read.
- In a linter plugin's `configs`, a spread of another module that cannot be
  read is said only where a global its configuration leaves undeclared is
  used; where the key written before it declares the global, nothing says it
  might have been overridden. Inside a checkout, a narrower root bounds every
  look up the directories but the compiler's own for an install, which still
  reaches the checkout's top (a hoisted install is the repository's), and a
  shared contract or schema kept at that top is found only by a run reading
  more of the checkout than one service below it.

What it does on the demo project is
[measured at the top of this file](#measured-on-the-demo-project). Every figure
there was read off a build rather than estimated, and the places it still cannot
read are listed above rather than rounded away.

---

## Working on it

```sh
pnpm check            # every gate, stopping at the first failure
```

Or one at a time:

```sh
pnpm -r build
pnpm -r typecheck
pnpm fixtures:run     # run the tool over every fixture
pnpm -r test          # 5,397 tests
pnpm invariants       # rules no test can express
pnpm fixtures:check   # extraction, server and terminal snapshots, the answer budget, and the read gate
```

What an agent pays per question has a budget too: `pnpm answer:budget` (part
of `fixtures:check`) asks a fixed list of agent questions of the fixtures,
compact, and fails when an answer grows more than 10% (or 300 characters) past
its recorded size, lists what it must not, misses what it must, or says it is
incomplete where the right answer is complete
([the answer budget](docs/mcp.md#the-answer-budget-p373)). **A change that
grows an answer re-records with `node scripts/answer-budget.mjs --update` and
says why in its commit.** The right answers in `scripts/answer-budget.json`
are written by hand; `--update` never touches them.

`fixtures:check` compares against recorded output, so the fixtures have to be run
first, and a snapshot nobody compares is not a gate. It therefore prints two
counts — `342 compared, 343 validated` — and every snapshot in the gap between
them has to be accounted for: either the fixture has not been run, which fails and
says so, or the fixture is named in `VALIDATE_ONLY` in `scripts/fixtures-check.mjs`
with the reason, which the gate then prints on every run. One fixture is,
`schema-smoke`, because it is a hand-written sample of the schema and there is
nothing to run over it; an entry that no longer applies fails too. The other
direction is held as well: an output a fixture's run writes that no snapshot
holds is a failure, not a silence. A project fixture's snapshots are its graph,
its link report and its contracts report, and a fixture whose build is not yet
trusted as an expectation is named in `UNHELD` with the disagreement, printed on
every run the same way; that list is empty today. The last step is the read gate
from [the coverage harness](docs/coverage.md#the-read-gate), run over every
fixture's committed graph: a file with a route, a screen, a click or a query in
it must yield a node or a row naming the file. Whether a
fixture can be run at all, and with what, is `scripts/fixture-layout.mjs` and is
read from what the fixture declares — a `flowatlas.config.json` means a project
read by `build`, a `package.json` alone means one repository read by `extract` —
shared with `fixtures:run` so the two cannot disagree about it. `pnpm check` does
all of it in order, and passes from a clone with no build output at all.

Fixtures are small repositories under `fixtures/`, each committed with its type
stubs where a package had to be stood in for; the rest resolve through the
workspace, so a clone needs `pnpm install` and nothing more. Snapshots are produced by running the
tool and never written by hand; review the diff before accepting one.

**A stub may declare less than the library it stands for. It may never declare
something of a different kind.** A stub exists so the checker resolves an import
without an install, and every fact the tool reads off it — the package a type is
declared in, whether a call answers with a wrapper or with a value, whether a
name is exported at all — has to be the fact the real library would have given.
Drop the methods nobody calls, drop the overloads, drop the fields; do not turn
an intersection into a class, an `Observable` into a plain object, a `Query`
into a `Promise`, or a name the library never exported into one it did. The rule
is written in blood: a `drizzle` stub that returned a plain class where the
library returns an intersection let a defect that zeroed a real repository's
entire data layer leave every fixture green. Nor may a fixture source re-state
what a stub already says — a client method that hand-copies its own return type
is asserting the copy, not the library, which is how `{ data: unknown }` stood
in for `Observable<AxiosResponse<T>>` across ten repositories without anyone
noticing.

Three stubs are knowingly the wrong shape and are left that way, so nobody
audits them a second time from scratch: `axios`' default export is an object
where the real one is callable, `@angular/router`'s `RouterModule` is a const
object where the real one is a class with statics, and `pg`'s `PoolClient` is a
class where the real one is an interface. All three resolve to the same origin
either way, which is the only fact the tool reads off them.

Adding or removing a line in a fixture source is free, and deliberately so. A
node id still carries the line the node was read at — identity by place is what
lets two builds of the same source agree — but nothing asserts a coordinate any
more. `scripts/fixture-nodes.mjs` answers for the one node a description picks
out, given a node type and one relation:

```js
resolveNodeId(graph, {
  type: 'http_out',
  calledBy: 'gateway#src/clients/orders.client.ts:OrdersClient.fetchOne',
});
```

It answers with exactly one node or throws, naming the candidates when a
description fits more than one and saying what the symbol does reach when it
fits none; `packages/cli/src/fixture-nodes.test.ts` holds it to both. The
command-line tests, the server tests, `scripts/mcp-snapshots.mjs` and the
recorded demo scenes all go through it, the last of those via
`scripts/fixture-node-id.mjs`, so a scene types the real id without having one
written into it.

So a line added to a fixture source moves the recorded snapshots, which are
regenerated with `node scripts/fixtures-check.mjs --update`,
`pnpm mcp:snapshots -- --update` and `pnpm cli:snapshots -- --update`, and
moves no test. Coordinates still written out in the tests —
`packages/cli/src/{analysis/config-keys,doctor/hints,render/render}.test.ts`,
`packages/cli/src/test-graph.ts`, `packages/cli/src/fixture-nodes.test.ts` and
the two `packages/linker` tests — belong to graphs built in the test itself and
name no fixture, so they hold nothing in place.

Two fixtures state in their own README what their source ought to produce, and
are asserted fact by fact rather than compared against a recording:
`fixtures/ground-truth` in `packages/cli/src/commands/ground-truth.test.ts`,
there and over `multi-repo` and `nest-leaves`, and
`fixtures/multi-repo-contracts` in
`packages/cli/src/commands/contracts.test.ts`. A snapshot proves the answer has
not changed; only something written from the source proves it is right.

`docs/getting-started.md` is the walkthrough, recorded step by step, and
`docs/index.html` is the same thing as a page, which is what GitHub Pages serves
at <https://panevschi-ruslan.github.io/flowatlas/>.
`docs/CLI.md` is the complete reference: every command, every flag, every
configuration key. `docs/run-time.md` adds run time from an end-to-end test
run in five minutes. `docs/mcp.md` is the graph server. `docs/ci.md` is how to run
it in a build. `docs/coverage.md` is how this tool is measured against
repositories nobody here wrote, by one counting rule; the list of repositories and
the reports stay on the machine that measures. `docs/benchmark.md` is whether an
assistant answers better with it, measured against a key it did not write. The [fixtures page](https://panevschi-ruslan.github.io/flowatlas/fixtures.html)
lists every fixture and what it proves, generated from their READMEs.
`PUBLISHING.md` is the release runbook. `scripts/demo/record.sh` remakes every terminal
recording in the walkthrough from `fixtures/multi-repo`, and `scripts/demo/page-tour.mjs`
the page's still and tour, from the page `scripts/demo/page-project.sh` builds.

The page `flowatlas visualise` writes is one file made of parts that live apart
in `packages/cli/src/visualise/`: `page.html` is the markup and a placeholder
per part, `page.css` its styles, `graph.js`, `frame.js`, `map.js` and
`steps.js` the logic (with core's `prompt-text.js`), and `panels/` the page
itself, one module per panel - `context.js` for what every panel reads and the
state the tabs share, then `band.js`, `virtual-list.js`, `ways.js`, `sheet.js`
(the title and the sheet the table tabs draw into), `tables.js`, `find.js`,
`menu.js`, `missing.js`, the Graph tab's `graph-draw.js`, `details.js`,
`checking.js`, `graph-ui.js` and `frame-ui.js`, then `map-ui.js`,
`steps-ui.js`, `traces.js`, `palette.js` and `wiring.js`, and `boot.js`, which
sets them up in that order.
`PAGE_PARTS` in `packages/cli/src/commands/visualise.ts` lists every part in
the order it is written in; the build copies the folder beside the command. A
panel is a factory handed the page so far and returning what the panels after
it may call, so each has a test beside it that mounts the page's markup in a
small test document (`panels/test-dom.ts`) and checks what it drew; a new panel
is a module, its `.d.ts`, a placeholder in `page.html`, a row in `PAGE_PARTS`
and a place in `boot.js`'s list.

### The rules the code is held to

Twelve invariants. `pnpm invariants` enforces three of them on every run — the
first, the eleventh and the twelfth — together with three gates of its own: no
file in the tree carries a raw control character, every reason a row carries is
a reason `doctor` knows, and the coverage harness and the tool agree about what a
service is. Each gate was watched failing before it was trusted.

1. The core names no technology. Anything that knows what TypeORM is lives
   behind an adapter.
2. Adapters are reached through a registry. No adapter is privileged.
3. Precision over recall. What can be read is read; what can only be inferred
   is marked `heuristic`; what is neither is recorded with a reason. No edge
   carries more certainty than it earned. Nothing enforces this but review.
4. Every edge carries a confidence.
5. Types are referenced by id, and nesting is capped.
6. One id format, and paths are normalised the same way on both sides.
7. Detail is a read-time concern. What is written to disk is always complete.
8. A bot entry is an ordinary entry. No branch treats it specially.
9. Output offered to an agent is bounded and says when it was cut.
10. Annotations only where reading is blind.
11. The schema is versioned; a model change bumps it, updates the parser and the
    tests, and regenerates every snapshot.
12. Extractors are siblings. None of them can be reached from another, through
    its dependencies or anything behind them; work two of them share lives in a
    package neither owns.

---

## Licence

MIT.
