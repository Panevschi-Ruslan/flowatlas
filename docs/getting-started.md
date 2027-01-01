# Getting started

From nothing to a graph you can walk, and the first five questions worth asking
of it.

Everything below can be run. The examples use the fixtures in this repository —
small projects under `fixtures/`, each with a README saying what it exists to
prove — so you can try every step before pointing the tool at your own code.
The main one is [`fixtures/multi-repo`](../fixtures/multi-repo): four services
that do not share a repository, a gateway, an orders service and a billing
service written with NestJS, and an Angular frontend. It is small enough to read
in a sitting, and it already has the problems a real project has: a call nobody
can address, a route one service asks for and another no longer serves, and two
repositories that disagree about a type.

The recordings on this page are of that fixture, and the same walkthrough is a
site at <https://panevschi-ruslan.github.io/flowatlas/>. Every recording can be
made again with `scripts/demo/record.sh`.

---

## 1. Install

Node 22.12 or newer, and the repositories of one project checked out beside each
other. That is the whole list.

```sh
npm install -g @flowatlas/cli
```

Or run it without installing anything:

```sh
npx @flowatlas/cli build
```

To run the examples on this page, use a checkout of this repository instead,
because the fixtures are in it:

```sh
git clone https://github.com/Panevschi-Ruslan/flowatlas.git
cd flowatlas
pnpm install
pnpm -r build
pnpm flowatlas --help          # the same command as `flowatlas`
```

Nothing is executed from the repositories being read. flowatlas parses them with
the TypeScript checker and closes the files.

**Install each repository's dependencies if you can.** The checker follows a
type into a package only when the package is on disk. A repository read without
them is still read — the source says a great deal on its own, and what is read
that way is marked `heuristic`, save an application the framework's own maker
makes right there (`const app = express()`) — but a run over one opens with a
sentence saying the read was partial, and means it. A package installed above
the repository's checkout is never used in their place.

---

## 2. Point it at the repositories: `init`

Put yourself in a directory with the repositories under it, or beside them, and
run `init`. It reads each manifest, works out a name and a type for each
repository, and writes `flowatlas.config.json`. It also registers the graph
server in every repository, so an agent working in any one of them can ask about
all of them.

```sh
flowatlas init            # look beside the directory you are in
flowatlas init --dir .    # look under this directory instead
```

> `init` with no `--dir` scans the *parent* directory, which is what you want
> when the configuration lives inside one of the repositories. Pass `--dir .`
> when it lives above them. It looks one level down, at each directory with a
> `package.json`, and at each directory of plain pages and the scripts they
> load with no manifest and nothing that builds them, which it offers as
> `browser`. A `--dir` that is itself one repository's root - it holds `.git`,
> or declares a workspace (`pnpm-workspace.yaml`, `workspaces`, `nx.json`,
> `turbo.json`, `lerna.json`) - is read as that one repository instead, so
> `flowatlas init --dir .` at the root of a monorepo proposes its applications.
> When nothing is found, `init` says where it looked and writes nothing.
> With no `--dir` at the root of a monorepo whose parent holds no other
> repository, `init` reads that root, as `--dir .` would; when the parent
> does hold others, it looks at them, as before. Its first line says which
> it chose and the `--dir` for the other.

**Services kept as git submodules.** Run `flowatlas init` at the superproject's
root, or inside any of its submodules. It reads `.gitmodules` and proposes each
submodule that is an application, however deep it is kept, a FastAPI service
included. One that is not
checked out is named with the `git submodule update --init -- <path>` that brings
it: run that, then run `init --force` to write the configuration again, or
`flowatlas link <path>` to add that one.

Over a copy of `fixtures/multi-repo`, with its configuration deleted, it
proposes this:

```
$ flowatlas init --dir . --yes
Wrote …/flowatlas.config.json with 4 service(s):
  billing  ./billing  nestjs
  gateway  ./gateway  nestjs
  orders  ./orders  nestjs
  web  ./web  angular
```

Without `--yes` it asks about each one. The type is what decides which reader
opens a repository, and it is read from the manifest: a server type wins over a
browser type when a repository declares both, because the server reader reads
the browser half too. A framework nothing here reads — Astro, Solid — is
named rather than silently skipped; SvelteKit, Nuxt and Remix are read for
their file routes, loads and actions, Strapi for its routes files and plugins,
Gatsby for its functions, Vue and Svelte for their components, and a plain
page for the requests its scripts make.

**A monorepo is proposed as its applications.** A repository that declares a
workspace, in `workspaces` or a `pnpm-workspace.yaml`, becomes one service per
member that looks like an application, and none for the packages those
applications import, because a package is read as part of whichever service
declares it. Run from the directory holding a copy of
[`fixtures/next-monorepo`](../fixtures/next-monorepo), whose Next.js application
is in `apps/web` and whose handler bodies are in `packages/orders-lib`:

```
Wrote …/flowatlas.config.json with 1 service(s):
  web  ./next-monorepo/apps/web  nextjs
```

Point `init` at the directory the monorepo sits in, not at its root: it looks one
level down, and from inside a root whose members are two levels down, as
`apps/web` is, it finds nothing.

One service, and one graph that runs from its route into the package:

```
◆  GET /api/orders              web/app/api/orders/route.ts:7
  →  GET                        web/app/api/orders/route.ts:7
    →  listOrders               web/../../packages/orders-lib/src/index.ts:11
      →  readOrders             web/../../packages/orders-lib/src/store.ts:13
        ⚙  ORDERS_UPSTREAM_URL  web/../../packages/orders-lib/src/store.ts:14
        ↗  GET /orders          web/../../packages/orders-lib/src/store.ts:16
unresolved on this path: 1
```

Both halves of a repository that is a server and a browser at once read that
`fetch`, and it is drawn once, on the server, because what reaches it is a
route's handler; a call a screen and a handler both reach is drawn on both
sides, each naming the other. The one row is true: the far side is not in this
configuration, and nothing declares `ORDERS_UPSTREAM_URL`.

`flowatlas link ../gateway ../orders ../web` is the same thing with the
repositories named rather than discovered, for when they are not all in one
place. Adding one later is one more `link`.

### A project with a Python service in it

A FastAPI service is found as the others are, by its manifest
(`pyproject.toml`, `requirements.txt`, `Pipfile` or `setup.cfg`). Over a copy
of `fixtures/python-setup` with its configuration deleted, a React shop beside
three Python directories:

```sh
flowatlas init --dir . --yes
flowatlas build
flowatlas doctor
flowatlas flow 'DELETE /items/:item_id' --detail 3
```

`init` writes `catalog` and `stock` as `fastapi` and `shop-web` as `react`. The
fourth, `reports`, is written with Flask, which nothing here reads. It is named
and not added:

```
Not read: reports  ./reports  (flask, by its requirements.txt).
```

To join what it serves, give it a service with its OpenAPI document, as the
line goes on to say: `"document": { "kind": "openapi", "path": "…" }`.

`build` parses the Python and runs none of it. Nothing has to be installed for
those two services, neither Python nor what they depend on; the shop is still
better read after its `npm install`. The shop's three requests join the
functions that answer them, and `flow --detail 3` shows each function whole,
decorators included.

`maybe_token`, in front of the `DELETE`, is marked `~heuristic`. A guard means
that the code was recognised as a check in front of the route that turns away a
caller without a credential, and is no proof that nobody gets past it. This one
was not recognised as such for certain: read it. `doctor` lists every guard like
it under `guards:`.

## 3. Read and join them: `build`

`build` reads every repository in its own process and joins the readings: a
request made in one service to the route that answers it in another, a message
published in one to whatever handles it, a button in a browser to the endpoint
it calls.

```sh
pnpm flowatlas build --config fixtures/multi-repo/flowatlas.config.json
```

![flowatlas init and flowatlas build](media/01-init.gif)

The summary is the part to read (each service's line also says how long it
took, left out here):

```
built 130 nodes, 114 edges from 4 service(s)
  billing        23 nodes, 0 unresolved
  gateway        43 nodes, 1 unresolved
  orders         33 nodes, 0 unresolved
  web            32 nodes, 3 unresolved
calls out: 7 total, 3 linked, 1 by annotation, 1 no route, 1 unknown setting, 0 ambiguous, 1 third party, 1 dynamic
ui calls: 13 total, 6 joined to a route, 7 not (ambiguous-route-target 1, api-path-dynamic 3, api-path-partly-read 1, target-route-not-found 2)
channels: 3 total, 1 joined, 1 with no handler, 1 with no publisher
routes: 15 total, 7 reached, 8 never called, 1 claimed by two handlers
ways in: 17 found, 17 with a handler that was read, 0 without — only the second number is coverage of what happens after the request arrives
types: 15 (4 from shared packages)
missed: 11 · notes: 0 · findings: 4
```

A first build is rarely all joined, and it is not supposed to be. Nothing was
guessed: every request that did not join is counted by the reason it did not.
Four lines are worth knowing about before they surprise you:

- **`ways in`** counts entry points found apart from entry points whose handler
  was read. Only the second is coverage of what happens after a request arrives.
- **`… contributed no node`** names a service a reader opened and put nothing into
  the graph from, usually because its `type` names a reader for a framework it
  does not use.
- **`… found at arm's length`** names a framework a service has only through a
  workspace package it declares, so you can judge whether that package's code
  really runs there.
- **`missed · notes · findings`** counts the rows apart: what the reader could
  not follow, how a join was made where nothing was missed (a base address taken
  from an example environment file), and what the code itself does that a
  reviewer would want to see (a likely N+1, a route with no guard).

`build` writes three files under `.flowatlas`: `project-graph.json`, the graph
itself; `link-report.json`, what joined and why not; and `graph.db`, the same
graph as SQLite, which every question below reads. What it keeps between builds
is there too, in `cache.json`, `stand-ins.json` and under `services/`; it writes nothing into the repositories it
reads. A second build of unchanged
sources reads nothing again, and `build --watch` keeps the project open and
rebuilds on every save.

## 4. Ask what it could not read: `doctor`

`doctor` turns those counts into a list of things to do, grouped by reason, with
the file, the line and what to change.

```sh
pnpm flowatlas doctor --config fixtures/multi-repo/flowatlas.config.json
```

![flowatlas doctor](media/02-doctor.gif)

The first line is the verdict:

```
unresolved: total=13 (missing) · markers: errors=0 warnings=0 · desync=5 · contracts: errors=0 ignored=0 · rules: errors=0 new=0 · exit=0
```

`total=13` is the rows somebody could act on. The places static reading cannot
see at all are counted beside them and never added in, and neither are the
places where nothing joins because there is nothing to join. `(missing)` says
there is no baseline yet; `flowatlas doctor --accept` writes one, to commit like
a lockfile, and from then on `--strict` fails only on growth.

`doctor` has a section per kind of finding, and each can be asked for on its own:

```sh
flowatlas doctor --section unresolved    # what could not be read, grouped by reason
flowatlas doctor --section desync        # calls that no longer match a route
flowatlas doctor --section markers       # annotations that point at something gone
flowatlas doctor --section contracts     # what two services disagree about
flowatlas doctor --strict                # exit 1 if any of it is a problem
flowatlas doctor --reason <code>         # every place of one kind of gap
flowatlas doctor --missing               # the repository probably missing, and why
```

On a first build of the demo, `doctor` names `payments` as a repository that is
probably missing - the one setting, `PAYMENTS_URL`, that no service claims - and
asks for the two settings the next step adds.

**Exit 2 means the graph is not one to report on.** Four graphs are refused
whatever flags were given: one a failed build wrote, one with no node in it, one
a service contributed nothing to, and one where most of a service's ways in were
read as far as their addresses and no further. In each of those every check would
answer "nothing wrong" about code nobody read.
[`fixtures/next-hollow`](../fixtures/next-hollow) is both of the last two at once:

```sh
pnpm flowatlas build  --config fixtures/next-hollow/flowatlas.config.json
pnpm flowatlas doctor --config fixtures/next-hollow/flowatlas.config.json --no-baseline
# unresolved: total=6 (skipped) · … · exit=2
```

## 5. Answer it in the configuration

Most of what a first build cannot join is a fact only the person who deployed
the project knows. Two settings do most of the work.

**`baseUrlEnv`** says which settings keys other services use to address a
service. Without it, a key named after a service (`ORDERS_URL`, `orders`) is
still joined to it, with a `base-url-from-name` note saying only the name chose
it, and a key named after nothing (`PAYMENTS_URL`) is joined to nothing.

**`apiTarget`** does the same for a browser: it says which service a frontend's
settings key points at.

![editing the configuration and building again](media/03-configure.gif)

What survives a configured build is no longer missing configuration. It is the
project disagreeing with itself, which is the thing worth knowing.

## 6. The first five questions

### Follow one request: `flow`

`flow` takes any way in and follows it until it stops.

```sh
pnpm flowatlas flow "POST /orders" --config fixtures/multi-repo/flowatlas.config.json
```

```
◆  POST /orders                                        orders/src/orders/orders.controller.ts:31
  →  OrdersController.create                           orders/src/orders/orders.controller.ts:31
    →  OrdersService.create                            orders/src/orders/orders.service.ts:40
      ▣  write orders                                  orders/src/orders/orders.service.ts:41
        ▤  orders
      ⚡ event order.created                            orders/src/orders/orders.service.ts:49
        ⚡ order.created                                src/orders/orders.service.ts:49
          ⇢ billing ⚡ InvoicesConsumer.onOrderCreated  billing/src/invoices/invoices.consumer.ts:17
            →  InvoicesConsumer.onOrderCreated         billing/src/invoices/invoices.consumer.ts:17
              →  InvoicesService.create                billing/src/invoices/invoices.service.ts:30
                ⚙  ORDERS_URL                          billing/src/invoices/invoices.service.ts:33
                ↗  GET /orders/:param                  billing/src/invoices/invoices.service.ts:33
… truncated: ≥1 more nodes (raise --depth)
unresolved on this path: 0
```

One route, the row it writes, the event it publishes, and the handler in another
repository that receives it, marked `⇢ billing` where the walk crosses into it -
which reads `ORDERS_URL` and calls back into orders for the order it was told
about. The walk stops at the default depth and says so; `--depth 20` follows it
into orders again.
`unresolved on this path: 0` says nothing along it was guessed. `--ascii` prints
plain prefixes instead of the icons.

![flowatlas flow](media/04-flow.gif)

An entry can be named however you would say it aloud. These three are the same
route:

```sh
flowatlas flow "POST /orders/12345/archive"
flowatlas flow "POST /orders/:param/archive"
flowatlas flow "entry:orders:http:POST:/orders/:param/archive"
```

A tRPC procedure is named by its id, `entry:api:rpc:orders.list`, and a name that
matches two applications or two services comes back as a choice rather than a
guess. `flowatlas config <entry>` lists every setting a flow depends on, across
every service it touches, which is the answer to "what do I have to set for this
to work at all".

### Ask the other direction: `impact`

`impact` starts at a symbol and walks backwards to every way in that reaches it:
the answer to "what would have to be retested".

```sh
pnpm flowatlas impact OrdersService.create --entries-only --config fixtures/multi-repo/flowatlas.config.json
```

```
→  OrdersService.create  orders/src/orders/orders.service.ts:40
  ◆  POST /orders        orders/src/orders/orders.controller.ts:31
Reachable from: 1 http entry (orders)
Could break:
  POST /orders (orders)  dead
```

Each way in that could break is listed with whether it runs (`dead` here:
nothing in the fixture requests the route) and, on the calling side, `via`,
the route or channel it came through; `--format json` prints what the graph
server's `impact` tool answers.

Give it a table and it names the routes that write it. Give it a method and it
names the ones in other people's services.

![flowatlas impact, hotspots and channel](media/05-impact.gif)

### Look for what nothing reaches: `dead`

```sh
pnpm flowatlas dead --kind entries --config fixtures/multi-repo/flowatlas.config.json
```

```
nothing here is proof: every row is a heuristic with the reason it fired
…
entries:
  id                                       where                                   verdict  why
  entry:billing:event:invoice.requested    src/invoices/invoices.consumer.ts:28    dead     channel:invoice.requested has no publisher in any repo
  entry:billing:http:GET:/invoices/:param  src/invoices/invoices.controller.ts:26  dead     no http_calls/hits from any repo (may be a public API)
  …
```

It says so itself: nothing in it is proof. Every row carries the reason it is
there, and a route that is public by decision, a health probe or an event stream
says which, so the rows nothing explains come first.

### See both ends of a message: `channel`

```sh
pnpm flowatlas channel order.created --config fixtures/multi-repo/flowatlas.config.json
```

```
⚡ order.created                             src/orders/orders.service.ts:49
  ·  producers (1)
    ⚡ event order.created                   orders/src/orders/orders.service.ts:49
  ·  consumers (1)
    ⚡ InvoicesConsumer.onOrderCreated       billing/src/invoices/invoices.consumer.ts:17
      →  InvoicesConsumer.onOrderCreated    billing/src/invoices/invoices.consumer.ts:17
        →  InvoicesService.create           billing/src/invoices/invoices.service.ts:30
          ⚙  ORDERS_URL                     billing/src/invoices/invoices.service.ts:33
          ↗  GET /orders/:param             billing/src/invoices/invoices.service.ts:33
            ⇢ orders ◆  GET /orders/:param  orders/src/orders/orders.controller.ts:25
              →  OrdersController.findOne   orders/src/orders/orders.controller.ts:25
                →  OrdersService.findOne    orders/src/orders/orders.service.ts:25
                  ▣  read orders            orders/src/orders/orders.service.ts:26
… truncated: 1 more nodes (raise --depth)
```

A channel with nothing at one end comes back with an empty list, which is an
answer rather than an error.

### Ask what looks broken: `findings`

```sh
pnpm flowatlas findings --config fixtures/multi-repo/flowatlas.config.json
```

```
call-to-missing-route (2)
  1. [high] OrdersClient.cancel sends POST /orders/:param/cancel to orders, which serves no such route (gateway src/clients/orders.client.ts:44)
     the nearest route: POST /orders/:param/archive (one segment off: cancel for archive)
     met through POST /orders/:param/cancel (gateway), POST /orders/:param/refund (gateway), POST /orders/:param/resume (gateway)
  …
one-ended-channel (2)
  …
unguarded (4)
  …
held back: 1 call-to-missing-route, the evidence not holding (the service it is sent to is not named)
```

What looks broken between the services comes first, each kind only where the
fact that makes it a defect holds, every row with its precision (`high`,
`medium`, `low`), the nearest fix and the ways in that meet it. A candidate
whose evidence did not hold is said under `held back`, with why, never left
out in silence. `--fail-on high` makes it exit 1 on the rows that are nearly
always right, and `--format sarif` writes them for code scanning; every kind is
in [the command reference](CLI.md#flowatlas-findings).

---

## 7. Try it on the other shapes

Each of these is one command from a checkout, and each fixture's README says what
to look for.

| Fixture | What it shows |
|---|---|
| [`trpc-join`](../fixtures/trpc-join) | procedures on the server, and `trpc.orders.list.useQuery(…)` in a browser joined to them by path |
| [`orpc-next`](../fixtures/orpc-next) | an oRPC router mounted for RPC and OpenAPI, its REST routes, and a client joined through its link's URL |
| [`orpc-contract`](../fixtures/orpc-contract) | a contract-first oRPC service, its routes and failures read off the contract |
| [`rpc-server-to-server`](../fixtures/rpc-server-to-server) | a NestJS worker's oRPC and tRPC clients joined to the procedures of two other services by their links' settings and hosts |
| [`rpc-contracts`](../fixtures/rpc-contracts) | each procedure call's input and answer compared with the procedure's, a tRPC link checked against its mount, a client injected by a token, and an Angular client |
| [`rpc-shared-types`](../fixtures/rpc-shared-types) | a plain request to a procedure's REST route compared field by field, a client typed from a workspace package's `AppRouter`, Fastify's and Hono's tRPC mounts, a client a module's `forRoot` / `forRootAsync` builds, and a lazy branch under a Vite alias |
| [`graphql-requires-auth`](../fixtures/graphql-requires-auth) | the router's check not drawn on a field it fetches for a `@requires`, and a requiring field that does not carry its required fields' check |
| [`next-caller-application`](../fixtures/next-caller-application) | one service holding three Next.js applications, and a request reaching its own application's route |
| [`nest-two-applications`](../fixtures/nest-two-applications) | an API and a worker in one repository, each serving `GET /health` |
| [`socket-namespaces`](../fixtures/socket-namespaces) | socket.io read from both ends, with the namespace opened by `io.of(…)` |
| [`object-channels`](../fixtures/object-channels) | an in-house job bus described in configuration alone |
| [`multi-repo-asyncapi`](../fixtures/multi-repo-asyncapi) | a service you do not have the source of, declared by an AsyncAPI document |
| [`nest-mount-empty`](../fixtures/nest-mount-empty) | a route behind a mount every environment file leaves empty, joined and marked as a guess |
| [`express-not-installed`](../fixtures/express-not-installed) | an Express service with no `node_modules`, read from what its source states |
| [`koa-react-full-stack`](../fixtures/koa-react-full-stack) | one directory that is a server and a browser, read by the reader that reads both |
| [`script-wrappers`](../fixtures/script-wrappers) | a plain page with no manifest, its functions kept in wrappers, and jQuery, superagent and ky as globals a script tag or the linter declares |
| [`script-ready-handlers`](../fixtures/script-ready-handlers) | a plain page whose code waits for the document to load, a CommonJS script requiring axios, and a server whose module exports name its functions |
| [`script-load-events`](../fixtures/script-load-events) | requests at the top of a wrapper run at once, the page's other load events, superagent's sent query, globals a shared linter configuration declares, and a client's global nothing declares |
| [`script-tops-plugin-configs`](../fixtures/script-tops-plugin-configs) | requests and calls at the very top of a script, a client's global called directly or through a wrapper's parameter asking for a declaration, globals a linter plugin's configuration declares, and a named import read for its export alone |
| [`graphql-codegen-sdk`](../fixtures/graphql-codegen-sdk) | calls through the SDK GraphQL Code Generator writes, joined to the operations they send |
| [`grpc-contract-messages`](../fixtures/grpc-contract-messages) | what a gRPC call sends compared with its contract's message, and a server that disagrees with its contract |
| [`front-end-route-branches`](../fixtures/front-end-route-branches) | a route table written over a list, pages a condition chooses between, a locale prefix and Angular's guards |
| [`assumed-port-requests`](../fixtures/assumed-port-requests) | two servers heard on one port only by guesses - a framework's default and a port read through a merge - each request placed at the one that serves it |
| [`gateway-served-everywhere`](../fixtures/gateway-served-everywhere) | APIs deployed four ways, called by the address API Gateway serves each at |
| [`job-queue-layers`](../fixtures/job-queue-layers) | BullMQ queues behind layers of the repository's own, read where each caller names them |
| [`framework-routes-in-place-writes`](../fixtures/framework-routes-in-place-writes) | a Strapi application's routes files and a Gatsby site's functions as ways in, and servers whose port is changed in place or read per instance |
| [`installed-plugins-server-routes-config-packages`](../fixtures/installed-plugins-server-routes-config-packages) | routes a Strapi application registers in code, plugins installed under `node_modules` and the extensions that add to them, and a `fastify start --config` naming a package |
| [`compose-include-shell-env`](../fixtures/compose-include-shell-env) | a compose file filled from `COMPOSE_ENV_FILES`, its `include:` and `extends:`, a script's exported port, and a cluster workload's config map and secret |
| [`untyped-callers-framework-held-outside-writes`](../fixtures/untyped-callers-framework-held-outside-writes) | requests through instances handed around with no types, elements the browser connects, and queues written onto instances from outside their classes |
| [`pair-keys-instances`](../fixtures/pair-keys-instances) | routes spelled from the keys of `[key, entry]` pairs, and registries read per instance |
| [`express-maker-direct-and-stated`](../fixtures/express-maker-direct-and-stated) | an Express service with nothing installed whose applications the framework's own maker makes, as sure as typed ones, beside routes that stay `heuristic` |
| [`wrapped-spread-providers-tops`](../fixtures/wrapped-spread-providers-tops) | components wrapped in `memo` and `forwardRef` handed their client through spreads, and readers the NestJS injector makes from providers built by spreads and calls |
| [`key-reads-places-webpack-plugins`](../fixtures/key-reads-places-webpack-plugins) | routes written over `Object.keys(...)` and over lists put together, objects a registry keeps per call, and Strapi plugins shipped as webpack bundles or not installed at all |
| [`bundled-plugins-unread-dependencies-whole-controllers`](../fixtures/bundled-plugins-unread-dependencies-whole-controllers) | Strapi plugins shipped as rollup and esbuild bundles, dependencies a fresh clone has not installed, and extensions writing a controller whole |
| [`script-modes-workspace-make-fields`](../fixtures/script-modes-workspace-make-fields) | a Makefile's included file, a script run in another package of the workspace, and Bun's mode however the environment gives it |
| [`address-credentials`](../fixtures/address-credentials) | addresses written with a user name and a password in them, none of which reaches the graph |

A fixture with a `flowatlas.config.json` is a project:

```sh
pnpm flowatlas build --config fixtures/trpc-join/flowatlas.config.json
```

and one with only a `package.json` is a single repository, read without joining:

```sh
pnpm flowatlas extract fixtures/express-not-installed --out /tmp/express-not-installed
```

---

## 8. Compare what crosses a boundary

Two services agree about a shape until one of them changes. `contracts` compares
what each side of every crossing declares, field by field.

![flowatlas contracts and types --drift](media/06-contracts.gif)

The `unchecked` list matters as much as the findings. It says which boundaries
could not be compared and why, rather than reporting them as agreement.
`types --drift` is the cheaper question: which names are declared two ways in two
repositories.

## 9. See the shape of the whole thing

![flowatlas stats, dead and cycles](media/07-explore.gif)

```sh
flowatlas stats --format tree   # what the graph is made of
flowatlas cycles                # circular dependencies, cross-service first
flowatlas hotspots              # what the most things point at
flowatlas visualise             # the whole graph as one self-contained page
```

`visualise` writes one page with the graph inside it: no server and nothing to
install. It asks Google Fonts for two typefaces and falls back to yours if it
cannot reach them, so it reads offline but is not yet free of a third party. It
opens on a *Map* of the services, queues, tables and outside hosts in the order a
request travels, with *Start here* offering the busiest way in and the worst gap.
*Steps* shows one way in as a list in call order, with what it can fail with, a
*Waterfall* of its typical times once traces are laid over it, and a *Copy as
prompt* button; *Not joined* groups what could not be followed by cause, beside
the risks found in the code and what was accepted; *Busiest* ranks the methods
most things lean on; *Crossings* lists every join between repositories;
*Traces* draws real requests one at a time; *Graph* draws the neighbourhood of
any node, every type on hover. `flowatlas visualise --diff main` adds a
*Changes* tab for a branch, and `--observed-diff before.json after.json` a *Run
time changes* tab for a deploy. One search box, reached with `/`, finds a route,
channel, table, type, gap or class and goes to it; `?` lists the keys and ⌘K the
commands.

![the generated page](media/10-visualise.png)

![a tour of the page](media/14-map-tour.gif)

## 10. Ask what a branch changes

`diff` builds the graph at two revisions and reports what moved between them.

![flowatlas diff](media/08-diff.gif)

One route is renamed in the orders service, and flowatlas names every way in that
reached it - the gateway route, billing's handlers and the browser button above
them, in repositories the change does not touch - and shows each flow it cuts,
step by step, as a sequence diagram in the Markdown. The output is Markdown
because its destination is a pull request comment; `--section impact` prints
only who would notice, and `--section flows` only the flows, as in the
recording. `--fail-on-contract-break` and `--fail-on-rule-break` make it a build
failure instead. `flowatlas check
--env production` asks the same question against what an environment runs. See
[docs/ci.md](ci.md) for the whole recipe.

## 11. Lay what really ran over it: `observe`

Everything so far was read from code. `observe` adds what real traffic did, from
OpenTelemetry, Zipkin, Jaeger, @nestjs/observe, the HAR files a Playwright run
saves, or AWS exports, and lays it over the map: how often each join ran, how
long it took, how it answered. A trace never draws an edge; what it shows that
the code does not is listed as a question.

```sh
t=fixtures/multi-repo/traces
pnpm flowatlas observe $t/checkout.otlp.json $t/orders.observe.json $t/billing.observe.json \
  --config fixtures/multi-repo/flowatlas.config.json
pnpm flowatlas doctor --reason failure-seen-undeclared --config fixtures/multi-repo/flowatlas.config.json
```

![flowatlas observe](media/15-run-time.gif)

One route answered 500 that nothing in its code declares; doctor names it, and
the page puts the same counts and timings on every step. [Run time in five
minutes](run-time.md) goes from an end-to-end test run to that picture.

## 12. Give it to an agent

`init` already registered the server in each repository. An agent in any one of
them gets the whole project.

![flowatlas mcp](media/09-mcp.gif)

Twenty-seven tools, and only one of them returns source code. A trace never drags in the
body of every method along it; the agent asks the graph which name to look at,
then asks for that one name. A session is offered only the tools your project can
answer - twenty on the demo - and the run-time ones appear once you have run
`flowatlas observe`, without a restart; `flowatlas mcp --all-tools` lists every
one.

```sh
flowatlas mcp --install       # register in every repository, merging what is there
flowatlas mcp --install --dry-run
```

After that, `claude mcp list` shows `flowatlas`. To tell each assistant which
questions to ask the graph rather than search for, to have a search that
names another repository's route say what it could not see, and to have a
prompt that names one get the graph's answer before the first turn:

```sh
flowatlas agents install --hook
```

([Tell the assistant when to ask](mcp.md#tell-the-assistant-when-to-ask).)

---

## Where to go next

- [Through a change, start to finish](workflow.md) — which command to reach for
  before a change, while coding, before the PR, in CI, at deploy and after it runs.
- [The graph server](mcp.md) — setup for Claude Code, Cursor, VS Code and Claude
  Desktop, what each of the twenty-seven tools takes, and the order to call them in.
- [The command reference](CLI.md) — every command, every flag, every
  configuration key, and every reason a row can carry.
- [Running it in CI](ci.md) — the staged adoption that does not fail the build on
  day one.
- [Run time in five minutes](run-time.md) — from an end-to-end test run to counts
  and timings on the map.
- [Coverage](coverage.md) — how the tool is measured against repositories nobody
  here wrote.
- [The benchmark](benchmark.md) — whether an assistant answers better with it,
  with and without the graph, against a key the tool did not write.
- [The README](../README.md) — how the joining works, what it reads, and what it
  still cannot.

## Reproducing these recordings

```sh
scripts/demo/record.sh          # every terminal scene, into docs/media
scripts/demo/record.sh 04 09    # just those two
node scripts/demo/page-tour.mjs "$(scripts/demo/page-project.sh)"   # the page's still and tour
```

Most scenes run against `fixtures/multi-repo`; the stream one runs against
`fixtures/sse-stream`, and the folded-channel one against
`fixtures/folded-channels`.

Each scene is a shell script under `scripts/demo/scenes`. The commands you see
typed are the commands that ran, each one a reader can run as it stands: two
small helpers on the demo's `PATH`, `show <file> <from>-<to>` and `mcp-call
<tool> key=value`, print a file's lines and ask the graph server as an agent
would. The driver sizes the terminal to the scene and
renders it with [asciinema](https://asciinema.org) and
[agg](https://github.com/asciinema/agg).

```sh
brew install asciinema agg jq ffmpeg
```

The page's pictures are taken in a headless Google Chrome, driven over its
DevTools protocol (`CHROME` names another browser); `DEMO_DRY=1
scripts/demo/record.sh` runs the scenes untyped and keeps what each printed in
`.demo-casts`, to read before recording.
