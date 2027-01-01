# Command reference

Every command, every flag, and what each one does. For what the tool is and why,
see the [README](../README.md).

Commands fall into four groups. **Setting up** writes the configuration and
registers the graph server. **Building** reads the repositories. **Asking** reads
the built graph and never touches a repository. **Checking** says what could not
be read, what is accepted, what a branch changes, and whether the docs that
describe a flow still say what the graph says.

Two flags appear almost everywhere and mean the same thing every time:

| Flag | Meaning |
|---|---|
| `--config <path>` | the configuration file, or a directory to find one from. Defaults to searching upward from where you are |
| `--db <path>` | the database to read. Defaults to `<output>/graph.db` from the configuration |

Exit codes are the same across every command: `0` answered, `1` the answer is no
or which-one-did-you-mean, `2` could not run at all. "Could not run" includes a
question asked of a graph nobody could report on: `doctor` answers 2 over a
graph a failed build wrote, an empty one, one a service contributed nothing to,
and one where most of a service's ways in were read no further than their
addresses. [`doctor`](#flowatlas-doctor) says why for each.

---

## Switches

Everything a person turns on or off, in one place: the flags that change what
is installed or how strictly a check fails, the configuration keys that do the
same for every run, and the environment. **On** means it happens unless you
say otherwise; **off** means it happens only when asked. Every other flag is a
bound or a choice of output, under its command.

**Setting up and serving**

| Switch | Default | Changes |
|---|---|---|
| `init --no-mcp`, `link --no-mcp` | on (registering) | leave the graph server out of each repository's `.mcp.json` |
| `init --git-hooks` | off | also install the git hooks that rebuild after a checkout or a merge |
| `init --agents` (with `--instructions`, `--hook`, `--shared`, `--review-skill`) | off | also write each assistant's guide, as `agents install` with the same flags |
| `agents install` | off until run | the guide: `.claude/skills/flowatlas/SKILL.md` and `.cursor/rules/flowatlas.mdc` in every repository |
| `agents install --instructions` | off | also the marked block in `AGENTS.md` (made where there is none), `CLAUDE.md` and `.github/copilot-instructions.md` (where they are) |
| `agents install --hook` | off | also the Claude Code search hook, edit hook and prompt hook, in `.claude/settings.local.json` |
| `agents install --hook --no-prompt-cards` | prompt cards on with `--hook` | leave the prompt hook out, and take out one written before |
| `agents install --shared` | off | the hooks in the committed `.claude/settings.json` instead of `settings.local.json` |
| `agents install --terminal` | off | the guide and hooks for an assistant with a shell and no graph server: each question's command with `--format json` |
| `agents install --review-skill` | off | also the review skill a person starts, `/flowatlas-review-change`: `.claude/skills/flowatlas-review-change/SKILL.md` |
| `agents install --force` | off | replace a guide or a block edited by hand, or a file of that name that is not flowatlas's (at the review skill's path, only with `--review-skill` too) |
| `hook install` | off until run | rebuild in the background after `checkout`, `merge` and `rewrite`; `--on commit` adds `post-commit` |
| `mcp --all-tools`, `"mcp": { "tools": "all" }` | off | list every tool, not only those the project can answer; `mcp.include` and `mcp.exclude` name tools to add or drop |
| `mcp --no-always-load`, `"mcp": { "alwaysLoad": false }` | on (the nine core tools load upfront in Claude Code) | defer every tool, the core ones too |
| `mcp --upfront <tools>`, `"mcp": { "upfront": [...] }` | all nine core tools | only these core tools load upfront |
| `mcp --no-resources`, `"mcp": { "resources": false }` | on (the `flowatlas://` resources are offered) | offer no resources, so Claude Code adds no resource tools for the server |
| `"mcp": { "rebuild": "on-change" }` | `off` | an answer that finds its files changed starts a background build, and the server reopens the new graph |
| `"mcp": { "pull": "on-start" }` | `off` | with a `remote`, the server pulls the team's graph when it starts |

**Building**

| Switch | Default | Changes |
|---|---|---|
| `build --no-cache`, `extract --no-cache` | on (the cache) | read every file again rather than reusing what has not moved |
| `build --watch` | off | keep the project open and rebuild after every change |
| `build --background` | off | build in a process of its own and return at once, the log in `<output>/build.log` |
| `build --skip-frontend` | off | leave out the services a frontend extractor reads |
| `build --on-pulled` | off | read the repositories checked out here and take the rest from the pulled graph |
| `extract --no-types` | on (types) | skip type collection, leaving the registry empty |
| `"adapters": { "auto": false }` | on (detection) | detect no adapter from the manifests; read with only those `adapters.force` names |
| `"builtInShapes": false` | on | stop standing hand-written declarations in for packages that are not installed |
| `"packageSources": false` | on | stop reading a package that is not installed from the repository that is its source |
| `"settingFiles": { "read": false }` | on | stop reading base addresses from the repositories' own files |

**Checking and failing**

| Switch | Default | Changes |
|---|---|---|
| `findings --fail-on <precision>` | never | exit 1 when a finding at `high`, `medium` or `low` (or surer) is listed |
| `findings --severity <level>` | errors listed, warnings counted | only the rows at `error` or `warning` (warnings listed) |
| `--format sarif` (`findings`, `doctor`, `contracts`, `rules`, `dead`, `cycles`, `diff`, `check`, `spec diff`, `spec --against`) | off | write a SARIF 2.1.0 log for code scanning; never changes an exit code |
| `doctor --strict` | off | exit 1 on a broken annotation, a contract error, a rule violation or growth past the baseline |
| `doctor --strict-runtime` | off | exit 1 on a failure traffic answered that the code does not declare, or one it declares that no request answered |
| `doctor --no-baseline`, `--no-contracts`, `--no-rules` | on | skip the growth check, the contract check, the rules |
| `doctor --accept` | off | write today's numbers as the baseline |
| `contracts --fail-on`, `rules --fail-on` | `none` (never) | exit 1 on a finding or violation at `error`, or at `warning` and worse |
| `spec --against … --fail-on`, `spec diff --fail-on` | `error` | the level that makes the exit 1: `none`, `error`, `warning` |
| `contracts --no-ignore` | off | report what `@ContractIgnore` excuses as ordinary findings |
| `"contracts": { "rules": { "disable": [...] } }`, `"contracts": { "ignoreEdges": [...] }` | none | turn contract rules off, or excuse crossings |
| `"doctor": { "markers": { "warnAsError": true } }` | off | an annotation warning fails `--strict` as an error does |
| `diff --fail-on-contract-break`, `--fail-on-rule-break`, `--fail-on-broken-call`, `--fail-on-api-break` | off | exit 1 when the revision introduces that kind of break |
| `diff --no-diagrams` | on (diagrams) | list each changed flow's steps without its Mermaid diagram |
| `diff --no-cache`, `--keep-worktrees` (also `check`, `spec diff`) | cache on, checkouts removed | read every commit again; leave the detached checkouts on disk |
| `diff --pulled` | off | compare with the team's pulled graph instead of a base ref |
| `spec --no-verify` | on (verifying) | do not read each document back through the reader of its kind |
| `spec --check`, `export … --check`, `docs --check` | off | write nothing; exit 1 when a committed copy differs from what would be written |
| `export … --include-heuristic` | off | also draw joins the linker only guessed, marked as such |

**Run time, output and what is kept**

| Switch | Default | Changes |
|---|---|---|
| `observe --listen [port]` | off | take OTLP/HTTP and `@nestjs/observe` posts on `127.0.0.1:4318` until stopped |
| `observe --allow-remote` | off | let `--host` bind an address other machines can reach |
| `observe --shapes` | off | read the JSON bodies a HAR or batch carries for their shape only and compare them with the declared types |
| `observe --no-samples` | on (samples kept) | keep no sample requests, and remove the ones the file holds |
| `observe --reset` | off | start the observed file again instead of adding to it |
| `visualise --editor-links <editor>` | off | make each `file:line` a link that opens it in `vscode`, `cursor`, `idea` or as a `file` link |
| `--no-color`, `NO_COLOR` | colour on a terminal | never colour the output |
| `--ascii` | off | plain prefixes instead of icons |
| `"log": { "questions": true }`, `FLOWATLAS_LOG_QUESTIONS=1` | off | keep the [question log](#the-question-log); `"text": true` keeps a search's words too |

The environment variables the tool reads are listed under
[Environment](#environment).

---

## Setting up

### `flowatlas link <repo...>`

Puts repositories into one project. Each argument is a path to a repository
root, the directory holding its `package.json`, or the manifest of a Python
project (below). Creates `flowatlas.config.json` if
there is none, and adds to it if there is.

Each repository's name and kind come from its manifest. Two repositories sharing
a package name are told apart by their directory. A repository already in the
project is reported, never duplicated.

**An application of a workspace that keeps one manifest (R180).** A monorepo
whose build tool keeps one `package.json` at the root, with its applications and
libraries under `apps/` and `libs/` and none of their own, is linked one
application at a time: `flowatlas link apps/orders`. A directory with no manifest
is taken as an application when it has a tsconfig of its own (`tsconfig.json`,
`tsconfig.build.json` or `tsconfig.app.json`) whose `extends` chain reaches a
tsconfig in the nearest directory above it that holds a manifest, and either the
workspace's own description names it as an application - `nest-cli.json` and
`angular.json` under `projects`, an older `workspace.json`, or a `project.json`
in the directory - or the root's manifest declares a framework a reader reads.
It is named as the description names it, or after its directory, and typed by
the root's manifest; a library of the workspace is still refused
(`fixtures/workspace-one-manifest`). A directory whose own `package.json`
declares no dependency of any kind - a name, the scripts that start it, empty
dependency sections - is read the same way when the root's manifest declares
some (R186): it is built with the root's dependencies and keeps its own name
and scripts, named by the description first and its own manifest next. One
dependency declared, of any kind, and its own manifest decides. `build` reads it with the root's manifest
and the libraries it imports (below, under "What a service is").

**A git submodule is linked as any repository (R233).** `flowatlas link
services/orders`, from the superproject's root, names and types it by its own
manifest. `init` proposes a superproject's submodules all at once (below).

**A Python service (P437).** A directory with a `pyproject.toml`, a
`requirements*.txt` (or `requirements/*.txt`, and what each takes in with `-r`),
a `Pipfile` or a `setup.cfg` that has `fastapi` among its dependencies is linked
as `fastapi`, under the name its manifest gives or its directory's. `setup.py`
is code and is not read. With a `package.json` beside it the type comes from
that, as it always did, and a line says that a FastAPI service is there too and
how to write it in `services` under a second name; `link` adds one service for
a directory. A Python project without FastAPI is refused, with its framework
and the way to join it: `"document": { "kind": "openapi", "path": … }` on a
service of its own (`fixtures/python-setup`).

| Flag | Default | Does |
|---|---|---|
| `--config <path>` | `./flowatlas.config.json` | where to write the configuration |
| `--no-mcp` | off | skip registering the graph server in each repository |
| `--dry-run` | off | say what would change and change nothing |
| `--suggested` | off | instead of paths, link the directory that fits each repository `doctor --missing` names (below); prints what it found first |
| `--scan <dir>` | none | with `--suggested`: also look in this directory, one level down; repeatable |
| `--db <path>` | the configured one | with `--suggested`: the graph the suggestion is read from |

```sh
flowatlas link ../admin-api ../bot ../web
flowatlas link ../new-service --dry-run
flowatlas link --suggested --dry-run
```

**`--suggested`.** Runs `doctor --missing` over the built graph, prints it, and
links the one directory that fits each repository it names, as `link <path>`
would. Where two directories fit one name, neither is linked: the line says so,
and the person names the path or narrows the search with `--scan`. With
`--dry-run` nothing is written. Rebuild afterwards: the joins are made by the
next `build`, never by the suggestion.

### `flowatlas unlink <name...>`

Takes services out of the project by name, and removes only the flowatlas entry
from each one's `.mcp.json`, leaving any other servers alone.

| Flag | Default | Does |
|---|---|---|
| `--config <path>` | `./flowatlas.config.json` | which project |
| `--dry-run` | off | say what would change and change nothing |

### `flowatlas init`

The zero-argument alternative to `link`: looks for repositories beside where the
configuration will go and asks which belong to the project. It looks one level
down from `--dir`, at each directory with a `package.json`.

**`--dir` may be one repository's root (R182).** A directory that is the root of
a checkout (it holds `.git`, a directory or a worktree's file) or of a workspace
(`workspaces` in its manifest, `pnpm-workspace.yaml`, `nx.json`, `turbo.json`,
`lerna.json`, `rush.json`) is read as the one repository it is, exactly as it
would be read as one directory under a folder above it, and `init` says so.
That is the quickstart run inside a monorepo, `cd shop && flowatlas init --dir
.`: its applications in `apps/` are proposed, each `repo` written as
`./apps/<name>`. Looked into one level down, its children - `apps/`,
`packages/`, `docs/` - are none of them a repository. Where the root offers
nothing that is read (a checkout with no manifest at its top), the folders
directly under it are looked into instead. A plain folder holding repositories
is looked into as before.

The packages of the workspace are not written into `sharedPackages`: their types are
read and compared without that (R256).

**With no `--dir` (R196).** `init` looks at the folders under the parent of the
configuration's folder, which is what a configuration kept inside one of
several sibling repositories wants. When the configuration's folder is itself a
repository or workspace root (the signals above) and no other folder beside it
looks like a repository - a `package.json`, a checkout, a workspace, a
deployment description, pages with their scripts - that folder is read instead,
as `--dir .` reads it: the quickstart run at a monorepo's root without `--dir`
proposes its applications, not whatever else the parent holds. One sibling that
looks like a repository keeps the parent. The first line says which it chose,
and the `--dir` that makes the other choice:

```
No --dir given: reading /work/shop itself, a repository or workspace root with no other repository beside it; pass --dir /work to look at the folders under it instead.
No --dir given: looking at the folders under /work, which holds 3 other repositories beside this one; pass --dir /work/shop to read it alone.
```

**A superproject is the applications in its submodules (R233).** A repository
whose `.gitmodules` names submodules that are applications is read as those
applications, at whatever depth each is kept, one named and typed by its own
manifest, and `init` says so first:

```
read as a superproject: 5 submodules in .gitmodules
```

`.gitmodules` is read as text; git is not run. With no `--dir`, `init` reads the
superproject from its root and from inside any of its submodules, and proposes
the same services. A submodule nested in another is read when it is checked out.
With `--dir` at a plain folder inside the superproject, each folder in it is
read by the submodules that the superproject's `.gitmodules` names below it, at
whatever depth (R260), and `init` says so:
`./platform/services: read as part of a superproject: 2 submodules of its .gitmodules are in this folder`.

Each submodule is asked for a Python manifest as well as a `package.json` (R260),
by the rules for a Python service below: one that declares FastAPI is
proposed, wherever it is kept, and one of another framework is named with how to
join it. A superproject whose submodules are all Python is read as one too.

The root itself is proposed beside them only when something of its own starts an
application: one of the entry files listed below that starts one, a start script
with a source folder of its own for a framework that starts itself (Next.js,
Angular), a deployment it describes, or pages with their scripts. What is in a submodule
says nothing of the root. A root whose manifest holds a command
line tool or migrations is named, with the `flowatlas link` that adds it. What
the root holds beside its submodules is proposed as in any repository. An
application with a `package.json` further down than the folders directly under the
root, up to three folders, is named with the command that adds it:

```
Not offered: api (./services/api), typed nestjs, further down in a folder of the superproject: only the folders directly under it are read; add it with `flowatlas link services/api` if it is a service.
```

One of a framework flowatlas does not know, or of none, is named `of an unknown type`
where it starts by itself: a `start` script, an entry file that listens, or a `dev` or
`serve` script in a package nobody can import. A plain library is not named.
More than five of them are counted by type in one line, and `--list-unknown` names each.

Two submodules whose services have one name are told apart by the folder each is in,
`orders` and `b-orders`, or by the scope in the name its `package.json` gives.

A submodule that is a library is named, not proposed. Where every submodule is
one (a vendored package, a documentation theme), the repository is read as it
would be without them. When it then holds nothing else, `init` names the
libraries and exits 2 without writing, as below; `flowatlas link <dir>` adds one
that is an application after all.

A submodule that is not checked out is an empty directory. It is never written
to the configuration; `init` names it with the command that brings it:

```
services/web is a submodule with no checkout: run git submodule update --init -- services/web
```

Every command `init` prints is written for the directory it was run in, whatever
`--dir` and `--out` say: inside `services/orders` that one is `git -C ../..
submodule update --init -- services/web`.

A path in `.gitmodules` that leaves the superproject, is git's own or goes
through a symbolic link is no submodule, as git makes none there. Neither is one
with a backslash, which means one thing on Windows and another elsewhere. `init`
names each and why. A service whose code or manifests name a library at such a
path is not compared by `diff`, `spec diff`, `visualise --diff`, `check` or
`check-change`: they say so, and the gates refuse. Move the submodule to a path
without it.

A service with submodules below it is read without those that are applications:
one that is a configured service or holds one, or that certainly starts by
itself. That is a framework started in its `main` file, or, in a package that
does not say how to import it, a `start`, `dev` or `serve` script with a command
that starts an application (`nest start`, `next dev`), or one that runs a program
(`node`, `tsx`) beside an entry file that opens a server. A script that compiles,
watches or shows a library is no start, and where nothing is certain the
submodule is read. Of an application only the files the service's imports reach
are read, and what deploys it - Terraform, SAM, serverless, CDK, Step Functions,
manifests - which is never left out on a guess; one that is not configured is a
`submodule-read-apart` row, one for each. Any other submodule is the service's own code and is
read as a plain folder is: a library, a schema. So is a Nuxt layer the application
is built with, whatever scripts it has, until it is configured as a service.

`submodules` in the service's entry decides it for good, by path relative to the
service:

```json
{ "name": "shop", "repo": ".", "submodules": { "libs/pricing": "part", "tools/admin": "apart" } }
```

`part` reads the submodule as a folder of the service, and `apart` leaves all of
it out, its deployment too. A submodule that is a configured service is read as
that service whatever is said here. A path that is no submodule is said by
`build`. flowatlas 0.8.1 and earlier reject a configuration that has
`submodules`, so everyone who reads the file, CI included, updates before it is
added.

A submodule that is part of a service and is not checked out is a
`submodule-not-checked-out` row, with both ways out - the command that brings it,
and `"apart"` above when the service does not need it - and `build`
says it by name. Which ones there are is taken from the repository's index, so an
empty folder is never read as code that was deleted. `doctor` also names one that
went since the build, and an answer of the graph server has it in `unread`.

**Finding nothing writes nothing.** When no repository is found, `init` says
where it looked - the directory as one repository, and how many folders
directly under it - names any folder one level further down that holds
directories with a `package.json` as the `--dir` to try (`src holds 5
folder(s) with a package.json: try --dir /work/shop/src`), and exits 2 without
writing. `--force` writes the empty configuration anyway.

**A workspace is several services, and `init` proposes each.** A repository that
declares one, through `workspaces` in its manifest or a `pnpm-workspace.yaml`, is
read as the services it holds: one per member that looks like an application,
and none for the packages those applications import, because a package is read
as part of whichever service declares it. A member whose own manifest declares
nothing takes the workspace root's manifest for the question of what it is, which
is the ordinary shape of a server whose dependencies are kept at the root. A
repository that declares no workspace, and a workspace with no application in it,
are one service. `fixtures/next-monorepo` is a workspace with one application in
`apps/web` and its handler bodies in `packages/`, and `init` pointed at the
directory holding it, or at the workspace root itself, proposes `web` and
nothing else.

A member that gives a framework away is still not proposed when it reads as a
library (R188): its manifest points `main`, `module`, `types`, `typings` or its
whole-package export (`"."`, or an `exports` string) into `dist`, `lib` or
`build`, no script starts it (`start`, `dev`, `serve`, or one of them with a
suffix such as `start:prod`), and none of `src/main.ts`, `src/index.ts`,
`src/server.ts`, `src/app.ts` (and their top-level and `.js` spellings) creates a
Nest application, calls `listen(` or `createServer(`; or a build tool's
description calls it a library. An export map of subpaths only is a server
compiled in place, not a library, and when unsure a member is proposed. `init`
names every member it took for a library in one line:

```
Took 4 workspace member(s) for libraries, not services: auth, mail, metrics, queue. Each exports its build output with no script or entry file that starts it, or a build tool describes it as a library; add one with `flowatlas link <dir>` if it is an application.
```

A member with other proposed members below it is the workspace of the
applications it holds, not one of them (R192): `apps/server`, a member through
`apps/*`, keeping the framework among its dependencies for the applications in
`apps/server/apps/*`, which are members through a pattern of their own. It is
proposed beside them only when one of the entry files above, its own, starts an
application (its scripts are not asked: a workspace of applications keeps
scripts that start them), and named in one line when it is not:

```
Took 1 workspace member(s) for workspaces of applications, not services: server (./apps/server, holding gateway, worker). Each keeps the dependencies of the applications below it and no entry file of its own starts one; add it with `flowatlas link <dir>` if it is an application.
```

One that is proposed is read without the folders of the services below it:
the build leaves the directory of every service configured inside another out
of the outer one's reading (R205, see `build`).

**A root of tooling is its folders (R205).** A repository that declares no
workspace, whose own manifest gives no framework away (scripts and development
tools only), whose entry files start nothing (the files above, at its top) and
which describes no deployment, is proposed as the folders directly under it
whose manifest gives a framework away - `client/` and `server/`, each typed by
its own manifest - and not as itself, whether `--dir` is the root or the folder
holding it. Before, it was one service typed from whichever nested manifest came
first, and read by one half's reader. A folder that reads as a library is named,
not proposed, and one line says what was chosen:

```
Read storefront (.) as the application(s) in its folders, storefront-client, storefront-server, each typed from its own package.json: its own package.json declares tooling only and no entry file of its own starts an application; add it with `flowatlas link <dir>` if it is one.
```

**A worker's broker client declared for the build (R205).** A manifest that
gives a directory away as a `worker` (P415) only through a broker client in its
`devDependencies` - a bundled worker keeps its client there, the bundler inlining
it - is typed `worker` when one of the directory's own source files imports the
client, and not when only its tests or a tool's configuration (`*.config.ts`)
do. Either way `init` says which:

```
Typed ingest (./ingest) worker from kafkajs, only in its devDependencies and imported by src/consumer.ts.
Did not type toolkit (./toolkit) as a worker: kafkajs is only in its devDependencies and none of its source files imports it (tests and tool configuration aside).
```

A workspace that keeps one manifest for everything (see `link`) is proposed as
the applications its build tool's description names - `nest-cli.json`,
`angular.json`, `workspace.json`, a `project.json` per project - each named as the
description names it, never the root, and none of its libraries. `--dir` pointed
at the directory those applications are kept in (`apps/`) proposes each one there
too (R180). An application with a stub manifest of its own (see `link`) is
proposed like one with none (R186), and a project the description names as an
application that `init` does not propose is named with the reason, one line
each: `Not offered: search (./apps/search), which nest-cli.json describes as an
application: its tsconfig does not extend the workspace root's.` Beside the
described applications, `init` also proposes the directories under the root,
three levels down, that hold a manifest of their own giving their framework
away - a Next.js front end in the same `apps/` as the Nest applications - each
typed by its own manifest, with nothing below one looked at again; a nested
workspace root among them is one application. A described application, what is
inside it and a described library are passed by, so nothing is proposed twice
(R187).

| Flag | Default | Does |
|---|---|---|
| `--dir <path>` | the parent of the output, or the output's folder when it is a repository or workspace root with no repository beside it, or the superproject it is in | the folder holding the repositories, or one repository or workspace root |
| `--out <file>` | `./flowatlas.config.json` | where to write the configuration |
| `-y, --yes` | off | accept every suggestion without asking. Required when the terminal is not interactive |
| `--force` | off | overwrite an existing configuration; write an empty one when nothing was found |
| `--list-unknown` | off | name every repository nothing reads, and every application `init` found too far down to offer, however many there are |
| `--no-mcp` | off | skip registering the graph server |
| `--git-hooks` | off | also install the [git hooks](#flowatlas-hook-install--status--remove) that rebuild after a checkout or a merge |
| `--agents` | off | also write each assistant's guide to when to ask the graph, as [`agents install`](#flowatlas-agents-install--status--remove) does |
| `--instructions` | off | with `--agents`, also the marked block in `AGENTS.md`, `CLAUDE.md` and the Copilot instructions |
| `--hook` | off | with `--agents`, also the Claude Code hooks (search, edit and prompt) |
| `--shared` | off | with `--hook`, in the committed `.claude/settings.json` |
| `--review-skill` | off | with `--agents`, also the `/flowatlas-review-change` skill a person starts |

Each `repo` is written relative to the configuration, so the project still loads
from another checkout — unless getting there climbs all the way to the root of
the file system, which is what a configuration written far from its repositories
does (`--out` in one tree, `--dir` in another). That one is written absolute,
rather than as `../../../../../../../Users/…`. `link` writes paths the same way.

**Many repositories nothing reads are counted, not listed.** Up to five are named
as below. Past that, `init` lists the services it will read, then counts the
rest: how many were recognised as a stack there is no reader for, by stack, and
how many it could not type at all, with what those have in common — how many
declare no dependency, are libraries, declare a workspace with no application in
it, or have no `tsconfig.json`, and the dependencies they declare most. Each is
still in the configuration, as `unknown`; `--list-unknown` names every one.

```
Wrote /work/flowatlas/flowatlas.config.json with 103 service(s):
  api  ../api  nestjs
  web  ../web  angular
  and 101 that nothing here reads:
No reader yet for 13 repositories: Astro (9), the Serverless Framework (4).
flowatlas reads repositories of type nestjs and … and react today.
Those repositories stay in the configuration and contribute nothing to the graph.
Could not tell the type of 88 repositories. Of those:
  88 have no tsconfig.json, so may hold no TypeScript at all
  61 declare no dependency at all
  the dependencies they declare most: lodash (22), axios (19), dayjs (12)
Detection is only a suggestion. Set the type by hand if you know it.
Run init again with --list-unknown to name every one; each is in the configuration with its type.
```

The type of a repository is read from its manifest: `@nestjs/core` makes it
`nestjs`, `@medusajs/framework` or `@medusajs/medusa` makes it `medusa`, `next`
makes it `nextjs`, `@sveltejs/kit` makes it `sveltekit`, `@remix-run/node` or
`@remix-run/react` makes it `remix`, `@react-router/dev` makes it `react-router`,
`nuxt` makes it `nuxt`, `@strapi/strapi` makes it `strapi` and `gatsby` makes it
`gatsby` (P327), `express`, `fastify` and `koa` make it each of those,
`@grpc/grpc-js` or `grpc` makes it `grpc` (a gRPC server written on the library
itself, read for its services and its calls), `@angular/core` makes it `angular`, `react` makes it `react`, `vue` makes it `vue`,
`svelte` makes it `svelte`, and anything else is
written as `unknown`. A repository of functions - one declaring
`@types/aws-lambda`, `aws-lambda` or `@middy/core`, or holding nothing a
framework gives away beside the deployment that declares its functions - is
`lambda` (see [Functions and routes declared in
Terraform](#functions-and-routes-declared-in-terraform)). A directory whose
Python manifest has `fastapi` among its dependencies is `fastapi` (P437, see
`link` for the files read): one beside the others, one below the root of a
repository of npm packages (`apps/api`, three levels down at most), and one that
is the directory itself. Where one manifest covers several directories that each
hold a file an application is started from, only the directory of the manifest
is offered, and a line names the others. Such a service is added to what is found
without it and changes nothing of that: a root with `fastapi` in its
`requirements.txt` over a React `client/` gives both. Where the root and a
folder in it both declare FastAPI, the root is taken if a `main.py`, `app.py` or
`asgi.py` outside the folder starts an application, otherwise the folder, and a
line says which and how to add the other. A FastAPI service beside the
repository does not change where `init` looks; a line names it. No code is
searched for `FastAPI(` to find a service. A Python project without it is not put in the configuration: up to five are named
with their framework (`flask`, `django`, `starlette` or `python`) and how to
join them by a document, more are counted, and `--list-unknown` names every
one. A directory with no
manifest at all that holds a page (`.html`) at its top and the scripts it loads
(`.js`, `.mjs`), and no TypeScript, JSX or component file, is `browser`: plain
browser code, read as **Plain browser code** below says (P284). A repository
built on a broker's client alone - `kafkajs`, `amqplib`, `amqp-connection-manager`,
`nats`, `@nats-io/transport-node`, `mqtt` or `bullmq`, with nothing above giving
it away - is `worker` (P415): read by the server reader with no routes to find,
its subscriptions its ways in and its publishes read as in any service. A
subscription is read wherever it is written (R191): in a class's method, in a
function or a `const` arrow, or at the module's top. Its consumer is the handler
it hands over - a function by name, the one function a callback only hands the
message on to, or a callback that does more as a function of its own, named for
the function it is written in and the call (`startReturns.consume@22`); a
handler nothing names is the function that subscribes, or the module's top
(`main.ts:top`), with a `consumer-handler-unresolved` row. One made when a class
is made is read as one in a method (R198): in its constructor (the constructor,
`<Class>.constructor`, stands for a handler that cannot be followed), in a get
or set accessor (`<Class>.<name>`, `<Class>.<name>=`), or in a field's value
(the field, `<Class>.<field>`); a publish written there is read too, a producer
of that member. A static member is read the same way (R207): a static field's
value is the field, a static block `<Class>.static`. A class written as an
expression is read as a declaration is, named by the `const` it is bound to
(`const Restocker = class { … }`: `Restocker.start`), and one declared inside a
function by its own name; each of its members - methods too - is a function of
its own, a handler reached by `this.<member>` or by the class's name followed to
it, and what it publishes is a producer of it. A class written as an expression
and held other than by a `const` of its own is named by where it is held
(R211): a property of a `const` object literal by its path
(`const crew = { Picker: class { … } }`: `crew.Picker.start`), the default
export of its file as `default` (`export default (class { … })`), and one
handed straight to a call by the call and its line (`register(class { … })`:
`register(arg 0)@62.start`), a name the class gives itself going first. A
class a CommonJS module exports is named by its export (R214):
`module.exports = class { … }` as `default`, `exports.Pruner = class { … }`,
`module.exports.Pruner = …` or `module.exports = { Pruner: class { … } }` as
`Pruner` (an ES module's `export default { Pruner: class { … } }` is
`default.Pruner`), as long as no `module` or `exports` of the code's own
stands in for Node's. A class declared `export default class { … }` with no
name is `default` too, in every id (it was `<anonymous@N>`). An element of a
`const` or exported array is named by its index (R217): `const pool = [class {
… }]` as `pool[0]`, `module.exports = [class { … }]` or `export default [class
{ … }]` as `default[0]`, `exports.pool = [ … ]` as `pool[0]`, nested as written
(`crew.shifts[1]`); a class a function of the repository returns by the
function, `makeWorker()` (`function makeWorker() { return class { … } }`,
`const makeWorker = () => class { … }`, `Workers.make()` for a method), where it
returns one class, object or array written in place. The broker reader and the
browser socket reader name a class by the same rule (core's `classHeldAs`), so a
class held in a property or handed to a call has one name in both; the browser
reader names a class nothing names by its line, `class@<line>`. One written
where no body is read still - a class nothing names (one held by a `let`,
assigned to a property of another value, after a spread in an array, one of
several classes a function returns), a method of an object no walk names - is a
`subscription-unread` row, never silence; its hint lists every way to name the
class. A publish written in a module's own statements - `await
producer.send(...)` or `nc.publish(...)` at the top of a script - is a producer
of the module's top, `<file>:top`, read and joined as any other publish (R198),
and so is a publish a helper makes whose channel the module's top hands it
(P267). A subscription made in a helper whose channel or handler is a parameter -
`function listen(subject, handler) { nc.subscribe(subject, { callback: (err, msg)
=> handler(msg) }) }`, a class's `on(subject, handler)` - is read at each call of
the helper, as a publish helper's is (R199): the channel that call hands in, read
there, and the handler it hands in, followed as above in the body the call is
written in, one consumer per call and channel, drawn where the call is. A call
whose channel is not read is a `channel-dynamic` row naming that call; a helper
nothing calls is read where it is written, with its rows; a helper handed on as a
value (kept in a record, handed to another function) is a `channel-dynamic` row
there, since a call through it is not followed. A regular expression a caller
hands a helper on a transport that subscribes by them (kafkajs) is read at that
call as a pattern, as one written in place is (R207). Behind a stream route, the
consumer drawn for a callback the route hands such a helper is kept beside the
route's relay - it is what runs on each message - and names the route in
`meta.relayedBy` (R207). A broker
client is asked about last, after the browser frameworks too, so a page holding an
MQTT client stays `react`; a Redis client alone is not a worker, because it is a
cache as often as a subscriber - give such a service a server type by hand and its
subscriptions are read (`fixtures/plain-workers`). Those eighteen
are every type there is. Hono and Telegraf have
no type of their own: they are frameworks the server reader finds inside a
repository whichever server type it is given, so a repository whose only
framework is Hono is
given any of the server types — `express` will do — and its routes are read. Where
the manifest names a framework there is no reader for — Astro or Solid —
`init` says so by name, and `build` repeats it on that repository's line:

```
web            skipped (no-extractor: Astro, no reader yet)
```

Where the manifest declares a framework it *can* read, the line says which type
to set instead, because a `type` the tool does not know — a typo, or a value
from before a reader existed — reads exactly like a repository with no reader:

```
api            skipped (no-extractor: looks like nestjs; set its type to "nestjs")
```

The repository stays in the configuration and contributes nothing to the graph.
Everything else in the project is still read and still joined; what is missing
is that repository's routes, calls and types. NestJS wins over Express in a
repository that declares both, since `@nestjs/platform-express` brings Express
with it and the Nest reader knows more about such a repository than the Express
one would.

**Plain browser code (P284, P310, P311).** A `browser` repository is read by
the browser reader for the requests its scripts send - `fetch` and
`XMLHttpRequest`'s `open(verb, address)`, with the body its `send` is handed
after it (P294) - the classic scripts of one page sharing their globals as the
browser runs them. Its functions are where a plain script keeps them, each a
function of its own named by where it is kept: an object's methods (`api.load`,
and `api.users.list` for an object inside it, three deep at most), a module's
default object's (`default.fetchUsers`), and a constructor's prototype's
members however the prototype is given them - `Store.prototype.load =
function`, `Store.prototype = { load() {} }`, `Object.assign(Store.prototype,
{ ... })` - as `Store.load`. A request written in one is drawn there, a request
followed out to its callers stops at one, and a call to one joins it: through
the compiler where it knows the member, and otherwise through the constructor of
each instance the receiver holds (a `new Store()` kept in a variable, handed in
or kept in a field), `this` in a prototype's member being an instance of its
constructor. The body of a wrapper the script runs at once - `(function () {
… })()`, `!function () { … }()`, an arrow, through `.call` or `.apply`, or one
kept in a `var` (`var shop = (function () { … })()`), two deep at most - is the
top of a script too, its functions and its objects' and prototypes' members
kept the same way, and a second function of one name in one file is told apart
by its line (`init@9`). What an assignment is given is kept where it says:
`window.x`, `globalThis.x` and `self.x` on the page (`x`, `x.m`),
`module.exports` and `exports.m` on the module (`module`, `module.m`), and what
a wrapper returns under the name it is kept in. A call through `require` joins
by the compiler; a call by a page name nothing declares - `shop.load()`,
`window.shop.load()`, `new Store()` for `window.Store = Store` - joins what the
page was handed under that name, `window.Shop = api` handing `api`'s members as
`Shop.*`; and `{ list }` or `{ list: list }` in what a module exports or a
wrapper returns names the function `list` - in every reading, a framework's and
the server's included, wherever the importer is read. A getter is a function
named by its property (`api.items`) and a setter by its property and `=`
(`api.items=`), an object's or a class's, run where the property is read or
written. A function the page runs once it has loaded -
`document.addEventListener('DOMContentLoaded', function () { … })`,
`window.addEventListener('load', …)`, `window.onload = …`, jQuery's `$(function
() { … })`, `$(document).ready(…)` and `$(window).on('load', …)`, and the
page's other load events, `pageshow` and `readystatechange` listened for,
`window.onpageshow = …`, `document.onreadystatechange = …` and jQuery 1's
`$(window).load(…)` and `.bind('load', …)` - is a scope as a wrapper run at
once is, and a function of its own besides (`onDOMContentLoaded`, `onload`,
`onready`, `onpageshow`, `onreadystatechange`), the one its requests are drawn
from. A wrapper run at once is a function of its own too - named by its own
name, the name it is kept under (`shop` for `var shop = (function () { …
})()`), else `wrapper` - so a request, a call or a click handler written at its
top, outside any function it keeps, is drawn from it. So is the top of a
script itself where it writes a call outside every function, wrapper and
load handler, or only `new`s a constructor or builds an object holding a
handler nothing keeps as a function of its own (`new Router({ '/items':
function () { … } })`, P341): a function of its own named after its file
(`boot.js:top`), a request or a handler written there drawn from it and a
call there joined; a `new` in a plain script draws a call to the constructor
function or the class's constructor (`Pulse.constructor`) it runs (P349)
(`fixtures/script-members`, `fixtures/script-wrappers`,
`fixtures/script-ready-handlers`, `fixtures/script-load-events`,
`fixtures/script-tops-plugin-configs`, `fixtures/script-tops-built-configs`,
`fixtures/wrapped-spread-providers-tops`).

A client with a browser build needs no import or install where a page of the
repository loads it by a script tag - a folder of the package's name or a file
of it (`axios.min.js`, `jquery-3.7.1.min.js`), never jQuery's slim build - or
where the script calling it declares the global for its linter: its own `/*
global axios */` comment, or the linter's configuration in its directory or any
above it up to the repository's root (`globals` in an `.eslintrc*`,
`languageOptions.globals` in an `eslint.config.*`, `env: { jquery: true }` or
`...globals.jquery`, a manifest's `eslintConfig`). The walk up stops at a
configuration saying `root: true` and at a flat configuration, which does not
cascade; of a directory's cascading files the first the linter takes is its
configuration; and an `overrides` entry's globals, or a flat configuration
object's, count only for the scripts its `files` name, less its `excludedFiles`
or `ignores` (an override's pattern without a slash names a file anywhere
below). What a configuration names is read with it, under the `files` it is
named in: a cascading `extends` - a file by its path, or a shareable
configuration installed under `node_modules` by its short name (`shop` is
`eslint-config-shop`, `@acme/web` is `@acme/eslint-config-web`), or a plugin's
configuration (`plugin:shop/browser` is `configs.browser` of
`eslint-plugin-shop`, its `configs` spread from another object, built by
`Object.assign` or written after the plugin is, the last write winning,
P341, built by a function the plugin declares or written through
`module.exports.configs.x` or `exports.configs.x`, P349), the linter's own not read - and a module a flat configuration takes
in by a name it imports or requires and reads as a value (`...shared`,
`[base, { … }]`, `tseslint.config(base, …)`; a named import, `import { base
} from …`, reading that export alone, and members taken off the module,
`lib.configs.browser` or `require('x').configs.browser`, those members
alone, P341), and a plugin's
configuration a flat object's `extends` names by text (`'shop/browser'`, the
plugin its `plugins` hands under `shop`); a plugin, a parser or a processor
merely handed over is no configuration. Each is a file or an installed
package's entry inside the repository - `node_modules` is looked for up to
the repository's root, or the workspace declaring it, and no further - four
deep at most. A flat object writing
`ignores` and nothing else beside a `name` ignores those files for every
object, so they declare nothing; one writing `ignores` beside `globals` is for
every file but those. A CommonJS script's `const axios = require('axios')` is the client's
import. The global is then the installed client: axios, whose
`axios.create(...)` makes an instance as an import's does; jQuery's and Zepto's
`$.ajax` (its address or settings, the verb under `method` or `type`, `data`
the body - the query of a `GET` or a `HEAD`), `$.get`, `$.post` and
`$.getJSON` (whose data is the query, a callback in its place neither);
superagent's verb methods and superagent called as a function (`request('POST',
url)`, `request(url)` a `GET`), with the body handed to `.send` and the query to
`.query` along the chain - what `.send` hands a `GET` or a `HEAD` being its
query too, as superagent writes it into the address; ky; and the `unfetch` ponyfill, read as `fetch`. A
name the repository declares is its own, whatever it is called, and a wrapper's
parameter is what the wrapper is run with: `$` in `(function ($) { … })(jQuery)`
and in `jQuery(function ($) { … })`. A client's global called by a request's
spelling (`axios.get(url)`, `ky.post(url)`, `$.ajax(…)`, `ky(url)`, or a
wrapper's parameter handed it and called, `(function (load) { load(url);
})(unfetch)`) with nothing saying the page has it - no import, no script tag, no comment, no linter global, and
nothing in the repository declaring the name - is not read as a request, and
an `api-client-global-undeclared` row says so at the call, naming in
`meta.unfollowedConfigs` what the script's linter configuration names and
could not follow (not installed inside the repository, a name nothing
imports, a plugin keeping no such configuration, members written in a way not
read; P341).

**A repository that is a server and a browser in one directory declares the
server.** Set `type` to `nestjs`, `express`, `fastify`, `koa` or `nextjs` — not to
`react` or `angular` — and the browser half is read as well: that reader opens
every kind of TypeScript source and hands the screens, the actions and the
requests to whichever frontend adapter recognises the manifest, so one reading
produces both halves and joins the requests to the routes that answer them. The
reverse does not hold. `react` and `angular` are for a repository that is only a
browser; asked of a full-stack one they read the screens and leave the data
layer, the brokers, the wrapping chain and the contract types on the floor.

This is what `init` and `link` suggest, so accepting the suggestion is enough,
and a repository that declares both halves is told why:

```
web            skipped (no-extractor: looks like koa; set its type to "koa"
               (it declares react as well, and the koa reader reads both halves))
```

For `express`, `fastify` and `koa`, and for Hono inside any server repository,
what is read is the route as the code registers it — the verb, the path, the
handler, the router it is declared on and the prefix that router is mounted
under, however many mounts deep — together with the middleware in front of it,
including middleware installed on an application above the mount and inherited
through it. That is what makes the route audit answer on these repositories
rather than defer to a person. The shapes that registration is really written in
are read too, each held by a fixture:

- an application declared by a chain, `express().disable('x-powered-by')`, which
  is still that application (`fixtures/express-chained-app`);
- a list of paths, `get(['/items/:id', '/i/:id'], handler)`, which is one way in
  per path, written in place or named elsewhere (`fixtures/express-path-array`);
- a mount through a published helper, `app.use(mount('/api', api))` from
  `koa-mount`, with or without the prefix (`fixtures/koa-mount-helper`). A helper
  the repository wrote itself cannot be described, so a route under one is a row
  naming the call the path is inside;
- one mount over a collection of applications that plugins add themselves to,
  followed back to the calls that fill the collection
  (`fixtures/koa-plugin-registry`). A collection a package publishes cannot be
  enumerated, and is one row naming the collection and the mount;
- a named handler handed to a wrapper the repository declares,
  `asyncMiddleware(getVideo)`, whose handler is `getVideo`, and a factory called
  with values, `rateFactory('like')`, whose handler is what the factory builds
  (`fixtures/express-wrapped-handler`). A factory handed a function, or a wrapper
  handed a list, keeps no handler and says so, because it cannot be told from one
  more wrapper;
- a handler handed to a wrapper after a name or options, or before options —
  `withSpan('getLoan', getLoan)`, `traced({ name: 'createLoan' }, async (req, res)
  => …)`, `instrument(returnLoan, { segment: 'returns' })` — inline or through a
  `const`, which lands on the handler like any other wrapper
  (`fixtures/express-traced-handlers`). The rule for what a wrapper is, is the
  one the Lambda reader follows a handler by too; see
  [Functions and routes declared in Terraform](#functions-and-routes-declared-in-terraform);
- an application in a repository whose dependencies are not installed, where the
  framework's types resolve to nothing. The source still says what the value is —
  `import express from 'express'` and `const app = express()`, or
  `const express = require('express')` whole or destructured (P281) — so the
  application is recognised from that. A route on an application the
  framework's own maker made right there - `express()`, `Router()`,
  `new Koa()`, `Fastify()`, `new Hono()`, imported or required from the
  package itself, through a chain that answers with the application
  (`express().disable(...)`), held by a `const`, a `let` nothing assigns
  again, a property every write of which is known, made inside its class or
  its object's module and direct (a field, `catalog.router`, a JavaScript
  `this.app = express()`), or a parameter every caller of which hands a
  direct value or leaves a maker default - callers found by name, through
  imports and aliases, and through every `import()` of the function's module,
  a map of lazy imports included (P346, P350, P354) - carries what a typed
  route carries, and so do the joins on it: that call is the value, not an
  account of it. A field declared with no value and given one by the
  constructor is recognised from that write, and an application arriving as
  a parameter is placed where every value its callers hand it is. Every other
  route read that way - off an annotation, a destructured member, a class of
  the repository, a function's answer, a parameter a caller the reading cannot
  see may hand, a property something unplaced may write - carries `heuristic`
  confidence, because it rests on what the author wrote rather than on what a
  compiler checked, and so does a route placed through a mount written on
  one (`fixtures/express-not-installed`,
  `fixtures/express-maker-direct-and-stated`,
  `fixtures/script-modes-workspace-make-fields`,
  `fixtures/maker-held-by-property-parameter-constructor`).

A path assembled at run time is reported rather than placed at a guessed
address. A route under a mount whose path could not be read has a row of its own,
`route-mount-unread`, and a reading that placed some routes and not the rest says
how many in `entry-http-routes-unplaced`, so a partial read never looks like a
repository with fewer routes.

**Vue, Nuxt and Svelte (P233).** A component written in a file of its own
format is read through its scripts. Each `.vue` or `.svelte` file is handed to
the checker as a TypeScript file beside it holding its `<script>` blocks where
they are, everything else turned to spaces, so every line and column is the
component's own and every id, position and row names the component file; an
import of `./X.vue` resolves to it, so a component's functions are followed
like any module's. A component is a `ui_component` whose code is its whole
script: what `<script setup>` does when the component is shown - a
`useFetch`, a store it reads, a composable it calls - is the component's, and
each function the script declares is a function of its own.

The markup's event bindings are its clicks: `@click="save"`,
`v-on:submit.prevent="send(form)"`, `@custom-event="…"`, Svelte 4's
`on:click={save}`, Svelte 5's `onclick={save}` and `{onclick}`. Each is a
`ui_action` at the binding, with a `handles` edge to what it runs: a function
of the script or one it imports, a method of the Options API (`methods`, or a
function its `setup()` returns), an action of a store the script holds
(`orders.add(id)`), every call of a handler written as statements. A binding
that only assigns runs the component; one naming a function the component
does not have is a row, `template-handler-not-found`. Bindings that fire while
a person types - `@input`, `@change`, `@keyup` - are not ways in, nor are
`v-model`, `bind:` or a displayed value.

A Pinia store (`defineStore` with `actions`, or a setup function whose returned
functions are its actions) and a Vuex store (`createStore` with `actions` and
namespaced `modules`) have their actions as functions, and a call to one -
`orders.add()` on the store a `useOrders()` returned, `dispatch('orders/add')`
- is drawn without the library installed. A call to what a composable handed
back (`const { load } = useOrders(); load()`) is a call into the composable.
Requests are read as the React reader reads them, with Nuxt's `$fetch`,
`ofetch`, `useFetch` and `useLazyFetch` beside `fetch` and axios.

Vue Router's routes - an object with a `path` and a `component`, under a
parent's `children`, the component imported or `() => import('./X.vue')` -
make a component a screen at that address, as do Nuxt's `pages/` (`[id].vue`
is `:id`, `index` the folder's own, a `(group)` nothing) and SvelteKit's
`+page.svelte`. Nuxt's server is Nitro's: a file under `server/api` answers
under `/api` and one under `server/routes` at the root, with the verb from its
name (`orders.get.ts`, `[id].delete.ts`) or every verb without one; its
handler is the function handed to `defineEventHandler`, what it reads is read
off `readBody`, `readValidatedBody`, `getQuery` and `getRouterParam` whether
imported from `h3` or global as Nuxt makes them, `throw createError({
statusCode })` is a failure of that status, and every file under
`server/middleware` stands in front of every route. A Nuxt application is
both halves of one service (type `nuxt`): a page's `$fetch('/api/orders')`
joins to its own `server/api/orders.get.ts`. Neither framework needs to be
installed (`fixtures/vue-spa`, `fixtures/nuxt-full-stack`,
`fixtures/svelte-components`).

**Aliases and imports a framework generates (P240).** Nuxt and SvelteKit name
their aliases for the compiler in a tsconfig they write on `nuxi prepare` and
`svelte-kit sync` - `.nuxt/tsconfig.json`, `.svelte-kit/tsconfig.json` - and
no repository commits it. Where that file is not there, the aliases are read
as each framework documents them, so an import through one resolves as it
would after the framework ran:

| Framework | Aliases | Read from the configuration, when written as literals |
|---|---|---|
| Nuxt 3 | `~` and `@` the root, `~~` and `@@` the root, `#shared`, `#app` | `srcDir`, `serverDir`, `alias` |
| Nuxt 4 (or `future.compatibilityVersion: 4`) | `~` and `@` `app/` (the root without one), `~~` and `@@` the root, the server beside `app/` | the same |
| SvelteKit | `$lib` to `src/lib` where it is there | `kit.files.lib`, `kit.alias` |

Nuxt also imports some names for a file that uses them with no import line,
and those are read as imports of the files that export them: in the
application, what `composables/`, `utils/`, `@pinia/nuxt`'s `stores/` and
`imports.dirs` export (top-level files and each folder's `index`, a default
export by its file's name in camel case), and `shared/utils` from Nuxt 4; on
the server, what `server/utils/` exports, and `shared/utils`. A name only a
template names is imported too, so `@click="clearBasket"` reaches
`utils/basket.ts`. The import is added after the file's last line, so no
position moves, and only where the file does not declare or import the name
itself; `#imports` is a module of the same names. `imports.autoImport: false`
turns it off. A name two of those files export is joined to neither, and is a
row (`implicit-import-ambiguous`).

What the repository says itself always wins. A `paths` key the tsconfig names
is never replaced, and where the generated tsconfig is there its aliases are
the ones read. A solution tsconfig (`files: []` and `references`, as Vite and
Nuxt 4 scaffold it) lends the aliases of the projects it refers to, and
`resolve.alias` in `vite.config.*` is read for any alias no tsconfig names.
`$app/*`, `$env/*` and Nuxt's `#app`, `#build`, `#components` are the
framework's own modules, so an import of one that does not resolve says the
framework is not installed rather than naming a package called `$app`.

Each reading is said once per repository, as a note: `aliases-from-convention`
(the generated tsconfig is not there), `aliases-from-config` (a solution
tsconfig's projects, a Vite configuration) and
`implicit-imports-from-convention` (how many names, in how many files). A
setting written as code is a row naming it, with the default read in its place
(`framework-setting-dynamic`).
Next.js, Remix and React Router write their aliases in the tsconfig they
scaffold, so nothing is generated there to miss (`fixtures/nuxt-full-stack`,
`fixtures/nuxt4-layout`, `fixtures/svelte-components`, `fixtures/vue-spa`).

**Nuxt layers (P243).** A Nuxt application is also every layer it is built
with, and each local one is read as part of it: a directory of `layers/`
(registered by itself since Nuxt 3.12), and each `extends` entry the
repository holds - a path (`'./base'`, `'../ui-layer'`, `['./theme', { meta }]`)
inside the repository or the workspace the application is in, or a package of
that workspace by its name - with the layers each of those extends in turn.
Every layer is read under the application's version, so a layer's code is in
its own `app/` on Nuxt 4 where it has one, and its server beside it. Its
`pages/` are screens, its `server/api` and `server/routes` are routes,
`server/middleware` stands in front of them, its `composables/`, `utils/`,
`stores/`, `imports.dirs` and `shared/` give the names the application uses
unimported, and its `alias` entries are the application's. A layer outside the
application's directory is part of the service as a package it declares is,
and its files are named from the application: `../ui-layer/pages/catalog.vue`.

Two parts that give one page address, one route or one name follow Nuxt's
order: the application first, then `layers/` from Z to A, then each `extends`
entry followed by what it extends. The higher one's is used and the other is
a note (`framework-layer-overridden` for a page or a route,
`implicit-import-overridden` for a name); two files of one part that give one
name stay `implicit-import-ambiguous`. `#layers/<name>` aliases a directory of
`layers/`. In a layer as in the application, `~` and `@` are the
application's code, as Nuxt resolves them: an import a layer writes with one
for a file only the layer has is a row (`framework-layer-alias`), not a join
to the layer's file. Which layers were read is one note
(`framework-layer-read`). A layer that is not read is a row saying why
(`framework-layer-unread`, `meta.why`): `remote` (`github:`, `gh:`, `gitlab:`,
a URL), `dynamic` (`extends` written as code), `installed` (a package from a
registry under `node_modules`), `not-installed`, `missing`, `outside` the
repository and its workspace (`fixtures/nuxt-layers`), `service` (a git
submodule configured as a service of its own, which its routes belong to). A
layer kept as any other submodule is read as one in a plain folder is (R233).

**Nuxt modules, `dir` and environments (P251).** A Nuxt module runs when the
application builds and adds what no file says, so the modules of the
repository are read for it, as syntax and never run: each file of a part's
`modules/` (`modules/*.ts`, `modules/*/index.ts`, or the directory
`dir.modules` names), each entry of a part's `modules` that is a path from that
part (`'./tools/reports'`, `'~/modules/x'`), and each that is a package of the
workspace by its name, read at its manifest's source entry or at
`src/module.ts` as the module builder lays one out. In a module's file, each
call of Nuxt's kit is read where its argument is a literal or a path built from
the module's own file (`createResolver(import.meta.url).resolve('./runtime')`,
a `resolve` taken from it, `resolve(__dirname, ...)`,
`fileURLToPath(new URL(..., import.meta.url))`, or a name holding one):
`addImportsDir` and `addServerImportsDir` give the names a directory exports to
the application or to the server, `addImports` and `addServerImports` one name
from one file, `addServerHandler({ route, method, handler })` is a way in
declared at the call (`meta.registration: module/addServerHandler`) and one
with no route or `middleware: true` stands in front of every route,
`extendPages` (and the `pages:extend` hook) adds a screen,
`nuxt.options.alias[...] =` an alias over the configuration's (`||=` only
where it names none), and `installModule` reads another module. A module's
names rank with the part that registers it; a call written under a condition
of its options is read or left out as those options say, and read as made and
named in the note where they cannot be read (P255). `addComponentsDir`,
`addComponent`, `addRouteMiddleware` and `addServerScanDir` are read as below. An addition whose
argument is code, or a plain relative string, is a row
(`framework-module-unread`, `meta.why: addition`); so is a `modules` entry
written as code (`dynamic`), written in the configuration itself (`inline`), a
path to nothing (`missing`) or `outside` the repository. Which modules were
read and what each adds is one note (`framework-module-read`). A module
installed from a registry is a package's code and is named in a note
(`framework-module-installed`), with what it adds for the few whose additions
are fixed, documented and their own package's (`@vueuse/nuxt`, `@nuxt/image`,
`@nuxt/icon`, `@nuxt/fonts`, `@nuxt/eslint`, `@nuxt/devtools`,
`@nuxtjs/tailwindcss`, `@nuxtjs/color-mode`); `@pinia/nuxt`'s `stores/` is read
as before. `dir.pages`, `dir.layouts` and `dir.middleware` are read under each
part's `srcDir`, `dir.shared` and `dir.modules` under its root: the pages are
where `dir.pages` puts them (and only a file under that directory is a page),
`#shared` and the shared names are where `dir.shared` puts them. Every
configuration is read as the production build reads it, `$production` and
`$env.production` laid over the rest; development and each name `$env` writes
are read too and compared, and how each differs - a layer, a module, a part's
directories or settings - is one note (`framework-environment-differs`)
(`fixtures/nuxt-modules`).

**Child components, layouts and route middleware (P255).** A tag in a
component's markup that names a component of the repository is a `calls` edge
from the component that writes it to the one it names, at the tag, `static`,
with `meta.renders` the tag as written: rendering `<CartBadge />` runs that
component, so a screen's flow reaches what its children request. A tag is
resolved as its framework resolves it: in Vue, a name the script imports
(`<script setup>`, and the Options API's `components: { ... }`), then one an
application registers for every template (`app.component('Name', X)`, a Nuxt
plugin's `nuxtApp.vueApp.component(...)`), each in the spelling written or
camelised and capitalised (`<cart-badge>` is `CartBadge`), and
`<component :is="X">`; in Svelte, an import (and `<svelte:component this={X}>`);
in JSX, the checker's declaration, through `memo`, `forwardRef` and
`lazy(() => import(...))` - a component a router shows at an address
(`<Route element={<X />}>`, `{ path, element }`) stays a screen of its own. In
Nuxt a tag also names a file of a components directory by its path, as Nuxt
names one: every part's `components/` (`components/global`,
`components/islands`), or what its `components` setting lists with each
directory's `prefix` and `pathPrefix: false`, and each directory or component
a module of the repository adds (`addComponentsDir`, `addComponent`); a
folder is part of the name (`components/base/Card.vue` is `BaseCard`), the
`Lazy` prefix is the same component (`meta.lazy`), and `.client`/`.server`
files of one name are both drawn. Where two parts give a name the higher
part's is used and the other said (`framework-layer-overridden`); two files
of one part giving one name are neither, and a row. A tag written in
PascalCase that names nothing the file imports or registers and nothing the
framework does is a row (`component-unresolved`, folded); the framework's own
(`<NuxtLink>`, `<RouterView>`, `<ClientOnly>`), the components of a known
installed module (`<NuxtImg>`) and a lower-case tag with a hyphen, which HTML
reads as a custom element, are not.

A Nuxt page goes through Nuxt's router on its way to being shown: every route
middleware in front of every page (a `.global` file of a part's
`middleware/`, or one a module adds `global: true`), in the order Nuxt runs
them, then each the page names in `definePageMeta({ middleware: [...] })` in
its order, then its layout - the one `definePageMeta({ layout })` names,
`default` where it names none, none for `layout: false`, and the one
`<NuxtLayout name>` names in `app.vue` for every page. Each is a `calls` edge
from the page with its place in that order (`meta.middleware` or
`meta.layout`, `meta.order`), so a flow from the page walks them as the router
runs them. A middleware is the function its file's default export hands
`defineNuxtRouteMiddleware`; a middleware and a layout are found by the names
Nuxt gives them (`middleware/myAuth.ts` is `my-auth`, `layouts/admin/panel.vue`
is `admin-panel`) in every part, the higher part's over a lower one's, a
module's `addRouteMiddleware` after them unless it says `override`. A name
that matches no file is a row (`route-middleware-unresolved`,
`layout-unresolved`, `meta.why: missing`), as is one written as code
(`dynamic`) and a layout named where `app.vue` renders no `<NuxtLayout>`
(`unrendered`). `<NuxtLayout name="x">` in another component draws it as a
child.

A directory a module adds with `addServerScanDir` is read as `server/` is:
the routes of its `api/` and `routes/`
(`meta.registration: module/addServerScanDir`), its `middleware/` in front of
every route, and its `utils/` as names the server uses with no import.

A module's options decide a condition it is written under where they can be
read: `defu` of the options its `modules` entry hands it
(`['./modules/x', { enabled: false }]`), what the configuration writes under
its `meta.configKey` (every part's, merged), and its `defaults`; a condition of
those options (`options.x`, `!`, `&&`, `||`, `??`, `===` and `!==` against a
literal) in an `if`, `? :`, `&&`, `||` or an earlier `if (...) return` is
evaluated, and a call it rules out is not read, is named in the note and is a
note of its own at the call (`framework-module-skipped`). A
workspace module whose manifest names only a build (`dist/`) is read from the
source of that build: a `source` condition or field, the build's source map,
or the file of `src/` in its place (`dist/kit.mjs` is `src/kit.ts`)
(`fixtures/nuxt-components`, `fixtures/vue-components`).

**Layouts, plugins, async components and Nitro's tasks (P258).** A SvelteKit
page (`+page.svelte`, and `+page@x.svelte`, which is the page of its folder)
goes through every layout up its route tree, the root's outermost: a
directory with a `+layout.svelte`, `+layout.ts` or `+layout.server.ts` is a
layout of every page below it. Every `load` runs before anything is shown -
each `+layout.server` load root first, the page's `+page.server` load after
them, then each `+layout` load and the page's `+page` load - and then each
layout's component wraps the page. Each is a `calls` edge from the page with
`meta.order` (`meta.load: server | universal` and `meta.layout` or
`meta.page`, the route id; `meta.layout` alone for a component), so a flow
from the page reaches what its layouts load and request; a server load is
the handler of the route it answers, so the page's flow reaches the server
half too. A `@` resets the chain: `+page@(app).svelte` is wrapped by the
layout of the `(app)` directory and those above it, `+page@.svelte` by the
root's alone, and a `+layout@x.svelte` resets what wraps it the same way. A
reset that names no directory above the file is a row (`layout-unresolved`,
`missing`).

A component library a plugin installs registers its components by name, in
its package: `app.use(Vuetify)` gives every template `<VBtn>`. A small table
says which names common libraries register - Vuetify (`V` and a capital),
PrimeVue (its own component names, which share no prefix), Element Plus
(`El`), Naive UI (`N`), Quasar (`Q`), Ant Design Vue (`A`) - and a library is
installed where the repository declares its package or a Nuxt module that
installs it, whichever way it registers it. A tag of an installed library,
and a name `app.component('Button', Button)` registers from a package, is the
library's: no edge and no row. A plugin `app.use(X)`,
`nuxtApp.vueApp.use(X)` or `Vue.use(X)` installs from a package the table
does not know may register anything, so a PascalCase tag that names nothing
stays `component-unresolved`, and the row says which plugin may register it
(`meta.plugins`). A plugin of the repository's own is read where it
registers what it registers (`install(app) { app.component(...) }`).
`defineAsyncComponent(() => import('./X.vue'))` and
`defineAsyncComponent({ loader: () => import('./X.vue') })` are the
component they load, held in a name of the script, in `components: { ... }`
or registered for every template.

A Nuxt plugin - a file of a part's `plugins/` (or `dir.plugins`), or one a
module adds with `addPlugin` - may add a route middleware when the
application starts: `addRouteMiddleware('name', fn)` is a named one, and
`addRouteMiddleware(fn)` or `{ global: true }` one in front of every page,
after every global one the build adds, in the order Nuxt runs the plugins
(those modules add, then each part's, the lowest part first, each in the order
of its files). A page that names one is walked through it, and a plugin's
named middleware takes the place of a file's of the same name, as it does
when the application runs. The middleware is the function written in place,
or the one a name of the plugin holds (`defineNuxtRouteMiddleware(...)`
unwrapped); a name or a function written as code is a row at the call
(`route-middleware-unresolved`, `dynamic`).

Nitro's plugins run with every request: a file of a server's `plugins/` - a
part's, and one of a directory a module adds with `addServerScanDir` - and a
plugin a module adds with `addServerPlugin`, in the order Nitro runs them
(the modules' first). Each `nitroApp.hooks.hook('request', fn)` is a step in
front of every route, ahead of `server/middleware` (a `middleware` node
labelled with the plugin and the hook, `source: server/plugins`), and each
`beforeResponse` and `afterResponse` hook one behind it (an `interceptor`). A
file of a server's `tasks/` is a task: a way in of its own of the kind
`task`, keyed by the name Nitro gives it - its path below `tasks/`, `/` read
as `:` (`tasks/db/migrate.ts` is `db:migrate`) - whose handler is the `run`
`defineTask({ ... })` defines; one that defines none is
`fs-route-handler-not-read`. `runTask('db:migrate', { payload })` is a
producer that starts the task by its name (`meta.starts: task`, joined as a
deployed name is joined, its `payload` compared with what `run` is handed),
and each expression of `scheduledTasks` (Nuxt's `nitro.scheduledTasks`,
Nitro's `scheduledTasks`) is a `cron` way in that reaches each task it lists
(`meta.reaches`); a name no task gives is `reference-not-found`. A task is
triggered from outside the graph as a cron job is, so `dead` does not call one
nothing reaches dead.

In a module's condition `nuxt.options.dev` and `nuxt.options._prepare` - read
on the name `setup`'s second parameter holds - are `false`: the production
build is the one read (P251). A call only development makes is not read, and
its `framework-module-skipped` note says so (`meta.why: development`)
(`fixtures/sveltekit-layouts`, `fixtures/vue-plugins`,
`fixtures/nuxt-plugins-tasks`).

**Route middleware outside a plugin, the libraries' own prefixes, and Nitro's
tasks flag (P262).** Nuxt runs its plugins, makes its first navigation, and
then sets up the root component, so an `addRouteMiddleware` at the top of
`app.vue`'s setup (`<script setup>` or `setup()`), or at the top of a function
of the repository that setup calls there (a composable, and the ones it calls
in turn), adds a middleware once, for every navigation after the first: read
as a plugin's is, after every plugin's, its edge saying where it was added
(`meta.setup`, the root component; `meta.addedIn`, the file of the call;
`meta.firstNavigation: false`). Anywhere else - a page's or a child's setup,
a handler, a callback, a composable nothing at startup calls - it is added
only when that code runs, so which navigations it stands in front of is not
in the files: a row at the call (`route-middleware-unresolved`,
`meta.why: scoped`, info), and a page that names a middleware only such a call
adds says the same rather than `missing`. A module's own `addRouteMiddleware`
is its kit's, read with the module (P255).

The table of libraries holds Nuxt UI (`U`, `@nuxt/ui` and `@nuxt/ui-pro`)
beside the six of P258, and reads a prefix the application sets: PrimeVue's
`primevue.components.prefix` (its Nuxt module) or the `prefix` /
`components.prefix` its resolver is handed in the bundler's configuration
(`PrimeVueResolver({ prefix: 'P' })`), and Nuxt UI's `ui.prefix` or the
`prefix` of the plugin imported from `@nuxt/ui/vite`. Under a prefix, the
library's names are the prefixed ones (`<PrimeButton>`), and its own name
alone (`<Button>`) names nothing. A prefix written as code names nothing
either, and a tag that names nothing says which setting may register it. A
library is installed where the manifest declares it or where any part's
`modules` names its Nuxt module (a layer's included), and a library's module
is a known module of the `framework-module-installed` note.

Before Nitro 3, a task is built only where `experimental.tasks` is on -
`nitro.experimental.tasks` of any part's Nuxt configuration, the
application's first, or Nitro's own `experimental.tasks`. Where it is not,
every `task` and `scheduledTasks` way in is still drawn, its code there to
read, and carries `meta.enabled: false`, and one note says the build registers
none of them (`framework-feature-off`): `runTask` finds no task by its name,
and the schedules run nothing. Written as code, the flag is a
`framework-setting-dynamic` row and the tasks are read as built. Nitro 3 (the
`nitro` package, which the server reader now detects) needs no flag
(`fixtures/nuxt-startup-names`).

A SvelteKit configuration takes no port of its own (`sveltekit()`, Remix's
`vitePlugin()`): the dev server's port is `vite.config.*`'s `server.port`,
which P254 reads in every form the file is written (`defineConfig({...})`,
a function returning one). Astro's `--host` and `server.host` choose an
interface, not a port, and join nothing.

**Navigations, and a middleware the root component adds once mounted
(P265).** `navigateTo(...)` - in a page, a component, a route middleware or a
composable - and `<NuxtLink to>` (or `<RouterLink>`) in a template are joined
to the page each shows: a `calls` edge from the function that navigates (the
handler it is written in, the middleware, or the component for a link and a
call at the top of its setup) to the page's component, `static`, with
`meta.navigates` (the address or name written), `meta.route` and
`meta.page` (the page's), and `meta.byName`, `meta.replace`, `meta.link`
where they apply; a `return navigateTo(...)` in a route middleware is a
redirect (`meta.redirects: true`). What the page is, is the router's answer: a
path is matched against every page's address, a static segment before a
parameter before a catch-all, a template's `${…}` standing for a parameter;
a name (`{ name, params }`, `:to="{ name: '...' }"`) against the name Nuxt
gives a page from its file under `pages/` (`orders/[id].vue` is `orders-id`,
`orders/index.vue` is `orders`, a route group left out) or the one
`definePageMeta({ name })` writes. An address with a host, or one navigated to
with `{ external: true }` (`external` on a link), leaves the application: a
`navigation-external` note (info). An address no page shows, one two pages fit
as well, and one written as code are `navigation-unresolved` rows (`meta.why`:
`missing` and `ambiguous`, action; `dynamic`, info). `abortNavigation()` is
recorded on the function that calls it (`meta.abortsNavigation: true`): the
navigation it runs in shows nothing. No coverage probe counts navigations: a
navigation is an edge between two screens, which every family's `calls`
answers and none may own. `cycles` leaves navigations out of its walk (two
pages linking to each other are no cycle); `dead` and every flow keep them, a
page a link reaches being reached (`fixtures/nuxt-navigation`).

Every other router's navigations are read the same way, to the same edges and
rows (P276): `push` and `replace` (and React Router's data router's
`navigate`) on a router however it was got - `useRouter()` from Vue Router,
`next/router` or `next/navigation`, a router `createRouter(...)` or
`createBrowserRouter(...)` made (held in a `const`, here or in the module it
is imported from), Next's `Router` (the default export of `next/router`), a
Vue component's `this.$router`, and `push` or `replace` taken out of
`useRouter()`; React Router's `navigate` from `useNavigate()`; SvelteKit's
`goto` (`replaceState` is `meta.replace`); a `redirect(...)` from
`next/navigation`, React Router, Remix or SvelteKit (`redirect(status,
location)`), `meta.redirects: true`; `<RouterLink to>` in a Vue template; and
`<Link to>`, `<NavLink to>` (React Router, Remix) and Next's `<Link href>` in
JSX, a `{ pathname }` read as its path; React Router's `<Navigate to>` and,
before version 6, `<Redirect to>` and the history `useHistory()` hands back
(`history.push`), whose `<Route path component={...}>` places a screen too. The pages are the screens the reading
placed: a route table, `<Route>`, a page under `app/`, a SvelteKit page, a Vue
Router route (whose `name` names the page for a navigation by name) and, in a
Next application, a page of the older router under `pages/` (or
`src/pages/`; not `pages/api`, not `_app` or `_document`), which now carries
its `route` too - a page file's default export is the page whatever it
returns, one that only redirects included. A catch-all ranks below any page
that fits as far without one (`/` is the start page, not `[...slug]`). Two pages that fit as well in two applications one service
holds are told apart by the navigating file - the one whose directories it
shares most is its own application's; an address that starts with a value
read at run time (`` `${origin}/orders` ``) may start with a host and is a
`dynamic` row; a value glued to the end of the last segment
(`` `/orders${query}` ``) is the query. Where some of the application's routes
are written in a way the route reader does not place - a path built by a call
of a package or holding a value read at run time, a screen it cannot name - an
address no placed page shows is `meta.why: unplaced` (info) rather than
`missing`, since the page may be one of those. A step through the history
(`navigate(-1)`) names no page and says nothing. An Angular class's
`router.navigate([...])` and `router.navigateByUrl(...)` - on a `Router`
injected by its constructor or `inject(Router)` - are `calls` edges from the
method to the component the route at that address shows, each value read at
run time a parameter, with the same two rows; one relative to the route the
component is shown at (`relativeTo`) is a `dynamic` row. A template's
`routerLink` stays the template reader's, a click that triggers the screen
(`fixtures/front-end-navigations`).

A route's path and a navigation's address are read through the helpers that
write them (P288): a call of a function of the repository that hands back
text (`path={startPath()}`, `` `${findPath()}/:query?` ``,
`push(adminPath('teams', id, 'members'))`) is read with its parameters
bound to the call's arguments - a rest parameter's `join(...)` and `length`
read off them, an `if` or a condition the arguments decide decided - and a
`const` in a template is its text. A condition nothing written decides
(`env.KIOSK_MODE ? '/' : '/home'`) is one address per branch: a route is
placed at each (`meta.routeGuessed` names them), a page placed so gives way
to one placed outright, a navigation lands on each branch that has a page and
says nothing for a branch that has none where another does, and its edge is
`heuristic` with `meta.branch: true`; branches that differ only in the query
are the one address. An optional parameter (`/home/:tab?`) places the page
with it and without it. A route's screen is read through a lazy loader
however it is named - any call handed `() => import('./X')` is the module's
default export, through a module that hands on another's - and through a
member of the object one hands back (`Screens.Home.Component`). The history
package's `createBrowserHistory()` (hash and memory too), made once and
imported, navigates as `useHistory()`'s does. In a service holding several
applications, a navigation's candidates are the pages of its own
application - the nearest directory holding a manifest - where that
application has any; a page file that hands out another file's component
(`import Page from './[slug]/page'; export default Page`) places it at its
own address too. A navigation written in a template's own handler is read:
Vue's `@click="router.push('/x')"` and `$router.replace(...)`, Nuxt's
`navigateTo`, Svelte's `on:click={() => goto('/x')}` (`meta.handler`), and a
SvelteKit application's plain `<a href="/x">` (values in braces read as
parameters, `meta.link: a`; a fragment says nothing). Angular's
`(click)="router.navigate([...])"` and `navigateByUrl(...)` on a router the
component holds are `triggers` edges from the click to the screen, as a
`routerLink` is; a function of a module - a functional guard - that
navigates, or hands back `router.createUrlTree([...])` or
`router.parseUrl(...)`, is a `function` node whose `calls` edge to the screen
carries `meta.redirects: true`, as does the same in a class's method
(`fixtures/front-end-route-helpers`).

An Angular template's elements are read against the selectors of every
component and directive the repository declares (P370), matched as Angular
matches them (`app-item-card`, `[appTooltip]`, `button.primary`): a `calls`
edge from the component whose template writes the element to each one it is,
`static`, with `meta.renders` the tag, as a JSX tag is read. A child a routed
screen renders is reached through it, and a component no route, link,
navigation or template reaches is `likely-dead`, not `unknown`. A click that
hands a loop's element to a method of the component (`@for (entry of entries)
{ <button (click)="go(entry)"> }`, `go(item) { this.router.navigate([item.route]) }`)
is followed into the method's parameter: its navigation's address is read
over the list the loop walks as a bound `routerLink` is, a `triggers` edge from
the click to the screen at each address and a row for one no route answers.
An address that is nothing but values read at run time (`navigate([item.route])`)
is a `dynamic` row naming the code rather than a `missing` one naming `:param`
(`fixtures/angular-rendered-reach`).

Routes and navigations P288 left open are read too (P291). A route table
written over a list's items (`configs.map((config) => <Route
path={config.path} component={config.component} />)`, the list a hook, a
`const` or a function of the repository hands back, through `filter`,
`useMemo(() => [...])` and what is `push`ed or `splice`d onto it) places one
page per entry; an entry written as code counts toward `unplaced`. Pages
placed at one address each under its own side of a condition nothing written
decides (`env.X ? <Switch>a</Switch> : <Switch>b</Switch>`) are the build's
two choices, not a clash: a navigation to the address lands on each, its
edges `heuristic` with `meta.branch: true`, where it was an `ambiguous` row.
In a Next application whose pages sit under one dynamic segment at the top
(`app/[locale]/search`) and which declares a middleware that puts it in front
(next-intl's, or one of its own that reads the segment and rewrites or
redirects), a rewrite in its configuration naming it, or a package that routes
by locale, an address written without the prefix (`/search`) lands on the page
under it: a `heuristic` edge with `meta.localePrefix` and a
`navigation-locale-prefixed` note (info); an address that starts with a value
or a locale (`/fr`) fits as written. The `Link`, `useRouter` and `redirect`
next-intl's `createNavigation(routing)` hands out in a module of the
application are navigations wherever they are imported, under any name. Two navigations from one function to one
page stay one edge, the one written outright before a guess, every other
address in `meta.alsoNavigates`. An Angular route's guards and resolvers are
drawn in front of its screen: each `canMatch`, a parent's `canActivateChild`,
`canActivate` (its own and the routes' it is nested in) and `resolve` is a
`calls` edge from the screen with `meta.guard` and `meta.order` - a guard
class's method of that name, a functional guard's function, a factory's call
(`meta.factory`), a guard written in place a function node named by its kind
and line - and a functional guard's calls on `inject(Service)` are its edges
on (`fixtures/front-end-route-branches`).

What P291 left open is read too (P297). A link component of the
application's own is read through to the link it renders: `<HelpLink
to="/billing">` rendering `` <Link to={`/help${to}`}> `` lands on
`/help/billing`, and `<LangLink href="/pricing">` rendering `<Link
href={withLang(locale, href)}>` - the prop handed to a function with the
locale - lands on the page under the top `[locale]` segment, `heuristic`, with
a `navigation-locale-prefixed` note naming the link, whether or not a
middleware declares the prefix. A component rendering such a link with its
own prop (`<Button href>`) or styled from one (`styled(LangLink)`) is one
too; the edge carries `meta.wrapper`, and the link inside the wrapper says
nothing of its own. A route table's list may be a registry of the
repository's own: `PluginManager.getHooks(Hook.Settings)`, a method reading a
field of its class that other methods add to, is every entry handed to those
methods anywhere in the repository (`PluginManager.add([{ type:
Hook.Settings, ... }])`), only those filed under the key the call names. An
entry written inside a `forEach` / `map` over another list is one entry per
element, a member read off the element (`plugin.id`, `plugin.value.component`)
taken from it, through spreads and a JSON module it spreads. A first segment
is a locale only where the application declares it - the Next configuration's
`i18n.locales`, next-intl's `defineRouting({ locales })`, the values the
segment's `generateStaticParams` builds - and by its shape only where it
declares none. An Angular route's `canDeactivate`, the route's own first, then
each route it is nested in, is a `calls` edge from its screen with
`meta.leaving: true` and an order of its own
(`fixtures/locale-links-registries-sdk-grpc`).

A registry need not be a class (P303). A function of the repository, or a
method an object `const` holds, reading a store the functions beside it add to
is read the same way: the store a `Map`, array or object a module keeps at its
top (`const routes = new Map()`), a field of the object holding them
(`this.items`), or one handed in (`routesOf(store, area)` beside
`addRoute(store, route)`, the same store named at both calls). An entry is the
argument the adding function files, directly or through a function beside it
that it calls, with the entries written into the store itself, and a test on a
key (`routes.filter((route) => route.area === area)`, a `find`) looks entries
up as `get` does. A store a module keeps is found wherever the repository
names it, by the checker's references, so an import under another name is the
same store (P314): the functions of any module naming it may add to it, and
what any module adds to it outside a function (`set`, `push`, `unshift`,
`splice`, `add`, `store[key] = value`) is an entry of it, a registry standing
on those alone where no function adds. What a reader hands back is read over
every `return`, a class's reader's too: the entries as they are (`store`,
`store.get(key)`, `[...store.values()]`, `Object.values`, `Array.from`, a
`filter`, `find`, `sort`, `slice`, `concat` or `flat` of them), or each mapped
to an object written over the entry (`store.map((route) => ({ ...route, path:
base + route.path }))`, `Array.from(store, fn)`), or to objects written over it
(P326: a `flatMap` handing back an object, a list of them or either side of a
condition, and a `reduce` from an empty list gathering them, `[...all, { ...
}]`, `all.concat({ ... })` or `all.push({ ... })`; the entry itself handed on,
`page.hidden ? [] : [page]`, is the entry as it is), its path spelled from the
entry's and the rest read through the spread. Steps compose (P333): a step
over a view mapped already (`map(f).flatMap(g)`, `map(f).map(g)`) is read
step after step; an object a `reduce` from `{}` gathers - by a spread, an
element or a member write, or `Object.assign` - or one written in place is
an object of entries, read through `Object.values`, and through
`Object.entries` where a step takes each `[key, entry]` pair apart. The key
of such a pair is the key its entry is kept under (P338) - a property's
name, a literal, a computed key or the expression a keyed `reduce` writes it
under (`[team.slug]`, `all[task.path] = ...`) - so `` ([slug, page]) => ({
...page, path: `/pages/${slug}` }) `` spells each page's path. A route or a
link written straight over `Object.entries(...)` reads the pairs the same
way: `path={path}` with the key bound, `<Screen />` the entry, and
`([path, { Screen }])` a key of the entry. A step takes a pair's entry, or a
list's item, apart with an object pattern too (P344): `` ([slug, { Screen,
base = '/docs' }]) => ({ path: `${base}/${slug}`, element: <Screen /> }) ``
reads each name as the entry's own value under it, a nested pattern
(`{ meta: { Screen } }`) in turn and a default where the entry writes none,
and `({ to, Screen }) => ...` over a list the same; a route or a link
written straight over the pairs takes a pattern nested deeper than one key
(`([slug, { meta: { view: { Screen } } }])`) as well, and a template or a
sum reading a mapped item's key or member is read per entry (P351).
`Object.keys(...)` is a list of the keys the entries are kept under, a step
reading each as its parameter and the entry looked up by it
(`this.tools[name]`), and a route or a link written straight over it
(`Object.keys(PAGES).map((path) => <Route path={path}
element={PAGES[path]} />)`) is one per key, the parameter the key and each
`PAGES[path]` the entry under it (P351). `Object.entries` or `Object.keys`
over a list written in place - or a `const` holding one, or a list a spread,
a `concat`, a `map` or a function of the repository puts together from lists
whose order is known (P351) - keeps each item under its place
(`Object.entries([Welcome, Finish])` binds `0` and `1`); past a list read
otherwise (a spread of a value read at run time) the places are said not
known in the `route-entries-unread` row. A list added to across modules -
a registry's read as `[...this.items.entries()]`, or a module's own list
other modules `push` onto - keeps its items under the places they are
added at (P355): those it is written with first, then those added outside
any function in the order the modules are evaluated, from the one entry
point (a module nothing imports and no `import()` loads, no test or story)
reaching them all, each module's static imports first in the order written.
A module adding to it that only `import()` loads, modules reached from
several entry points, or an item added inside a function or by `unshift`
leave the places not known, and the row says which. The entries of a view
made any other way (a function of its own handed to `map`, `flatMap` or
`reduce`, a `reduce` from anything else, pairs taken apart otherwise) are
not read and count toward `unplaced`.

A class's field is followed the same way (P320): a static one wherever any
module names it (`Registry.items.push({ path: '/x', ... })` outside the class,
in a function or outside any, or a static block of the class), an instance's
off the `const` holding the instance, and a function outside the class that
adds to it is an adding function of the registry's, found by its calls. A
static field read by name (`Shelf.entries`) is a store as a module's variable
is, and the functions reading or adding to a store may be methods of a class
of another module, called on the class (`Catalog.register(...)`) or on an
instance a `const` holds (`book.add(...)`, through `this.keep(...)`). An
instance is the same however it is reached (P326): through an import, a
parameter it is handed (`installPanel(panels, panel)` pushing onto
`registry.items`), or a field of another class given it when made (`new
PanelBook(panels)`, a parameter property or a field its constructor writes,
then `this.registry.items.push(...)`, through `this.keep(...)` too); a call
adds to it only where what it is handed, or the instance it is made on, holds
that instance, so the same function or class over another instance adds
nothing to it. A receiver is followed through a destructured parameter, a
component's props (`<Routes registry={panels} />` read as `props.registry`
or `({ registry })`) and a key of a parameter (`install({ registry: panels },
...)`), each what every call or every use hands under that name (P333); an
adding function handed its entry in the object it is handed the store in,
`install({ registry, widget })`, adds that entry (P338). A factory
function's call - a function, a `const` arrow or a static method - handing
back a `new` of one class or an object written in place is a fresh instance
each time, the `const` holding the call being that instance, and an object a
factory hands back keeping its store in a field or a variable of its own is a
registry read per instance (P333). A receiver that may hold several
instances of one class, or of one factory's object - a prop handed `widgets`
at one use and `gadgets` at another - is read as each in turn, the entries of
each counted. An instance made where it is read (`makeShelf().routes()`)
holds only what its class or factory writes, a field's array written in
place and a constructor's writes included, and where that is nothing the
`route-entries-unread` row says so in `meta.notes`; a singleton a function
makes on first use (`dock ??= new DockRegistry()`, a static field written
alike) is the one instance every call hands back (P338). A receiver that
may hold more than twelve instances is read as the first twelve, the others
counted as unread entries with why (P344). A registry's own keyed store is
read with its keys (P344): an entry an adding function writes straight
under a key (`this.pages[name] = entry`, `this.panels.set(path, Screen)`) is
kept under the key each call hands for it, a key the function writes
itself (`this.pages['home'] = entry`) or a key of the entry
(`this.pages[entry.slug] = entry`), and a field or variable written as an
object in place (`pages = { overview: {...} }`) starts with its entries
under their keys; read back through `Object.entries(this.pages)`, a `Map`'s
`entries()` or keys, a step's key name spells each, an entry written as a
component under a key being read as a pair's entry, and a reader looking an
entry up by a parameter (`return this.pages[name]`) finds the one whose
call wrote that key. An object such a function writes into its store from
its own parameters (`this.pages[name] = { Screen, title: name }`,
`shelves.set(path, { Screen })`) is one entry per call, read with that
call's arguments under the key it hands (P351,
`fixtures/keyed-stores-pair-patterns`,
`fixtures/key-reads-places-webpack-plugins`) - and at each call of another
adding function handing it its own parameters (`addHome(Screen) {
this.add('home', Screen) }`), its parameters bound through every call on
the way (P355, `fixtures/minified-helpers-module-order-nested-adders`). A view the caller makes of what a reader hands back is read as
the reader's own view is: `const pages = listPages().filter(...).map((page) =>
({ ...page, path: `/app${page.path}` }))` and then `pages.map((page) => <Route
path={page.path} />)` places each page at `/app` and its path, as do a
`flatMap`, `Array.from(list, fn)` and a `reduce` gathering objects written over
each item (P326). Where a `<Route>` written over a
list stands for entries that are not read - an item not written as an object,
a view or a `map` made otherwise, an entry whose path or screen is not read -
an info `route-entries-unread` row at the route says how many and why
(`meta.unread`, `meta.read`, `meta.why`), beside what the count makes a
navigation landing nowhere say (`fixtures/registry-fields-caller-views`,
`fixtures/caller-steps-handed-instances`, `fixtures/composed-steps-props-factories`,
`fixtures/pair-keys-instances`).

A link component's address prop may be named apart from the link's attribute
(P303, P314): `<DocLink page="/intro">` rendering `` <Link
to={`/docs${page}`}> `` lands on `/docs/intro`. Put after text that does not
end a segment, such a prop is the address its uses hand where no use hands text
that is not an address and one at least hands an address - as text, or as a
value followed: a `const`, a function of the repository handing text back, an
entry's member read over a list (`LINKS.map((item) => <DocLink
page={item.path} />)`), one text per entry. Where every value handed is not
read, it is the address only where the text before it ends in a segment of
values alone (`` `/${locale}${to}` ``), or in a segment written out whole
(`` `/app${to}` ``, P320) - whatever the prop is named, since the wrapper puts
it into its link's address (`` `/area${path}` ``, or through a `const` of the
wrapper's own body, `` const address = `/console${props.target}` `` handed as
`href={address}`, P326) - and each use then carries a
`navigation-unresolved` `dynamic` row where the value is handed, the text in
front written into the address it names and said in `meta.prefix`, never the
component's own navigation. What a value glued to a segment written out whole
with no `/` after it is (`` `/search${query}` ``) is told from what the uses
hand, never from the prop's name (P333): a use handing a query or a hash
(`query="?q=shoes"`, `#top`) makes it a query, so every use, one not read
too, lands at that segment's page, firmly; where no use's value is read, a
navigation to that page as a guess (`meta.query: "guess"`, `heuristic`)
stands beside the `dynamic` row naming the address under it; and where a use
hands an address, or the value comes after a `/`
(`` `/portal/${href}` ``), the row alone. Text before the prop that ends a segment, or uses
that hand something else (`` `/orders/${id}` ``, `` `/tags/t-${name}` `` with
`name="news"`), leave it the component's own navigation. A link's address read
off a list's entry - `items.map((item) => <Link to={item.path} />)`, the
application's own link or a framework's - lands once per entry whose member is
read, before any one value the checker guesses for it, and the entries not read
are one `dynamic` row (`fixtures/registry-stores-address-props-vite`,
`fixtures/registry-reach-views-handed-links`).

A factory that does more than hand back its object of functions keeps its own
body as a scope, and a call written in one of the object's members is held
by the member alone, not by both (P288).

`onMounted` (or `onBeforeMount`) at the top of `app.vue`'s setup, or of a
composable that setup calls, runs its function once, on the client, when the
root component is mounted - after the router's first navigation, before any
other. An `addRouteMiddleware` inside it is read as one at the top of the setup
is (P262): in every page's order after the plugins', its edge carrying
`meta.mounted: true` beside `meta.setup`, `meta.addedIn` and
`meta.firstNavigation: false`, rather than the `scoped` row it was.

**SvelteKit `kit.files.routes` (P251).** Routes (`+server`, `+page.server`,
`+layout.server`) and pages (`+page.svelte`) are read under the directory
`kit.files.routes` names, `src/routes` without one; written as code, it is a
`framework-setting-dynamic` row and the default (`fixtures/sveltekit-routes-dir`).

**GraphQL (P232).** A field a resolver answers is a way in of kind `graphql`,
keyed by its type and name: `entry:orders:graphql:Query.orders`, and
`entry:orders:graphql:Order.customer` for a field of another type, which a
request reaches only through a selection under it (`meta.field: true`). The
server is read three ways: NestJS's and type-graphql's decorated resolvers,
code-first (`@Resolver(() => Order)` with `@Query`, `@Mutation`,
`@Subscription`, `@ResolveField`, a `name:` option, `@Args` by name or with
its options - `name`, `type: () => ID`, `nullable`) or schema-first
(`@Query('orders')` beside the SDL); a resolver map handed to Apollo Server,
graphql-yoga, mercurius or `makeExecutableSchema`, followed through constants,
imports, spreads and arrays; and the schema, from `.graphql` files, `gql` type
definitions and the classes a code-first server decorates. A class decorator
of the repository's own that applies `@Resolver` - `export const StaffResolver
= (of?) => applyDecorators(of ? Resolver(of) : Resolver(), SetMetadata(...))`,
how a server tags each resolver with the schema it belongs to - declares a
resolver as `@Resolver` does, followed three levels deep, with the type it was
handed in the place the factory passes on (R180). Guards on a
resolver stand in front of its fields as on a controller. The endpoint the
server answers at (`path` of `GraphQLModule`, `/` for a standalone Apollo
Server, `/graphql` otherwise) is an ordinary `POST` route carrying the schema.
A server made into a function a platform invokes - `new ApolloServer({
resolvers, typeDefs }).createHandler()` from Apollo Server's Lambda, Azure
Functions, Cloud Functions or micro package, or a server handed to
`startServerAndCreateLambdaHandler` - answers at no path of its own: a
deployed function whose handler it is reads as the server (`handlerVia:
graphql`), and the route the deployment puts in front of that function is the
endpoint, carrying the schema (P269). A map put together from another map's
members (`Query: { ...orderResolvers.Query }`) and a resolver handed by its
name (`{ author }`) are read.

A client's operation is a request to that endpoint, joined to a service by its
address as every request is, and then each field it selects is joined to that
service's entry: `hits` from a browser, `http_calls` from another server, with
the request's confidence and `meta.graphql: { operation, field, alias? }`, at
the line of the selection - in the file a fragment is written in, when it is
another. Nested selections reach field resolvers, through
the schema's types; fragments are put in place, from the document or
interpolated into it. Documents are read from `gql` / `graphql` templates,
`graphql(...)` (the codegen client preset, gql.tada), imported `.graphql`
files (with the fragments they `#import`) and codegen's `…Document` constants; calls from Apollo Client (`useQuery`,
`useMutation`, `useSubscription`, `client.query` / `mutate`), urql,
graphql-request (`request`, `GraphQLClient#request`), apollo-angular
(`this.apollo.query`, `watchQuery`, `mutate`, a `Query` service's `fetch` /
`watch`) and `fetch` with a body holding `query` - the platform's `fetch`
or the one `node-fetch`, `cross-fetch`, `isomorphic-fetch`,
`isomorphic-unfetch`, `undici` or `@whatwg-node/fetch` exports, the body
`JSON.stringify({ query })` with the object written in place or held in a
`const` (P279). Apollo Client is known by the options its call names as well
as by its document - `mutate({ mutation })`, `watchQuery({ query })`,
`query({ query })` with `variables`, `fetchPolicy`, `errorPolicy` or
`context` beside it - so an operation whose document is built at run time is
still a request to the client's endpoint, with its row; a `query` a `fetch`
sends that opens as an operation (`query`, `mutation`, `subscription` or
`{`) and cannot be read is a GraphQL request with a `graphql-document-dynamic`
row, and a search term is not. A value written bare where an argument's value
goes (`id: ${id}`) and a line break written as an escape do not stop a
document parsing. A field is only ever looked
for in the service the request reached, and nothing is joined by an
operation's name.

`contracts` compares every selection with the schema it is sent to:
`graphql-field-unknown` (a field the type does not have, an error at its
line), `graphql-arg-unknown` and `graphql-arg-required`. `dead` lists a root
field no request selects; a field resolver is reached as soon as anything
returning its type is. Rows: `graphql-document-dynamic` (a document built at
run time, never guessed), `graphql-document-not-parsed`,
`graphql-fragment-not-read`, `graphql-field-no-resolver` and
`graphql-field-resolved-twice`. A service whose source is not here is declared
by its schema: `{ "document": { "kind": "graphql", "path": "catalog.graphql" } }`
gives the same root entries, `declared` (`fixtures/graphql-gateway`,
`fixtures/graphql-declared`).

**gRPC services and the calls made to them (P274).** A gRPC way in is a
method of a service a server implements, keyed
`grpc:<package>.<Service>/<Method>` (`rpc`), with how it is called - `unary`,
`server-stream`, `client-stream`, `bidi-stream` - from the contract. The
contract is every `.proto` file under the nearest directory at or above the
service's, at most twelve up, holding `.git` or this configuration (the
service's own directory where none is found), a shared `proto/` directory
included - searched through at most 5000 directories, leaving out hidden
ones, `node_modules`, `dist`, `build`, `target`, `bin`, `obj`, `vendor` and
`coverage`; a contract is never a way in by itself. A server is
`server.addService(definition, implementation)` (`@grpc/grpc-js`, `grpc`):
the service of a loaded contract (`loadPackageDefinition(loadSync('shop.proto')).shop.CartService.service`),
a generated definition, or a generated name a contract declares where the
generated code is not committed; the implementation an object of functions
or an instance of a class. A NestJS controller is read by `@GrpcMethod`,
`@GrpcStreamMethod` and `@GrpcStreamCall`, the package from the
`transport: Transport.GRPC` options. A call is a request between services
of kind `rpc`: `new CartServiceClient(address, credentials)`, a client made
from a loaded contract, `promisify(client.method)`, and NestJS
`getService('CartService')`, joined to the service its address names (a
setting, a host, the client options' `url`). A service written in another
language is declared by its contract,
`{ "document": { "kind": "protobuf", "path": "proto/shop.proto", "services": ["shop.CartService"] } }`.
Rows: `grpc-service-unread`, `grpc-contract-unread` and
`grpc-method-unserved` (`fixtures/grpc-shared-contract`,
`fixtures/nest-grpc-services`).

**gRPC messages, a package's services, and a contract a server disagrees
with (P287).** Each method's request and response are the contract's
messages, registered as types (`type:<service>#.shop.GetCartRequest`) and
carried by its way in as a procedure's input and output, so `flowatlas
contracts` compares the request object a call writes, and the answer its
callback or promise reads, with them. A field is named as JavaScript reads it
(`user_id` as `userId`, as the loaders name it unless told to keep the
contract's names); `int32`, `uint32`, `float`, `double` and the like
are `number`, the 64-bit integers `number | string`, `bool` `boolean`,
`bytes` `Buffer | string`, an enum its value names or a number, `repeated T`
`T[]`, a `map` an `object` not compared key by key, a `oneof` one shape per
member chosen, `google.protobuf.Empty` an empty message and every other
well-known type nothing compared. A field may always be left out by its
sender - it arrives as its default - which the wire rule `proto-presence`
says, so only what a field holds is compared; a proto2 `required` field stays
required. A service declared by its contract follows the files the contract
imports, relative to its directory. A health service a package hands the
server, `addService(health.service, ...)` or `new
HealthImplementation(...).addToServer(server)`, is drawn as
`grpc.health.v1.Health/Check` and `/Watch` with the protocol's own messages,
and `new ReflectionService(...).addToServer(server)` as
`ServerReflectionInfo` of `grpc.reflection.v1` and `v1alpha`; a package's
service of any other contract is a `grpc-package-service` row. A method the
contract declares that the server registering the service does not implement
(an object, a class instance, or no NestJS controller) is a
`grpc-method-unimplemented` finding, and a member an implementation object or
a NestJS decorator names that the contract does not declare a
`grpc-method-undeclared` finding, both informational
(`fixtures/grpc-contract-messages`).

A loader that keeps the contract's names - `loadSync(file, { keepCase: true
})`, a NestJS transport's `loader: { keepCase: true }`, or the legacy
`grpc.load(file, format, options)` not told `convertFieldsToCamelCase` - hands
the fields as the contract writes them (P293): the way in's messages are
registered apart under those names (`type:<service>#.shop.GetCartRequest@keepCase`),
the way in and every call through such a loader carry
`meta.protoFieldNames: 'proto'`, and the contract check matches each key a call
writes, and the top-level fields of the type it sends, with the message's
field under each side's naming, so either side may keep the case. Options this
cannot read - a value from elsewhere, a spread, a `keepCase` decided at run
time - are an info `grpc-contract-unread` row (`meta.why: 'field-names'`), and
the fields are named in camelCase, the loaders' default
(`fixtures/interceptor-sdk-composition-grpc`).

A field a handler reads off its request - `call.request.zone`, `const {
productId } = call.request`, a NestJS method's `data.productId` - that the
method's message does not declare under the names the service's loader hands
is a `grpc-field-undeclared` finding (info), naming the field's other spelling
where it is the loader's case that differs. An answer a caller whose loader
keeps the case reads (`{ units_left }`) is compared with the server's message
under the server's names (P297, `fixtures/locale-links-registries-sdk-grpc`).

**Several GraphQL endpoints, and the client each operation is sent with
(P266).** A NestJS server that imports `GraphQLModule.forRoot*` more than once
serves each at its own path: the options are read in place, from a
`useFactory` answering an object or a `useClass`'s `createGqlOptions()`, and
`path` as any string (a template, a constant, an enum member). Which resolvers
each serves is read from a scope the module's options name that its resolvers
are tagged with (`SetMetadata(KEY, 'settings')` in the repository's own
resolver decorator), or else from the modules its `include` names and what
they import. Where the endpoints serve different resolvers, each field is an
entry of its schema, keyed by the path (`Query.me@/settings`), so the same
field of two schemas is two ways in and an operation joins only the one its
endpoint serves; a resolver no endpoint was read to serve, and options or a
path not read, are `graphql-endpoint-unread`. A `GraphQLModule` made inside a
function of the repository that takes parameters is one endpoint per call of
the function, its options read with what that call hands, through the
functions it hands them on to (P281). A path read from a member of a settings
object the code does not write is the value the repository's own
configuration writes for that member as text - in an object literal whose type
declares it, in a file that is not a test or a mock (P285) - and otherwise the
default the member's declaration documents (`@default`), either way with an
info `graphql-endpoint-unread` row saying where it was read, since a
configuration may move it; two values the application writes keep the
default and name both. A plugin of the repository's
that answers a request itself (`endResponse`, `setResultAndStopExecution`,
`setSchema`, and no `onResponse` keeping answers) or a `transformSchema`
marks the endpoint's schema as not all there is (`meta.graphql.open`): a root
field it lacks is a `graphql-field-no-resolver` note rather than
`graphql-field-unknown`. On the client, an operation is sent with the client
it names (`{ client }` in a hook's options, written in place, through a
`const` or either side of a condition; the client it is a method of),
followed to where it is made - `new ApolloClient({ uri })` or its `HttpLink`,
a factory handed `{ uri }` or the default its body writes, a hook answering
`useContext` to the value its `.Provider` hands down - and otherwise with the
page's, the one `<ApolloProvider client>` is handed; a client named and not
followed is `graphql-client-unread`. An operation whose address's opening was
not read (`${SERVER_URL}/settings`) joins the one GraphQL endpoint whose path
ends with the read rest, `heuristic` (`meta.via: 'graphql-path'`); two are
`ambiguous-route-target`. A helper that posts `JSON.stringify({ query })` is
read with the document each caller hands it, and a value interpolated inside
a string of a document no longer makes it unread (`fixtures/graphql-endpoints`).

**Codegen documents nobody commits, helpers, and a schema a library patch
chooses (P275).** A `…Document` imported from a module that is not in the
repository - one a GraphQL Code Generator configuration generates, or one
named like a codegen output (`graphql`, `generated`, `gql`) - is the
operation of that name in the documents the configuration lists (the file
the package's scripts hand `graphql-codegen --config`, or `codegen.*`,
`.graphqlrc*`, `graphql.config.*` in the package or a workspace above it),
or in every `.graphql` / `.gql` file of the package where none is found:
the name in PascalCase, with or without the operation's type after it
(`ToggleSMTP` is `ToggleSmtpDocument`, `Orders` may be `OrdersQueryDocument`),
with the fragments of every listed file; a name no operation holds stays
`graphql-document-dynamic`, naming the documents looked in. A call whose
document is a parameter of the repository's own helper, or a member of one
(`runQuery({ query, variables })` calling urql's `createRequest(args.query)`,
`runMutation(doc)` calling `client.mutation(doc)`, `({ query }) =>
client.executeSubscription(createRequest(query))`, through a `const` holding
Vue's `reactive(options)`), is the operation each caller hands, drawn at the
caller with `meta.through` naming the helper; a caller handing a document
this cannot read is a `graphql-document-dynamic` row at that caller. A client
a helper is handed is the one every caller hands, where they agree. A
client made with an address that is a setting and nothing else
(`createClient({ url: import.meta.env.VITE_GQL_URL })`) is rooted at that
key at `/graphql`, so `apiTarget` or the value the key is given decides who
answers. A settings object injected into the page at run time
(`window._env_?.SERVER_URL`, `window.__ENV__`, `globalThis.env`,
`__RUNTIME_CONFIG__`) is a settings root like `import.meta.env`, read
through a constant another module exports. On the server, a resolver tagged
with none of the scopes is served by the endpoint whose scope a patch the
repository commits to its GraphQL library gives it - Yarn's `patch:`
protocol, `pnpm.patchedDependencies` or `patches/<lib>+<version>.patch` -
where a line the patch adds reads the tag as `Reflect.getMetadata(KEY, …) ||
'scope'`, the key one the resolvers are tagged under and the scope one of
their tags (`fixtures/graphql-codegen-helpers`).

**SDKs a codegen plugin writes (P281).** A method of what `getSdk(requester)`
or `getSdk(client)` made - the factory of the `typescript-generic-sdk` and
`typescript-graphql-request` plugins, followed from the call's receiver
through names, casts, imports, a class's field and functions of the repository
that answer it - is the operation that method sends (`meta.client:
codegen-sdk`): the document it hands the requester, read from the generated
module where it is committed, and otherwise the operation of the method's name
among the documents the codegen configuration lists, its `.graphql` files and
the `gql` templates of the source files it lists. It is sent where the
requester sends: a `GraphQLClient` handed in, at the address it is made with,
or a function of the repository followed through the functions it calls to
the `fetch`, graphql-request call or `axios.post` that sends; one that sends
nowhere read, or to two addresses, is a `graphql-client-unread` row at the
call. A factory of the repository's own is known by what it answers, whatever
its name (P285): an object with a method sending a document through what the
factory is handed, or a spread of an SDK another factory makes, a method it
lacks looked for in the SDKs it spreads; a hook calling `sdk.X(...)` sends
`X`. From a module nobody committed the factory is `getSdk`, or the SWR
plugin's `getSdkWithHooks`, whose `useX` sends `X`, by the name it is
exported under, through re-exports and an `export *` of the repository's
barrels - of several outputs, the one the configuration's SDK plugin writes -
and under the name the `add` plugin writes it out again as (`export { getSdk
as makeSdk }`), with the `use<Operation>Infinite` hooks a `useSWRInfinite`
option writes (P293). The sends written inside a generated SDK's factory are
drawn once, at each call of its methods, not again where they are written.
typescript-apollo-angular's output nobody committed is read from the
configuration that generates it (P297): a service per operation,
`<Operation>GQL` (or the suffix the configuration writes), sends
`<Operation>Document`, and under `sdkClass: true` the class
`ApolloAngularSDK`, or the name `serviceName` gives it, sends the operation
each method is named after, `…Watch` included; a committed service extending
`Apollo.Query` is read as one extending `Query` is
(`fixtures/graphql-codegen-sdk`, `fixtures/rewrite-branches-composed-sends`,
`fixtures/interceptor-sdk-composition-grpc`,
`fixtures/locale-links-registries-sdk-grpc`).

**A function handed to a composition (P285).** A function handed first to
`flow` or `pipe` (lodash, Ramda, Rambda), or last to `compose` or
`flowRight`, is called by every call of the composition, so what a helper is
handed is followed out through it as through a plain call: `const runQuiet =
flow(runQuery, silence)` makes each `runQuiet(...)` a call of `runQuery`. The
composition may be held by a `const` or a `let`, by a field of a class (`run =
flow(...)`, or `this.run = flow(...)` where the class declares `run`) or by a
member of an object; called where it is made, `flow(runQuery,
silence)(variables)`; handed on, first again, to another composition (P293); or
exported as a module's default, called where each module imports it (P297).
Remeda's `piped` (`createPipe` before it) composes too; the `pipe` of fp-ts,
Effect and Remeda hands a value first and composes nothing. A caller written
in a method of a named class of the repository, or in an arrow a field of it
holds, is indexed as `Class.method` where it is met as a caller, and followed
out through its own parameters (P293); and the body of such a method is read
for the requests and operations it makes itself, drawn from `OrdersStore.load`
as from a function of the module (P297) - not a class read as a client of the
repository's own, whose calls are drawn at its callers.

**An operation whose address names no service (P281).** An operation sent to a
setting whose values name no configured service - an example environment's
`GQL_URL=http://localhost:3000/api`, where nothing says who listens there - is
asked of every service's GraphQL endpoints at the path its values for this
machine agree on, and joins the one endpoint at exactly that path,
`heuristic` (`meta.via: 'graphql-path'` from a browser, `graphqlPath` between
services), where it declares a root field the operation asks for; one that
declares none is a `graphql-field-no-resolver` row naming the fields, and the
request is not joined. A value that names a service by a port its code listens
on asks that service's endpoints alone, under the same rule (P292). Where no
value for this machine has a path, the public hosts' paths are asked the same
way; a public host none of whose paths an endpoint serves, or that has none, is
a deployment of the project's one endpoint that serves the operation - the only
endpoint, or the only one declaring a root field it asks for - joined as a
guess, several an `ambiguous-route-target` row naming them, and none leaving
the host a third party's (P296).

**GraphQL federation (P241).** A request to a federation gateway is planned
the way the router plans it, statically, so `flow` from a screen reaches the
resolvers of every subgraph and `impact` on a subgraph's field reaches the
screens.

- *Subgraphs* are read from `@apollo/subgraph` (`buildSubgraphSchema`, its
  options or its list of modules), NestJS's `ApolloFederationDriver`, and the
  federation directives of their SDL or of code-first `@Directive(...)`:
  `@key(fields:, resolvable:)`, `@external`, `@requires`, `@provides`,
  `@shareable`, `@override(from:, label:)`, `@inaccessible`, under the names
  `@link(import: [...])` gives them, and federation 1's `extend type`. A
  reference resolver (`__resolveReference` in a map, `@ResolveReference()`) is
  an entry, `entry:customers:graphql:Customer.__resolveReference`
  (`meta.reference: true`).
- *Gateways* are Apollo Gateway in code (`new ApolloGateway(...)` handed to
  Apollo Server, NestJS's `ApolloGatewayDriver`) with
  `IntrospectAndCompose({ subgraphs })` or `serviceList` - the subgraphs named
  in code and composed here from what each one's source declares - or a
  supergraph read from a file, the composition as written (`@join__type`,
  `@join__field`, `@join__graph`). A router is declared by its files:
  `{ "document": { "kind": "graphql", "path": "router/supergraph.graphql" } }`,
  or rover's `supergraph.yaml`, with `router.yaml` beside it read for the path
  it serves and `override_subgraph_url`.
- *Subgraph addresses* are joined to services as requests are: a URL rooted at
  a setting (`process.env.ORDERS_URL`, `${env.ORDERS_URL}`) by the services'
  `baseUrlEnv` and the values the repositories give it, a URL written out by
  its host - a service's name, an alias, `services[].hosts`, a host the files
  name. Never by the subgraph's name. The gateway's endpoint gets an
  `http_calls` edge to each subgraph's endpoint, at the line naming it.
- *The plan*: each selected field goes to the subgraph that resolves it; one
  the parent's subgraph resolves, provides (`@provides`) or holds as a key
  stays there; any other is an entity hop, drawn to the owner's reference
  resolver and then its field resolver; `@requires` plans the fields it needs
  first. Edges go from the request to the subgraph entries, of the request's
  type, with `meta.graphql: { operation, field, gateway, subgraph, hop?,
  choice?, requiredBy? }`, and are no surer than the request's join, the
  route and the composition: `static` for a supergraph read from source or a
  composition of subgraphs every one of which was read, `declared` through a
  router read from its files, `heuristic` when a subgraph the gateway names
  was not joined. A shareable field the parent's subgraph cannot resolve, or a
  progressive override, is a choice the router makes at run time: every owner
  is drawn, `heuristic`, with an info row (`graphql-shareable-choice`).
- *Contracts* compare a selection through the gateway with the composed
  schema: `graphql-field-unknown` says no subgraph has it, and
  `graphql-field-inaccessible` that the composition hides it. Rows:
  `graphql-subgraph-not-joined` (an address reaching no service),
  `graphql-composition-conflict` (two owners not both `@shareable`, or a field
  of an entity its subgraph declares no key for), `graphql-supergraph-drift`
  (the supergraph and a subgraph's source disagree), and
  `graphql-federation-not-read` for what cannot be read, naming which: a
  supergraph the registry hands over at run time (managed federation,
  `APOLLO_KEY`), one built by code at start or not committed, a subgraph
  schema in the registry (`graphref`), a subgraph no gateway in the project
  names (`fixtures/graphql-federation`, `fixtures/graphql-federation-composed`).

**Federation, further (P245).** What federation 2 adds beside fields and keys
is planned the same way (`fixtures/graphql-federation-interfaces`).

- *Entity interfaces.* An `interface Media @key(fields: "id")` one subgraph
  owns, and a `type Media @interfaceObject @key(fields: "id")` another adds
  fields to: composed from the subgraphs, or read from a supergraph
  (`@join__type(isInterfaceObject: true)`, `@join__implements`, a bare
  `@join__field`), every implementation has the interface object's fields,
  which that subgraph resolves as the interface's (`meta.graphql.as` on the
  plan edge). A field it adds is an entity hop to its `Media.__resolveReference`
  and `Media.<field>`; where it fetched the parent, a fragment on one of the
  interface's types (`... on Book`) or `__typename` is an entity hop to the
  interface's owner, whose `Media.__resolveReference` says which type the item
  is. Code-first `@InterfaceType()` with `@Directive('@key(...)')` and
  `@ObjectType({ implements: () => [Media] })` are read too.
- *Contexts.* A type that sets `@context(name: "viewer")` and an argument
  filled by `@fromContext(field: "$viewer { currency }")` - or, in a
  supergraph, `@join__field(contextArguments:)`: the fields the argument needs
  are planned from the nearest type above the field that sets the context, by
  the subgraph that fetched it (`meta.graphql.requiredBy`, `fromContext`). The
  argument is the router's to fill, so it is not in the composed schema a
  selection is compared with. Where nothing above the field sets the context,
  the step says so: `graphql-context-not-reached` (a gap, info).
- *The router's checks.* `@authenticated`, `@requiresScopes(scopes:)` and
  `@policy(policies:)` on a field, its type or the type it returns, from a
  subgraph's SDL (under the name `@link(import:)` gives them), code-first
  `@Directive(...)`, or a supergraph's links (`as:` included): through a
  router, each is a `guard` node of the router - `@requiresScopes(read:orders &
  staff | admin)` - with a `guarded_by` edge from every subgraph entry that
  resolves the field, and the check on the entry's `meta.access`, so `flow`
  and `explain` show it. The edge says `through: <router>`, and `flow` shows
  the check only on a step a request took through that router. Apollo Gateway
  in code does not check them: `graphql-auth-not-checked` (a finding, auth)
  names the fields it composes unchecked.
- *Composed directives.* `@composeDirective(name: "@audited")` with the
  `@link` that imports it is kept in the composition (`directives`, and on the
  fields and types that carry it); one the subgraph never defines nor
  imports, or one two subgraphs take from different specifications, is a
  `graphql-composition-conflict`.
- *A subgraph's own port.* Where a gateway names a subgraph at
  `http://localhost:4001/graphql`, the service whose GraphQL server listens on
  4001 is the subgraph, `static`, with no `services[].hosts`: read from
  `startStandaloneServer(server, { listen: { port } })` (4000 where it names
  none), `app.listen(4002)`, `app.listen({ port })`, and a setting's fallback
  (`process.env.PORT ?? 4003`, `Number(process.env.PORT) || 4003`,
  `config.get('PORT', 4003)`); the endpoint carries it as
  `meta.graphql.listen`. A host `services[].hosts` names wins; two services on
  one port - by their code, or one by the port its setting files give it - is
  `graphql-subgraph-not-joined`, naming both.

**Federation, what the resolvers leave (P252)** (`fixtures/graphql-federation-gaps`).

- *A check on a field with no resolver of its own.* `Book.price
  @authenticated`, read off the book `Query.book` returns: the router's check
  hangs on the entries that answer the field - the resolvers of the fields
  that return its type (or an interface or union it belongs to), followed up
  through fields with no resolver either, and the reference resolvers of an
  entity call for it - for that field only: the `guarded_by` edge and the
  check on `meta.access` say `for: ["Book.price"]`, and `via` names the entry
  (`@authenticated on Book.price, which Query.book answers, checked by
  router`). The plan edge to the entry carries `answers` - the guarded fields
  it answers for this request - and `flow` shows the check on that step only
  where the request asks for one of them, as `!  @authenticated for
  Book.price`; walked from the entry, every one, with `for`.
- *`@inaccessible`.* A field the router does not serve (on it or its type)
  has no check drawn for it, nor is it named by `graphql-auth-not-checked`;
  an answering field that is `@inaccessible` answers nothing.
- *An entity interface nobody can type.* An entity call for `Product` arrives
  as `{ __typename: "Product", id }`; where the subgraph that owns it writes no
  `Product.__resolveReference`, no `__resolveType` and no `__isTypeOf` on one
  of its types (`resolveType` in `@InterfaceType`'s or `createUnionType`'s
  options counts, and the subgraph's endpoint carries what it writes as
  `meta.graphql.subgraph.typeResolvers`), it refuses the call:
  `graphql-entity-type-unsaid` (a finding, wiring) at that subgraph, once per
  interface another subgraph can call it for, and the plan edges of such a
  call say `hop.untyped`.
- *`@requires`, `@provides`, `@external`* are read and planned since P241:
  required fields first, by their owners (`requiredBy`); a provided field
  where its parent is.

**The router's check on a field it fetches for `@requires` (P256)**
(`fixtures/graphql-requires-auth`). The router applies its authorization
directives to the client's operation: a field the request may not read is
taken out before the operation is planned. A field the planner adds to
satisfy a `@requires` is not in that operation, and is fetched without being
checked; composition (Federation 2.9 and later) refuses a supergraph where a
field using `@requires` does not carry the requirements of the fields it
requires, for that reason. So:

- a step that fetches a field only for a `@requires` (its plan edge says
  `graphql.requiredBy`) has none of the router's checks in front of it in
  `flow`, and carries no `answers`; an entry the client selects too is drawn by
  the client's selection, with its check;
- a field using `@requires` whose own requirements do not include every
  requirement of the fields its field set names (nested selections and inline
  fragments included) is `graphql-requires-auth-not-carried` (a finding, auth)
  at the gateway, naming each requirement it does not carry, once per field and
  subgraph. A requirement is carried where what the requiring field asks
  implies it (P261), as the router reads the lists - the outer one any of, the
  inner one all of: every set of names one alternative of each of the
  requiring field's requirements makes up includes one of the required
  field's alternatives. `[["read:weight", "read:estimate"]]` carries
  `[["read:weight"], ["staff"]]`; `[["read:fragile"]]` does not. Scopes asked
  of every request imply `@authenticated`; a policy does not, since whatever
  evaluates it may let an anonymous request through
  (`fixtures/graphql-requires-scopes`).

**A file-system router is four values.** Where the address is the path of a file
rather than an argument of a call, what differs between one router and another
is the root directory, which file names declare a route, the prefix in front,
and which segment spellings are honoured. Next.js (the app router, the pages
router and its API routes), Medusa, SvelteKit, Nuxt and Remix are rows of that
description, read by one walk, so they cannot drift on what counts as a verb read
or a file served at no address (`fixtures/react-next`, `fixtures/medusa-fs-router`).
SvelteKit's `src/routes/**/+server.ts` exports its verbs by name; a group in
brackets drops out, `[id]` and `[[id]]` are params (a matcher after `=` is no part
of the name), so is a segment holding one (`foo-[id]`, keyed `/foo-:param` with
`rawPath` `/foo-:id`, a route apart from `bar-[id]` and more specific than a bare
`[id]`, joined only to a request segment with that text around a value:
`/foo-42`, not `/bar`), `[x+2e]` and `[u+00e9]` are the characters they escape
(`?`, `:` and `/` kept encoded as `%3F`, `%3A`, `%2F`; an escape past the last
code point is literal text), and `[...rest]` is the rest of the path. A request
that leaves an optional segment out (`/files/a.txt` for `[[lang]]/files/…`) is
joined to the route as well. Beside a page, `+page.server.ts` answers the page's
GET by its `load`; where a `+server.ts` beside it exports GET too, that verb keeps
the address and the page's load is its own entry (key suffix `#page`,
`meta.contributes: "page"`) that no request is joined to. A `+layout.server.ts`
load runs with every page beneath it and is no address's GET: it is an entry of
its own (key suffix `#layout:<file>`, `meta.contributes: "layout"`). Two route
files claiming one verb and address otherwise keep the first and say the second
in a `route-claimed-twice` row. Each member of a page's `actions` is a POST to it - the `default` one at the
page's address, a named one at `?/name` after it (an entry keyed
`POST:/orders/:param?/note`, its `meta.action` the name); an action written as a
method has nothing to point at and is a `route-handler-unread` row
(`fixtures/sveltekit-server-routes`). What a `load` or an action returns is its
answer (the page's data, typed as written), and a layout at the root keeps
`rawPath` `/` like every other route. Remix's flat routes are one name per route,
its segments separated by dots - `app/routes/api.orders.$id.ts`, or a folder of
that name holding `route.ts` - where a leading underscore is a layout that adds no
segment (a trailing one only leaves the parent's layout, and what is left is
read as usual: `users.$userId_.edit` is `/users/:userId/edit`), `$id` a param,
`$` the rest of the path, `(en)` an optional literal segment and a dot in
brackets a literal one, whole (`[sitemap.xml]`) or in part (`sitemap[.]xml`); a `loader` answers GET and an `action` POST - or, where the action compares
`request.method` to string literals (`=== 'DELETE'`, `case 'PUT':`), the verbs it
names - and a route module with neither is a page and says nothing
(`fixtures/remix-flat-routes`). React Router v7 declares its routes in
`app/routes.ts` instead: the default export's `route(path, file, children)`,
`index(file)`, `layout(file, children)` and `...prefix(path, children)` are read
into each module's address, its params named as configured (`rawPath`), and each
module is read the way a Remix route module is (`fixtures/react-router-config`).
`flatRoutes()` from `@react-router/fs-routes` - the whole export, spread into a
list or handed to `prefix` / `layout` - reads the directory it names (`routes`
unless `rootDirectory` says otherwise) by Remix's flat convention, under the
address it sits at; a module the config names that is not in the project is a
`route-module-not-found` row at the line naming it. A file-system
router nobody has described — `@fastify/autoload`, or a convention of the
repository's own — is not guessed at: the reader says, at `info`, that it cannot
tell such a repository from a library that merely depends on the framework
(`fixtures/express-fs-router`).

### `flowatlas mcp`

With no flags, serves the graph over stdin and stdout. That is what an editor
runs; you rarely type it yourself.

| Flag | Default | Does |
|---|---|---|
| `--config <path>` | found upward | which project to serve |
| `--db <path>` | the configured one | serve this database directly |
| `--install` | off | write `.mcp.json` into every repository of the project |
| `--repo <name>` | every service | with `--install`, only this one |
| `--dry-run` | off | with `--install`, say what would change and write nothing |
| `--all-tools` | off | list every tool, not only those the project can answer, whatever the configuration's `mcp` block says |
| `--no-always-load` | off | list no tool to load upfront: Claude Code defers every tool, the core ones too ([the core tools, loaded upfront](mcp.md#the-core-tools-loaded-upfront)) |
| `--upfront <tools>` | the nine core tools | only these core tools load upfront, comma-separated (`who_calls,impact,search,get_flow`), before the configuration's `mcp.upfront`; a name that is no core tool stops the command at start (P392) |
| `--no-resources` | off | offer no resources: the server declares no resources capability, so a client adds no tools of its own to list or read them; off when either this or the configuration's `mcp.resources: false` says so (P430) |

Without `--all-tools` the server lists the tools the project can answer and
tells the client when that changes: the run-time tools appear after
`flowatlas observe`, `check_rules` once rules are configured, and so on
([which tools appear when](mcp.md#which-tools-appear-when)); `mcp` in the
configuration tunes it. A configuration whose `mcp.include` or `mcp.exclude`
names a tool there is none of stops the command at start, exit code 2, naming
the tool and the nearest one.

`--install` merges rather than overwrites, so servers a repository already has
survive. It writes the bare `flowatlas` command when one is on your path and an
absolute path when none is, so it works with nothing installed.

The server answers `initialize` with the command's own version as
`serverInfo.version` (what `flowatlas --version` prints). The tools, prompts
and resources it serves are in the [MCP guide](mcp.md).

---

## Building

### `flowatlas build [dir]`

Reads every repository in the configuration and joins them. The optional
argument is a directory to find the configuration from.

Writes three files to the output directory, `.flowatlas` by default:
`project-graph.json` is the whole graph and the canonical artefact,
`link-report.json` says what joined and what did not, `graph.db` is the same
graph as SQLite and is what every query reads.

#### A service inside another's folder

A service configured inside another's directory - the applications in
`apps/server/apps/*` beside an `apps/server` that is a service too - is left out
of the outer service's reading, the way a tsconfig's `exclude` leaves a
directory out, and out of the files its build stamps (R205). Each is read once,
as itself; before, its ways in were drawn twice, once in each service. Only a
configured service is left out: a folder below that is not one stays the outer
service's code (`fixtures/nested-service-folders`).

#### Which configuration it reads

`--config`, or the `[dir]` argument, names it. Otherwise it is found from the
working directory, as every command finds it: `flowatlas.config.json` in that
directory or the nearest one above it (R182). Inside a checkout (below a
directory holding `.git`), one at or below the checkout's top is used as it is;
one in a folder above the checkout is used only when it lists a service whose
repository is the checkout, is inside it or holds it - the folder holding
several repositories, which is the layout this tool is for. Any other one up
there belongs to another project: the search walks past it and, when nothing
else is found, the error names it, with `--config` to use it anyway. Outside a
checkout the nearest one is used. When the configuration a build reads is in a
folder above the one it ran in, the build says so on its first line, on
stderr:

```
configuration: /work/shop/flowatlas.config.json (found above /work/shop/apps/web)
```

A configuration with no services, or an empty file, is not built: the build
prints one line saying so, with `flowatlas init` and `flowatlas link` as the
next step, writes nothing and exits 2, rather than a summary of zeroes and
exit 0. `--watch` and `--background` refuse it the same way.

How far it looks above a repository is bounded (P334). Where a reader looks up
the directories for a file - a linter's shareable configuration or plugin, a
Nuxt layer or module under `node_modules` - it stops at the repository the
service was given, widened to the outermost workspace above it that declares
it a member, so a package still finds what its workspace installs; a walk
given no repository - the workspace roots above a package, the package a file
is in, a tsconfig's relative `extends`, a workspace application's manifest, a
Prisma schema, a gRPC contract's search top, the checkout a build is stamped
with - stops at the outermost directory the build was asked to read that holds
where it starts (its configuration's, a service's, each widened to the
workspace that declares it a member, P340), inside a checkout never above its
top, the nearest `.git` (a gRPC contract's search top at this configuration's
directory too, where that comes first); a configuration kept beside or below
its services reads no higher in its checkout than it was given (P357). A
search for what services share - a gRPC contract's search top, a Prisma
schema - reads from the deepest directory holding everything the build reads
in that checkout, so a contract kept at the top the services and documents it
reads share is still found (P357). Every
command that loads a configuration bounds its reading this way - a build, a
reading of one service, the MCP server and the commands asking about a
repository - and a project opened by a library caller with none set is bounded
at its root, widened the same way (P357). None reads in the home directory or
at the file system's root. The version of the CDK an app is built with is looked
for from the app's directory up to the service's repository and on to the
outermost workspace above it that declares it a member (P348), as the readers
above are. Finding this configuration from where a command runs is not such a
walk: see [Which configuration it reads](#which-configuration-it-reads) below. A linter configuration's `extends` by a
path climbing out of the repository is not followed. The TypeScript checker's
module resolution finds no `node_modules` or `@types` above the top of the
checkout a service is in (outside any checkout, above what the build reads,
else above the service's root and its workspace, P340); an install inside the
repository resolves as the compiler resolves it, one at the checkout's top for
a service below a narrower root included, since that is what Node and the
compiler resolve it from. A tsconfig `extends` naming a package is resolved
the same way, every tsconfig read outside the compiler's own project
included; one installed only above is a `tsconfig-extends-installed-above`
row naming it (P357). What a service's tsconfig names by a path above what the
build reads is said too: a relative `extends` or a project `references` names
there is read as the compiler reads it, a `tsconfig-read-above-root` row at
level `info`; a directory `include` or `files` names there is not read, a
`tsconfig-not-read-above-root` row.

Everything else it keeps is in the same directory, and nothing is written into
the repositories it reads:

```
<output>/
  project-graph.json   the whole graph
  link-report.json     what joined and what did not
  graph.db             the same graph as SQLite
  cache.json           the file hashes the next build compares against
  freshness.json       each service's checkout and every file read, for answers to say when the code moved,
                       and what the link read beside them (`inputs`)
  stand-ins.json       the package sources and shape files worked out once for every reader
  names.json           the names the search hook can say something about
  card-names.json      the names a prompt card can answer for
  edits.json           each file's names another repository uses, for the edit hook
  leftovers.json       which reports and cached graphs a build looked through for secrets an earlier version kept
  services/<name>/
    graph.json         one service's own graph, reused when it has not changed
    pulled.json        the team's graph of a service not checked out here, as `build --on-pulled` linked it
    cache.json         that service's file hashes, whichever reader read it
```

`<name>` is the service's name, written so it is always one directory: lower-case
letters, digits, `-`, `_` and an inner `.` are kept, and anything else, an
upper-case letter included, is written as `%` and its code, so `@shop/Orders`
is `services/%40shop%2F%4Frders/`. Two services never share a directory, even on
a disk that ignores case. A service renamed or removed from the configuration
has its directory removed by the next build, when nothing but the build's own
files are in it.

`stand-ins.json` is internal and versioned on its own: the index of the
package sources a service may read in place of an install (`packageSources`)
and every listed shape file, worked out once by the build and handed to each
repository it reads in a process of its own, so none of them indexes or parses
them again. Nothing else reads it. A reader handed one of another version, or
one it cannot read, works them out itself; `flowatlas extract` run by hand
always does, and comes to the same graph.

An earlier version wrote each service's graph and file hashes into
`<repo>/.flowatlas/`. Where it finds those, `build` names them once, as safe to
delete, and leaves them where they are; `--json` carries the same sentence in
`notes`. A `.flowatlas` that is the configured output itself, which it is when
the configuration sits at the root of the one repository it reads, is not
named. Upgrading reads every repository once, with `cache-invalid:version`, and
the build after that is incremental again.

| Flag | Default | Does |
|---|---|---|
| `--config <path>` | found upward | which project to build |
| `--out <dir>` | the configured `output` | where everything above goes, `services/` included |
| `--concurrency <n>` | processors minus one | how many repositories to read at once |
| `--service <name>` | every service | read only this one and take the rest from the cache. Repeatable. What changed in the others since they were read, the configuration too, is left for the next build to see (R261) |
| `--no-cache` | off | ignore the recorded file hashes and read everything again |
| `--watch` | off | keep running, rebuilding after every change |
| `--wait <seconds>` | `0` | wait this long for a build that is running before stopping |
| `--background` | off | build in a process of its own and return at once; what it says goes to `<output>/build.log` |
| `--timing` | off | print how long each phase took, as JSON |
| `--skip-frontend` | off | leave out the services a frontend extractor reads |
| `--heap <megabytes>` | a share of the machine | heap limit for each repository read |
| `--json` | off | print the report as JSON instead of a summary, with `notes` added when the summary would have said something beside it |

A hash is recorded per source file, so a second build of unchanged sources reads
nothing and still writes every output. Whether each repository's dependencies are
installed is recorded too, because a repository read without them is a different
answer rather than the same answer read faster: the ordinary sequence of clone,
build, install, build re-reads on the second build and says
`dependencies installed in .` for why. A package the last reading said is not
installed is looked for by its name on each build, where the checker would find it: beside
the service and in every directory above it up to the top of the checkout (P340), so one that comes into an install that was there, with the lockfile
as it was, reads the service again too: `@nestjs/axios is installed now` (R265). One
still missing costs no reading. `check-change`, `--service` and the graph of a commit
kept from a comparison follow the same rule. So is a declaration file of the service itself
that an import led to (R261): one that changed, went or is new reads the whole service
again (`src/shop.d.ts changed`, `declaration file src/shop.d.ts added`). Under `--watch` each repository's parsed
program is held open, which is where most of the saving comes from.

What stood in for a package that is not installed is recorded as well: the
shape files each service's `shapes` globs expanded to, with a hash of each, and,
for every package the reading wanted (one it read the source of, one a shape
file declared, one nothing answered or two directories claimed), what the
package index answered. A build that finds any of that moved reads the service
again and says which: `stand-ins changed: shape file flowatlas-shapes/flags.d.ts
added`, `stand-ins changed: package @acme/flags now at flags-lib`, or `now claimed
by 2 directories (...)`. A package directory nothing in a service imports does
not re-read it. The pattern files a service lists (`patterns`, below) are
recorded the same way, each with a hash: a file added under a listed glob, an
edited one and a removed one read the services that list it again
(`stand-ins changed: pattern file flowatlas-patterns/house.yml changed`). The package index is worked out again on every build, a
`--watch` rebuild included, workspace members and all.

`--watch` watches each repository, and beside them what stands in for a
package, so a change there rebuilds without a save in a repository and reads
again only the services it concerns, with the reasons above:

- the directories directly beside the configuration, each one appearing or
  going away, and the `package.json` or `pnpm-workspace.yaml` at the top of
  each and of the configuration's own directory (when a service reads package
  sources from there, the default);
- the members a workspace kept there declares: the directories its globs name
  and each member's `package.json`;
- every `shapes` and `patterns` entry, from its directory, or from the deepest
  directory of it that exists while it does not;
- the files a reading read from outside every repository (a package's source,
  its manifest), each by name;
- where each repository is: one removed and put back is opened and watched
  again;
- the configuration file itself (below).

Nothing deeper is walked, so a large directory appearing beside the
configuration costs one listing. A file inside a repository is its watch's;
the output directory, `node_modules`, `dist`, `build` and dot directories are
never watched, unless a `shapes` or `patterns` entry names one. The line the watch prints when it starts says what it watches,
for example `watching 2 repositories, the directories beside the configuration
and 1 shapes entry`; it is printed once the platform is listening, so a change
made after it is heard (on macOS a watch starts listening a moment after it
starts, and the watch waits for a write into a directory of its own under the
system's temporary directory to be reported first). The configuration file is watched too: an edit to it
rebuilds from the edited one, with every repository opened again for it, a
service it adds watched and one it drops let go. One that does not load says
why, and the watch goes on until it does.

Each repository is read in a process of its own, and the whole of it is held in
memory while it is read, so a large monorepo with its dependencies installed can
want several times the heap the runtime picks by default. A share of the machine
is asked for, divided by how many repositories are read at once and never less
than the runtime would have given; `--heap`, or a limit already on `NODE_OPTIONS`,
wins over that. A read that does not fit says so, names the repository and the
limit that did not hold, and leaves exit code `2`.

Exit code is `2` when a repository could not be read; the others are still built
and joined. A build that fails leaves the graph the last good build wrote, rather
than writing the project minus whatever failed over the top of it. Where there
is no earlier graph to keep, the partial one is written with the failure recorded
against the service, and `doctor` refuses it.

**What the summary says.** The `channels` line counts the channels with a
publisher and a handler as `joined`, and of those, in brackets, the ones joined
only because of a subscription (or a publish) by a pattern (P407): a handler of
`order.*` is a handler of `order.created`, and the pattern's own channel has a
publisher while a channel it selects has one. The bracket is left out where no
pattern joined anything:

```
channels: 5 total, 5 joined (4 by pattern), 0 with no handler, 0 with no publisher
```

`doctor`, `stats` and the MCP server's `start_here` count a pattern's channel
the same way. A pattern that selects no channel is one `pattern-selects-nothing`
row (`info`); one that cannot be run, one `pattern-unreadable` row. Where a
publish of the pattern's scope (its transport, and its exchange or service) has
a name that was not read, nothing matching is not a claim the graph can make:
the row is `pattern-may-be-fed-by-unread` instead, naming where that publish
is (R184). So it is beside a publish of the same transport whose exchange was
not read, where its name is not read or is one the pattern selects: the row
names it after the others, "on an exchange not read" (R195). A publish sent to
a pattern scoped to an exchange counts the listeners of its transport whose
exchange was not read (`meta.exchange: null`) the same way, as ones it may
reach (R201).

**Events emitted in one process (P408).** `@nestjs/event-emitter` and
`eventemitter2` are read with no configuration, as the built-in transport
`event-emitter`:

| Written | Read as |
|---|---|
| `emit(name, ...values)`, `emitAsync(name, ...values)` on an `EventEmitter2`, injected, constructed or a class extending it | a publish; the payload is the values, one parameter of the listener each (R203) |
| `@OnEvent(name)`, `@OnEvent(name, options)`, `@OnEvent([a, b])` | a handler of the event named; a list is one name (see below); a symbol held in a `const` is the event `Symbol(<description>)` |
| `on`, `once`, `addListener`, `prependListener` (`name, listener`), `many` (`name, times, listener`) | a handler, the listener followed as for any subscription |
| `onAny(listener)` | a handler of every event the emitter carries in its service |
| `EventEmitterModule.forRoot({ wildcard, delimiter })`, `new EventEmitter2({ wildcard, delimiter })` | the emitter's settings, literal or through a `const` |

The channels are the service's own: the id carries the service,
`channel:order.created@shop`, so two services emitting an `order.created` each
in its own process are two channels and never joined. A channel asked by the
name the code writes (`flowatlas channel order.created`, `who_consumes`) is the
one service's, or each one's is listed. With `wildcard: true` a name whose
segment, split on `delimiter` (`.` unless set), is `*` (one segment) or `**`
(any number, none included) is a pattern: on a handler it is joined to every
event of its service it selects, on an `emit` to every handler whose name it
selects (P407). Without `wildcard: true`, as the library's default, `*` is a
character like any other. Where a setting is built when the code runs, spread
from elsewhere, set differently where the emitter is made twice, or nothing
that makes the emitter is read, the pattern is still drawn, with what was
assumed, and its joins are `heuristic`.

These rules are checked against eventemitter2 6.4.9 by running it (P408 D1),
and where the library differs from a plain reading of its patterns, the
library is followed:

- `delimiter` may be any non-empty string (`::`, `->`); a name is split on the
  whole of it.
- The emitter walks a name once and never goes back: `**` followed by a
  segment stops at the first place that segment fits (`**.a` takes `x.a`, not
  `a.a.a`); a last `**.*`, or `*` before a last `**`, may take no segment
  (`a.**.*` takes `a`).
- A listener holding `**` twice in a row is never registered, and one holding
  `**.*` before its last segment is handed no name; each is joined to nothing,
  with a `pattern-unreadable` row saying why.
- `emit('order.*')` reaches a listener registered under a pattern too
  (`@OnEvent('order.**')`), as the emitter's walk decides.
- With `wildcard: true` a listener on a symbol is never registered (a
  `pattern-unreadable` row), and an emitted symbol is one segment: `*` and
  `**` hear it, `stock.*` does not. With patterns off a symbol is a name like
  any other; where `wildcard` is not read the listener is joined `heuristic`,
  saying so.
- A list handed as the name (`emit(['order', 'created'])`,
  `@OnEvent(['order', 'created'])`) is one name: its segments joined by the
  separator with `wildcard: true`, the text `order,created` without. Where
  `wildcard` is not read, or an entry holds the separator, it is not read and
  a row says why. That `@OnEvent` hands its list to the emitter unchanged was
  not checked by running the framework module.
- A `*` inside a name (`emit('order.cr*')`) is a character, and `order.*`
  selects it as any other segment. A part of a name not read is written
  `${…}` (R183), never `*`, so the two are never confused.

Which emitter a call goes through is read (R203). The framework's
`EventEmitter2`, injected, is the service's one bus, and so is an emitter made
once and shared - exported, or held by a module. An emitter a class makes for
itself (`private bus = new EventEmitter2()`, or assigned in its constructor)
and never hands out is that class's own: its channels are the class's,
`channel:price.changed@catalog#src/prices/price.feed.ts:PriceFeed`, joined
only to its own listeners - its `onAny` hears its own events alone - and its
settings are those of its own construction, left out of the service's. Where
the class hands it out (returns it, passes it on, another class reaches it) or
sets the field to something else as well, whether it is shared is not read:
its events are read as the service's, and a `bus-instance-unread` row says
why.

Each instance of such a class has its own emitter (R209). Inside the class
every instance runs the same code, so what the class emits and listens to
itself joins for each instance and stays on the class's channels. A call its
methods make for a caller - a listener or a name handed in, read at each call
(R199, P267) - goes through the instance that caller names: where the caller
tells it apart, a `const` made with `new Shelf()` (`front.listen('restocked',
onFront)`), a field set once to one, or the construction itself, it is drawn
on that instance's channel,
`channel:restocked@catalog#src/shelves/shelf.ts:Shelf@src/shelves/shelves.ts:front`,
and joins nothing another instance carries. Where a class's channel and an
instance's share a name, the linker moves the class's ends onto every
instance's channel of that name (each edge says so under `onEveryInstance`),
and the class's channel goes. A call through an instance not told apart - a
parameter, a `let`, a value a function returns - is on the class's channel,
every instance's, and its edge says why under `busInstanceUnread`; so is one
through a field another object sets as well (`yard.rack.slot = new Bin()`, a
value whose type is the holder's class or is not read), or a class extending
the holder sets through `this` (R211). A pattern of one instance selects its
own channels and the class's, never another instance's.

A method of the class that listens or publishes with nothing handed in
(`watchAll() { this.bus.onAny(…) }`, `watchFilled() { this.bus.on('filled', …) }`)
is on the instances it is called on, where it is called only from outside the
class, each instance told apart (`left.watchAll()`), or through methods of the
class that call it on `this` and are themselves called so (R211): its ends are
on those instances' channels, and an `onAny` registered there hears those
instances' events and the class's own, carrying `busInstances` on the consumer.
Written in a constructor, a field or a static member, in a method nothing in
the code read calls (a framework's hook), one handed on by reference, called on
an instance not told apart, or called by its name on a value the checker does
not tie to the class (a shape it fits, `any`), it stays the class's, every
instance's. Where a call from outside on an instance not told apart is what
keeps it so (`bin.watchEmptied()` on a parameter `bin`), its edges, or the
`onAny` consumer, say why under `busInstanceUnread`, as a call read at a
caller does (R214); one simply the class's carries no mark.

A publish with several values (`emit('order.placed', order, source)`) hands
each to the listener as a parameter of its own: the emit edge carries every
value's type, read up to the first spread or value not read, and the contract
check compares each with the parameter in its place (`placed(order: Order,
source: string)`), one comparison per position, keyed `<edge>#2`, `#3`. A
value the listener takes no parameter for is one it ignores, and a parameter
no value fills is left to the code; one value is compared as before.

A listener marked by a decorator of the repository's own that applies
`@OnEvent` is read as `@OnEvent` (R221): `function OnBatchEvent(event) {
return (target, key, descriptor) => { OnEvent(event)(target, key, descriptor);
}; }`, one handing it to `applyDecorators(OnEvent(event), …)`, one answering
`OnEvent(event, options)`, a `const` holding `OnEvent('stock.counted')`, and
one of the repository's own calling another (up to three deep). The name is
read where the listener writes it, `@OnBatchEvent(ACCOUNT_BILLED)`, each
parameter on the way bound to what its call hands it - a name the decorator
builds (`` const event = `${entity}.${action}` ``) included - and the consumer
and its edges name the decorator written on the listener under `meta.via`. The
same holds for any decorator a description knows on the method itself
(`@EventPattern`, `@MessagePattern`, a custom `consumers` entry), not for one
whose channel is above the class, whose job or exchange another argument
names, or that needs values written on it. A decorator of the repository's own
that applies nothing a description knows marks nothing.

On any transport, a publish's name built out of parts - a template, a `+` of
text, or what a helper of the repository's own answers with (`emit(eventName(entity, action), batch)` with
`` const eventName = (entity, action) => `${entity}.${action}` ``) - is read
through the helper, its parameters (a destructured one key by key) bound to
what the call hands it (R221). A part that is a parameter of the function the
publish is written in is read at each call of that function, as a name handed
in whole is (P267): `emitRecordBatch({ entity: 'invoice', action:
RecordAction.Created })` publishes `invoice.created` there. A name none of
which is read where it is written is drawn at each caller that reads some of
it, a part the caller works out when the code runs being `${…}`; one read in
part where it is written (`` `account.${event}` ``) moves to its callers only
on a bus inside one process, and only where every caller reads all of it -
across services `shop:${…}:events` stays the one channel the other end,
written the same way, joins. A subscription whose name a helper answers
(`on(stockEventName('north'), …)`, `subscribe(settledKey(runId))`) is read
through it where it is written, so it meets the publish built the same way.

A `broker.custom` entry written for the emitter before it was read built in -
an `emit`, an `on` on `EventEmitter2`, `consumers: ["OnEvent"]` - matches the
same calls: each is read once, by `event-emitter`, its channels the service's
own, never again on channels of no service, and one `description-redundant`
row (`info`) per service says the description can be removed
(`fixtures/in-process-buses`).

**Redis subscriptions by pattern (P409).** The pattern verb of either client
(`psubscribe`, `pSubscribe`, `PSUBSCRIBE`, with its `pmessage` listener)
subscribes by a glob over characters - `*` any run, `:` and `.` included, `?`
one character, `[abc]`, `[^a]`, `[a-c]`, `\` escaping the next - so `orders:*`
is a handler of `orders:eu:created`. The plain and sharded verbs take a name.
Every name or pattern is read (R200): one argument each (`subscribe('a',
'b')`, `psubscribe('a:*', 'b:*')`), a list (`subscribe(['a', 'b'], listener)`)
or a list the code states spread in (`subscribe(...CHANNELS)`), each its own
edge from the one consumer; an argument not read is a row and the rest are
still drawn. A function `ioredis`'s `subscribe` is handed is told how the
subscription went, `(err, count)`, not each message (R207): the handler is the
`message` listener on the same connection, as for a call that hands over none.
On the other client the function is the listener; where the client is not
read, a first parameter named `err` says it is a completion callback, and any
other is a `consumer-handler-unresolved` row rather than a guess.
A NestJS client or handler registered with `Transport.REDIS` (as for NATS and
MQTT, P410) is read on the Redis transport, the same one a plain client
publishes on, and where its server's `options.wildcards` is `true` (written in
place or in a `const`) a handler's name is a glob too; where the options are
not read the join is `heuristic` and says so. A pattern with a part worked out when the code
runs (`` `stock:${warehouse}:*` ``) is kept as a name and is one
`pattern-unreadable` row (`fixtures/redis-patterns`).

Beside the counts of calls, browser requests, channels and routes, these lines
are there to stop a partial reading passing for a whole one:

```
ways in: 6 found, 1 with a handler that was read, 5 without — only the second number is coverage of what happens after the request arrives
widget contributed no node: read by @flowatlas/extractor-react, and no frontend adapter recognises it, …
web found at arm's length: nestjs-http (through @sibling-types/platform-types)
ingest read with nestjs-kafka from devDependencies: kafkajs, imported by src/main.ts
billing read receivers a client handed back by the package named in source, as it is not installed: kafkajs (1 call, from kafka.consumer()); amqplib (1 call, from connection.createChannel())
web read receivers by the class their declaration names, as its package is not installed: socket.io-client (7 calls, Socket in this.socket)
imports the checker could not resolve: gateway (12) — check their tsconfig paths; what a missing type was going to say is missing from this graph
```

- **`ways in`** counts entry points found apart from entry points whose handler
  was read, because only the second is coverage of what happens after a request
  arrives. It is the same count `doctor` refuses a service on
  (`fixtures/next-hollow`). A route a platform puts straight onto a queue, a
  topic or a bus has no handler by design: its work is the message it sends,
  and it counts as read when that message was.
- **`contributed no node`** names a service a reader opened and put nothing into
  the graph from, with why. It looks like success otherwise.
- **`found at arm's length`** names a framework a service has only through a
  workspace package it declares. That is right when the package's code runs in
  the service, and wrong when the package merely imports the framework's types,
  and the rule cannot tell the two apart, so it says which package it came
  through and leaves the judgement to you (`fixtures/next-sibling-nest-types`).
- **`read with ... from devDependencies`** names a broker transport switched
  on only by a client declared in `devDependencies`, and the source file that
  imports it, which is why it is read (R205): a bundled worker keeps its client
  among its development tools (`fixtures/dev-dependency-clients`). One that no
  source file imports - only a test, or a tool's `*.config.ts` - is not read,
  and that is said too: `toolkit not read with nestjs-kafka: kafkajs only in
  devDependencies, and none of its source files imports it (tests and tool
  configuration aside)`. Nothing is said where `adapters.force.broker` or
  `adapters.auto: false` chooses the transports.
- **`read receivers a client handed back`** names, once per service, the
  broker clients read on a value another client of the same package handed
  back while that package is not installed (R206): `kafka.consumer({ groupId
  })` on `new Kafka(...)`, `connection.createChannel()` on what
  `amqp.connect(url)` answered. With nothing installed the checker gives such
  a value no type, so the reading follows it back - through `const`s, a field
  one place sets (others only clearing it), `await`, a function of the
  repository's own whose every `return` agrees, and a function of the package
  called by its imported name, at most four calls - to a client the source
  states, and takes the value as that client's package with no class. A
  description matching a receiver by package and method reads it, its edges
  `heuristic`; one that needs the exact class (a `FlowProducer`, a client
  class of the AWS SDK) does not, and that call is a
  `receiver-class-not-stated` row. A name that may be given another value, a
  parameter, or returns that disagree stay unknown. The line stands for a
  `receiver-handed-back` note per package (`fixtures/handed-back-clients`);
  installing the dependencies reads the receivers by their types instead.
  The data layer follows a handed-back value by the same reading (R212):
  `client.query('select … from orders')` on the client `await pool.connect()`
  hands back, `mongo.db('shop').collection('carts').find()`, and a collection
  kept in a `const` are read as queries of their library, `heuristic`, where
  nothing the source states for the value itself reads it first; on such a
  value only the calls the library's description lists as touching data are
  queries (`client.release()` is not; `fixtures/settings-topics-handed-queries`).
  On a `pg` pool or client however it is known, `connect`, `end`, `release`
  and `on` manage the connection and are not queries either: nothing is
  drawn and no `sql-parse-failed` row is written (R215).
- **`read receivers by the class their declaration names`** names, once per
  service, the calls read on a receiver whose declaration writes a class of a
  package that is not installed, where that reading is new (R210): a browser's
  socket kept in a field, `private socket: Socket | null`, with
  `socket.io-client` in the manifest only. The class is read past `| null`,
  `| undefined` and `?:`, and a field or a `let` typed with nothing (or `any`)
  whose every value is a call of a function imported from the package -
  `io(url)`, `connect(url)` - is read as that package's. Both ends of the
  socket are read on it, a listener included, its edges `heuristic`; a
  receiver stated only by a `new X` in place still needs the checker for a
  listener. The line stands for a `receiver-type-stated` note per package
  (`fixtures/browser-socket-field`).
- **`imports the checker could not resolve`** names the repositories where types
  went unresolved, and how many. Where one of them has no `node_modules` at all,
  the advice about `tsconfig` paths gives way to one sentence saying the read was
  partial, printed once in `extract` and `build` and at the head of `doctor`:

  ```
  billing’s dependencies are not installed, and 12 types could not be resolved: this is a partial read. …
  ```

  Most of a repository still reads without its dependencies — what its own
  source states, including the table a model class names and the application
  `express()` makes, the latter as sure as a typed one (`fixtures/db-not-installed`,
  `fixtures/express-not-installed`) — so the sentence promises only what an
  install recovers: what a package declares, never what a package generates.
  It is never printed for a repository that has had an install, nor for a
  service of type `fastapi`, whose reader looks at nothing installed.
- **`guards:`** lists, for each service, the guards that are only probable, with
  the ways in each is in front of and the reason with its file and line, and
  what stands in front of a way in and was not read (P437). A guard means that
  the code was recognised as a check in front of the route that turns away a
  caller without a credential; it is no proof that nobody gets past it. Where
  the reader gave no reason the line says that the check was not recognised for
  certain. A Python route gives its reasons too (P439): a way past the refusal, a
  condition that chooses the dependency or installs the middleware, what of it was
  not read. Five of each are named; `doctor.json` holds all under
  `unresolved.guards`, and holds no such key where every guard is certain.

**The last line: missed, notes, findings.** Every unresolved row is one of three
kinds, decided by its reason (`ROW_KINDS` in `@flowatlas/core`): a **gap** (the
reader could not follow something), a **note** (how a join or a reading was
made; nothing was missed - a base address taken from a repository's own files, a
package read from its source) or a **finding** (something about the code
itself - a likely N+1, a route with no guard). `graph.db` stores each row's
kind, and a finding's risk (auth, performance, wiring), in the `unresolved`
table's `kind` and `risk` columns when the graph is written, and every reader
reads them back; a database written before those columns is read by deciding
them again, the same way. The build ends on one line that counts them apart,
never added together:

```
missed: 9 over 21 sites · notes: 8 · findings: 4 · 3 sites with nothing to join
```

So a request joined from the value a file gives its setting lowers `missed` by
one and raises `notes`, and a likely N+1 is counted where a reader looks for it.
The same five figures, from the same function (`countsOf`), are what `doctor`,
`stats`, the page and the graph server's `start_here` say about one database:

| Name | Counts | Where |
|---|---|---|
| `missed` | gap rows that say something was not read (not at level `nothing`) | build line, `totals.missed`, doctor `unresolved.rows`, page "Missed", MCP `counts.gaps` |
| `sites` | the places the missed rows stand for, folding included | build line (`over N sites`), `totals.sites`, doctor `unresolved.sites` |
| `notes` | rows saying how a join or a reading was made | `totals.notes`, doctor `unresolved.notes`, page "joined from files" |
| `findings` | rows saying something about the code | `totals.findings`, doctor `unresolved.findings` and its findings line |
| `nothing` | places with no edge to draw (gap rows at level `nothing`) | the last clause of the line, doctor `unresolved.nothing` |
| `totals.unresolved` | deprecated since 0.6.0: equal to `missed`, written for one more version | `link-report.json`, `graph.db` |
| `project.unresolved` | every row, all three kinds, nothing dropped | `project-graph.json` |
| `LinkReport.unresolved` | the rows raised while joining, a subset of the above | `link-report.json` |

A report written by 0.5.x has `totals.unresolved` alone; the page, `stats` and
the watch line read `missed` and fall back to it.

**What a service is.** A service is an application together with the workspace
packages it declares, read from `workspaces` or `pnpm-workspace.yaml` and written
down nowhere. The application's directory stays its identity and the directory
every path is measured from, and a file of a package it reads is named as one:
`../../packages/orders-lib/src/index.ts`. So a Next.js application in `apps/web`
whose handler bodies are in `packages/` is one service and one walk from route
to what the handler reaches (`fixtures/next-monorepo`). Which packages count is the line the package
manager draws: the service's own manifest in all four dependency sections,
because its devDependencies are its own build and tests, and a member's in
`dependencies`, `peerDependencies` and `optionalDependencies` only, because a
member's devDependencies are never installed for whoever depends on it
(`fixtures/nest-dev-sibling`). Each package is compiled with its own `paths`, so
an alias only that package's `tsconfig.json` defines resolves inside it
(`fixtures/workspace-package-paths`). A package of the extent imported by its
name with nothing installed is read where its `exports` map says, and where the
map names only a build a fresh clone has not got (`./dist/types/index.d.ts`), at
the source that build is made from (`src/types/index.ts`); a subpath the map does
not name is still not importable, and a built package is still read at its build
(R180). A service that is itself the root of a
workspace — functions in its own `src/`, the client they share in
`packages/workflows` — takes in the members of its own workspace it declares,
wherever they sit: a member inside the service's directory is read even though
the service's own code is read from `src/` only, and a member it does not
declare is not (`fixtures/lambda-workspace-root`). A workspace root that
declares none of its members is read as it always was.

A package that is itself a configured service is not a library (P282). A front
end that declares its API's workspace package to import the API's types still
reads those files - their types resolve, a helper it calls is its function -
but the ways in written there, the API's controllers, resolvers and consumers,
are the API's alone: every reader drops the `entry` and `consumer` nodes written
in another configured service's directory (one neither this service's nor one
it sits inside), or in a library the service reaches only through that
service's package, with the edges at either end. A library the service declares
itself, or reaches through a library of its own, contributes what it did, and a
service a document declares has no code to be read twice. The rows written in
those files are still reported by both (`fixtures/service-package-types`).

An application of a workspace that keeps one manifest (see `link`) is built with
the root's manifest, so every reader the root's dependencies switch on is
switched on for it, and its libraries are what its tsconfig's `paths` alias:
`@shop/order-events` to `libs/order-events/src`, imported by the application's
code, and in turn by the libraries it reaches, is read as part of the service
exactly as a declared workspace package is. Every project of such a workspace
extends one root tsconfig, so every library is aliased to every application, and
which ones it is built from is read from its imports instead; an import of types
alone (`import type`) does not count, because the compiler erases it. A directory
with a tsconfig that does not extend the root's - a deployment's own folder in a
repository whose root manifest is for its tooling - is still no package at all
(`fixtures/workspace-one-manifest`).

**Where a shared library's ways in are drawn (R190).** A library shared that
way is read into every application that imports it, and its functions and calls
belong to each of them, so call chains and impact cross into it from every side.
The ways in it declares do not: a consumer or a controller in `libs/` runs where
an application registers it, not wherever the file is compiled. For a NestJS
service, every application its own files create (`NestFactory.create`,
`createMicroservice`, `createApplicationContext`) is followed from its root
module through `imports`, and what each module lists under `providers` and
`controllers` is registered there. A configured module, `CatalogModule.register({
role: 'warehouse' })`, is read through the method that configures it with its
parameters bound to what the call hands it: a condition they decide takes its
branch, one nothing decides takes both, a list a branch pushes onto counts,
whatever branch it is in, and a class that a registered one extends is
registered with it. A way in written outside the service's directory, on a class
the container makes (a decorated method, not a static one), is drawn only in the
services whose applications register its class; elsewhere its `entry` and
`consumer` nodes are left out with the edges at either end, and so is every row
about them, while the handler and the calls into it stay. A publish written in
the library is the other half and is placed the same way: inside a non-static
member of a class the container makes (one the framework's decorator hands to
it, `@Injectable`, `@Controller`, ..., or one some module of the project lists),
its `producer` node, its edges and a
channel only it fed are drawn only where that class is registered, so a
publisher only the worker runs does not leave an in-process channel in every
other application with no handler; the function making it, and the calls into
that function, stay. Where a root module or
a part of a tree could not be read, or the service's files or the shared files
it reads load a module lazily (`LazyModuleLoader`, whose `load(...)` brings in a
tree no reading sees), the ways in and publishes nothing was seen to register are
kept, as before, and one `shared-ways-in-unplaced` row per service counts them
and names the first place not read. A way in that is no handler of such a class
(a function, a file a router serves by its path), code in the service's own
directory, and a service that creates no NestJS application in its own files
are drawn as before (`fixtures/workspace-shared-library`).

**An edge to a node never written (R180).** A reader that draws an edge to a node
it did not write has a defect, and the graph leaves the edge out rather than
writing half of it. It used to refuse the whole service for it - `extract-failed`
over one edge, and every other node and edge of the service lost with it. The
edge is now left out and one `edge-end-missing` row at `action` stands in its
place, naming the edge (`meta.edge`) and the end that is missing
(`meta.missing`), on the end that is there; the rest of the service is read.
Report such a row: it is the tool's defect, not the code's. No fixture may carry
one (invariant I15), so a reader that starts drawing one still fails the gate.
An incremental build that leaves an edge pointing at a node it removed still
falls back to reading the repository whole, as before.

**One build at a time.** A build holds `<output>/build.lock` while it reads and
writes, so a watch, a build in another terminal and a hook never write one
database at once. A second build says which one is running and exits 2, or waits
with `--wait`; `--watch` holds the lock for each rebuild, not for as long as it
runs. A lock left by a build that is not running any more (a crash, a closed
terminal) is taken over, and the build says whose it was. A lock taken on another
machine, on a shared disk, is respected and named, since only that machine can
say whether its build is still running.

**In the background.** `--background` returns at once and builds in a process of
its own, waiting for the lock if a build holds it: what a git hook needs, since a
checkout must not wait for a build. When one is already waiting, a second request
is that one's too, so ten checkouts during one build earn one more build, not
ten. `<output>/build.log` holds what it said, moved aside to `build.1.log` past
1 MB.

**Whether the graph is behind.** Every build writes `freshness.json` beside the
database: the commit and branch each service's checkout was on, whether its files
differed from that commit, and the size, time and hash of every file it read. The
asking commands and the graph server's tools compare an answer's files with it:
an answer citing a file that changed since says so, on stderr for a person
(`built before 1 of the 4 files this answer cites changed
(orders/src/orders/orders.service.ts): run flowatlas build`) and as `stale` in
the JSON. A file whose time moved and whose text did not, a `touch`, is not a
change. A source file added since the build, in a directory the build read from,
that its own file selection would read, is said too, as `unread` in the JSON and
on stderr (`built before 1 source file was added that the graph never read
(payments/src/refund.client.ts): run flowatlas build`), for the services the
answer cites or every service when it cites none. `doctor` says which checkouts
moved to another commit or branch since the build (`checkout-moved`, an info row
that decides no exit code), which services hold such files (`files-unread`,
info), and which checkouts are behind their upstream branch as of the last fetch
(`checkout-behind`, info: `payments: 12 commits behind origin/main (last fetch 2
days ago)`, counted by git from the remote-tracking ref on disk; flowatlas never
fetches), and the graph server's `start_here` says the same under `moved`,
`added` and `behind`. It also says when the edit
hook's index beside the graph is missing, older than the graph, or recorded by
`build` as not written, with why (`edit-index-unwritten`, info, P396); `build`
says that failure on its summary too.

### `flowatlas agents install | status | remove`

Tells each assistant in the project's repositories when to ask the graph rather
than search the files, and with `--hook` adds three Claude Code hooks: after a
search, what lies in the repositories it could not see (P227); after an edit
that takes out a name another repository uses, who uses it (P387); and before
a prompt's first turn, the graph's answer for what it names (P386). The files,
the hooks and what each says are in the
[graph server guide](mcp.md#tell-the-assistant-when-to-ask).

| Flag | Does |
|---|---|
| `--instructions` | also a marked block in `AGENTS.md` (made where there is none), `CLAUDE.md` and `.github/copilot-instructions.md` (where they are) |
| `--hook` | also the search hook, the edit hook and the prompt hook (prompt cards, P386), in `.claude/settings.local.json` |
| `--no-prompt-cards` | with `--hook`, leave the prompt hook out, and take out one written before |
| `--shared` | the hooks in `.claude/settings.json`, committed, instead |
| `--terminal` | the guide and hooks for an assistant that asks the graph in a terminal, with no graph server: each question's command with `--format json`, no tool names and no ToolSearch (P392); `status --terminal` compares with it |
| `--review-skill` | also `.claude/skills/flowatlas-review-change/SKILL.md`, a Claude Code skill a person starts to [review a change past its callers](mcp.md#review-a-change-past-its-callers-p431) (P431); once there, a later `install` keeps it up to date without the flag |
| `--force` | replace a guide or a block edited by hand, or a file of that name that is not flowatlas's; at the review skill's path, one that is not flowatlas's only with `--review-skill` too |
| `--repo <name>` | only this service's repository |
| `--dry-run` | say what would change and write nothing |

`status` says, for each file, `installed`, `out of date` (the services changed
since it was written), `missing`, `edited by hand` or `not flowatlas`; for a
team's own file also `two blocks`, or `broken block` where a marker has no pair,
is quoted, or stands in other text or in a code block; and for any file `not
UTF-8`. `install` and `remove` leave such a file alone, `--force` or not, and
say how to put it right (R238). The
review skill is listed only where it is: absent is a choice, not `missing`
(P431). `remove`
takes out what `install` wrote and nothing else, and keeps a guide or a block
edited by hand unless `--force`.

The guide follows how the graph server loads its tools there (P380): where the
core tools load upfront (the default) it tells no ToolSearch call for them, only
one call for any other tool a question needs; where the configuration says
`mcp.alwaysLoad: false`, or the repository's `.mcp.json` entry says
`"alwaysLoad": false` or starts the server with `--no-always-load`, it writes
the one ToolSearch call that loads them, under the name the server is
registered as. Where the configuration's `mcp.upfront` or the entry's
`--upfront` names fewer core tools (P392), it says which are loaded already and
that any other loads in one ToolSearch call. The block `--instructions` writes
is re-sent on every turn beside the server's instructions, so since P427 it
holds the services and the questions in a few words (and the ToolSearch call
only where no core tool loads upfront); the habits and the call for each
question are the instructions' and the skill's.

With `--terminal` (P392) the guide is for an assistant that has no graph
server and a shell: the block lists each question with its command (`who calls
this: flowatlas impact <symbol>`), the skill's table has the terminal column
only, and the search and edit hooks name the command that prints the answer
(`flowatlas impact "<id>" --format json`) instead of the server's tool. Every
command answers with `--format json` what the server's tool of the same
question answers, so `complete` and `reach` read the same. It suits an
assistant whose MCP listing costs more than a shell call, and is the public
benchmark's arm E.

Without `--config` the configuration is the nearest above the working
directory. Run inside a git repository that is neither the project's root, one
of its repositories nor one holding them (a new repository made in a folder
under the project, say), all three refuse and write nothing, naming the
configuration found: run them from its root or one of its repositories, or pass
`--config` (P366).

### `flowatlas publish` and `flowatlas pull [source]`

One graph for the team (P236): CI builds and `publish`es the project's graph as
one file, and anybody `pull`s it to ask the whole project from a checkout of one
repository. The whole guide is [One graph for the team](team.md).

| Command | Does |
|---|---|
| `flowatlas publish [--output <file>]` | writes the graph just built, each service's own graph, and what is read beside them, with a manifest and checksums, as `<output>/flowatlas-graph.tgz`; never source |
| `flowatlas pull [source]` | fetches `source` or the configuration's `remote.url` (`gh:owner/repo/artifact`, `https://…`, a file), checks it, and installs it in `<output>/pulled/`; `--force` pulls even when nothing changed. A user name and password in an address, a value in its query or in a quoted header that is named as a secret, and the default of a setting so named, which 0.8.1 and earlier kept, are taken out as it is installed, and said to be in the source still |
| `flowatlas build --on-pulled` | reads the repositories checked out here, and takes every other one from the pulled graph |
| `flowatlas diff --pulled [head-ref]` | compares this checkout with the pulled graph, which is read rather than built |

With a `remote` in the configuration, a service whose repository is not checked
out is allowed, and every question reads the pulled graph when none was built
here.

### `flowatlas hook install | status | remove`

Git hooks that rebuild the graph in the background, so it follows a checkout or a
merge without anyone running anything.

```sh
flowatlas hook install              # every repository of the project
flowatlas hook install --dry-run    # say what would change
flowatlas hook install --repo web --on checkout,merge
flowatlas hook status
flowatlas hook remove
```

They are `post-checkout` (a branch checkout only, not `git checkout -- file`),
`post-merge` and `post-rewrite` (a rebase), each running
`flowatlas build --background` and returning at once. `--on commit` adds
`post-commit`, which is not the default: a commit changes no file on disk, and an
answer already says when a file it cites moved.

What is written is a marked block (`# flowatlas:hook` … `# /flowatlas:hook`), so
a hook a repository already has keeps every line of its own and `remove` gives it
back as it was. A hook that is not a shell script is left alone and named, and
so is one that is `not UTF-8`, since writing it back would damage it (R238). A
repository whose hooks another tool keeps (`core.hooksPath`: husky, lefthook, a
team's folder) is not written into at all; the line to add there is printed. A
repository holding several services gets one set of hooks, and worktrees share
their repository's. `init` prints the command; `init --git-hooks` runs it.

A service that is a git submodule gets them in its own hooks folder
(`.git/modules/<name>/hooks` of the superproject), and the superproject gets
them too, once, whether or not it is a service: `git checkout
--recurse-submodules` and a merge there move the submodules' commits and run
only the superproject's hooks (R233). A project whose configuration and services
are all inside one submodule leaves the superproject alone. `remove` takes out both. `--repo <name>`
is that service's repository alone and leaves the superproject's hooks as they
are.

### `flowatlas extract <repo>`

Reads one repository on its own, without joining. Useful for looking at what a
single service produces, and for a repository's own CI that wants its graph as a
file. `build` runs it once per service with `--out` set to that service's
directory under the build's output, which is the only reason `build` ever
writes a `graph.json`; run on its own, `extract` writes to `--out`, which is
`.flowatlas` in the repository unless you say otherwise.

| Flag | Default | Does |
|---|---|---|
| `--out <dir>` | `.flowatlas` | where `graph.json` goes |
| `--config <file>` | none | a configuration, to take the service name and adapter settings from |
| `--service <name>` | the one whose `repo` is this directory | which service of the configuration to read, where two share one directory (P437); refused where the directory is not that service's |
| `--tsconfig <file>` | found in the repository | which TypeScript configuration to parse with |
| `--bootstrap <file>` | `src/main.ts` | the application entry file, when it is somewhere else |
| `--no-types` | off | skip type collection, leaving the registry empty |
| `--no-cache` | off | do not record file hashes beside the graph |
| `--types-depth <n>` | from the configuration | how deep an anonymous shape is written out |
| `--json` | off | print the summary as JSON |
| `-v, --verbose` | off | log each pass |

**Which files are read.** A service's own code is found under its source roots,
and `build` and `extract` ask one function for them, so the files a reading opens
and the files the build cache stamps cannot differ. The roots are, in order:

1. the directories the tsconfig's `include` and `files` name — a pattern stands
   for the directory before its first wildcard, and a file for the directory it
   is in, because the compiler follows imports from it. A relative `extends` is
   followed when the tsconfig itself names neither;
2. when it names nothing, `src` where there is one, and the whole repository
   where there is not — the whole repository always for `react`, whose screens
   live wherever its framework's convention puts them;
3. beside either, for a server whose deployment is read, every directory the
   deployment packages functions from, mapped back from compiled output by the
   tsconfig that wrote it.

A root outside the repository, under `node_modules`, `dist` or `build`, or hidden,
is left out; a root named like a test is left out and reported as a test
directory is. `fixtures/lambda-functions-beside-src` keeps its handlers in
`functions/` beside `src/`, with a tsconfig that names `src` only: the deployment
names `functions`, so both are read.

Under the roots, a source is a `.ts`, `.tsx`, `.mts` or `.cts` file (R216): an
ES module written as `server.mts` and a CommonJS one written as `store.cts` are
read as `.ts` is, and reached the way the compiler reaches them - `./store.cjs`
is `store.cts`, `./router.mjs` is `router.mts`, `./health.js` is `health.ts`,
and a path with no extension is never a `.mts` or `.cts`. A declaration file
(`.d.ts`, `.d.mts`, `.d.cts`) and a test by its name (`orders.test.mts`) are
not sources. A repository with none of these reads its scripts instead (`.js`,
`.jsx`, `.mjs`, `.cjs`, P274). `fixtures/esm-and-commonjs-sources` holds a
server in `.mts` and a caller written in `.cts` alone.

---

## Asking

Three of these follow the graph and share one set of flags. Four report on it and
share a different, smaller set. The difference is real: a command that reports on
the whole graph has no walk to bound, so it is not offered `--depth`.

### Shared by the walking commands

`flow`, `impact`, `channel`, `path`:

| Flag | Default | Does |
|---|---|---|
| `--detail <0-3>` | `1` | 0 identity only, 1 adds location, 2 adds metadata, 3 is answered at 2 |
| `--format <name>` | `tree` on a terminal, `json` in a pipe | one of `tree`, `json`, `mermaid`; `flow` also `sequence` |
| `--depth <n>` | `8`, and one more per step: of the workflow `flow` starts at, of every workflow `impact` climbs through | how many hops to follow |
| `--max-nodes <n>` | `150` | most nodes to print, after which it says how many it cut |
| `--service <name>` | every service | narrow to one |
| `--ascii` | off | plain prefixes instead of icons |
| `--no-color` | off, or on when `NO_COLOR` is set | never colour the output |

**On choosing a format.** All three render the same walk, but they do not carry
the same facts. A tree is roughly a twelfth the size of the same trace as JSON,
because JSON repeats every key and every full node id; it is the cheapest thing
to hand to a person or a model. JSON is the one to parse, and the only one
carrying node ids, so it is what you want if a follow-up has to name a node.
Mermaid names every edge and its confidence, but drops locations and ids: it is
for pasting into a pull request, where it renders as a diagram. `sequence`
(`flow` only) is the walk as a Mermaid sequence diagram: what crosses from one
service to another, in call order, the diagram `flowatlas diff` draws for a
changed flow.

### `flowatlas flow <entry>`

Follows one way in through every service it reaches.

The entry can be named the way you would say it, and all of these mean the same
route:

```sh
flowatlas flow "POST /orders/12345"
flowatlas flow "POST /orders/:param"
flowatlas flow "entry:orders:http:POST:/orders/:param"
flowatlas flow "bot:order_confirm"        # a bot command or button
flowatlas flow "invoke:library-dev-create-loan"   # a function, by its deployed name
flowatlas flow "workflow:loan-approval"   # a state machine, by its name
flowatlas flow "OrdersClient.fetchOne"    # any symbol, from it onwards (P377)
```

Any symbol is taken too, as `who_calls` takes one: a full id, `Class.method`, or
a short name that is the only best match.

A name matching two services comes back as a choice rather than a guess. A name
matching nothing comes back with the nearest few. Where a route that spells a
segment out and one with a hole there both answer, the one the router answers
with is meant, as the linker reads it: in a router that ranks its routes, and
in one that tries them in order where `/orders/latest` is registered first,
`flow "GET /orders/latest"` is the route registered as `/orders/latest`, not
`/orders/:param`; where `/orders/:param` is registered first in the same router,
it answers (see "Route order" below). The graph server's tools resolve a name
the same way.

Each node is written out once. Met again - a helper every method calls, a
logger - it is a `↺` line (`(again)` with `--ascii`) under the new caller, and
its subtree is under the first; a cycle reads the same way. When the walk is
cut, the last line says how much it left out and which flag shows more:
`… truncated: 12 more nodes (raise --max-nodes)`, or `(raise --depth)` when the
depth stopped it. Which rows get room is decided by what they lead to: the steps
that leave the service first, plumbing last; the tree is still in call order.

Two kinds of way in are named by their full id. A procedure has no verb and no
path, only the dotted path its callers write, so it is
`entry:<service>:rpc:orders.list`; `flow "orders.list"` answers with that id as
the suggestion. And a service that creates more than one application puts the
application in the id, because an address is an address within one application:

```
entry:api@ApiModule:http:GET:/health
entry:api@WorkerModule:http:GET:/health
entry:shop@examples/blog:http:GET:/api/orders
```

`flow "GET /health"` there comes back as that choice, naming both.

**As a sequence.** `--format sequence` draws the walk as a Mermaid
`sequenceDiagram`: the caller of the way in, a participant per service, each
channel and outside API one of its own, each table inside its service's box.
The messages are the steps that cross from one participant to another - the
request into the way in, a request to another service, a publish onto a channel
and the handler that takes it, a query - numbered, in call order, a loop as
`loop` and a `Promise.all` as `par`; a step the graph guessed says
`(best guess)`, and a place the walk cannot see past is a note where it stopped
(`stops here: target-route-not-found`). `--sequence-detail class` draws a
participant per class inside each service, with the calls between them. Without
`--depth` a sequence is walked 16 hops (more for a workflow), as far as `diff`
walks one, so the diagram is the one a pull request shows for that way in,
without the marks:

```sh
flowatlas flow "POST /orders" --format sequence
```

The last line, `unresolved on this path: N` (`unresolvedOnPath` in JSON and in
the MCP `get_flow`), counts the nodes of the walk that something could not be
read about: a node the graph names and does not hold, or one a `doctor` row is
recorded against. Every node the walk reaches counts, the entry a path ends at
included — a function deployed with a handler that could not be read is where a
path through a queue to it stops, and its row is why — and so do nodes past the
`maxNodes` the tree shows.

A row is recorded against the node a walk passes. Rows about something a
deployment declares name the node drawn for it: a function's `invoke` entry, a
route's entry, the consumer a rule, mapping or subscription delivers to. A route
integrated straight with a function whose handler is not read reaches that
function's entry, so the walk from the route counts the same row a path through
a queue to it does. A publish or a start whose name could not be read is still
drawn, as a producer the body calls, and its row names that producer: a walk
through the body counts it, and what was not read — the body, then the
expression, `queueOverdue -> process.env.OVERDUE_QUEUE_URL` — is the row's
`message` (`fixtures/aws-sdk-publishers`, `fixtures/start-workflow-by-record`).
A handler whose channel could not be read is on no channel and under no entry,
so no walk passes it, and its row names the method as it is written.

### `flowatlas impact <symbol>`

Every way in, in any service, that could break if a symbol changes, and what
lies between. The symbol can be a node id or a name close enough to identify
one.

The answer is the graph server's `impact` (P370), by the same function: one
walk back from the symbol past every way in to the callers beyond it, with the
hops that place code in what holds it (a screen that shows the component, or
renders the child, whose method requests the route). The tree draws the chain
back to each row, a node on several chains drawn once where the walk met it
first. Under it: `Reachable from:` grouped by kind, then `Could break:`, each
way in with its service, whether it runs (`reach`), `via`, the crossing
nearest the symbol it came through, and `by`, the code that handles it with
its file and line (a screen's component, a route's handler, the bot class a
worker's webhook hands its update to; P374); `Maybe, behind a call the reading could not
follow:`, each chain that stops before any way in where an unread call could
reach it, with its `gap`; `Unreached:`, how many chains end at code whose name
its repository writes nowhere else; `Only beyond a channel, calling none of
it:`, each consumer on the way taking messages from a channel, with its
channels, how many distinct ways in lie beyond them and the nearest few, one
line per consumer (the tool's `throughChannels`, P372 and P378);
`Components on the way:`, the files writing a component on the walk to the
symbol that no line above names, by repository (a screen no router shows, the
tool's `components`, P406); and what the answer left, each a `Left:` line. The walk never goes back along a
navigation, nor from a guard to the screens it guards unless the guard's own
code calls the symbol. `--channel <name>` lists the ways in beyond that channel
instead, with the chains to them through it; given a consumer a line names, the
ways in beyond every channel of its line. The json answer sums the ways in by
kind, each with the file handling it (`byKind`), and names the routes the
symbol runs behind apart (`changing`, P381): a bot's webhook is a bot and a
`maybe` row is listed under its kind, marked `(maybe)`; `changing` holds only
the routes other rows request it through (P396).

`--format json` prints the tool's answer, compact on one line as an agent is
handed it, `settled` first and no `next` where every way in is listed (P403);
with `--verbose` the whole answer, pretty-printed. `--max-nodes` is
the page of rows and `--offset` the row to start at, as the answer's
`nextOffset` says; `--depth` draws the chains that many hops back, the rows past
it still listed under the tree.

```sh
flowatlas impact "ItemsService.findOne"
flowatlas impact "ItemsService.findOne" --format json --verbose
```

| Extra flag | Does |
|---|---|
| `--entries-only` | hang the rows under the symbol instead of the chains to them |
| `--offset <n>` | the row to start the list at |
| `--verbose` | with `--format json`, the whole answer, pretty-printed |
| `--channel <name>` | list the ways in beyond a channel the answer counts under `throughChannels`, or beyond every channel of a consumer it names |
| `--callers-in <service>` | keep only the ways in of one service; `--service` picks the symbol among same-named ones and cuts no caller of one it holds (P381) |

### `flowatlas path <from> <to>`

How one node reaches another, by the shortest ways (P229). Both ends are named
the ways `impact` takes a symbol: a node id, a route said aloud, a unique
`Class.method`, `event:order.created`, `workflow:loan-approval`.

```sh
flowatlas path "POST /orders" "table:billing#invoices"
flowatlas path "GET /orders/:id" "POST /orders" --undirected
flowatlas path "POST /orders" "InvoicesService.create" --format sequence
```

Directed by default: along the edges `flow` walks, the way the calls run, so the
answer is how a request gets from one to the other, through other services,
channels and workflows. `--undirected` walks an edge either way, which answers
whether the two are joined at all. Without `--depth` it looks 6 steps, then 12,
then 24, so a near path costs a near search.

Every node on a shortest path is printed once, as a tree from `from` in call
order; a node two paths share is written under the first and is a `↺` line under
the other. Past `--max-nodes` one whole path is printed first, so a cut never
leaves a gap, and the last line says how many nodes were left out. The footer
says how many shortest paths there are, of how many steps, and
`unresolved on this path`, counted as `flow` counts it.

With no path, it says how far it looked and how many nodes it reached, and exits
1. Asking the wrong way round is the common mistake, so it then looks the other
way: `entry:orders:http:POST:/orders reaches table:orders#orders instead, in 4
steps: flowatlas path …`. A name that means several nodes, or none, stops with
the candidates or the nearest names (exit 1). Exit codes are the same table as
every command's; `--format json` says `state: found` or `none` beside them.

| Extra flag | Does |
|---|---|
| `--undirected` | walk an edge either way |
| `--sequence-detail <level>` | with `--format sequence`, one participant per `service` or per `class` |

The search is the page's path finder's (`shortestWays` in core): the page, this
command and `get_flow` with `to` find the same paths.

### `flowatlas explain <name>`

Everything the graph knows about one name (P229): where it is, what reaches it
and what it reaches, its shapes, failures, guards, gaps, the pages that describe
it, what traffic saw, and the calls to make next. The text is the graph server's
`describe_for_prompt`, character for character, and the page's *Copy as prompt*:
one renderer for every surface, so the terminal never says something an
assistant is told differently.

```sh
flowatlas explain "POST /orders"
flowatlas explain OrdersService --scope class
flowatlas explain billing --scope service
flowatlas explain "gap:orders|src/orders/orders.service.ts|unknown-base-url-env"
```

It takes every name `describe_for_prompt` takes: a node id, a route said aloud,
a channel, a gap id, a `file:line`, and with `--scope` a class, a file
(`service#path`) or a service. Markdown is printed as it is, in a pipe too, since
it is read or handed on as it is (`flowatlas explain "POST /orders" | pbcopy`).

| Flag | Default | Does |
|---|---|---|
| `--scope <scope>` | `node` | `node`, `method`, `class`, `file` or `service` |
| `--max-steps <n>` | `40` | most chain steps written |
| `--max-chars <n>` | `8000` | most characters written |
| `--with-spec` | off | add the route's or channel's part of the written API document |
| `--format <name>` | `markdown` | `markdown`, or `json` for the tool's answer, `next` included, compact on one line as an assistant is handed it ([compact answers](mcp.md#answers)) |
| `--verbose` | off | with `--format json`, the whole answer, every field, pretty-printed: what the tool answers with `verbose: true` |

A name that means several things stops with the candidates, and one nothing has
says so (exit 1); a scope the node does not have names the ones it has (exit 2).

### `flowatlas channel <name>`

Who publishes to a channel and who handles it. Accepts `order.created` or
`channel:order.created`. A channel nothing handles comes back with an empty list,
which is an answer rather than an error.

### `flowatlas types`

The type registry, listed or compared.

| Flag | Default | Does |
|---|---|---|
| `--detail <0-3>` | `1` | how much of each entry to show |
| `--format <name>` | `tree` on a terminal | `json` or `tree` |
| `--drift` | off | only names two repositories declare differently |
| `--name <glob>` | every name | only names matching, `*` and `?` allowed |
| `--service <name>` | every service | narrow to one |
| `--ascii` | off | plain prefixes instead of icons in the tree |
| `--no-color` | off, or on when `NO_COLOR` is set | never colour the output |

`--drift` is the one worth running on a schedule: it finds a type two services
each declare for themselves and which have drifted apart. It compares hashes and
stops there; `flowatlas contracts` is the same question answered field by field.

### `flowatlas contracts`

What each service sends against what the other declares, on every boundary in
the project: every call to another service's route, every request from a
browser, and every message on a channel. Both halves of each are checked
separately, because a caller sending a body the handler cannot read and a
handler answering with a shape the caller does not expect are different bugs.

The rules of the JSON wire are applied before anything is compared — a date is
text, a big integer is text, binary is text, a field holding nothing is not
written at all, the serialisation annotations rename and drop fields, a document
store's identifier is text, and neither a set nor a map survives at all. Without
them the check would report most of a real project as broken on its first run.
A gRPC boundary is protobuf's wire instead: a field may always be left out, a
64-bit integer, bytes or an enum arrives in the form the reader's library
chooses (`proto-presence`, P287), and fields are named as each side's loader
names them (P293).

| Flag | Default | Does |
|---|---|---|
| `--format <name>` | `text` | `text`, `json`, `markdown` or `sarif` ([SARIF](#--format-sarif-findings-for-code-scanning); `--severity` is then the least level written) |
| `--severity <level>` | `info` | least severe finding to show: `error`, `warning` or `info` |
| `--fail-on <level>` | `none` | exit 1 on a finding at this level or worse: `none`, `error`, `warning` |
| `--edge <key>` | every boundary | only this one, as `from\|type\|to` |
| `--service <name>` | every service | only boundaries this service is on either side of |
| `--direction <name>` | all three | only `request`, `response` or `payload` |
| `--depth <n>` | `contracts.depth`, else `3` | how far into nested shapes to compare |
| `--max-nodes <n>` | `150` | most findings to print; the file is always complete |
| `--out <dir>` | the configured output | where to write `contracts.json` |
| `--no-ignore` | off | report what `@ContractIgnore` excuses as ordinary findings |
| `--output <file>` | stdout | with `--format sarif`: write the log here and print one line about it |
| `--sarif-root <dir>` | the configuration's directory | with `--format sarif`: paths relative to this checkout ([SARIF](#--format-sarif-findings-for-code-scanning)) |
| `--sarif-level <level>` | `note` | with `--format sarif`: leave out results below `error`, `warning` or `note` |

Every run writes the whole report to `<output>/contracts.json`, whatever it
printed and whatever it exited with. Exit `0` means it ran and found nothing at
or above `--fail-on`; `1` means it did; `2` means it could not run at all.

Four kinds of finding, and the level each carries: `missing_required` and
`type_mismatch` are errors, `optionality_mismatch` is a warning, `extra_field`
is information. A named rule may soften a verdict and never sharpen one.

A boundary that could not be compared is not left out: it is listed under
`unchecked` with the reason and the thing to do about it, so "no errors" can be
read as "nothing broken" rather than "nothing looked at". The reasons:
`no-type-on-sender` and `no-type-on-receiver` (one end declares no type),
`body-already-serialised` (text where a shape should be), `type-missing` (a
type named that is not in the registry), `type-kind-unsupported` (a type from a
package that was not read), `type-unread` (the reader of that end says what it
could not read: a form, a response made by hand, names that are worked out as
the program runs), `ambiguous-handler` (two handlers declare the
route), `channel-without-producer` and `channel-without-consumer`,
`procedure-input-undeclared`, `procedure-input-unread`,
`procedure-input-not-at-call`, `procedure-input-by-name` and
`procedure-output-inferred` (see *What is not compared, and says so* under
[Top level](#top-level)), and the delivered-message reasons in the table
further down.

**An end that checks what it is handed (P438).** A server that validates each
request - Pydantic behind FastAPI is the one read today - often takes more than
the type it declares, and says so beside its shape:

- *Another name.* A field may be taken by any of several names
  (`populate_by_name`, `AliasChoices`). One of them is enough, and
  `rulesApplied` has `accepted-name:<field>`.
- *A value it converts.* Text sent for a number is a `type_mismatch` at
  `warning`, with the rule `converted`: it works while the server converts, and
  stops when strict mode is turned on. A field that is strict makes it an error.
- *A field it refuses.* Where undeclared fields are refused (`extra="forbid"`),
  one that is sent is an error, `undeclared-refused`, and one that may be sent a
  warning, `undeclared-may-be-refused`.
- *Names in another case.* Where two or more names differ only as `unit_price`
  and `unitPrice` do, that is one finding for the whole body or answer, with the
  rule `names-differ-by-case`, and not two a field. It is an error where the
  receiver requires one of them (`missing_required`), since the request fails or
  the field is not there, and a warning where it requires none. Where undeclared
  fields are refused and one of the names is always sent, it is an error whatever
  is required, with the rule `names-differ-by-case-refused`.

A finding on a field whose name in the source is not the one in JSON gives both.
What was not read is not guessed: `presence-unread:<field>` in `rulesApplied`
says that nothing told whether the field may be left out, and `open-shape:<path>`
that there may be more fields than were read.

**A shape that is open (R239).** `{ ...payload, name }` with `payload: object`,
or `any`, `unknown`, a record, an index signature, a type parameter, or a union
or a rest element of one of these, has the fields of `payload` too, whatever
they are. It is written `{name:string}&object`. A field the other side requires
and that is not there is then no finding, with `open-shape:<path>` in
`rulesApplied`; a field written with another type still is one. What is written
before such a spread may be replaced by it, so its type is not compared.
`Object.assign` is read the same.

A type made with `&` has the fields of each of its parts (R257). Of a part that
is a type parameter or a type of a package that was not read nothing is known, so
such a type is open too, and `flowatlas diff` answers `unknown` where a part it
cannot read came or went.

A brand is not sent, so it is no field: a part that is one `readonly` field
named `__brand`, `_nominal`, `__opaque`, `__flavor` or `__phantom` with one fixed
value, or one field whose key is a symbol. Where a sign of that is missing, as
in `{ _tag: 'Paid' }` or `{ __brand: 'Item' }` without `readonly`, it may be a
brand or data: the type is open, with a `type-unread` row that says so. A field of
one of those five names that stands beside data, in an interface or a class that gives
it no value, may be one where its type is one fixed value, a literal or a `unique
symbol`: whether it is sent is not known, so it is optional, and where the other end
requires it, does not know it or takes it out, `rulesApplied` has
`presence-unread:<field>` and there is no finding. Of any other type, `_brand:
string` or an object, it is data and compared as every field is.

JSON has no function. A type that is one, alone or with fields of its own, is written
`Function`, in a field and in a list too. Beside an object, `{ a: string } & (() => void)`,
it is left out, with the fields every function has.

A generic that leads to itself with a larger argument each time,
`N<T> { next: N<T[]> }`, has no end. It is read so far and no further: its
argument grows 12 times in one line, and once 500 types that nobody wrote have
come out of one that is written, whatever generics they are of, no more are read.
A generic whose arguments stand in the source, as `Page<Order>` does, is not
counted. One that leads to itself with the same arguments in ever other places or
numbers, `Mix<A, B, C> { ab: Mix<B, A, C>; … }`, is read for 500 such mixes, and four
more for each argument it was given. Each generic that was stopped has one `type-depth-exceeded` row. The
type it was stopped at is `unknown`, and two types of one shape that lead to such a one are not said
to agree: `rulesApplied` has `unreadable-type:<path>`, and `check_contract` answers
`unchecked`. A generic that ends by itself after more steps than that is cut the
same.

`flowatlas diff` and `check --env` compare two named types to the end of what they
lead to, each pair once, however far that is. What is wrong in a pair is one
finding and one change of the document, at the nearest place, with the number of
other places the same type is at in `elsewhere`, at most 64. A new place of an old
mismatch is a new finding. Where more than 20,000 pairs would be compared, the rest
is not: `rulesApplied` has `too-many-types:.`, and nothing is said of a choice then
unless it is certain. Where the crossing is new, or anything either end leads to is not
what it was, the row of `spec.uncompared` says `large`, and `diff` and `check-change`
answer `unknown` and `check --env` `undecided`. Where both ends are what they were,
nothing in it is new and it decides nothing; `check --env` says in a note that the crossing was
not compared, also when the answer is `deployable`. The order of fields and of the shapes of a choice
changes nothing at an end, and mostly the name of a file does not either: a crossing whose file has another name
is found again by its two services, its route or channel and all it would be compared by, one for one, and one
that is still where it was excuses none beside it. Two cases answer `unknown` though nothing changed: a
renamed file where two files have a type of one name and one shape, and two calls of one route, with
another type each, that swap their files.

A mismatch that was there is known again by its two ends and the functions they stand in, on whatever
line (R243). A route is known by itself, whatever the function that serves it is called. In a caller of
another name the mismatch is the same only where it stands on the line it stood on and the other side has no
function of that name at all: in a caller that got another name and moved, or in whose type the nearest way to
the mismatch is another too, it is listed as new and as fixed. So is one at a handler of a channel that got
another name, since a service may have several handlers of one channel. Two calls in one function to one
route are not told apart, and a callback written inside a function counts as that function: where the
first is fixed and the second is now wrong in the same way, there is one mismatch before and after, nothing
is new, and the answer is `safe`.

Whether two types fit is asked before anything is said of them, and types that lead
to themselves, `type Json = string | Json[] | { [key: string]: Json }`, fit where
nothing on the way says they do not. Of a choice, every shape that may be sent needs
one at the other end that takes it, and then nothing is said. Where none does, what
is wrong is said of one, in this order: the one with the same fixed values
(`kind: 'card'`), the one of the same name, the one that has the most names of fields
in common with it, the one with the fewest breaks in all it leads to, the first by the
names of its fields and then by its text. The order the shapes are declared in decides
nothing. A shape whose fixed value is another does not take what is sent, and nothing
below it is asked. `flowatlas contracts` asks the same at every
`contracts.depth`, which is only how far it names what is wrong. A choice of more
than twelve shapes is not compared there, and an info row with the rule `choice-too-wide`
says so. `diff` and `check --env` compare up to a hundred; one of more is a crossing that was
not compared, as above.

A tuple is compared place by place: `pair[1].sku`, `row[].sku` for the place that
repeats and `row[-1].sku` for the last one after it. `Promise<Order>` is compared
by what it holds, and `Record<string, Order>`, `{ [key: string]: Order }` and an
interface with nothing else by the value under any key, `byCode.*.sku`.
`Record<'x' | 'y', Order>` is an object with these two fields. ``Record<`line_${string}`, Order>``
is compared as a record, and another form of the keys is `unknown`. The text of a
type says `object` of a record and leaves out the three dots of a tuple, as it did, so ids
and hashes are what they were; what it leaves out is in `meta.known` of the type, and
`meta.knownHash` is the hash of the whole.

An object written in place, also
under a `type`, is read to `types.maxDepth`, counted from the named type it is in.
Two of them with one text are told apart by the function they are written in and by
whether it takes, gives back, sends or reads them (`meta.uses`), and two that one function
sends by the call each is in. What a call sends and what it is read as are two of these:
`axios.post<Record<string, Reply>>(url, notes)` has one of each. What another function sends says nothing of this one: where
the code says `object` and no more, nothing is claimed. Where it is not known which of them a
crossing means, it is not compared: the row says `several`, and `diff` answers `unknown` and `check --env`
`undecided`, when any of them or the other end changed. Where nothing did, `check --env` says it in the
note above. A type is not known, and so nothing is said of a change in it, where the code hands it on as
`unknown` or as a type parameter (`send(path, body: unknown)`, `call<T>(path, body: T)`), and where only
the function around an untyped `axios.get` or `fetch` says what the answer is.
What is known of them is under a name nobody declared, `in-place-…`, which
is in no list and no number of types. Where a reading ends, the graph keeps a hash of what the source declares behind it,
in `meta.behind` of the type, by the path of the field; names, order, comments,
files, quotes, line breaks and whether a list is `string[]` or `Array<string>` are not
in it. Where that changed, and the other end does not declare the
same, `diff` answers `unknown` and `check --env` `undecided`, with the type and the
path the reading ended at. The row is in `spec.uncompared` with `behind`: `changed`;
`new`, where the base was read there; or `unknown`, where an earlier flowatlas
read the base and kept nothing, or where the base declares `object` and no more. That one
makes `diff` `unknown`, and is a note in
`check --env`, which reads what runs again where it has the source. `apart` is a
mismatch in what an earlier flowatlas did not keep of a record, so that it is not
known whether it was there: `diff` answers `unknown` and `check --env` `undecided`.
A generic that was stopped is `unknown` against such a base also where nothing changed.
A place both ends say nothing of is one row, of the service.

A hash says that something changed and not what: a field that breaks nobody is
`unknown` there too. A type of an installed package that is not in `sharedPackages` is known by
its name alone, wherever it stands: two versions of the package that declare it
otherwise are one type here, and no answer says so. One of a package of the same repository is
read with its fields (R256, below). Where a message
is taken by a `@Consumes` handler, nothing is compared with what that declares, at any
depth. `flowatlas contracts` compares to `contracts.depth` and `flowatlas spec diff
--depth` to the depth asked for; neither says anything of what is behind it.

**A type of a package of the same repository (R256).** It is read with its fields
like a type of the service itself, whether or not `sharedPackages` lists the
package. Mismatches that were there all along can appear after an update from
0.8.1 or earlier: `contracts` and `doctor` then say in one line how many findings
are on types nothing in the configuration lists, and of which packages.
`"types": { "localPackages": false }` leaves those types their names alone. 0.8.1
and earlier refuse a configuration with that setting.

- *Which package.* The one of the nearest `package.json` with a name, inside the
  service's repository and not under `node_modules`. An installed one is read only
  when it is listed.
- *The package of another service of the configuration (R262).* A class a client takes
  from the package of the service it calls is the class that service has, whether the
  client declares the package, lists it, or names the file by a path, and each keeps
  the id it had (`type:api#Order` for the service's own). An annotation on it is no
  mismatch, and a change of it is compared for the client too. That takes both services
  having read the file in one state. Out of the service's `dist` it is the same class
  where the service has one of that name with the same fields. Otherwise the two are
  compared by their fields, and a field an annotation renames is a `warning`. A copy
  installed from a registry may be another version, and is never taken for the same.
- *Which file.* Its source, whatever was built of it. Without a source its `dist`
  is read. A `dist` shows no decorators, so of a class out of one a service that
  reads decorators cannot see that a field is optional: such a field, when it is not
  sent, is a `missing_required` at `warning` that says so.
- *Fields of an installed package.* The props of a component have some 260 fields of
  `@types/react`. A type of a package `sharedPackages` does not list that has more than
  64 fields declared in installed packages has the others written alone, however it came
  to them: extended, through `Omit` or `ComponentProps`, in a part of `&`, mapped. It is
  open: a break in a field of its own is a finding, and a field that may be among those
  not read is none. `contracts` lists the crossing under `compared in part`, `get_type` and
  `check_contract` say which package the rest is of, and one `type-unread` row says how
  many types it is. A change among those fields makes a diff `unknown`. List the package
  the type is in, in `sharedPackages`, to have them all read. The service's own types have
  no such limit.
- *A type with methods alone* is open too, for nothing is known of what is sent for it.
- *Two types of one name.* Two files of a package may each have an `Item`, and two
  repositories each a package of one name. Such types share an id, and each end is
  compared by the one it has. The entry has the others under `meta.readings`, with
  the services that have them. Two repositories whose package is listed keep `do not
  hold the same copy of it`. One file may have two of a name as well, `Create.Body` and
  `Find.Body` in two namespaces or two classes in two functions (R262). They are two
  types, listed or not. In a service that reads both, the first one met has the id
  `type:api#Body` and the other `type:api#Body@src/bodies.ts#Find.Body`. An interface
  written twice, or a class with a namespace beside it, is one type.
- *Built at different times (R262).* After `build --service api`, or on a pulled graph, two
  services may have read one file in two states. The crossing is then compared a second time
  with one state, the one built last, at both ends. A finding that is still there is an
  `error`, as a full build has it: a list where one is wanted, or an object the client writes
  itself. One that goes away is a `warning` that names the service to build again, or both,
  to be built from one commit: a graph that was pulled, or read at a commit, does not tell
  which state is the older one. A place that is wrong in both is an `error`, whatever is
  wrong with it in each. What only the second comparison finds is no finding, and
  `contracts` lists the crossing under `compared in part` (`two-states:<path>` in
  `rulesApplied`), with a line that says what to build. Where a build would show an error or
  a warning there, the crossing was not compared to its end: `spec.uncompared` has a row
  with `behind: "states"` and the services in `build`, `diff` and `check-change` answer
  `unknown`, `check --env` `undecided`, and `--fail-on-contract-break` passes with a line for
  it. Where the base side has the same, it decides nothing. An import that leads the two services to different files is no such case.
  A type whose fields are written out where it is read, `interface Mine extends Order`,
  `Partial<Order>` or `Omit<Order, 'id'>`, has those the class had then. What was added since
  is an `error` until the client is built again; where the client's graph has the class
  itself too, as with `extends`, the error says that.
- *A warning that becomes an error* is new, for `diff`, `check-change` and SARIF, though the
  field is the same, and says `(a warning before)`. An error that becomes a warning is not called fixed.
- *What is still wrong there (R262).* A field an annotation renames is written out under one
  name in `Pick<Order, …>` and `Partial<Order>`, so a client that has the class and sends one
  of these can get a false `missing_required order_no`, an `error`. A type inside `declare global` of a file that
  also has one of the name is compared as a whole, with `type_mismatch` and no field named.
- *A service's graph from an earlier build* has the name alone. Its end of a
  boundary is `type-kind-unsupported` until that service is built again.

**An empty object (R243).** `{}` has no fields: it is written
`Record<string,never>`, and every field the other side requires is missing. For
a request that holds where the handler is known to take a body. It is claimed
only where the code shows nothing that could fill it: written in the place that
is sent, held by a `const` with no declared type that is named nowhere else, or
given by a function that makes such an object itself. A call beside it
makes it unknown, whatever is called: after `sign(body)`, `send(body)` sends an
object nothing is claimed of. So are a value declared as `{}` or `object`, one a
`let` holds, one a method gives and `cond ? {} : {}`.

**A choice with a type that was not read (R244).** In `Answer<number> | null`,
with `Answer` of a package that was not read, that part is never a mismatch:
`rulesApplied` has `type-missing:<path>` or `unreadable-type:<path>`, also where
the choice stands inside another. What is beside it is compared as it is alone:
sent to an end that takes no `null`, the `null` is a `type_mismatch`.

A generic is compared with its argument in it: `Box<number>` sends a number for
the `name: T` of `Box<T>`. Of a type parameter nothing was put in for only its
constraint is known: the fields it names (`type:web#Named&object`), or the kind
of value it is (`number&unknown`). Where it says neither, the parameter is
written `unknown&T` and claims nothing: `type-parameter-skip:<path>` in
`rulesApplied`, or `no-type-on-sender` for a body that is nothing else. That
holds for a parameter by itself, in a field, in a list, or left open inside a
generic, `<T>(payload: Box<T>)`, once the graph is built by this version (R244):
the database of an earlier one does not say which names are parameters. Any other
name is a type and is compared as one: an `Error` or a `File` is no text,
and a `URL`, which writes itself out as text, is (`url-string`).

The text report lists the crossings with `open-shape`, `presence-unread`,
`type-parameter-skip`, `type-missing` or `unreadable-type` under `compared in
part`, one line each, ten at most, and counts the rest. Two ends that are
`identical` are listed there too, where a type inside them was not read or was cut off.

**Traffic as a third side (P113).** Beside an observed file `observe --shapes`
wrote, the report gains a `traffic` section: for each route traffic carried
bodies of, its request and each 2xx answer compared with what the code
declares, traffic being what was sent both ways. A field sent that the type
lacks is `extra_field`, a declared field no body carried `missing_required`,
one carried only sometimes where it is declared always present
`optionality_mismatch`, and a declared optional field none of at least 50
bodies carried `declared_never_sent` (information; `flowatlas dead` lists it
among its fields with `neverSentIn`). Each row says `seenIn` of `of` bodies, so
a field sent in 3 of 400 requests reads as rare. Traffic is one environment
over one window: it is never an `error`, never counted in the summary, and
never fails `--fail-on`. `--service`, `--direction` and `--edge` narrow it as
they narrow the rest.

**A message delivered by AWS is compared through the envelope it arrives in.**
A function a queue, a topic or a bus delivers to is not handed the message: it
is handed an event with the message inside it. A queue's message is the text at
`Records[].body`, a topic's the text at `Records[].Sns.Message`, a bus's the
value at `detail`; a function invoked, or a workflow started, is handed its
input as it is. The publisher's payload (`MessageBody`, `Message`, `Detail`,
seen through `JSON.stringify`) is compared with what the handler takes from
that place - the type it declares there, or what it parses the text there into
(`JSON.parse(record.body) as Loan`). A start's `input` or `Payload` is compared
with the invoked handler's parameter, or with what the started workflow's
first state reads of its input (`"id.$": "$.loanId"` requires `loanId`); keys a
workflow does not read there are carried on, so they are never reported as
extra. A rule or a subscription that hands a message on to another queue or
topic hands on the envelope, so whatever reads that queue is compared with the
envelope around the original message - a handler of a rule's queue that
parses the body as the message, when the message is at `detail`, is a
`missing_required` error. A rule that puts the events it takes on another bus
hands on the event as it is, so a function that bus's rules deliver to is
compared with the original message at `detail`. Each finding says where the
message was read from.

What cannot be compared this way stays `unchecked`, with one of these reasons:

| Reason | Means |
|---|---|
| `envelope-unread` | the delivery rewrites what its target is handed (`input_transformer`, `input_path`, `input`), or is a pipe |
| `message-unparsed` | the handler never parses the text at the message's path into a declared type |
| `message-undeclared` | the handler, or the workflow's first state, declares nothing at the message's path |
| `handler-unread` | the function's handler was not read as the function handed the event: built by a factory, or not found |
| `delivered-onward` | the delivery hands the message on to another channel; it is compared where that is read |
| `delivery-target-unread` | the delivery's target is no code this project reads, such as an e-mail address |
| `sender-forwards` | the sending end hands on what it was given - a route sending its request to a queue, a forward with no typed publisher behind it |

### `flowatlas stats`

What the built graph is made of: counts by node and edge type, per service, and
the reconciliation from the last build. The first line counts the unresolved rows
as `build` does (`missed: 9 · notes: 0 · findings: 4`), and `--format json`
carries them as `totals.missed`, `sites`, `notes` and `findings`, with
`totals.unresolved` equal to `missed` for one more version. The breakdown by
reason lists the missed rows. `receivers explained by a drawn call`
(`receiversExplainedByEdge` in JSON) counts the calls that looked like data by
name and are not listed because a `static` call edge into the service's own
repository method explains them (P88). `loops set aside: chunk 1 · page 2`
(`loopsBounded` in JSON, `none` when there are none) counts the loops that run a
query per item and are bounded on purpose, by why (P89).

| Flag | Default | Does |
|---|---|---|
| `--format <name>` | `tree` on a terminal | `json` or `tree` |
| `--detail <0-3>` | `1` | how much of each row to show |
| `--service <name>` | every service | narrow to one |
| `--questions` | off | what the [question log](#the-question-log) says was asked, instead of what the graph holds |
| `--since <when>` | the whole log | with `--questions`: from a date (`2026-11-01`) or a span back from now (`24h`, `7d`, `2w`) |
| `--ascii` | off | plain prefixes instead of icons in the tree |
| `--no-color` | off, or on when `NO_COLOR` is set | never colour the output |

#### The question log

Off by default. With `"log": { "questions": true }` in the configuration, or
`FLOWATLAS_LOG_QUESTIONS=1`, every MCP tool call and every `flow`, `impact`,
`channel`, `path` and `explain` appends one line to
`<output>/questions.jsonl` (P235): the tool, the ids and names it was given,
whether a name matched nothing or several things, how many rows came back and
whether a limit cut them, the gaps on the answer's nodes by the ids `accept`
takes, whether the answer was stale, and how long it took. What an assistant was
asked never reaches the server and is not in the log; a search's words are kept
only with `"text": true`. The file stays on this machine: nothing in the tool
sends it anywhere. Past `maxBytes` (5 MB) it is moved to `questions.1.jsonl`, so
at most two are kept.

`stats --questions` reads it: each tool with how often it was asked, came back
empty, was cut short (and by which limit), was given a name that matched nothing
or several things, its median and p95 time and its median size; how many answers
were stale; the names asked for that matched nothing; the gaps the most
questions ran into, each with the command that lists its rows, or `fixed since`
when the graph no longer has it; the slowest questions. A line the log cannot
parse, as a crash can leave, is skipped and counted. A log that cannot be
written is said once on stderr and then left alone; answers are unaffected. `doctor --unresolved` reads it
too: with a log beside the graph, each cause says how many questions ran into
it, and the causes asked about come first.

```json
{ "log": { "questions": true, "text": false, "maxBytes": 5242880 } }
```

### Shared by the reporting commands

`cycles`, `dead`, `config`, `hotspots`:

| Flag | Default | Does |
|---|---|---|
| `--format <kind>` | `table` | `json` or `table`; `cycles` and `dead` also `sarif` |
| `--max <n>` | `150` | most rows, after which it says how many it cut; with `--format sarif`, most results (5,000) |

`cycles` and `dead` also take `--output`, `--sarif-root` and `--sarif-level`
with `--format sarif` ([SARIF](#--format-sarif-findings-for-code-scanning)).

These say `table` where the walking commands say `tree`, because the output is
rows rather than a shape. Their `--format json` documents carry one version,
`analyticsFormatVersion: 2`, shared by all four so they move together (version
2: a `fields` row says which way the field was travelling and whether the
receiver removes it).

### `flowatlas cycles`

Circular dependencies, cross-service ones first. A channel is collapsed into the
one hop it really is, so a publisher and its handler read as a single step. A
navigation from one screen to another (`meta.navigates`, P265) is left out: two
pages linking to each other is how a front end is moved through, not a loop
that never ends. The overview's cycle count leaves it out the same way; `dead`,
`impact` and every flow keep it, since a page a link reaches is reached.

| Flag | Default | Does |
|---|---|---|
| `--cross-service` | off | only cycles that leave a service and come back |
| `--include-di` | off | follow injection too, so `forwardRef` cycles appear |
| `--min-length <n>` | `2` | smallest cycle reported. `1` includes self-recursion |

### `flowatlas findings`

What looks broken between the services first - calls to routes that do not
exist, fields read and never sent, types of message handled and never
published, contract breaks, routes unguarded among guarded siblings,
annotations naming a missing route, values the deployment does not set - then
the likely N+1 loops, unguarded routes and one-ended channels, each kind
ranked, every row with its precision (`high`, `medium`, `low`), its evidence
and the nearest fix (P384). It is the graph server's `findings` answer, from
the same function, so the two rank alike; a candidate whose evidence did not
hold is said under `held back`, with why. Contract breaks at warning (an
optional field one end may leave out) are counted on a line of their own,
`counted, not listed: 7 contract-break at warning`, and listed with
`--kind contract-break --severity warning` (P395).

Beside them, where both sides are read (P388): a stream's frames sent under an
event name no browser listener listens for, a bot button whose callback data
no handler matches, a handler no button sends, callback data over 64 bytes, a
setting read with no default that no deployment file sets (or set under a name
a letter or two apart), a setting set and read nowhere, a client branching on
a status its route never answers, and a browser request its server's CORS
settings refuse (credentials against `*` or without `credentials: true`, a
header or a verb not allowed). The kinds, their evidence and precision are
listed in [the graph server's guide](mcp.md#is-it-dead-and-what-to-look-at).

Every kind, in the order they are listed, with its precision:

| Kind | Precision | Says |
|---|---|---|
| `call-to-missing-route` | high | a request to a route the service it is sent to does not serve, every route of it read |
| `field-never-sent` | high; medium where the receiver may do without it | a field the receiver reads that no sender sends, on a channel or a request's body, with the field it was likely renamed from. Held back where the receiver declares it optional, or checks for it before every read and goes on without it (R243); at medium where it returns or throws without it, where it is optional and read as if it were there (`body.reason!`), where a check may be one that was not read (see below), and where the field looks renamed. A check covers the reads that run only where it found the field |
| `answer-field-never-returned` | high; medium where a check may be one that was not read | a field of a route's answer a browser reads that the answer never holds (P393), told where a read of it has no check. Held back where every read the client makes of it has one |
| `type-never-published` | high | a consumer choosing a type of message nothing publishes on any channel it receives |
| `contract-break` | high at error, medium at warning | the contracts report's errors, listed; its warnings counted |
| `unguarded-among-guarded` | high | the one write of a controller or router left open while every other write there, two at least, has a guard (P401) |
| `annotation-to-missing-route` | high | an annotation naming a route its service does not serve |
| `env-not-set` | medium | code sending to an environment value the deployment of its function does not set |
| `sse-event-unhandled`, `sse-event-never-sent` | high, medium | a stream's frames under an event name no listener listens for; a listener for a name never sent |
| `bot-button-unhandled`, `bot-button-data-too-long`, `bot-handler-untriggered` | high, high, medium | a button no handler matches; callback data over 64 bytes; a handler no button sends |
| `config-name-mismatch` | high | a setting read with no default and set nowhere, while a name a letter or two apart is set and read nowhere |
| `config-not-set` | medium | a setting read with no default that no deployment file sets; where a name set and read nowhere shares a word with it, said as the setting likely renamed, with the fix and the nearest name (P401); held back where an env file the code loads is not in the checkout, or a secrets tool hands settings in when it runs |
| `config-never-read` | low | a name the deployment files set that no code of the service reads |
| `status-never-answered` | high | a client branching on a status its route never answers |
| `cors-credentials`, `cors-header-not-allowed`, `cors-method-not-allowed` | high | a browser request the server's CORS settings refuse |
| `n-plus-one` | medium | a query, request or publish run once per item of a loop |
| `unguarded` | low | a route with nothing in front of it that can refuse a request (internal routes often are, by design) |
| `one-ended-channel` | medium | a channel with a publisher and no consumer, or the other way |
| `rule` | high | a broken [architecture rule](#flowatlas-rules) |
| a reason listed under itself | its own, else medium | any other reason a row classes as a finding, such as `message-type-unselected` (medium, P358); `route-shadowed-by-earlier` (high: a literal route an earlier parameter route answers never runs, P385); the deployment settings of P389: `batch-failures-unreported` and `queue-visibility-short` (high), `batch-failures-ignored` and `workflow-task-untimed` (medium), `queue-redrive-missing`, `queue-receives-few`, `workflow-function-unretried` and `workflow-callback-no-heartbeat` (low) |

A check of a field may be one that was not read (R243): the field or what holds
it was handed to a function before the read, in a statement of its own
(`validate(body)`, also with `await`) or in a condition (`if (!isWhole(body))`),
or a `catch` around the read goes on. Such a field is listed at medium and says
so, whatever that function does. Writing it to a log is no such call, nor is one
whose answer is held or handed on, as in `const found = stock.get(body.id)`. A
`catch` that throws in each case, or calls what never returns, does not go on. A
body or message handed whole to a function outside the repository
(`schema.parse(body)`) was not read whole, and its fields are held back.

A `case` of `switch (true)`, the condition of a `for` and a branch that ends in
`process.exit()`, or in any call that never returns, are checks as an `if` is. The
answer of a function that is held first and only asked
(`const ok = isWhole(body); if (!ok) return`) may be one, and the finding is at
medium.

Not seen as a check, so that the read stays at high: a condition on another value
that stands for the field, `lines.includes('note')`, and a check in the function
that calls the one that reads it. In a project without `strict` the compiler does
not say what may be missing. After `if (!reason) reason = other` it is then read off
where `other` comes from: declared as one that may be missing, read behind a `?.` or
taken out of an object that may not have it, the field is not there; where nothing
says it, `other: any`, it may be. A `process` the project declares itself is not the
one of Node, and its `exit()` ends nothing.

```
status-never-answered (1)
  1. [high] OrderPanelComponent.cancel branches on 410 from POST /orders/:param/cancel, which never answers 410: it answers 404, 409 (web src/app/order-panel.component.ts:43)
     branch on what the route answers (404, 409), or make it answer 410
```

| Flag | Default | Does |
|---|---|---|
| `--kind <kind>` | every kind | only one kind (`call-to-missing-route`, `field-never-sent`, …, or a finding's reason) |
| `--service <name>` | every service | narrow to one |
| `--severity <level>` | errors listed, warnings counted | only the rows at `error` or `warning` |
| `--fail-on <precision>` | never | exit 1 when a finding at this precision or surer is listed: `high`, `medium`, `low` |
| `--format <kind>` | `table` | `json`, `table` or `sarif` |

```
call-to-missing-route (1)
  1. [high] CatalogClient.release sends POST /products/:param/release to catalog-api, which serves no such route (storefront src/catalog.client.ts:25)
     the nearest route: POST /products/:param/publish (one segment off: release for publish)
     met through POST /shop/products/:param/release (storefront)
```

### `flowatlas dead`

Entries, channels, providers and fields nothing appears to reach. Every row says
why the answer might be wrong, because most of them are reachable in ways static
reading cannot see.

| Flag | Default | Does |
|---|---|---|
| `--kind <kind>` | `all` | one of `entries`, `channels`, `providers`, `fields`, `all` |
| `--class <class>` | every class | only entries of one class: `actionable`, `stream`, `infrastructure`, `declared` |
| `--service <name>` | every service | narrow to one |
| `--since <dur>` | all the file holds | with an observed file: read traffic over the last `2h`, `7d`, `2w` of it (`all` for everything) |

A route nothing calls is put in a **class**, which is not the same question as
whether it is dead, and every row says which rule put it there (`why`):

| Class | Rule (`why`) | What it means |
|---|---|---|
| `declared` | `doctor.publicRoutes <pattern>`, or `@flowatlas-public <why>` on the handler or its controller | its callers are outside the project by decision |
| `infrastructure` | `dead.infrastructure.paths`, `.decorators` or `.names` | the configuration names it (role `configured`) |
| `infrastructure` | `decorator @HealthCheck` | a probe, whatever its path (role `probe`) |
| `infrastructure` | `path …` | a probe: the last segment is `health`, `healthz`, `ping`, `readyz`, `metrics`, `status` and the like; a webhook: a segment `webhook`, `webhooks` or `hooks` at any depth, or `notify` / `notifications` on anything but a `GET`; a callback: a segment `callback` or `callbacks` (`/oauth/callback`, `/auth/callback`); a well-known address: `/.well-known/*` (role `probe`, `webhook`, `callback` or `discovery`) |
| `infrastructure` | `name …` | a handler or controller named for what it answers: ending in `Webhook`, `Callback` or `Probe`, a `HealthController`, a handler starting `handleWebhook` or `onCallback` |
| `infrastructure` | `hands its request to <code> (<file>)` | a `POST`, `PUT` or `PATCH` route nothing above explains whose handler reaches a bot's code within three calls (a file where a bot's way in is registered or handled, or a bot's trigger was left unread): the bot's webhook, posted to by the bot's platform (role `bot`, P400), as `impact` counts it a bot |
| `stream` | `path …` | the last segment is `stream` or `sse`, or ends in `-stream`; a browser subscribing to one is not read yet |
| `actionable` | `no caller read` | nothing above applies, which is what this command is for |

Only the last segment of a path is read for a probe, so `/api/health` is a
probe and `/api/health/reports/:param` is a route like any other. `status` and
`metrics` are words a business API uses too, so they count only within two
segments of the root: `/api/status` is a probe and `/api/orders/:param/status`
is a route. A segment starting with `_` or ending in `-status` counts at any
depth. `GET /users/:param/notifications` is a list a screen reads, not a
receiver, and stays actionable.

**`likely-dead`.** Every row has a `confidence`: `dead`, or `likely-dead` where
a request that joined nothing could still reach the route — its address was read
in part, and what was read matches the route when each unread piece stands for
the rest of its segment and any segments after it, or its address was read in
full and only its verb was not. Such a request is aimed at the route's service
(its setting names that service, or, for a browser, its `apiTarget` does). The
row names it under `evidence.couldHit` (up to three, `{ call, path, file, line }`) and no
edge is drawn: a hole may be the caller and may not. The build lists them in the
link report as `routes.nearMissed`, by route id.

**Verdicts (P95).** Every row also says what it claims, under `verdict`, with
what could make it wrong under `evidence`: `dead` (nothing reaches it and
nothing that could is unread), `likely-dead` (a request read in part could:
`couldHit`) or `unknown` (the graph's silence says nothing). A route of any
class but `actionable` is `unknown`, with `outside` naming why (`probe`,
`webhook`, `stream`, `declared`, …). An actionable route that a request which
found no route is one segment off is `unknown` too, with the request under
`oneOff` (`{ call, asks, differs, file, line }`): one literal for another
(`cancel for archive`), a value left out (`POST /orders/ship` for `POST
/orders/:param/ship`), or a segment added. Renamed, or a typo: only a person
can tell. A channel missing an end is `dead` with `missing` (`unknown`, with
`outside: stream`, when its publisher serves event streams). A handler is judged over all the
channels it takes: `dead` where none of them brings it a message, and `unknown`, so not
listed, where one was not read or has a name that was not (R254). A route a tree of procedures
answers at, or that answers for one procedure, is called where the procedure is (P58). A class is
`likely-dead` with `unresolvedInjects` when its service has injects that did
not resolve. The MCP server's `dead` tool reads the same functions.

The table lists the actionable rows, `dead`, then `likely-dead`, then `unknown`, with each near
miss and each request one segment off on a line of its own beneath; every other class is folded into one line:

```
  GET:/items/:param/price could be reached by /items/:param/${…}${…} at src/app/items.client.ts:59
  POST:/orders/:param/archive is one segment off POST /orders/:param/cancel at src/clients/orders.client.ts:44 (cancel for archive)
  4 infrastructure routes: 2 probes, 1 callback, 1 webhook — --class infrastructure to list
```

`--class <class>` lists that class instead, each row with its rule. The channel
and provider tables have a `verdict` column too. `--format
json` carries every row (to `--max`) with `class`, `why`, `role`, `confidence`,
`verdict` and `evidence`. Rows are ordered by what they mean rather than by name — the
ones nothing explains first — so `--max` cuts the rows that say why they are
here before it cuts the rows that do not (`fixtures/multi-repo-dead-routes`).

**Traffic as evidence (P110).** With an observed file beside the database
(`flowatlas observe`), every verdict is read beside what traffic did, and the
entry and channel tables gain a `seen` column: `seen ×n`, `never in 7d
(strong)`, `never in 7d (weak)`, or `—` where traffic says nothing (a service
with no span in the window, or a method of a service whose spans name no
methods). Seen in the window is `alive`, whatever the static answer, under
`evidence.seen` (`{ count, lastSeen, window }`); a route the build found nobody
calls that traffic reached says so — static reach missed a caller, a blind
spot. Never seen is `evidence.neverSeen` (`{ window, confidence }`): `strong`
when the file holds the whole window asked for and a sibling (a way in of the
same service and kind, a method of the same class, a channel of the same
service) was seen at least 20 times, `weak` otherwise. A way in nothing in the
code reaches, `unknown` by static reading, that was never seen beside a busy
neighbour is `likely-dead`; a static `dead` stays `dead`, with the silence as
corroboration. `--since` cuts the window at read time from the file's hours,
ending where the file does, so `7d` and `30d` differ without the traces at
hand; over a window longer than the file holds, every row is `weak` and the
header says so. Without the file every table is exactly as before. Traffic is
what was exercised, by whom, in which environment: it is evidence, never a
reason to delete code.

```
traffic over 2h: seen is alive whatever the code says; never seen is strong only beside a busy neighbour
  entry:gateway:http:POST:/orders/pay      src/orders/orders.controller.ts:45      dead   never in 2h (strong)  no http_calls/hits from any repo (may be a public API)
  entry:billing:http:GET:/invoices/:param  src/invoices/invoices.controller.ts:26  alive  seen ×3               …; seen 3 times in 2h at run time, so something static reach does not see calls it (a blind spot)
```

`--kind fields` reports a field one side sends and the other does not declare.
The rows are the ones something happens to: a field the receiver's whitelisting
`ValidationPipe` removes on arrival, so the sender believes it sent something
that never landed. That is read from the receiver's own validation, not guessed
from the direction. Everything else — a response nothing declares, a request
into a receiver that whitelists nothing — is carried, ignored and removed by no
one, so it is counted on one line instead. `--format json` carries every row,
each with its `direction` (`request`, `response` or `payload`) and whether it is
`dropped`.

### `flowatlas config [selector]`

The settings one flow depends on, across every service it reaches, including the
ones no controller mentions. The selector names an entry the same way `flow`
does.

| Flag | Default | Does |
|---|---|---|
| `--all` | off | every key in the project, grouped by service |
| `--service <name>` | every service | narrow to one |

### `flowatlas hotspots`

The nodes the most things point at: where a change is felt.

| Flag | Default | Does |
|---|---|---|
| `--top <n>` | `20` | how many to rank |
| `--type <nodeType>` | every type | only this kind of node. Repeatable |
| `--edge <edgeType>` | `calls`, `http_calls`, `hits`, `consumes`, `injects` | which edges count. Repeatable |
| `--cross-service` | off | rank by how many services reach it, not how many edges |

### `flowatlas visualise`

Writes the whole graph as one self-contained page. Also spelled `visualize`.

| Flag | Default | Does |
|---|---|---|
| `--config <path>` | found from the working directory | configuration to read the graph of |
| `--db <path>` | the configured one | database to read instead |
| `--out <file>` | `graph.html` next to the configuration | where to write it; the working directory when only `--db` is given |
| `--title <name>` | the folder holding the configuration | what to call the project on the page |
| `--editor-links <editor>` | off | make every `file:line` on the page a link that opens it: `vscode`, `cursor`, `idea` or `file`. **Writes each repository's absolute local path into the page**; needs the configuration |
| `--diff <ref>` | off | add a Changes tab: what the working tree changes against this ref, read the way `flowatlas diff` reads it |
| `--observed-diff <a> <b>` | off | add a Run time changes tab comparing two observed files, before then after (read, never written) |
| `--min-count <n>` | 20 | with `--observed-diff`, the fewest requests both files must have seen before a time or a failure share is compared |

No server and nothing to install. Two typefaces come from Google Fonts, with a
fallback, so the page reads offline but is not free of a third party. The page opens on the
Map with its tabs on screen, lists every way in, follows any one of them across service
boundaries, and has a tab each for every crossing and for everything that did not
join. The tabs are Map, Steps, Crossings, Not joined, Busiest, Traces (only
when the observed file kept sample requests), Changes (only with `--diff`), Run
time changes (only with `--observed-diff`) and Graph; their row stays at the top of the window while the tab
scrolls, and on a narrow screen the tabs come before the ways in.

**The strip** at the top is the project's name and a pill per figure: how many
repositories were read, the graph's size, service calls and browser calls joined,
routes reached, channels joined, *Missed*, and what was seen at run time once
`flowatlas observe` has run. A pill's title says what it means, and so does the
line under the strip while the pill is focused or clicked. A pill whose total is
nought is not drawn (no "0 / 0 joined" on a project with no front end), except
*Missed* and what was read, where nought is the news. Beside them, when the page was
built, and *build · <total>ms · <n> services*, which folds out each service's time,
slowest first. The sentence that once stood under the name is now at the foot of
the page.

**The service rail** under the strip hides a service everywhere: its ways in, and
its nodes on the Graph tab. Up to twelve services it is a chip each; past twelve it
is one *Services: all* button (*Services: 3 of 30* when some are hidden) opening a
checklist with a search box, *All* and *None* (for the services the search lists),
and each service's type, node count and colour.

**Start here.** On a first visit - an address naming no tab - a card above the Map
names three things worth opening, each worked out from the graph in hand and each a
link: the *busiest way in* (the one that crosses into other services most often,
then the one with the most steps; it opens in Steps), the *worst gap* (the gap with
the most problems to fix; it opens Not joined on that row), and, with `--diff`, the
*latest change* (a removed route still called, else the first route added). Its
close button keeps it closed in this browser; *Start here* in the strip brings it
back.

The graph is packed into the page with every repeated string shipped once:
node types, files and services, and also a failure that stands in front of many
routes (a guard's 401, a pipe's 400, a shared service's 404), which is one
record every route it guards points at, and a log line's level and template.
The page is still one readable file; its data is plain JSON in a `<script>`
block.

**One search box**, beside the service rail, finds a route or other way in, a channel, a
table, a type, a gap (by its message, its reason in words, or the reason's code) or a
class by name, under *Fails with* the ways in that can fail with an exception or a
status (`NotFoundException`, `404`), and under *Nodes* every node, by label, type,
kind, service or file (`table orders`
is the table called `orders`). It is the only search on the page: `/` reaches it from
anywhere but a field, the arrows move through what it found, Enter goes, and Escape
clears it and hands the keyboard back. A hit goes to where it is **in the tab that is
open, when that tab can show it**: a way in is picked on the left, the list scrolls
to it, and Steps or the Map open it (the Map selects its service); a node
on the Graph tab is focused there; a gap opens Not joined on its row. Anything else
opens the Graph on it. Where it lands is marked - a strong ring and an accent ground
that fade after two seconds - and Back returns from it. Its last item, *Filter the
Ways in list to '…'*, filters the list by path, name or service, which a chip over
the list then says (*filtered: orders ×*), with a note when the way in picked is one
it hides. On the Graph tab the box also picks a path's end (see below).

**Words, not codes.** The page says a check row's reason, an edge's type and how far
an edge is trusted in words - *route not found on the target*, *requests*, *best
guess* - with the code in the tooltip, and the details panel prints a row's reason
code beside it to copy. Copy as prompt, links and the MCP server keep the codes. An
edge read from code says nothing about its trust; only *annotated*, *declared*, *best
guess* and *seen at run time* are said. Steps no longer marks every row *certain*, so
the one guess on a way in stands out.

**Keys and commands.** `?` lists every key the page answers, by where it works, from
the same table the handlers read. ⌘K (Ctrl+K) opens a command list: every tab, the
open tab's actions (full screen, Types on or off, SVG and PNG export, copy link, copy
as prompt for the way in picked, problems, filters), and *Search for '…'*, which hands
what was typed to the search. Arrows, Enter and Escape work it, and on a phone it is
a sheet the width of the window. Crossings, Busiest and Changes, which never read the
way in picked, hide the Ways in list and take the width.

**Keyboard, screen reader, theme.** The tab row is a tablist: Tab reaches the open
tab, ← and → open the one before or after, Home and End the ends. In the Ways in
list Tab reaches one row and ↓ ↑ Home End move between them; the list draws only the
rows in sight, however many ways in there are, and always the one picked. The *Theme*
button in the strip turns the colours from the system's (*Auto*) to *Light* to *Dark*
and back, remembered by the browser (where it keeps nothing, each load follows the
system); the command list offers it too. Every text colour reads at 4.5:1 or more in
both themes, and no text is under 12px outside the drawings.

**On a phone.** The tab row scrolls sideways inside itself, faded where it goes on;
under 360px a *View* select stands in for it. The Map tab lists its boxes as cards
under their call-order columns, each with what it reaches and what reaches it; a card
opens the box's details under it, and *Show the drawing* draws the map (*Show as a
list* goes back). Addresses are the same as the drawing's.

The **Map** tab is the whole project at the size of its services:

- **Layout.** *call order*, the default, puts services in columns by how far
  they sit from the front ends along the calls (*step 1*, *step 2*, …), with queues and topics as their
  own boxes between the columns and each service's stores and outside hosts
  under it, one box per outside host however many call it, capped with
  `+n more`. Hovering a box dims everything it does not touch. *by role* is the
  layout described next.
- **Boxes.** One per service, in a column by what it is for, left to right as a
  request travels: front ends (screens, no routes), APIs and ways in (routes,
  bot commands, procedures), channels, workers and workflows (reached only by
  messages, schedules, invokes or workflows), libraries (reached by nothing but
  the code that imports them), data (a service's tables, one box beside it), the
  outside (APIs on other hosts), and packages. A channel is a box of its own, so
  a channel with no consumer, or no producer, shows as a dead end.
- **Links.** Every edge whose two ends belong to different boxes is part of the
  link between them, merged by kind - requests, messages, workflow starts,
  function invokes, queries, outside calls, calls - and counted. A link is as
  thick as the edges it stands for and dashed when any of them is `heuristic`.
  Guards, imports and settings keys are not links.
- **Families.** Services in one column whose names share a prefix - the longest
  one three or more of them share, written as they write it (`pay-api-*`,
  `core.jobs.*`) - are a family; channels are a family by what carries them, and
  packages by their scope. A family is one stacked box until it is opened; on a
  map of more than forty boxes every family starts closed. An open family is
  framed, its name closes it, and one of more than fourteen wraps into a block.
  *Open all* and *Close all* do every family. Within a column, boxes are ordered
  by where what they touch sits, a few sweeps each way, so the same graph always
  draws the same map.
- **Details.** A box opens its details: a service's counts, ways in by kind
  (a front end's screen actions among them, as on the Ways in list; a front end
  with none read says how many screens it has rather than *0 ways in*),
  problems to fix, routes nothing calls, what it reaches and what reaches it,
  its ways in (each opening in the Graph tab), its busiest classes, and what it
  is built from. A link lists the edges it stands for, each end opening in the
  Graph tab. *Open in Graph* centres the Graph tab on the box. Double-click, or
  *Only this and what it touches*, draws one box and its neighbours.
- **Packages.** A layer, off by default, from each service's `package.json`,
  which `build` records in the link report (`services[].packages`: its name, and
  what it needs at run time and for development). A service depending on the
  package another service publishes is joined to that service; a package two
  or more services use is a box, with a link from each; development
  dependencies are drawn on request. A package nobody installed is named the
  same as one that is.
- **Checks.** *check* marks, per box: problems to fix, channels with one end,
  routes nothing calls, services nothing could read, or services that reach
  each other at run time (a cycle, its links drawn red). The chips hide a kind
  of link.
- **The frame.** Drag pans; ctrl (⌘ on a Mac) and the wheel, or a pinch,
  zooms; a plain wheel scrolls the page past the map, saying once in the
  corner how to zoom instead, and pans it only in full screen. *Fit* shows it
  all; `F` or the button is full screen; Escape closes the details, then a
  one-box view, then full screen. The address keeps the view by name -
  `#map/s=<box>&l=<link>&f=<box>&t=<families toggled>&h=<kinds hidden>&m=<check>&p=1&d=1` -
  so a link opens the same view in the next build; a box it names that is gone
  is said. *Copy link*, and SVG and PNG export, as on the Graph tab.

The **Graph** tab draws the neighbourhood of one node rather than the whole
graph, which on a real project is far too many boxes to say anything:

- **Choosing a focus.** The one search's *Nodes* finds any node, and on this tab
  a hit is focused here. Every way in on the left, and every node named in the
  Steps, Crossings and Not joined tabs, has a *show in graph* link beside it.
- **The bar is one row.** *Back*, *Forward* and the hops, then *Filters* (edge
  types, trust and plumbing, the most nodes drawn) and *Check* (*Problems*,
  *problems only*, a path's ends, its direction and depth) as popovers, each
  saying how much of it is on (*Filters · 2*, *Check · 1*), then the tools.
  The answer area under the bar is there only when there is an answer.
- **The drawing.** The focus in the middle, what reaches it to the left and what
  it reaches to the right, one column per hop (one, two or three; two by
  default). Every service is a faint band across the drawing with its name in
  the corner, the focus's service first, so an edge that leaves a band is a
  crossing; the edge takes the colour of the service it enters. Nodes are marked
  by type; tables, channels, outside APIs and settings are drawn round. A node
  is written as what it is, strong, over whose it is, muted: `list` over
  `OrdersService`, a route's address over the controller that handles it. Long
  names are shortened in the middle, so a path keeps its verb and its last
  segment; hovering a node gives the full name, its service and `file:line`.
  An edge is solid when it was read from the code (`static`), dashed when it was
  guessed (`heuristic`, *best guess*), and dotted when an annotation or a document said so
  (`marker`, *annotated*; `declared`). An edge says what it does (*calls*, *requests*,
  *publishes*) only when hovered and around the open node, so a busy drawing is lines
  rather than words.
- **Plumbing is folded.** Guards, interceptors, pipes and middleware are not
  drawn as nodes: a way in carries a chip saying what runs in front of it
  (`2 guards · 3 interceptors · 1 pipe`). Clicking the chip, or `W` on the node,
  draws that chain beside it and folds it back again; the *plumbing* chip under
  *Filters* draws all of it as ordinary nodes. A guard chosen as the focus
  shows the ways in it stands in front of.
- **Busy sides are grouped.** More than six neighbours of one type on one side
  of a node (the queries on a table, the publishers on a channel, the callers of
  a route) are drawn as groups: by service, then by the class that owns them,
  each a stack with its count. A level with more than eight groups shows the
  busiest seven and one group holding the rest. Clicking a group opens it in
  place, into its classes and then into its nodes; *Group again* under the
  drawing closes them all. Grouping comes before the cap, so a table with two
  hundred queries is a handful of groups, not one long "N more". What lies past a
  closed group within the hops is counted under the drawing and drawn once the
  group is open.
- **Hover shows the way.** Hovering a node, or moving the keys onto it, lights
  the way the walk took from the focus to it and dims everything else.
- **Zoom shows what it can.** Far out, a node is its service's colour and its
  shape; nearer, its name; close, everything. While the drawing is bigger than
  the screen a minimap in the corner shows all of it and where the view is;
  clicking or dragging on it moves there. It keeps to a small box in the corner
  whatever the drawing's shape, so it never sits over a column of nodes.
- **The cap is said, never silent.** At most 30, 60, 120 or 250 nodes are drawn
  around a focus. The line under the drawing says how many more there are within
  the hops, and a node with more of the flow not drawn carries `+N`; clicking
  it, `+`, or *Expand* in the panel, draws them.
- **Expanding keeps to the flow.** The focus looks both ways; a node to its
  right looks only further right and a node to its left only further left, and
  expanding a node goes on the same way: a node on the right adds what it
  reaches (calls, queries, emits, requests, …), a node on the left what reaches
  it, and the focus both. The panel's button says which (*Expand: what it
  reaches*, *Expand: what reaches it*). A node reached through a group follows
  the side it is drawn on. `+N` counts only that way, so a shared helper whose
  only undrawn neighbours are its other callers carries no `+N`.
- **Who else uses this.** The other way from a node - the other callers of a
  helper on the right, the other callees of a caller on the left - is not the
  flow, and is drawn only when asked for: by the node's *used by N others* (or
  *uses N others*) badge, by `O`, or by *Who else uses this* (*What else it
  uses*) in the panel, which says how many there are. They are drawn as
  context: faded, in dashed boxes, with *also uses parseRole* (or *also used by
  …*) where the owner would be, on faded lines, grouped by service and class as
  a busy side is, so a helper used by ninety methods is a few groups. They do
  not expand; *Centre here* follows one. The line under the drawing counts them
  apart.
- **What it takes and gives back.** *Types* above the drawing, or `T`, writes a
  third line under every node: a method's parameters and what it returns
  (`(dto: CreateOrder, note?: string) → Order`), a route's request parts and
  response (`body: CreateOrder · params: { id: string } → Order`), what a call
  sends and expects back, what a producer emits and a channel carries. Long
  lines are shortened in the middle; the hover card gives the whole. A method or call
  whose types were not read says *types not recorded*. The setting is kept in
  the browser, not in the link. Every reader records them: NestJS, Express,
  Fastify, Koa and Lambda methods and functions, Angular methods and
  components (its inputs as what it takes, its outputs as what it gives back:
  `(order: OrderDto, dense?: boolean) → {opened: OrderDto}`; a directive the
  same way, a pipe as its `transform`; the details panel also lists what a
  directive or component binds on its element - `host` entries, `@HostBinding`
  and `@HostListener` members, as `[class.active]=isActive` and
  `(click)=toggle($event)`, with each method a listener calls as a node it
  links to (`hostMembers`; click one to centre on it) - the name it is
  exported as (`exportAs`), and whether a pipe is `pure`), React components,
  hooks and functions, tRPC procedures (the input its schema checks, and what
  its resolver answers), routes, typed calls and payloads. A way in
  that is not a request - a template event, a bot command, a consumer - shows
  what it hands the function that answers it (`onSave(order: Order) → void`).
- **The hover card.** Resting the pointer on a node, or moving the keys onto
  one, shows a card beside it with its full name, owner, service and
  `file:line`, what it takes and gives back (a function on one line while it
  fits, else a parameter to a line; a route's request parts and response; what
  a call sends and expects back; a channel's payload), and one level of each
  type it names: up to four types of eight rows each, the rest counted. A node
  whose types were not read says so. Resting on a type in the details panel
  peeks at its fields the same way without opening it. The card works with
  *Types* on or off, keeps inside the window, goes on Escape, a scroll, a pan
  or a zoom, and never shows on a touch, where a tap opens the details.
  The pointer can move onto the card and stay; past a height it scrolls. What
  it counted is shown there on a click — *+12 more — show* lists every row of
  that type, *… N more lines — show* the rest of the face, *N more types —
  show* the types it left out — up to 200 rows a card, past which it says the
  rest is in the details. Clicking a type's name on the card opens the details
  with that type open; clicking the card's title, or the node while its card
  is up (or Enter on it from the keys), opens the details with every type the
  card showed open one level.
- **The details panel.** Clicking a node opens its type, kind, label, service,
  `file:line` and the metadata the graph holds for it (verb and path, table,
  channel kind, deployed name, which reader read it and how its name was read),
  its edges in and out grouped by type with the far node's service and the
  edge's confidence, and its problems: the rows that name it, with their reasons
  and hints, the rows that name no node but sit at its line, said apart, and
  below them the rows elsewhere in its file. Above the edges, what the node takes
  and gives back, named as the face line is: each named type is a link that
  opens its fields underneath, an enum its values and a union its members, as
  deep as asked, and says where it is declared; a type from a dependency says
  so rather than opening. *expand all* on a row, or `E` on a type, opens
  everything under it at once, and the section's *Expand all* every row of it;
  a type already open above it is marked `↻ Name — see above` instead of
  opening again. One opening stops at six levels or three hundred rows and says
  how many types it left closed; asking there again opens the next stretch.
  *Collapse all* closes them, and *Copy as TypeScript* copies the same face
  with every type written out inline (`function create(dto: { // CreateOrder …
  }): { // Order … };`, a route as `type Request` and `type Response`), within
  the same bounds, a type inside itself kept as its name. From it: *Centre here*, *Expand*,
  *Who else uses this* with its count, *Steps* (above the drawing) and *Open in Steps* for a way in,
  *Path from here*, *Path to here* and
  *Impact*. Clicking a node in its lists walks on to it.
- **Problems.** A node carrying rows is badged with the count on its top edge,
  red for rows naming it and amber for rows at its line, counted apart; a group
  carries its members' badges summed, so a closed group still says it holds
  problems. The same badges, drawn on every view - the neighbourhood, a path,
  an impact - are said in words at the top of the details panel. *Problems only* cuts the drawing down to
  the nodes with problems and the steps that join them to the focus, and says
  how many it hid. The *Problems* button lists, in one place, the ways in with
  rows or with no handler read, the crossings with rows at either end, and the
  calls that joined nothing or carry rows, each with *show in graph*.
- **A path between two nodes.** Choose the two ends with *Path from here* and
  *Path to here* in the panel, or with *from* and *to* under *Check*, which hand
  the keyboard to the one search: every hit is then a node to end the path on. Every shortest path is drawn, one column per step, with how many there
  are; past the cap one whole path is drawn first. The edges are followed the
  way the calls run unless *either way* is pressed, within 6, 12 or 24 steps,
  through what the filters let through (the two ends always count). With no
  path the page says so, and what it searched: the steps, the direction, the
  filters and how many nodes it reached.
- **Impact.** *Impact* in the panel draws everything upstream of a node, to the
  ways in that reach it, and lists the entry points and the screen actions among
  them, nearest first. It is `flowatlas impact` drawn: the same edges, the same
  eight hops lengthened by the workflow steps it climbs, no filter, and a test
  holds the two to the same answer on the fixtures. Past the cap, every way in is
  drawn first with one chain from it down to the node. *Back to the
  neighbourhood* leaves a path or an impact; so does *Back*. A path and an
  impact draw every node on them rather than grouping, and fold plumbing into
  the same chips the neighbourhood does.
- **Editor links.** With `--editor-links`, the `file:line` in the panel and on
  every row opens the file in that editor: `vscode://file/<path>:<line>`,
  `cursor://file/<path>:<line>`, `idea://open?file=<path>&line=<line>`, or
  `file://<path>` with no line. Off by default, because it writes each
  repository's absolute local path into the page, which is then no longer one
  to send to somebody else.
- **Moving around.** Drag to pan, pinch or ctrl+scroll (⌘ on a Mac) to zoom;
  a plain scroll moves the page, and pans the drawing only in full screen.
  *Fit* to see it all. Double-click centres on a node. Arrow keys move between drawn
  nodes, a hop at a time to the side and within a column up and down; Enter
  opens a node or a group, `+` expands it, `O` draws who else uses it, `W`
  unfolds its plumbing. On a
  touch screen one
  finger pans, and two fingers pan and pinch to zoom. *Back* and *Forward* step
  through the focuses visited.
- **Full screen.** *Full screen*, or `F`, gives the drawing the whole window:
  the heading, the numbers, the service rail and the ways in step aside, and the
  details panel lays over the drawing from the right.
- **Escape closes one thing at a time, nearest first**: an open *Filters* or
  *Check* popover (or picking a path's end), then the details panel - the drawer
  in full screen - then the *Problems* list, a half-chosen path, and a path or
  impact answer, back to the neighbourhood, and last full screen.
- **The details panel** widens or narrows by dragging its left edge, or with the
  arrow keys once its edge has focus (`Home` and `End` for the narrowest and
  widest), and folds to a narrow rail with the tab on its edge; the rail still
  names the open node, and clicking it unfolds the panel. The width and the fold
  are kept in the browser, not in the page.
- **Links that last.** The view is in the address,
  `graph.html#graph/<key>/<hops>/<expanded>.<expanded>/<question>/<hidden>/<also>.<also>`,
  so it can be bookmarked or sent with the file. The last three appear only when
  they, or one after them, say something: the question is `impact`, `path.<key>.<steps>` (with
  `.either` when edges are walked either way) from the focus, or `only` for
  *problems only*; what the filters hide is listed by name, `s:<service>`,
  `e:<edge type>` and `t:<trust>`, so it reads the same in the next build. A
  link without them leaves the filters as the person has them. `<also>` names
  the nodes whose *who else uses this* is drawn. An expanded node is expanded
  in the flow, so a link made when expanding drew both ways opens with the same
  nodes expanded, keeping to the flow. A node is named by a key of six letters and digits
  hashed from its graph id, the same in every build, so a link made today opens
  the same node in tomorrow's page even though nodes were added and removed
  around it. When two ids hash to the same key, which the command checks as it
  writes the page, each takes a longer key of its own, and a link carrying the
  short key they share - one made before the second node existed - offers both
  rather than opening either. A link made before keys names a node by its
  position in the page; it still opens whatever sits there, and the page says
  so. A key the page does not
  hold - a node removed or renamed since - is said over the drawing, not
  guessed at. *Copy link* copies the address of what is on screen.
- **Pictures.** *SVG* and *PNG* save the drawing as it stands - the
  neighbourhood, the selection, the filters - at its own size rather than the
  window's, in the theme on screen. A picture is at full detail whatever the
  zoom, with every name, count and badge, and leaves the minimap out. The PNG is the SVG drawn onto a canvas in
  the page, at twice its size where the browser allows, so nothing is sent
  anywhere. Without the page's typefaces loaded, a picture falls back to the
  system's monospace.
- **Filters.** The service rail at the top (or its checklist, past twelve
  services) hides a service's nodes here as it does its ways in; chips hide an edge type or a confidence, so the drawing can
  show, for instance, only what was guessed. The line under the drawing says
  which filters are on.

The **Steps** tab is one way in as a list, in the order the code calls things
(source order, not time), indented by depth: the handler, the services it calls,
the tables, addresses and channels they reach, and the next service's way in.
Clicking a way in on the left opens it here from any tab but the Graph. It is
the page's one view of a way in: an older `#walk/<key>` link opens here on the
same way in.

- **Compact, detailed, waterfall.** A switch on the bar draws the steps three
  ways, and the page remembers the choice in this browser (compact when it
  cannot). *Compact* is a line per step: its kind, its name, the file by its
  name (the path from the repository root in the tooltip) and only the marks that
  change the reading - *best guess*, *on failure*, *per item*, *likely N+1*,
  *throws*, why a chain breaks, *seen ×n*, and *listed above* or *loops back* on a
  repeat. *Detailed* adds every other mark (*annotated*, *side by side*, a stand-in's
  types), the full path, the table, address or channel inline, the lines a step
  logs, and the settings a step reads (`cfg`), each a leaf under the step that
  reads it. *Waterfall* draws a bar per step in its service's colour, under its
  parent: a step nothing runs under is one unit wide, a parent as wide as what
  runs under it, children end to end in call order and side-by-side ones from the
  same place. Its axis says *steps, not time*: the widths show what runs inside
  and beside what, never how long. A repeat, a loop, an answer or a break is a
  mark of no width. When `flowatlas observe` measured times, the waterfall is
  drawn in milliseconds instead: each step as long as its typical figure (the
  join into it, else its own span), *p50* or *p95* by a switch on the bar (kept
  in this browser). What a step calls sits inside its bar: the first call
  starts where the step starts (so a chain of nested steps starts together),
  the next after it, side-by-side ones from one place, and a parent is at least
  as long as what runs inside it. The axis says *typical time per step (p50), not one
  request*, since typical times drawn this way are a shape, not a latency, and
  its tick labels stay on one line inside the axis, the last one written up to
  its place at the right edge; a step
  with no figure keeps a small hatched stand-in, and its tooltip says so. A
  step where more than one request in a hundred failed carries *n% errors*. The steps above the Graph tab's drawing follow the same
  switch, and the command list (⌘K) offers it on this tab.
- **Rows.** Each step has a kind mark - `in` handler, `view` screen, `act` user
  action, `fn` service, `db` store, `http` outbound call, `ch` queue or topic,
  `λ` function, `wf` workflow, `cfg` reads config - in one neutral chip, the
  service being the colour of the rule along the row; the legend lists them all.
  Where a way in leaves one service for another a row of its own says so between
  the call and what answers it, in the colour of the service it enters: *→
  orders · requests*, with the edge's trust only when it is not read from code.
  Guards are said under the step they stand in front of (*runs first AuthGuard,
  RolesGuard*). Calls inside `Promise.all` and its kin are marked *side by
  side*; a call run once per item of a loop is marked *per item*, and a query,
  request or publish there *likely N+1* unless the loop is per item on purpose
  or bounded (P89). The **Busiest** tab lists the likely N+1 loops under the
  methods, most-reached first. A failure path (`when: failure`, an
  error answer, a destination on failure) is red, and so is the row where a
  chain breaks: a request that finds no route, a way in with no handler read,
  an address that was not read. A join that was a best guess says so.
- **What it can fail with.** The heading lists what the way in can fail with,
  by status and exception, and so do the ways-in list and the details panel;
  the step that throws is marked. The details panel lists each status and
  exception once with how many places raise it, the places behind a
  disclosure, and a status nothing on the path writes as `500?`. With an
  observed file beside the graph (P106), each declared status says what
  traffic answered: `404 seen ×3`, or `409 never seen` for a way in hit at
  least 20 times in the window; and each status from 400 up that it answered
  and no failure declares is a chip of its own, `500 ×4 not declared`, drawn
  quieter where the framework answers it anyway (the router's 404, a 401 or
  403 from a check in front of it, a 400 for a body it cannot read) with the
  reason on hover. The details panel lists the same under the declared ones,
  with the window they are over. A scheduled way in shows its expression and the zone it fires in.
  A step's log lines are folded under it, as templates.
- **Moving around.** Hovering a row lights its node in the Graph tab's
  drawing, where a way in's steps also open above the drawing; a row opens its
  `file:line` and *show in graph*. The depth goes to
  4, 8, 12 or 24 steps (12 to start); a list holds 300 rows. The line under
  the last row says which of the two left steps out: *past depth 12: raise the
  depth*, or *past the first 300 rows* with a button that shows 300 more.
- **Copy as prompt** copies the way in as Markdown for an assistant: what is in
  front of it, what it can fail with and, with an observed file, what it was
  seen failing with (P106), its schedule, the steps `get_flow` walks
  with their ids, repo-relative `file:line` and marks, shapes in and out, log
  lines, open gaps with their reasons, and the graph server's calls to make
  next. No source code. The same button is on a channel and on a check row,
  and the graph server's `describe_for_prompt` writes the same text, character
  for character (P97): a check row is copied as its gap id, which the tool
  takes. The details panel copies any node, and its `⋯` the node's class,
  file or service; a service's box on the Map copies the service: the
  `class`, `file` and `service` scopes of `describe_for_prompt`, the same
  text again (P134).

The **Not joined** tab is split by what a row is, as the pack says it (P81's
row kinds and core's `riskOf`), never by the words in a reason. Three
sections, in this order, each with its count and a sentence on what would
appear when it is empty:

1. **Couldn't join**: gaps, the calls, imports and addresses the reader could
   not join to what answers them, by reason. *By cause and package* is folded
   under them (see below).
2. **Risks**: findings about the code itself, grouped *who may ask* (auth:
   `route-unguarded`, `route-shadowed`, a public marker with no reason), then
   *likely N+1 and cost* (`query-in-loop`), then *wired wrong or meeting
   nothing* (two declarations of one route, an end nothing meets). A row's
   tone is its risk's.
3. **Accepted**: the rows accepted with `flowatlas accept`, each rule once with
   how many rows it took, then every accepted row with its note (folded past
   ten rows). The counts above leave them out.

Notes (how a join or a reading was made, with nothing missed) are not listed;
one line says how many there are, and `flowatlas doctor` lists them. Every row
is in one section, the accepted list or that line, and a reason is listed once.
The strip above the page says the same figures the build line does: *Missed*,
with "joined from files" (notes) and "findings" under it, counted from the
rows, so a database built by 0.5.x still shows them.

Each reason is a row that opens: the summary is the reason in words (the code
in its tooltip), its count and its first place; opened, it lists every place
it stands for (service, `file:line`, message, *show in graph*), fifty at most,
then `flowatlas doctor --reason <code> --max-nodes <n>` for the rest, with
`--service <name>` when every row of the reason is in one service: a command
that lists every place of that reason and no other (`--reason` runs the
`unresolved` and `desync` sections, both narrowed to it). Each row and each place
has one `⋯` menu (keyboard: Enter opens it, the arrows move, Enter runs, Escape
closes and hands the keyboard back):

- *Copy as prompt*, the row as Markdown for an assistant;
- *Copy accept command*, the `flowatlas accept` command for this place: a
  route row by its route exactly (`--path 'GET /orders/:param'`), any other row
  by its file (`--file`; `accept` matches a file, never a line, so it holds
  through an edit above it). A row with no single place names only its
  service, and the menu warns that it then takes the reason across it;
- *Copy accept command for every row like this*, only where a rule takes more
  than the place: the routes beside it (`likeRoute`, `GET /orders/*`) or the
  files beside it (`src/orders/*`). It always ends in `--dry-run`, so run as it
  is it lists what it would take and writes nothing.

The menu says it copies a command to run in the project; the page is a file
and writes nothing. What was copied is shown in a toast. The rows a node's
details panel lists on the Graph tab have the same menu.

*By cause and package*, under Couldn't join, groups what the reader could
not follow by cause and then by package, as `doctor --unresolved` does: one
part per cause with its hint and a few places, each with *show in graph*, and a
table by package. Once `flowatlas observe` has run, *seen at run time, not
found in code* lists the spans no code accounts for, and *seen at run time,
could be more than one place* the ones that fit several places and were
counted on none, each with its candidates; both come first in the *Problems*
answer.

The **Busiest** tab ranks the methods most things lean on, the way
`flowatlas hotspots` ranks them, with how many ways in reach each, how far the
nearest one is, and its edges from its own service against all of them.

The **Changes** tab, with `--diff <ref>`, is what `flowatlas diff` found: routes
added and removed, the removed routes something on the head side still calls
and who calls them, declarations whose shape moved and the fields that moved,
new contract findings, and the unresolved count on each side. A service that
could not be read at the ref is listed first, under *Not compared*, with why and
what to do: nothing below is known of it. *Taken from the team's graph* lists each
service the pulled graph stands for on both sides, and its age. The terminal prints every warning
`flowatlas diff` would, and the exit code stays 0.

What `flowatlas observe` saw is on the page too, when it has run: a seen count
on each way in and each step, and thicker Map links where traffic went. With
P105's timings it also gives each way in and each step its *p95* and its error
rate (above 1%), the header says the hours the figures cover (*seen 2025-10-16
07:00 to 09:00 UTC*), and the Map bar gets a *heat* switch: *off*, *traffic*
(the requests through each link) or *p95* (the slowest edge behind each link,
never an average). One sequential ramp colours the links in both themes, a key
under the map gives its two ends and the window, and a link nothing was seen on
stays quiet. The heat is in the map's address (`#map/x=p95`). The copied prompt
and `describe_for_prompt` write the same figures beside a step's *seen ×n*.

The **Traces** tab, when the observed file kept samples, lists each way in's
slowest request and its latest failing one, slowest first, and draws the one
picked as a tree of its spans on its own time axis: when each began after the
request did and how long it took. A span the map has a node for links to it; one
it has not says *not in the map*; spans past the sample's cap are counted. The
page holds no trace id, span id or time of day, only shapes with timings.

The **Run time changes** tab, with `--observed-diff <a> <b>`, compares two
observed files: what got slower (p95 up by a tenth and a millisecond), what
fails more (one request in a hundred more, or a new 5xx), what was seen only in
the second and what only in the first, each row opening its way in on Steps.
Both windows are shown; a time or a share is compared only where both files saw
`--min-count` requests (20), and ids the graph no longer holds are left out and
counted. `flowatlas observe --diff <a> <b>` prints the same without a page.

**Every tab has an address.** `#map…` and `#graph/…` keep the grammars described
above; every other tab is `#<tab>`, with the way in for Steps, the one that
shows one, and where in the tab to go after it:

| Address | Opens |
|---|---|
| `#steps/<key>` (and an older `#walk/<key>`) | Steps on the way in whose node key is `<key>` |
| `#crossings`, `#busiest`, `#traces`, `#changes`, `#runtime` | that tab |
| `#missing`, `#missing/reason=<reason>` | Not joined, at that reason's row, opened to its places |
| `#graph` | the Graph tab, on the way in picked |

Any of them takes a way in (`#crossings/<key>`), which becomes the one picked.
Moving between tabs rewrites the address without adding to the browser's history;
picking another way in adds to it, so *Back* returns to the way in before. *Copy
link* on Steps and the table tabs copies the address of what is on screen. A
link naming a tab this page does not have (`#changes` on a page written without
`--diff`), a way in it does not hold, or a reason with no rows here opens what the
page has and says so above the tab.

A link carries the page's own address, which for a file on disk is that file's
path: it opens on the machine that has the file, at that path.

### `flowatlas observe <file...>`

Lays trace files you already have over the built graph and adds them to
`.flowatlas/observed.json` beside `graph.db`: which joins real traffic went
through, how often each way in was hit, how long each took and how it
answered, and what ran that the code does not show. Local only: it reads the
files named and sends nothing anywhere.

```
$ flowatlas observe traces/checkout.otlp.json traces/billing.observe.json traces/billing.batches.observe.json traces/orders.observe.json
77 spans read from 4 file(s)
4 joins seen, 6 entries hit, 3 seen at run time but not found in code, 1 that could be more than one place
  db        billing  invoices  (2)
  http      gateway  GET /metrics  (1)
  messaging orders  order.audited  (1)
could be more than one place, so counted on none:
  client    gateway  GET /orders/:value  (1)
    any of http_out:gateway#src/clients/orders.client.ts:33:12, http_out:gateway#src/clients/orders.client.ts:59:12
slowest entries (p95):
  gateway GET /orders/:param  count 2  p50 47.26ms  p95 520ms  max 520ms  errors 0%
  orders GET /orders/:param  count 2  p50 1.04ms  p95 496ms  max 496ms  errors 0%
  orders POST /orders  count 1  p50 35ms  p95 35ms  max 35ms  errors 100%
  billing event order.created  count 2  p50 0.96ms  p95 12ms  max 12ms  errors 0%
  billing POST /invoices  count 22  p50 8.35ms  p95 11.81ms  max 41.5ms  errors 4.6%
failing most:
  orders POST /orders  count 1  p50 35ms  p95 35ms  max 35ms  errors 100%
  billing POST /invoices  count 22  p50 8.35ms  p95 11.81ms  max 41.5ms  errors 4.6%
window 2025-10-16T07:00:00.000Z to 2025-10-16T09:00:00.000Z; 0 files skipped as already read
.flowatlas/observed.json
```

Six ways a trace file can be written, and four AWS exports (see
[AWS exports](#aws-exports-without-a-collector) below), each picked by looking
at the file, and any of them may be gzipped (a file that starts with gzip's
magic bytes is unpacked first, so a body captured from a POST is read as it
is). A quoted glob (`'traces/**/*.json'`) is the files it matches, for a
shell that does not expand `**`, and one that matches nothing is an error. A
directory is what an end-to-end test run left (P205): every `*.har` and
`*.har.gz` under it, and every `.zip` that holds a HAR (Playwright's
`recordHar` with a `.zip` path), are read; everything else in it - videos,
screenshots, Playwright's own `trace.zip`, the bodies a HAR attached,
`.last-run.json`, trace files of other formats - is left alone and counted
(`left alone in test-results: 6 files that are not HAR`), and a directory
with no HAR in it is an error. Name a trace file of another format on its
own, or with a glob. [Run time in five minutes](run-time.md) is the recipe.

- **OTLP/JSON** (`resourceSpans` / `scopeSpans` / `spans`, one document or one
  per line). Read: `service.name`, span kind, `http.request.method` /
  `http.method`, `http.route`, the path of `url.full` / `http.url`,
  `http.response.status_code` / `http.status_code`, `messaging.destination.name`,
  `code.namespace` + `code.function` (or `code.function.name`),
  `db.collection.name`, `rpc.service` / `rpc.method`, the start and end time
  (to the nanosecond), and whether `status.code` is an error; and on AWS the
  names listed under *On AWS Lambda* below (`faas.*`, `cloud.resource_id`,
  `rpc.system`, `messaging.system`, `aws.*`), `aws.dynamodb.table_names` as a
  list.
- **OTLP protobuf**, an `ExportTraceServiceRequest` as the collector's file
  exporter or an OTLP/HTTP body writes it. A `.pb`, `.binpb` or `.protobuf`
  file is read as protobuf first; any other file is, when it is not JSON. The
  same keys are read; every other attribute is skipped as bytes while the
  request is walked, never decoded, and so are span names, events and the
  status message. A request that is cut short says where:
  `traces/x.pb is not an OTLP trace request (byte 1832)`.
- **@nestjs/observe** telemetry batches, the JSON the SDK posts (gzipped) to
  `<endpoint>/applications/telemetry`: `{ serviceId, snapshots, jobs, ... }`,
  a saved series of posts `{ batches: [ ... ] }` (read one after another), or
  a bare array of request snapshots exported by hand. The reader was checked
  against the SDK's own wire contract in **0.3.12** (P202); a newer version is
  read the same way, field by field, and a field it adds is dropped unread.
  Read: `serviceId` (else `--service`); per snapshot `ti` trace id, `ct` time
  (ISO), `d` duration (ms), `e` (an error, read as *it failed*), `p` protocol,
  `op` operation, `a.m` method, `a.sc` status and the path of `a.ou`; and the
  span tree in `t`, whose nodes need `o`, `c` and `m` and give `d`, `e` and
  `so` (the start, in ms after the request's) too. What a snapshot is depends
  on its protocol:

  | `p` | Read as |
  |---|---|
  | `http`, `https` | a server span: `op` is the route template Nest matched; a request that matched none carries its URL folded (query cut, UUIDs as `:id`), read as the URL's path shape |
  | `http` with `op` a GraphQL root field (`Query.invoices`) | its span tree only; `a.ou` holds the document, never read |
  | `ws` | a consumer span of the event (`op` is `<Gateway>:<event>`) |
  | `KAFKA`, `NATS`, `REDIS`, `MQTT`, `RMQ` | a consumer span of the topic, subject, channel or pattern in `op`: the channel, its consuming join and the event handler |
  | `TCP`, `GRPC`, a custom transport | a server span of the RPC pattern in `op`, matched to the `@MessagePattern` handler |
  | `graphql` | its span tree only |

  A node of class `http` is an outgoing request (`http.method` and the path of
  `http.url`); one of class `mongodb`, `pg` or `mysql2` names its collection
  or table as the second word of `m`; any other is the method `c.m`. A
  `manual` node is a span the code opened inside a method and names that
  method again, so it is not counted as a call of its own; its children are.
  A node the agent folded (`observe.collapsed: N` in its tags) is N calls,
  each the mean of their summed duration; a folded `http` node keeps none of
  its calls' URLs and is counted as not read. A job is `q` its queue, `c` when
  it ran (ISO), `s` `completed` or `failed` (*it failed*), `d` ms and the same
  tree: a queue's job is a consumer span of the queue, and a scheduled run
  (`q` is `cron`, `interval`, `timeout` or `schedule`) is read for its tree.
  `ti` is the inbound `x-request-id` the agent adopted, or an id it minted -
  never a W3C trace id - and the agent sends it on as `x-request-id` with the
  HTTP calls it records, so the service that answers, read with the same
  agent, reports the same `ti`: its server span, which names no parent, is
  paired with the one client span of that trace in another service with the
  same method and path, and the join is counted as if the parent were named.
  The span ids the reader makes up for a batch name its service, so the two
  services' snapshots of one request each keep their own tree and body (P222).
  `fixtures/multi-repo` has the pair: billing reads the order it invoices from
  orders, and `traces/orders.observe.json` is orders' answer in the same trace.
- **Zipkin v2 JSON** (P112), what the Zipkin UI's *JSON* button and its
  `/api/v2/traces` give: a list of spans, or a list of traces. Read: `traceId`,
  `id`, `parentId`, `kind` (none is internal), `timestamp` and `duration`
  (microseconds), `localEndpoint.serviceName` (else `--service`), and of the
  `tags` the same keys as OTLP's (an OTel SDK's Zipkin exporter writes them)
  plus Brave's `http.path`; an `error` tag, or `otel.status_code: ERROR`, is
  *it failed*, its text never read. Never read: `name`, `annotations`,
  `remoteEndpoint`, the rest of `localEndpoint`, `debug`, `shared`, `sql.query`
  and every other tag.
- **Jaeger JSON** (P112), what the Jaeger UI's *Download JSON* and its query
  API give: `{ data: [{ traceID, spans, processes }] }`, or one trace on its
  own. Read: `traceID`, `spanID`, the parent from the first `CHILD_OF`
  reference (else the first `FOLLOWS_FROM`), `startTime` and `duration`
  (microseconds), the process's `serviceName`, and of the `tags`
  (`{ key, type, value }`, `bool` and `int64` too) `span.kind` and the same
  keys as OTLP's; `error: true` or `otel.status_code: ERROR` is *it failed*.
  Never read: `operationName`, `logs`, `warnings`, a process's `tags` (host
  name, IP, client version) and every other tag. An export of the same
  traffic as an OTLP file gives the same observed file.
- **A browser's HAR** (P112): the Network tab's *Save all as HAR*, or what
  Playwright's `recordHar` writes for each test (P205), the record of exactly
  the calls a front end makes into its API. Each call a script made
  (`_resourceType` `xhr` or `fetch`; where the browser does not write it, a
  JSON answer, or no answer type for a method other than `GET`) is a client
  span of the front end: method, the path's shape, `response.status` (`0`
  from a browser or `-1` from Playwright, a call blocked, cancelled or left
  unanswered, is *it failed* with no status), `time` and `startedDateTime`.
  Scripts, styles, images, fonts and pages are skipped and counted, and so is
  what Playwright marks as not the page's own call to a server: a request the
  test made through its `request` API (`_apiRequestRef`), one a service
  worker made (`_serviceWorkerRef`), and one the test answered
  (`route.fulfill`, `_wasFulfilled`) or stopped (`route.abort`,
  `_wasAborted`). Playwright's `mode: 'minimal'` and `'full'` read the same,
  and so do its `content` settings: `'omit'` keeps no body, `'embed'` keeps
  them inline, `'attach'` writes each to a file beside the HAR (`_file`), or
  into the `.zip` with it, which `--shapes` reads from there and from nowhere
  else (a name that is not a plain file name is refused). The front end is `--service`, else the one service the
  map has browser calls for; with several, the file is refused with that hint.
  The URL's origin is compared with where the front end's base URLs point -
  the values its own files give `apiBaseEnv` keys, through `apiTarget`, and
  the hosts each service is reached at (its name, `services[].hosts`, what
  the project's files say) - and dropped: a match narrows the call to the
  call site with a join into that service's route, and that join is counted
  from the call alone (a HAR has no trace context, so it is never joined to a
  back end's spans). A call to this machine or to the front end's own origin
  is matched by path among the front end's calls. A call to an origin nothing
  names is a third party, listed as `external` by its host only, never its
  path; when every call is one, the summary says no base URL matched and to
  name the API's host under `services[].hosts`.

  **A HAR holds your cookies, tokens and the body of every request.**
  flowatlas copies none of it: each entry is read for those fields by key and
  nothing else of it is ever held - never `request.headers`, `cookies`,
  `queryString`, `postData`, `response.headers`, `cookies`, `content` (only its
  `mimeType`, to tell a call from a file), `redirectURL`, `serverIPAddress`,
  `connection`, `timings`, `pages`, `creator`, `browser`, `comment`, or any
  key starting `_` but `_resourceType` and Playwright's four marks above (read
  for whether they are there, never their value); the query and fragment are cut before
  a span exists, and an error names the entry and the field, never quotes the
  file. Nothing of the file is cached or written. Delete the HAR after the
  run.

**What is kept, and nothing else.** Every reader copies only what is on one
allow-list, while it walks a span's attributes, before a span exists: service
name, span kind, HTTP method, route template, the path with every value-like
segment (any digit, or a long token) masked as `:value`, messaging
destination, `Class.method`, table or collection, rpc service and method,
HTTP status, duration, the error flag, start time, trace, span and parent
ids, and on AWS the function, trigger, workflow, step, tables, the function
invoked, the SDK operation and the service a destination is spelled for, each
a deployed name; of a browser's call, the service its origin names, or a
third party's host; and of a client or producer span, the service OpenTelemetry's
`peer.service` names - a name only: an address (a port, a dotted host, an IP)
is dropped, and a value-like name is masked as `:value`. Never read: headers, cookies, query strings, bodies, statements and
queries, `enduser.*`, span names, events and exception text, status messages,
hosts, and @nestjs/observe's `u`, `rq`, `tg` and `logs`. The file says so in a
`privacy` block: the kept list, the dropped categories as fixed text, and how
many attribute keys were seen and not read — a count, never a name. What a
reader saw and did not read as a whole is counted in the summary too:
`not read: 1 node without o, c and m, 1 entry of type image`.

A masked segment still fits a declared literal the same rule masks (P213):
`/api/:value/orders` reaches `GET /api/v1/orders`, as a parameter would, so a
versioned path is matched without the version being kept; where the same
place is also a parameter (`/api/:version/orders`), both fit and the span is
counted as could be either.

A server span is matched to an entry by method and route template (the most
literal template wins); a `Class.method` to a handler or method; a messaging
destination to a channel, and to the emits or consumes edge of the span's
service; a client span to the outbound call with that method and path; and a
server span whose parent is in another service to the join from that service
into the entry. What matches nothing is listed as seen at run time, not found
in code.

A call whose `peer.service` names a service the map has none of (P146) is
counted as `peer`, by the calling service and that name, beside whatever
else the span matched: `peer gateway payments-api (6)`. The name is the
map's when it groups with one of its services the way `doctor`'s
missing-repository groups do (separators, generic words such as `api` or
`service`, and the plural taken off), so `orders-api` is `orders` and is not
counted. Nothing is matched by `peer.service`; it is evidence that a
repository the calls go to is not in the configuration, and `doctor` counts
it as such: traffic, beside the spans of a service nobody configured (P144).

**On AWS Lambda (P107).** A span an OpenTelemetry-instrumented function, or
the AWS Distro's Lambda layer, writes lands on the node the Terraform and the
state machine readers draw for it:

| The span says | It is matched to |
|---|---|
| `faas.name`, else the function's ARN in `cloud.resource_id` (an alias or a version after it cut), else `aws.lambda.invoked_arn` | the `invoke` entry of that deployed name; with `http.route` too, the route as well |
| `aws.step_functions.state_machine.arn` or a state machine's ARN in `cloud.resource_id`, on the run's span | the `workflow` entry |
| `aws.step_functions.state.name` | the step, only when that workflow has a step of that name; and the join from the step into the function its task invokes, when that function's span is under it |
| `rpc.system=aws-api`, `rpc.service=DynamoDB`, `aws.dynamodb.table_names` (a list) | each `table`, the step's query of it, and for a write the `emits` join onto `dynamodb/<table>` when its stream is read |
| `SQS`, `SNS`, `Kinesis`, `S3` sends: `aws.sqs.queue.url`, `aws.sns.topic.arn`, `aws.kinesis.stream_name`, `aws.s3.bucket`, `messaging.destination.name` | the channel as the readers spell it (`order-placed` on an SQS span is `sqs/order-placed`) and the `emits` join from the caller |
| `EventBridge` `PutEvents` (`aws.eventbridge.bus_name`, else `default`) | the bus's one channel, or the one the caller's code puts events on; with several, none, and an ambiguity row |
| `Lambda` `Invoke` (`faas.invoked_name`), `SFN` `StartExecution` | the join from the call site into the `invoke` or `workflow` entry |
| a consumer span with `messaging.system=aws_sqs`, or `faas.trigger` `pubsub` / `datasource` with no message span | the channel, the `consumes` join onto the mapping, and the join from it into the function |

Which join a call ran is settled by where it ran: the function's code read
down from its handler, or the step it is part of, so a write onto a table
from the function and one from a workflow step are told apart. A function,
workflow, step or table the map does not have is listed as `function`,
`workflow`, `state` (named `<workflow>/?`, never by a step name the map
lacks) or `table`; an SDK call of a service nothing here reads as `cloud`, by
`<service>/<method>` only. Every ARN and URL is cut to the name inside it with
the forms the deployment readers use, before a span exists, so no account id
or region reaches the file; no request parameter (a key, an item, a message
body, a workflow's input) is ever read. See `fixtures/lambda-traces`.

**A span counts once.** It is credited to a join, an entry, a method or a
table only when exactly one fits. When several do — two routes tied for its
path, two calls from the caller's service into the entry, two outbound calls
with the same method and path, two methods of one name — none of them is
credited and the span is listed under `ambiguous` with the places it could be
(at most five named, `more` counting the rest). The summary lists them as
*could be more than one place, so counted on none*. When the far side of a
call was read, the join it confirms settles which call it was.

**Timings, statuses, errors.** Each place a span was credited to keeps a
count, a histogram of durations (log buckets about 9% wide, so a p95 is within
that of the true one), the exact max, every status seen and how many failed.
A failure is the error flag or a 5xx; a 4xx is in the status mix only, since
a 404 is often the right answer. An entry or a method is timed on the span
that matched it; a join on the caller's span when one was read (it holds the
network and the far side's queue, which is what *this step is slow* means),
the callee's otherwise, and `measuredAt` says which. A span with no end time,
or one before its start, is counted without a duration; a status that is not a
number is left out. The summary names the five entries with the highest p95,
the five failing most, and the window.

**Runs add up.** Each run loads the file, adds what it read hour by hour of
span start time, and writes it back, so two runs over two files give the same
file as one run over both. A file is known by the hash of its contents, never
by its path: reading the same export again (gzipped or not) is skipped and
said. The file keeps, per entry, the three slowest and the three latest
failing requests as trees of what each span was credited to — the only place
a trace id is written, with no span or parent id — for the graph server's
`trace_for`. A format-1 or format-2 file is carried forward: its counts become
one hour at its latest time, with no timings, and the summary says it was
upgraded.

`visualise` ships the file into the page when it is there; the page shows
*seen at run time, could be more than one place* with each candidate beside
the unmatched list, and carries `p50`, `p95`, `max`, errors, statuses and the
window for the page to draw (not drawn yet). The graph server's `get_flow` and
`who_calls` show `observed: n` with `p95` and `errorRate` beside it on the rows
it counted, and `seenAmbiguous: n` on a row that a request could have been;
`hot_paths`, `slow_steps`, `trace_for` and `undeclared_failures` answer from
it (see the [MCP guide](mcp.md)). The statuses each way in answered are set
beside the failures its code declares (P106): on the page's failure chips, in
`get_flow`, `describe_for_prompt` and *Copy as prompt*, and as `doctor` rows
(see [`flowatlas doctor`](#flowatlas-doctor)). Nothing is drawn from a trace: an edge it did not
confirm keeps the confidence it was read with, and the graph and its hash
never depend on traffic.

The file is `observedFormatVersion: 3`:

```
{
  observedFormatVersion: 3, spans,
  privacy:   { kept, dropped, droppedAttributes, bodies?, samples: { kept, perEntry: 3, spansPerSample: 200 } },
  window:    { since?, from, to },
  sources:   [{ sha256, format, spans, readAt }],
  joins:     { [joinId]:    { count, lastSeen, firstSeen, p50?, p95?, max?, statuses?, errors, errorRate, measuredAt } },
  entries:   { [entryId]:   { hits, lastSeen, firstSeen, ...the same figures } },
  symbols, channels: { [nodeId]: { hits, ... } },
  unmatched: [{ service?, kind, name, count, ... }],
  ambiguous: [{ service?, kind, name, candidates, more?, count }],
  samples:   { [entryId]: { slow: [sample], failing: [sample] } },
  shapes?:   { [entryId]: { request?, responses?: { [status]: shape }, samples, lastSeen } },
  buckets:   [{ hour, spans, joins, entries, symbols, channels, unmatched, ambiguous, shapes? }]
}
```

The top level is the window rolled up, under the names version 1 used, so a
reader of version 1 or 2 finds its fields meaning the same thing; `buckets`
hold the hours it is made of. `shapes` and `privacy.bodies` (`not read` or
`read for shape only`) are there only once a run read bodies with `--shapes`
(below); a file without them is the same version. Times are milliseconds. The page and the graph
server read versions 1, 2 and 3; a file that cannot be read makes `visualise`
say so and show nothing seen at run time, and makes `observe` refuse to write
over it unless told `--reset`.

| Flag | Meaning |
|---|---|
| `--config <path>` / `--db <path>` | which graph to match against |
| `--service <name>` | service of spans the file does not name one for; for a HAR, the front end it was saved from |
| `--since <dur>` | keep only the hours inside this window of now (`2h`, `24h`, `7d`, `2w`; whole hours, `30m` is refused) and its samples; kept in the file, so later runs keep cutting the same way. `--since all` stops cutting |
| `--reset` | start the file again instead of adding to it |
| `--no-samples` | keep no sample requests and remove the ones the file holds: then it holds no trace id at all |
| `--shapes` | read the JSON bodies a HAR or a @nestjs/observe batch carries, for their shape only, and compare them with the declared types (below) |
| `--format json` | print `observed.json` (format 3) instead of the summary |
| `--diff <a> <b>` | instead of reading traces, compare two observed files (read, never written): slower, failing more, newly seen, no longer seen, as text or with `--format json` |
| `--min-count <n>` | with `--diff`, the fewest requests both files must have seen before a time or a failure share is compared (default 20) |
| `--workflow <name>` | the state machine a Step Functions execution history is of, when the file does not name it |
| `--function <name>` | the function Lambda `REPORT` lines are of, when no log group names it |
| `--access-log-keys <map>` | the keys an API Gateway access log uses, when they are not the documented ones: `route=<k>,method=<k>,path=<k>,status=<k>,latency=<k>,time=<k>` |

Each of the last three applies only to the format that needs it: given for any
other file, it is an error (`--workflow applies to sfn-history files only;
traces/a.json is otlp`), never a flag quietly unused.

#### `observe --shapes`: what traffic carried against what the code declares

The contract check compares one side's code with the other's, and both can be
wrong the same way; a body built by hand can carry fields neither declares.
With `--shapes`, and only then, `observe` reads the bodies a file carries - a
HAR's JSON `postData.text` (or the names of its form fields) and JSON
`response.content.text` (base64-decoded when `encoding` says so), or the
file Playwright's `content: 'attach'` put either in (beside the HAR, or in its
`.zip`), a @nestjs/observe snapshot's `rq.body` (the JSON text the agent
serialised; one it cut to its size limit, `bodyTruncated`, is counted and
not parsed) - and keeps their **shape**: key names,
JSON types (`string`, `number`, `boolean`, `null`, `object`, `array`, `mixed`)
and how many bodies carried each key. Each body is parsed, walked and dropped
in one function. No value is kept: not a string, a number, an enum member, a
length or a format. Without `--shapes` no reader looks at a body at all, and
the file's `privacy.bodies` says `not read`; with it, `read for shape only`.

A key that is itself a value is not kept as a name: a key with a digit, longer
than 32 characters, with an `@` inside it, a UUID or a long hex token folds,
with every other such key of its object, into an index signature of their
merged values - the rule a path segment is masked by. An object of more than
64 keys folds wholly; deeper than 6 levels, or past 200 objects in one body,
an object is kept as `object` with nothing said of it; a body over 1 MB is
skipped and counted, as is one that is not JSON. Formats with no bodies (OTLP,
Zipkin, Jaeger, the AWS exports) are said once and read as without the flag.

The shapes go on the route each exchange reached, by status for answers,
under `shapes` in `observed.json` and in each hour's bucket, so `--since` cuts
them like the counts. A route that holds shapes from the window was reached,
even when the call that carried them fit several call sites and so was
counted on none (P148): it is never *not seen in* the window, nor is its
handler, and `dead` calls it alive, seen as many times as bodies reached it;
its hits and joins stay what the spans said. `observe` then compares each route's shapes with its
code through the contracts package and the wire rules (a `Date` declared and
a string carried is not drift): the request against the route's body type,
each 2xx answer against its declared return type, or against the type the
code calling it expects back when the route declares none readable. The
summary names the routes whose traffic differs, five at most, each with its
first paths:

```
bodies read for shape only (key names and JSON types, no value): 9 exchanges placed on a route, 1 on none (no single route fits the call)
traffic differs from the code on 3 route(s):
  billing POST /invoices  2 fields: request amount, request memo
  gateway GET /orders/:param  2 fields: 200 history, 200 owner
  gateway POST /orders/:param/invoice  2 fields: request giftNote, request status
```

`flowatlas contracts` lists them field by field, with how often each was
carried; `--listen` does not take `--shapes`.

#### `observe --listen`: a receiver on this machine

Files are the default, but the shortest loop is *run the service, click
through, look*. `flowatlas observe --listen` takes what an OpenTelemetry SDK
and the @nestjs/observe agent post, on `127.0.0.1:4318`, and fills
`.flowatlas/observed.json` as requests happen: no collector, no file exporter,
no backend.

```
$ flowatlas observe --listen
listening on http://127.0.0.1:4318: OTLP/HTTP traces at http://127.0.0.1:4318/v1/traces (JSON or protobuf, gzip), @nestjs/observe batches at http://127.0.0.1:4318/applications/telemetry; metrics and logs are dropped; nothing is forwarded. Writing .flowatlas/observed.json; Ctrl-C to stop
70 spans, 3 joins, 6 unmatched since start; dropped: 1 metric post, 1 log post
^C
stopped: 70 spans, 3 joins, 6 unmatched since start; dropped: 1 metric post, 1 log post
```

Point the service's exporter at it, unchanged:

```
OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf     # or http/json; grpc is not taken
OTEL_TRACES_EXPORTER=otlp
```

and the @nestjs/observe agent's `endpoint` option, or `OBSERVE_ENDPOINT`, at
`http://127.0.0.1:4318` (it posts its gzipped batches to
`/applications/telemetry`; its `x-api-key` and `x-api-secret` headers are
never read). What it answers is what
each sender's own server answers: `200` with an empty
`ExportTraceServiceResponse` (`{}`, or no bytes for protobuf) on
`/v1/traces`, `/v1/metrics` and `/v1/logs`, `202` with no body for a batch.
Metrics and logs are read to their end and dropped unparsed, so an SDK set to
export everything does not see errors.

Every post is read as `observe` reads a file — the same readers, the same
allow-lists — inside the request: the body is inflated, decoded and read, and
only the reduced spans outlive it. A trace's spans are held together, by trace
id, until nothing was added to it for `--trace-wait`, so a server span meets
its caller's client span that came in another service's post; the buffer
holds at most 10,000 spans and 2,000 traces, and a trace pushed out early is
matched as it is and counted (`1 trace cut short`). Every `--flush` and on
Ctrl-C, what was matched is merged into the file with the merge a file run
uses (written to a temporary file and renamed, so the page and the graph
server never read half a file), so the same traffic gives the same file
either way. Each flush adds one `sources` entry, `{ format: 'listen', spans,
readAt }`, known by a hash of the bodies first read in it; a body already
read (an exporter's retry, or a file read before) is answered and not counted
again. The graph is read at start and again when `graph.db` changes.

While it runs it holds `.flowatlas/observed.lock` (its pid inside); an
`observe <files>` run at the same time waits five seconds for it, then says a
listener is running. A lock whose process is gone is taken over.

**What it will not do.** It binds `127.0.0.1` (or `::1`, `--host ::1`); any
other address needs `--allow-remote` as well and prints a warning naming it
(`--host 0.0.0.0` alone is refused). A browser page cannot use it: a request
whose `Host` is not `127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>`
is `421`, so a site that rebinds its name to this machine cannot post; a
request with an `Origin` header is `403`; `OPTIONS` is `405` and no CORS
header is ever sent; `text/plain`, the type a page may post without asking,
is `415`. A body over `--max-body` is `413` and the connection is cut —
before inflating and after, so a small gzip body cannot unpack past it.
Other paths are `404`, other methods `405`, an encoding other than gzip
`415`, and a body that does not decode `400`. Of the request's headers only
`Host`, `Content-Type`, `Content-Encoding` and `Content-Length` are read, and
whether an `Origin` is there: an exporter's credentials (an `Authorization`
or API key header) are never looked at. It forwards nothing and opens no
connection. To keep a backend as well, give the service two exporters (the
SDK's multi-span-processor setup) or run a collector with two.

| Flag | Default | Meaning |
|---|---|---|
| `--listen [port]` | `4318` | take posts instead of files (files and `--listen` are exclusive) |
| `--host <addr>` | `127.0.0.1` | the address to bind; not loopback needs `--allow-remote` |
| `--allow-remote` | off | let `--host` be an address other machines can reach |
| `--flush <dur>` | `30s` | how often the file is written (`500ms`, `30s`, `5m`) |
| `--trace-wait <dur>` | `30s` | how long a trace is held for more of its spans after its last one |
| `--max-body <size>` | `8mb` | the largest body taken, before and after gzip |
| `--quiet` | off | no line per flush |
| `--service`, `--since`, `--reset`, `--no-samples` | | as for files; `--reset` starts the file again at the first flush; with `--no-samples` a trace id lives only in the buffer, for at most `--trace-wait`, and is never written |

`--workflow`, `--function`, `--access-log-keys` and `--format` name things
about files and are refused with `--listen`. To try it without a service,
`node scripts/observe-send.mjs` (in a checkout of this repository) posts
`fixtures/multi-repo/traces` to it as JSON, protobuf, gzip and
@nestjs/observe batches.

#### AWS exports, without a collector

A Lambda project often has no OpenTelemetry collector, but it has X-Ray, the
console's execution history, access logs and a `REPORT` line per invocation.
`observe` reads four exports of them (P108), each a file the AWS CLI or the
console writes; it calls no AWS API. What each says becomes the same span
fields an OTLP span of it gives (*On AWS Lambda* above), so it lands on the
same nodes, through the same allow-list: every ARN and URL is cut to the name
inside it, and a JSON string inside a file (an X-Ray `Document`, a log
`@message`) is parsed, read field by field and dropped. A file that needs a
name it does not say is refused with the flag that gives it, never counted on
a guess. Over `fixtures/lambda-traces`, the X-Ray export of the checkout gives
every entry, join, step, table and channel its OTLP trace gives; each other
export gives the entries it can see, with the same counts.

| Export | Format name | Gives |
|---|---|---|
| X-Ray traces | `xray` | entries, joins, steps, tables, channels, samples |
| Step Functions execution history | `sfn-history` | the workflow's run, its steps, a step's direct invoke of a function, samples |
| API Gateway access log | `apigw-access-log` | the route's hits, statuses and latencies; no joins, no samples |
| Lambda `REPORT` lines | `lambda-report` | each function's runs, durations and errors; no joins, no samples |

**X-Ray traces** (`xray`).

```
aws xray get-trace-summaries --start-time <t0> --end-time <t1> --query 'TraceSummaries[].Id' --output text
aws xray batch-get-traces --trace-ids <id> <id> ... > xray.json
```

One output, an array of outputs, one per line, or a bare array of segment
documents. Read, of each segment: `id`, `trace_id`, `parent_id`, `start_time`
and `end_time`, `fault` (the error; `error`, a 4xx, is not one, its status
is), `http.request.method`, the path of `http.request.url`,
`http.response.status`, `origin`, `inferred`, `resource_arn`, and of `aws`:
`operation`, `function_arn`, `function_name`, `table_name`, `resource_names`
(DynamoDB), `queue_url`, `topic_arn`, `state_machine_arn`, `bucket_name`,
`stream_name`. `name` is read as a segment's service, a state machine's step
(its direct subsegments) and an SDK subsegment's AWS service; never a remote
call's, which is its host. An `AWS::Lambda::Function` segment is the
function's run; an `AWS::StepFunctions::StateMachine` segment the workflow's,
its subsegments the steps; an `AWS::ApiGateway::Stage` segment the route,
the stage cut off the path. A function's trigger is said by what it hangs
under: a stage, a step, an invoke, or a send or a write a mapping delivered.
The `AWS::Lambda` segment above a function's own, and subsegments that name no
call (`Invocation`, `Overhead`, a team's own), are read through, their
children hung on their parent, and counted in the summary. An inferred segment
of an AWS service is the callee's side of its call; one of a remote host is
not read. Never read: `annotations`, `metadata`, `sql`, `user`, `cause`,
`aws.request_id`, `aws.account_id`, `aws.region`, `aws.xray`,
`http.request.client_ip`, `user_agent`, `x_forwarded_for`.

**A Step Functions execution history** (`sfn-history`).

```
aws stepfunctions get-execution-history --execution-arn <arn> > run.history.json
```

The machine is named by `stateMachineArn` or `executionArn` when the output of
`aws stepfunctions describe-execution --execution-arn <arn>` is merged into
the file (`jq -s '.[0] * .[1]' describe.json history.json`), by the version or
alias ARN an `ExecutionStarted` event carries, else by `--workflow <name>`;
with none, the file is refused: `run.history.json names no state machine
(merge describe-execution's stateMachineArn into it); name it with --workflow
<name>`. The run, from `ExecutionStarted` to `ExecutionSucceeded` / `Failed` /
`TimedOut` / `Aborted`, is one span on the `workflow` entry, its trace id the
execution's name (never its ARN). Each `*StateEntered` / `*StateExited` pair,
by `name` and the chain of `previousEventId`s (so a Map state's iterations are
one span each), is a step under the step around it; a `TaskFailed`,
`LambdaFunctionFailed`, `LambdaFunctionTimedOut` or `ExecutionFailed` inside
it fails it. `LambdaFunctionScheduled.resource` is a call that invokes the
function; `TaskScheduled` is the service and operation of its `resourceType`
and `resource` only (`lambda` / `invoke` is `Lambda/Invoke`), and names no
target, since its `parameters` are not read. Never read: every `input`,
`output`, `inputDetails`, `outputDetails`, `parameters`, `cause` and `error`
text, `roleArn`, `taskToken`.

**API Gateway access logs** (`apigw-access-log`), in the JSON format the API
Gateway docs give as the example, such as
`{ "requestId":"$context.requestId", "ip":"$context.identity.sourceIp",
"requestTime":"$context.requestTime", "httpMethod":"$context.httpMethod",
"routeKey":"$context.routeKey", "status":"$context.status",
"responseLatency":"$context.responseLatency" }`:

```
aws logs filter-log-events --log-group-name <access-log-group> --start-time <t0> > access.json
```

or JSON lines, or a Logs Insights result downloaded as JSON or CSV. Read,
matched without regard to case: `routeKey` (`POST /checkout`; `ANY` takes the
request's method), else `httpMethod` + `resourcePath` (a REST API's template);
`$default` and a missing template fall back to the path of `path`; `status`;
`responseLatency`, `latency`, `integrationLatency`, the first there;
`requestTimeEpoch` or `requestTime`; `integrationStatus` of 500 or more is an
error. A team that named its keys otherwise says them with
`--access-log-keys route=rk,status=code,latency=took,time=when`. One span a
line, with no parent: entries only, never a join, and no sample. Never read:
`ip`, `sourceIp`, `userAgent`, `caller`, `user`, `identity.*`, `authorizer.*`,
`requestId`, `extendedRequestId`, `domainName`, or any key not named above.

**Lambda `REPORT` lines** (`lambda-report`), from a Logs Insights query over the
functions' log groups,

```
filter @type = "REPORT" | fields @timestamp, @message, @log, @logStream, @duration
```

exported from the console as JSON or CSV (or `aws logs get-query-results`),
or plain lines starting `REPORT RequestId:` (as `aws logs tail` prints them,
with `--function`). The function is named by the record's log group
(`/aws/lambda/<name>`, `@log` being `<account>:<group>`; the account is not
read) or its stream in a log group of the team's own, each line by its own,
else by `--function <name>`; lines none of them names refuse the file. Each
line is one run of the function: `Duration` (or `@duration`), `@timestamp`,
and an error when the line says `Status: error` or `Status: timeout`. One span
a line, with no parent, and no sample. Never read: `RequestId`, `Billed
Duration`, `Memory Size`, `Max Memory Used`, `Init Duration`, the X-Ray
`TraceId` and `SegmentId` on the line, and every line that is not a `REPORT`
line (counted: `not read: 2 lines not starting REPORT`).

---

## Checking

### `flowatlas doctor`

What could not be read, what the annotations get wrong, what has drifted, and
whether any of it has grown since the baseline, and which architecture rules
the graph breaks. Six sections over one built graph; it reads no repository's source, so two runs over one graph say the same
thing. It looks at a repository only to say whether its dependencies are
installed, and what a service with no way in looks like.

A `desync` row is a call aimed somewhere that did not land: its verb and path,
and the service or setting it was aimed at. A request for a procedure has no
verb or path of its own, so its row names the procedure and its link's protocol
instead (`rpc orders.store`, P256), with the setting its link is rooted at, and
carries `procedure` and `protocol` in `doctor.json`.

| Flag | Default | Does |
|---|---|---|
| `--section <name>` | all six | `unresolved`, `markers`, `desync`, `contracts`, `rules`, `baseline`; repeatable |
| `--service <name>` | every one | narrow every section to one repository |
| `--reason <code>` | every one | only the places of this reason, at every level it is at; repeatable, or a comma list. The sections default to `unresolved` and `desync`, the two made of rows that carry a reason. A reason neither the catalogue nor any row knows stops with exit 2 and the nearest names; `--accept` refuses it. With `--unresolved`, narrows the breakdown the same way |
| `--strict` | off | exit 1 on a broken annotation, a contract error, a rule violation at `error` the baseline does not hold, or growth past the baseline |
| `--strict-runtime` | off | exit 1 on a failure traffic answered that the code does not declare, or one it declares that no request answered (with an observed file) |
| `--accept` | off | write today's numbers as the baseline |
| `--baseline <path>` | `<config dir>/flowatlas.baseline.json` | where the accepted numbers live |
| `--no-baseline` | off | skip the growth check, so `--strict` asks only about annotations and contracts |
| `--no-contracts` | off | do not run the contract check |
| `--no-rules` | off | do not check the architecture rules |
| `--max-nodes <n>` | 6 per reason, 150 per section | most places named under one reason, and rows in each other section; what is printed (text, `github`, `sarif`, and `--format json` with its `truncated` counts) is cut, and the written `doctor.json` is always complete: every row of every reason and section, with no `truncated` field |
| `--format <name>` | `text` | `text`, `json`, `github`, `sarif` ([SARIF](#--format-sarif-findings-for-code-scanning); every place up to 5,000 unless `--max-nodes` says, a cut naming `doctor.json`) |
| `--out <dir>` | configured output | where `doctor.json` goes |
| `--unresolved` | off | instead of the report, what the reader could not follow, grouped by cause and by package |
| `--missing` | off | instead of the report, only the repositories probably missing from the project, each with every place that points at it (below); `--json` as data |
| `--scan <dir>` | none | also look for a missing repository in this directory, one level down; repeatable |
| `--top <n>` | 10, or 5 with `--missing` | with `--unresolved`: most causes, and packages per cause, to list; with `--missing`: most repositories |
| `--samples <n>` | 3 | with `--unresolved`: places listed per package under a cause |
| `--cause <code>` | every one | with `--unresolved`: only this cause, e.g. `module-not-installed` |
| `--package <name>` | every one | with `--unresolved`: only what points into this package or module |
| `--json` | off | shorthand for `--format json` |
| `--output <file>` | stdout | with `--format sarif`: write the log here and print one line about it |
| `--sarif-root <dir>` | the configuration's directory | with `--format sarif`: paths relative to this checkout ([SARIF](#--format-sarif-findings-for-code-scanning)) |
| `--sarif-level <level>` | `note` | with `--format sarif`: leave out results below `error`, `warning` or `note` |

**`--unresolved`: why the reader stopped.** The report lists rows by reason,
and a reason says what was not read - a call, a type, an injection. A row about
a step that could not be followed also records the cause the code states for it,
and the package it points into, and `--unresolved` groups every place by those:
a package that is not installed (`module-not-installed:<package>`), an import of
a path or alias that resolves to no file (`import-unresolved`), a module that
resolves and does not export the name (`re-export-missing`), a value typed `any`
by the project, by a package or by the language (`any-typed`, `language-any`),
a parameter nobody typed (`untyped-parameter`, `callback-param`), a method
picked by key (`dynamic-member`), a receiver typed by an interface or a union
(`interface-type`, `union-receiver`), a field given its function from elsewhere
(`function-field`), a call through a table of handlers some of whose elements
are not written out (`table-rows-unread`, P398: the ones written out are
followed), a value provided through a token (`untyped-di-token`), and a
receiver of a data layer named by spelling only (`data-layer-unnamed`). A row
with no finer cause counts under its own reason, so the total is always the
report's `sites`. Most places first, each cause with what to do and a few
`file:line` to open, then the packages on their own: "install this one" is a
question about a package. Accepted gaps are left out and counted apart, as in
the report. `--json` prints the same as data (`cantFollowFormatVersion: 1`;
`reasons` is the `--reason` list it was narrowed to, or `null`). With a
[question log](#the-question-log) beside the graph, each cause carries `asked`,
how many logged questions ran into its rows, and the causes asked about most
come first: the gaps people run into are the ones worth fixing first.

**The repository that is probably missing.** The commonest reason for a request
no service claims, a package nobody installed and a channel with one end is one
repository nobody added to the configuration. Each of those is read from the
graph as evidence, with the name it points at:

| Evidence | From | Name |
|---|---|---|
| a setting | an `unknown-base-url-env` row no service claims (`PAYMENTS_URL`, `paymentsApi`) | its words less `_URL`, `_HOST`, `_BASE`, `Api`, `Service`: `payments` |
| a host | a third party written in the call, or a value of such a setting, whose host is the project's own: no dot, `localhost:<port>`, a private address, `*.internal`, `*.local`, `*.svc`, `*.cluster.local`, or a name under a domain a service's `hosts` uses | its first label, a cluster's service name, or the host itself for `localhost:<port>` |
| a package | `module-not-installed:<package>`, under the scope of a configured service's own `package.json` name, that no read repository is | without its scope and its `-client`, `-sdk`, `-types` |
| a channel | `channels.noConsumers` / `noProducers`; a pattern's own channel only by its `pattern-selects-nothing` row, said "channels matching `order.*` are consumed by ... and nothing here publishes one" (a publish sent to a pattern: "are published to by ... and nobody here consumes one"), never where the pattern cannot be run (`pattern-unreadable`) or may be fed by a name not read (`pattern-may-be-fed-by-unread`) (R204); never by an end that kept its name with a part not read, a `pattern-unreadable` or `channel-dynamic` row at its place (`stock:${…}:*`), which that row says (R209) | its first segment, a pattern's as a name's (`payment.captured` → `payment`), its transport's word left off (`sqs/…`); an EventBridge event by its `source`'s last dotted word (`eventbridge/default/com.acme.payments/…` → `payments`), by its bus only when the source names nobody and the bus is not `default`, and by neither for the platform's `aws.*` sources and a partner's bus |
| a subscription | a `stream-no-writer` row (a stream a function reads that nothing configured writes to), or a `subscription-matches-nothing` row (a rule taking events by a pattern nothing published matches) | the stream as a channel is named; each `source` the pattern names, by its last dotted word (`acme.payments` → `payments`; `aws.*` sources are the platform's and name none) |
| a deployment | `invoke-target-not-found`, `route-root-not-found`, `function-handler-not-found` | the deployed name's service part, its stage word and its own last word left off |
| traffic | with an observed file beside the database: a `seen-not-in-code` blind spot (what `observe` matched to nothing) whose `service.name` no configured service has; or a `peer` blind spot, a call whose `peer.service` names a service the map lacks (P146), from any service | the service's name; for a `peer` row, each name the calls went to (a masked `:value` is none) |

A subscription is one kind for both rows, and weak alone like a channel with
one end: a stream or a rule that nothing here writes to is as often fed by
another account, a partner or the platform as by a repository nobody added. It
counts once another kind agrees or a directory fits. A declared stream that is
read and never written is said only as a subscription, not again as a channel
with one end (one fact, one kind), and an accepted row is no evidence. Both
rows stay findings; their check's *How to close it* now opens with the
`flowatlas link` line.

Traffic is one kind among the others. Alone it is weak: a proxy, a collector or
a browser writes spans under a name of its own, so it is said in the report's
head only when another kind agrees or a directory fits. The places it adds are
its blind-spot groups, one per kind, each with what it reached and the window
it was seen in. A configured service's blind spots are never evidence (a reader
missed something there; no repository is missing), and without an observed file
the groups are what the code alone says. Hosts stay unread in traffic (`observe`
keeps no host), so a call to a host nobody answers is evidence from the code
only, unless its instrumentation named the far side in `peer.service`: then
each caller is a place of that name, `gateway: called payments-api, 6 spans in
1h (peer.service)`, and the spans a service wrote itself and the calls that
named it are one kind of evidence, said in one line.

`target-route-not-found` is not evidence: its service is configured, and what is
missing is a route. Names are put together once the separators, the generic
words and a plural are taken off (`payments`, `payment`, `payments-api` are one),
ranked by how many kinds of evidence agree and then by places, and a name that
is a configured service's - its name, an alias, a host, its package - is left
out: that is a join to fix, not a repository to add. Then the directories beside
the configured repositories (their parents, one level down) and in each `--scan`
directory are matched by their `package.json` `name` (with or without scope),
their directory name, a compose service built from them in the files beside the
configuration, and the hosts their own setting files say they are reached at.
Only a candidate's manifest and the setting files at its top are read - never
its source - and a directory already configured is never offered.

The report opens its unresolved section with the likeliest few, where the
evidence is worth saying on its own (an address or a deployment nobody answers,
two kinds that agree, or a directory that fits):

```
Probably missing: a repository for "payments" — 4 kinds of evidence, 6 places
  PAYMENTS_URL is used by gateway (2 requests) and no service claims it
  @acme/payments-client is imported by orders and is not installed
  channel payment.requested is published by orders and nobody here consumes it
  events from acme.payments* are taken by jobs (1 rule) and nothing here publishes one
  stream kinesis/payments is read by jobs and nothing here writes to it
  ./payments-api looks like it (package @acme/payments-api, its directory name, a compose service built from it): flowatlas link ./payments-api
```

or "nothing next to the configured repositories looks like it; if it exists
elsewhere, `flowatlas link <path>`". The command is written for the directory
`doctor` runs in. `--missing` prints every group, with every place under each
line, or "nothing points at a repository that is not here". With traffic beside
it, the same group gains a line and its places:

```
  traffic came from payments, which no configured service is: 2 methods and 2 routes, 8 spans in 1h
    payments: 2 methods, 4 spans in 1h: ChargesController.charge, ChargesController.refund
    payments: 2 routes, 4 spans in 1h: POST /charges, POST /refunds
```

`doctor.json` holds
them all under `unresolved.missingRepos: [{ token, score, places, kinds, weak,
signals: [{ kind, name, says, places: [{ service, file, line, gapId, seen? }] }],
candidates: [{ path, name, matchedBy }] }]` (`path` relative to the
configuration; `weak` for a lone package, channel, subscription or traffic with nothing on disk);
`--format github` adds one `::notice` per group at the configuration file. A
guess, said as one: it decides no exit code, draws no edge and changes no
configuration. `flowatlas link --suggested` is the one command that acts on it.

**Every gap says how to close it.** The check a gap id names - on the page's row
menu (*Copy as prompt*, and *Copy for agent*, the same text as a task: make the
first change that fits, then `flowatlas build` and `flowatlas doctor --reason
<reason>`), and from `describe_for_prompt` - ends with *How to close it*: one
line per way that applies to its reason, from one table (`REMEDIES` in
`@flowatlas/core`): link the repository that answers it (naming the one probably
missing, when the gap is its evidence), name the setting under `baseUrlEnv` or
the host under `hosts`, an alias, `apiBaseEnv` and `apiTarget`, a pattern
(`flowatlas patterns suggest --cause <reason>`), a shape file (`shapes
--suggest`), the annotation meant for it (`@CallsService`, `@flowatlas-calls`,
`@Emits` / `@Consumes`, `@FlowEntry`), or the advice on its places; and last,
the `flowatlas accept` line that takes it. A service's blind spots of traffic
(`gap:<service>||seen-not-in-code`) are one check too: linking the repository
(by name when the service is one nobody configured), else finding what it
reached and describing it so a build draws it. On the page, the *Seen at run
time, not found in code* sheet has *Copy as prompt* and *Copy for agent* for
each service's.

**What stands in for a package nobody installed.** A clone with nothing
installed still has, one directory over, the source of the internal packages it
imports. Where a service imports a package that does not resolve, and a
configured repository - or a workspace member of one, or a directory directly
under the configuration - has a `package.json` whose `name` is that package, the
import is read from that source: its `exports`, `types`, `typings` or `main`, the
same paths under `src/` where they name a build nobody ran, then `src/index.ts`
and `index.ts`, with the package's own tsconfig `paths`. It is read for its types
alone, at the path an install would have, so nothing of the package becomes a
node of the service that imports it, and what the checker cannot resolve inside
the package is said where the package is read as a repository of its own, not
again in every service that imports it. Failing that, a shape file the project
lists under `shapes` declares the package (`declare module '<package>' { ... }`),
and failing that a reader's built-in shape. The order is fixed: installed, then
source, then shape file, then built-in shape. A call drawn through types one of
these supplied is `heuristic`, with `because: ["package-from-repo"]` or
`["shape-file"]` and `typedBy: <package>`, since what is read may not be the
version that runs. Rows say what happened: `package-from-repo` (which directory
answered; a note: nothing was missed), `package-version-differs` (a note: the
importing manifest asks for another version), `package-source-ambiguous` (two
directories carry the name, so neither is read), `shape-file-unread` (a listed
file not there, not parsed, or declaring no module) and `shape-file-unmatched`
(a note: a shape something stronger answered, or one a service's own list
names and it never imports). The three notes are at level `info`. `flowatlas shapes --suggest` says which packages
are still worth a shape file.

**Rules.** With `rules[]` in the configuration, the `rules` section lists each
violation nothing excused (`flowatlas accept rule:<name>`), marked `new` when the
baseline does not hold its key, with where it crosses and the rule's note, and
each rule a side of which names nothing (`rule-matches-nothing`). `--strict`
fails on a new one at `error` - a guessed one only with
`rulesSettings.failOnHeuristic` - and `--accept` writes every key to the
baseline's `rules` map (`baselineFormatVersion` 2; a version-1 baseline is read
as one that accepted no violation). The summary line gains `rules: errors=N
new=M`; `--format github` annotates each violation at the crossing hop, under
the directory the configuration gives its repository. A rule that fails its
schema stops the run with exit 2, naming it (`rule-invalid`). See
[`flowatlas rules`](#flowatlas-rules).

**Accepted gaps.** A gap accepted with `flowatlas accept` is left out of every
count, the text says how many accepted gaps were left out, and `doctor.json`
says the same under `unresolved.accepted`. A gap is matched the same way here,
under `--unresolved`, on the page and in the graph server: demoted first where
an annotation answers it, and on the route it is about even when the row was
read back from the database without its symbol. An `accepted.json` that cannot
be read is a warning line here and `unresolved.accepted.problem` (`path`,
`kind`: `unparseable`, `invalid`, `newer-version` or `unknown-version`,
`detail`) in the file, and nothing is left out; see `accept` below.

`--strict` on a project with no baseline yet exits 2, not 1: there is nothing to
compare against, which is a different answer from "something got worse". Write
one with `--accept`, or ask without it using `--no-baseline`.

Three graphs are refused outright, with exit 2 and without `--strict`: one that
holds no node at all, one whose build recorded that a repository could not be
read, and one a service was read into that contributed nothing to it. In all
three the questions below were asked of a project the tool did not read, and
every one of them answers "nothing wrong" — which is true of the graph and false
of the project. 2 rather than 1 because the check could not be run, which is what
2 has always meant here; without `--strict` because a run without the flag still
answers a question, and "healthy" is not an answer anybody asked of an unread
graph. `--accept` refuses such a run for the same reason.

A fourth is refused the same way: a service most of whose ways in have no
handler that was read — the second of the two numbers `build` prints under
`ways in`, compared service by service. Each of those is a
`route-handler-unread` row, and a few of them are an ordinary, reportable limit:
a handler a helper builds that the reader cannot follow. They stay rows, a
baseline may accept them, and `doctor` prints the two numbers above them so the
size of the gap is in front of whoever reads it. Past half, what changes is not
how much is missing but what the check can see. The growth check sees a change
only when it adds a row, and a change inside a body nobody read never does — so
for that service the gate is blind rather than lax, and a baseline accepted over
it would be accepting the blindness. Decided per service, so a service read end
to end cannot carry a hollow one past the check by outnumbering it; `--service`
narrows the question the way it narrows every other.

**A server with no way in at all is said first.** A service a server reader read
— it holds code — with no route, handler, subscriber or screen in the graph is
one nothing reaches, so no flow starts there. That is usually a stack nothing
reads under a type set by hand, and it is the first line of the report and the
first sentence of the verdict, with what the repository looks like: a
deployment written for a tool nothing reads (SST, Architect), a framework
nothing reads, a framework that *is* read under another type, or a library:

```
api: no way in was found — its functions are declared for the Serverless Framework, which nothing here reads yet. Its code was read and nothing in this graph reaches it, so no flow starts there; its dependencies are not installed either, and installing them would not give it one.
```

It comes before anything about dependencies, and such a service is not named in
the sentence about them, because installing them would not give it a way in.
It decides no exit code: its bodies were read, so a change inside one still adds
a row the growth check can see, and a library typed as a server is a
configuration somebody may mean. `doctor.json` carries the same list under
`unresolved.withoutWaysIn`, and `--format github` makes each a `::warning` on the
line of `flowatlas.config.json` that names the service. A service declared by a
document is never named: none of its code was read, and a document that declares
no way in describes a service nothing here enters.

**Failures seen at run time (P106).** With an observed file beside the
database (`flowatlas observe`), doctor sets the statuses each way in answered
beside the failures its code declares, and adds two kinds of row, both at
`info`: `failure-seen-undeclared` (a finding), one per way in and status from
400 up that no failure declares, at the handler, saying how many of its
requests answered it over which window, with `expected: <why>` where the
framework answers it anyway; and `failure-declared-unseen` (a note), one per
declared failure no request answered in the window, at the throw, said only of
a way in hit at least 20 times. They are asked at doctor time and never stored
in the graph; being `info`, they move neither the exit code nor the baseline.
Traffic differs per environment and per week, and a build should not fail
because nobody hit a 409 on Sunday; `--strict-runtime` is there for a team that
wants it, and exits 1 on any of these rows but an expected status. `flowatlas
accept` takes one like any other row.

**What traffic reached and no reader drew (P110).** Beside the same file,
every span `observe` matched to nothing becomes a blind spot: one
`seen-not-in-code` row per service and kind (`http`, `client`, `messaging`,
`code`, `db`, `rpc`, `function`, `workflow`, `state`, `table`, `cloud`, `join`),
not per span, at `info`, with no file, saying how many places and spans over
which window and the names the trace kept (`traffic in billing reached 1 route
no reader drew, 1 span in 2h: GET /healthz (1)`). A route registered at run
time, a service not in the configuration, or a reader gap; nothing is drawn
from one. It is a gap, so `doctor --unresolved` lists the same rows under the
cause `seen-not-in-code`, each group with the call that looks for it in the map
(`find_symbol` for a method, `list_entries` for a route, `search` for the rest):

```
  seen-not-in-code: 6 places  3 services
    billing http: 1 span, last 2025-10-16T07:33:33.000Z: GET /healthz (1)
      next: list_entries({service: "billing"})
```

`join` is a send, an invoke or a start the map has the target of, from code the
map has, along a join it does not draw (`invoke print-label`).

**Best guesses confirmed by traffic (P110).** A `heuristic` join the window
went through at least once is counted apart from the best guesses, on its own
line (`1 of 4 best guesses confirmed by traffic in 2h`, narrowed by `--service`
to the guesses that service's code makes), and the row that explains the guess
(`base-url-from-name`, `base-url-from-files`, `route-mount-assumed-empty`,
`route-api-guessed`, `workflow-named-by-file`, `environment-from-files`, `channel-from-grant`, at the
call the join leaves from) is left out while traffic confirms it; `doctor.json`
says the counts under `traffic` (`{ window, bestGuesses, confirmed, withdrawn
}`). The edge keeps its confidence: the graph on disk never depends on traffic,
and a run without the file gives the static answer again.

The exit code is decided by the first of these that applies: a graph that cannot
be reported on, a baseline that cannot be read, or `--strict` with no baseline
(2); `--strict` and a check that found something, or `--strict-runtime` and a
failure row from traffic (1); otherwise 0.

Every unresolved row is read at one of three levels, and only the first two say
the graph is missing something:

| Level | What it means | Counted in the total |
|---|---|---|
| `action` | a setting, an annotation or a registration would close it | yes, and `--strict` compares it |
| `info` | an edge is there and static reading cannot see it | no; reported beside the total |
| `nothing` | no edge exists to draw — a template binding that assigns to a field has no method behind it | no; reported on its own line |

Level is how much a row matters; its kind is what it is about, and the two are
independent. Only a gap is counted as missed:

| Kind | What it is | Counted as |
|---|---|---|
| gap | the reader could not follow something (`call-dynamic-receiver`, `type-unresolved`, `unknown-base-url-env`) | `missed`, at `action` or `info`; `nothing` at `nothing` |
| note | how a join or a reading was made, with nothing missed (`base-url-from-files`, `package-from-repo`, `route-checked-in-body`) | `notes` |
| finding | something about the code (`query-in-loop`, `route-unguarded`, `route-shadowed`) | `findings`, and on a line of its own |

The heading says the build line's figures after the one `--strict` compares,
and findings get their own line naming what each is:

```
unresolved: 26 to act on · missed: 28 · notes: 0 · findings: 3
  5 missed places static reading cannot see, folded into 5 rows
  3 findings: 3 routes with no guard
```

A group of notes or findings is marked `(note)` or `(finding)` instead of
`(info)`, and `doctor.json` carries `unresolved.notes`, `unresolved.findings`
and a `kind` on every group. `unresolved.info` and `unresolved.nothing` count
gap rows only. The file is `doctorFormatVersion: 2`: version 2 gave a row the
level `nothing` and `unresolved` a count of the places at it, and took those
out of `rows` and `sites`. The baseline is untouched by kinds: its `total` and keys still
count every actionable row, findings included (`route-unguarded` where a guard is
expected), so a baseline accepted before kinds existed gives the same verdict
after. `build` says the same thing in its last line: what was missed, the notes,
the findings, then the places where nothing joins, never added together.

A row an annotation has already answered is `info`, not `action`. An address
built at run time that `@CallsService` or `@flowatlas-calls` already names is a
record of what could not be read rather than work left to do, and counting it
among the things to act on left a row in the baseline that nothing anybody
writes could ever clear. Acting on every `action` row a run reports takes the
number to zero.

What counts as answered is the shape the graph takes once the annotation
worked, and the shapes differ. `@CallsService` draws one edge out of the method
it is written on. `@Emits` draws two — the method reaches a producer, and the
producer reaches the channel. `@flowatlas-calls` repairs nothing: it adds a
second request beside the one that could not be read, so a browser row is
answered only where the annotations on that method are at least as many as its
unreadable requests. Two unreadable requests and one annotation keep both rows
and say why, because silencing both would hide a real gap behind an annotation
that was never about it. An annotation that reached no route answers nothing at
all.

A group of rows is headed by a sentence true of every member of it: the
members' own where they all say one thing, and otherwise the kind's, written
once. A member's own sentence sits under that member, marked `↳`. Groups are
keyed by reason *and* level, so a group's level is every member's rather than
its loudest member's.

A row is keyed in the baseline by what it names: the node it is recorded
against where it is about one, and the source text otherwise. It is shown in
words a reader finds at its place: where it names a node, by its message -
`OrdersService.tally -> this.config.get('SWEEP_CHANNEL')`, not
`producer:orders#src/orders/orders.service.ts:71:5` - and the id is in
`doctor.json` and in the key. A key is
service, file, that name and the reason; it carries no line of its own, and only
the total decides `--strict`, so a key that moves is named under `new` and
`gone` and fails nothing. A row about a publish or a start whose name could not
be read names the producer drawn for the call, whose id is its place in the file;
a baseline accepted before that release lists those rows under the
`method -> expression` they were named by, and `--accept` writes them again.

Where another version of flowatlas accepted the baseline and there are new rows,
a line beside them says so, since they may be what this version reads and that one
did not, in code nobody changed (R242). It names both versions and the command that
accepts them once somebody has looked; the exit code is what it was. In
`doctor.json` it is `baseline.otherVersion`, in `--format github` a notice.

Where a repository was read without its dependencies, the report opens with the
one sentence that says so, described under [`build`](#flowatlas-build-dir),
rather than leaving the reader to infer it from a pile of `type-unresolved` rows.

#### The reasons a row can carry

Every row names what could not be read, where, and why. The reason is the word
to search for, and the word `doctor.ignoreReasons` takes, so it is configuration
surface: a renamed reason keeps its old spelling working there. `document-age`
was `openapi-document-age`, and both are recognised. `pnpm invariants` fails if
any reader writes a reason `doctor` does not know. By what they are about:

| About | Reasons |
|---|---|
| A graph or a service that could not be read | `service-read-nothing`, `file-not-parsed`, `duplicate-node-id`, `test-directory-skipped` (info), `submodule-read-apart` (info), `outside-code-unread` (info, asked when `doctor` runs: code of the repository a service imports that no manifest makes part of it, so its routes and calls are not read), `shared-package-unlisted` (info, asked when `doctor` runs: a local package whose types a service takes and `sharedPackages` does not list, so their fields are not read), `submodule-not-checked-out` (a part of the service is in a git submodule whose files are not here), `tsconfig-not-read-above-root`, `tsconfig-extends-installed-above`, `tsconfig-read-above-root` (info), `edge-end-missing` (a reader drew an edge to a node it never wrote: a defect of flowatlas, the edge left out), `checkout-moved` (a repository is on another commit than the graph was built from), `files-unread` (a service holds source files added since the build, which the graph never read), `checkout-behind` (a checkout is behind its upstream branch as of the last fetch), `edit-index-unwritten` (the edit hook's `edits.json` could not be written) |
| A package that is not installed, read in its place | `package-from-repo` (nothing), `package-version-differs` (info), `package-source-ambiguous`, `shape-file-unread`, `shape-file-unmatched` (nothing) |
| The project's own extraction patterns | `pattern-file-unread`, `pattern-not-expressible` (a rule refused, the part named), `pattern-ambiguous` (two rules on one call, neither read), `pattern-shadowed` (info: a written description reads the call), `pattern-unmatched` (info: a rule nothing matches) |
| The configuration | `base-url-at-unmatched` (info: an entry of `baseUrlAt` no request with an unread address is at) |
| Types | `type-unresolved`, `model-alias-unread`, `type-generic-uninstantiated`, `type-depth-exceeded`, `di-type-unresolved`, `decorator-arg-dynamic`, `type-missing`, `type-kind-unsupported`, `type-unread` |
| Injection and calls | `di-token-unknown`, `di-token-ambiguous`, `inject-token-unresolved`, `call-dynamic-receiver`, `call-module-ref`, `call-through-token`, `global-wrapper-dynamic` |
| NestJS applications | `bootstrap-not-found`, `application-root-unread`, `shared-ways-in-unplaced`, `module-controllers-unread`, `module-providers-unread`, `module-import-dynamic`, `module-import-not-installed`, `middleware-route-dynamic`, `fails-filter-unread`, `fails-interceptor-unread` |
| Routes and their addresses | `route-path-dynamic`, `route-mount-unread`, `route-registry-unread`, `route-file-not-served`, `route-claimed-twice`, `route-module-not-found`, `route-verb-unread`, `route-handler-unread`, `route-handler-anonymous`, `server-action-unread`, `middleware-matcher-unread`, `mcp-name-dynamic` (P270), `route-shadowed-by-earlier` (finding: a route a parameter route registered before it in the same router always answers first), `route-order-unread` (info: two routes of a router trying routes in order whose order was not read, P385), `ambiguous-handler` (two controllers declare one method and path), `fs-route-handler-not-read` (a file route whose default export is not a handler written in place), `framework-feature-off` (code for a feature the framework builds only behind a flag the configuration leaves off) |
| A described framework that matched nothing | `entry-http-description-inactive`, `entry-http-types-unmatched`, `entry-http-routes-unmatched`, `entry-http-routes-unplaced`, `entry-procedures-description-inactive` |
| Procedures | `procedure-router-unread`, `procedure-key-dynamic`, `procedure-branch-unread`, `procedure-trees-unmatched`, `procedure-members-unmatched`, `procedure-path-dynamic`, `procedure-not-found`, `procedure-ambiguous`, `procedure-call-mismatch`, `procedure-link-dynamic`, `procedure-link-socket` (info), `procedure-link-unserved`, `procedure-prefix-unread`, `procedure-contract-unread`, `procedure-unmounted` (info, P270) |
| Comparing what one end sends with what the other reads (`contracts`) | `no-type-on-sender`, `no-type-on-receiver`, `message-undeclared`, `message-unparsed`, `body-already-serialised`, `handler-unread`, `sender-forwards` (nothing to change), `delivered-onward` (nothing to change: compared where it is handed on), `envelope-unread`, `delivery-target-unread`, `procedure-input-by-name`, `procedure-input-not-at-call`, `procedure-input-undeclared`, `procedure-input-unread`, `procedure-output-inferred` (nothing to compare: the compiler holds both ends to one type) |
| gRPC services and calls (P274) | `grpc-service-unread` (a service registered, or a client made, that cannot be named), `grpc-contract-unread` (info: a service no `.proto` file of the repository declares, its methods named as written), `grpc-method-unserved` (a method a contract declares that nothing configured implements), `grpc-package-service` (info: a service a package implements whose contract is not known, its methods not drawn), `grpc-method-unimplemented` (info finding: a method the contract declares that the server registering the service does not implement), `grpc-method-undeclared` (info finding: a member a server implements for a service that its contract does not declare), `grpc-field-undeclared` (info finding: a field a handler reads off its request that the message does not declare under the loader's names, P297) |
| Requests between services and from a browser | `dynamic-http-url`, `unknown-base-url-env`, `service-binding-unknown`, `target-route-not-found`, `ambiguous-route`, `ambiguous-route-application`, `ambiguous-route-api`, `route-api-guessed`, `base-url-from-files`, `base-url-from-name`, `ambiguous-route-target`, `route-wildcard-only`, `route-mount-assumed-empty`, `api-path-dynamic`, `api-method-dynamic`, `api-base-unknown`, `api-base-override-unread`, `api-client-unread`, `api-client-base-unread`, `api-client-global-undeclared` (a client's browser global called with nothing declaring it, P323) |
| GraphQL | `graphql-document-dynamic`, `graphql-document-not-parsed`, `graphql-fragment-not-read`, `graphql-client-unread`, `graphql-endpoint-unread`, `graphql-field-no-resolver`, `graphql-field-resolved-twice`, `graphql-federation-not-read`, `graphql-subgraph-not-joined`, `graphql-supergraph-drift`, `graphql-composition-conflict`, `graphql-shareable-choice` (each owner drawn, heuristic), `graphql-entity-type-unsaid`, `graphql-context-not-reached`, `graphql-auth-not-checked`, `graphql-requires-auth-not-carried` |
| Ports, proxies and the network a request goes over | `local-port-shared` (two services or more heard at the port a request on this machine names, none of them chosen), `listen-port-unread` (info: a server's port read from defaults a module loads by a path decided at run time, P315), `listen-port-guessed` (info: a port kept only as a guess - the value from before a write not read, or a framework default an environment file it does not load would move, P321), `published-port-unheard` (info), `server-start-unread` (info: a program of the project's own a script starts with a port - a package's `bin`, a path - whose file a build writes and is not in the repository, P343), `container-image-unread` (info: a container's image whose Dockerfile is not read - pulled, built by nothing the project holds, from a Dockerfile not found, or named by a template value a chart's values do not settle - where the setting the code reads its port from hangs on it, P331, P337), `network-port-unreachable`, `proxy-rule-unread`, `proxy-chain-unfollowed`, `proxied-to-third-party` (info), `server-request-without-origin`, `address-port-without-colon` (a number written straight after a host with no colon, read as spelled - `localhost4600` - and no port; info after a name that may end in digits, P324) |
| Where a service is started and reached: compose files, Makefiles, cluster manifests | `compose-service-unread`, `make-conditional-unsettled`, `run-mode-unsettled`, `manifest-unread`, `manifest-overlay-unchosen`, `release-need-undefined` |
| The gate in front of a route | `route-unguarded`, `route-unguarded-among-guarded` (finding: the one open write among guarded ones, P401), `route-guard-skipped`, `route-checked-in-body` (info), `route-public-declared` (info), `marker-reason-missing` (info), `route-shadowed` |
| What a framework's build would have written (P240) | `aliases-from-convention` (info), `aliases-from-config` (info), `implicit-imports-from-convention` (info), `implicit-import-ambiguous`, `framework-layer-unread`, `framework-setting-dynamic` |
| The layers a framework builds an application from (P243) | `framework-layer-read` (info), `framework-layer-overridden` (info), `implicit-import-overridden` (info), `framework-layer-alias` |
| What a framework still decides when it builds (P251) | `framework-module-skipped` (info, P255), `framework-module-read` (info), `framework-module-installed` (info), `framework-environment-differs` (info), `framework-module-unread`, `plugin-not-enabled` (info: a Strapi plugin's server no key of `config/plugins` enables, P335) |
| Components, layouts and route middleware by name (P255) | `component-unresolved` (info), `layout-unresolved`, `route-middleware-unresolved` |
| Screens and templates | `route-config-unread`, `route-entries-unread` (info: entries of a list a route is written over that are not read, P320), `route-loader-unread`, `route-link-dynamic`, `route-screen-unread`, `route-target-unresolved`, `handler-not-found`, `handler-not-a-method`, `template-not-found`, `template-not-parsed`, `navigation-unresolved`, `navigation-external` (info), `navigation-locale-prefixed` (info, P291), `template-handler-not-found` (a binding naming a function the component neither declares nor imports) |
| The data layer | `unknown-db-package`, `db-receiver-name-only`, `db-layer-unread`, `db-handover-unstated`, `db-package-unread`, `db-call-at-module-level`, `dynamic-table-name`, `sql-parse-failed`, `unknown-db-operation`, `dynamic-cache-key`, `query-in-loop` (a query, request or publish run once per item of a loop), `store-shared` (two services write one store) |
| Channels | `channel-dynamic`, `channel-const-unresolved`, `channel-from-config`, `channel-from-environment`, `consumer-handler-unresolved`, `subscription-unread` (a subscription a broker description matches, written where no body is read: a class nothing names, a method of an object no walk names; R191, R198, R207), `bus-instance-unread` (an emitter a class makes and hands out, or sets to something else too, read as the service's bus; R203), `description-redundant` (info: a `broker.custom` entry matching calls a reader built in reads already, read once by that reader; R203), `receiver-handed-back` (info, a note: calls read on values a client handed back, by the package the source names, with it not installed; one per package and service; R206), `receiver-type-stated` (info, a note: calls read on receivers whose declaration names a class of a package not installed, where that reading is new - a browser's socket, a library's listener; one per package and service; R210), `receiver-class-not-stated` (a call only a description needing the exact class reads, on a value a client handed back with the package not installed; R206), `payload-type-unknown`, `channel-ends-apart` (info, a note: one name on two transports, or a key and a queue no binding joins, between which no path is drawn; one per channel, R254), `channel-ends-unsure` (info, a note: two such ends that something not read may join, kept joined as a guess, with what was not read; one per channel, R254), `broker-library-unread` (info: a Python service asks for a library that sends tasks and is not read; one per service, P440), `stream-relay-unread` (info: a route streaming server-sent events relays no channel that was read, P359), `stream-handler-unread` (info: the screen function a stream's frames arrive at was not found, P359), `message-type-unread` (info, P358: the type of a message at a send, or a consumer's choice on it, not read), `message-type-differs` (info, P369: a handler's parameter typed for one type of message, called under a choice of another; the caller's choice is drawn), `channel-without-consumer`, `channel-without-producer` (see `dead --kind channels`) |
| Types of message on a channel | `message-type-unselected` (P358): a type published on a channel whose consumers choose by type, none choosing it |
| Starting a workflow or a function by its deployed name | `start-from-environment`, `start-name-unread`, `starter-undescribed` |
| Settings | `dynamic-config-key` |
| Bots and handler tables | `bot-handlers-not-found`, `bot-button-unplaced` (info, P388: a button built outside any function the reading draws, its callback data not held against the handlers), `dynamic-bot-trigger`, `entry-registry-unconfigured`, `registry-key-dynamic`, `registry-handler-anonymous`, `orphan-scene-decorator`, `orphan-update-decorator`, `wizard-step-conflict` |
| Annotations | `marker-route-not-found`, `marker-service-unknown`, `marker-unknown-arg`, `marker-arg-not-a-name`, `marker-names-nothing` |
| Declared services | `document-age` |
| Functions and routes declared in Terraform | `function-name-unread`, `function-name-disputed`, `function-repeated-unread`, `function-handler-unread`, `function-handler-not-found`, `function-handler-ambiguous`, `function-source-unread`, `function-runtime-unread` (info), `function-image-unread` (info), `route-path-unread`, `route-target-unread`, `route-base-path-unread`, `api-body-unread`, `deployment-unread` (info) |
| Terraform files and modules | `infra-file-unparsed`, `infra-module-missing`, `infra-module-undescribed` (info unless its inputs name a handler, a function or a route), `infra-module-description-invalid` |
| Joining a deployment across repositories | `route-root-not-found`, `route-root-ambiguous`, `invoke-target-not-found`, `invoke-target-ambiguous` |
| Values shared between deployments, and what a deployment program declares | `export-not-found`, `export-ambiguous`, `export-mismatched`, `deployed-name-from-parameter`, `deployed-name-generated`, `parameter-file-ambiguous`, `nested-deployment-unread`, `deployment-app-unread`, `deployment-plugin-unread`, `deployment-copy-not-read` (a copy a packaging step wrote, read once), `construct-conditional`, `construct-repeated-unread`, `construct-unreached`, `layer-not-followed` |
| Workflows written as state machines | `workflow-definition-unreadable`, `workflow-definition-invalid`, `workflow-definition-not-loaded`, `workflow-name-unread`, `workflow-named-by-file` (info), `workflow-name-duplicate`, `workflow-target-dynamic` (info), `workflow-template-unbound`, `workflow-target-unreadable`, `reference-not-found`, `reference-ambiguous` |
| Subscribers declared in Terraform | `subscription-source-unread`, `subscription-target-unread` (info for a target of a kind nothing follows), `subscription-forward-unread` (info), `event-pattern-unread`, `subscription-matches-nothing` (info), `bucket-notification-unread`, `stream-filter-not-matched` (info), `stream-no-writer` (info), `invoker-not-read` (info), `iot-action-not-read` (info) |
| Writes to a bucket | `s3-write-matches-nothing` (info): a write none of the bucket's notifications takes |
| Jobs on a queue | `job-no-handler` (info, P271): a job added under a name no handler of its queue takes, where every handler names the job it takes |
| Deployment settings against the code (P389) | `batch-failures-unreported`, `batch-failures-ignored`, `queue-visibility-short`, `queue-redrive-missing`, `queue-receives-few`, `workflow-task-untimed`, `workflow-callback-no-heartbeat` (info), `workflow-function-unretried` (info where a Catch takes the errors): findings; `deployment-setting-unread` (info, a note): a check not made, and why |
| Values a deployment gives the code | `environment-not-set`, `environment-value-unread`, `environment-from-files`, `channel-from-grant` (info; P272) |
| Architecture rules (`flowatlas rules`, the `rules` section) | `rule-matches-nothing` (a side of a rule names nothing; never a pass), `rule-invalid` (a rule fails its schema; the configuration is refused), `rule-over-partial-read` (a note: the rule names a service read in part) |
| What traffic did (`observe`) | `failure-seen-undeclared` (a status real traffic got that no failure read off the code says), `failure-declared-unseen` (one the code declares that no request answered), `seen-not-in-code` (traffic reached something no reader drew) |

Three of these are worth knowing before they are met, because each is the
tool declining to guess:

- **`route-mount-unread`** is a route whose own path was read and whose
  application is mounted somewhere this could not read. `route-path-dynamic`
  means only that the route's own path is computed. A configuration that silenced
  the first under the second's name shows it again, on purpose: they are
  different facts.
- **`ambiguous-route-application`** is two applications in one service serving
  the same address. Which one a request from outside reaches is decided by how
  they are deployed, so both are named and neither is chosen. A request written
  *inside* one of them asks its own application, and is joined there.
- **`route-mount-assumed-empty`** is the one join made on an assumption, and it
  says so. A route whose address begins with a part read from settings is never
  joined, because a hole may stand for anything — unless every environment file
  the service commits leaves those settings empty. Then the part is taken as
  empty, the join is drawn at `heuristic` with `mountAssumedEmpty` on the edge,
  and this row, at `info`, names the settings. One committed file that sets them
  is enough to refuse it, and so is a service that commits no environment file at
  all (`fixtures/nest-mount-empty`, `fixtures/nest-mount-set`,
  `fixtures/nest-context-path`).

### `flowatlas rules`

Checks the architecture rules the configuration writes down - who may call,
write, publish to or consume what, by service, tag, table and channel - over
the joined graph, and says which edges break them. A rule is about the edges
between repositories that a single repository's import graph never holds: a
browser requesting a route of another repository, a service writing a table
another owns, a handler consuming a channel. Nothing is read from source; a
violation is only drawn along an edge the graph holds.

| Flag | Default | Does |
|---|---|---|
| `--format <name>` | `text` | `text`, `json`, `markdown`, `github` (an annotation per violation at the crossing hop) or `sarif` ([SARIF](#--format-sarif-findings-for-code-scanning)) |
| `--rule <name>` | every rule | only this rule; repeatable |
| `--service <name>` | every service | only violations this service is on either end of |
| `--fail-on <level>` | `none` | exit 1 on a violation, or a rule that could not be checked, at this level or worse: `none`, `error`, `warning` |
| `--max-nodes <n>` | `150` | most violations to print; the file is always complete |
| `--out <dir>` | the configured output | where to write `rules.json` |
| `--list` | off | print the configured rules with how many nodes each side selects |
| `--output <file>` | stdout | with `--format sarif`: write the log here and print one line about it |
| `--sarif-root <dir>` | the configuration's directory | with `--format sarif`: paths relative to this checkout ([SARIF](#--format-sarif-findings-for-code-scanning)) |
| `--sarif-level <level>` | `note` | with `--format sarif`: leave out results below `error`, `warning` or `note` |

Every run writes the whole report to `<output>/rules.json`
(`rulesFormatVersion: 1`): each rule with its status (`held`, `broken`,
`unchecked`) and how many nodes each side selected, every violation, the
excused ones, the rules that could not be checked and the notes. A violation
carries the rule, the two ends (`from`, `to`, by node id, and their services),
the path (each hop's edge type and `confidence`), `at` - the file and line of
the near end of the hop that crossed, where a fix goes - the weakest confidence
on the path and `heuristic` when that is a guess. Exit `0` means nothing at or
above `--fail-on`; `1` means something was; `2` means it could not run (no
graph, no rules configured, a rule that fails its schema).

A violation along a guessed edge is shown at its rule's severity and marked a
guess; it fails a run only with `rulesSettings.failOnHeuristic: true`. A rule
a side of which names a service, tag, table, channel or route the graph does
not hold is never a pass: it is listed as not checked, with
`rule-matches-nothing` and the nearest names, and fails at its severity. A rule
naming a service the build read in part says so on each answer
(`rule-over-partial-read`). The rules themselves are written under
[`rules`](#rules) in the configuration.

### `flowatlas shapes --suggest`

Which missing packages to describe in a shape file, and what of each the project
uses (P78). The packages are the `module-not-installed` part of what the reader
could not follow (`doctor --unresolved`), most places first; for each, the names
the services import from it, whether each is constructed, called or written as a
type, and the members read off it, off what it constructs and off whatever is
declared with it as its type. Those come from the repositories' files read as
syntax and kept as names: no other text of anybody's code is in the answer.

| Flag | Default | Means |
|---|---|---|
| `--suggest` | off | list the packages; without it, only the shape files the configuration lists and what each declares |
| `--top <n>` | 10 | most packages to list |
| `--service <name>` | every one | only the places of one service |
| `--package <name>` | every one | only this package |
| `--members <n>` | 12 | most names listed per package |
| `--out <dir>` | none | write a starter `.d.ts` per package listed into this directory |
| `--force` | off | with `--out`: write over a file that is there already |
| `--json` | off | the same as data (`shapesSuggestFormatVersion: 1`) |
| `--config`, `--db` | found | as for every reading command |

A package the configuration would already read in its place once rebuilt - its
source in a repository read here, or a listed shape file - is marked as covered.
The runtime's own declarations (`@types/node`) are not listed: install them.

`--out` writes one file per uncovered package, named after it
(`@acme/feature-flags` is `acme-feature-flags.d.ts`): a `declare module` block
per module specifier used, each export declared as the project uses it - a class
with the members read off it, a function, a value, a type, each with as many
type parameters as the project writes it with - and every type `any`,
with an index signature so a member it does not list is still there. Refine the
`any`s and list the directory under `shapes`; a call through a member still
typed `any` is then counted as `any-typed:<package>` rather than
`module-not-installed`. A file that is already there is kept (`--force` writes
over it), and a directory inside a repository the configuration reads is
refused: shape files are the project's, kept beside the configuration.

### `flowatlas patterns test | explain | suggest`

The author's side of the project's own extraction patterns (P121; the file
format is under [Your own extraction patterns](#your-own-extraction-patterns)).
All three read only, except `suggest --out`.

**`flowatlas patterns test [files...]`** runs every rule's `tests` - of the
files named, or of every file the configuration lists - by the reader the build
runs, in memory: each test's code is put in a file of its own, the names it
uses and does not declare are declared `any`, the receiver the rule is about is
given a stub of the rule's `receiverType` (so the reader's own type check is
what passes or fails), and a function the rule imports from `on.module` is
imported from it. Then the reader reads that file with the rule compiled into
its configuration, exactly as a build would. Per test it prints pass or fail,
what was drawn (`producer on channel:book.added`, `http_out POST /stock/reserve`),
the rows the code left and what each hole caught. Exit 0 when every test
passes, 1 when one fails, 2 when a rule or a file cannot be read.

| Flag | Default | Means |
|---|---|---|
| `--sample <file>` | none | run the rules over a file of code instead, and list every match |
| `--service <name>` | none | type the code against that service's own program: the test is read beside a file of the service that names the rule's type |
| `--rule <id>` | every rule | only this rule |
| `--show-descriptor` | off | print what each rule compiles to, as it would be written under `adapters` in `flowatlas.config.json`, for a team that prefers one file |
| `--json` | off | the same as data (`patternsTestFormatVersion: 1`); each rule's `descriptor` is always there |
| `--config` | found | the configuration whose pattern files are tested, and whose written descriptions a rule is read beside |

**`flowatlas patterns explain <place>`** holds every rule a service reads
against each call written at a place - `<service>/<file>:<line>`, `<file>:<line>`
with `--service`, or a gap id from `search` (`gap:<service>|<file>|<reason>`,
every place of that row) - part by part: the method's name, the receiver's type
(the checker's, or what the source states), each argument, each key, each
literal. A rule that fits says so; one that does not names the first part that
did not fit (`stops at receiver type: OtherBus`). A rule that does not compile
is listed as not tried, with why. `--json` gives `patternsExplainFormatVersion: 1`.

**`flowatlas patterns suggest`** reads the built graph's Can't follow places
under `call-dynamic-receiver`, `channel-dynamic`, `db-receiver-name-only`,
`api-client-unread` and `global-wrapper-dynamic`, opens each call, groups them
by the receiver's type and the method (or the function), counts every call of
the same method on the same type in the service, and writes a starter rule for
each group of at least `--min-sites`: the kind guessed from the names, a pattern
written from the first call's own shape, the fields it can place (`channel:
$TOPIC`), `TODO` where it cannot tell, and two tests from the first calls with
what the starter makes of them. Nothing a suggestion writes is read until it is
listed under `patterns`.

| Flag | Default | Means |
|---|---|---|
| `--min-sites <n>` | 3 | fewest calls a starter is written for |
| `--cause <cause>` | every one | only places of this reason or cause |
| `--service <name>` | every one | only the places of one service |
| `--out <dir>` | none | write each starter to `<dir>/<id>.yml`; a directory inside a repository the configuration reads is refused |
| `--force` | off | with `--out`: write over a file that is there already |
| `--json` | off | the same as data (`patternsSuggestFormatVersion: 1`) |
| `--config`, `--db` | found | as for every reading command |

`doctor --unresolved` names `flowatlas patterns suggest --cause <cause>` under
every cause whose rows are of those reasons.

### `flowatlas accept [reason-or-id]`

Accepts a gap somebody has looked at and decided to live with, so `doctor`, the
page and the graph server show only new ones. It writes `accepted.json` beside
`graph.db`.

```sh
flowatlas accept channel-dynamic --service billing --note 'one channel per tenant'
flowatlas accept 'gap:billing|src/events.ts|channel-dynamic'
flowatlas accept --list
flowatlas accept channel-dynamic --service billing --remove
```

| Flag | Default | Does |
|---|---|---|
| `--config <path>` / `--db <path>` | found from the working directory | which graph to accept against |
| `--service <name>` | every one | accept the reason only in this service |
| `--file <path>` | every file | only in this repository-relative file, or every file a glob names (`src/public/**`; see *Globs* below) |
| `--path <pattern>` | none | a route finding on every route a pattern names: `GET /api/public/*`, or `/api/public/*` for every method |
| `--note <text>` | none | why; required for a rule (`--path` or a file glob) |
| `--dry-run` | off | list what would be accepted and write nothing |
| `--remove` | off | stop accepting it |
| `--list` | off | print what is accepted |

The argument is a reason or a gap id, `gap:<service>|<file>|<reason>`, as the
graph server's `search` returns it. A reason on its own accepts it everywhere;
`--service`, `--file` and `--path` narrow it. A target no current gap matches is
refused, so a typo does not accept nothing silently. Accepting routes by rule
is described under `doctor` above.

**A rule's violations.** `rule:<name>` accepts violations of one architecture
rule: `--service` narrows it to those starting in a service, `--file` to those
crossing in a file (or a glob), `--path` to those with a route pattern at
either end, and `--note` is always required. `doctor`, `rules`, `diff` and the
graph server then list them as excused, never counted and never hidden.

```sh
flowatlas accept rule:only-orders-writes-orders --service billing \
  --note 'the backfill job, until it is done'
```

**A file that cannot be read.** An `accepted.json` that is not JSON (a merge
conflict, a truncated write), is JSON of the wrong shape (an entry without a
`reason`), or carries an `acceptedFormatVersion` this version does not know is
never read as empty and never written over. Adding and `--remove` exit 2,
naming the file and what is wrong with it, and leave it byte for byte as it
was; a file written by a newer flowatlas says to upgrade. `--list` and
`--dry-run` still run and say the problem first. Every surface that reads the
file - `doctor` (a warning line, and `unresolved.accepted.problem` in
`doctor.json`), `doctor --unresolved`, `shapes --suggest`, `visualise` (the
build output and the accepted bar) and the graph server's `cant_follow` and
`search` (a `note`) - says so and accepts nothing, so every gap is counted as
new until the file is fixed or moved. The file is written through a temporary
renamed into place, so an interrupted write leaves the old file whole.

**Globs.** One grammar, shared by an accepted `--file` rule and by `shapes`:
separators are `/` (a `\` is read as one); `*` is any run of characters within
one segment; `?` is one character within one segment; `**` as a whole segment
is zero or more segments, so `src/**/x.ts` matches `src/x.ts` as well as
`src/a/b/x.ts`, and `src/public/**` everything under `src/public`; `**` inside
a segment is two `*`; everything else, dots and brackets included, is literal.
A route pattern (`--path`, `doctor.publicRoutes`) is not a path on disk and
keeps its own rule: `*` is any run of characters, `/` included, so
`GET /api/*` covers `/api/a/b`.

### `flowatlas check-change`

What the working tree breaks across repositories before it is committed
(P387): the working tree against the graph already built, reading again only
the services a build would read again now - by the build's own plan, so a new file
counts whether it is untracked, staged, committed since or ignored by git - and
taking every other one from the built graph. The answer is `diff`'s with `what_changed`'s verdict: calls and channel
ends that lost what they joined, new contract errors, new findings, the ways in
the change reaches, and what was not checked. The graph server's
`check_change` runs it, in a process of its own, stopped at its bound.

**A service that is not checked out here (R236)** is the same on both sides: the
graph `build --on-pulled` took from the team's, as that build linked it, with
`--base` too. A change here that breaks it is reported at its file and line, and
`not checked` (`left` in JSON) says that the team's graph stands for it, when that
was built and at which commit, since what the service calls today may differ.
Where the build had no graph of it, or its repository is gone from the disk, the
answer is `unknown`, never `safe`. A service that was a folder of a larger
repository and was deleted there is a removed one, and what calls it is broken (R235).
With `--base`, a file changed outside every service's folder, such as a local
package or a compose file, has every service of that repository read again. Without it,
a file outside the folder that an import led to counts among the files of the service,
as it does for `build` and `watch`; one the service does not read makes the answer
`unknown` when it changed since the build. A local package is read from its source, built
or not. A directory with no file of the service in it -
empty, or only its `node_modules` - is not a checkout.

**A build older than the working tree (R236)** decides nothing. With `--base` or
`--service`, a service that is not compared but is not as the build read it, or
that another version of flowatlas read (R242), or that the configuration gained since, is read once as it is now and put on both
sides: a call it gained is one this change may break. The answer names it under
`readAsNow`. A service that is read again only because a package came in since the build
(R265), or `node_modules` itself did, is taken so without `--base` too: the calls the
package was hiding, and a contract they always broke, are not the change's. Where the
service was edited as well, the built side is read again with the package, from the commit
the build was made at. Where that commit does not have every file the build read, in the
service's folder or outside it, as it was read, the two can't be told apart: the answer is `unknown`, lists what it found and says to ask with
`--base HEAD`. When only what the link reads beside the services changed (a compose
file, a chart), they are joined again and none is read. Against the built graph,
another configuration since the build makes the answer `unknown`, also where something
looks broken, and another version of flowatlas never lets it be `safe`; both say how to
go on, below. With `--base` both sides are read and
joined under the configuration there is now. The same holds for a service that builds
of others (`build --service`) left as another configuration had it read (R261): the
answer names it, and with `--base` it is read as it is now. A build that failed leaves
the graph of an earlier one, so until one works the answer is not `safe` either.

In each of these cases ask `flowatlas check-change --base <ref>` first, with the commit
the change starts from (`HEAD` for what is not committed yet): it reads both sides as
they are read now and finds what a change in the files git has, or lists as new, breaks. A
build takes in what is in the working tree now, so changes not yet checked are no longer
seen as changes after it. The answer names `--base` where each service that is checked out
and each declared service's document is in the last commit of a repository, and no compose
file or chart outside those repositories changed since the build. Where a service that was
read otherwise is not checked out it says `check out stores, then ask again`, and `--base`
is named once it is here. One that is not here and was read as this flowatlas reads it now
does not stand in the way: it is the same on both sides. Elsewhere the answer names the
build with that warning.

What a commit cannot say is said with `--base` (R261), at most three files of a kind for
a service and then how many more:

- a source or declaration file git ignores and the ref does not have. One the ref has is
  compared, though git ignores it now. A declaration file that nothing led to when the
  service was built is not named;
- a file the service reads outside its own repository, in another one or in none, whether
  git tracks it there or not. A file read through a symbolic link is where the link leads;
- a file of the repository read through a link that is a full path, or that leaves the
  repository: the ref's side follows it to the same file on disk;
- a file git ignores that settings are read from (`.env.development`);
- a declared service's document that git ignores;
- a file git does not say it of, since it is missing or failed.

Where one is not what the last build read, a change in it was not compared, and the
verdict is not `safe`; `flowatlas check-change` without `--base` compares it with that
build. Where it is as the build read it, it is named under `not checked` (`left` in JSON)
and the verdict stands. That does not say that it is unchanged: a build made after a
change took it in, and nothing here can tell. The settings files that are as at the build
are counted in one line for the whole answer, and JSON lists them by path under
`settingsNotCompared`. A settings file is named by its path alone, never with a value.

Two kinds of file are in no graph, so a break in one is not found, with `--base` or
without. An interface declared for the whole program in a declaration file that no import
leads to, by `declare global` or in a `.d.ts` with no import and no export, is not read; in
an ordinary `.ts` file it is. And no call or route in a source file is found where its folder
is a symbolic link, also where the file is imported: an import reads its types alone, so a
break in a type is found and one in a call is not (R263). With `--base` such an imported file
is still named when it changed, as above. A link to the file itself is read as the file, and
where the folder a link leads to is itself among the service's sources, its calls and routes
are in the graph under their own path.

**Asked about some services with `--service`**, it judges what changed in those alone.
Another service that changed is not judged. Where it is joined to a named one, by any part of
either, the verdict is `unknown`, or `unsafe` where something is broken anyway, and the
reason gives the command that judges them together, such as
`flowatlas check-change --service api --service web`. Joined means by a call, a channel or an
API, directly or through other services, by an import of the one from the other, or by a
changed file that both take, such as one of a shared package. What cannot be told counts as
joined, and the reason says `may be joined`: a service that could not be read, an import new
since the build that leads to no path, package or alias that is found, a Python module
known by its name alone, and, without `--base`, any service having got a package since the
build that it lacked there, which may have hidden what joined the two (R265; a build ends
that). A changed service that nothing joins to a named one is named under `not checked`
(`left` in JSON) and the verdict stands.

With `--base`, another service may have been joined to a named one at that ref, and either of
them may have lost its end before the last build: a renamed route or address, a channel, an
import that is gone. So a changed service that nothing joins now is read at the ref as well,
once per commit since the readings are kept, and counts as joined where it was joined there.
One that could not be read there, or has no commit there, `may be joined`; one that is new
since the ref is taken by what joins it now.

Two limits. A break between two services neither of which was named is not in the answer, also
where one of them is joined to a named one: the line under `not checked` or the command in the
reason names those that were not judged. And with `types.localPackages` set to `false`, where
an import of another service's type is newer than the build and `sharedPackages` does not
list its package, a change of that type is not seen without `--base`, also when asked about
all services; with `--base` the answer is `unknown`.

With `--base`, a file outside every service's folder has the services of that repository read
again, and that alone does not make them changed. Such a service has changed where it takes
something from the file, or where the file may change how it is read: a lockfile or the
packages of a manifest in a folder above it, a tsconfig its own extends, or the
configuration of flowatlas. A lockfile that says the same, with other blank lines or
comments, has not changed, for a build neither.

| Flag | Default | Does |
|---|---|---|
| `--base <ref>` | the built graph | compare with this git ref instead, for the services that differ from it; for a service that is a git submodule, a ref of its superproject when the project reaches outside the submodule, [as `diff` reads one](#flowatlas-diff-base-ref-head-ref) |
| `--service <name...>` | those that changed | read only these services again |
| `--format <name>` | `text` | `text`, or `json`: the answer `check_change` gives |
| `--max-nodes <n>` | `20` | most rows of each list |
| `--timeout <seconds>` | none | give up after this long, exit 2 |

```
unsafe: working tree against built graph
  - 1 call lost its target: `http_out:storefront#src/catalog.client.ts:25:26` joined `entry:catalog-api:http:PATCH:/items/:param/archive` and is now target-route-not-found
  - 1 removed way in is still called from another service: `entry:catalog-api:http:PATCH:/items/:param/archive` (called from storefront)
read again: catalog-api (2.1s)
lost what they joined (1):
  http_out:storefront#src/catalog.client.ts:25:26 -> entry:catalog-api:http:PATCH:/items/:param/archive: target-route-not-found
ways in the change reaches (1):
  DELETE /shop/items/:param
```

### `flowatlas diff <base-ref> [head-ref]`

Builds the graph at two revisions and reports what moved: which nodes changed,
which entry points in which repositories reach them, and which contract findings
are new. Markdown by default, because its destination is a pull request comment.

| Flag | Default | Does |
|---|---|---|
| `--service <name>` | every one | compare only this repository, repeatable; with `--env`, the services that move (default: every one whose head differs from its pin) |
| `--env <name>` | none | the base side is what this environment runs, each service at its pin, in place of `<base-ref>`; the one ref given is then the head |
| `--pin <service>=<ref>` | none | with `--env`: the ref a service runs, over the pins file and `FLOWATLAS_PIN_<SERVICE>`, repeatable |
| `--pins <path>` | `deployed.file`, or `flowatlas.deployed.json` | with `--env`: the pins file |
| `--format <name>` | `markdown` | `markdown`, `json`, `sarif` (the new and fixed contract findings and rule violations, [SARIF](#--format-sarif-findings-for-code-scanning)) or `comment`: the Markdown as a pull request's comment, opening with three lines (what the change reaches, its new breaks and stale docs, the verdict) above the report, with a hidden marker that finds the comment again; its figures are written to `diff-comment.json` beside `diff.json` |
| `--section <name>` | every one | only this part of the Markdown, repeatable: `impact`, `flows`, `docs`, `contracts`, `api`, `rules`, `joins`, `gaps`, `types`, `graph`; without the heading, the side table and the footer, the warnings kept. `diff.json` is whole either way, and another `--format` is refused |
| `--output <file>` | none | write what was printed here as well; with `--format sarif`, the log goes here instead of stdout |
| `--sarif-root <dir>` | the configuration's directory | with `--format sarif`: paths relative to this checkout |
| `--sarif-level <level>` | `note` | with `--format sarif`: leave out results below `error`, `warning` or `note` |
| `--fail-on-contract-break` | off | exit 1 on a new contract error, or on a service neither ref could be read for |
| `--fail-on-broken-call` | off | exit 1 on a call between the services the branch breaks: a join lost, or a new request to a route nothing serves (P384), each printed as a `broken call:` line. One that is only perhaps broken (R254) is a `perhaps broken:` line and no exit 1 |
| `--fail-on-api-break` | off | exit 1 on an API or message change a consumer in the project feels, an `error` from use (P390): it reads the removed or retyped field, sends one now invalid, omits one now required, or calls a route that is gone; each printed as an `api break:` line. Compares the API documents, as `--spec` does |
| `--max-entries <n>` | 150 | ways in listed per changed node |
| `--max-nodes <n>` | 100 | changed nodes walked backwards from |
| `--max-flows <n>` | 50 | ways in walked for **Changed flows**; the rest are counted in a `flows-truncated` warning |
| `--max-diagrams <n>` | 5 | changed flows drawn; the rest are named and counted |
| `--context <n>` | 3 | unchanged steps kept on each side of a change; a longer run folds to `N unchanged steps` |
| `--sequence-detail <level>` | `service` | `service` or `class`: what a participant of a flow's diagram is |
| `--max-chars <n>` | 60000 | about the most characters of Markdown (a pull-request comment on GitHub holds 65,536): diagrams are dropped from the last one back, then whole flows, each counted, with `diff.json` named |
| `--no-diagrams` | off | list each changed flow's steps without its Mermaid diagram |
| `--spec` | off | list what changed in both sides' OpenAPI and AsyncAPI documents, by kind, as **API changes**; compared and counted without it ([`spec diff`](#flowatlas-spec-diff-base-ref-head-ref)) |
| `--concurrency <n>` | cores | repositories read at once |
| `--no-cache` | off | read every commit again rather than believing the cache |
| `--keep-worktrees` | off | leave the detached checkouts on disk, for debugging: every tracked file at the ref, with links to the environment files git ignores |
| `--out <dir>` | configured output | where `diff.json` goes |
| `--head-db <file>` | none | keep the head side's graph at this file, for `docs --check --db <file>` or a query to read the branch as `diff` read it, without a second build; a pull request's run has no `graph.db` of its own |

A ref is read from a detached worktree in the system's temporary directory. It
is made with none of the repository's hooks run, so a `post-checkout` starts
nothing. It is taken away when the run ends, by Ctrl-C or SIGTERM too; a process
killed outright (SIGKILL) leaves it, for `git worktree remove` to clear.

Run from a git hook, every service is still asked of its own repository: what git
hands the hook to name one (`GIT_DIR`, `GIT_INDEX_FILE`) is not used. What is read
is the working tree, not what is staged.

Each service is read at the ref **in its own repository**. A service that could
not be is said in Warnings, the verdict names it, and `--fail-on-contract-break`
refuses rather than passing a comparison that did not cover it.

**Services that are folders of one repository (R235).** Each is read at the ref
of the repository around it, in the same folder, from one worktree for all of
them. What a service reads above its folder is of that commit too: the
workspace's manifest, a shared tsconfig, the local packages, compose and other
deployment files. So a change in a local package is a change in each service that
reads it: its types whether or not `sharedPackages` lists it (R256), and its code when
the service's manifest declares it (**What a service is**, under `build`). A file in no package
of its own, as with one `package.json` at the root for every application, is the
service's own code, and its types are read.

What a service imports and is not read is the same on both sides, whatever changed
in it. When it did change, the service is named (`package-not-read`, with what
would have it read), the verdict is `unknown` and the gates refuse. With `--pulled` that is
asked of the commit the team's graph was built at. Where that commit is not here, as in a
shallow clone, a service that has something of the first three kinds is named whether or not it changed.
A graph built with uncommitted changes is taken for its commit. The kinds are:

- with `types.localPackages` set to `false`, the types of any local package
  `sharedPackages` does not list: the graph has their names alone. The hint is the line
  to add, and `doctor` names the packages (`shared-package-unlisted`). For a package
  that is another service, the hint is to take the setting out instead (R262);
- code with routes, handlers or calls in it that is no part of the service: a file
  reached by a path out of the folder, or a package its manifest does not declare. A
  file imported for its types alone is not one. `doctor` lists such code before it
  changes (`outside-code-unread`);
- a folder an install copied rather than linked (`file:`), and a package of the
  repository that does not resolve;
- an installed package in `sharedPackages` that a lockfile or a manifest moves to
  another version, for a service that is a folder. Not with `--pulled`: the team's graph was
  read from another install.

A local package is read from its source, in a build and on both sides of a
comparison, so a `dist` that comes, goes or is old makes no difference. Only what
has no source in the repository is read from its `dist`. Where a tsconfig's `paths`
or a manifest's `exports` lead an import of a package nothing lists to a file that is
no build of it, that file is the one that is read; of a listed package it is always the
source.

A comment, other formatting, a test, a Markdown page, the settings of a linter or a
formatter, and a manifest's scripts, version and development dependencies are no
such change. A source file git ignores is read in the working tree, so what it breaks
is found, but the base does not have it, and everything in it is new in the
comparison. `ignored-files-read` names such files, at most three of a service and
then how many more, and those git did not say it of; it changes neither the verdict nor
the exit code (R261). flowatlas 0.8.1 and earlier refuse a `diff.json` that has it.

`service-read-in-part` names a service that may reach what changed through a package
that is not installed, so a caller of it may be missing on both sides (R265); install
the package there and build. It too changes neither the verdict nor the exit code.
`check-change` prints it under `not checked`, `impact` as a `Left:` line, `channel`
under the tree, and `dead` as a warning, where a route or a channel it lists could be
reached from that service.

Installed packages are the working tree's on both sides
(`node-modules-linked`), and so are the environment files git ignores, which no
commit has. Those are read where they are, through a link in the worktree: none is
copied, so neither a killed run nor `--keep-worktrees` leaves their values
anywhere. The configuration is today's on both sides.

- A folder the ref does not have is a service that is new since then, and one
  taken out since, with its entry in the configuration, is a removed one: it
  reads as added or removed (`service-absent`), and a call into a removed one as
  broken. The entry is found in the configuration the repository has at the ref;
  one kept in another repository does not say it.
- A service that was moved or renamed is compared with where it was
  (`service-moved`, with the old folder): the configuration at the ref says where,
  or else the folder that is gone and held its files.
- A folder with no `git` history to ask is compared with nothing and the gates
  refuse, with the command to run in the hint: one git ignores
  (`not-a-git-repo`), one a sparse checkout leaves out (`not-a-git-repo`), one
  that was a submodule or a link out of the repository at the ref
  (`ref-not-found`), and any folder when the ref is not fetched
  (`ref-not-found`), as in a shallow clone.

A `<base-ref>` names a commit in each repository, so folders of one repository can
be beside services with repositories of their own.

**Services that are not checked out here (R236).** With the team's graph pulled,
its graph stands for such a service on both sides, and a warning
(`pulled-graph-used`) says how old it is; `diff --pulled`, `spec diff` and
`visualise --diff` do the same. With none, the service is not compared
(`not-a-git-repo`) and the gates refuse.

**Services that are git submodules (R233).** For a service that is a submodule,
`<base-ref>` and `[head-ref]` are refs of the **superproject**, and the service
is read at the commit that ref records for it, through each level when a
submodule holds submodules. `flowatlas diff main` then compares with what the
superproject's `main` was, not with each submodule's own `main`; a submodule
checked out at another commit than the recorded one has changed, though its tree
is clean.

That holds for a project that reaches outside the submodule: its configuration
or any configured service is somewhere else, a sibling submodule included, and
whichever services `--service` selects. A project wholly inside one submodule -
the configuration and every service - is that application alone, so a ref is the
submodule's own, as in its CI, which checks it out with no superproject. With
submodules in submodules this is decided at each level. What cannot be read from
the superproject is said in Warnings:

- the superproject has no such ref: the submodule's own ref of that name is
  read instead (`own-ref-used`), or neither has it (`ref-not-found`);
- the superproject has no such submodule at that ref: the service is on the
  other side only, so it reads as added or removed (`service-absent`). One that
  was moved is followed by the name `.gitmodules` keeps for it;
- the recorded commit is not in this checkout (`ref-not-found`, with the path,
  the commit and the `git -C <path> fetch origin <commit>` that brings it), or
  the path held plain files then: the service is compared with nothing, and the
  gates refuse as for any service that could not be read;
- the submodule is not checked out (`not-a-git-repo`, with the `git submodule
  update --init` that brings it): the same, on either side and with no ref given
  too. `check-change` answers `unknown`, never `safe`.

A library a service keeps as a submodule below it is read at the commit the
service's ref records for it, nested ones included. One that is not checked out,
on either side, makes the service not comparable (`ref-not-found`, with the path,
the commit and the command that brings it), with a base or without one, unless
`submodules` in the service's entry puts it `apart`. `check-change` says which
side lacks it, the working tree or the base, and gives the command under
`not checked` (`left` in JSON). So does one whose recorded
commit is not on disk, when the service's code or its manifests name the library
or its working tree is read from files in it; any other is passed over.
Whether a submodule is an application is decided once for both sides - by the
working tree, or by the build where no base is given - so a script added to a
library takes no routes from one of them.
With `--env` such a library is refused, as a pin that cannot be read is.

Nothing is fetched, and the submodule's checkout, index and configuration are
not touched, so its `post-index-change` hook does not run. A command a warning names is one line to paste: a path a shell would
read more in is quoted, and one holding a line break or another control
character is written `$'...'`, which bash, zsh and ksh read. With `--env`, every ref - the pins and the head - stays one of the
service's own repository: a pin names what that service runs.

**Against an environment.** `flowatlas diff --env prod [head-ref]` compares
with what prod runs rather than with one ref of every repository: the base side
is each service at the ref [`check --env`](#flowatlas-check---env-name) reads
it at (the pins file, `FLOWATLAS_PIN_<SERVICE>`, then `--pin`), the head side
the same with the services that move at the head ref or the working tree. The
document is the one a check carries under its verdict, without the verdict:
`diff.json`'s `base.ref` is the environment's name, and every section equals
`check.prod.json`'s `diff` but for the timings. The Markdown opens with the
pins (`| service | deployed | pinned by | head |`), the services the
environment does not run, and notes. A pin that does not resolve, an unknown
environment and a service in a subdirectory of a repository exit 2, naming
which repository to fetch: never read as the working tree in their place.
`<base-ref>` and `--env` are exclusive; `--pin` and `--pins` need `--env`.

Besides the impact and the contracts, the document says two things a renamed
route breaks that no compiler on either side sees. **Calls that stopped
joining** lists each request that joined a route on the base side and joins
nothing now, with what the head side says instead (`target-route-not-found`,
or `no-edge`), and each channel left with a consumer and no producer or the
other way round. **Gaps and findings** lists, by gap id
(`gap:<service>|<file>|<reason>`), the places the reading cannot follow and the
findings that the head has and the base does not, each with the method it is
in. A gap id is one reason in one file, so a second unjoined request in a file
that already had one keeps the id; the rows under an id both sides hold are
matched one by one on what each says (its symbol with positions masked, and its
message), never on its line, and the sites left over are listed under the same
id at the first new one (`gap, 1 more beside 1`). An id that lost sites is
listed under `removed` the same way, and one whose site was replaced by another
under both. The MCP server's `what_changed({verdict: true})` reads both.

**Changed flows**, after the impact, is the question a reviewer has about each
way in: what does this request do now that it did not do before. Every way in
the impact lists, and every way in the branch added or removed, is walked on
both graphs (16 hops, `maxNodes` 150, the same on each side) and read as a
sequence of steps, as `flow --format sequence` draws it. The two sequences are
matched step by step on what each step is - its two ends, its kind and its
label, never its line - so a step written five lines lower is the same step, and
one inserted in the middle is one addition. Each changed flow is a `<details>`
(the first open) whose summary says what happened (`POST /orders` (gateway) — 2
steps added, 1 changed; crosses gateway → orders → billing), a Mermaid sequence
diagram with added steps in green prefixed `+`, removed ones in red drawn with
the cross arrow and prefixed `−`, and changed ones in amber with a note naming
what changed (`body: +channel (required)`: the request carries, or its handler
takes, a type that changed shape), and under it the same steps as a `diff`
block, for a reader whose client does not render Mermaid. A way in only one side
has is drawn on that side alone, titled added or removed (a removed one read off
the base graph). The flows that changed most, across most services, come first;
ways in whose steps did not change are named on one line.

**Rules**, after the contracts, applies the head's `rules[]` to both graphs and
says which violations this revision introduced, fixed, left as they were and had
excused (the head's `accepted.json`), each keyed `rule|<name>|<from>|<to>` with
no line in it, so a violation that only moved down a file is the same one. The
section is left out when no rule has a violation on either side.
`--fail-on-rule-break` exits 1 on a new violation at `error` along edges that
are not guesses (with `rulesSettings.failOnHeuristic`, guesses too), and on a
service neither ref could be read for, as `--fail-on-contract-break` does.

**API changes** follows the contracts. The fields of bodies, answers and events
are compared on every run (R240), since the verdict weighs a renamed field as it
does a renamed route; so is a field a caller or a consumer now reads and nothing
sends. One line says so, with how many changes break a consumer and how many are
to check, at zero too, and names what could not be compared since a type was not
read: read in base and not in head, or changed behind the place where its reading
ends (R259), it makes the verdict `unknown`. Without
`--spec` that line is the section, with the command that lists the changes, as it
works for this run. With `--spec` the line is followed by the table `flowatlas spec diff` prints, every change of the two
sides' documents by kind, with what its consumers do with it and the order to
deploy it in (P390), the coverage line above it and, below it, the changes with no
line left on the head side; the SARIF holds them too. With `--format comment` the
header says how many API changes a consumer in the project feels and how many are
to check, `--spec` or not.

**Docs this branch makes stale**, after the changed flows, lists each doc block
(see `flowatlas docs`) on the head side that no longer says what the head
graph says but did say what the base graph says, at its `file:line`, with the
steps added and removed under it, so a reviewer sees which pages to update in
the same pull request. Blocks that were stale before the branch are counted on
one line; a project without doc blocks gets no section. The head side's files
are read from the working tree, or at the head ref from the repository of the
service each is in. The section is in the Markdown only: `diff.json` is
unchanged by it.

`diff.json` is format 5 (`diffFormatVersion`). Format 2 added `unresolved`
(`{ added, removed }`, each row `{ id, kind, service, file, line?, reason,
node?, sites, kept? }`, `kind` `gap` or `finding`; `kept`, written since P194
without a format change, is set when both sides hold the id: the sites they
share, with `sites`, `line` and `node` those of the sites beyond them) and `joins` (`{ lost }`, each
`{ kind, caller, target, edge, service, targetService, now, targetRemoved }`,
`kind` `target-gone`, `no-producer` or `no-consumer`). Format 3 adds `flows`:
one per way in walked, `{ entry, label, service, side, reaches, participants,
steps, counts, truncated? }`, `side` `both`, `head` or `base`, each participant
`{ id, label, kind, service? }` (`kind` `caller`, `service`, `class`, `channel`,
`table`, `store` or `external`) and each step `{ status, kind, from, to, label,
confidence, file?, line?, params?, returns?, takes?, group?, note? }` (`status`
`same`, `added`, `removed` or `changed`; `kind` `enters`, `calls`, `http_calls`,
`hits`, `emits`, `consumes`, `queries`, `caches`, `triggers` or `stop`). Format
4 adds `rules`: `{ new, fixed, existing, excused }`, each a list of violations
as `rules.json` holds them. Format 5 adds `spec`: what `spec-diff.json`
holds. It is `null` only in a file an earlier flowatlas wrote without `--spec` (not
computed, which an empty list would not say); the verdict on such a file is
`unknown` where a crossing or a type changed. `config` is a hash of the
configuration both sides were read with (R236), and `inputs`, `{ settings,
documents }`, are hashes of what the compose files and charts say and of each
declared service's document (R241). Some fields are written only where they say
something, without a format change: `joins.perhaps` and `joins.settled` (R254), the
channel ends that one side joins by a guess or not at all ("One channel name for two
things"), `because` on a caller in `spec`, why it is one only as a guess, and those of
a base that was read by another version or under another configuration (below). Files
of formats 1 to 4 are still read, without the sections they predate; one of a newer
format is refused by name. A flowatlas that does not know a field refuses the file with
the names of the fields and does not name the version. 0.8.1 and earlier refuse every
file written since, as `config` and `inputs` are always in it: read a `diff.json` with
the version that wrote it, or a newer one, and update everywhere the file is read first.

A `no-producer` join whose `now` is `never-produced` is a consumer the head side
added to a channel nothing on the head side publishes: a join the base side
never made and the head side cannot make (P117).

**A base another version of flowatlas built (R242).** A newer version may read
what an older one did not, and make a finding the older did not or no longer make
one it did. So where the base was built by another version, or does not say by
which - a pulled graph with `diff --pulled`, the built graph with `check-change` -
or where another version read a service in it, what the base alone has is listed as **Not compared** and never as fixed, for
contracts and rules, and the verdict is not `safe`. One line says so, with both
versions and the command that builds the base again:

```
the base was built by flowatlas 0.8.0 and this is 0.8.1, so what differs may be what each version reads and not the code, and what the base alone has is not compared rather than fixed; to compare without that, build the base again: flowatlas build and flowatlas publish with 0.8.1 where the team's graph is built, then flowatlas pull here
```

It is in the Markdown, under `warnings` of `diff.json` (`base-of-another-version`),
in the comment above the report and in its `diff-comment.json` (`otherVersion`), and
in the notes of the SARIF, which leaves such findings out. `diff.json` then has
`flowatlasVersion` on `base` and `head` (`null` where it is not known) and
`notCompared` in `contracts` and `rules`; the format is unchanged, and none of
these is there with one version on both sides.

What the head alone has may be no news either (R256): where the base has the same
call or message, but had a type at one of its ends by its name alone, without a
part of its fields, or as another type of the same name, it could not have had the
finding. Such a finding is not among the new ones and fails no
`--fail-on-contract-break`. It is a row of `spec.uncompared` with `behind: "apart"`,
the verdict is `unknown`, and with that option stderr has a line for each:

```
not compared: POST /orders body.line.count, between web and api: where the two ends of `Line` do not say the same, and the base side, read by an earlier flowatlas, does not say whether they did
```

A finding on types that both versions read in full is new as always.

The version is known for each service, not only for the whole. `build --service
orders` reads one service and takes the others as they were, and `build --on-pulled`
takes from the team's graph what is not checked out; either may have been read by an
earlier version. It goes with `publish` and `pull`. The line then names those
services:

```
in the base, catalog and stores were read by flowatlas 0.8.0 and this is 0.8.1, so what differs may be what each version reads and not the code, and what the base alone has is not compared rather than fixed; to compare without that, run flowatlas check-change --base <ref>, with the commit the change starts from; or build the base again: flowatlas build. A build takes in what is in the working tree now, so changes not yet checked are no longer seen as changes after it
```

One such service is enough for nothing to be called fixed: a finding has two ends,
and what lies between them may be in a third service. `flowatlas build` reads each of
them again, whatever its files say. One that the team's graph stands for is built
where that graph is, and the line gives those commands. In `diff.json` each such
service has `flowatlasVersion` under `services` of its side.

A service read at a git ref is always read by the version that runs. One that is not
checked out is not read at a ref: the team's graph stands for it on both sides, and
counts as above.

**A base read under another configuration (R261).** An adapter, a host or a package
source decides what is read at all, so against a graph of another configuration a
finding may come or go with no code changed. This is asked of the pulled graph and, by
`check-change`, of the built one, whole or service by service. The
verdict is then `unknown`, also where something looks broken, which is still listed,
and what the base alone has is not compared:

```
in the base, catalog and stores were read under another configuration than the one here, so what differs may be what each configuration has read and not the code, and what the base alone has is not compared rather than fixed; to compare without that: flowatlas diff <base-ref>, which reads both sides here with this configuration; or, where the team's configuration is to be this one, flowatlas build and flowatlas publish with this configuration where the team's graph is built, then flowatlas pull here
```

A service that is not checked out comes from the team's graph in a comparison of refs as
well, so where there is one the line names it first: `check out stores, then flowatlas
diff <base-ref>`. Without it here, the team's graph has to be built and published with
this configuration.

A bundle that does not say its configuration counts as not known. The reason under
`warnings` is `base-of-another-configuration`, `diff-comment.json` has it as
`otherConfiguration`, and each such service has `configuration` (`another` or
`unknown`) under `services` of its side in `diff.json`.

Settings that change no reading do not count: `output`, `remote`, `log`, `mcp`,
`contracts`, `rules`, `rulesSettings`, `dead`, `deployed`; `docs` but its
`commentTags`; `baseline`, `ignoreReasons` and `markers` of `doctor`; and `tags`,
`catalog` and `apiDocuments` of a service. Every other setting does, a service added
or its `repo` moved among them. The order of keys, `./shop` for `shop`, and
`packageSources` or `builtInShapes` written out as they hold anyway make no difference.
Nor do the default `commentTags`, an empty `shapes` or `patterns`, an empty `overlays` or
`chartValues` of `settingFiles`, or a service's empty `aliases`, `apiBaseEnv`, `apiTarget`,
`baseUrlAt`, `baseUrlEnv`, `hosts`, `readTestDirectories` or `submodules`.
The `--fail-on-…` options count breaks as before, whatever the verdict is.

### `flowatlas spec`

Writes an [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.0) document of each
service's routes and an [AsyncAPI 3.0](https://www.asyncapi.com/docs/reference/specification/v3.0.0)
document of each service's channel ends, from what the graph already read: no
framework plugin, nothing run. Build first; `spec` reads the graph.

| Flag | Default | Does |
|---|---|---|
| `--service <name>` | every one | only this service, repeatable |
| `--kind <kind>` | `both` | `openapi`, `asyncapi` or `both`: only what each service has |
| `--out <dir>` | `<output>/spec/` | where the files go; a directory inside a configured repository is refused, except with `--check`, which writes nothing |
| `--format <name>` | `yaml` | `yaml` or `json` |
| `--depth <n>` | 8 | named types followed into a shape before it is cut |
| `--check` | off | write nothing; exit 1 when a file there differs from what would be written now, is missing, or is no longer written |
| `--inventory` | off | also write `inventory.md` (or `inventory.json`): every route and procedure with its guards, public mark, callers, tables written, channels published and failure statuses |
| `--no-verify` | off | do not read each document back |

Files are `<service>.openapi.yaml`, `<service>@<application>.openapi.yaml` for
a service with more than one application (one address space each), and
`<service>.asyncapi.yaml`. Each is the same bytes every run (keys in a fixed
order), so a repository can commit one and run `spec --check` in CI.

What goes in, and from where:

| In the document | From |
|---|---|
| paths and verbs | every `http` way in; `:param` is written `{name}` with the name the registration wrote (P34) |
| `parameters` | the path's values, and the query and header values the handler reads (P29) |
| `requestBody`, the `2XX` response | the request and answer types, expanded from the type registry into `components.schemas` (JSON Schema 2020-12) **through the contract check's wire rules**: a `Date` is a string with `format: date-time`, a field typed `undefined` is not there, `@Exclude()` drops a field, `@Expose({ name })` renames it, `@IsOptional()` on the receiving side accepts `null` |
| failure responses | `fails` grouped per status (P87); a helper's choices each under their status (P90); an exception whose status is worked out at run time under `default` |
| `operationId` | the handler's name |

The success answer is `2XX`: which success status a route answers with is not
something the graph reads. An AsyncAPI document has a `send` operation per
publish and a `receive` operation per consumer, each with its own message; the
channel is written by its address, the id without `channel:`.

Nothing unread is written as fact. A route whose path was not read, one that
answers every verb, and a second route on the same verb and path are left out
and counted under `x-flowatlas-omitted`; a shape that cannot be said is `{}`
with `x-flowatlas-unread` and the reason; the run prints both counts per
document. Every document is read back through flowatlas's own reader of its
format, which must find the routes and channel ends it was written from; a
mismatch is a bug in flowatlas, printed as such, and the run exits 2.

The `x-flowatlas-*` extensions:

| Extension | On | Says |
|---|---|---|
| `x-flowatlas-source` | operation | `file:line` it was read at, inside the service's repository |
| `x-flowatlas-confidence` | operation | the weakest of what it was read from (`static`, `declared`, `heuristic`…); a body or answer only a cast states is `heuristic` |
| `x-flowatlas-callers` | route, `receive` | the requests joined to it, or the publishers of what it receives, counted by service |
| `x-flowatlas-consumers` | `send` | the consumers of what it publishes, by service |
| `x-flowatlas-guessed` | `send`, `receive` | of those, the ones only something that was not read may join it to, by service (R254) |
| `x-flowatlas-guards` | route | each check in front: `name`, `layer`, `where` (`global`, `module`, `controller`, `route`), `via`, `skippedBy` (P76), and `confidence: heuristic` on one that is only probable (P437) |
| `x-flowatlas-public`, `x-flowatlas-public-by` | route | open on purpose, and what says so: `@flowatlas-public <why>`, a decorator `doctor.publicDecorators` names, or `doctor.publicRoutes` |
| `x-flowatlas-unread` | schema, response, message | why it is `{}`: `any-typed`, `transformed`, `too-deep`, `type-not-found`, `external-type`, `type-unread`, `generic-unread`, `not-json`, `nothing-sent`, `ref-unparsed`, `answer-unread`, `status-unread`, `payload-unread` |
| `x-flowatlas-assumed` | response | every site of that status is the framework's default, written nowhere (P87) |
| `x-flowatlas-sources` | response | `throw`, `guard`, `pipe`, `interceptor` |
| `x-flowatlas-claimed` | body, response | only a cast says the type |
| `x-flowatlas-unnamed` | path parameter | the name is numbered, not the code's |
| `x-flowatlas-type` | component | the registry id it was written from |
| `x-flowatlas-envelope` | `receive` | how a delivery wraps the message: `{ path: 'Records[].body', text: true }` (R172) |
| `x-flowatlas-forwards-to` | `receive` | the channels a delivery hands the message on to |
| `x-flowatlas-expects-reply` | `send` | a request that waits for an answer |
| `x-flowatlas-channel-kind` | channel | `topic`, `queue`, … |
| `x-flowatlas-omitted` | document | the ends left out, by reason |

Not written: `servers` (a host is configuration, kept out of artefacts),
security schemes and OAuth flows, examples.

#### `flowatlas spec --against <service>=<file>`: a committed document against the code

A team that writes its document by hand asks the opposite of `--check`: does
the document still describe the code? `--against` (repeatable) reads the file
(YAML or JSON, OpenAPI 3 or AsyncAPI 2/3, the kind by its top key) through
flowatlas's reader of that format, writes it back in the code's normal form
(`2XX`, `{name}`, components by shape, not by name), writes the service's
document from the graph, and compares the two with
[`spec diff`](#flowatlas-spec-diff-base-ref-head-ref)'s catalogue - the
document as the base side, the code as the head. `--against shop` alone takes
the documents `services[].apiDocuments` lists; `shop@admin=<file>` compares
with the code of one application. Nothing is written into a repository; the
report is `spec-against.json` (`specAgainstFormatVersion: 1`) under the output:
`{ documents, changes, summary }`, `changes` and `summary` as `spec-diff.json`
holds them.

| Flag | Default | Does |
|---|---|---|
| `--format <name>` | `text` | with `--against`: `text`, `markdown`, `json` or `sarif` (`spec/<kind>` rules, command `spec-against`) |
| `--fail-on <level>` | `error` | `none`, `error` or `warning` |
| `--max-rows <n>` | 50 | most changes printed; the file is complete |
| `--output <file>` | none | write what was printed here as well; with `--format sarif`, the log goes here instead of stdout |

Read that way, each kind says one thing:

| Kind | Level | Says |
|---|---|---|
| `endpoint-removed`, `method-removed`, `channel-removed`, `channel-consumer-removed` | error (consumer: warning) | the document declares it; the code no longer answers it, placed at the document's line |
| `endpoint-added` | info | the code answers it; the document does not say it, placed in the code |
| `request-property-added-required`, `request-property-became-required` | error | the code requires a field or value the document does not declare, or lets a caller leave out |
| `response-property-removed`, `message-property-removed`, `…-became-optional` | error | the document promises a field the code does not send, or may leave out |
| `…-type-changed` | error | the two disagree on a field's type |
| `request-property-removed`, `optional-property-added` | warning, info | the document declares a value the code does not read; the code reads or sends an optional one the document does not declare |
| `response-status-added` | warning | the code can fail with a status the document does not declare (statuses the code only assumes or could not read are left out) |

Every operation a document declares is public by being declared, so a
promise the code does not keep is an error whether or not anything in the
project calls it. Not compared: descriptions (prose), guards (a document names
security schemes, the code guard classes) and `format`s, which a reader of a
document does not keep. The query and header values and failure statuses the
document declares are compared, from the document itself.
`flowatlas contracts` runs the same comparison for every document
`apiDocuments` lists, as a "spec against the code" section after the
boundaries (and in its SARIF log), writing `spec-against.json` beside
`contracts.json`; `--fail-on` there fails on a broken promise too. Its
`--format json` stays `contracts.json`'s format.

### `flowatlas spec diff <base-ref> [head-ref]`

Builds both revisions through the cache `diff` uses, writes both sides'
documents in memory and compares them operation by operation. Each change is
one kind of a fixed catalogue (the kinds are the SARIF `ruleId`s,
`spec/<kind>`), and carries the callers joined to it on the base side - which
no document differ can know. Refs are read as `diff` reads them, a git
submodule's included ([above](#flowatlas-diff-base-ref-head-ref)).

| Flag | Default | Does |
|---|---|---|
| `--service <name>` | every one | compare only this service, repeatable |
| `--format <name>` | `text` | `text`, `markdown`, `json` or `sarif` |
| `--fail-on <level>` | `error` | `none`, `error` or `warning` |
| `--output <file>` | none | write what was printed here as well; with `--format sarif`, the log goes here instead |
| `--max-rows <n>` | 50 | changes printed; `spec-diff.json` is complete |
| `--depth <n>` | 8 | named types followed into a shape |
| `--sarif-root`, `--sarif-level` | | as for [`--format sarif`](#--format-sarif-findings-for-code-scanning) |
| `--no-cache`, `--keep-worktrees`, `--concurrency`, `--out` | | as for `diff` |

| Level | Kinds |
|---|---|
| breaking (`error`) | `endpoint-removed`, `method-removed`, `path-param-added`, `request-property-became-required`, `request-property-added-required`, `request-property-type-changed`, `response-property-removed`, `response-property-type-changed`, `response-property-became-optional`, `response-status-removed` (a success status), `channel-removed` (a publish), `message-property-removed`, `message-property-type-changed`, `message-property-became-optional`, and, of the other end, `response-property-read-unsent` and `message-property-read-unsent`: a caller or a consumer now reads a field that is not sent |
| `warning` | `request-property-removed` (callers still send it), `response-status-added` (a failure a caller may not handle), `security-added` (a guard now in front), `channel-consumer-removed` |
| `info` | `endpoint-added` (a route or a channel end), `optional-property-added`, `description-changed` |

Routes are matched by what a request is matched on, the verb and the path with
its parameters as `:param`, so renaming a parameter is no change. Fields are
compared as they go over the wire (both documents are written through the wire
rules) and to `--depth`; a side written as unread is not compared.

**Use decides the level (P390).** The table above is each kind's level before
anyone is counted. Both sides' graphs are read for what each consumer does
with the change - the shape each request was read to send, the fields each
consumer of a message reads (P368) - and the change gets:

- a **direction**, oasdiff's model: narrowing what a route accepts (a field now
  required, a type that refuses values, a route gone) or widening what it
  answers or a message carries (a field gone or now optional, a literal value
  added) is `breaking`; the reverse is `compatible`; a field the route stops
  reading, which a validator may drop or refuse, is `unconfirmed`. A type
  change between literal choices is read for which way it went;
- a **level from use**: `error` when a joined consumer reads the removed or
  retyped field, sends a field now invalid, omits one now required, or calls a
  route that is gone; `info` when no consumer reads it (`no consumer reads it,
  among N`), every caller already sends it, or nothing in the project calls
  it; `warning` where the value reaches a consumer opaquely (spread, handed on
  whole, a shape not read) or what it reads is not known. A response field is
  weighed by what each request's client reads of the answer (P391, P393):
  `error` where a client reads it, placed on the reading code (`reads
  \`price\` in ItemPage, line 13`), `info` where every caller's client was read
  and none reads it, `warning` where a client hands the answer on where it was
  not followed or a request's client was not read at all (a server's request,
  a client whose answer no reader follows), said so, never an error or an info
  guessed. A list's element's field (`response[].sku`) is matched to the reads
  of each element. A response field that may now be absent
  (`response-property-became-optional`) is weighed by whether each read checks
  it is there first (`guarded`, P395): `info` where every read of it does
  (`reads \`badge\` only behind a check that it is there`), `warning` where any
  read does not, naming that read (P400). A public route's change is never under `warning`. A type
  that gains literal values (a status, a message's kind) is weighed by how the
  code switches over the field (P402): `error` where a `switch` names no case
  for a new value and has no `default`, or a `default` that only proves no
  value is left (`const x: never = v`, `assertNever(v)`); `warning` where a
  `default` takes it (`switches over \`status\`, line 6, with a default:
  'sold' goes to it`); `info` where a case already names it. An Angular
  `@switch` with or without `@default` is read the same way. A query key or a
  header now required is weighed by what each browser request was read to
  send (its options' `params`, `HttpParams.set`, `URLSearchParams`, its
  headers and the ones its client's instance, interceptors and hooks give
  every request): `error` where a caller does not send it, `info` where every
  caller does, `warning` where the request writes them as code or is a
  server's; a path parameter is in every address that reaches the route;
- a **verdict** (`1 of 1 consumer: reads \`label\`, line 16`), each consumer
  under `readers` with what it does and where, and a **deploy order** where
  someone meets it (`consumers first: stop reading \`label\`, then catalog`;
  callers first for a newly required request field; the server first for a
  type that must accept both);
- the **flows** that prove it: from a way in to each consumer it breaks or may
  break, across repositories (way in, client call, route, handler, publish,
  consumer), at most three;
- an **anchor** on the head side, since a pull request is annotated only on
  lines it holds: the operation's own line where it survives, the nearest line
  of its file that survives where it went, or none (`summary`) where the file
  went too.

The report ends with a coverage line (`6 consumers in 3 repositories;
consumers outside them unknown`). Exit 1 when a change is at or above
`--fail-on`, or when a service could not be read at either ref.

In SARIF a change is placed at its anchor, its message carries the verdict and
the deploy order, its consumers are related locations with what each does, each
flow is a `codeFlows` entry (a step in another checkout than `--sarif-root`
named in words), its properties carry `direction`, `verdict`, `deployFirst` and
`anchor`, and the coverage line is a notification of the run.

`spec-diff.json` (`specDiffFormatVersion: 2`) is `{ documents: { base, head },
changes, summary: { errors, warnings, infos, breaking, uncalled }, coverage }`,
each change `{ kind, level, document, format, service, operation, field, base,
head, message, place, callers, public, note, confidence, key, use }`, `key`
`<kind>|<document>|<operation>|<field>`; `use` is `{ direction, why, level,
verdict, among, readers, flows, deployOrder?, anchor? }`, each reader `{ id,
service, file?, line?, how, said, level }` (`how` `reads`, `sends`, `omits`,
`joined`, `opaque`, `unread`, `unknown` or `ignores`), each flow a list of `{
id, step, label, service, file?, line? }`, `coverage` `{ consumers,
repositories, said }`. Format 2 added `use` and `coverage`; a file of format 1
is still read, without them, and one from a newer flowatlas is refused by name.

### `flowatlas export backstage|structurizr`

Also `dot`, `graphml`, `cypher` and `csv` (P237): the graph in the formats graph
tools read, every edge with how sure the graph is of it.

| Kind | Writes | Default `--level` |
|---|---|---|
| `dot` | `graph.<level>.dot`, for Graphviz: a line style per confidence (dashed a best guess, dotted an annotation, bold seen at run time), one cluster per service below the service level | `service` |
| `graphml` | `graph.<level>.graphml`, for Gephi and yEd: `type`, `service`, `confidence`, `count`, `observed` declared as keys | `node` |
| `cypher` | `graph.<level>.cypher`, for Neo4j and Memgraph: a constraint, then nodes and edges `MERGE`d in batches, so it is safe to run twice | `node` |
| `csv` | `nodes.<level>.csv` and `edges.<level>.csv` in `neo4j-admin import`'s header form, which any loader reads | `node` |

`--level service|class|node` draws each service as one node (the edges between
two summed, as sure as the least sure of them), each class, or every node.
`--from <entry>` (repeatable) keeps only what those ways in reach, walked as
`flow` walks them: the same edges, and as deep as `flow` goes from that entry
(eight hops, and one more per step of a workflow) unless `--depth <n>` says.
`--max-nodes` (400) bounds each walk. What either bound left out is counted in
nodes, each once however many walks cut it, on the line the run prints (`; 12
more past --max-nodes and 4 more past --depth left out`) and in each file, as
a comment (a `<desc>` in GraphML). `--service` keeps one service. `--check` works as it
does for the other kinds. How to load each is in [the files flowatlas
writes](formats.md), with the JSON Schemas of its own files.

Writes the map into the tools that already hold one: a
[Backstage](https://backstage.io/docs/features/software-catalog/descriptor-format)
catalogue whose relations are the joins the graph made, or a
[Structurizr DSL](https://docs.structurizr.com/dsl/language) workspace with a C4
container view and one dynamic view per flow. Build first; `export` reads the
graph, writes only into the output directory, and sends nothing anywhere.

| Flag | Default | Does |
|---|---|---|
| `--out <dir>` | `<output>/export/<kind>/` | where the files go; a directory inside a configured repository is refused, except with `--check`, which writes nothing. The catalogue's own repository is fine when it is not a configured service |
| `--service <name>` | every one | only this service, repeatable: its entities (or the joins touching it) and what they reach |
| `--include-heuristic` | off | also draw joins the linker only guessed (`heuristic`, `runtime`), marked as such |
| `--check` | off | write nothing; exit 1 when a file there differs from what would be written now, is missing, or is no longer written, printing the first line each differing file gained (`+`) and lost (`-`) with the entity and field it is under |
| `--json` | off | print what would be written as data: the entities (Backstage) or the model (Structurizr), and the summary |
| `--flow <entry>` | the ranked flows | structurizr only: draw this way in, repeatable, in the order given |
| `--max-flows <n>` | 10 | structurizr only: most dynamic views |
| `--max-labels <n>` | 3 | structurizr only: labels a relationship lists before it says `+N more` |

Only `static`, `declared` and `marker` joins are drawn by default. Every file is
the same bytes every run (sorted, no timestamp), so a repository can commit the
export and run `--check` in CI ([ci.md](ci.md#a-committed-catalogue)).

**Backstage.** One file per service, `<service>.yaml`, holding its `Component`
and its `API`s; `resources.yaml`; the OpenAPI and AsyncAPI documents the APIs
point at (written as [`spec`](#flowatlas-spec) writes them); and
`catalog-locations.yaml`, one `Location` listing every entity file, so one
registration in Backstage picks them all up.

| Entity | Written from |
|---|---|
| `Component` per service | `spec.type` `service`, `website` (a browser repository) or `function` (every way in a function or workflow reached by name); `lifecycle`, `owner`, `system`, `description` from `services[].catalog`; an owner or lifecycle nobody gave is `unknown` and the run lists the services, a system nobody gave is left out |
| `API` per service and kind | `<service>-openapi` for a service with routes, `<service>-asyncapi` for one that publishes; `definition` is `$text: ./<service>.openapi.yaml`, or an inline list of the operations when there is no single document (two applications, say) |
| `providesApis` | the service's own APIs |
| `consumesApis` | a request into another service's route (`http_calls`, `hits`): that service's OpenAPI API; a delivery off a channel another service publishes (`consumes`): the publisher's AsyncAPI API. A channel nothing in the project publishes names nothing, and the run lists it |
| `dependsOn` | `resource:<table>` for every table queried; `resource:<host>` for every host outside the project called; `component:<service>` for a function or workflow of another service started by name |
| `Resource` per table | `spec.type: database`, one per table name, owned by the owner of the service that writes it (the first by name when two do; the run says so), `flowatlas/written-by` and `flowatlas/read-by` naming the services |
| `Resource` per host | `spec.type: external-api`, owner `unknown` |

Annotations: `flowatlas/graph-id` (the node ids), `backstage.io/source-location`
only from `services[].catalog.sourceUrl` (never guessed), and, because a
Backstage relation holds no attributes, `flowatlas/heuristic-relations` on an
entity naming the relations drawn from a heuristic join only, and
`flowatlas/confidence: heuristic` on a resource only such joins reach. A name a
catalogue cannot hold (`[a-z0-9]` words joined by `-`, `_` or `.`, at most 63
characters) is normalised and the original kept as `title`.

**Structurizr.** `workspace.dsl`: a `softwareSystem` named for the project (the
one `catalog.system` every service shares, else the configuration's directory)
holding a container per service (technology: its `type`), a container per
service with tables (`<service> store`, tag `Database`) and a container per
channel prefix (`order messages` for `order.created`, tag `Queue`); each host
outside the project is a `softwareSystem` beside it (tag `External`), and a
`person "User"` uses each browser repository.

| Relationship | Description | Technology |
|---|---|---|
| a request into another service | `POST /invoices` | `HTTP` |
| a function of another service started by name | `invokes nightly-report` | `Invoke` |
| a publish, and a delivery | `publishes order.created`; `delivers order.created` (queue to consumer) | `Messaging` |
| a query | `writes orders`, `reads invoices`, `reads and writes orders` | `SQL` |
| a call outside the project | `POST /v1/charges` | `HTTP` |

One relationship per pair and kind, its labels sorted and cut at `--max-labels`
with `+N more`; one drawn only from heuristic joins is tagged `Heuristic`. Then
`container <system> "Containers" { include * autolayout lr }`, one `dynamic`
view per flow, and a `styles` block giving `Database`, `Queue` and `External`
their shapes. Flows are walked as [`flow --format sequence`](#flowatlas-flow-entry)
walks them, from every way in and every browser action, and ranked by the
services they cross; a dynamic view holds the cross-container steps in call
order, only on relationships of the model (a step on a heuristic join, a cache
read or a caller the model does not hold is left out and counted). A way in
whose flow never leaves its container gets no view, and two ways in that draw
the same steps (a route and the function behind it) get one. The run counts
what `--max-flows` and `--max-labels` cut.

Neither Backstage nor the Structurizr CLI runs here: every file the snapshots
and tests hold is checked against Backstage's entity rules (envelope, kind
fields, names, references, annotation keys) and the DSL statements written
(identifiers defined once before use, every dynamic step on a relationship of
the model, quotes escaped, blocks closed), by `catalogProblems` and
`dslProblems` of `@flowatlas/linker`.

### `flowatlas check --env <name>`

Can this be deployed there. `diff` compares a branch with `main`; a release
pipeline needs it compared with the versions **running** where it ships, and
`main` of another service is often ahead of those. `check` reads every service
at the ref an environment runs (the *deployed* side), puts the version being
shipped in place of its own (the *candidate* side), runs what `diff` runs on the
two - the node, type and flow diff, the contracts, the rules, the joins - and
answers `deployable`, `not deployable`, or `undecided` where it could not see.

```sh
flowatlas check --env prod --service orders --head release/1.9
```

| Flag | Default | Does |
|---|---|---|
| `--env <name>` | required | the environment to check against, repeatable: one section each, the exit is the worst |
| `--service <name>` | every service whose head differs from its pin | a service being shipped, repeatable |
| `--head <ref>` | the working tree | the ref the shipped services are read at |
| `--pin <service>=<ref>` | none | the ref a service runs, over the pins file and the variables, repeatable; applies to every `--env` |
| `--pins <path>` | `deployed.file`, else `flowatlas.deployed.json` beside the configuration | the pins file |
| `--format <name>` | `text` | `text`, `markdown` (the verdict above `diff`'s whole document), `json` (the check document; an array for several environments) or `sarif` |
| `--output <file>` | none | write what was printed here as well; with `--format sarif`, the log goes here instead of stdout |
| `--sarif-root <dir>`, `--sarif-level <level>` | as `diff` | with `--format sarif` |
| `--max-entries`, `--max-nodes`, `--max-flows`, `--concurrency`, `--no-cache`, `--keep-worktrees`, `--out` | as `diff` | |

**The pins file**, `flowatlas.deployed.json`, committed beside the configuration
like the baseline:

```json
{
  "deployedFormatVersion": 1,
  "environments": {
    "prod":    { "orders": "v1.8.0", "billing": "v2.3.1", "gateway": "4f1c2a9" },
    "staging": { "orders": "main", "billing": "main", "gateway": "main" }
  }
}
```

A ref is anything `git rev-parse` resolves in that service's repository: a
tag, a branch, a sha. A service missing from an environment is not deployed
there: it is on neither side and listed as such (unless `--service` names it,
when it is read on the candidate side only, a first deploy). A service no
configuration names is refused when the file is read. A pipeline that knows the
running versions needs no file: `--pin orders=v1.8.0`, or the variable
`FLOWATLAS_PIN_ORDERS=v1.8.0` (the service name upper-cased, every other
character `_`). A variable wins over the file, a flag over both, and the
document's notes say whose ref was used in place of whose.

**The candidate side** moves the services `--service` names to `--head` (the
working tree when absent); one whose head is its pin is "nothing to deploy for
orders" and stays as deployed. Without `--service`, every pinned service whose
head is a different commit moves, and one with uncommitted changes when the head
is the working tree. Where none of those has the `--head` and a service that is
not deployed there does, that one ships, as a first deployment.

**The verdict** counts only what deploying introduces against the deployed side:

- a new contract error;
- a new violation of an architecture rule at `error` (a guessed one only with
  `rulesSettings.failOnHeuristic`);
- a join deploying loses (`lostJoins` with the deployed side as base): a call a
  deployed service makes to a route the candidate no longer serves, with the
  caller's file and line; a channel left with consumers and no producer, or the
  other way round; a new handler of a channel nothing deployed publishes;
- a new request that joins no route anything deployed serves;
- a field of a body, an answer or an event that the other end needs (R241):
  renamed, removed or of another type where what runs reads it, newly required
  where what runs does not send it, or read by what ships where nothing that runs
  sends it. One a contract error is about already is said once, and one that is
  excused (`@ContractIgnore`, `contracts.ignoreEdges`) stays excused.

A contract or a field is named with the file and line of both ends, and with the
end to deploy first; where both ends ship at once there is none, since no order
helps.

**Undecided**, with `not-compared` and the reason, where nothing above says no and
something that was known of what runs is not known of what ships: a body, an
answer or an event whose type was read there and is not read now; a request, a
publish or a handler that was joined there and is not now, with a new gap that may
be its place, while others still join its route or channel (with none left it is a
lost join, and not deployable); a service that could not be read. A gap may be the
place when it is in the same file, in that file under its new name, or in the same
method where it moved, a class of another name included, or in a method that one
calls, whatever its reason is called: `(this.bus as any).publish(...)` is a
`call-dynamic-receiver`. A gap that was there before is not new because its method,
class or file was renamed, or because it moved into a method the old one calls. A
crossing taken out with no new gap there decides nothing, and a channel with only one end is
no crossing. What `@ContractIgnore` or
`contracts.ignoreEdges` excuses asks nothing here either.

What was not known of what runs, and is not known of what ships, does not decide:
the answer stays `deployable` and its notes say it, with how many there are and
the first few by file and line. They are: a crossing nothing read a type of
before either (give the body, the answer or the event a declared type at both
ends to have it compared); a crossing with more types than are compared, or where it is not known
which of several types is meant, with both ends as they run now; a field that went, at an end that hands the message on
whole or builds the body in code (read or send the fields by name); a field nothing
sends, read by a service that takes the message or the answer for the first time, or
by one that read other such fields before; a crossing that runs and is not in what
ships, taken out or no longer read, where nothing else in the answer names it (a
renamed file, class or method is not one, nor is a publish or a request moved into a
method the old one now calls, or back into every method that called it); a new
request, route or channel that is not read; and a new gap inside one service (an
injected provider, a table, a call it could not place), which `what_changed` does
not say `safe` past. A caller that takes an answer as `any`, before and now, is not
named: which fields it reads is not known.

A reason along a guessed edge still counts and says so. What the deployed side
already does wrong - a contract error, a rule violation - is listed under
**Already deployed** and never fails the run.

| Exit | Means |
|---|---|
| 0 | deployable (or nothing to deploy) |
| 1 | not deployable |
| 2 | could not decide: an unknown environment, a pinned ref that does not resolve (fetch the tags first: the message names the repository and `git fetch --tags`), a service that is a subdirectory of a repository, a `--head` a named service does not have or no service has, or something that was read of what runs and is not of what ships (above) |

Unlike `diff`, a ref that does not resolve is never read as the working tree in
its place: that answer would be about a project nobody deployed.

Every environment leaves `<output>/check.<env>.json` (`checkFormatVersion: 1`):
`{ checkFormatVersion, generatedAt, environment, pinsFile, pins: [{ service,
ref, from: file|env|flag, sha, replaced? }], notDeployed, moved: [{ service,
from: { ref, sha }, to: { ref, sha, dirty } }], head, verdict: { verdict,
reasons, already, undecided, notes }, diff }`. Each reason is `{ kind:
contract|rule|join|field, code, message, key, service, at?: { service, file,
line? }, other?: { service, file, line? }, order?, confidence, heuristic }`;
`diff` is a whole `diff.json` (deployed as `base`, the environment as its ref;
candidate as `head`), or null when a side could not be read. The graphs come from the same `<output>/cache/` as `diff`'s, so a tag
read once is read once.

### `flowatlas deployed set|show`

The pins file, kept by hand or by a pipeline after a deploy. Nothing in a
repository is touched; `set` writes the pins file and nothing else.

| Command | Does |
|---|---|
| `deployed set <env> <service> <ref>` | records `ref` as what `env` runs of `service`, every other pin kept; `--resolve` records the commit it names, so the file says what ran rather than a branch that will have moved |
| `deployed show [env]` | each pin with its commit, its kind (`sha`, `tag`, `branch`, or `missing`) and its age; a branch is warned about, and so is a ref the repository does not have; `--json` for the same as JSON |

Both take `--config` and `--pins`.

### `flowatlas cache <action>`

The graphs `diff` keeps per commit, so comparing the same base twice reads it
once. `ls`, `prune` or `clear`.

| Flag | Default | Does |
|---|---|---|
| `--out <dir>` | configured output | the output directory holding the cache |
| `--keep <n>` | 10 | entries `prune` keeps, newest first |
| `--max <n>` | all | most rows to print |
| `--json` | off | print the answer as JSON |

### Mentions and notes

Beside its blocks, `flowatlas docs` reads the names a page mentions in code
(P234): every code span, and every line of a fence with no language or `text`.
One that names exactly one node - a route said aloud, an id, a channel, a
deployed function, a dotted label - links the page to the node, with the heading
above it. One that is clearly the graph's and names nothing - a route said
aloud, an id of a kind the graph writes, `Class.method` of a class the project
has - is a page naming what was renamed or removed, and is counted. Prose is
never read, and neither is a fence tagged with a language, whose names are an
example's.

| Flag | Does |
|---|---|
| `--mentions` | with `--list`, every mention and every dead one, with the nearest names; with `--check`, also exit 1 on a dead one; with `--format github`, an annotation per dead one |

A comment directly above a declaration whose first word is a tag - `WHY:`,
`NOTE:`, `DECISION:`, `HACK:`, `SEE:` (`docs.commentTags` sets others) - is kept
on that node's `meta.notes`, three at most, each up to 300 characters, over the
decorators between them; `@see page.md` in a doc comment is `SEE: page.md`, and
links the page. In a Python file the comment starts with `#`, and where none
stands above, the first paragraph of the description is read the same way
(P437). `flowatlas explain` and `describe_for_prompt` write them under
**Why**. `build` refreshes `docs.json` when the configuration has `docs`, so the
tools name mentioned pages without a separate run.

### `flowatlas report`

The page a person reads first (P228): what the project is, written from the
graph, every row with where it is.

```sh
flowatlas report                          # print it
flowatlas report --output .               # write ARCHITECTURE.md here
flowatlas report --sections crossings,second-look
flowatlas report --format json            # the model, with its fingerprint
```

| Section | Says |
|---|---|
| `services` | each service, what it is (a browser, an API, functions, a worker, a library), its ways in by kind, and how many were read to the end |
| `crossings` | what crosses from each service to each other one: requests, messages through a channel, store use, and how many of them are best guesses; drawn as a Mermaid flowchart |
| `load` | what most of the project depends on: methods by how many ways in reach them and from how many services, routes by callers elsewhere, channels by handlers, tables by the services that write them |
| `second-look` | a pair of services joined by a single thread, a store two services write, and a best guess on the way of many ways in (the threshold is the 90th percentile of reach, at least 3, and is said) |
| `not-read` | what the reading could not follow, grouped by cause, each with what to do |
| `checks` | contract breaks, architecture rules broken, cycles across services, dead ways in, routes with no guard, likely N+1 queries, channels with one end, types two services disagree about, each with the command that lists them |
| `run-time` | what traffic never touched and what it reached that no reader drew, when something was observed |
| `questions` | the next things to ask, built from the rows above, each as a command and as the graph server's call |

Nothing in it is inferred, clustered or summarised in prose. The services are
the groups, as the configuration declares them, and load is ranked by reach,
not by how many lines point at a thing, which mostly counts loggers. `--top`
(10) bounds each list and says how many it left out; `--service` keeps what
touches one service. A graph `doctor` would refuse is refused here too (exit 2).

The same page is the graph server's `flowatlas://overview`, and a doc block
keeps a committed one true:

```md
<!-- flowatlas:overview sections="services,crossings" -->
<!-- /flowatlas:overview -->
```

`flowatlas docs --write` fills it, with its headings two levels down, and
`flowatlas docs --check` fails when the project's structure changed since: a
service, which pairs cross and by what kind, a store two services write, a
single thread. A count moving, a route added, does not fail it, or the page
would be red every week. `sections` takes the names above; `service` keeps one
service.

A store two services write is also a `doctor` note (`store-shared`), one row
per writer, whose hint is the `only` rule a team writes when it is not the
design.

### `flowatlas docs [paths...]`

Markdown kept true to the graph. A page names a flow, a channel or a symbol in
a block of two HTML comments - invisible wherever Markdown is rendered - and
`flowatlas docs --write` fills the space between them from the graph:

```md
<!-- flowatlas:flow id="POST /orders" view="sequence" -->
<!-- /flowatlas:flow -->
```

becomes the diagram `flow --format sequence` draws, with the closing marker
holding a fingerprint of what the diagram shows and, one per line, the steps
it covered:

```md
<!-- flowatlas:flow id="POST /orders" view="sequence" -->
…the diagram…
<!-- /flowatlas:flow fingerprint="4bb04c97"
["enters","caller","orders","POST /orders","",["type:@fx/contracts#CreateOrderDto"],"type:@fx/contracts#OrderDto"]
["emits","orders","channel:order.created","order.created","",["type:@fx/contracts#OrderDto"]]
-->
```

`flowatlas docs --check` then fails a pipeline when the flow a block describes
has changed since it was written, and says which steps were added or removed.
The fingerprint is of what the block shows, not of its text: node ids without
their positions, how each was reached and how sure the graph is, the type ids
carried in and out, in walk order, and the steps between services. Moving code
down a file or reformatting it changes nothing; a new step, a removed one or a
changed shape fails the check.

| Flag | Default | Does |
|---|---|---|
| `[paths...]` | `docs.files`, else every `*.md` under the configuration | Markdown files, directories or globs to read |
| `--check` | off | exit 1 when a block is `changed`, `gone` or `ambiguous`; 2 when a marker cannot be read |
| `--write` | off | regenerate the content between the markers of every block that names one node, in place |
| `--list` | off | every block with its id, view and state |
| `--format <name>` | `text` | `text`, `json`, or `github` (a `::warning` at each stale block's opening line) |
| `--config <path>`, `--db <path>` | found from the working directory | the project and the graph |

**Blocks.** `flow` names a way in, `channel` a channel (publishers and
handlers), `symbol` any node (what reaches it and what it reaches). `ref`
holds nothing: `<!-- flowatlas:ref id="orders#src/orders/orders.service.ts:OrdersService.create" -->`
before a mention in prose is checked to still name a node. An `id` is a node
id, an entry said aloud (`POST /orders`, `bot:order_confirm`), or a name that is
exactly one node's label; a channel may be named without `channel:`. A name
that matches nothing is never re-pointed at the nearest one: the block is
`gone`, with the nearest names. Attributes: `view`, `depth`, `max-nodes`
(default 60; 120 for `prompt`), `detail` (0 to 2, default 1) and `service`,
which says which service's route a name means when two serve it.

**Views.**

| View | What is written |
|---|---|
| `steps` (default) | the tree `flow` prints, in a `text` block |
| `mermaid` | the flowchart `flow --format mermaid` draws |
| `sequence` | the sequence diagram `flow --format sequence` and `diff` draw |
| `prompt` | the Markdown `describe_for_prompt` answers with and the page copies, its headings two levels down |
| `contract` | a table of each crossing with what it sends, gets back and what the handler takes, each shape's fields, and what the way in can fail with |
| `tour` | a numbered walkthrough, one line per step with its service and `file:line`, and a note slot under each |

**Tours.** Each step line carries its key (`<!-- step key="…" -->`, the node id
without a position). Whatever is written under a step line is that step's
note, and a regeneration puts it back under the step with the same key,
wherever the step now is. A note whose step left the flow is kept at the end of
the block under **Orphaned notes**, never deleted, and returns to its step if
the step does.

**States.** `ok`: the fingerprint is the graph's. `changed`: it is not, with
the steps added (`+`) and removed (`-`) since; a block written by hand, with no
fingerprint, is `changed` until it is written once. `gone`: the id names
nothing, with the nearest names. `ambiguous`: it names more than one node, each
named; nothing is written into it. A marker that cannot be read (unclosed,
opened inside another block, an unknown kind, attribute or view) is reported
with its line and its block skipped. Markers inside a fenced code block or a
code span are text about markers and are ignored.

**What it writes.** Only `--write` writes, only between flowatlas markers, only
in the files named or configured, and nothing when the content is already what
it would write. Every run writes `docs.json` beside the graph
(`docsFormatVersion: 1`: `files` read; `blocks`, each with `file`, `line`,
`kind`, `id`, `node`, `view`, `options`, `state`, `fingerprint`, `near`,
`candidates`; and `problems`, the markers that could not be read, each `{ file,
line, message }`), which the MCP server and `flowatlas visualise` read to say which
documents describe a node.

---

### `--format sarif`: findings for code scanning

`contracts`, `dead`, `cycles`, `rules`, `doctor`, `diff`, `check`, `spec diff`,
`spec --against` and `findings` write their findings as one SARIF 2.1.0 log, the format GitHub code scanning (and most
other code hosts) reads: each result is shown on the line it is about in a
pull request, stays open while the finding is there, and closes when it is
fixed. The log goes to stdout, or with `--output <file>` to the file, with one
line on stdout saying how many results of each level it holds. Uploading it is
the CI's job (`docs/ci.md`, "Code scanning"); flowatlas sends nothing anywhere,
and the format never changes an exit code.

Each command is one run under its own category, `automationDetails.id`
`flowatlas/<command>/`, so a job that uploads `doctor` and `contracts` keeps
two lists of alerts and neither upload closes the other's.

**Rules.** Every `ruleId` is a code flowatlas already uses, and the log lists
only the rules its results use, described from the same catalogue as the text
report's hints:

| `ruleId` | From | Level |
|---|---|---|
| a doctor reason (`dynamic-http-url`, `route-unguarded`, …) | `doctor`'s unresolved rows | gap or finding at `action` → `warning`, at `info` → `note`; a note row (P81) and a place with nothing to join are never written |
| `target-route-not-found`, `unknown-base-url-env`, … | `doctor`'s desync rows | `error` (said once, not again under its reason) |
| a marker code (`marker-emits-without-emit`, …) | `doctor`'s annotations | the marker's own: `error` or `warning` |
| `no-way-in` | `doctor`: a service nothing enters | `warning`, at the configuration line naming it |
| `missing_required`, `type_mismatch`, `optionality_mismatch`, `extra_field` | `contracts`, `doctor`, `diff`, `check` | the finding's severity, `info` → `note` |
| `finding/<kind>` (`finding/call-to-missing-route`, …) | `findings` (P384); the rule's `properties.precision` is the kind's | by precision: `high` → `error`, `medium` → `warning`, `low` → `note` |
| `rule/<name>` | `rules`, `doctor`, `diff`, `check` | the rule's severity, `info` → `note` |
| `dead-entry`, `dead-channel`, `dead-provider`, `dead-field` | `dead` | `note`; only actionable entries and `dead` / `likely-dead` verdicts |
| `cycle` | `cycles` | `warning` |
| `join/<kind>` (`join/target-gone`, `join/no-producer`, `join/no-target`) | `check`: a join deploying would lose, or a new request nothing deployed serves | `error` |
| `spec/<kind>` (`spec/endpoint-removed`, …) | `spec diff` and `spec --against` (categories `flowatlas/spec-diff/`, `flowatlas/spec-against/`) | the change's level, `info` → `note` |

**Where.** A path is written as the configuration's directory sees it: a row's
file under the directory its service's repository is in (`billing/src/x.ts`),
which is the path in a checkout of the whole project and the one
`doctor --format github` annotates. `originalUriBaseIds` names the root
(`%SRCROOT%`) and each service's directory under it. A contract finding is at
the sender's line with the receiver as a related location, linked from the
message; a rule violation is at its crossing hop with the target related and
its path as a code flow; a cycle is at the node it starts from with its hops as
a code flow; a route `dead` reports keeps the requests that could still reach
it as related locations. A row with no line is placed at its file with no
region, never at a guessed line; one with no file at the line of
`flowatlas.config.json` naming its service, or its rule.

For a project of several repositories uploaded one repository at a time,
`--sarif-root <dir>` writes every path relative to that checkout, and leaves out
a result whose place is in another one, counted in a notification
(`results-elsewhere`); run once per repository with its own directory.

**Fingerprints.** `partialFingerprints["flowatlas/v1"]` is a hash of the key
the baseline already uses for that kind of finding - `unresolvedKey` for a
doctor row, a rule violation's key, a node id without its line for a dead row,
a cycle's members. A contract finding is in no baseline: its key is the one
`diff` compares by, the two ends and the functions they stand in, which half of
the exchange, the kind, the type and the field. `primaryLocationLineHash`, the
one GitHub matches alerts on, is written from the same key with `:<n>` numbering
the results that share it, in the order of the file. The key of a contract
finding carries no line, also where a function has no name of its own and its id
has the line instead (`POST /checkout@14`), so moving one keeps its alert;
changing what it is about, or the name of its function, makes a new one.

**Baseline and excuses.** `doctor` marks a row or rule violation the baseline
holds `baselineState: "unchanged"` and one it does not `"new"`. A row
`accepted.json` names, a violation it excused (`accept rule:<name>`) and a
contract finding `@ContractIgnore` or `contracts.ignoreEdges` excused are
written with `suppressions` (`external`, or `inSource` for the annotation) and
the note, so code scanning shows them dismissed rather than new. `diff` writes
only what the revision did: the contract findings and rule violations it
introduced (`new`, on the head side) and the ones it fixed (`absent`, where
they were on the base side).

**Size.** A log holds at most 5,000 results, the most severe first (what code
scanning shows of a run), unless `--max-nodes` (`--max` on `dead` and
`cycles`) says otherwise, and never more than 25,000 (what it accepts); with
`--format sarif`, `doctor` names every place up to that bound rather than six
per reason. A cut is said in `invocations[0].toolExecutionNotifications`
(`results-cut`) with how many were left out and the JSON file that has them
all. `--sarif-level warning` leaves the notes out.

## Configuration

Every key of `flowatlas.config.json`. Only `services` has no default.

### `services[]`

| Key | Type | Default | Means |
|---|---|---|---|
| `name` | string | required | what this service is called everywhere else |
| `repo` | string | required unless `document` is given | path to the repository, relative to this file or absolute. A service has a `repo` or a `document`, never both |
| `type` | string | required for a repository | which reader opens it: `nestjs`, `medusa`, `nextjs`, `sveltekit`, `nuxt`, `remix`, `react-router`, `strapi`, `gatsby`, `express`, `fastify` or `koa` for anything with a server in it, `grpc` for a gRPC server written on `@grpc/grpc-js`, `worker` for a process on a broker's client alone (P415), `lambda` for functions whose ways in are declared in Terraform, `angular`, `react`, `vue` or `svelte` for a repository that is only a browser, `browser` for plain pages and scripts with no framework (P284), `fastapi` for a Python service written with FastAPI (P435). Anything else is skipped and `build` says which type to set |
| `baseUrlEnv` | string[] | `[]` | settings keys other services use to address this one |
| `baseUrlAt` | object[] | `[]` | places in the code whose address is this service and is not written there: `[{ "service"?, "file"?, "variable"? }]`, `file` a path or a glob in the service that asks, `variable` the name the address stands in. At least `file` or `variable` ([below](#services)) |
| `apiBaseEnv` | string[] | found in the environment files | for a browser: which of its settings keys hold an address, when they are not found |
| `hosts` | string[] | `[]` | hosts this service is reached at, as `host` or `host:port` (`["orders.example.com"]`), for a base address read from a repository's files to be matched against beside the service's name |
| `aliases` | string[] | `[]` | other names the service is known by: the short name an annotation uses (`@CallsService('catalog', …)` for `catalog-api`), the name its worker is deployed under (a service binding's target), a host. Wherever a service is named — an annotation, `apiTarget`, a binding, a base address's host — an alias is the service. Unique across every name and alias; matched exactly, never by prefix |
| `tags` | string[] | `[]` | names an architecture rule can select the service by: `frontend`, `edge`, `domain:payments`. A tag is a name only; nothing is inferred from it ([`rules`](#rules)) |
| `catalog` | object | none | what a software catalogue says of the service and the code cannot, for [`export`](#flowatlas-export-backstagestructurizr): `{ "owner", "lifecycle", "system", "description", "sourceUrl" }`, every key optional. Written as given; an owner or lifecycle nobody gave is `unknown`, and nothing is guessed from the code |
| `apiTarget` | object | `{}` | for a browser: which service each of those keys points at, as `{ "apiUrl": "admin-api" }` |
| `document` | object | none | a document that *declares* this service, for an end nothing here can read: `{ "kind": "openapi" \| "asyncapi" \| "graphql" \| "protobuf", "path": … }`, path relative to this file; a `graphql` document is SDL or an introspection result; a `protobuf` one is a `.proto` file, and `"services": ["shop.CartService"]` names the services of it this one answers where it declares several |
| `openapi` | string | none | the older spelling of `{ "kind": "openapi", "path": … }`, still read |
| `apiDocuments` | object[] | none | API documents the repository commits by hand, each compared with the one written from the code by `contracts` and [`spec --against`](#flowatlas-spec---against-servicefile-a-committed-document-against-the-code): `[{ "kind": "openapi" \| "asyncapi", "path": …, "application"? }]`, path relative to this file. Nothing is taken from them; refused on a service a `document` declares |
| `tsconfig` | string | found in the repository | which TypeScript configuration to parse with |
| `bootstrap` | string | `src/main.ts` | the application entry file, when it is elsewhere |
| `infra.vars` | string[] | none | for a service read from Terraform: the variable files a deployment is read with, in order, relative to the service's directory (`["infra/env/dev.tfvars"]`). Without it, a name two files set differently is reported, never picked |
| `infra.options` | object | none | the values a deployment is run with that no file holds, what a command line would pass: a stage, a region, a context value (`{ "stage": "prod" }`, read as `${opt:stage}`, `--context stage=prod` and the like). Without one, a reader takes what the deployment's own files fall back to, and otherwise says the value is not read |
| `readTestDirectories` | string[] | `[]` | directories named like tests (`test`, `tests`, `e2e`, `fixtures`, `cypress`, `playwright`, `__tests__`, `__mocks__`, `__snapshots__`, `__fixtures__`) that hold code the application runs, relative to the service's directory: `["src/fixtures"]` |
| `submodules` | object | none | which git submodules below the service are part of it, by path relative to its directory: `{ "libs/pricing": "part", "tools/admin": "apart" }`. One not named is part of it unless it is certainly an application of its own. 0.8.1 and earlier reject a configuration that has it: update first |
| `builtInShapes` | boolean | project setting | whether the reader's built-in declaration shapes stand in for packages this service has not installed; `false` turns them off for this service alone |
| `shapes` | string[] | none | shape files this service reads beside the project's, as paths or globs relative to the configuration (the grammar under `accept`, *Globs*); added to the project's list |
| `patterns` | string[] | none | pattern files this service reads beside the project's, as paths or globs relative to the configuration; added to the project's list |
| `packageSources` | boolean or `"services"` | project setting | where this service reads the source of a package it has not installed; overrides the project setting |

**A directory named like tests is not read, and says so.** Test code is left out
of every graph: a file whose name marks it (`a.test.ts`, `a.spec.ts`,
`a.integration-test.ts`, `a.e2e.ts`) silently, and a directory with one of the
names above with one `test-directory-skipped` row, at level `info`, naming the
directory and how many source files it held. The name is a guess that is right
for nearly every repository. When it is wrong, because a `fixtures` or `e2e`
directory holds code the application runs, name it under `readTestDirectories`
and it is read like any other.

**`baseUrlEnv` is what turns a request into an edge.** When a request's address
is rooted at one of these keys, it resolves to that service's route. A key two
services both claim resolves to neither, and says so.

**A Python service's setting is named as its environment has it (P439).** A
field `orders_url` of a settings class with `env_prefix="shop_"` is
`SHOP_ORDERS_URL` here and in `baseUrlEnv`, and one with an alias is that alias:
in upper case, since Pydantic takes a name in any case, unless the class says
`case_sensitive=True`. A path is joined to a client's base as the library does
it: `httpx` puts it behind the base's own path, `aiohttp` and `urljoin` put a
path that begins with `/` in its place (next paragraph). The edge is
`heuristic` too where a setting with a path for its
default (`API_PREFIX`, `/api/v1`) stands in front of a path on a client with a
base, and for `httpx2` over a base with a path of its own, which is joined as `httpx` does
it and of which its documentation says nothing
(`fixtures/python-requests`).

**A path that begins with a slash replaces the path of its base (R248).**
`new URL('/orders', base)`, `urljoin(base, "/orders")` and a session of
`aiohttp` join by RFC 3986, and text put together does not. With
`ORDERS_URL=http://localhost:3000/api`:

| Written | Asks for |
|---|---|
| `new URL('/orders', process.env.ORDERS_URL)` | `/orders` |
| `new URL('orders', process.env.ORDERS_URL)` | `/orders`: what follows the last slash of the base is replaced. `/api/orders` where the value ends in a slash |
| `` `${process.env.ORDERS_URL}/orders` `` | `/api/orders` |

The request's node says which part of the setting's path is dropped,
`meta.basePathDropped`: `all`, or `last` for the last segment. A graph without
the word is joined as before. Where nothing says what the setting holds, a
request that drops the last segment is joined as if the value ended in a slash,
`heuristic`. A request that drops the stage of an API Gateway address
(`https://<id>.execute-api.<region>.amazonaws.com/dev`) reaches no route of that
API: it is a `target-route-not-found` row naming the setting.

**An address the code does not say, `baseUrlAt` (R245).** Where the path is
written and the address comes from a row of a table, a list or a parameter -
`` fetch(`${url}/predict`) ``, `requests.post(f"{url}/predict")` - the method and
the path are read, `meta.baseUnread` names what the address stands in, and
nothing is joined. The `dynamic-http-url` row (`api-path-dynamic` in a browser)
names the services that serve that method and path, as services that may be
asked and never as an edge, and gives the entry to copy. Where the address is
always one service's, say so on that service:

```json
{ "name": "scoring", "repo": "./scoring", "type": "fastapi",
  "baseUrlAt": [{ "service": "shop", "file": "src/scores.ts", "variable": "url" }] }
```

`service` is who asks, `file` a path or a glob in it, `variable` the name; what is
left out matches any. The request is then joined, `via: "declaredBase"`
(`declared-base` in a browser), with the confidence `marker`. It counts only where
nobody read the address: one that was read is joined by what was read. A request
two services claim is joined to neither, and one whose service has no such route
is a row that says so. An entry no such request is at is a `base-url-at-unmatched`
note, and a line of the build's output. `fixtures/bases-not-read` shows each case, in TypeScript
and Python. 0.8.1 and earlier reject a configuration that has the key: update first.

**A function URL needs no `baseUrlEnv`.** A request rooted at a setting no
service claims - `fetch(process.env.CARD_LOOKUP_URL + '/cards')`, or the same as
a template - is asked of the functions that run it: one deployed with that
setting set to a function URL (`aws_lambda_function_url.x.function_url`,
directly or through a module's output) reaches that function's `ALL /*` entry,
`via: "functionUrl"` with the setting as `meta.variable`. The edge is `static`
where the path was read and `heuristic` where it was not, since the URL answers
every path either way (`fixtures/lambda-terraform-destinations`).

**A setting nobody claims is read from what the repositories write down.** Where
no service lists the setting under `baseUrlEnv` and it holds no function URL, its
value is looked for, strongest first: the environment a function that runs the
request is deployed with (that alone, where it says); otherwise the files at the
top of the caller's repository - `.env.example`, `.env.sample`, `.env.template`,
`.env.development`, the `environment:` and `env_file:` of the compose container
built from it (in its own `docker-compose*.yml`, one beside this file, or one at
the top of the workspace it is a package of), `serverless.yml`
`provider.environment` and `functions.*.environment`, a worker's
`wrangler.json`, `wrangler.jsonc` or `wrangler.toml` `vars`, and an Angular
application's environment files (`environment.ts` and `environment.<name>.ts`
in `src/environments` or the `environments` folder under each project's
`sourceRoot` in `angular.json`), each text value of the
exported object kept under the key the code reads (`apiUrl`, `auth.issuer`) and
a file a configuration swaps in naming its environment (P280) - and the
code's own fallback, `process.env.X ?? 'http://…'`, `|| '…'`,
`config.get('X', '…')`, or a settings factory's (`registerAs('orders', () => ({
url: process.env.ORDERS_URL ?? '…' }))`, which also makes `orders.url` the
variable `ORDERS_URL`). `.env`, `.env.local` and the files for any other
environment are read for the names they set and never for a value. Only an
address is kept, and of it only the scheme, the host and the path: a setting
whose name says it is a secret, a value with credentials, a query or a token in
its path, and anything that is not an `http`, `https`, `ws` or `arn:` address are
dropped before anything is stored.

An address written in the code is kept with its query, and without a user name
and a password (`http://user:password@host/path` is kept as `http://host/path`),
in the graph, whether code or a document says it, and in the code a message
quotes or `flow --detail 3` shows. A name alone goes from a web address, where it
is a token as often as a name, and stays in any other (`s3://bucket@region/key`).
Where it cannot be told where the password ends, a slash in it unescaped, the
address is left out and the request is said to be unread; a password in capitals
or digits before that slash reads as a port and is not recognised, nor one
before a host of one word under a scheme that is neither the web's nor a known
store's or broker's.

The default of a setting whose name says it is a secret is said to be there, and
not what it is (R247). A name that says something of a secret is none:
`TOKEN_PATH`, `API_KEY_NAME`, `TOKEN_SERVICE_HOST`. Its default is kept, unless it
reads like the secret itself: twelve letters and digits or more in a row, with
both in it, and no slash, dot, colon or space in the value
(`TOKEN_PATH ?? 'a1b2c3d4e5f6'`). For a host, a name or a prefix, words with a
number of up to four digits after them (`tokenservice01`) are kept (R249).

Of a query the names stay, and a value whose name says it is a secret is `…`:
`?token=secret&page=1` is kept as `?token=…&page=1`. The names are the ones that
make a setting a secret: `token`, `key`, `secret`, `password`, `signature`, `sig`,
`sas` and their like as a word of the name, so `api_key` and `X-Amz-Signature` but
not `keyword`, and not a name that says something of a secret: one that ends in
`path`, `host`, `url`, `prefix`, `ttl` or `max_age` (`ACCESS_TOKEN_MAX_AGE`),
`next_token`, `sort_key`, `idempotency-key`. A value that is code stays
(`?token=${token}`). In code a message quotes or an answer shows, so do the names
and not the values of a header (`'x-api-key': '…'`, `Authorization: 'Bearer …'`),
of a field among `headers`, `params`, `query` or `auth`, of `curl -u user:…`, and
of what stands in for a setting (`process.env.DB_PASS ?? '…'`,
`DB_PASS: z.string().default('…')`), in Python also of the default of a field or a
parameter with a type (`db_password: str = "…"`, `= Field(default="…")`), of an
argument given by its name (`connect(password="…")`) and of
`auth=("user", "…")` (R258). Such code is otherwise as written: a password in
a statement of its own (`password = "…"`), in a field of another object, or in an
address put together with `.concat` or `.join`, is in it (R249).

What a row says it could not read - a channel, a query, a request, a route, a way in, a
call, a guard, a provider, an address on a screen - quotes the code without any value that is
handed to a call in it, also where nothing says that it is a secret (R264):
`connect({ pin: '1234' }).topic` is `connect({ pin: '…' }).topic …#3f`. The names of
functions, variables and settings stay (`this.config.get('ORDERS_TOPIC', '…')`), and so does a
text that is the name, the address or the table itself, or a part of it:
`` `orders.${key('…')}` ``, `fetch('https://shop.example/' + pathFor('…'))`,
`db.collection('orders')`. Options, headers and bodies go. Of a template that is handed to a
call the code stays and the text between goes, `` open(`${this.config.get('ORDERS_URL')}…`) ``.
Where the request is made by a function of your own, what a caller hands it goes too: only the
call that asks the network says an address. The two characters after `…#` are
one of 256 marks made of what was left out, as `valuesMark`
[is](#one-channel-name-for-two-things), so a value that is changed is still a row that is
new. A SARIF log has no mark, neither in a message nor in the hash of a row, so a changed
value is no new alert there. Where two rows of a file differ in the value alone, an alert that
was dismissed on one of them may stand on the other later.

What the graph and `flowatlas.baseline.json` give away of a value is the mark: whoever has a
list of passwords to try can strike out all but one in 256, and more than that where one
password is inside several longer texts that differ.

A value is still in these places:

- the default of a setting, `config.get('ORDERS_TOPIC', 'orders')`, is kept with the setting;
- what was read is named as it is written: a guard `AuthGuard('jwt')`, a middleware, a pipe, a
  provider's token, what a click on a screen runs, and the type of a body that is a text itself;
- `flowatlas patterns suggest` and `patterns explain` print code as it is written. Read a draft
  before you commit it.

A changed value is not seen everywhere: a row of a Python service has no mark; one with a
password that is hidden by its name (`authorization: '…'`) has none for it; and a comment within
a quoted call counts as a change once, when the graph of 0.8.1 is compared with the first new one.

0.8.1 and earlier wrote these values into their rows, and a graph of theirs shows them until you
build again. Accept again with `flowatlas doctor --accept`, and delete `cache/` in the output
directory and the reports there that are not written again (`doctor.json`, `diff.json`): a build
does not take these values out of them.

A graph and a baseline written since say that they are without these values, service by service
(`valuesLeftOut`, [formats](formats.md#values-in-quoted-code)). Two of them are compared as they
are: every change of a row is one. Only the keys of an older `flowatlas.baseline.json`, and the
rows and ids of an older graph `diff` starts from, are compared without the values in them. One
that was cut in the middle, in an open bracket or quote or at a dot, a comma or an operator,
stands for the row that begins the same. A value that is whole before the cut is compared where no further one was cut off, since
there is one mark over all of them. One that was cut right behind a bracket or a name looks like a whole
one, and is listed once as new and once as gone. Accept again after the update, and this
is over.

None of this changes a file already written. A command that reads the `graph.db`
of an earlier version leaves the secrets out of what it shows; the file keeps them
until you build again. After updating from 0.8.1 or earlier build
over the output directory as it is, without `--service`. That writes the graph
and `stand-ins.json` anew and cleans the reports flowatlas left there and the
cached graphs of commits; `leftovers.json` says which files it looked at. A build
of one service cleans the graphs of the others too. Do not delete the directory
for it: `accepted.json`, the gaps you accepted with their notes, is in it. Write
again or delete what a build does not write: `spec/`, `export/` and
`flowatlas-graph.tgz` in the directory, the page of `visualise`, and what was
written elsewhere with `--out` or `--output`. What is in `pulled/` is cleaned by a
new `flowatlas pull`, and a graph published by 0.8.1 or earlier is to be
published again. One thing stays in an old report or cached graph: a piece of a
password with a slash in it, at which 0.8.1 or earlier cut the address in two. If
you have such an address, copy `accepted.json` elsewhere, delete the directory,
put the file back in it and build. The keys of
`flowatlas.baseline.json` quote code too: they are read without the secrets in
them, and `flowatlas doctor --accept` writes the file without them. The one
committed before stays in git's history, so change a secret that was in it.

The host is then matched against the configured services: a service's name, its
`hosts`, the names a compose file gives the container built from it, and
`localhost:<port>` for a port the compose file publishes or the service's own
example files run it on, or, where no file says, the port its code listens on,
asked as a request written to that port is (see *Where a server listens* below,
P292). One service named by every value is the answer, joined
`via: "baseUrlValue"`, `heuristic` (`static` where the value is the one the
function is deployed with), with `baseUrl` and `baseUrlFrom` on the edge and on
the request and one `base-url-from-files` row at level `info` per value taken. A
host outside the project is a third party, drawn as one. Values naming two
services, or none, stay an `unknown-base-url-env` row that says which values
were found where, and which files set the setting without being read. A setting
nothing gives a value whose name is the name of exactly one service
(`ORDERS_SERVICE_URL` for `orders`) is taken as that service, `heuristic`, with
a `base-url-from-name` row; a browser's request too, after `apiTarget`, the
prefix a build requires of a setting it hands the browser (`VITE_`,
`NEXT_PUBLIC_`, `REACT_APP_` and kin) being no word of the name (P292). A
package of an npm, yarn or pnpm workspace is also given what the environment
files at the workspace's top say for the settings its own files do not, the
nearer file winning as for dotenv; only values and names, so a port written
there is no package's own (P283, `fixtures/workspace-env-greedy-sides`).
`settingFiles.read: false` turns all of it off; `settingFiles.environment`
chooses one environment where files name several
(`fixtures/multi-repo-base-urls`).

**A base read from several settings.** An address rooted at a chain,
`process.env.ORDERS_URL || process.env.LEGACY_URL || 'http://localhost:4300'`
(`??` alike, however long, written in place or in a constant), is rooted at its
first operand that reads a setting; each later setting is where it goes next,
kept in order as `baseUrlAlso`, its values and its claimant asked where nobody
claims the ones before, and the text the chain ends in is its fallback,
`baseUrlDefault`, with `baseUrlDefaultFrom` naming the module it is written in
where that is not the request's. A browser's request carries them as one
between services does (P292, P296). A condition nobody settles whose branches
read different settings - written in place, held in a constant, or returned by
a helper - is rooted at the first branch's setting with every branch's in
`baseUrlEither`, the path as far as the branches agree, and the address a guess;
one setting on both sides is that setting, the path they agree on with the rest
a hole (P302). A function of the repository the setting is handed through is
read with its parameters bound to the call's arguments: one that only reshapes
what it is handed - every return the parameter, the parameter with a path after
it or after a scheme (`` `https://${url}` ``), or no value (`''`, `null`,
`undefined`) - is the setting, another text it returns its fallback; a return
its arguments rule out is passed over, returns nothing chooses between are read
together as a condition's branches are, a function an object holds is read as a
plain one, and one called with nothing is the setting it returns, a parameter
it is not handed at its default (P292, P296, P302). A constant that writes a
path after its setting (`${base}/admin`) keeps that path.

Each of those settings is claimed through its own key or, where nobody claims
that, through the variable a settings factory builds the key from
(`baseUrlVariable` for the first, `baseUrlVariables` for each one after it), and
the values are looked up the same way. Where they name more than one service,
each is asked whether it serves the request, between services and from a
browser alike (P309, P313). A chain is asked in order: where the first
setting's claimant serves the request the join is the one it always was; where
it does not, the first later setting with a claimant serving it is the answer,
`heuristic`, with `meta.chosenAmong` on the edge naming each claim
(`LEGACY_URL (legacy)`); several of that setting's claimants serving it are an
`ambiguous-route-target` row naming each setting and service, saying the base is
read from the first of them that is set; and nobody serving it leaves the first
claimant's answer. A condition's branches are asked together, every
claimant of every branch's setting at once, a setting several services claim
naming each: one serving the request is the join, a guess with
`meta.chosenAmong`, several the row (chosen by a condition nobody settles), none
the first branch's claimant. A condition later in a chain, `A || (isProd ? B
: C)`, is one tier of its branches after `A`, written `baseUrlAlsoTiers`:
both branches' claimants are asked alike, and both serving the request is
the row (P325, `fixtures/chain-condition-tier-container-env`), where the
branch written first used to win. A chain after a condition, `(isProd ? A :
B) || C`, reads `C` as the tier after the condition's, as a plain chain
does. A setting several services claim, alone or first in a chain, is a
tier like any other (P319): each claimant is asked whether it serves the
request, one serving it the join, a guess with `meta.chosenAmong` naming
each claim; several an `ambiguous-route-target` row saying the setting is
one several services claim; none the `unknown-base-url-env` row naming
them, as before. Only a first setting one service claims keeps the plain
join (`fixtures/settings-chains-paired-calls`,
`fixtures/settings-branches-helpers`, `fixtures/branch-settings-offered-ports`,
`fixtures/chain-candidates-written-fallback`,
`fixtures/claimants-nested-chain-env-port`).

**A value that is a whole address is where the request goes.** A request made
to exactly what a setting holds — `fetch(process.env.REINDEX_URL, { method:
'POST' })` — or to it plus a suffix, whose value has a path
(`https://catalog.internal/items/reindex`), asks for that path: it is joined to
`POST /items/reindex` of the service the host names, `via: "baseUrlValue"`.
Where the value's path answers nothing and the request's own path does, the
value's path is a mount in front of the service and the join made without it
stands.

**A value whose host no service is reached at.** Where a setting's values name
a host outside the project and agree on the path written after it
(`https://edge.example.test/shop-api`), the request is asked under that path
before anything else. A browser's request nothing serves there is asked by its
route alone (P280). A server's request joins the one service serving
it under the value's path, `heuristic`, `via: "externalValuePath"` (P285); where
the value has no path, or nothing is served under it, the one service serving
the request's own path, the same guess (P296, P301). Several serving it, under
the value's path or by its own, are an `ambiguous-route-target` row naming them,
and none leaves the host a third party's. Values that disagree on the path
decide nothing (P292), and a GraphQL operation is left to the endpoint rule.

**A worker's service binding is a request to the worker it is bound to.**
`env.CATALOG.fetch(input, init?)` — and `this.env.CATALOG.fetch`,
`c.env.CATALOG.fetch` — is an `http_out` with `meta.binding: "CATALOG"`, its path
read from `input` (a URL whose host is ignored, a `Request` built from one, or a
path) and its verb from `init`. The binding is recognised by the receiver's type
(`Fetcher`), or, with the types not installed, by its shape alone, an upper-case
property of an `env`. The worker's `wrangler.json`, `wrangler.jsonc` or
`wrangler.toml` `services: [{ binding, service, entrypoint? }]` (and
`env.<name>.services`, chosen like `vars` by `settingFiles.environment`) says
which worker the name reaches; that worker is the configured service named or
aliased so, or whose own wrangler file deploys it under that `name`. The join is
`static`, `via: "serviceBinding"`. A binding to a worker no service is, or one no
wrangler file of the caller declares, is a `service-binding-unknown` row; a
request recognised by its shape alone and declared nowhere is left alone, since
it may not be a binding at all. Service-binding RPC (`env.X.someMethod()`) is
not read.

**A verb a wrapper is handed is read at each caller.** A client that takes the
verb as an argument — `this.req('PATCH', path, body)` into `fetch(base + path, {
method })`, or `http.request(method, url)` in a browser — writes one request for
every verb it will ever send. Each caller is credited with the verb it hands in,
read the way a segment is (a literal, a `const`, an enum member, a member of an
`as const` object, a parameter's default), out through further wrappers, along
the same calls its address was followed through. A caller that hands in
something nothing can read keeps the request with its verb unread, an
`api-method-dynamic` row, and joins nothing; it used to be read as `GET`. A
parameter a caller leaves out is its default: `url(suffix = '')` called as
`url()` is the base path.

**A verb read out of the options a wrapper is handed** (R179) is read at each
caller the same way: `send(path, payload?, init?)` sending `fetch(path, { method,
...init })` with `const method = init?.method || 'POST'` (or `??`, or the
expression written in place) sends `POST` where a caller hands no options,
`undefined` or an object writing no `method`, and the verb an object writes
where it writes one (in place or held by a `const`). Options nothing can read,
or an object spreading another that may carry the member, keep the verb unread
with an `api-method-dynamic` row. The browser reader and the server reader both
read it, along the calls the address was followed out through; a request whose
address is settled where it is written and whose options are still a parameter
there is not followed further out for its verb.

**A request handed in as one object** (P269) is read at each caller too: a
wrapper that takes the members it needs out where its parameter is written,
``({ url = '', method = 'GET', body }: Options) => fetch(`${url}?…`, { method
})``, is called as ``request({ url: `${basePath}/orders`, method: 'POST' })``,
and each caller's address is the `url` it writes and its verb the `method` it
writes or the pattern's default. A caller that hands the object on from a
parameter of its own is followed further out; an object nothing here wrote, or
one spreading another that may carry the member, leaves the request at the
wrapper. A caller written in a method of an object a function hands back
(`const Api = () => ({ list() { return request(…) } })`) is that function's,
in the server reader as in the browser reader; a body annotated with
`@CallsService` or `@flowatlas-calls` keeps its requests, which the annotation
answers. A name taken out of the settings where it is declared - `const {
ORDERS_URL = '' } = process.env`, `import.meta.env`, or a settings root - is
that setting read, with its default.

**Two APIs at one address are two entries.** Where two APIs (REST, HTTP or
WebSocket) or two load balancers of one deployment serve the same method and
path, each route is keyed with its API's name, `GET:/status@api:library-loans-api`;
a route no other API of the deployment serves keeps its plain key. A stage or a
base path already sits in the path, so two APIs mapped apart never meet here. A
request reaching such an address through a `baseUrlEnv` setting is joined to the
API whose name shares the most words with the setting's, generic words (`api`,
`url`, `lb`...) aside: `LOANS_API_URL` means `library-loans-api`. That is a
guess, drawn `heuristic` with `via: "apiName"` and a `route-api-guessed` row at
`info`; a name that settles nothing (`BRANCH_URL`) joins nothing and is an
`ambiguous-route-api` row naming the APIs (`fixtures/lambda-terraform-shared-paths`).

An API whose name is not read (a variable with no value) is keyed by its
declaration's address instead, `GET:/hours@api:aws_apigatewayv2_api.desk_hours`,
and still kept apart; its address's last word is what a setting's name is
compared with. Two listeners of one load balancer that send the same method and
path to different targets are kept apart by the listener as well,
`GET:/health@api:staff-lb@listener:HTTPS:443` (its protocol and port, or its
address where neither is read); listeners that send it to one target are one
route, since a caller reaches the same code on either port. A setting naming
such a load balancer narrows the request to its listeners' routes and is an
`ambiguous-route` row naming them. Routes are kept apart across every
deployment a repository is read from, and a route hung from another
repository's point that lands where a route of another API already is keeps
both apart the same way. A `@CallsService` annotation names a service, not one
of its APIs: where its route is served by several, the call's base URL setting,
else the service's name, chooses as above, with the same `route-api-guessed`
and `ambiguous-route-api` rows.

**A relative request needs no configuration at all.** `fetch('/api/thing')` names
no service and is rooted at no key, because it means the server the page came
from. Such a request is resolved against the routes of the service it was written
in, before any search of the others, and the edge says `via: "same-service"` with
`confidence: "static"` — a path matching a route in the same repository is one
reading of one directory rather than a guess between services. A frontend that
serves routes of its own and calls somebody else's is unaffected: where its own
service answers nothing, the search goes on exactly as before, and where nothing
anywhere answers, the row says so and names the verbs that path does answer.

**A request both halves of a full-stack application read is drawn on the side
it runs on (P283).** In a repository a server reader and a browser reader both
open (Remix, React Router, Next, SvelteKit, a server with screens of its own),
every request is read twice, as a browser's (`ui_api_call`) and as one between
services (`http_out`). Each is kept once: on the side its file says - `*.server.*`,
a `.server/` folder, SvelteKit's `+server.*` and `lib/server/`, `'use server'`
or an import of `server-only` for the server; `*.client.*`, a `.client/`
folder, `'use client'` or `client-only` for the browser - or else on the side
of what reaches the function making it: a way in's handler, a route module's
`loader`, `action` or `headers` (the root's included), and Next's
`getServerSideProps` and kin on the server; a screen, what a click runs,
`clientLoader` and `clientAction` in the browser; a Next component under `app/`
not marked `'use client'` is a server component. Reached from both sides
(SvelteKit's universal `load`, Next's `getInitialProps`), or from nothing read,
both stay, each naming the other under `meta.sameCall`, and they go to one
target (P292): the browser's half follows the server's join, `via:
"same-call"`, as sure as that join, with `meta.sameCallVia` saying how it was
made; a join the configuration wrote for the browser (an annotation,
`apiTarget`) stands, and the server's half is moved to it, `via: "sameCall"`
(`fixtures/workspace-env-greedy-sides`, `fixtures/settings-chains-paired-calls`).

**A host the configuration names is that service.** A browser request whose
address names a host outright - written at the call, or the base of the client
instance it goes through (`axios.create({ baseURL: 'https://billing.example.test' })`)
- joins the service reached at that host: its name, an alias, or one of its
`hosts`. The edge says `via: "host"` and is `static`, as `apiTarget` is, because
the code names the host and the configuration says whose it is; the request is
then no third party, and the `external_api` node drawn for the host goes. A
host only a service's own setting files name joins `heuristic`
(`fixtures/client-instance-base`). Requests between services keep reading a
host written outright as a third party.

**An address read in part.** Text joined with `+` is read as the template it
spells, a setting at its opening included, and a condition with text on both
sides is one request per branch, two branches that differ only in the query
being the one address (P279, P280). A request whose path is read in part -
`/api/plugins/:param/add${…}` - joins a catch-all whose prefix its read
segments spell out, `heuristic`, where no route that spells its address out
could answer instead; otherwise it joins nothing and says so, an
`api-path-dynamic` row from a browser and a `dynamic-http-url` row between
services. An address that names its host is not joined this way (P279). A value
nobody read written straight after a host, `'https://shop.example.test' + path`
or `` `https://shop.example.test${version}/products` ``, is followed to each
caller's argument, a `+` chain split as the template it spells: a caller
handing a path is read there, under the host; one handing a port (`:4600`) or
the rest of the name (`.example`) - everything the value is followed to, each
caller's argument, a constant, a number, each side of a condition, being one -
keeps it in the host; otherwise the host is the text before it and the path is
unread (`/${…}/products`) and followed further out. One nobody hands a read
path stays where it is written with an `api-path-dynamic` or `dynamic-http-url`
row naming the host, never joined at the host's root. A port's place or the
middle of a name, a value written after `:`, `.` or `-`, is never taken for a
path, and a caller's port fills the host where the server reader splits the
address at a parameter (P308, P312, `fixtures/declared-queues-and-handed-paths`,
`fixtures/receivers-handed-on`).

**`document` is for the ends of a project nobody here can read.** A payment
provider, another team's service, something written in another language: there
is no repository to open and no extractor to choose, so the document is read
instead and its routes, its channels and its shapes land in the graph exactly as
a repository's would. Such a service has no `repo`, and the configuration is
refused if it has both, because source that can be read is read: the service
lives in the directory its document is in. `type` is left out, since no reader
runs.

```json
{ "name": "billing", "document": { "kind": "openapi", "path": "contracts/billing.json" } }
{ "name": "billing", "document": { "kind": "asyncapi", "path": "contracts/billing.asyncapi.json" } }
```

`kind` names the reader, and it is the only place the format is decided: an
unknown kind is refused by name, with the kinds there are. `openapi:
"contracts/billing.json"` still works and means exactly
`{ "kind": "openapi", "path": "contracts/billing.json" }`; write one or the
other, not both.

**An `asyncapi` document declares channels rather than routes.** Each operation
it sends on becomes a publisher and each one it receives becomes a handler, on the
same channel node a repository that was read lands on — so a publish in your
source and a consumer that only a document declares meet with nothing joining
them, and the contract check compares the payload as it compares any other.
Versions 2 and 3 are both read, including the fact that version 2's `publish`
means the service *receives*. `fixtures/multi-repo-asyncapi` is the worked
example.

Every node, every edge and every join into a declared service carries
`declared` confidence rather than `static`, because a declaration is somebody's
word for itself and an edge may not claim more than the weakest of its two ends.
`declared` is its own level, below `marker`: an annotation is written by
somebody who can see the code, a document by somebody who cannot see yours.
Nothing here can check a document against the running service, so `doctor`
reports how recently the document changed — against the newest commit among the
repositories that *were* read — under `document-age`, with the kind of document
named in the row rather than in the reason. That reason was spelled
`openapi-document-age` before there was a second kind of document; a project that
silenced the old spelling in `doctor.ignoreReasons` keeps it silenced, because
both spellings are recognised. That age is worked out when `doctor` runs rather
than recorded when the graph is built, because it is a question about today. `fixtures/multi-repo-declared` is the
worked example of a document that declares routes.

### Top level

| Key | Type | Default | Means |
|---|---|---|---|
| `sharedPackages` | string[] | `[]` | packages whose types are one declaration rather than two copies. An installed package's types are read with their fields only when it is named here, and it is compared from then on, so mismatches that were there all along can appear. A package of the service's own repository is read without that (`types.localPackages`); naming it says that it is one package for every repository that has it. A local one is read from its source, and from its `dist` only when it has none. A class both ends take from one state of a package is one type, also when only the server's reader reads its decorators: what `@IsOptional`, `@Exclude` and `@Expose` say counts for the server, and a client is compared by what it writes. Services of one repository that read one file in one state have one type, whatever their compiler options. In two repositories, two installs or two states it is two copies where any type it leads to differs or cannot be resolved; a type of a package not named here counts by its package and name. A field `@Expose({ name })` renames in such a class is a warning where the other end has it under its other name, since a transform decides which; with neither name, or with another type, it is an error. A type in no package of its own - one `package.json` at the root for several applications - is read either way, by each service for itself (R235) |
| `builtInShapes` | boolean | `true` | where a repository has not installed `rxjs`, `@nestjs/common`, `@nestjs/core`, `@nestjs/microservices` or `@nestjs/passport` (read by the server reader), or `rxjs`, `@angular/core` or `@angular/common/http` (read by the Angular reader), read a few hand-written declarations of their public surface in their place, so `ClientsModule.register` tokens, `ClientProxy` calls, passport's `AuthGuard`, Angular's decorators and `HttpClient`, and `Observable<T>` returns resolve; an installed package always wins. `false` turns them off |
| `shapes` | string[] | none | shape files of the project's own: paths or globs of `.d.ts` files, relative to this configuration, each holding `declare module '<package>' { ... }` blocks. Read in memory, never run and never written, for a package that is neither installed nor the source of a repository read here; a block wins over a reader's built-in shape of the same package. `flowatlas shapes --suggest --out <dir>` writes starters |
| `patterns` | string[] | none | pattern files of the project's own: paths or globs of `.yml` / `.yaml` files, relative to this configuration, each a list of rules that say in code what a call of an in-house wrapper is (see [Your own extraction patterns](#your-own-extraction-patterns)). Compiled into the descriptions under `adapters` and read as those are; `flowatlas patterns test` runs each rule's tests |
| `packageSources` | boolean or `"services"` | `true` | where an import of a package that is not installed is read from: `true` for the source of a configured repository, a workspace member of one, or a directory directly under the configuration whose `package.json` `name` is the package; `"services"` for configured repositories and their members alone; `false` for nowhere. Types only; an installed package always wins |
| `settingFiles.read` | boolean | `true` | whether a base address and an address waiting on the environment are completed from what the repositories' own files and the code's own fallbacks say a setting is; only addresses are kept, never a secret |
| `settingFiles.environment` | string | none | the environment read where files name several (`.env.development` and `.env.staging`, `docker-compose.prod.yml`, a worker's `env.<name>.vars`): that environment's files, and the files for none in particular; also the cluster overlay whose folder is named for it and the chart install whose values file is (P260) |
| `settingFiles.overlays` | string[] | none | the kustomization overlays to read where several build on one base (P260), folders relative to this file |
| `settingFiles.chartValues` | object | none | the values files a chart is installed with (P260), by the chart's folder relative to this file, each file relative to it too; read over the chart's own `values.yaml`, in place of what an install command gives |
| `output` | string | `.flowatlas` | where everything a build writes goes, relative to this file: the three outputs, the cache and each service's own graph under `services/`. Nothing is written into the repositories |
| `types.maxDepth` | number | `3` | how deep an anonymous shape is written out before it becomes `object`, counted from the named type it is in |
| `types.localPackages` | boolean | `true` | whether the types of the packages of a service's own repository are read with their fields though `sharedPackages` does not list them (R256). `false` leaves such a type its name alone. 0.8.1 and earlier refuse a configuration with this key |
| `contracts.depth` | number | `3` | how far into nested shapes `flowatlas contracts` compares |
| `contracts.rules.disable` | string[] | `[]` | rules about the JSON wire this project's wire does not follow |
| `contracts.ignoreEdges` | string[] | `[]` | boundaries whose drift is deliberate, as `from\|type\|to`, for code you cannot annotate |
| `deployed.file` | string | `flowatlas.deployed.json` beside this file | the pins file `flowatlas check --env` reads and `flowatlas deployed set` writes: which ref of each service runs in each environment, relative to this file |
| `doctor.baseline` | string | `flowatlas.baseline.json` beside this file | where the accepted numbers live, relative to this file |
| `doctor.ignoreReasons` | string[] | `[]` | reasons left out of the growth check. Their rows are still printed; only the number `--strict` compares is quieter. A renamed reason's old spelling is still recognised |
| `doctor.markers.warnAsError` | boolean | `false` | fail a strict run on a redundant annotation as well as a false one |
| `doctor.publicDecorators` | string[] | `["Public", "IsPublic", "AllowAnonymous", "SkipAuth"]` | decorators that mark a handler public on purpose, so `route-unguarded` leaves it out |
| `doctor.publicRoutes` | string[] | `[]` | routes public by decision, as `METHOD /path` with `*` for any run of characters (`* /api/health`, `GET /api/public/*`) |
| `doctor.nonGateWrappers` | string[] | `["ThrottlerGuard"]` | guards that refuse nobody for who they are, so a route behind only these is still `route-unguarded` |
| `doctor.skipGuardDecorators` | object | `{}` | decorators that switch a guard off for one handler through the reflector, each mapped to the guard classes it switches off (`{"SkipTenantAuth": ["TenantAuthGuard"]}`; `[]` = every guard); a route carrying one is audited as if those guards were absent |
| `callShape.conditionalWrites` | string[] | `[]` | functions or methods of your own that change a row only in the state it is expected in (a guarded transition, a compare-and-set): a loop whose every query goes through one is a `query-in-loop` note, not a likely N+1 |
| `callShape.perItemHosts` | string[] | `[]` | hosts that take one recipient per request: a loop whose every request goes to one is a note |
| `dead.infrastructure.paths` | string[] | `[]` | routes `flowatlas dead` lists as infrastructure, spelled as `doctor.publicRoutes` spells them (`POST /inbound/*`) |
| `dead.infrastructure.decorators` | string[] | `[]` | handler or controller decorators that mark a route as infrastructure |
| `dead.infrastructure.names` | string[] | `[]` | handler or controller names (`OpsController`, `OpsController.flush`) that mark a route as infrastructure |
| `dead.infrastructure.builtIn` | boolean | `true` | `false` turns the built-in probe, webhook, callback and well-known rules off; the three lists still apply |
| `callShape.boundedCalls` | string[] | `[]` | helpers of your own that split a list into chunks, beside the built-in `chunk`, `chunks`, `batches`, `inChunks` and `splitEvery`: a loop over what one returns is set aside |
| `docs.files` | string[] | every `*.md` under this file | the Markdown files `flowatlas docs` reads for blocks tied to flows: paths or globs, relative to this configuration. Files in the output directory and `node_modules` are never read |
| `rules` | object[] | `[]` | architecture rules: who may call, write, publish to or consume what ([`rules`](#rules)) |
| `rulesSettings.failOnHeuristic` | boolean | `false` | whether a violation along a guessed edge can fail `rules --fail-on`, `doctor --strict` and `diff --fail-on-rule-break`; it is always shown |
| `mcp.tools` | `"auto"` or `"all"` | `"auto"` | which tools the MCP server lists: `auto` those the project can answer (the run-time tools once an observed file is beside the graph, `check_rules` once `rules` holds one, …; see [which tools appear when](mcp.md#which-tools-appear-when)), `all` every tool |
| `mcp.include` | string[] | `[]` | tools listed whatever they need; each then answers for itself |
| `mcp.exclude` | string[] | `[]` | tools never listed; a call of one says it is turned off. A name in either list that is no tool, or a tool in both, stops `flowatlas mcp` at start with a configuration error naming it |
| `mcp.upfront` | string[] | the nine core tools | which core tools load upfront while `alwaysLoad` is on (P392): only these are marked, the rest load by ToolSearch. Only core tools, each once; `flowatlas mcp --upfront` says the same and comes first. `agents install` writes the list into the guide |
| `mcp.alwaysLoad` | boolean | `true` | whether the MCP server lists its nine core tools to load upfront in Claude Code (`_meta` `anthropic/alwaysLoad`), so a session needs no ToolSearch call for them; `false` leaves every tool deferred, as `flowatlas mcp --no-always-load` does, and `agents install` then writes the ToolSearch call into the guide ([the core tools, loaded upfront](mcp.md#the-core-tools-loaded-upfront)) |
| `mcp.resources` | boolean | `true` | whether the MCP server offers its `flowatlas://` resources (P430); `false` declares no resources capability and lists no resource or template, as `flowatlas mcp --no-resources` does, so Claude Code adds none of its tools to list or read resources for this server ([prompts and resources](mcp.md#prompts-and-resources)) |
| `mcp.rebuild` | `"off"` or `"on-change"` | `"off"` | `on-change`: an answer that finds its files changed starts a background build, says `rebuilding: true` in its `stale`, and the server reopens the new graph when it is written ([keeping it current](mcp.md#keeping-it-current)) |
| `mcp.pull` | `"off"` or `"on-start"` | `"off"` | `on-start`: with a `remote`, the server pulls the team's graph when it starts |
| `remote.url` | string | none | where the team's graph is pulled from: `gh:owner/repo/artifact`, an `https://` address, or a file ([team.md](team.md)); with it, a service whose repository is not checked out is allowed |
| `remote.tokenEnv` | string | none | the environment variable holding a token for an `https://` source, sent as `Authorization: Bearer` |
| `log.questions` | boolean | `false` | keep the [question log](#the-question-log) in `<output>/questions.jsonl`; `FLOWATLAS_LOG_QUESTIONS=1` does the same |
| `log.text` | boolean | `false` | keep a search's words in the log too |
| `log.maxBytes` | number | 5 MB | past it the log is moved to `questions.1.jsonl`, so at most two are kept |

**A path segment written as a closed set.** A segment whose type is a union of
string literals — `action: 'ship' | 'refund'` — is a segment that was
written down, in the type system rather than in the expression. Matching it as
a hole finds whatever route happens to have a parameter there, or a catch-all,
or nothing. It is now matched as each value as well: where every value reaches a
route the call joins to each of them, and where some do and some do not the
finding names the value nothing serves. A union of more than twelve values is a
domain rather than a choice — a currency, a locale, a status — and is read as a
hole, as is a segment typed `string`.

**Checks over the joined routes.** A build also records four findings no single
repository can see, as ordinary rows under `doctor`'s unresolved section:
`route-unguarded` (an HTTP route with no guard or middleware in front of it that
reaches stored data; a guard is read through a decorator of the project's own
that returns `applyDecorators(UseGuards(...), ...)`, one level deep; a route
whose reader says it did not read the middleware installed for a whole prefix is
listed at `info` instead, since a guard that may be there is not a hole),
`route-guard-skipped` (the same route, except that a decorator named under
`doctor.skipGuardDecorators` switches the guard off for it — somebody decided
this in writing on the handler, so it is listed at `info` and does not ask to be
written down a second time under `doctor.publicRoutes`), `route-checked-in-body`
(the same route again, except that its own code throws a 401 or a 403 — it
checks who is asking in the body rather than in a guard; listed at `info` with
the throw it rests on, since nothing here can tell whether the check runs before
the data is read; the exception may come from a helper, see below),
`route-unguarded-among-guarded` (P401: the one write, POST, PUT, PATCH or DELETE, of
its controller or router with nothing in front of it, while every other write
there, two at least, has a guard; said whether or not the data it reaches was read, and for a
write whose guard a `doctor.skipGuardDecorators` decorator switches off, since
only a public marker says a route is meant to be open; never a read, a route
marked public or one that checks the request itself, and never where two writes
of the router are open; it takes the place of that route's `route-unguarded`
row, and `flowatlas accept route-unguarded` accepts it too),
`route-public-declared` and `marker-reason-missing` (a route marked
`@flowatlas-public`, with and without its reason, both at `info`), `route-shadowed` (a
route a worker answers before the
application, whose guards then never run), `route-shadowed-by-earlier` (a route
a parameter route registered before it in the same router always answers
first, P385) and `route-wildcard-only` (a request
only a catch-all route answers).

**Route order (P385).** Express, Koa's router, Hono and NestJS on its default
Express adapter try routes in the order they are registered, and the first
that matches answers. Fastify's router, the file routers and the front-end
routers rank routes by how much of the address each spells out, and so does
NestJS on `FastifyAdapter` or with `routeResolutionStrategy: 'specificity'`
(NestJS 12), which the reader takes from the `NestFactory.create` call. Where
two routes of one router answer a request, the order decides first where it is
read: in one NestJS controller or on one Express, Koa or Hono router in one
file, by the order of the lines; across NestJS controllers, by the place each
is registered at - the root module's controllers first, then each import's,
depth first in the order written, each module once, as the framework scans
them. So `GET /orders/:id` registered above `GET /orders/latest` takes the
request for `/orders/latest`: the edge goes to `:id`'s handler, its `note`
says which route it answers before and `shadows` names it, and
`route-shadowed-by-earlier` names both lines and the callers that asked for
the spelled-out route (`fixtures/route-order`). Two routers whose order is not
read - two files or two receivers mounted under one prefix, two controllers
whose module is reached through an import that was not read, an application
whose adapter or options could not be read - keep the spelled-out route, with
`orderUnread` on the edge, the join a guess (`heuristic`), and a
`route-order-unread` note at `info`. A route for every verb or under a
wildcard is never put first by its order, since that is how a check is
installed in front of other routes; nor is a parameter written with a
pattern, as optional, or with text around it. Koa's router built with
`exclusive` is read as the default. Accept them into the baseline once reviewed;
`--strict` then fails only on new ones.

**Public on purpose, read rather than configured.** A NestJS decorator that
sets a flag to `true` — `@Public()` as `SetMetadata(IS_PUBLIC_KEY, true)`,
written out, behind a function of the project's own, or inside
`applyDecorators(...)` with other decorators, on the handler or on its class —
switches off each guard in front of the route that reads the same key, the way
the framework does. Its name or its key says which decision it is: `Public`,
`AllowAnonymous`, `isPublic` and their like mean open on purpose, so the route
has no row at all; any other opt-out word (`SkipTenantCheck`) switches one guard
off and the route is `route-guard-skipped`. A flag whose words say neither
(`@StrictAuth()`) is not an opt-out, whatever reads it. `doctor.publicDecorators`
and `doctor.skipGuardDecorators` still say the same for decorators this cannot
follow (`fixtures/nest-route-access`).

**Accepting routes public by decision together.** `flowatlas accept` takes a
rule as well as a single gap: `--path` with a route pattern accepts a route
finding on every route it names, and `--file` takes a glob.

```sh
flowatlas accept route-unguarded --service catalog --path 'GET /api/public/*' --dry-run
flowatlas accept route-unguarded --service catalog --path 'GET /api/public/*' \
  --note 'the public catalogue is open by design'
```

A rule goes on accepting rows nobody has looked at, so one with `--path` or a
file glob needs `--note`, and `--dry-run` lists what it would take before
anything is written. `doctor` leaves the rows out of its counts; the page's
*Not joined* tab lists them under Accepted, by that rule, and every row there
has a `⋯` menu that copies the command for that one route, or for the routes
beside it with `--dry-run`. `accepted.json` is written as version 2,
which an older `flowatlas` refuses rather than reading the rule as wider than
it is.

**`/** @flowatlas-auth <how> */`.** Some handlers refuse a request in their own
body — a signed header resolved inside the method, a service token checked by
hand — and no guard sits in front of them because none should. Static reading
cannot see any of that. The annotation on the handler says so in one line, and
the route audit then says nothing about it. Like every marker it is
unverifiable: it is worth what whoever wrote it is worth, and it is the same
bargain `@flowatlas-calls` offers for an address built at run time.

**A check thrown through a helper.** A handler often refuses a request with
`if (!check.ok) throw toHttpError(check)`, where `toHttpError` picks the
exception from a table at run time. The throw is read through the helper - a
function of the service, a method of the class (`this.reject(...)`), a member
of an object of functions (`errors.toHttp(...)`), or a method of an injected
class written in the project - and through `const e = toHttpError(check);
throw e;` and `throw await ...`. What the helper returns is read off every
`return`, through a ternary and a `switch`: `new X(...)`, `new TABLE[key](...)`,
`new (TABLE.get(key) ?? Fallback)(...)` for an object or `Map` of exception
classes written as a `const`, `TABLE[key]` for one of exceptions already built,
and one more helper it calls (two levels in all). The failure is named after
the helper, `exception: 'toHttpError'`, with `via: 'helper'` and
`chosenFrom: [{exception, status}]`, every class the table can give, each
answered through the exception filters in front of the route; `status` is set
only when every choice agrees. Where any of those cannot be read - the helper
returns what it was handed, or builds a class from a parameter - the failure is
kept with no choices, and is `family: 'auth'` when the `if` above the throw
tests what a check of who is asking answered: a call whose name, receiver or
receiver's type has a word such as `auth`, `verify`, `permission`, `access`,
`role`, `member`, `session`, `token` or `signature` in it (`!check.ok`,
`check.denied`, `!(await this.auth.verify(req)).ok`). A route with no guard is
`route-checked-in-body` when any choice is a 401 or a 403, or the failure is
`family: 'auth'`; a helper whose table gives a 404 and a 410 is not a check
(`fixtures/nest-check-through-helper`).

**`/** @flowatlas-public <why> */`.** A route open on purpose, said on the
handler or on its controller class, the handler's own first. The route audit
gives it no `route-unguarded` row, and lists it at `info` as
`route-public-declared` with the reason given, so the decision stays visible;
a marker with no reason is taken as public all the same and listed as
`marker-reason-missing`. Nothing else is ever read as public: not the verb, not
the path, not a controller's name, not a handler that takes no user. A `GET
/catalogue/items` with no guard and no marker is `route-unguarded`.

**A channel addressed as a template.** `` `ticket:${id}:${verb}` `` has two
holes and they are not the same kind of thing. The id is genuinely unknowable
and reads as `${…}`, as an address of the HTTP side does: never `*`, which most
transports that subscribe by a pattern read as a wildcard (R183). A name with no
part read at all (`` `${stream}.${event.name}` ``, read `${…}.${…}`) names no
channel: the publish is a `channel-dynamic` row saying no part of the name is
read, and two publishes built that way are never drawn as one. The event usually is not, and is read two ways, neither of
which needs anything written down:

```ts
type Verb = 'opened' | 'on-hold' | 'closed';

// Read from the type, wherever the value is written — a local, a function's
// return, or the call put straight into the template.
const verb: Verb = this.registry.verbFor(type);

// Or folded, when the value derives from a union by plain string work:
// slice, substring, case changes, trim, replace, and `+`.
const verb = type.slice('TICKET_'.length).toLowerCase().replace(/_/g, '-');
```

Either way the address becomes one channel per value. Nothing is folded half
way: a step that cannot be applied exactly puts the hole back, because
inventing a channel nobody publishes to is worse than admitting a wildcard.

**There is no annotation for this, on purpose.** One was built and removed
before it shipped. Every hole it could have named can be named in the type
instead — including with a cast at the use site, for code you do not own — and
the type is checked, renames with its members, narrows the value for the rest
of the function, and cannot drift from the code because it *is* the code. A
comment does none of that and can be silently wrong. Where neither the type nor
folding can settle a hole, the channel reads `${…}` and says so.

**A channel chosen from a table of names (P416).** A routing key or a topic
picked from an object literal of names - `keys[kind] || 'order.unknown'` (or
`??`) - is one of the names the table holds, and the fallback where the key may
miss: the publish is drawn onto each of them, every edge `heuristic` with a
`because` naming the lookup and the set, and the producer carries
`meta.chosenOn: "lookup"` (a handler choosing on the topic carries `"topic"`,
P412). The lookup is read where the name is handed over, through `const`s
bound to it, or in the one `return` of a method of the class or a function of
the repository's own one call away; the table is a `const` written in the
function, the class's `readonly` field or the module. A key typed as a union of
string literals narrows the set to the entries it names, and drops the fallback
where every member has an entry; a key cast to such a type is not taken at its
word. A spread, a computed property name, a value not read, a fallback not
read, or more names than a hole may stand for leaves the name unread, as
before: never a partial set. Every broker that names its channels through the
shared reader reads it.

**Rules the contract check applies on top of the wire.** `optional-accepts-null`
(a field a receiving validator marks `@IsOptional` reads `null` too),
`null-for-optional` (a `null` sent where an unvalidated receiver declares the
field optional is a warning, not an error) and `whitelist-strip` (a field sent to
a route whose `ValidationPipe` whitelists, and which the receiving class does not
declare or decorate: it is removed before the handler runs). A
request made from a browser service method nothing calls is reported as a
warning rather than an error, and says so.

**What a strip can lose.** A `whitelist-strip` row carries an `impact`, worked
out from the graph rather than from the field's name: `stored` when the
receiving handler writes a document that declares the field, `unread` when it
writes something and no document of what it writes could be read, `unknown`
when the documents were read and none of them declares it, and `none` when it
reaches no write at all. A handler that persists nothing cannot lose data by
dropping a field, so those rows are `info` and the command counts them on one
line instead of listing them; the others are warnings, with `stored` first. Every row is in
`--format json` whatever the command printed.

**What a call sends against what its type permits.** A declared parameter type
says what a call is *permitted* to send. Where an object written in the source
says which keys it writes — at the call site, in a `const` a line above it, or
handed in by the callers of the method that makes the request — those keys are
what is compared, and a key the type permits but nothing writes is not a
finding. Several callers each writing an object answer with their keys
together, since a key none of them writes is a key nothing sends; a message
about them says "sent by some of the calls" rather than "always sent", because
none of those keys is on every request. A spread of a wider object into a literal really does put its keys on
the wire and stays one. Where there is no such object, the declared type is all
there is, and the sentence says "permits" rather than "sends". The party in
`contracts.json` carries `writes` when the keys were read.

`contracts.json` is at format version 5 (`contractsFormatVersion`): a party may
carry `writes`, a finding may carry `impact`, a request-direction message
distinguishes what a call sends from what its type permits, an `impact` may read
`unread` as well as the three words version 2 knew, a party may carry
`declaredBy`, naming the document an end nobody here could read was taken from
(version 4), and `claimed`, when the type at that end is only what a cast in the
handler says, so a finding against it is never more than a warning (version 5).
With `observe --shapes` beside the graph, a finding may carry `seenIn` and `of`
(the bodies that carried the field, of those that could have) and the file a
`traffic` section, without a version of their own: traffic alone
never fails a contract.

**What is not compared, and says so.** A boundary nothing can compare is listed
under `unchecked` with the reason, never counted as agreeing. A request for a
procedure is compared like any request (P247): what the call hands - the type
the client declares for its argument, or the argument's own where the client is
typed `any`, with the keys a literal writes - against the input the procedure
declares (the schema's input side, through the validation library's inference),
and what the procedure answers against what the call reads back, where the call
returns it. An end with nothing to compare is a row: a procedure that declares
no input (`procedure-input-undeclared`), an input schema whose type does not
resolve here because its library is not installed (`procedure-input-unread`),
an input handed later - `useMutation()`, `mutationOptions()` - or not written
(`procedure-input-not-at-call`), an answer handed to a hook or a query's options
(`procedure-output-inferred`), and a client typed `any` (`no-type-on-sender`,
`no-type-on-receiver`, with a hint for a client of a tree). A plain request to a
procedure's REST route is compared with the input the route assembles from it
(P256, below); a query it writes in a way nothing reads is
`procedure-input-by-name` with detail `query`. A handler that takes
a `string` and parses it on the next line is another, `body-already-serialised`,
because that is where the shape was lost rather than an end that disagrees about
it; so is a publish of encoded bytes (`codec.encode(order)`,
`JSON.stringify(reading)`) to a handler declaring a shape, which a framework's
transport parses before the handler is handed it (P410).

### `rules`

Who may call, write, publish to or consume what, written down so a build fails
when it stops being true. Each rule has a `name` (kebab-case and unique: the key
a baseline and an accept use), a `severity` (`error` unless it says `warning`
or `info`), an optional `note` (why; printed with every violation) and exactly
one of four shapes:

```json
{
  "rules": [
    { "name": "frontends-reach-only-edge", "note": "the browser talks to the gateway",
      "tags": { "source": "frontend", "mayReach": ["edge"] } },
    { "name": "web-not-billing",
      "forbid": { "from": { "service": "web" }, "to": { "service": "billing" } } },
    { "name": "only-orders-writes-orders",
      "only": { "from": { "service": "orders" }, "to": { "table": "orders" }, "op": "write" } },
    { "name": "only-billing-consumes-invoices",
      "only": { "from": { "service": "billing" }, "to": { "channel": "invoice.*" }, "via": ["consumes"] } },
    { "name": "order-created-keeps-a-consumer",
      "reachable": { "from": { "channel": "order.created" }, "to": { "service": "billing" }, "must": true } }
  ]
}
```

| Shape | Says | Broken by |
|---|---|---|
| `forbid: { from, to, via?, reach? }` | `from` must not reach `to` | `reach: "direct"` (default): one hop from a node `from` selects to one `to` selects. `"transitive"`: any path forward, through calls and channels, reported where it first enters `to` |
| `only: { from, to, via?, op?, reach? }` | nothing outside `from` may reach `to` | `reach: "direct"` (default): a hop into `to` from a node `from` does not select. `"transitive"`: any path into `to` that does not go through `from` (below); `op` (`read`, `write`, `delete`) narrows a table's queries, the last hop's in a path |
| `tags: { source, mayReach, via? }` | a service tagged `source` may join only services carrying one of `mayReach` (`*` any) | a hop from such a service into one carrying none of them; a consume joins the services that publish onto the channel, a publish joins nobody in particular |
| `reachable: { from, to, must }` | with `must: true`, a path from `from` to `to` must exist | `true`: no path any more (one violation, with no hop to point at). `false`: every path that does |

A **transitive `only`** reads "only `billing` may reach the `payments` table,
even through other services". Whatever `from` reaches acts for it: a workflow
`billing` starts, a route it calls, a handler of a channel it publishes onto
writing `payments` is `billing`'s write, and a path that goes through `from` is
`from`'s own. A violation is a path into `to` that does not: it is walked back
from `to` through what acts for `from`, and starts at the nearest node that
`from` neither selects nor reaches. That node is the violation's `from` and its
`at` (the call, request, publish, start or query that took the path), its `via`
is the kind of the path's first hop between services, its `path` every hop from
there to `to`, and its confidence the weakest of them, as for a transitive
`forbid`. What is in front of that node is not reported again: a gateway route in
front of a service that breaks the rule is the service's violation, not the
gateway's. A one-hop path reads as a direct `only` does. To leave channels out
of what acts for `from`, name a `via` without `emits` and `consumes`. A walk
stops at 5,000 nodes and the rule says so (`walkCut`); when that happens while
working out what `from` reaches, the rule reports nothing, since every node past
the cut would look like a violation.

A **selector** is `{ service?, tag?, entry?, table?, channel?, route?, type? }`,
every key optional and all of them ANDed; `*` (and `**`) is any run of
characters. `service` and `tag` select the nodes of a service (a channel belongs
to none), `entry` a way in by id or label, `table` and `channel` by name,
`route` an HTTP way in as `METHOD /path` (`GET /orders/*`, matched as
`doctor.publicRoutes` is), `type` a node type (`ui_api_call`, `method`, …).

The **edges** a rule can name in `via`: `http_calls` (one service's request to
another), `hits` (a browser's request), `emits`, `consumes`, `queries` (a
table read or write), `triggers` (a workflow or a function started by name) and
`calls` (inside one service, only when named). Without `via` a rule reads every
kind but `calls`, and a hop inside one service - a service reading its own
table - is read only when the rule's `to` names a `table` or its `via` names the
hop's kind. A consume is read the way a dependency runs: the handler depends on
the channel.

A rule that fails this schema - two shapes, none, an unknown key, a name that
is not kebab-case, a name used twice - is refused when the configuration is
read, naming the rule (`rule-invalid`).

### `adapters`

| Key | Type | Default | Means |
|---|---|---|---|
| `auto` | boolean | `true` | detect which adapters apply from each repository's manifest; `false` detects nothing and reads with only the adapters `force` names |
| `force` | object | `{}` | per slot (`entry`, `db`, `broker`, `frontend`), use these adapters in place of what was detected for that slot |
| `db.localBaseClasses` | (string \| object)[] | `[]` | classes of your own that behave like a repository, so calls through them are data access — including classes a workspace package of yours declares. An entry may be `{ "name": "BaseRepository", "tableProperty": "collectionName" }` to say which property each class extending it sets to its table |
| `db.tables` | object[] | `[]` | functions your data access goes through that name their table at the call — `insert('orders', row)` from a data kit of your own, installed or not: `{ "name", "package"?, "factory"?, "clientType"?, "table": argIndex \| "name", "op"?: "read" \| "write" \| "delete" }`; with `factory`, `name` is a method of the client that factory returns, and `clientType` the type a client handed in is declared as (see [Tables named in configuration](#tables-named-in-configuration)) |
| `frontend.localClientClasses` | string[] | `[]` | classes of your own that make HTTP requests, so `get`/`post`/… called on them are requests |
| `http.clients` | object[] | `[]` | an HTTP client of your own, described by the call it is - `{ "receiverType" \| "factory" \| "function", "method"?, "module"?, "verb"? \| "verbAt"?, "url", "body"?, "where"? }`, `url`, `body` and `verbAt` as locators; the verb is the method's own name (`post`) when neither `verb` nor `verbAt` is said. Read by the server reader's request pass and by both browser readers; patterns of kind `http-request` compile into it (see [Your own extraction patterns](#your-own-extraction-patterns)) |
| `broker.custom` | object[] | `[]` | an in-house message bus, described so its publishers and handlers are found |
| `starters` | object[] | `[]` | a helper of your own that starts a workflow or invokes a function by its deployed name, described so the start is joined to what it starts (see [Code that starts a workflow or a function](#code-that-starts-a-workflow-or-a-function)) |
| `entry.registries` | object[] | `[]` | a table of handlers you keep yourself, described so each registration is a way in |
| `entry.http` | object[] | `[]` | an HTTP framework nothing here ships an adapter for, described so its routes are read |
| `entry.procedures` | object[] | `[]` | a framework whose ways in are the keys of a tree of object literals, described so each one is read |
| `entry.request` | object | — | your own helpers that build every answer or parse every body, read beside every framework's own places (see [An answer built by a helper](#an-answer-built-by-a-helper)) |
| `infra.modules` | object[] | `[]` | a Terraform module whose source is not in the repository, described so the functions and routes declared through it are read |

**Detection reads the workspace, not only the leaf manifest.** A service that is
a package inside a workspace is asked what it can import, and the answer is
every dependency declared along the workspace chain it belongs to: the
directory's own `package.json`, the manifest of any directory above it that
lists it as a member — through `workspaces` or `pnpm-workspace.yaml` — and,
where the directory handed over is itself a workspace root, the manifests of the
packages inside it, whose sources are read as part of it. A dependency declared
at the root of a workspace is available to a package inside it; that is the fact
being followed. Without it, a leaf manifest that is a name, a version and an
exports map — the normal shape of a workspace member — switched every adapter
off, and the repository came back with no routes, no channels and no data layer,
which reads exactly like a repository that has none.

The chain also takes in the members the service itself declares, transitively,
because those are the directories whose sources are read as part of it. A monorepo
where the application declares a library and the library declares the framework is
the ordinary shape, and reading it any other way switches an adapter off while the
code it would have read is in the graph: an application that depends on its own
`@acme/trpc` package, which is where `@trpc/server` is declared, has every one of
its procedures in that package. Only what the service reaches is taken in — a
workspace has hundreds of members and a service declares a dozen, and folding in
the rest would make every service look like every framework anybody in the
repository uses. A member is followed through its runtime dependency sections
only, never its devDependencies, for the reason given under
[`build`](#flowatlas-build-dir).

An adapter switched on this way, through a member rather than by the service's
own manifest, is named on `build`'s `found at arm's length` line with the member
it came through. That is usually right — the member's code is read as part of the
service — and is sometimes a package that only imports a framework's types, which
this rule cannot tell apart, so the line is there for you to judge. What a
service *is* is still asked of its own manifest: a Next.js application that
imports a package of Nest DTOs is not told to set a Nest bootstrap
(`fixtures/next-sibling-nest-types`).

The type of a service is a narrower question and is answered narrowly: `link`
guesses it from the repository's own manifest, and only falls back to the
workspace when its own says nothing that gives a framework away. A package that
declares Express is an Express service whatever the monorepo around it keeps in
its tooling.

**`force` is said once, for the whole project, and cannot be said per service.**
A slot it names replaces the detected list in every repository, so a project
that forces one entry adapter for one service must name the adapters of all its
other services beside it. That is a real limitation and it is written here
rather than worked around, because the thing that used to make people reach for
it is gone: a described HTTP framework now detects itself where its `packages`
say it lives, which was the one case where a whole project had to be overridden
for the sake of a single repository. What is left for `force` is what it was
named for — detection guessed wrong for this project — and that answer is the
same for every repository in it. A per-service `force` would have to be
honoured by all three readers to mean anything, and a configuration key that
two of them ignore is worse than a documented limitation; when it is added it
belongs where the readers are chosen, so that each of them is handed a
configuration already narrowed to the service it is reading, rather than in
three copies of the same merge.

**A data layer of your own, in a package of your own.** A monorepo usually keeps
its database behind a workspace package — `@acme/db` — and what that package
hands on decides whether anything needs saying. A package that configures a
library's client and re-exports it hands on the library's own types, so the
library's descriptor is found and every query is read with no configuration at
all (`fixtures/nest-prisma-wrapper`). A package that declares classes of its own
around a driver — a `Database` with `findOrders`, an `OrdersRepository` — is a
data layer nothing here describes, and every call through it is a row until it
is named (`fixtures/nest-workspace-wrapper`).

The rows say which package. A workspace resolves its own packages through
links, so the checker reaches the wrapper's source directly and reads its types
as the project's; a row about one used to call it "declared in this repository"
of a service that declares nothing of the kind. Now `db-receiver-name-only`
names the workspace package the receiver's type is declared in, and
`db-layer-unread` names the package beside the class. Naming the class there, or
any class it extends, is the whole fix:

```jsonc
{
  "adapters": {
    "db": { "localBaseClasses": ["Database", "OrdersRepository"] }
  }
}
```

Each call through a named class becomes a `db_query` whose `package` is
`local:<class>`, and its operation is read off the method name the way a
repository base's is (`find*` reads, `save*` writes). The table is named where
the class carries it as a type argument — `OrdersRepository extends
Repo<Order>` — and is otherwise reported as a table the call does not name.

A base whose classes state their table in a property is written with that
property, and the table is then read from the class each call is made through:

```jsonc
{
  "adapters": {
    "db": {
      "localBaseClasses": [{ "name": "BaseRepository", "tableProperty": "collectionName" }]
    }
  }
}
```

`class ProductRepository extends BaseRepository<Product> { protected readonly
collectionName = 'products'; }` makes every call through a `ProductRepository`
a query on `products`, whether the value is a literal or a constant; the class
itself first, then each class it extends. The stated name wins over the type
argument. Inside such a class, a query made through `this` whose chain names no
collection is on the class's own table: `const c = await this.coll();
c.find(…)` in `ProductRepository` is a query on `products`. A query written inside
the base itself runs for every class that extends it, so it has no one table; it
is an `info` row saying so, and each call through a subclass carries that
subclass's table. A base named as a plain string
keeps working as before; where its own queries say which property its classes
set (below), that property is read, and otherwise a query through it whose table
is not read carries a row naming `tableProperty` as the key that would read it
(`fixtures/nest-mongo-tables`).

**Tables set one step away, read without configuration (P88).** Three shapes
are read with no `adapters.db` entry at all:

- *A field each class sets for its base.* A query in an abstract base, or one
  something extends, that hands `this.<key>` to the library's own table
  argument - `db.collection(this.collectionName)`, `knex(this.table)` - says
  where its classes name their table, exactly as `tableProperty` would. Every
  call through a class under it is read on the table that class sets; the
  query in the base keeps its `info` row; a class that sets the field to
  something unreadable gets a `dynamic-table-name` row naming that class. A
  configured `tableProperty` still wins. The query carries
  `meta.tableFrom: "inferred-property"`, and is `heuristic` when the field is
  not `readonly`.
- *A helper that hands out the collection.* `this.coll().find()` and
  `this.collection.find()`, where `coll()` or the getter `collection` of the
  same class (or a base) returns one expression - `db.collection(COMMENTS)` -
  is read through that expression, one level deep (`tableFrom: "helper"`). A
  helper whose table is its own parameter, `coll(name)`, stays a gap.
- *An entity class handed to a manager.* On TypeORM's `EntityManager` and
  `DataSource`, `find(Rating, ...)`, `save(Badge, ...)`,
  `createQueryBuilder(Reviewer, 'r')` and a builder's `from(Rating, 'r')` name
  the table by the class: what `@Entity('ratings')` or
  `@Entity({ name: 'ratings' })` states, else the class name
  (`source: "entity-arg"`). `getRepository(Rating)` hands out a
  `Repository<Rating>`, read as one.

The type-argument path reads `@Entity(...)` the same way, so a
`Repository<Rating>` over `@Entity('ratings')` is on `ratings`, not `Rating`:
one table, one name, whichever call reaches it. A sub-query, a builder with no
entity, and SQL built at run time stay `dynamic-table-name`.

**A statement that writes one table and reads another (R253).** `INSERT INTO
archive … SELECT … FROM orders`, written as text, is two queries at one place:
`write archive`, and `read orders` with `@2` after the id. A table a write only
reads is therefore not a table the service writes, for a rule with `op: write`,
a store two services write, or the inventory; one it writes and reads is in both
(`fixtures/multi-repo-tables-read-by-writes`).

A call that reads as data only by the receiver's name -
`this.searchRepository.lookup(term)` - and that the graph already draws as a
`static` call into a method of the service's own is no longer a
`db-receiver-name-only` row: the queries are read where that method writes
them. `flowatlas stats` counts these as `receivers explained by a drawn call`
(`fixtures/tables-set-elsewhere`).

#### Tables named in configuration

A data access that goes through a package of your own nobody installed - a
shared data kit's `insert('orders', row)` - has no type to resolve and no
library to describe it, so the Map shows no data boxes. Name its functions once
under `adapters.db.tables` and every call to one is a `db_query` on the table
its argument names (P37):

```jsonc
{
  "adapters": {
    "db": {
      "tables": [
        // `findOne(MEMBERS, { memberId })`: the table is argument 0
        { "name": "findOne", "package": "@acme/data-kit", "table": 0, "op": "read" },
        { "name": "insert", "package": "@acme/data-kit", "table": 0, "op": "write" },
        // a helper of this repository that always writes one table
        { "name": "auditLog", "table": "audit_events", "op": "write" }
      ]
    }
  }
}
```

A function with a `package` is matched by the import in the calling file - by
name, under any local name, or on a namespace or default import of the package,
a default import called itself when `name` is `"default"`, and any of these
through a barrel of the repository's that re-exports it from the package
- so nothing has to be installed, and a local of the same name that shadows the
import is not it; one without is matched by a declaration of that name in the
repository. The table is the string at argument `table`, written in place or
through a constant, or `table` itself when it is a name. The query is recorded
with `source: "configured"` and `declared` confidence; a table the argument
does not name as a string keeps the query and gets a `dynamic-table-name` row
(`fixtures/data-kit-tables`).

Where the kit hands out a client and the table is an argument of its methods -
`const db = createClient(); db.insert('orders', row)` - name the factory on the
row and the method as `name` (P39):

```jsonc
{ "factory": "createClient", "package": "@acme/data-kit", "name": "insert", "table": 0, "op": "write" }
```

A call is matched when its receiver is what that factory's call returned: the
call itself (`createClient().insert(…)`), awaited or not, or a variable or class
field initialised with it, followed a few names back. The factory is matched by
the import as above; an object of the repository's own with a method of the same
name is not the client.

A client handed in rather than made there - a function's parameter, a
constructor's injected field, a field assigned elsewhere - is followed by its
declared type (P44): `ReturnType<typeof createClient>` (also behind `Awaited<…>`,
in a union with `undefined`, or through a type alias of the repository's), `typeof
db` of a client the factory made, or the type the package names its client by,
given as `clientType` on the row:

```jsonc
{ "factory": "createClient", "clientType": "DataClient", "package": "@acme/data-kit", "name": "insert", "table": 0, "op": "write" }
```

The `clientType` is matched written plainly or through a namespace import
(`kit.DataClient`) or a default import. Without one, a parameter typed by a named interface is the
client when the factory resolves - installed, or the repository's own - and is
declared to return that same type (P49): `ledger: Ledger` where
`openLedger(): Ledger`. A type nothing resolves is no evidence either way.
A parameter typed as anything else is not the client, whatever its methods are
called.

Two things a wrapper can hide are not configuration, and no key reaches them.
The library has to be among the service's dependencies — directly or along the
workspace chain above — for its adapter to be detected at all; a service that
depends on the wrapper and never on the library gets none, which `force` can
override for the whole project. And a generated client has to have been
generated: a repository installed without running its scripts has no Prisma
client declaration anywhere, and every call on it is reported as a receiver
whose type could not be resolved.

**A data layer whose library is not installed.** Without `node_modules` the
checker cannot say what a receiver is, and the data layer used to vanish with it.
The source still says most of it: an annotation names the type and the import
beside it names the package — `db: Kysely<DB>` with `Kysely` from `kysely` — and
a model class of the repository names its base, `Document extends Model` with
`Model` from `sequelize-typescript`, and its table, in `@Table({ tableName })`.
Those are read where a resolved type produced nothing, for a library something
here describes, and every query read that way is `heuristic` rather than
`static`, because it rests on what the author wrote rather than on what a
compiler checked (`fixtures/db-not-installed`). The same repository installed
reads the same tables through the checker at `static`.

**A client class of your own.** A class wrapping `fetch` behind `get` and `post`,
exported as one instance every screen imports, is the ordinary way to write a
front end, and there is no package for a description to point at. The reader
works it out where it can: a class is a client when one of its own verb-named
members can be followed to `fetch` or to an `axios` value, directly or through
another member of the same class. That is evidence and not a name — a store with
`get` and `delete` reaches nothing and is not read as a client.

Where the chain leaves the class, recognition stops: a transport in a helper
module, a base class whose source is not here, a client handed to the
constructor, dependencies that are not installed. Name the class — or any class
it extends — under `frontend.localClientClasses` and nothing more is asked; every
verb it declares is then a request, and a class that declares none of its own
answers to all seven. Requests carry `client` set to the class name and
`localClient` set to `recognised` or `declared`, so a graph says which of the two
happened. The base such a class keeps in a field (`this.base`) is read with
the writes on its instances outside the class too - `client.base = …`,
`Object.assign(client, …)`, over a value typed or typed as nothing - a field
the class only sets to nothing taking theirs (P349,
`fixtures/wrapped-spread-providers-tops`). Instances given different bases
are read per instance, as an installed client's are (P353): each request on
an instance is under the base the writes made on it give it, a receiver
handed several instances is each caller's that hands one, and an instance
whose base is not read, or a receiver whose instance could not be followed
to where it is made, is an `api-client-base-unread` row
(`fixtures/rest-props-inplace-components-instance-bases`).

Where a verb is called on a class of yours that could not be read as a client
*and* the call writes an address — a path with a leading slash, or a URL — one
row per site says so and names the class. Where the address could not be read
either, nothing is said: naming the client would only buy a row about an address
built at run time.

```jsonc
{
  "adapters": {
    "frontend": { "localClientClasses": ["ApiClient"] }
  }
}
```

**A client instance's base (P239).** Most front ends write every request through
an instance made once: `axios.create({ baseURL })`, `ofetch.create({ baseURL })`
or `$fetch.create(…)`, `ky.create({ prefixUrl })` or `ky.extend(…)`. The base is
read where the instance is made and put in front of the address the call writes,
so `ordersApi.get('/items')` under `baseURL: import.meta.env.VITE_ORDERS_URL` is
recorded as `GET ${VITE_ORDERS_URL}/items` and joins through `apiTarget` or
`baseUrlEnv`, `static`, instead of by its route alone. This holds in React,
Next.js client code, Vue, Nuxt and Svelte alike:

- **The base** is read as any base is: a literal, a template, a setting
  (`import.meta.env.VITE_API`, `process.env.NEXT_PUBLIC_API`,
  `useRuntimeConfig().public.apiBase`), a constant from another module, a host.
- **The instance** is followed to where it is made: a `const`, exported and
  imported (named, default, re-exported), a key of an object, a class field, a
  function of yours that makes one with the base handed in (`createApi(base)`),
  an instance made from another (which keeps the base it does not write again).
  It is told apart by the import its factory is called on, so a clone with
  nothing installed reads it too.
- **`api.defaults.baseURL = …`** set anywhere in the repository wins over the
  options the instance was made with; `axios.defaults.baseURL` applies to calls
  on `axios` itself.
- **The calls:** the verbs (`api.get(url)`), the instance called as a function
  (`api(url, { method })`, ofetch's `api.raw(url)`), and ky on the module and on
  an instance, with its body under `json`.
- **Which base wins.** A base the call writes in its own options (`{ baseURL }`)
  wins; an address with a host or a setting of its own is not under any base.
- **A class of yours holding an instance** in a field and wrapping its verbs
  takes that instance's base, where it keeps none of its own, and the rewrite
  the instance runs where it carries a test of the address or was not read:
  each call of the class is put to the test with the address it writes, its
  own base and the call's path together where it keeps one, under the
  instance's base (P285, P293).
- **A receiver the compiler knows nothing of** - a parameter with no type, a
  field declared `null` and filled in later, one whose type is not installed -
  is read by what it is given: each caller's argument or `new`, a field's
  initializer and every `this.<field> =` its class or object writes, a
  variable's assignments, through `||`, `??` and `? :`, a name a caller was
  itself handed followed out a level at a time. It is the request where every
  value known for anything is an `XMLHttpRequest`, instances of one installed
  client or one client class of the repository's own, and none where one is
  known for something else (an object with an `open` of its own). Instances
  with different bases handed to it are one request per caller function that
  hands them, attributed to that caller, each under its own base; those handed
  outside any function, or in the request's own, leave the path alone with an
  `api-client-base-unread` row. An `XMLHttpRequest` is sent, with the body
  `send` is handed, where its receiver goes: another method sending the field
  it is kept in, the function it is handed to (after the call that hands it
  on, a level at a time), the caller it is returned to, the module holding it
  (P296, P301, P312, `fixtures/handed-receivers`, `fixtures/receivers-handed-on`).
- **Instances with different bases, followed out to the caller** (P318, P324,
  P330). Where a request's address is read at a caller, a receiver handed
  instances with different bases takes what it is handed along the calls the
  address came out through, whatever it is: a parameter, a field of `this`
  the constructor fills (`this.api = api`, a parameter property), followed to
  each `new` and the argument it hands, or a member of an object handed in
  (`readOn({ client: stockApi }, '/levels')`, a shorthand too) - each request
  at its caller under its own base, where an `api-client-base-unread` row
  stood. A request written in a method of the receiver's own class is placed
  at the callers of that method rather than at whoever makes an instance,
  each under the base of the instance it calls the method on; a caller that
  calls it on an instance it was itself handed - a parameter
  (`check(reader: Reader)`), a field of its own `this`, a `new` handed a
  parameter - is followed further out, eight steps and 256 reads at most, to
  the `new` that gives the instance. Where any step is not read, the requests
  stay with each function that makes an instance (P312). A field or a
  parameter whose type names the client (`constructor(private api:
  AxiosInstance)`) is read for the instances it is handed before its type:
  one base where they agree, each caller's under its own where they differ,
  the type alone with no base where a value is not an instance that is read.
  `options.client.get(path)`, a member of an object, is a request as well
  (`fixtures/ports-handed-by-callers`, `fixtures/ports-kept-receivers-in-fields`,
  `fixtures/typed-held-clients-callers-out`).
- **A receiver typed as nothing** (P336). In plain JavaScript, a method
  called on a receiver the checker types as nothing, `function check(reader)
  { return reader.health(); }`, is a call of that method wherever what the
  receiver may hold - followed through names, what each caller hands a
  parameter (each `new` of the class for a constructor's) and what a class
  writes into a field of `this`, 24 values and 256 calls per method at most -
  is an instance of its class (or of one extending it that does not declare
  the method again) or the object it is written in: run where every value is
  one, undecided where some are, and nowhere where none is. The address and
  the instance are then followed out through it as through a typed receiver.
  It is followed through a member of an object (`options.reader.health()`,
  `this.deps.client.get()`), a value a function answers (`make().health()`,
  `const r = readerOf(api)`) and an element of a list (`readers[0]`,
  `for (const r of readers)`, `readers.forEach(...)`, one `push`ed) too,
  bounded in parts as in values, both to find a method's calls and to place
  a request at its caller (P342); and to the instance the NestJS injector
  hands a parameter typed as nothing - a class a module lists, `useClass`,
  `useValue: new X()`, `useExisting` followed, `@Dependencies(...)` in plain
  JavaScript, in provider lists spread in, held by a `const` or answered by a
  function (P349). `function setup(m) { Object.assign(m, { queue }) }` and
  `m.queue = ...` over a parameter typed as nothing count for the field of
  the instances its callers hand it (P342).
- **A method a framework calls** (P336). A request on instances with
  different bases in a method no code read calls, but a framework does - one
  a package's decorator marks, a lifecycle method of a class whose base or
  class decorator is React's, Preact's, Lit's, Angular's or NestJS's, a custom
  element's `connectedCallback` on a class extending `HTMLElement` - is
  placed at each `new` of the class handed to what registers it
  (`document.body.appendChild(feed)`, `app.register(new Poller(api))`): an
  argument of a call to what the program does not declare, or of a
  decorator, in a list, a record, a function answering it or a `const`
  holding it. Where none is read, each function making an instance keeps it,
  with an `api-client-base-unread` row naming the framework that calls the
  method on an instance no code read hands it
  (`fixtures/untyped-callers-framework-held-outside-writes`).
- **An instance the framework makes** (P342, P349). An element written with
  a component as its tag (`<Feed client={api} />`) is that component's
  instance, its attributes the props: a request a function component makes
  through a destructured `client` or `props.client`, or a class component
  through `this.props.client` in `componentDidMount`, is placed at the
  function rendering each element under the base of the client it hands. A
  component a module keeps unexported under a capitalised name, wrapped in
  `memo(...)`, `React.memo(...)`, `forwardRef(...)` or
  `memo(forwardRef(...))`, or written in place after a wrapper's options
  (`withOptions({ name }, (props) => ...)`, P353), is a component too. A
  prop handed through a spread is followed where what is spread is read - a
  rest of the props (`{ title, ...rest }`, less the members named beside it,
  P353), the props whole (an attribute written after the spread winning), an
  object written in place - and one not read is an
  `api-client-base-unread` row at the request (`meta.spread`). A class a
  NestJS module lists as a provider (`providers: [Poller]`, `{ provide:
  Reader, useClass: StockReader }`) is the instance the injector makes, each
  constructor parameter handed what the module provides for its
  `@Inject(token)` or its type (`useValue`, what `useFactory` returns, a
  class listed or `useClass`), a parameter handed on to `super(...)`
  followed up to the field it fills; the Nest reader draws a call on a
  `useValue: new X()` token to `X` and reads a provider list a function
  answers with, one reached through an object (`Providers.all()`,
  `registry.make()`) included (P353) (`fixtures/framework-made-receiver-parts`,
  `fixtures/wrapped-spread-providers-tops`,
  `fixtures/rest-props-inplace-components-instance-bases`).

An Angular interceptor that puts a base in front of every request,
`req.clone({ url: environment.apiUrl + req.url })` or the same as a template, is
read the same way, for every request of the framework's client (not `fetch`).
The interceptor is a class's `intercept` or a function (`HttpInterceptorFn`),
registered with `withInterceptors([...])` or `useClass` under
`HTTP_INTERCEPTORS`; such a request carries `baseFrom: "interceptor"`. A literal
base, `` `https://api.example.test/api${req.url}` ``, puts the host on the
request and its path in front of the address (P280). A rewrite written under
conditions that each ask only about the address's form - `startsWith`,
`endsWith`, `includes`, a regex literal's `test`, `===` or `!==` a text,
negated or joined - on the side it is written on (inside `if (c)`, in its
`else`, after `if (c) return`) applies to the requests whose written address
passes, so a guard about whether the address is already absolute
(`req.url.startsWith('http')`) changes nothing for a relative one. A branch
whose condition is such a test, `(req.url.includes('admin') ? '/admin' :
'/shop') + req.url` in the clone's `url`, in the base put in front or in a
`const` holding it, is each side applied to the requests on that side, branches
nested and joined with a test around the write, a side writing back `req.url`
or `''` rewriting nothing; rewrites under tests in two places (an `if` and its
`else`, two interceptors) are one the address chooses among. A request whose
read part cannot decide the test (`/:param/list` against
`startsWith('/api/')`), or that two differing rewrites both hold for, is read
in part (P285, P293). The functions below read the same way
(`fixtures/angular-interceptor-host`, `fixtures/rewrite-branches-composed-sends`,
`fixtures/interceptor-sdk-composition-grpc`).

A base that cannot be read - written and not readable, options handed in from
somewhere unread, two `defaults` assignments that disagree, an interceptor whose
rewrite depends on anything but the address's form, two interceptors rewriting
the address under no test - is one row, `api-client-base-unread`, at the line
that writes it. An unread base leaves its requests the path each call writes,
joined by their route alone; an unread rewrite leaves every request of its
client with a hole in front, `${…}/orders`, the base the instance or the call
gives kept after it, so it is read in part and joins nothing by its route
(P280). An instance
handed in from outside (a parameter, `this.$axios`) has nothing to read and is
not mentioned. `fixtures/client-instance-base` shows each case against two
services serving the same routes.

**A function run before every request (P244).** The base is often set one step
after the instance is made, in a function the client runs before each request.
Each is read where it is written and put into every request through that
instance, which then carries `baseFrom: "interceptor"`:

- **axios request interceptors**, `api.interceptors.request.use(fn)` on an
  instance or on `axios` itself (whose interceptors are its own: an instance
  has none of the module's). `fn` is written in place or named, and may write
  `config.baseURL = X`, answer `{ ...config, baseURL: X }`, call
  `Object.assign(config, { baseURL: X })`, or rewrite the address,
  `config.url = X + config.url` or the same as a template.
- **ofetch and `$fetch` `onRequest` hooks** among the options an instance is
  made with (a method, a property or a list of them): `options.baseURL = X`
  with `{ options }` destructured or `ctx.options`, and `ctx.request = X +
  ctx.request`. An instance made from another keeps its parent's hook unless
  it writes one of its own.
- **ky `hooks.beforeRequest`** answering a new `Request` at an address built
  from the old one's path: `` new Request(`${X}${new URL(request.url).pathname}`, request) ``.
  The path keeps the `prefixUrl` it was made under; the host is the new one.

How it composes with the base the instance or the call already gives: setting
the base outright wins over the call's own option too (it runs after the call's
options are merged in); `config.baseURL ??= X`, `||= X`, `config.baseURL ?? X`
or a guard `if (!config.baseURL)` sets it only where none is set; a rewrite of
the address goes under whatever base the client then applies. A guard about
whether the address is already absolute changes nothing, as for Angular. A
function that only sets headers changes nothing and says nothing.

A rewrite that cannot be read is `api-client-base-unread` at the line that
writes it, and every request through the instance is recorded with a hole in
front of the path the instance's base gives (`${…}/orders`), read in part
rather than joined by its route alone (P280): a base chosen between two values
by a branch on anything but the address (`isAdmin ? A : B`) is a row, not a
pick, and so is a rewrite behind any other condition, a base that cannot be
read, an address rewritten in a shape that is not a base in front of it, and two
functions that set different bases with no test of the address between them
(which runs last is not read). A rewrite or a branch whose condition tests the
address's form is applied request by request, as an Angular interceptor's is
(P280, P285).

**axios handed one config object (P244).** `api({ url, method, data })`,
`axios({ ... })`, `axios.request({ ... })` and `api.request({ ... })` are read
as the other spellings: the address is `url`, the verb `method` (`GET` where
none is written), the body `data`, and a `baseURL` beside them is the call's own
base. Only an object written in place is read.

**A request between services to a host a service is reached at (P244).** A
server's request with a literal host - `fetch('https://orders.internal/items')`
- joins the service the configuration says is reached there (its name, an
alias, `services[].hosts`, or a name only the project's own network resolves,
such as `orders.default.svc.cluster.local`), `static`, `via: host`, and the
`external_api` node the reader drew for that host is dropped where nothing else
calls it. A host only the services' own setting files name joins `heuristic`.
A host no service is reached at stays `external`, as before.
`fixtures/client-interceptor-base` shows each case.

**A hook written on one call (P250).** `useFetch(url, { onRequest })`,
`useLazyFetch`, `$fetch(url, { onRequest })`, an ofetch instance called with
one, and a ky call with `hooks: { beforeRequest: [...] }` run that hook for
that request alone. It is read as an instance's is and composed with the
instance's: ofetch's call options replace the instance's `onRequest`, ky runs
the call's after the instance's (two that set different bases are a row). The
request carries `baseFrom: "call-hook"`; an unread one is
`api-client-base-unread` at the hook, worded for the one call.

**ky hooks that build the address another way (P250).** Besides the template
spelling, two more are read as a new origin in front of the old path:
`new Request(request.url.replace(location.origin, X), request)` (also
`window.`, `globalThis.`, `self.` `location.origin`, or the request's own
`new URL(request.url).origin`), and `new Request(new URL(<path>, X), request)`
where `<path>` is the request's own `pathname` (with `search` after it). The
page's origin is in front only of a request relative to the page, so the first
spelling leaves an instance whose `prefixUrl` names a host or a setting alone.
`new URL(path, X)` drops the path of a literal `X`, as the platform does. A
name the hook gives the request's address (`const url = new URL(request.url)`)
is read through. A `.replace` of anything but an origin is a row.

**Where a server listens (P250).** A request to a port on this machine -
`http://localhost:3001/orders`, `127.0.0.1`, `0.0.0.0`, `[::1]` - reaches the
service listening on that port, and the code that starts each server usually
says which that is. It is read for every server the tool reads and kept on the
service's repository node as `meta.listen: [{ port, file, line, setting?, default?,
handed?, devServer?, merged?, valueFrom? }]`, each field said where it is read
below:

| Server | Read |
|---|---|
| express, koa, fastify, NestJS, Node's own | `<server>.listen(3001)`, `listen({ port })`, `http.createServer(app).listen(port)`, through constants |
| Hono | `serve({ fetch, port })` from `@hono/node-server` (3000 where no port is written, its default), `Bun.serve({ port })` (3000, or the `BUN_PORT`, `PORT` or `NODE_PORT` that a file Bun loads sets, the first of them that does, `valueFrom` naming the file, P315: the files the script running it with `bun <file>` loads, by that command's `NODE_ENV` and `--env-file` as in the row on environment files below, and Bun's development files where no script runs it, P348), `Deno.serve({ port }, handler)` (8000), `export default { port, fetch }` |
| GraphQL servers | `startStandaloneServer` (4000 by default) and `.listen` (P245) |
| Nuxt, Nitro | `devServer: { port }` in `nuxt.config.*`, `--port` / `-p` on a `nuxi` / `nuxt` / `nitro` `dev` / `preview` / `start` script; the `.env` the `dev` command loads (or the file `--dotenv` names), by `NUXT_PORT`, `NITRO_PORT` or `PORT` (P305); 3000 where none of these says (P296) |
| Next | `-p` / `--port` on a `next dev` / `next start` script, and a workspace tool's target (P257); 3000 where none says (P296). Never its `.env`: Next decides its port before it loads the file (P305) |
| Remix's and React Router's own servers | `remix-serve`, `react-router-serve` or the classic `remix dev` started by a script: the `.env` `remix dev` loads, by `PORT` (P305); 3000 where none says (P296) |

A port is a number, a constant, or the number a setting falls back to
(`process.env.PORT ?? 3001`, `Number(process.env.PORT) || 3001`,
`parseInt(...)`, `config.get('PORT', 3001)`); a setting with no fallback is the
setting's value, which an example environment file may give (P77). A
full-stack framework's own server that no configuration, script or target
places listens on its documented default, as the fallback of `PORT` (`setting:
'PORT', default: true`), and a script's own environment moves it (`PORT=3020
next start`, `-p ${PORT:-3020}`); a script that hands the port in from somewhere
unread (`-p $PORT`) leaves it there and assumes nothing (P296). Where the
framework's command loads an environment file before it listens and none is
committed, the port an example of it gives (`.env.example`, `.env.sample`,
`.env.template`, `.env.dist`, `.env.defaults`, `env.example`) is only a candidate, kept
`default` with `valueFrom` naming the example, as weak as the default it
replaces; a committed `.env` that sets no port leaves the default (P305). A
default is the weakest word for a port; how it and the other guesses place a
request is said below.

A request with a local host and a port is joined by, in order: a host the
configuration names (`services[].hosts`, a name, an alias), `static`; else the
services whose code listens on the port and those whose setting files place
them at `localhost:<port>` (a `PORT=` in an example or development environment
file, a published container port, a worker's `dev.port`; a port written in an
environment file at the top of a workspace is no package's own, P283), which
together must be one. The join is `via: host` with `meta.listensAt` -
`src/app.ts:16`, with what decides it: the setting the port falls back from
(`(PORT)`) and the file giving that setting its value (`(PORT from .env)`),
`(its default)`, `(an example value)`, `(read through the merge at
src/config.ts:12)`, `(handed at src/main.ts:3)` - `static` where the code writes
the port as a number and `heuristic` where it is a fallback, a default, any
other guess or a setting file's value. Two services or more is the row `local-port-shared`
naming each and where it listens, and the request is not joined (counted as
`ambiguous` for a server's request). The third party a reader drew for the host
is dropped either way. The same lookup places a gateway's subgraph (P245), a
procedure client's link (P242), and a browser's and a server's request alike;
a setting's value at a port of this machine (`ORDERS_URL=http://localhost:3001`)
is placed by it too, the ports the code listens on included, except a front
end's dev server, which forwards what it does not serve (P292).
`fixtures/listen-port-joins` shows each case.

**A port or a host a caller hands (P318, P324, P330).** A request whose path
is read and whose host holds a value a caller hands - `` fetch(`http://localhost:${port}/health`) ``
called as `health(3000)` and `health(4000)`, or `':3000'` handed to be
written straight after the host - is one request per caller, at
`localhost:3000` and at `localhost:4000`, each joined to the service
listening there, in a browser and on a server alike; a caller handing nothing
read leaves the request where it is written. A number is the port only in a
port's place, after `host:`, and the path's anywhere else
(`/latest/${Paging.size}` is `/latest/:param`); on a server a caller's value
fills the host wherever the hole is - a port's place, the name's opening or
its rest (`` `https://${tenant}.shop.example` ``). The number may be kept
where a module or a class keeps it: `const PORT = 4700`, `static port =
4700`, a getter or `this.port()` answering one, a field the constructor
writes. On a server, a caller written as an arrow whose whole body is the
call (`export const productsV1 = () => readProducts('/v1')`) or a function
expression a `const` holds is a caller a request is followed out to. A number
written straight after a host with no colon - `` `http://localhost${port}/health` ``
handed 4600 - is read as the code spells it, `localhost4600`, the request
carrying `portWithoutColon`, with an `address-port-without-colon` finding
saying it names another host and no port: `action` after `localhost` or an
address of numbers, `info` after any other name, which may end in digits
(`worker3`). Such a request to `localhost` or an address of numbers is joined
by no path, from a browser as from a server, and is drawn to the outside host
`localhost4600`; one after any other name from a browser is still guessed by
its path, as a request to a host no service is reached at is. The number must
be handed or kept apart from the host: an address written out whole,
`'http://localhost4600/health'`, is a host of that name like any other, with
no `portWithoutColon` and no finding
(`fixtures/ports-handed-by-callers`, `fixtures/ports-kept-receivers-in-fields`,
`fixtures/typed-held-clients-callers-out`).

**Every way a port is decided (P254).** The port is read wherever the
repository decides it, not only on the line that starts the server:

| Where | Read |
|---|---|
| A front end's dev and preview server | `server.port` and `preview.port` in `vite.config.*` (SvelteKit, Remix, React Router, Vue, React and any other Vite front end), `--port` on a `vite`, `vite dev`, `vite preview`, `svelte-kit dev`, `remix vite:dev`, `react-router dev` script; Astro's `server.port` and `astro dev --port`; Angular's `serve` target `port` in `angular.json` and `ng serve --port`; each marked `devServer`. Vite's own 5173 / 4173 where `strictPort` keeps it there (`default`, a guess); 5173 where neither the configuration nor the script writes a port for a Vite dev server that serves a full-stack application's own routes - Remix's `remix vite:dev`, React Router's `react-router dev`, SvelteKit's `vite dev` (P303); Astro's own 4321 for `astro dev` and `astro preview` (P310), and where `server` is written as a function of the command (`({ command }) => ({ port: command === 'dev' ? 4400 : 4401 })`) each command's own port (P315). Create React App's `react-scripts start` (or `craco start`) listens on the `PORT` its script gives or that the `.env.development.local`, `.env.local`, `.env.development` or `.env` it loads sets, and on no default, since it moves to the next free port when 3000 is taken (P315). No other default |
| A port handed through code | `start(3001)` where `start = (port) => app.listen(port)`, `bootstrap({ port: 3002 })`, `(options) => app.listen(options.port)`, through up to three functions, each call its own port with `handed` naming it; a parameter's default (`start(port = 3001)`, `startAdmin({ port = 3201 } = {})`) for each caller that hands none, or where nobody calls the function (P315) |
| A settings object | `app.listen(config.port)` where a literal object in any file of the repository writes `port` (a fallback read with its setting); NestJS's `config.get('app.port')` through `registerAs('app', …)` or a `ConfigModule.forRoot({ load })` factory; convict's `config.get('port')` through the schema's `default` and `env`; a configuration a merge helper of the repository's own lays over defaults another module keeps (`const { port } = mergeConfig(given).apiOptions`) is the last of the objects it lays over each other that writes the key at its whole path - the object literals its body names, then the call's arguments - and one a setter merges into a module variable that a getter returns (`setConfig(given)` before `getConfig().apiOptions.port`) is what each call of the setter made before the read hands, laid over the variable's first value, either way with `merged` naming the merge, a guess (P305, P315); a function of the repository's own is what its `return`s answer, its parameters the call's arguments (P315). Defaults a module loads by a path written relative to its file, or built from its own directory (`require(path.join(__dirname, 'defaults'))`, `import(path.resolve(__dirname, '../config'))`, a template on `__dirname`, through a constant), are the repository's file at that path, `require` answering its `module.exports` or its named exports and `import()` its named exports and `default` (P321); defaults loaded by a path decided at run time, or naming no file of the repository, leave the port unread, with an info `listen-port-unread` row at the line that starts the server naming the load. A holder is also a class's field that is not `readonly`, or a key of an object a variable is given, written as `this.config = ...` or `holder.config = ...`: a setter's merge over itself (`{ ...this.config, ...given }`) is laid per call as a module variable's, a write inside a callback is the named function's it is in, and a constructor's write is read at each `new`; a function's variable or parameter written again holds the write before the read, and a write whose value is not read (`config = await applyPlugins(config)`) leaves the port from before it, `rewritten`, a guess with an info `listen-port-guessed` row (P321). A configuration changed in place is read where it is changed (P327): `Object.assign(config, { port })`, `Object.assign(config.server, overrides)`, `config.port = 4000`, `config.server.port = 4000` and `Object.assign(this, options)` in a constructor; of the writes made in the read's own block before it, the last one is what it holds; a source not read (`Object.assign(config, loadOverrides())`) keeps the value from before it as a guess, with an info `listen-port-guessed` row. A class's field is read per instance: `one.load(...)` is laid over what `one` reads and not what `two` does, a constructor's write is read for the instance's own `new`, and a field read through `this` in a method is read once per call of the method (`panel.start()` reads `panel`'s port, and an instance never started is not a port). An instance a parameter is handed, a field or a parameter property holds (`constructor(private server: Server)`, `this.server.start()`) is resolved to its own `new`, and a method called on a parameter is read once per caller (P329). `Object.assign` into a configuration a getter returns or a parameter is handed (`apply(config, overrides)`) is followed to the object, and a key the literal does not declare, or declares under a type its name resolves to (`const config: Config = {}; config.port = 4000`), is held where it is written (P329). A key written through a parameter (`function apply(target) { target.port = 4000; }`) is cut at the call before the read that hands the object in (`apply(config);`), where the write is a statement of its function's body and each call down to one in the read's own block is too; and a receiver handed through more than one level of parameters is told per caller at each level, out to eight functions and 256 calls (P335) |
| A setting alone | `app.listen(process.env.AUDIT_PORT)` is kept as `{ setting, file, line }`, and the service's own example environment file fills it (`AUDIT_PORT=3006`), whatever the setting is called; a value only an example or template file gives is offered rather than given, a guess (P309), and so is one a committed environment file that nothing is read loading gives (`.env.development` beside code that loads no file), whether the code reads the setting alone or the server is not read listening at all, `listensAt` saying `(a file nothing is read loading)` (P331); a file the code is read loading fills the port itself, firm |
| A container | a compose service's `ports` (`"3001:3000"`, `"127.0.0.1:3001:3000/tcp"`, `{ published, target }`), `environment` and `env_file`; `docker run -p 3009:3000 --name n -e PORT=3000` in a `package.json` script of the service. The container's environment is its image's Dockerfile (`ENV` of the stage built, compose's `build.target` else the last, with what the stages it is built from set, `ARG` defaults and `build.args` or `--build-arg` put in; a `docker run`'s image where a command of the project builds it with `docker build -t`), under each `env_file:` or `--env-file` in order, a later over an earlier, under `environment:` or `-e`; a port a setting whose name is no secret's is given in an env file the container is started with is read whatever the file is called, nothing else of a `.env` being read. A `${PORT}` the compose file writes is filled from the `.env` beside it (P325), or from the files a `docker compose --env-file` in a script, Makefile or shell script of the project hands it, in order, a later over an earlier, where several commands run one file only what they all agree on; what fills a placeholder is a port, an address or a host's name under a name that is no secret's, nothing else of the file, and it fills a port mapping, a container's name, an `env_file:`, a build's context, its arguments, its image and the `environment:` values the graph keeps (P331). A compose service's `image:` with no `build:` is read with the Dockerfile a build of the project tags it from - a `docker build -t`, another compose service's `build:` under that `image:`, a Skaffold artifact - and a `docker run`'s image likewise; an image nothing of the project builds is pulled as it is and never fetched, the info row `container-image-unread` saying so where the setting the code reads its port from hangs on it (P331). `COMPOSE_ENV_FILES` (written before the command, exported earlier in its script, or set in the `.env` beside the file) names the files where the command passes no `--env-file`, and `COMPOSE_FILE` the compose files where it passes no `-f`; what the command's own shell gives is written over every file; a file `include:`d by another is read with it, interpolated from its `env_file` or its project directory's `.env` under the including file's variables; a service that `extends:` another, in the file or another of the project, is read with the other under it, its paths rebased (P337); an `environment:` entry written with no value (`- PORT`, `PORT:`) takes what those variables give the name, and is left unset where nothing does; an `include:`'s path, `project_directory` and `env_file` are resolved from the including project's directory, its own `env_file` or `.env` giving only what the including project's environment does not, as compose documents and compose-go does (P343) |
| A script that starts the server | a command that starts a server (`node`, `tsx`, `nodemon`, `npm start`, `npm run dev`, `next start` and the like) in the service's directory, with a port the shell gives a setting - written before it, or exported earlier in the same script (`cd stock`, `export PORT=4600`, `npm start`) - gives the setting the code reads that port, firmly, `listensAt` naming the script (P337). A Makefile's own exports are its recipes' environment - `export PORT := 4700`, `PORT = 4700` with `export PORT`, a bare `export` or `.EXPORT_ALL_VARIABLES`, less `unexport`, `include`d files read, a target's `ledger: export PORT = 4710` for that target - and make's `$(VAR)` is filled into a recipe line. A program of the project's own the start list does not know is followed: a `bin` of a service's `package.json`, a path (`./bin/server`, a shell script read into its commands with the environment it is handed), a `package.json` script (`npm run api`); it is read as started where its file, or a module it imports by a relative path, listens, at the service holding that file, as is the file a runtime is handed (`node ./scripts/serve.js`). A `bin` or a path to what a build writes, started with a port, is the info row `server-start-unread` (P343). A `*.mk` another Makefile includes (a wildcard too) is read as part of it, with its variables, and not on its own; a target's variables are in effect for its prerequisites (`make dev` building `stock` with `dev`'s `PORT`), a `private` one kept. `pnpm --filter <pkg> <script>` (`-F`, a `./path` selector), `pnpm -C <dir>`, `npm run x -w <pkg>` (`--workspace`), `yarn workspace <pkg> <script>` and `bun --filter` run that package's script, and are followed there; `env X=v` and `cross-env X=v` before a command are its environment (P350). A Makefile is read for each goal a recipe runs for, `$(MAKECMDGOALS)` holding it; `ifeq`, `ifneq`, `ifdef`, `ifndef` and `else if...` are settled where the files settle their operands (make's `strip`, `filter`, `filter-out`, `findstring`, `firstword`, `lastword`, `words`, `subst` read), and one on a variable only the environment or the command line gives, or on `$(shell ...)`, has each branch read, a port read under it the info row `make-conditional-unsettled`; a pattern's variables (`%-dev: PORT = 4000`) apply to the targets it matches, a target's own and a shorter stem's winning; each target of `a b:` runs its recipe. A program's listen is followed through an import of a workspace package by its name too, to the entry its manifest names or the source its build is made from (P356) |
| An environment file the server loads | a port read from a setting (`app.listen(process.env.PORT ?? 3000)`) where the code loads a file before it listens - dotenv (`import 'dotenv/config'`, `dotenv.config({ path })`), NestJS's `ConfigModule.forRoot({ envFilePath })` (`.env` unless `ignoreEnvFile`), `process.loadEnvFile(path)` - or its script runs it with `--env-file`, `dotenv -e`, `env-cmd -f` or `bun`: a committed loaded file that sets the setting gives the port, `valueFrom` naming it, the code's fallback giving way (P315). Where several are loaded, each loader's own order decides which (P321): a file dotenv loads with `override: true` first (the last of them), then the files loaded before the code runs - a script's command, the runtime - over the code's own; Node's and Deno's repeated `--env-file` the last of them; `dotenv -e a -e b` the first, and `dotenv -c <mode>` the cascade `.env.<mode>.local`, `.env.local`, `.env.<mode>`, `.env` (a bare `dotenv -c` `.env.local` over `.env`); Bun's `.env.<mode>.local` over `.env.local` (not loaded where the mode is `test`) over `.env.<mode>` over `.env`, as Bun documents and loads them, the mode `production` or `test` where the command's `BUN_ENV`, else its `NODE_ENV`, says so and `development` otherwise, or only the files its `--env-file` names (the last of them first, of `--env-file=a,b` too), none with `--no-env-file`, for a server a script runs with `bun <file>` - a server the code starts with `Bun.serve` read by the same files of the script that runs it, and by Bun's development files where no script does (P348); the mode however the command's environment gives it - exported earlier in the script, after `cross-env` or `env`, handed down by a script that runs another, or by a container built from the repository (a Dockerfile's `ENV` under its `CMD`, a compose service's `env_file`, `environment` and `command`), a name set with no `export` reaching no program; a compose value interpolated from the project's `.env` or its default (`${MODE:-production}`), one only the shell running compose gives read as development with the info row `run-mode-unsettled`; a `node` that is Bun - under `bun --bun run`, or in an image that links or copies Bun to `node` - loading Bun's files, one in an image built on Bun's own read as Node with the same row (P356) - and none of Bun's own files where `bunfig.toml` writes `env = false`; a server several scripts or containers start with files that give different ports is heard at each (P350); dotenv's `path` list and NestJS's `envFilePath` the first that sets it. A path not written as a literal names no file, and a server whose code loads nothing keeps its fallback, a guess, with the value a committed environment file of its own gives the setting offered beside it as another guess (P325). `process.loadEnvFile(a)` called again with `b` (or `loadEnvFile` imported from `node:process`) keeps `a`'s value: as Node documents it, each call sets only what the environment does not hold yet (P327) |
| A framework that starts the server itself | `fastify start`: `-p`, then `FASTIFY_PORT`, then `PORT`, each from the command's own environment or the `.env` fastify-cli loads from the directory it runs in (with dotenv up to fastify-cli 7, with `process.loadEnvFile()` from 8, neither over a set variable), else 3000 as a default; a `FASTIFY_PORT` the `.env` gives wins over a `PORT` the command gives (P321, P327); the `port` of the file `--config` (`-c`) names, JSON or `module.exports = { port }`, comes after `FASTIFY_PORT` and before `PORT`, fastify-cli laying its command line over that file, and a file it cannot read is a `listen-port-unread` row (P329); a `--config` naming a package rather than a file that is there is the file its `exports` (for `require`) or `main` gives, the package of the workspace or installed in the repository, and an ES module or TypeScript file gives the port it exports by name (`export const port = 4000`, `export { port }`, or `exports.port`), a port only under `export default` being a `listen-port-unread` row, as `require` hands it under `default` (P335). Strapi: the `port` of `config/server.*` under `config/env/production/server.*` where that file writes one (production being the build read, or the `NODE_ENV` the script running `strapi start` sets, P329), `env.int('PORT', 1337)` moved by the `.env` or `ENV_PATH` Strapi loads, 1337 where no file writes one; another environment's override that moves the port is an info `framework-environment-differs` row (P321, P327). Gatsby's `gatsby develop` and `gatsby serve`, each a dev server: `-p` or `--port`, a `PORT=` its script gives `develop`, else 8000 for `develop` and 9000 for `serve` as defaults; a `PORT` the site's `.env.development` sets is not taken, since Gatsby loads that file after it chooses its port, and leaves the default with an info `listen-port-guessed` row (P321) |

A container mapping is reconciled with the code: the port the service listens
on inside the container - the value its environment gives the setting the code
reads, or else the code's own port - meets the mapping's container side. A
request to `localhost:3001` then joins with
`listensAt: src/app.ts:10, published as 3001 by docker-compose.yml`
(`heuristic`: the mapping holds where the container runs), and a request on the
container's network to `orders:3000` with
`listensAt: src/app.ts:10, in the container orders (docker-compose.yml)`; the
settings' hosts say which side each came from (`mapped.side`). A mapping whose
container side the code does not listen on is the note `published-port-unheard`
at the mapping's line, naming where the code listens there - the port the
container's environment gives the setting the code reads where it gives one,
not the code's fallback (P283) - and the request is still joined by the file.
That environment is the container's own: a value it gives the setting is
firm, `listensAt` naming the env file or Dockerfile it is from, and the
service's own environment files on the machine are not the container's
(P325). A front
end's dev server whose proxy is not read forwards what it does not serve, so a
request to its port that its service has no route for is decided by the next
way. `fixtures/port-sources-joins` shows each case.

**A port that is only a guess.** Not every port says where a service runs. A
port the code writes as a number, the value an environment file the server or
its framework loads gives the setting it reads, a setting file's host where
the code is read loading the file, the port a command of the project starts
the server with gives the setting (P337), and a container's published port
are firm. Four are guesses: a framework's or a library's own default (P296);
the value an environment file only offers - an example or template file's,
`PORT=` in `.env.example` or what it gives a setting the code reads alone
(P309), or a committed file's that nothing is read loading, `PORT=` in a
`.env.development` beside code that loads no file, whether the code reads
the setting alone or is not read listening at all (P331), `listensAt` saying
`(a file nothing is read loading)`; a port read through a merge helper or a
held configuration (`merged`, P305), or from before a write not read
(`rewritten`, P321); and the fallback the code writes for a setting nothing
on this machine gives, `process.env.PORT ?? 3000`, which is what the code
assumes rather than where a run is placed (P313), with each value an example
or a committed file nothing is read loading gives that setting offered beside
it (P325). One service heard twice at a port keeps its firmest
word, so a published port is not lost behind the fallback it publishes. Where
anyone is placed at the port firmly, every guess at it is dropped - a
default, a merge, an offer, a written fallback - so a guess never makes a
port two services' at once, and only two firm services are
`local-port-shared` (P319). Where
everyone heard there is there by a guess, the port is no evidence which
service a request means (P300, P307), and each is asked whether it serves the
request: a route for its verb and path (under a prefix the service puts in
front of every route too), a catch-all answering a path read in part, for a
GraphQL operation an endpoint at its path, and for a tRPC or gRPC link a
procedure it declares or the method's gRPC service it implements (P305). One
that serves it is the join, `heuristic`, and several are `local-port-shared`.
Where none does, the written fallbacks are taken, else the merged and offered
ports, which outrank the defaults; and where only defaults are left the port
places nothing, so the request is joined as it would be with nobody heard
there - by the endpoint at the value's path, a host's rules, the
single-endpoint rule or the setting's name - or drawn to the third party
`localhost:3000`. So two applications on one framework's 3000 take no request
from each other, and an application's request to its own route on a port a
merged server shares joins its own route. The same question is asked of a
setting's value, a host written in a request, a proxy's target and a
gateway's subgraph alike. `fixtures/framework-ports-chains`,
`fixtures/assumed-port-requests`, `fixtures/env-file-ports`,
`fixtures/branch-settings-offered-ports`,
`fixtures/chain-candidates-written-fallback` and `fixtures/held-config-ports`
show each case.

**Where a request is forwarded, and where a container listens (P257).** A
server's proxy is read where its framework writes it, kept on the repository
node as `meta.proxy: [{ path, target, to, file, line, after? }]`:

| Server | Read |
|---|---|
| Vite (React, Vue, Svelte, SvelteKit and any Vite front end) | `server.proxy` and `preview.proxy`: `'/api': 'http://localhost:3001'`, `{ target, rewrite: (path) => path.replace(/^\/api/, '') }` |
| Angular | the `proxyConfig` of the `serve` target in `angular.json` or `project.json`, and `ng serve --proxy-config`: `proxy.conf.json` or a module exporting the table, `{ "/api": { "target", "pathRewrite": { "^/api": "" } } }` or `[{ "context": [...], "target" }]` |
| Nuxt, Nitro | `nitro.devProxy` (`devProxy` in `nitro.config.*`), which mounts the target at its prefix and so takes the prefix off; a route rule's `proxy` in `routeRules` and `nitro.routeRules`, `'/api/**': { proxy: 'http://localhost:3001/**' }` |
| Next | what `rewrites()` answers, a list or `{ beforeFiles, afterFiles, fallback }`, where the `destination` is an address outside the application; a trailing catch-all (`/:path*`) is the rest of the path |
| Create React App | `"proxy"` in `package.json`: every request its dev server has no file for, path unchanged |
| A workspace tool's webpack dev server | the `proxyConfig` of an `@nx/webpack:dev-server` (`@nx/react`, `@nx/web`) target in `project.json` |

A request with no host, from a front end whose server forwards its path, and a
request to such a server's own port (`localhost:5180/api/orders`), join the
service at the target's host at the rewritten path (`/orders`): `via: proxy`,
`heuristic` (a proxy is how a server is run, not what the code says), the edge
carrying `proxiedBy` (the rule's `file:line`), `proxiedAs` (where the path
changes) and the target's `listensAt`. A rule is matched before the server's own
routes, except Next's rewrites after its files and Create React App's proxy,
which only take what the server does not serve. A path the target serves no
route for is `target-route-not-found` at that service; a target no service is
reached at is drawn as a third party (`calls`, `via: proxy`) with the note
`proxied-to-third-party`. The dev server's own host is not drawn as a third
party where its proxy forwards. A rule whose prefix is a pattern, whose target
is not written as an address, or whose rewrite is anything but a literal
replacement of its prefix is the row `proxy-rule-unread`, and the requests
under it are decided as if no proxy were there. `fixtures/dev-proxy-joins`
shows each case.

A cluster's manifests are read from every service's repository and beside the
configuration: plain YAML files, several documents to a file, declaring a
`Deployment`, `StatefulSet`, `DaemonSet` or `ReplicaSet` (its pods' labels, its
containers' named ports and literal `env`) and a `Service` (its name, namespace,
selector and each `port` → `targetPort`, a named one resolved through the pods
it selects). A service object is the project's service whose workload it
selects (a workload known by the service's name, its pods' `app` labels, a
container's or an image's name, or the only workload a service's own
repository declares), or the service of its own name where it selects none. A
chart is rendered with its values and a kustomization built with its patches
and overlays (P260, below); a template outside a chart is read where its values
are literal: a line that is only a directive is dropped, and a value that is a
template expression is not read (a port or a name written so is skipped). Each name a service object
routes is a host (`orders`, and with a namespace `orders.shop`,
`orders.shop.svc`, `orders.shop.svc.cluster.local`), and its ports are hosts
with `mapped.side: 'routed'`. A request to `http://orders/orders` (the port the
scheme defaults to where none is written) joins with
`listensAt: src/server.ts:10, behind orders:80 (k8s/orders.yaml)`, the pods'
environment outranking the code's fallback as a container's does; a `targetPort`
the code does not listen on is `published-port-unheard`. The pods' environment
is the Dockerfile of the image the container runs, where the project builds it
(a `docker build -t`, a compose service's `build:` under its `image:`, a
Skaffold artifact), under the manifest's `env`, `listensAt` naming the
Dockerfile a port is from; an image nothing of the project builds is the info
row `container-image-unread` where the port hangs on it (P331). The keys of a
config map (`envFrom.configMapRef`, `env[].valueFrom.configMapKeyRef`) are
written over the image's, each `listensAt` naming the file its value is
written in; a setting a `Secret` gives is read by name only, its value never,
so a port the code reads from it is not taken from the code's fallback and
`published-port-unheard` says so, naming the Secret, its key and the manifest that writes it where one read does (P343: a Secret's values are never decoded or kept, a kustomize `secretGenerator`'s neither); and an image whose name is a template value
the chart's values do not settle is `container-image-unread` as well (P337).

A request on a container's or a cluster's network to a port the service is not
reached at there - a compose or `docker run` mapping's published side
(`search:4010` where `4010:3000`), or the containers' own port behind a routed
name (`orders:3000` where `orders:80` routes to 3000) - will not connect: it is
the finding `network-port-unreachable` naming the hosts that do reach it, and
is not joined (counted under `noRoute` for a server's request).

The last ways a port is set: `docker run -p` in a `Makefile`, a `*.mk` or a
`*.sh` file at the top of the service or in its `scripts/` or `bin/` (a command
continued with `\` read as one); the `port` of a workspace tool's target in
`project.json` whose executor starts a server (`@nx/next:server`,
`@nx/vite:dev-server` and `preview-server`, `@nx/webpack:dev-server`,
`@nx/angular:dev-server` and Angular's own builders; never `@nx/js:node`, whose
`port` is the debugger's); and a NestJS settings object handed in by its token,
`config.port` of `@Inject(appConfig.KEY) config: ConfigType<typeof appConfig>`,
of `app.get(appConfig.KEY)` or of any value typed `ConfigType<typeof
appConfig>`, read at the `registerAs` factory's key. `fixtures/cluster-port-joins`
shows each case.

**Every way a cluster or a proxy routes a request (P260).** Manifests are read
the way the tools that apply them build them.

| Written as | Read |
|---|---|
| A chart (a folder with `Chart.yaml`) | each template of `templates/` rendered with the chart's `values.yaml`, then the values files (`-f`, `--values`) and `--set`s of the `helm install`, `helm upgrade` or `helm template` a script, a Makefile or a `package.json` of the service or the project runs, its release name (the chart's name where no command names one) and `--namespace`; value lookups, pipelines (`default`, `quote`, `printf`, `toYaml \| nindent`, `include` of a `define` in a `.tpl` helper), variables, `if` / `else if` / `else`, `with`, `range`, `template` |
| A kustomization | the files and folders `resources`, `bases` and `components` list (another folder's kustomization built first), `patches` and `patchesStrategicMerge` (strategic merge: containers, env and ports merged by name or port) and `patchesJson6902` (`add`, `replace`, `remove`), `images`, `namespace`, `namePrefix`, `nameSuffix` (reaching an `Ingress`'s backends too); `replicas` say nothing a join needs, and labels are written where kustomize writes them (P295, below) |
| An `Ingress` | each rule's `host` and path (`pathType` `Prefix` by whole segments, `Exact`, and under `nginx.ingress.kubernetes.io/use-regex` or `rewrite-target` a pattern matched from the start, ignoring case), its backend's service object and port (by number or name), `defaultBackend`, and `rewrite-target` with its groups (`/$2`) |
| An `HTTPRoute` | its `hostnames` (or its parent `Gateway`'s listeners' `hostname`), each match's `PathPrefix`, `Exact` or `RegularExpression`, its `backendRefs`, and a `URLRewrite` filter's `ReplacePrefixMatch` or `ReplaceFullPath` |
| A `NodePort` or `LoadBalancer` service object | each port's `nodePort`, reached at `localhost:<nodePort>` where the cluster runs on the machine |
| `kubectl port-forward` | in a script or a Makefile of a service or the project: `svc/orders 8080:80` reaches what the object routes port 80 to, `deploy/stock 4001:4000` the pods' port 4000 |

A template condition the values decide is decided; one they cannot (a value
the cluster answers, `.Capabilities`, `lookup`, a function the reader does not
know) is rendered both ways, every way up to sixteen, and where the ways
declare the same ports, names and routes they are read, and where they do not
the template's literal lines are read and the row `manifest-unread` says
which conditions. A value nothing gives is read as nothing written. Where
overlays build on one base, or a chart is installed several ways, and they
declare different ports, names or routes, the one the configuration names
(`settingFiles.overlays`, `settingFiles.chartValues`) or whose folder or values
file is named for `settingFiles.environment` is read; with no choice the base
(or the chart's own values) is read alone and the row
`manifest-overlay-unchosen` says so. A patch operation other than `add`,
`replace` and `remove`, a base outside the project and a way in that splits a
path between two services by weight are `manifest-unread`. Each row is said by
the service the objects it names are.

A request to a public host a way in routes (`https://shop.example.test/orders`)
joins the service behind the object its rule sends to, at the path the rule
rewrites it to: `via: ingress`, `heuristic`, `proxiedBy` (the rule's
`file:line`), `wayIn` (`ingress/shop`, `http-route/inventory`), `proxiedAs`
where the path changes, and the service's `listensAt` behind the name. A rule
for the path exactly is taken first, then the longest prefix of whole segments,
a pattern by the segments it starts with as literals and before a prefix as
long. A request with no host from a front end a way in serves at a public host
is a request to that host. A request to `localhost:30080` joins with
`listensAt: …, at node port 30080 of orders (charts/orders/templates/service.yaml)`,
and one to a forwarded port with
`listensAt: …, forwarded from 8081 to svc/catalog by Makefile`.

The proxy rules P257 left out are read too. A Vite key that starts with `^`
is a regular expression the whole path is matched by. A rewrite that is any
regular expression replaced by a literal (`path.replace(/^\/api\/v\d+/, '')`,
`pathRewrite: { '^/catalog/v\\d+': '' }`) rewrites the whole path. A target
read from a setting (`target: process.env.ORDERS_URL`, `env.VITE_API_URL` of
`loadEnv`, `` `${process.env.ORDERS_URL}/orders/:path*` `` in a Next rewrite,
a route rule's `proxy` built over one) takes the one address the service's own
files give the setting (P77), or the literal fallback written beside it, and
the edge says `proxiedTo: [ORDERS_URL from .env.example]` (one entry per hop
whose target a setting gives, in the order the request passes them, P263); with neither it is
`proxy-rule-unread`. An http-proxy-middleware `router` written as a table sends
a path key under the prefix to its own target, rewritten as the prefix is; a
key with a host routes by the request's host and is a row. A request forwarded
to a server whose own proxy forwards it again is followed again, through up to
four servers, the edge carrying `proxiedThen` with each later rule; a longer
chain, or one that comes back to a server it passed, is the row
`proxy-chain-unfollowed` and is not joined. A Next server's request with no
host (`fetch('/api/health')` in a server component, in a page its server half
reads) is a request to its own address: its own route, or where its rewrites
send it (`via: ownOrigin`, `heuristic`); where the browser makes the same
request in the same place, what is wrong with it is said once, by the
browser's. `fixtures/cluster-route-joins` and `fixtures/proxy-chain-joins` show
each case.

**Every way a cluster is installed and a server asks itself (P263).** What
installs the manifests is read as well as the manifests.

| Written as | Read |
|---|---|
| A `helmfile.yaml` (or `helmfile.yaml.gotmpl`, `helmfile.d/`) at the top of a service or the project, or one `helmfile -f` names | each part rendered over the environment (`.Environment.Name`, `.Values`, `.StateValues`), `environments.<name>.values` (files, `.gotmpl` rendered, or inline), and each release's chart (a folder of the project), values files and inline values in order, `set`, `namespace`; `installed: false` and a false `condition` leave it out. One install per release per environment: those `helmfile -e` commands name, else every one it declares |
| A chart's dependencies | each `dependencies` entry of `Chart.yaml` (or `requirements.yaml`) with a `file://` repository, and every chart unpacked in `charts/`, rendered inside the parent's release with the parent's `<alias or name>:` values and `global:`, the helpers of the whole tree shared; a `condition` or every `tags` false leaves it out. Read only through the parent unless a command installs it itself. A packed dependency (`charts/<name>-<version>.tgz`) is unpacked in memory and rendered as a folder is, its files said inside the archive (`charts/api-1.2.0.tgz/api/templates/service.yaml`); what a dependency hands up through `import-values` (`data`, the child's `exports.data` at the parent's root, or `{ child, parent }`) is in the parent's values under the parent's own, each dependency's own imports settled before it hands any up, as helm imports bottom-up (P289, P295). One only a chart repository has, which nothing fetched into `charts/`, is `manifest-unread` (P295) |
| A kustomization's `helmCharts` | a chart under `helmGlobals.chartHome` (default `charts`) rendered with its `valuesFile`, `additionalValuesFiles`, `valuesInline`, `releaseName` and `namespace`, part of the build; one only a repository has is `manifest-unread` |
| `configMapGenerator`, `secretGenerator` | a `ConfigMap` or `Secret` of the build from `literals` and `envs` files (`behavior: merge` / `replace` change the base's); each of its `files` a key holding the file's whole text, under its name or the key written before it (`key=path`, P289) |
| `replacements` | the value at a source's `fieldPath` (`delimiter` / `index` picking a part) written at each target's `fieldPaths` (`a.b.[name=x].c`, an index, `*`, `create`), after every other transformer; a source not built or a path not there is `manifest-unread`. `vars` are read as P273 says below |
| A pod's environment from a config map or a secret | `envFrom` (`configMapRef`, `secretRef`, `prefix`) and `env[].valueFrom` (`configMapKeyRef`, `secretKeyRef`) of a `ConfigMap` or `Secret` of the same manifests, said at the file that writes the value (`PORT from deploy/base/stock.env`) |
| An `Ingress` rule with no `host` | a way in at any host the controller is reached at, followed for the requests with no host of a front end it serves; not for a public host another rule names (ingress-nginx serves such a host by its own rules alone, other controllers fall back) nor for a host no rule names (nothing says it reaches the cluster). Each path of an `Ingress` is a way in at its own rule's host |
| Commands in pipelines | `helm install` / `upgrade` / `template`, `helmfile`, `kubectl apply -k`, `kubectl kustomize`, `kustomize build` and `kubectl port-forward` in a GitHub workflow's `run:` and a GitLab job's `script:`, as in a script or a Makefile (`*.mk`, `GNUmakefile` too); the overlays commands apply are the ones one is chosen among, and one they alone apply is read. A pipeline's `docker run` is not a container of the service: it runs on the pipeline's machine |

A server's own request with no host is said where it will not work. In a
service whose server resolves its requests against its own address (Next, and
now Nitro and Nuxt), a request the platform `fetch` (or `ofetch` imported) makes
with a path and no host is drawn to the route the path names, as P260 drew it,
and the finding `server-request-without-origin` says it throws as written: on
the server there is no page address to resolve it against. It is not said where
the browser makes the same request at the same place, unless the file holds
one of the service's own ways in (a route handler runs on the server whoever
else reads it), nor for a client whose base the reader does not see (an axios
instance). Nitro's `$fetch('/api/orders')` on the server is a call into the
same service: its routes answer it in process, so it joins its own route
`via: inProcess`, `static`, or where its route rules and `devProxy` forward it,
and nothing more is said; a `$fetch` whose options write a `baseURL` is not
read. `fixtures/cluster-install-joins` and `fixtures/own-origin-requests` show
each case.

**The deployment templating P263 left out (P273).**

| Written as | Read |
|---|---|
| A helmfile's `bases` | each base a helmfile of its own, layered under the part that names it as helmfile layers them: its parts first (rendered over what the parts before gave), its environments' values merged before the helmfile's own, its releases before the helmfile's; paths in a base are written from the helmfile's folder, as helmfile loads one. A base of a remote source or not in the project is `manifest-unread` |
| A release's `needs` | kept as the releases it is installed after (`ChartInstall.needs`), by `name`, `namespace/name` or `context/namespace/name`. A command that keeps releases by name (`-l name=orders`) with `--include-needs` keeps what they need too, `--include-transitive-needs` what that needs in turn - from its own helmfile first, else from any helmfile of the state (P299). A need is answered by any release of the state, a sub-helmfile's included, and installed after it (P295); one no release of the state is, is the finding `release-need-undefined`: helmfile refuses to apply the helmfile |
| `helmfile -f <folder>` | every helmfile of the folder in order, as `helmfile.d/` is read |
| kustomize `vars` (deprecated) | each var the value at its `fieldref.fieldpath` (default `metadata.name`; `spec.ports[0].port` as written) of the one resource its `objref` names, after every transformer has run (a name carries its prefix), substituted for `$(NAME)` in the fields kustomize substitutes vars in by default: a container's and an init container's `command`, `args` and `env` values in any pod template, an `Ingress`'s hosts and a `ConfigMap`'s data. Vars of the bases a build builds on are substituted in the whole build. A var whose resource is not built (or is more than one) or whose field holds no value is `manifest-unread` and its references are left as written; a `$(NAME)` no var declares is the container's own |

`fixtures/cluster-templating-joins` shows each case.

**What a helmfile and a kustomization build from beyond that (P289, P295,
P299, P306).**

| Written as | Read |
|---|---|
| A helmfile's `helmfiles:` | each sub-helmfile (a path, or a `*` pattern) a state of its own, read in the environment of the helmfile naming it and before its releases, as helmfile applies them: the entry's `values` are its state values, and its own `selectors` keep its releases, else the command's. Under `HELMFILE_EXPERIMENTAL=explicit-selector-inheritance` (or `true`), written on the command or in its environment, one writing none keeps every release and only `selectorsInherited: true` takes the command's (P295). One fetched from elsewhere (`git::`, an address), named by a template, not in the project, naming a helmfile that names it, nested deeper than four, or writing both `selectors` and `selectorsInherited` is `manifest-unread` |
| A release's `templates:` and `inherit:` | the release templates declared in the release's own part or a part before it, each `inherit` entry's merged in order under the release's own fields, its `except` keys left out, and the lists of `values`, `set`, `secrets` and `needs` appended (an entry naming a template none of those declares is `manifest-unread`); a release field written as a template, escaped in the helmfile (``{{`{{ .Release.Name }}`}}``), rendered with `.Release.Name`, `.Release.Namespace`, `.Release.Labels` and `.Release.Chart` and the environment, one that does not render one way kept and said. A YAML merge key (`<<: *defaults`) is merged in every YAML file read |
| Selectors | `-l` / `--selector` keeps a release by any of its labels - its `labels:`, the helmfile's `commonLabels`, and `name`, `namespace` and `chart` - over the whole state. A kept release whose chart a chart repository or a registry (`oci://`) holds, or whose path holds no `Chart.yaml`, is `manifest-unread` naming the repository (and its address where declared), about the releases needing it too; one nothing keeps is not said (P299) |
| A kustomization's `configurations:` | each file's `nameReference` (the fields of other kinds that name a resource of its kind, renamed with the level's prefix and suffix) and `varReference` (fields vars are substituted in beside the default ones), and the fields its `commonLabels`, `commonAnnotations`, `namespace`, `namePrefix`, `nameSuffix` and `images` add to where the kustomization's own transformers write (P295); a base's configurations carry up into what builds on it, as kustomize merges them |
| `transformers:` and `generators:` | the configurations a file, an inline text or a folder holds - a folder built first as the kustomization it is, with its own patches, prefixes, labels and generators (P299). The built-in `PrefixSuffixTransformer`, `PrefixTransformer` and `SuffixTransformer` (by default over the name), `LabelTransformer`, `AnnotationsTransformer`, `NamespaceTransformer` (`unsetOnly` too), `ImageTagTransformer`, `PatchTransformer`, `PatchJson6902Transformer`, `PatchStrategicMergeTransformer`, `ReplacementTransformer` and `ValueAddTransformer` (its `value`, by default the folder's name, at each target's `fieldPath`, by default `metadata/namespace`, made where missing, or as segment `filePathPosition` of a path) run over the fields their `fieldSpecs` name, after the kustomization's own fields; `ConfigMapGenerator`, `SecretGenerator` and `HelmChartInflationGenerator` are the fields they stand for, and `IAMPolicyGenerator` writes its service account. `ReplicaCountTransformer`, `HashTransformer` and `SortOrderTransformer` change nothing read; any other built-in, and an exec or Go plugin or a KRM function kustomize runs, is `manifest-unread` |
| `commonLabels`, `labels:`, `commonAnnotations` | written where kustomize writes them: `commonLabels` in a resource's metadata, a service's selector, a workload's selector and its pod template; `labels:` in the metadata and, by `includeSelectors` and `includeTemplates`, the selectors and the templates, and at its own `fields` |
| A field naming a resource | renamed with the resource, matched against every name it had, a base's included, after every transformer has run: kustomize's own name references - the config maps and secrets a pod's volumes, environment and pull secrets name, an `Ingress`'s TLS secret, the service an `Ingress`, a stateful set, an API service or a webhook names, a pod's service account and a binding's subjects, the claim a volume names, the role a binding names, the workload a horizontal or vertical pod autoscaler targets (P299), and the storage class, priority class, ingress class and volume a resource names (P306) - and those its configurations add. A reference that writes its `kind` names only that kind. A replacement's or a transformer's selector reads `namespace`, `labelSelector` and `annotationSelector` (`=`, `==`, `!=`, `k`, `!k`, `in`, `notin`) |
| What is run, not read | a release's or a helmfile's `hooks`; and `.Release` in an action of a helmfile's own text (not a raw string), which helmfile's first pass refuses, said with the escaped form to write. Each is `manifest-unread` saying why |

`fixtures/cluster-transformer-joins` and `fixtures/cluster-templating-needs`
show each case.

A custom broker entry:

```jsonc
{
  "name": "in-house-bus",
  "channelKind": "channel",
  "producers": [
    {
      "receiverType": ["EventBusService"],  // the class publishing through it
      "method": "publish",                  // the method that sends
      "channelArg": 0,                      // which argument names the channel
      "payloadArg": 1,                      // which one carries the message
      "kind": "event"
    }
  ],
  "consumers": ["OnBusEvent"],              // decorator names that mark a handler
  "subscribers": [
    {
      "receiverType": ["Broadcaster"],      // the class receiving is asked of
      "method": "pSubscribe",               // the call that begins listening
      "channelArg": 0,                      // which argument names the channel
      "handlerArg": 1,                      // which one holds what runs
      "kind": "event"
    }
  ],
  "subscriptionSpelling": {                 // only for a bus that subscribes by a pattern (R193)
    "pattern": { "kind": "segments", "delimiter": ":", "one": "*" }
  }
}
```

### The framework's transports, TCP, NATS and MQTT

A NestJS client and handler are written the same on every transport -
`client.emit('orders.created', …)`, `@EventPattern('orders.*')` - so a call or
a handler is read under the transport its client or server is registered with
(P410): a client registered with `ClientsModule.register([{ name, transport }])`
(or `registerAsync` with a factory answering the options), made by
`ClientProxyFactory.create({ transport })` in a provider's factory or a field,
decorated `@Client({ transport })` or typed as the transport's own client class
(`ClientNats`); a handler of a microservice created with
`createMicroservice(App, { transport })` or connected with
`connectMicroservice({ transport })`, or one whose decorator names a transport
itself. The options may be written in place or in a constant.

| Transport | Read as | Also read | Subscribes by a pattern |
|---|---|---|---|
| `Transport.TCP`, or none written (the framework's default) | `nestjs-tcp` (R185): its channels are the handlers' patterns, drawn as `channel` and named as written (`{"cmd":"sum"}` for `{ cmd: 'sum' }`) | - | no: a pattern is compared whole |
| `Transport.KAFKA` | `nestjs-kafka` | the `kafkajs` client: `producer.send({ topic, messages })`, `producer.sendBatch({ topicMessages: [{ topic, … }] })` (one publish per entry), `consumer.subscribe({ topic \| topics })` with the `eachMessage` or `eachBatch` its `run` takes (P412) | a native subscription by a regular expression - a literal, a `const` holding one, `new RegExp` with arguments the code states - run over the graph's topic names; a string is a name |
| `Transport.REDIS` | `redis-pubsub` | the `redis` and `ioredis` clients: `publish`, `subscribe`, `pSubscribe`/`psubscribe`/`PSUBSCRIBE`, `sSubscribe` (P409) | the pattern verb always, a handler where its server's `wildcards` is `true`: a glob over characters, `*` `?` `[..]` `[^..]` `\` |
| `Transport.NATS` | `nats` | the `nats` client: `publish`, `request`, `subscribe(subject, { queue, callback })` and a `for await` over a subscription | `.` separates tokens; `*` is one, `>` one or more and only last |
| `Transport.MQTT` | `mqtt` | the `mqtt` client: `publish`, `publishAsync`, `subscribe(topic \| topics \| { [topic]: options })` with its `message` listener | `/` separates levels; `+` is one, `#` any number (none too) and only last; no wildcard at the first level hears a topic starting with `$` |
| `Transport.RMQ` | `nestjs-rabbitmq` | `@golevelup/nestjs-rabbitmq` (`AmqpConnection.publish(exchange, key, …)`, `@RabbitSubscribe({ exchange, routingKey })`) | where the server's `wildcards` option is on: `.` separates words; `*` is one, `#` the rest (none too) and only last - see "RabbitMQ exchanges" below |
| any other, or none read | `nestjs-tcp`, the framework's default | - | no |

A consumer whose messages are shared among a group's members carries
`meta.group`: a NATS queue group (the client's `{ queue }`, the microservice's
`queue` option or a handler's extras) and an MQTT shared subscription
(`$share/workers/orders/#` is the filter `orders/#` in the group `workers`).
A name with a part not read (`` `orders.${region}` ``) is never read as a
pattern. A NATS or MQTT service is read as one where the manifest names the
client package or the code registers the transport; Kafka is read as one where
the manifest names `kafkajs` or the code registers `Transport.KAFKA`, never for
`@nestjs/microservices` alone (R185). Where no transport is read at all - a
handler whose microservice is made in another repository, a client injected by
a token registered nowhere read - it is read under `nestjs-tcp`, the
framework's default, saying so in a `nest-transport-unread` row (`info`) only
where a reading of another transport is in play. Where a microservice's or a
client's transport is written and not read, it is read under `nestjs-tcp` too
and always says so in that row. A handler of a hybrid application that
connects several transports listens on each, so it is drawn on each (R194):
one consumer per transport, its id the handler's with `@<adapter>` after it
(`…ShippingController.onOrder@nats`), each with its own adapter, its own
server's options (a NATS queue group is not the MQTT server's) and its pattern
in its own transport's spelling - `orders/+/created` is an MQTT filter and a
NATS subject of its own. A transport of them that is not read is named in the
row, and the handler is drawn on the read ones. A client is registered with one
transport, and where that is not one transport read it is still read under
`nestjs-tcp`, saying so.
`fixtures/nest-tcp`, `fixtures/nest-nats`, `fixtures/nest-mqtt` and
`fixtures/redis-patterns` show each case.

A Kafka consumer subscribed by a regular expression (`consumer.subscribe({
topics: [/^orders\./, 'audit'] })`) is drawn on a channel named by the
expression's text (`/^orders\./`) and joined to every topic it selects, the
expression compiled once with its flags and run over the graph's own topic
names only. One built from a value worked out when the code runs (`new
RegExp(prefix)`) is drawn on nothing, with a `pattern-unreadable` row. The
handler is the `eachMessage` (or `eachBatch`) of the `run` called on the same
consumer: in the same method or function, or, where that holds none, anywhere
the consumer is known to be the same one (R200) - the same field in another
method of the class, the same variable in another function of the module, what
the same factory answers called with nothing (`this.consumer()`) - or
through the functions of the repository's own (R207, R211): a `run` on the
parameter of a function the consumer is handed to (`startRun(consumer)`), and
on through whatever that function hands it to; or, where the subscription is
made on a parameter, a `run` on what each caller hands in, where that value is
the same, and on up through that caller's callers (and down into what they
hand it to, never back up out of a function it went down into, so two callers'
consumers are never mixed). A function met again is not read twice, and the
walk reads at most 5000 calls, as a walk out from a publish does (P267); where
it stops there with nothing found, the row says how many functions it was
followed through. Where it only
delegates, the method or function it calls; where it is written in place, the
method that holds the `run`. Two `run`s elsewhere handing the same consumer a
handler, or none read at all, take none: the body that subscribes stands for
the handler, with a `consumer-handler-unresolved` row naming each `run`. Where
the handler (or what it delegates to) chooses on the topic - a `switch` or an
`if` on the `topic` it is handed, destructured or read off the payload, or the
`batch.topic` an `eachBatch` is handed (R200) - each branch's method or
function is also drawn as a consumer of the topics it chooses, so a handler for
`orders.created` inside a `/^orders\./` subscription is on that topic only. A
branch runs the first method of the class it calls, else the first function of
the repository's own (in the same file or imported); a handler written in a
function with no class around it is read the same way. A branch choosing a
topic the subscription neither names nor selects, a case not written as a
literal or a constant, or a branch that calls neither is drawn on nothing, with
a `topic-choice-unread` row (`info`). `fixtures/kafka-regex` shows each case.

### RabbitMQ exchanges

A RabbitMQ channel is the routing key; the exchange is `meta.exchange` on the
producer and, for a `@RabbitSubscribe` binding, on the consumer. How a
binding's key is read depends on the type of its exchange (P411), read where
the exchange is declared: `RabbitMQModule.forRoot({ exchanges: [{ name, type }] })`
(the options in place, in a constant - followed through imports - or answered
by `forRootAsync`'s `useFactory`; an entry with no type takes
`defaultExchangeType`, else `topic`), `channel.assertExchange(name, type)` on an
`amqplib` or `amqp-connection-manager` channel, and the options of an RMQ
microservice (`exchange`, else the queue's name where `wildcards` is on;
`exchangeType`, else `topic`).

| Exchange type | A binding's key |
|---|---|
| `topic` | a pattern scoped to the exchange: `.` separates words, `*` is one word, `#` zero or more anywhere (`order.*`, `order.#`, `#`, `*.created`); a list of keys is one consumer with each key read on its own. The pattern is drawn on a channel of its own, `order.* (exchange orders)`, so a publish whose key has a part not read (`` `order.${kind}` ``, the channel `order.${…}`) is selected by `order.#` and is a maybe for `order.*` |
| `direct` | a name, compared whole: `payment.*` hears only a publish with that very key |
| `fanout` | ignored: the binding hears every publish to the exchange, joined with `via: fanout`, static |
| `headers` | a name, compared whole, with an `exchange-by-headers` row (`info`): the message's headers decide |
| not read | a name, compared whole; where it holds a `*` or `#` word, also a pattern joined `heuristic`, its `because` saying the exchange's type is not read |

A handler of an RMQ microservice reads its pattern by the server's options:
with `wildcards: true` (and an exchange type of `topic` or `fanout`) it is a
pattern by the framework's own matching - `#` last only - scoped to the
transport, since the client publishing to it is registered with options of its
own; without `wildcards` it is a name. A publish with an empty key names the
exchange itself: `publish('audit', '', …)` is the channel `audit`.
`fixtures/rabbit-topics` shows each case.

On a plain `amqplib` or `amqp-connection-manager` channel the binding is a call
of its own (P417): `channel.bindQueue(queue, exchange, key)` routes to the
queue what the exchange receives under the key, and `channel.consume(queue,
onMessage)` reads the queue. The consumer is joined to the queue's name (what
`sendToQueue` sends to) and to each binding of its queue, read by the
exchange's type as in the table above - a pattern on a topic exchange, the key
on a direct one, every publish on a fanout one - each edge carrying
`meta.binding` (the queue, the exchange, the key); the consumer's `meta.exchange`
names the exchange, or `meta.exchanges` each one. A queue is matched to its
bindings by its name, through constants and the name `assertQueue('jobs')`
answers (`q.queue`, `{ queue }`), wherever in the repository the binding is
written; a queue the broker names (`assertQueue('')`), or one held in a
variable, by that variable, so in the same function or class. A binding whose
exchange is not read keeps its key as a name (a pattern only as a guess); one
whose key is not read is joined to nothing; one whose queue is not read and is
held in no variable a consumer reads is joined to no consumer. Each is a
`queue-binding-unread` row (`info`). The queue `consume` names is a name
whatever it holds (R200): `consume('audit.*')` reads the queue called
`audit.*`, never a key pattern - only a binding routes by a pattern.
`fixtures/plain-workers` shows each case.

**Across services (R201).** An exchange and a queue's bindings are the
broker's, not one repository's: a setup service binds the queue, a worker
consumes it, a publisher declares the exchange. Each service's reader keeps
what it read on the service's own node (`meta.exchangeFacts`: the exchanges
it declares and their types, the bindings of queues read by their name), and
`build` joins them across the project, the same broker assumed as it is for
every channel's name:

- A binding read in one service feeds a consumer of its queue in another,
  read by the exchange's type exactly as above. The edge's `meta.binding`
  adds the `service`, `file` and `line` it was read at, the consumer's
  `meta.exchange` (or `meta.exchanges`) names the exchange, and one
  `queue-bound-in-another-service` row (a note) says where the bindings were
  read. Every service's bindings of the queue apply, as on the broker.
- A binding on an exchange its own service declares nowhere is read by the
  type the other services declare it with: a topic pattern there is no longer
  a guess. The edge carries `meta.exchangeDeclaredIn`, and one
  `exchange-type-in-another-service` row (a note) says which service declared
  it. Where the other services disagree, or one declares it with a type not
  read, it stays a guess, its reason naming them. A service's own declaration
  always wins for its own bindings. Taking a guess back takes back only what
  the guess drew: `consume('feed')` with `bindQueue('feed', 'broadcasts',
  'feed')` draws one edge from `feed` twice, and the queue's own name keeps
  it (R208). Guesses on two such exchanges drawing one edge each keep their
  own mark (`meta.exchangeUndeclaredMarks`, beside `meta.exchangeUndeclared`
  naming the first): taking one back, in either order, removes only its mark,
  and the edge goes only when no guess and no other reading holds it (R212).
- A binding whose key is not read - `bindQueue(queue, 'broadcasts',
  settings.key)` - on an exchange its service declares nowhere is a
  `queue-binding-unread` row in that service (R208). Where the other services
  declare the exchange `fanout` the key does not matter: the consumer is
  joined to every publish to it, as a fanout declared in its own service
  joins it, and the row gives way to the `exchange-type-in-another-service`
  note. On any other type the row stays, now saying the type and who declares
  it; where they disagree, it says that.
- A consumer whose exchange is written and not read - a `@RabbitSubscribe`
  with `exchange: settings.exchange`, a queue whose bindings name only such
  exchanges - carries `meta.exchange: null`, as a publish does (R195).

`fixtures/rabbit-services` shows each case.

### One channel name for two things

A channel is one node by its name, whatever carries it, so two services that use
one name on two transports meet on it. Two ends are apart by what was read (R254)
in two cases:

- **Two transports.** A publish with Kafka and a listener of Redis on the name
  `orders`, both read by a description that names its transport. An end whose
  transport is not known - a project's own bus, `nestjs-tcp`, an annotation, an
  AsyncAPI document - is joined to every other, as before.
- **A key and a queue of one name.** What is published to a RabbitMQ exchange by
  the key `refunds` reaches the queue `refunds` only by a binding. The two are
  apart where no binding read brings that queue that key from that exchange.

What becomes of two such ends depends on what else was read:

| What was read | What is drawn | Said by |
|---|---|---|
| A service takes the message and gets it, by channels and requests that were all read, to one that publishes the name on the far side | Joined, as if they were one transport | nothing |
| Something that was not read may carry it over | Joined as a guess: the path between the two is `heuristic`, a contract over it is at most a warning, a handler reached that way is not dead | `channel-ends-unsure`, one note per channel, with what was not read: the first three places and how many more |
| Nothing could | Parted: no path, no contract, and a handler no other publish reaches is dead | `channel-ends-apart`, one note per channel |

`build`, `diff` and `check` decide it alike. What counts as not read:

- a publish on the far transport whose name was not read, in any service; and a
  subscription on the near one, where its service gets to one that publishes there. A
  name read in part counts for the names it may be, one that is only the default of a
  setting for any;
- a call that publishes or subscribes and that no reader drew: one to a library
  flowatlas reads the messages of, also where only another `package.json` of the
  workspace names it, on that library's transport alone; one named as a publish or a
  subscription is (`publish`, `emit`, `subscribe`, `sendMessage`, `client.send`) on
  something nobody could follow; and the import of a library of messages there is no
  reader for, on any transport. Each call counts by itself, also beside one that is
  drawn on the same line. So does a method that is kept or handed on instead of
  called (`const send = redis.publish`, `const { publish } = redis`,
  `redis['publish'](…)`, `getattr(redis, "publish")`), and a command sent by its name
  (`redis.call('PUBLISH', …)`, `execute_command("PUBLISH", …)`);
- a call on something nobody could follow, a parameter, an attribute, a client of a
  package flowatlas does not know or of one of your own, counts between two transports
  where its service has **one** of them: an end that is drawn, or a library it imports or
  installs (`stats.messageTransports`). The other may be behind the client. So a
  `client.publish` of a house package in a service that listens to Kafka keeps that
  service's Kafka names joined to the same names on Redis, as a guess that names the call.
  Where the library is known and has several transports (`@nestjs/microservices`), the
  service needs both. A service with neither says nothing, and over several services each
  is asked for its own step;
- no message is `subscribe()` with nothing, with a function or with an observer, `send`
  of a command to a store, `client.send` of a request (`send(request)`, or with what only
  a request is told, `stream=True`), `emit` of one record by a logging handler,
  `component.emit('closed')`, `getattr(form, "publish", False)`, a method of a class or an
  object the service writes itself, or a call to a package known to carry none, `rxjs`
  and `@trpc/client` among them. What is called has to be known for
  that: `article.publish()` is none where `article` is read to be of a class of the service
  whose `publish` has a body, and counts where it is an `any`, of a TypeScript interface, or of an
  abstract class or a `Protocol` nobody here fills in. Nor is `props.publish(…)` a message where `props`
  is the parameter of a component (`.tsx`, `.jsx`): what hands the callback over is asked for
  where it does. A name alone excludes nothing: `stock_handler.emit(topic, value)` and
  `redis_client.send(message)` count. The service's `stats.messageCallsUnread` lists what is
  left, each call without the values written in it, `open('…').publish`, and with one of
  256 marks that stands for them (`valuesMark`);
- a call into a package that names two transports, by a word or an address, and a channel
  under a key such as `name`, `topic`, `channel`, `queue` or `subject`:
  `bridge({ from: 'kafka', to: 'redis', topic: 'stock' })`. It counts for that channel between
  those two, and is kept in `stats.messageBridges`. A text under such a key may be a password
  as well, so of each only `nameMarks` has one of 256 marks: enough to tell that it is not a
  channel, or most likely is. One in 256 other texts has the mark of a channel. That makes a
  guess that is not there, and it can hide a break: where the name of the channel is changed to
  such a text, the two marks are one, and the call reads as if it still carried the channel;
- a subscription that takes one name that was read and another that was not,
  `subscribe({ topics: ['stock', process.argv[2]] })`: its consumer has `meta.takesUnread`;
- a table of one name that a service which takes the message writes and one that publishes
  the name on the far side reads. Nothing read says that the two have one database, so it is
  a guess;
- a service without a reader, or with a file that could not be parsed;
- a request whose target was not read, from a service that takes the message;
- for a key and a queue: no binding of the queue read at all, one whose exchange, key or
  queue was not, an exchange bound to another (`bindExchange`, aio-pika's
  `exchange.bind`, pika's `exchange_bind`; by which key is not looked at), or a publish whose
  exchange was not. A queue bound to one exchange by a key is apart from a publish of that key
  to another exchange.

Where a service that takes or publishes the name has a publish that was not read and that
did not count, the `channel-ends-apart` note names it too: "Not read and not counted".

Whether a service that takes a name and publishes it hands on that very message is not
checked. **Counted and often no message:** `article.publish()` and `article.publish(date)` on
an object nobody typed. They make a guess where the ends are apart; type the object with its
class, and they are gone. **Not looked at:** a
relay that hands messages over through a file, a binding made outside the code, and a
package that is told what to carry in another way than above, by a variable or without the
name of what it is (`bridge('kafka', 'redis', 'stock')`): two ends only such a way joins are
parted.

The channel keeps its id and both its ends. The `emits` edge of a publish lists the
consumers it does not reach under `meta.notReached` and those it reaches only as a
guess under `meta.perhapsReached`, and the `consumes` edge the publishes. `flow`,
`impact`, `path`, `dead`, the contracts, the rules, `diff`, `check --env`, the page and
the MCP tools follow both. `channel`, `who_emits`, `who_consumes` and `check_contract`
say it beside the ends they list, and `path` where it finds no way for that reason
alone. `impact` marks each way in that is there only as a guess and counts them
(`guessed`), and an AsyncAPI document counts such far ends under
`x-flowatlas-guessed`. `fixtures/one-name-two-transports` shows the plain cases.

**In a comparison** two ends that were joined for sure and are parted now are a lost
join. Where one side has only a guess, `diff`, `check` and `check --env` say what is
known in one line per channel:

| Base | Now | What it says |
|---|---|---|
| A guess | Apart, and what the guess rested on is gone, was changed, or nobody can say | **perhaps broken**: "`orders (src/push.ts:4): redis.publish` is gone or changed. If it carried the messages, this breaks them" |
| A guess | Still a guess by another call, and one the guess rested on is gone or was changed | **perhaps broken**, with that call. One that only moved in its file is not gone |
| Joined by an older flowatlas, which did not keep the calls it could not read | Apart, and a service that may have had such a call is not known to be what it was | **perhaps broken**, with the services |
| Joined for sure | A guess | **perhaps broken**, with the call the guess rests on |
| Apart | A guess | joined by a guess now, because of that call |
| A guess | Apart, all it rested on is read now and the code of every service on the way is the same | the guess is settled |
| Joined by an older flowatlas | Apart by what that graph holds, and no call that graph may lack could have joined them | not known to be broken by this change: that graph joins by the name alone. An older flowatlas may have read an end otherwise, so it is no proof that nothing broke |

A line that says "perhaps broken" makes the verdict of `diff`'s comment and of
`check-change` `unknown`, and that of `check --env` `undecided` (exit code 2). It is a
guess, so `diff` exits 0 with it, also with `--fail-on-broken-call`, which prints the
line. The other lines change no verdict. Flowatlas cannot tell a call that carried the
messages from one that never did: taking out either says the same.

The code of a service is the same where git says that nothing in its repository changed
between the two commits. So a change in a neighbouring service of the same repository is
enough to keep a guess from being settled: the line then says "perhaps broken". Asked are all
the services on the way: of a table the one that writes it and the one that reads it, and one
whose own step was read. For a base
that was built from files, their hashes are compared as well, and how the files were
chosen: with an entry of `readTestDirectories` taken away, a file that is not read any
more settles nothing. A pulled graph does not say how its files were chosen, so against
one no guess is settled. Nor is one where another version of flowatlas read the service in
the base (R242), or it was read there under another configuration (R261): what is read
otherwise may then be the reading and not the code. Where the commit is not here it is not
known, and then it is not the same.

Of calls that are alike - to one library, or on something nobody could follow - a graph
keeps the number, the first three places and a short hash of the file and the text of each
other (`others`, up to 500). Where one that is not among the three is gone, also where another
was put in for it, the line gives the number: "1 of 5 calls that were not read". A graph made
before the hashes were kept, or with more, has the number alone, and there such a swap is not
seen.

`open('stock').publish` and `open('prices').publish` are both kept as `open('…').publish`. They
are told apart by `valuesMark`, which stands beside the text and behind the hash in `others`: so
a value that was changed is a call that is "gone or changed".

The values may be a password, so this is what a graph gives away of one: a mark, one of 256.
Whoever has a list of passwords to try can strike out all but one in 256 of them. More calls
with the same password give away no more, whatever stands beside it, since the mark of a call
is made of the mark of each value and never of the values themselves. The price is that a
change can go unsaid at two places: the new value may have the mark of the old one, and the
marks of all the values together may come to the mark they came to before. Either happens to
one change in 256. `open("stock")` and `open('stock')` are the same call. Where a text has a
password inside it, `'host=a;password=b'`, the mark is of the whole text, and such texts that
differ around one password do give away more. Where a graph still has the values, the mark is
worked out from them. Where one side has neither, as in a Python service an older flowatlas
read, the calls of that text are compared by it alone, and a changed value is not said. What the
method itself is handed is not kept: `client.publish('stock', v)` that becomes
`client.publish('prices', v)`, on a client nobody could follow, is not said either.

`diff.json` has the lines under `joins.perhaps` (`{ kind, channel, publishers, consumers,
calls, still?, left?, unkept? }`, `kind` `broken`, `weaker` or `guessed`; `left` where
another call still joins the two; with `unkept` the `calls` are services) and `joins.settled` (`{ kind, channel, publishers,
consumers, gone? }`, `kind` `guess`, `older` or `gone`). In SARIF they are notifications
of the run and no results. A publish or a listener that is really gone is still a lost
join. A service an older base has neither an end nor a library of messages of is not
named, also where it was handed a client.

### Channels and tasks of a Python service

A channel is one node whatever the language of the service that writes its name
(P440): `producer.send("orders.placed", …)` of `aiokafka` and
`producer.send({ topic: 'orders.placed' })` of `kafkajs` publish to the same
`orders.placed`. The transports have the names they have for a TypeScript
service, and `meta.client` is the Python library.

| Library | Read as | Publishes | Consumes | Subscribes by a pattern |
|---|---|---|---|---|
| `aiokafka` | `nestjs-kafka` | `send`, `send_and_wait`, `send_batch` | the topics of `AIOKafkaConsumer(…)` and `subscribe`, with a loop over the consumer, `getone`, `getmany` | `subscribe(pattern=…)`, a regular expression from the start of a name |
| `kafka-python` | `nestjs-kafka` | `send` | `KafkaConsumer(…)` and `subscribe`, with a loop, `poll` | the same |
| `confluent-kafka` | `nestjs-kafka` | `produce` | `subscribe([…])`, with `poll`, `consume` | a name that begins with `^` |
| `aio-pika` | `nestjs-rabbitmq` | `publish` on an exchange | a queue by `consume`, `iterator`, a loop, `get`, with its `bind`s | the keys of the bindings, by the type of the exchange |
| `pika` | `nestjs-rabbitmq` | `basic_publish` | `basic_consume`, `consume`, `basic_get`, with `queue_bind` and `exchange_bind` | the same |
| `redis`, `redis.asyncio` | `redis-pubsub` | `publish` | `subscribe`, with a handler by keyword, `listen`, `get_message`, `run_in_thread` | `psubscribe`, a glob |
| FastStream | that of its broker | `broker.publish`, `@broker.publisher`, `publisher.publish` | `@broker.subscriber` | that of its broker |

- The function a channel leads to is the one that is handed the message, or the
  one the loop is in. Where neither is found the channel has a consumer without
  a function, and a `consumer-handler-unresolved` row.
- These methods count only on what an annotation, or what made it, says is the
  library's. `publish` on anything else is nothing.
- A name is known where one value is possible. One of several, or one put
  together as the program runs, is a `channel-dynamic` row. The default of a
  setting is joined as a best guess, `heuristic`, with a
  `channel-from-environment` note; a setting without a default waits for its
  value as that of a TypeScript service does.
- A second `subscribe` of a Kafka consumer takes the place of the first, and of
  the topics it was made with; those of Redis add up. Where it is not known which
  one holds as the consumer is read, all are best guesses with a
  `channel-dynamic` row. The same goes for what an `unsubscribe` may have taken
  back before the consumer is read. A binding that `queue_unbind` or `unbind` takes away is
  a best guess too, with a `queue-binding-unread` note.
- A message has a type where it is written `model.model_dump_json().encode()`,
  `json.dumps(model.model_dump())` or by a `value_serializer` that is one of
  these, and a received one where the function makes
  `Model.model_validate_json(message.value)` of it or FastStream hands it a
  model. The payload is `value`, `value()`, `body` or `["data"]`, as the library
  has it; a model made of the key or of a header says nothing of the message. Then `contracts` compares the two. Any other publish is a
  `payload-type-unknown` row.

**A task of Celery is a way in, and no channel (P440).** `@app.task` and
`@shared_task` make `entry:stock:task:stock.recount`, by the `name` that is
written or the one Celery makes of the module and the function. `delay`,
`apply_async`, `send_task`, a signature and those in a `chain`, `group` or
`chord` lead to it, from another service too where the name is written in it. A
schedule - `beat_schedule`, `add_periodic_task` - is a `cron` entry that leads
to its task. The queue is in `meta.queue` where it is written and joins nothing:
two applications on the default queue are joined only by the names of their
tasks. Two functions of a service under one name are one way in, which leads to
each of them as a best guess with a `channel-dynamic` row; `delay` on one of
them leads to that function, past the way in. `dramatiq`, `arq`, `rq` and
`taskiq` are not read, and one `broker-library-unread` note for a service says so.

`fixtures/python-events` has a service in TypeScript and two in Python that use
`aiokafka`, `aio-pika`, `redis`, FastStream and Celery with each other.

### Where the channel name is written

`channelArg` says "argument 0", and most buses are written that way. Two common
house styles are not, and for those a producer, a subscriber or a consumer takes
`channel` instead: a list of **locators**, tried in order, first that yields a
readable name wins. `channel` replaces `channelArg` where both are given.

| Locator | Reads |
|---|---|
| `{ "kind": "argument", "index": 0 }` | argument 0, which is what `channelArg: 0` means |
| `{ "kind": "argument-property", "index": 0, "key": "name" }` | the `name` property of argument 0, written out or as a shorthand; with `"otherwise": 1`, argument 1 where argument 0 is not handed or is an object written out with no `name` and no spread (P298) |
| `{ "kind": "base-constructor-argument", "index": 0 }` | argument 0 of the `super(...)` in the class the receiver was declared as |
| `{ "kind": "receiver" }` | the expression the call was made on |
| `{ "kind": "receiver-type" }` | the declaration of the receiver's declared type |
| `{ "kind": "provider-decorator", "decorator": "InjectQueue", "index": 0 }` | argument 0 of that decorator on the constructor parameter that provided the receiver |
| `{ "kind": "chain-call", "method": "from", "index": 0 }` | argument 0 of `from(...)` anywhere in the same chain |
| `{ "kind": "chain-root-argument", "index": 0 }` | argument 0 of the call the chain started from |
| `{ "kind": "argument-path", "index": 0, "path": ["Entries", "*", "DetailType"] }` | a path of properties inside argument 0; `*` is every element of an array |
| `{ "kind": "argument-tree", "index": 0, "key": "queueName", "children": "children" }` | `key` at every node of a tree written in argument 0, the root first and each node's `children` after it - one name per node. `"path": ["*"]` reads each tree of a list |
| `{ "kind": "constructed-argument-path", "class": "PutEventsCommand", "path": ["Entries", "*", "DetailType"] }` | the same path inside what `PutEventsCommand` is constructed with, where the construction is an argument of the call — built in the call or in a `const` before it. `"index": 1` starts the path in the constructor's second argument |
| `{ "kind": "receiver-constructed-path", "class": "Upload", "path": ["params", "Bucket"] }` | the path inside what the receiver was constructed with - `new Upload({ params: { Bucket } }).done()`, or the same `new` in a `const` before the call |
| `{ "kind": "receiver-registry-key", "class": "Queue" }` | the key the receiver is looked up by - `this.queues[name].add(...)` or `this.queues.get(name).add(...)` - where every write into that registry in the class (or module) is `new Queue(key)` under that same key. `"index": 1` is the constructor's second argument |
| `{ "kind": "origin-call-argument", "call": "create", "path": ["process"] }` | the path inside the argument of the earlier `create(...)` that made a value this call is handed - `run.id` after `const run = await create(...)` - on the same receiver or from the same module, in the same body, through `const` bindings only. See [a start addressed by a record](#code-that-starts-a-workflow-or-a-function) |

**A path through a list is one name per element.** `["Entries", "*", "DetailType"]`
over two entries is two channels, not one, and every part of an address that
walks the same list is read at the same element. A path also goes through a
record or a list kept in a `const`. Where the list is built at run time —
`entries.map(...)` — or a spread may supply the key, the walk stops there and the
row names that expression; a key that is simply not written is *nothing written*,
which an address part may fill with `absent`.

**A path goes through what a value is made by** (P268): a record a factory
answers - a member of a record of factories a lookup chooses
(`events[name](data)`, `events.Placed(data)`, a method of the record) or a
function called by its name, its parameters bound to the call's arguments; an
element a loop or a callback takes (`for (const r of list.filter(...).map(cb))`,
`list.forEach((r) => ...)`) where the list is written with one element or is what
a `map` callback answers; and the one value a `const` `Map` or `Set` is given,
read back through `values()`. A member chosen by a parameter of the function the
call is written in, or a record that is one, is decided by each caller: the call
is drawn at every caller with the parameter bound to what it hands, where every
caller writes it, and otherwise stays where it is with a row naming the
parameter and what each caller hands (`fixtures/serverless-event-factories`). A
name looked up in a collection by a key worked out when the code runs -
``queues.get(`team-${team}`)`` - is `channel-dynamic`, its row naming the
collection and the key (`fixtures/sam-parameter-names`). A list of several
elements, and a `Map` or `Set` made with several values or given several by
`set` and `add`, is one address per element (P272): `for (const url of [A, B])`
sends to both, one edge each, and a list past sixteen elements or with a
spread nothing reads stops the walk as before (`fixtures/sam-list-elements`).
A function that may answer several records - an `async` one awaited as
readily, a `return` of nothing no record - is each of them, a method of the
class called on `this` is read as a function is, a record spread in that is
written out (a `const`, what a function answers) holds the key or leaves it to
what is written before it, and a field the class sets in one place only is
what it is set to (P286, `fixtures/job-queue-layers`). A `let` is each value
it is given by a plain `=` (one also changed in place is not read); a `*`
step reads the elements a list is written with and those `push` and
`unshift` add to the `const` holding it, a list spread in, each branch of a
condition, and what a `map` callback answers; and a step written as a number
is the element at that place of a list written out (P290,
`fixtures/job-flows-from-callers`), or one of its elements where a spread or a
`push` may move it, none past the end of a list written whole. A name taken
out of a record by a `const` destructuring is that key of each record what it
is taken out of may be - `const { later } = this.plan(jobs)` each `later` the
method answers; a field of an instance written out (`new Refused(jobs).unsent`)
is what its constructor keeps there, none for a class with no such field; and
`map.get(key)` of a `Map` a `const` holds is each value it is given (P298).

**A job record a queue layer plans, splits and hands back** (P298). The walk
out from a publish follows a value that is one of several - the branches of
`error instanceof PartialSendError ? error.unsentJobs : jobs`, the lists a
batch was split into spread back together - each on its own, the ones written
where they are drawn there and the ones a caller decides at each caller, two
ways reaching one call drawn once. What a `catch` is handed is each value its
try block throws: a `throw` of its own or of a function of the repository it
calls, with that function's parameters bound to what the call hands them, a
method of another instance the checker names included (P304), a throw an inner
`try` catches excepted. An error a package throws carries nothing that is read,
and says so: where a call on a package's value may throw out of the try block -
in it, or in a function of the repository it calls - a job read off what the
`catch` is handed (`error.jobName`, `error.response.data.type`, a name
destructured out of it) is each value the repository throws, beside a
`channel-dynamic` row saying the name may be read off an error of that package,
which that call throws (P304). The package is the one the call's root is
imported from, or a parameter's or a field's type names, or the `new` it was
made by writes, and where nothing written names one, the installed package whose
declarations the checker finds the callee or its receiver's type in - never the
language's own nor Node's (P316). A job read off the caught error at the queue's
own call, `queue.add(error.jobName)` written in the catch, is walked into the
catch the same way (P316, `fixtures/choices-carried-and-errors-caught`,
`fixtures/shared-queues-and-resource-grants`).
An element at a place not read (`jobs[index]`) is each element of the list.
Two calls of the layer drawn at one caller - its `add` and its `addBulk` - are
one producer naming every job either names
(`fixtures/job-batches-planned-by-a-layer`). A scheduler's
`upsertJobScheduler(id, repeat, template)` names its job by the template's
`name`, or by `id` where the template has none or there is no template, as
BullMQ does. A worker's processor a caller writes in place that does more than
hand the job on is a handler of its own, named for the member it is written in
and the call it is handed to (`MailWorker.constructor.init@21`), with the calls
its body makes to the repository's functions and methods; so is one written at
the worker's construction, `new Worker('receipts', async (job) => { … })`,
named for the class it constructs as well - `ReceiptWorker.constructor.Worker@10`
in a constructor, `startRefunds.Worker@23` in a function (P304). One that only
hands the job on stands for what it hands it to.

**A queue a class keeps, and the worker a base class makes** (P286). A base
class that opens its queue or its worker with what its constructor keeps
(`new Worker(this.topic, …)`) is opened with each value a class extending it
hands `super(...)` at that place, or a `new` of it hands its constructor -
through a subclass's own constructor parameter, and a subclass with no
constructor built as its base - one consumer or producer per value, `through`
naming each class; nothing building it is a `channel-dynamic` row saying so. A
queue a client opens in one method and adds to in another (`this.queue = new
Queue(topic)` in `open(topic)`, `this.queue.add(...)` in `add`) is drawn
where the caller holds the instance, with what every call of the opening method
on the same variable or field hands it, and in a subclass's method or on an
instance typed as one, with what that subclass hands `super(...)`. A class
chosen by a condition (`const Made = paid ? PaidQueue : Queue`) is the
transport's where either branch is. A registry typed `{ [kind in JobKind]?: Queue
}` states that its entries are queues. BullMQ's `FlowProducer.add` and
`addBulk` add a job to the queue of every node of the tree, its `name` and
`data` read per node through the `argument-tree` locator, a node not written
out a channel not read (`fixtures/job-queue-layers`).

A field is the queue it is given wherever it is given one value and is not
changed in place (`+=`, `++`, a destructuring): set in the constructor, or
where it is declared - `private readonly queue = new Queue('emails')`, with no
modifiers, or `static` and read through the class (P308) - and a static field's
writes are every reference to it the checker finds, so `Queues.mail = new
Queue('mail')` written once in a setup module is the queue `Queues.mail.add(...)`
adds to anywhere; two writes, or a change in place, read nothing and leave a
`channel-const-unresolved` row. A field a base class declares with a value, sets in its
constructor, or keeps from what the class extending it hands `super(...)` is
read as `this.queue` in that class, through each class between (P316). Every
reader that follows a receiver to its construction - the
`receiver-constructed-path` locator, a queue's `add`, bull's `process` - reads
the field this way (`fixtures/declared-queues-and-handed-paths`,
`fixtures/shared-queues-and-resource-grants`).

A static field's writes and reads are also every access made through what
stands for its class where the checker does not link it (P322, P328): the
class under an assertion (`(Registry as any).queue`), a variable given the
class (`const R: any = Registry`) and an alias of it, a parameter each caller
hands any of these, and an access by a key that is text or a `const` holding
it (`R['queue']`, `Registry[KEY]`, `this['queue']`). A read through such a
name is the field where every class it may be has that one field, with every
write to it counted, and a call on it is the library's by the field's
declared class where the library is not installed. A write by a key not read
(`this[key] = value`) may be to any field, so a field a class writes so is
not read as its declared value. A field read in a class is also what each
class extending it sets, however far down (`this.queue = ...`, the field
declared again with a value), unless that class or one between declares the
reading member again and never calls `super` (P322). `Object.assign` writes
fields as well (P328, P332, P336): over `this`, the class or what stands for
it - `Object.assign(this, options)`, `Object.assign(this, { queue })`,
`Object.assign(Registry, { ... })` - and, outside the class, over a value
whose type is the class or one extending it (`Object.assign(worker, { queue
})`, as `worker.queue = ...` there is), each field takes what the sources give
its key: a record written out its keys, the last source that surely writes it
hiding those before; a parameter what each caller hands it, and a
constructor's what each `new` hands, followed down each `super(options)` of
a class others extend to what that class's own `new` hands; a source not read
(`JSON.parse(raw)`, a spread) a possible write of every field. A read through
a name that may stand for two classes, each declaring its own static field of
that name, is either field, each value a candidate, and the producer's
`heldIn` names the field each channel came from (P332;
`fixtures/aliased-fields-workspace-domains-table-grants`,
`fixtures/alias-reads-keyed-fields-dotted-workspaces`,
`fixtures/assigned-fields-either-class-unset-context`,
`fixtures/untyped-callers-framework-held-outside-writes`).

A worker a base class makes from the topic each class extending it hands
`super(...)` runs, for that topic, the processor handed to it on instances of
that class: the processor is followed along the calls the topic was handed
through, then out to each call on such an instance, so each queue is one
consumer with its own handler - a function, a bound method, or the function a
method answers with (P290, `fixtures/job-flows-from-callers`). The walk out
from a publish goes as far out as the queue goes, through as many calls of a
layer's own as it takes: a recursion stops where it meets a function a second
time, and the walk stops after reading 5000 calls for one publish, with a
`channel-dynamic` row saying the queue is handed in from further out (P290).

**Where a send goes that does not say: what its function is granted** (P272).
A send whose address is not read - a queue's URL looked up in a cache the code
fills by listing the account, a topic handed in - can still go only where the
role of the function that runs it lets it. The readers of a deployment read
what each function is granted: SAM's policy templates (`SQSSendMessagePolicy`,
`SNSPublishMessagePolicy`, `SNSCrudPolicy`, `EventBridgePutEventsPolicy`,
`KinesisCrudPolicy`, `DynamoDBCrudPolicy`, `DynamoDBWritePolicy`,
`S3WritePolicy`, `S3CrudPolicy`, `S3FullAccessPolicy`, `LambdaInvokePolicy`,
`StepFunctionsExecutionPolicy`), statements written in `Policies`, the role a
function's `Role` names with its policies, its managed policies and every
`AWS::IAM::Policy` that names it; a service file's `provider.iam.role`
(statements, managed policies, or a role of the file's resources),
`provider.iamRoleStatements` and a function's own `iamRoleStatements`; the
`aws_iam_role` a Terraform function runs as, with `inline_policy`,
`aws_iam_role_policy` (a `data.aws_iam_policy_document`, `jsonencode` or JSON
text), `aws_iam_role_policy_attachment`, `aws_iam_policy_attachment` and
`managed_policy_arns`; and a CDK construct's `grantSendMessages`,
`grantPublish`, `grantPutEventsTo`, `grantWriteData`, `grantWrite`,
`grantInvoke`, `grantStartExecution` and their kind, and statements added with
`addToRolePolicy` or `initialPolicy`. Only actions that send, write, invoke or
start count. Where every function that runs the call is granted a few things of
the kind the unread part names, by name, the call is drawn to each,
`heuristic`, `meta.via: "grant"`, and a `channel-from-grant` note replaces the
row that said the address was not read, quoting it; a start reaches each
function or workflow granted. A grant on every one of the kind - `*`, an ARN
whose name is a wildcard, a managed full-access policy - bounds nothing:
nothing is drawn, and the row that stays says which grant
(`fixtures/sam-policy-grants`, `fixtures/serverless-iam-grants`,
`fixtures/terraform-role-grants`, `fixtures/cdk-grants`).

**`constructed-argument-path` is a condition as well as a place.** A client that
sends commands sends every kind of them through one method, and a call handed some
other command is not a publish whose channel could not be read: the description
does not apply to it, and it produces nothing. A command the checker can see is an
instance of the class but whose construction is somewhere else — a parameter — is
of the shape, and is reported as a channel that cannot be read.

### An address in parts, and a message inside the input

Some transports name a message with several words that only together say where it
goes. A producer may then take `address` instead of `channel`: a list of parts,
joined with `/` into the channel's name. Each part is a word the description
states, `{ "literal": "eventbridge" }`, or a place the call writes it:

| Key | Says |
|---|---|
| `at` | locators, tried in order, as for `channel` |
| `absent` | what the part is when the call writes nothing there, because the library fills it in. Never used for a value that is written and cannot be read |
| `forms` | longer spellings the name may be written inside — a URL, an ARN — each a regular expression whose first group is the name |

`channel` is a one-part address written short, and `channelArg` is a one-part
address of one plain argument. A part that is written and cannot be read leaves
the whole address unread: half an address joins nothing it should.

`payload` is where the message is written, as locators, for a call whose message
is a property of its input rather than an argument of its own; it overrides
`payloadArg`. It is read at the same element as the address, and a message sent
as `JSON.stringify(value)` is read as the value, because that is what the receiver
parses back out.

A project's own helper around the AWS SDK, described so that each call lands on
the channel the SDK itself would have named:

```jsonc
{
  "name": "library-events",
  "channelKind": "topic",
  "producers": [
    {
      "receiverType": "LibraryEventBus",
      "method": "put",                      // libraryEvents.put(new LibraryEvent({ type, detail }))
      "address": [
        { "literal": "eventbridge" },
        { "literal": "library-events" },    // the bus the helper always uses
        { "literal": "library.returns" },   // and its source
        { "at": [{ "kind": "constructed-argument-path", "class": "LibraryEvent", "path": ["type"] }] }
      ],
      "payload": [{ "kind": "constructed-argument-path", "class": "LibraryEvent", "path": ["detail"] }],
      "kind": "event"
    }
  ]
}
```

**A helper written as a function** has no receiver to name. A producer may give
`function` — the name the function is declared with, whatever an import renames it
to — in place of `receiverType` and `method`. A helper that sends whatever command
it is handed, `publishEvent(new PutEventsCommand({ Entries: [...] }))`, is
described with the same locator the SDK's own description uses:

```jsonc
{
  "function": "publishEvent",
  "address": [
    { "literal": "eventbridge" },
    { "at": [{ "kind": "constructed-argument-path", "class": "PutEventsCommand", "path": ["Entries", "*", "EventBusName"] }], "absent": "default" },
    { "at": [{ "kind": "constructed-argument-path", "class": "PutEventsCommand", "path": ["Entries", "*", "Source"] }] },
    { "at": [{ "kind": "constructed-argument-path", "class": "PutEventsCommand", "path": ["Entries", "*", "DetailType"] }] }
  ],
  "payload": [{ "kind": "constructed-argument-path", "class": "PutEventsCommand", "path": ["Entries", "*", "Detail"] }],
  "kind": "event"
}
```

The helper's own call to the SDK is still read, and has no channel: the command
it sends was built by its caller, which is what the description is for.

### Your own extraction patterns

A wrapper of the project's own - a bus, an HTTP client, a data kit, a helper
that starts a workflow - is read through a description under `adapters`, and a
pattern file is the friendlier way to write one (P121): the call written as
code, the holes in it named, and tests beside it. List the files under
`patterns` (top level, or per service); each is a YAML list of rules:

```yaml
- id: shop-bus-emit
  kind: publish                  # publish | subscribe | consume-decorator | http-request | start | table
  on:
    receiverType: ShopBus        # or: function: emitEvent   (with module?: '@acme/bus'), or factory: useApi
  pattern: "$BUS.emit({ topic: $CHANNEL, data: $PAYLOAD })"
  channel: $CHANNEL
  payload: $PAYLOAD
  note: our bus wraps the broker; one call per event
  tests:
    - code: "bus.emit({ topic: 'book.added', data: book })"
      expect: { channel: book.added }
    - code: "bus.emit({ topic: topicFor(kind), data })"
      expect: { channel: '*', row: channel-dynamic }
    - code: bus.flush()
      expect: none
```

Quote a pattern or a test's code that holds `: `, because YAML reads an unquoted
`: ` as a key; a block scalar (`pattern: |`) works too.

**The pattern language.** A pattern is one TypeScript expression, read by the
TypeScript parser: the call, or `@Decorator(...)` for a `consume-decorator`
rule. `$NAME` is a hole that names one node, `$$$NAME` a run of arguments, `_`
anything. Matching is structural on the call: the method or the function by its
name, arguments by position, the keys of an object argument in any order with
extra keys allowed, a list's one element for every element (`[{ Name: $N }]`),
a chain (`$CLIENT.queue($Q).add($JOB, $PAYLOAD)`), a construction handed to the
call (`$C.send(new SendCommand({ Name: $N }))`) or the one the receiver is
(`new Upload({ params: { Bucket: $B } }).done()`), a receiver made by a call of
a function (`useApi().send(...)`). A literal must match literally: it becomes a
condition the call must meet (`where`), so `$API.call('POST', $URL)` reads only
the calls whose first argument is `'POST'`. A test's `expect` states `channel`
(`*` for one that cannot be read), `verb`, `url`, `table`, `name` (what a start
reaches) and `row` (a reason the code leaves), any of them, or `none`.

**Which hole is which.** The rule's fields name holes: `channel` and `payload`
(publish), `channel` and `handler` (subscribe), `channel` (consume-decorator),
`url`, `body` and `verb` (http-request; `verb: POST` fixes it, and with no `verb`
the method's own name is the verb), `name` with `target: workflow | invoke` and
`names` (start), `table` and `op` (table; the operation is the method name's
first word when `op` is not said). A field may also be a value: `channel:
heartbeat`, `table: audit_log`. The receiver's hole has three forms for where
its name is stated once rather than at the call: `$Q:type` (the receiver's
declared type), `$Q:constructor(0)` (an argument of its base-constructor call),
`$Q:decorator(InjectQueue, 0)` (the decorator on whatever provided it).
`channelKind` and `messageKind` are what the transport calls the channel and
what the node records.

**Compiled, not interpreted.** Each rule compiles into the description the
readers already read - a publish, a subscription or a decorator into
`broker.custom` (a bus named `pattern:<id>`), a start into `starters`, a table
access into `db.tables`, a request into `http.clients` - with each hole as the
locator that reaches the same place: a whole argument is `argument`, a key of an
object argument `argument-property` or `argument-path`, a hole further up the
chain `chain-call` or `chain-root-argument`, the receiver `receiver`. Every node
a rule draws carries `meta.describedBy: "pattern:<id>"`. What cannot be said as
locators - a hole inside a callback, a spread, a hole after a run of arguments,
a receiver written as a name rather than a hole with its type - refuses the rule
at load with `pattern-not-expressible`, naming the part; nothing of it is read.

Every description takes the two keys a compiled rule uses, and may be written
with them by hand: `where: [{ "at": <locator>, "equals": <value> }]`, values the
call (or the decorator) must write for the description to apply, and
`describedBy`, the rule it came from. A `broker.custom` producer also takes
`module` beside `function`, for a publishing function a package exports.

**Precedence.** A description written by hand - the tool's own or one in the
configuration - wins over a pattern on the same call, and the pattern is
`pattern-shadowed` (info) there. Two patterns on one call are
`pattern-ambiguous` and neither is read. A rule nothing in the services it
applies to matches is `pattern-unmatched` (info), said once the build has read
them all. A name read from a literal is `static`, a receiver known only from
what the source states (a class nobody installed) makes the edge `heuristic`,
and a hole that cannot be read is `*` with its row, as for every description.

**Calls a pattern covers stop being Can't follow places.** A call whose
receiver could not be typed (`call-dynamic-receiver`) and that a description now
reads - a publish, a subscription, a request, a table access - loses its row, so
the next build counts the place as followed.

### The AWS SDK

Publishing through EventBridge, SQS and SNS, writing to a bucket or a DynamoDB
table and putting a record on a Kinesis stream are read without configuration,
from `@aws-sdk/client-eventbridge`, `@aws-sdk/client-sqs`, `@aws-sdk/client-sns`,
`@aws-sdk/client-s3`, `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`,
`@aws-sdk/client-kinesis` and `aws-sdk` (version 2). The package may be declared in the repository's own
manifest or in any manifest below it, for a repository that keeps one per
function. Three shapes of call are read for each operation: a command sent with
`client.send(new XCommand(input))`, built in the call or in a `const`; version 3's
aggregated client, `client.putEvents(input)`; and version 2,
`service.putEvents(input).promise()`.

| Operation | Channel | Message |
|---|---|---|
| EventBridge `PutEvents` | `eventbridge/<bus>/<source>/<detail type>`, one per entry; an entry with no `EventBusName` is on `default` | `Detail` |
| SQS `SendMessage`, `SendMessageBatch` | `sqs/<queue name>`, from `QueueUrl` | `MessageBody` |
| SNS `Publish`, `PublishBatch` | `sns/<topic name>`, from `TopicArn` | `Message` |
| S3 `PutObject`, `CopyObject`, `CompleteMultipartUpload`, `DeleteObject`, `DeleteObjects`; version 2's `upload`; `@aws-sdk/lib-storage`'s `new Upload({ params }).done()` | `s3/<bucket name>`, from `Bucket` | none: recorded as the event it fires (`s3:ObjectCreated:Put`, `s3:ObjectRemoved:Delete`, any of `s3:ObjectCreated:*` for an upload), with the `Key` it writes and, for a delete, whether it names a `VersionId` |
| `getSignedUrl` (`@aws-sdk/s3-request-presigner`) of a `PutObjectCommand` | the same | none: the browser handed the URL writes, so every edge is `heuristic` with `because: ["presigned"]` |
| DynamoDB `PutItem`, `UpdateItem`, `DeleteItem`, `BatchWriteItem`, `TransactWriteItems`; the document client's `put`, `update`, `delete`, `batchWrite`, `transactWrite` (`PutCommand` and the rest from `@aws-sdk/lib-dynamodb`, `DocumentClient` in version 2) | `dynamodb/<table name>`, from `TableName`, each key of a batch's `RequestItems` (a string, a computed key, or a bare word or shorthand property, which names the table it spells), or each `Put`, `Update` or `Delete` of a transaction (a `ConditionCheck` writes nothing) — only where the table's stream is declared | `Item`, or `Key`; none for a batch or a transaction |
| Kinesis `PutRecord`, `PutRecords` | `kinesis/<stream name>`, from `StreamName` or `StreamARN` | `Data` |

A channel is named by the deployed name, never by the URL or ARN the code holds:
`https://sqs.eu-west-1.amazonaws.com/111122223333/returns` is `sqs/returns`, and
a bus's ARN is the bus's name. The service comes first because a queue and a topic
are often given the same name and are not the same channel. A subscriber read from
the deployment arrives at the same name, so the two meet on one node.

**A write to a bucket is taken by the notifications that take it.** The writer
records the event it fires and the key it writes, as written - a template is a
pattern, `incoming/*.png`; each notification read from the deployment records
the events and key filters it takes. The linker asks of every write which
notifications take it, puts their ids on the edge as `takenBy`, and a walk
through the bucket from that write goes on to those alone. The edge stays
`static` where one surely does; where the key is not read and a notification
filters on keys, or a filter reaches past what a template fixes, it is
`heuristic` with the reason in `because`. A write nothing takes is an `info` row,
`s3-write-matches-nothing` (`fixtures/lambda-terraform-bucket-notification`).

**A write to a table is a publish only where its stream is.** A table's writes
reach whatever a mapping from its stream runs, and nobody when it has none; the
call does not say which, the deployment does, in whichever repository deploys
the table. So a write is drawn onto `dynamodb/<table>`, and the linker keeps it
only where some service's Terraform declares that stream — `stream_enabled =
true` or a `stream_view_type` on `aws_dynamodb_table`, or a mapping reading its
`stream_arn`. A write to a table with no stream is no channel: no edge, no row.
A read — `GetItem`, `Query`, `Scan` — is not described and never joins. A record
put on a Kinesis stream is always a publish (`fixtures/lambda-terraform-table-stream`).

These are descriptions in the vocabulary above: each operation is the locators and
parts a configuration could write, plus the one thing a configuration cannot say,
the package the client comes from (`fixtures/aws-sdk-publishers`). With nothing
installed, a client is recognised by its construction and the import beside it,
and every edge read that way is `heuristic` (`fixtures/aws-sdk-not-installed`).

Starting a workflow and invoking a function are rows of the same table, read
the same three ways from `@aws-sdk/client-sfn`, `@aws-sdk/client-lambda` and
`aws-sdk` (where Step Functions is `StepFunctions`): Step Functions
`StartExecution` and `StartSyncExecution` by `stateMachineArn`, and Lambda
`Invoke` by `FunctionName`. They name no channel; see [Code that starts a
workflow or a function](#code-that-starts-a-workflow-or-a-function).

**A queue, topic or bus named by `process.env` is completed from the
deployment.** The variable's name is not the resource's, and its value is set
where the code is deployed. The extractor draws the publisher with no channel
and a `channel-from-environment` row naming the variable, and the producer keeps
the address it is waiting on in `meta.awaiting` — each missing part named by its
variable, with the message it carries. Where a function whose deployment is read
runs the call, the linker completes the address from the value that function is
deployed with and the row goes; where nothing deployed runs it, the row stays.
Who receives — a rule, a subscription, a mapping from a queue to a function — is
read from the deployment too (see *Subscribers declared in Terraform* below).

The variable is read the same where the code parses its environment once and
reads the settings where it uses them (R212): `env.ORDERS_TOPIC` of `const env
= Model.parse(process.env)`, the `data` of a `safeParse` (directly or through
a function of the repository returning it), a key destructured out of either,
a function handed `process.env` beside the variables it reads
(`cleanEnv(process.env, { ORDERS_TOPIC: str() })`), and a record of the
repository built from any of these (`settings.kafka.topic`). Each draws what
`process.env.ORDERS_TOPIC` written at the call draws; a default the schema
writes (`.default('orders')`, `{ default: 'orders' }`) is the fallback, as one
written beside the read is. A schema that reshapes what it parses
(`.transform(…)`) and a function handed `process.env` alone are not read. Where
the value under a key of such a settings object is not a variable, the
`channel-const-unresolved` (or `channel-dynamic`) row names the object and the
key in `meta.settings` and its hint.

The same holds for a t3-env style `createEnv` (R215): a function handed an
object with `runtimeEnv`, `runtimeEnvStrict` or `experimental__runtimeEnv` and
the schemas of its keys in `server`, `client` or `shared`. A key is the
variable the runtime environment gives it - its own name for `process.env`
whole, the variable read under it for an object (`REFUNDS_TOPIC:
process.env.SHOP_REFUNDS_TOPIC`), its own name for a key
`experimental__runtimeEnv` leaves to `process.env` - with the schema's default
as the fallback; a key the runtime environment writes no variable for, or one
it is not handed (`import.meta.env`), is none. `cleanEnv` is read with its
validators kept in a `const` and with keys laid out by a spread of an object
or of either branch of a condition. A default a function of the repository
writes in the validator it builds is read one call deep (`TOPIC: topic('orders')`
of `const topic = (fallback) => str({ default: fallback })`, the argument read
at the call); one written a call deeper is not read, no fallback is taken, and
the row's hint says where it is written - and so does the producer's
`meta.awaiting` part, as `defaultUnread` in place of `otherwise` (R218).

Keys `Object.fromEntries` lays out are declared too (R218): pairs written in
place (`Object.fromEntries([['TOPIC', str()]])`), or a list of literals, in
place or in a `const` (`as const` or not), mapped to a pair of the element and
a validator (`KEYS.map((key) => [key, str()])`), handed to `cleanEnv`, to a
schema, or spread into either. Keys worked out any other way - a list a
function returns, a key mapped to something other than the element, a spread
of a value that is not an object written in the source - are not declared: a
key read off such settings is not read, and its row says the keys are computed
in `meta.settings.computed`, naming what builds them. The setting a body reads
(`config_key`, `reads_config`) is read by the same reading: `env.REFUNDS_TOPIC`
of that `createEnv` records `SHOP_REFUNDS_TOPIC`, read where the body reads it,
with the schema's default as its `defaultValue`, and a key the settings do not
declare records nothing. Where some keys of the settings are computed, a key
not among those written is recorded by its own name, as before.

**A write through a repository's own class** (P289). A field a base class's
write reads (`TableName: this.table`) is decided by the class extending it: the
value its constructor hands `super(...)` (`super(process.env.ORDERS_TABLE)`),
a parameter of its own left to whoever builds it (`new
AuditRepository('shop-audit')`), or what it initialises a field the base only
declares to - through `this` and `super` in its methods, a construction written
in place or bound, and a receiver typed as it. An address whose one open part
waits on a caller (`dynamodb/<table>`) is followed out as a channel of one part
is, so the write is drawn where its table is decided rather than at the base's
one `send`. `Object.assign({ TableName: table }, optional)` takes a key from
the last source writing it, a parameter after the literal writing nothing where
every caller hands nothing, `undefined`, `null` or a record without the key,
and stopping the walk there otherwise; a version 2 client kept in an untyped
field the constructor assigns one `new AWS.DynamoDB()` is that client with
`aws-sdk` not installed; and a table handed in from a static field set from
the environment, inline or by one `Publisher.table = process.env.TABLE`, is
completed from the deployment as `process.env` is. The data reader's
`db-layer-unread` row about a class a write was read through, or a class it
extends, is withdrawn (P299, `fixtures/sam-repository-tables`).

A bus that addresses jobs as an options object and wraps each queue in a class of
its own is described like this — and note that the handler needs describing the
same way, because a channel with one end joins nothing:

```jsonc
{
  "name": "house-jobs",
  "channelKind": "queue",
  "producers": [
    {
      "receiverType": ["JobBus"],
      "method": "queue",                    // jobs.queue({ name, data })
      "channel": [{ "kind": "argument-property", "index": 0, "key": "name" }],
      "payloadArg": 0,
      "payloadPath": ["data"],              // the message is one property in
      "kind": "job"
    },
    {
      "receiverType": ["MailQueue", "DigestQueue"],
      "method": "push",                     // this.mail.push(payload)
      "channel": [{ "kind": "base-constructor-argument", "index": 0 }],
      "payloadArg": 0,
      "kind": "job"
    }
  ],
  "consumers": [
    {
      "decorator": "OnJob",                 // @OnJob({ name, queue })
      "channel": [{ "kind": "argument-property", "index": 0, "key": "name" }],
      "kind": "job"
    }
  ]
}
```

**The order matters.** A flat record is itself a legal channel address — a
framework's own transport matches `send({ cmd: 'sum' })` against a handler
written the same way — so a plain `argument` locator does not fail on an options
object, it succeeds with a name nothing at the other end can ever write. List the
narrower locator first.

**`payloadPath` says where the message sits inside what `payloadArg` points at.**
A call handed a record holding the name and the message together is publishing
the message, not the record, and the handler at the other end is given the
message alone. Left out, the whole argument is the message, which is right for a
call that takes it plainly. Getting it wrong is not a missing row: the two ends
of one channel are compared as they stand, and a correct handler is reported as
requiring a field nobody sends.

A `consumers` entry may be a bare decorator name, which means what it always
meant: the channel is that decorator's first argument. Written out it takes
`decorator`, an optional `classDecorator` for a worker class that states its
channel above the class rather than on each method, `channel`, `kind`, and the
same pair for the receiving end — `payloadArg`, which of the handler's parameters
the message arrives in, and `payloadPath`, where inside it the message sits.

A name no locator can read produces a publisher or a handler with no channel and
a row saying which call to look at. It never produces a channel node: a guessed
name would silently join two services that never speak.

**`consumers` and `subscribers` are the two ways a bus says who listens.** A bus
with a decorator per handler is described by `consumers`; one where receiving is
a call is described by `subscribers`. Without either, its channels are read as
all publishers and no handlers, which reads as though nothing anywhere listens.
A subscriber's `method` may be one name or a list of them, for a verb a transport
spells more than one way — two clients of it, or two major versions of one, and a
description holding one spelling reads the others as nothing at all.

A bus that subscribes by a pattern says how one is written, in
`subscriptionSpelling.pattern` (R193), with the shapes the built-in transports
use (P407):

| `kind` | Fields | A subscription is a pattern where |
|---|---|---|
| `segments` | `delimiter` (any non-empty string), `one` (the one-segment wildcard), `many` (the several-segment one, optional), `manyAt` (`end`, the default, or `anywhere`), `manyMayBeEmpty` (default `false`), `hiddenFirst` (a first segment starting with it is matched by no wildcard, optional) | a whole segment is `one` or `many` |
| `glob` | none | the name holds `*`, `?`, `[..]` or a `\` escape, over characters |
| `regex` | none | the code writes a regular expression - a literal, a `const` holding one, `new RegExp` with arguments it states - beside names written as strings |

The schema refuses a wildcard holding the delimiter, `many` the same as `one`,
and `manyAt` or `manyMayBeEmpty` without `many`. Declared, the bus's
subscriptions are patterns as NATS's or Redis's are: `'tenant:*:events'` is
joined to `tenant:a:events` as a match and to a template publish
`` `tenant:${id}:events` `` as a maybe, a pattern selecting nothing published
is a row, and the answers name the pattern. Left out, a whole `*` segment
between `:`, `.` or `/` is still taken as a one-segment wildcard (R222):
`'tenant:*:events'` is joined the same way, every join `heuristic` and saying
that the bus declares no spelling, so declaring it makes them certain. Any
other name is a name, and `*` inside a segment (`tenant*`) a character
(`fixtures/custom-bus-patterns`). A `Consumes` marker on such a bus names a
pattern the same way as a subscription does.

A listener that does exactly one thing is an alias for that thing, so the
consumer lands on the method it delegates to. One that does several is its own
step: the consumer stays on the method that registered it and a row says so.

A handler registry entry:

```jsonc
{
  "name": "callbacks",              // how it is named in reports
  "receiver": "callbackRegistry",   // the object, spelled as it is written
  "method": "register",             // the method that fills the table
  "keyArg": 0,                      // which argument is the key a person presses
  "handlerArg": 1,                  // which one is the function that answers it
  "kind": "bot_callback"            // the kind of entry each registration opens
}
```

Every `callbackRegistry.register('confirm_cancel', confirmCancelHandler)` then
becomes an ordinary entry point, handled by the function named. A function used
this way is a node of its own, and so is anything it calls by name — nothing else
in a repository becomes one.

The object has to be declared in the repository being read, so an import from a
package that happens to share the name is not matched. `receiver` may be a list.
This is read wherever handlers are installed by call rather than by decorator,
which today means a repository depending on `telegraf`; anywhere else, turn it on
with `adapters.force.entry`.

**A registry description has no `packages` key, and will not be getting one.**
An HTTP description names a dependency because a framework is something you
install, and what you installed is written in your manifest. A table of
functions you wrote yourself is installed from nowhere, so there is nothing
there to name. Where such a description applies is `receiver` — the name your
own source writes the table under — and that is a stronger statement than a
dependency would be, because it names the table rather than a library sitting
next to it. It is also read too late to decide detection, which answers from
`package.json` before a source file is opened: a description whose receiver is
written nowhere in a repository simply matches nothing there, which is what an
absent dependency would have got you anyway. A `packages` key would have to mean
what it means for HTTP, where empty means everywhere — and empty is exactly what
you would write, having no dependency to name, so describing one table in one
repository would put `entry-registries` on every repository node of your
project. Naming some dependency to avoid that would name the repository rather
than the table, and every repository of yours that shares it would claim the
description too. So whether this reader runs is decided by the repository's
dependencies and by `adapters.force.entry`, and the description decides only
where inside a repository it matches.

**A table nobody configured is reported rather than skipped.** A repository with
handlers registered through an object it declares itself gets one `unresolved`
row per receiver, saying how many registrations were seen and naming this key. A
repository that depends on a bot library and has no readable registration at all
gets one `bot-handlers-not-found` row.

An HTTP framework entry:

```jsonc
{
  "name": "minihttp-routes",                 // how it is named in reports
  "packages": ["minihttp"],                  // a dependency that means it is in use
  "appTypes": [
    {
      "packages": ["minihttp"],              // where the type comes from
      "typeNames": ["Server"]                // the type routes are declared on
    }
  ],
  "verbs": { "get": "GET", "post": "POST" }, // method name to the verb it answers
  "verbArgument": "on",                      // a method taking the verb as its first argument
  "verbList": {                              // a method taking the verbs as a list (P270)
    "method": "register",                    //   koa-router's register(path, ['get'], [mw, handler])
    "pathArg": 0, "verbsArg": 1,             //   where the address and the verbs are
    "handlersArg": 2                         //   the handlers, a list whose last answers
  },
  "pathArg": 0,                              // which argument spells the path
  "handlerArg": -1,                          // which one answers; -1 is the last
  "middlewareBetween": true,                 // the ones between them are that route's middleware
  "prefixMethod": "basePath",                // returns the application with a prefix in front
  "prefixMutates": false,                    // true when it changes the one it is called on
  "prefixOption": "prefix",                  // a constructor option that prefixes the whole router
  "pathMethod": "route",                     // returns a route object the verbs are written on
  "mount": {
    "method": "attach",                      // the call that hangs one application in another
    "appArg": 1,                             // which argument is the application; -1 is the last
    "pathArg": 0,                            // which one spells the path it is hung at
    "prefixKey": { "arg": 1, "key": "prefix" },  // or an options key that spells it
    "asPlugin": false,                       // true when the application is the argument's first parameter
    "through": ["routes"]                    // methods turning an application into middleware
  },
  "middleware": {
    "method": "use",                         // the call that installs it on a whole application
    "scoped": true,                          // the first argument may be a path it is scoped to
    "named": false,                          // true when the first argument names a lifecycle hook
    "optionKeys": ["preHandler"]             // keys of a route's options object holding middleware
  },
  "routeObject": {
    "method": "route",                       // a route declared by one object argument
    "verbKey": "method",
    "pathKey": "url",
    "handlerKey": "handler"
  },
  "request": {                               // where a handler finds the request, and how it answers
    "parts": {
      "body": [{ "param": 0, "at": ["payload"] }],     // a parameter and keys from it
      "params": [{ "param": 0, "at": ["params"] }],
      "query": [{ "param": 0, "at": ["query"] }]
    },
    "calls": [                               // methods that hand a part back: `await req.read()`
      { "param": 0, "at": [], "method": "read", "part": "body", "claim": true }
    ],
    "answers": [                             // how a handler answers it
      { "by": "call", "param": 1, "methods": ["reply"], "statusMethods": ["status"] }
    ],
    "defaults": ["HeaderMap"],               // types the framework hands over when nothing narrower was written
    "validators": [{ "package": "my-checks", "methods": ["check"], "arg": 0 }]
  }
}
```

Only `name`, `appTypes` and whichever of the rest the framework actually uses
are needed; every other key above has a default and most frameworks leave most
of them out. `verbs` defaults to the eight a method is usually named after, so a
framework spelling `app.get('/orders', handler)` needs no verb table at all.

**This is the same description the four shipped frameworks are written in.**
Express, Fastify, Koa and Hono are rows of exactly this shape in
`packages/adapters-entry/src/route-dialects.ts`, validated by the same schema
and turned into a reader by the same function, so a description that reads a
repository correctly for one of them reads it correctly for yours. A field
nothing here uses would be a field only configuration had ever tested.

**What a request carries is described the same way** (P29). `request` says
where a handler finds the parts of a request and how it answers: each part as a
parameter and keys from it - `"text": true` where the part is text the handler
parses - or as a method handing it back, with `byArgument` mapping the string a
call passes first (`valid('json')`) to the part it stands for. An answer is a
method called on a parameter (`call`, with the methods in front of it that set
the status), a function the framework exports (`named`, with `statusArg` or
`statusKey` for the status beside it), an assignment to a parameter's key
(`assign`), or what the handler returns, at a key and as text where the
platform carries it so (`return`, with `statusAt`). What is found goes on the
route's `handles` edge under the keys a NestJS route has always had - `body`,
`params`, `query`, `headers`, and the answer as its `returns` - so the Graph tab,
`flow` and `contracts` read it the same way whatever framework declared the
route.

What counts, in order: a type the handler's parameter declares at that place; a
validator's output (`schema.parse(req.body)`, where `schema`'s `parse` is
declared by a package `validators` names - zod, valibot, yup and superstruct are
always listed); and a cast or an annotation (`req.body as CreateOrder`), which is
recorded under `meta.claimed` because nothing checks it. A framework's own
default - `any`, `unknown`, a dictionary of strings, a type `defaults` names - is
no type, and two different claims for one part are none either. A validator
that hands back a result rather than the value names where the value sits in it
(`"at": ["data"]` for zod's `safeParse`, which is listed). An answer sent with a
status of 400 or more is kept apart under `meta.failures` - a status written as
a number, or as a constant or enum member whose value the checker knows; one
whose status the code works out at run time could be either, and is kept under
`meta.statusUnknown`, neither the answer nor a failure. A Koa-style status
assigned beside the answer (`ctx.status = 404`) is read with `statusAt`. Path
params a handler reads that nothing types are named by the path as written -
`/orders/:id` gives `{ id: string }` - because every framework hands them over as
text. What middleware leaves for the handler, such as Express's `res.locals`, is
not part of what the caller sent and is not read. The shipped frameworks - Express,
Fastify, Koa, Hono, both Next.js routers, Medusa, and a Lambda behind an API
Gateway - are rows of this shape in
`packages/adapters-entry/src/request-readings.ts`.

**A description turns its own reader on.** Detection is offered the
configuration as well as the manifest, so `entry-http-custom` recognises a
repository when one of your descriptions is about it: the description names its
`packages`, the repository declares one of them, and it is read. Nothing needs
naming under `adapters.force.entry`. A description that names no `packages` is
tried everywhere, and so turns the reader on in every repository of the
project — which is what such a description says, since a framework with no
package to point at cannot be found any other way.

**A description that matched nothing is a row, not a quiet zero.** Silence is
the failure mode of every configuration-driven reader, because a repository
nothing was read from looks exactly like a repository with nothing in it. Four
rows say which part matched nothing: `entry-http-description-inactive` when none
of the description's `packages` is a dependency here (ordinary in a project of
several repositories, and `info`), `entry-http-types-unmatched` when nothing in
the repository is a value of any type it names, `entry-http-routes-unmatched`
when calls on those types were found and none of them spelled a verb and a path,
and `entry-http-routes-unplaced` when routes were read and only some of them
could be placed at an address.

**A partial read does not buy silence.** That last row is the one the other three
were missing, and it matters more than any of them: the question used to be
whether the count was zero, so a service where three routes were placed and
hundreds were not looked exactly like a service with three routes. Each of the
unplaced ones has a row of its own naming the application
whose base could not be read; this row is the sentence that says the addresses
recorded are a part of what the service serves rather than the whole of it, which
is the difference between a gap and a lie.

The same rows are written for a framework shipped with the tool, at `info`
rather than as something to act on. A repository that depends on Express and
declares no route on it is ordinary — a library, a worker, a service whose routes
live elsewhere — and it reads exactly like a repository whose routes are declared
in a way no reader here knows, such as a file-system router nobody has described.
The reader cannot tell those two apart; what it can do is say which two it cannot
tell apart, rather than counting the repository as clean.

### An answer built by a helper

Many codebases never call the framework's answering method in a handler: they
return what a helper of their own builds - `return respond(201, order)` in a
Lambda, `sendOk(res, order)` in an Express app - and parse bodies the same way.
The framework's description finds nothing there, and every route reads as
stating no answer. Say once, under `adapters.entry.request`, what those helpers
are, and they are read beside every framework's own places (P30):

```jsonc
"adapters": {
  "entry": {
    "request": {
      "answers": [
        // `return respond(201, order)`: the answer is argument 1, the status argument 0
        { "by": "helper", "name": "respond", "package": "@acme/http-kit", "statusArg": 0, "arg": 1 },
        // `sendOk(res, order)`: a helper of this repository that always answers 200
        { "by": "helper", "name": "sendOk", "arg": 1, "status": 200 },
        // `return fail(400, 'bad_input', message)`: a failure built from several arguments
        { "by": "helper", "name": "fail", "package": "@acme/http-kit", "statusArg": 0, "fields": { "code": 1, "message": 2 } }
      ],
      "helpers": [
        // `readJson<CreateOrder>(event)`: hands back the body, typed by what the call asks for
        { "name": "readJson", "package": "@acme/http-kit", "part": "body" }
      ]
    }
  }
}
```

A helper with a `package` is matched by the import in the handler's own file -
`import { respond } from '@acme/http-kit'`, under any local name, or
`kit.respond` on a namespace or default import of it, or a default import
called itself when `name` is `"default"` - or through a barrel of the
repository's that re-exports it from the package (`export { respond } from
'@acme/http-kit'`, `export *`), so the package does not have to be installed; one without is matched by a declaration of that name in
the repository, and a function of the same name declared anywhere else is not
it. An answer may sit in an object handed to the helper (`"at": ["body"]`), or
be built from several of its arguments: `"fields"` names each field of the
answer and the argument it comes from, so `fail(400, 'bad_input', message)`
answers `{ code: string; message: string }` under 400 - each field typed by
what is written at the call, a literal by its kind, and an argument whose type
says nothing left out (P33). A body helper's result is typed by a type argument written at the call, else by
what it is declared to return, and is recorded as claimed unless `"claim":
false` says the helper checks what it parses. `param` and `arg` say which of the
handler's parameters is the request and which argument of the helper it must
be handed, so a call on anything else is not read as one.

### Where a NestJS route's address comes from

The path recorded is the one the framework prints at start-up: the global prefix,
then the version where versioning puts one in the address, then the controller's
path and the route's own. So counting entries against that log, or pasting a path
out of the graph into a request, is meant to work.

Both of the things that decide it are looked for anywhere in the repository, not
only in the entry file. `app.setGlobalPrefix('api')` and
`app.enableVersioning({ … })` are routinely called from a helper that the
application's several workers and its tests share, and a service whose prefix was
read from the wrong file has every one of its addresses wrong by the same amount
— which is an address that cannot be joined to anything. Where two files disagree
about a prefix, none is used and a row says which values were found. Which
application is created is still read from `services[].bootstrap` and from nowhere
else: that question has one right answer per entry point, and searching for it
picks the wrong one silently.

Under `VersioningType.URI` the version is part of the address, so a route at
version `2` is recorded at `/api/v2/…`, a route that names none is recorded at
the application's `defaultVersion`, and `VERSION_NEUTRAL` is recorded with no
version segment at all. Under the header and media-type kinds one address serves
every version, so the version is recorded on the entry and changes no path. A
handler naming several versions is several addresses and therefore several
entries.

Where part of an address could not be read — a prefix assembled from a setting,
say — the part that could is kept and the rest is written as `${…}`, which
nothing matches. Such a route is in the graph and is never joined to a caller,
because an address nobody has seen in full is not an address. One row per site
says which line could not be read and what it costs; there is no row per route,
since a service has one prefix and four hundred copies of one sentence help
nobody.

### More than one framework in one repository

Nothing to configure. `services[].type` picks the reader that opens a
repository; which frameworks are inside it is decided per repository from its
manifest, and as many adapters as recognise it all run. A Nest application with
a worker declaring routes in front of it is one service with `type: "nestjs"`,
and both halves are read.

A route is a route whoever declared it, so a worker's `app.get(path, handler)`
becomes an ordinary `http` entry point with the path exactly as declared —
including a prefix written into the path, since nothing adds one to a route
declared outside the framework that has a global prefix. Middleware arguments
between the path and the handler are not mistaken for it. Where the same address
is declared on both sides, it is one entry point with two handlers, and
`flowatlas build` lists it under `routes.duplicated`: which of the two answers
depends on how they are wired together, and that cannot be read from either.

### Strapi's routes and Gatsby's functions

A Strapi application (`type: "strapi"`, P327) declares its ways in in the routes
files of each API, `src/api/<api>/routes/*`, served under `/api` (or the
`rest.prefix` of `config/api.*`; one not written as a literal is a
`route-mount-unread` row and `/api` is kept). A core router,
`createCoreRouter('api::product.product')`, is the routes Strapi builds for the
content type its `src/api/<api>/content-types/<type>/schema.json` declares - for
a collection type `GET` and `POST /api/<pluralName>` and `GET`, `PUT` and
`DELETE /api/<pluralName>/:id`, for a single type `GET`, `PUT` and
`DELETE /api/<singularName>` - narrowed by its `only` and `except` and put under
its `prefix`. A custom routes file is the `{ method, path, handler }` entries of
its `routes`, under the file's `prefix` except for a route whose `config` writes
one. A handler `product.featured` (or `api::product.product.featured`) points
at the `featured` action of `src/api/product/controllers/product.*`, a member of
the object the file exports or of the one `createCoreController`'s factory
returns; a core route whose action the controller does not write is answered by
Strapi's own core controller (`handlerVia: "framework"`, no handler); any other
handler not found is a `route-handler-unread` row, and a routes file read as
neither shape a `route-registry-unread` row. A routes file may export the
router as an object, as a function Strapi calls with `{ strapi }`, as what a
factory of the repository's own returns, or through a variable (P329). Each
handler is handed Koa's context.

A local plugin `config/plugins.*` enables with a `resolve` path in the
repository (`reviews: { enabled: true, resolve: './src/plugins/reviews' }`)
is read for the `routes` its server exports - `strapi-server.*`, followed
through what it imports or requires, or `server/src/index.*` where it
requires the plugin's build (P329). The plugins are those Strapi's
`getEnabledPlugins` takes (P335): a key of `config/plugins.*`, with
`config/env/<NODE_ENV>/plugins.*` merged over it, and every dependency whose
package says `strapi.kind: 'plugin'`, by its `strapi.name`. A key resolving a
directory enables it only with `enabled: true`; a key without `enabled`
(`ratings: { config: {...} }`) is enabled by the dependency of that name. A
plugin's server Strapi never loads - a `strapi-server.*` no key enables - is
an info `plugin-not-enabled` row; a key enabling a plugin installed nowhere in
the repository is a `route-registry-unread` row naming it. A dependency not
installed that the repository says is a Strapi plugin - by its name
(`strapi-plugin-*`, `@strapi/plugin-*`, `@<scope>/strapi-plugin-*`) or its
lockfile entry (a `strapi` keyword, a peer dependency on `@strapi/strapi`) -
is such a row at `package.json` unless a key turns it off (P345); a key
naming it otherwise - resolving its package, a `file:` directory, a name
spelled alike (`mapView` for `strapi-plugin-map-view`) - is one row under the
key, and a key naming no package names the dependencies not installed it may
be (P351). A plugin installed
under `node_modules` is read from its package, in a parse of its own: the
source its `exports['./strapi-server']` ships (`source`), else the file
`require` loads. A build a bundler wrote is read through the bundler's own
wrappers (P345, P351): rollup's `requireX()` functions and chunk exports,
esbuild's and rolldown's `__commonJS` factories, `__esm` initializers and
`__export`, webpack's table of modules (`__webpack_modules__`, webpack 4's
bootstrap array, `__webpack_require__.d` and `.n`, an entry inlined in the
bootstrap), interop helpers through and a `default` taken as Strapi takes
it. A minified build renaming those helpers is read the same way (P355):
each is told by what its body does - a wrapper making `{ exports: {} }` and
calling the factory it is handed, a loader indexing its table by its one
parameter, an export helper defining its second argument's keys as getters
on its first, an interop helper speaking of `__esModule` - and statements
joined by commas are read one by one. What is still not read - a loader of
no such shape - is a `route-registry-unread` row naming the value the follow
stopped at. Its routes are ways in drawn at `package.json` with
`meta.package` and `meta.declaredIn`, and their handlers, policies and
middlewares are the package's code (`handlerVia: "package"`, names only).
Strapi's own plugins (upload, i18n, the content manager...) are not read. A
list of routes may spread lists a function of the code's own returns
(`...authRoutes(strapi)`), and a router may be `@strapi/utils`'
`createContentApiRoutesFactory(() => routes)`, a `content-api` router. As
Strapi mounts them, a list of routes is
one router at `/<plugin>` on the admin API (no `/api`); an object of routers by
name puts each on the API its `type` names - `admin` where it names none,
`content-api` under `/api` - under its `prefix`, `/<plugin>` where it writes
none. A handler names the plugin's own `controllers`. Strapi's own admin
panel's routes (`/admin/...`) are not the repository's code and are not read;
an admin route the repository declares, a plugin's `type: 'admin'` router, is.
An extension (`src/extensions/<plugin>/strapi-server.*`), run over the plugin
before its routes are registered, is read (P335): a route it pushes into
`<plugin>.routes['<router>'].routes` (or `<plugin>.routes`, for a list) is
served on that router of the plugin, and an action it writes,
`<plugin>.controllers.<controller>.<action> = fn`, answers the routes naming
it - an installed plugin's among them. A controller it writes whole
(`plugin.controllers.card = { find }`, or a factory) answers with the
actions its object or factory writes, the plugin's own beside them where it
spreads them (P345); one writing `plugin.controllers` itself - a fresh
object, one spreading the plugin's, `Object.assign` - answers with the
controllers it holds, the plugin's where it keeps them (P351); and each
route on an action or a controller it drops is a `route-handler-unread` row
naming the extension (`fixtures/bundled-plugins-unread-dependencies-whole-controllers`,
`fixtures/key-reads-places-webpack-plugins`). What it does to the routes otherwise
(`plugin.routes = ...`), or to a plugin not read, is a `route-mount-unread`
row naming it.

Routes the code registers on Strapi's server (P335), in a `register` or a
`bootstrap`: `strapi.server.routes(x)` is served as `server.routes` mounts
it - an object with a `type` on that API (`content-api` under `/api`,
`admin` at the root) under its `prefix`, an object without one or a list at
the root - `strapi.server.api('<api>').routes(x)` on that API, and
`strapi.server.router.<verb>(path, ...fns)` at its path, the functions before
the last as middleware. Strapi looks such a route's handler up by its full uid
(`api::<api>.<controller>.<action>`); a name it cannot find is a
`route-handler-unread` row (`registration: "strapi/server-routes"`).

A route's `config.policies` are drawn as guards in front of its handler and
its `config.middlewares` - and the functions before the last of a handler
written as a list - as middleware, in the order Strapi runs them (P329). A name
is resolved as Strapi's registries do: `global::<name>` to `src/policies/` or
`src/middlewares/`, `api::<api>.<name>` to that API's own directory,
`plugin::<plugin>.<name>` to a local plugin's `policies` or `middlewares`, a
policy's bare name to the route's own API or plugin; the function the file
exports (a policy's `handler`) is walked as the code that runs. A function
written in the route is its own wrapper; a name of Strapi's own (`admin::`,
`strapi::`, an installed plugin's) keeps its name. Strapi's authentication and
the application's global middlewares are not read (`middlewareRead: false`).

A Gatsby site (`type: "gatsby"`, P327) is read by the server reader, its pages
as well as its functions: every `.js` or `.ts` file under `src/api` is a way in at
`/api/<path>` (`index` standing for its directory, `[id]` a parameter,
`[...rest]` the rest of the path), answering every verb from its default
export unless the handler compares the method, as a Next `pages/api` route
does. Declaration files, tests and `__tests__` are not functions. A local
plugin the site's `gatsby-config` lists (`'name'` or `{ resolve: 'name' }`, with
`plugins/<name>/package.json`) serves its `src/api/<plugin name>/**` functions
at `/api/<plugin name>/...`, named by its `package.json`, a function of the
site's own at the same address winning (P329); a plugin list not written as
names or paths is a `route-registry-unread` row naming the plugins it may
hide. A plugin listed by a path - `'./x'`, `require.resolve('./x')`,
`path.resolve(__dirname, 'x')`, the directory of what it resolves to - or
by the name of a package of the workspace serves its functions the same way
(P335); one installed under `node_modules` serves its `src/api/<name>/**` as
ways in drawn at the configuration, whose code is the package's
(`handlerVia: "package"`); the plugins listed by a name installed nowhere in
the repository are one info `route-registry-unread` row. Where a
script runs `gatsby serve --prefix-paths` (or with `PREFIX_PATHS=true`), each
function is served under the configuration's `pathPrefix` as well as at
`/api`, as `gatsby serve` mounts them; `gatsby develop` does not.

### What stands in front of a way in

A guard, an interceptor, a pipe and a piece of middleware are all the same fact
to the graph: a node of that kind (`guard`, `interceptor`, `pipe`,
`middleware`) joined to the entry by a `guarded_by` edge whose `meta.order` is
its position in the chain, in the order they run. NestJS's whole wrapping layer,
middleware installed with `use` on Express, Fastify, Koa and Hono (including on
an application above a mount), a tRPC procedure's `.use(...)` inherited through
the procedure it was built from, and the entries of Medusa's declarative
middleware list, ordered the way that framework runs them, are all drawn this
way, so the route audit, `impact`, `flow` and the settings walk see every one of
them (`fixtures/nest-guards`, `fixtures/express-service`,
`fixtures/trpc-router`, `fixtures/medusa-fs-router`). An entry also carries
`meta.middlewareRead`, whether its reader read everything that could stand in
front of it. Medusa's is `false`, because the framework's own authentication of
`/admin` and `/store` is not read, so the audit asks a person to look at such a
route rather than calling it unguarded. Middleware installed in a different file
from the routes it covers is left out rather than guessed at, because the order
it runs in is the order modules are evaluated in, and nothing here reads that.

A NestJS entry also says, in `meta.access`, what covers it and from where:
`guards: [{id, name, layer, where, via, file, line, skippedBy?}]` in the order
they run, where `where` is `global` (`useGlobalGuards`, or an `APP_GUARD`
provider in any module, including one spread in from an array declared
elsewhere or returned by the module's own `forRoot()`), `module` (middleware a
module's `configure()` installs), `controller` or `route`, and `via` says how
in words (`APP_GUARD in AuthModule.forRoot`, `@UseGuards on OrdersController`);
and `optOuts: [{decorator, key, public, skips, where}]` for the decorators on
the handler or its class that let a request past a check. The page's details
panel, `get_flow` (on each guard, and `optOuts` on the entry) and
`describe_for_prompt` all show it. A `providers:` list that cannot be followed
— a spread of a call — is a `module-providers-unread` row, since an
`APP_GUARD` among such providers is in front of every route and nothing could
see it.

### What a way in can fail with, and how its calls run

A NestJS entry carries `meta.fails`: what a request to it can end in, as
`[{status, exception, at, file, line, source, assumed?, declared?}]`, one row
per place, sorted by status. `source` is `throw` for an exception its handler
throws, or a service or helper it calls throws - the built-in HTTP exceptions,
`new HttpException(..., status)`, classes that extend them, and the project's
own error classes; `guard` for a guard's refusal; `pipe` for the
framework's pipes on the route or on a parameter (400); and `interceptor` for
what an interceptor gives in place of an error, or raises itself, written where
the interceptor writes it (below). A throw caught in the
same body is left out, and so is a rethrow; an entry that is not a request
keeps the exception and no status (`fixtures/nest-failures`).

What is listed is what the route can actually answer (`fixtures/nest-fails-accurate`):

- **Validation.** A `ValidationPipe` installed for the whole application
  (`useGlobalPipes`, `APP_PIPE`) or with `@UsePipes` adds its 400 only to a
  route whose handler takes a `@Body`, `@Query` or `@Param` whose declared type
  is a class. A primitive, a list, an interface, a type literal or a `Record`
  gives it nothing to validate. Any other pipe in front of a route adds what it
  refuses with only when the handler takes a value pipes are handed. A
  `Parse*Pipe` handed to a parameter keeps its 400.
- **Domain errors.** An error class of the project's own that states its
  status - `readonly status = 404`, `statusCode = HttpStatus.CONFLICT`, a
  getter `get status()`, a `getStatus()`, or what its constructor stores from
  `super(message, 409)` - is answered with that status where an exception
  filter in front of the route reads it off the exception
  (`exception.status`, `exception.getStatus()`, a destructure, with a `??`
  fallback or an `instanceof` test). Filters are read from `useGlobalFilters`,
  `APP_FILTER` providers and `@UseFilters` on the controller or the handler,
  asked handler first, then controller, then application, and matched by
  their `@Catch(...)` against the class and every class it extends. A filter
  that answers a fixed status (`response.status(400)`) answers everything it
  catches with that one.
- **Guards.** An installed guard refuses with 403, or with what the table
  knows for it (401 for passport's `AuthGuard`, 429 for the throttler). A
  guard written in the project adds the 403 only where its `canActivate` can
  answer anything but `true`: a `return false`, a value typed `boolean`, a
  body that can end without returning. One whose every answer is `true`, and
  which otherwise throws, adds only what it throws; one that extends
  `AuthGuard('jwt')` and leaves `canActivate` to it answers 401.
- **Assumed.** A status nothing on the path writes carries `assumed: true`: an
  error that is not one of the framework's (a plain `Error`, or a class whose
  own status no filter reads, with that status in `declared`), a chain of
  bases too long to follow, a status behind a filter whose answer cannot be
  read. Such a filter is a `fails-filter-unread` row at `info`. The page draws
  an assumed status as `500?`.

- **Interceptors.** An error the handler, the code it calls or a pipe raises
  passes the route's interceptors on its way out, before the filters: those
  of `useGlobalInterceptors` and `APP_INTERCEPTOR` providers, then the
  controller's `@UseInterceptors`, then the handler's, the handler's
  last-written first. A guard refuses before any of them runs, so its refusal
  passes none; what an interceptor throws itself passes those outside it. Each
  RxJS `catchError(...)` in an interceptor's `intercept` is read, branch by
  `instanceof` test (an `if`, or a conditional): `throwError(() => new X())`
  or a `throw new X()` in the callback gives `X` in place of the error, which
  the interceptors outside and then the filters answer
  (`source: 'interceptor'`); `throwError(() => err)` or `throw err` hands it
  on; `of(...)`, `from(...)` or `EMPTY` answers with a value, and the failure
  is gone. A `timeout(...)` raises a `TimeoutError` (or what its `with`
  gives) that the steps after it see, so the framework's documented
  `TimeoutInterceptor` adds a 408 to every route behind it. The framework's
  serializer, cache and upload interceptors hand errors on. An interceptor
  whose handling cannot be read - a callback that calls a helper or is a
  method, a `try`/`catch` or a promise's `.catch`, an installed interceptor
  of another package - leaves what passes it `assumed`, whatever a filter
  answers, and is a `fails-interceptor-unread` row at `info`
  (`fixtures/nest-fails-intercepted`). Only an HTTP entry is read through
  them, as through filters.

- **Through a helper.** `throw toHttpError(check)` names the helper as the
  exception and carries `via: 'helper'`, `chosenFrom: [{exception, status?,
  assumed?}]` (what its table can give, at most twelve, each through the
  filters) and `status` only when every choice agrees; where the helper's
  answer cannot be read, `family: 'auth'` says the throw refuses a check of
  who is asking (P90, see the route audit above).

`get_flow`, `describe_for_prompt`, the page and the search box all read it,
and all of them group it: each status and exception once, with how many places
raise it. A helper is shown with what it can choose, `toHttpError (401 | 403 |
423)`, and the search box finds it by any of those statuses.

A `calls` edge says how the call runs. Inside a `for`, `for…of`, `for…in`,
`while` or `do` body, or a function handed to `map`, `forEach`, `reduce` and the
like, it carries `meta.inLoop: {kind, line}`; inside the arguments of
`Promise.all`, `allSettled`, `race` or `any`, `meta.concurrent: true` and
`meta.together: {by, line}`. A call in the list a loop walks runs once and is
not in it, and neither is an arrow pushed from a loop to run later
(`fixtures/nest-query-loop`).

A loop that runs a query, cache call, request or publish once per item -
directly, or through a function it calls - is one `query-in-loop` row at the
loop's line, at level `info` (P89). `meta.reaches: [{id, type, words, via?}]`
names every leaf it reaches, nearest first, eight at most (`reachesCut` counts
the rest); `meta.waysIn` is how many ways in of the service reach the loop and
`meta.entries` the first three of them, and doctor, the MCP `search` and
`describe_for_prompt` and the page's Busiest view list the most-reached first.
`meta.severity` is `likely` (a finding) or `note`: a loop whose every leaf is a
conditional write - a filter naming a state besides the id
(`findOneAndUpdate({ _id, status: 'queued' }, …)`, TypeORM
`update({ id, status }, …)` or a manager's `update(Entity, { id, status }, …)`,
an SQL `UPDATE … AND col =` or `RETURNING`, whether handed to a driver, to
`knex.raw` or to TypeORM's `query`), or a
helper under `callShape.conditionalWrites` - or a send to one recipient (a
producer described with `perItem: true`, a request to a host under
`callShape.perItemHosts`) is per item on purpose, and a note.

A loop bounded on purpose writes no row; its edges keep
`meta.inLoop.bounded` and the repository's `stats.loopsBounded` counts it by
why, which `flowatlas stats` prints:

| `bounded` | The loop |
|---|---|
| `chunk` | steps by a constant above one (`i += BATCH_SIZE`), cuts `slice(i, i + N)` or `splice(0, N)`, or walks what `chunk`, `chunks`, `batches`, `inChunks`, `splitEvery` or a `callShape.boundedCalls` helper returns |
| `page` | `while (hasMore)`, `while (hasNext)`; hands its query `take`/`limit` with `skip`/`offset`/`page`; or `while (true)` that stops on an empty or short page |
| `cursor` | `while (cursor)`, `do … while (token)`; or hands its query `cursor`, `after`, `startAfter`, `NextToken`, `ContinuationToken`, `ExclusiveStartKey`, `LastEvaluatedKey` or `nextPageToken` |
| `retry` | counts to a constant (`attempt < MAX_ATTEMPTS`) and leaves on success, inside a `try` or after a check |
| `literal` | walks an array or object written out, a `const` bound to one, `Object.keys/values/entries` of one, or an enum |
| `batch-call` | reaches nothing but batch operations (`meta.batch` on the leaf: `insertMany`, `bulkWrite`, `createMany`, `bulkCreate`, an SQL `IN (`, `ANY(`, `UNNEST(` or multi-row `VALUES`, `SendMessageBatchCommand`, `PublishBatchCommand`, `PutEventsCommand`, `BatchWriteItemCommand`, `PutRecordsCommand`) |
| `migration` | is in a `migration`/`migrations` directory, a class implementing `MigrationInterface`, or a module exporting `up` and `down` |

A step of one, or one that is a parameter, is not a chunk; a `while (cond)`
with no cursor or page key is not a page (`fixtures/loops-worth-fixing`).

A method or function carries `meta.logs: [{level, text, at}]` for each line it
writes through a logger or the console: the level, and the message as a
template with each value replaced by the name of what holds it
(`'removed {count} drafts'`), never the value. A line with no words, such as
`logger.error(err)`, has a level and no `text`. A `@Cron` way in carries
`meta.timeZone` or `meta.utcOffset` beside its expression when the options name
one (`fixtures/nest-jobs-logs`).

### More than one application in one service

An address is only an address within one application. A NestJS repository that
creates an API and a worker with `NestFactory` in two entry files, or a
repository holding a second Next.js application under `examples/`, serves the
same path twice without anything being wrong. So the application is part of an
entry's identity — `entry:api@WorkerModule:http:GET:/health`,
`entry:shop@examples/blog:http:GET:/api/orders` — whenever a service has more
than one, and absent otherwise, so an ordinary service's ids do not change.
NestJS applications are found by walking the repository for `NestFactory`
rather than by following calls out of `src/main.ts`, since a worker's entry file
is one nothing imports; a controller belongs to the application whose root
module reaches the module declaring it (`fixtures/nest-two-applications`). A
file-system router's application is the directory in front of its router root,
and the one at the service root is `.` (`fixtures/next-nested-apps`).

A request records the application its file is written in, so a relative
`fetch('/api/orders')` written inside `examples/blog` reaches that
application's route and nothing else (`fixtures/next-caller-application`). A
request from outside every application — another service, rooted at a settings
key — is answered by whatever is deployed behind that key, which no source says,
so where two applications serve the address it is an
`ambiguous-route-application` row naming both.

### Functions and routes declared in Terraform

A repository of Lambda handlers has no decorator, no call on an application and
no routes directory: its handlers are plain exported functions, and the facts
that one of them is deployed under a name and that `POST /loans` lands on it are
written in Terraform. A service of type `lambda` is read from both. `init` and
`link` propose it for a repository whose manifest declares `@types/aws-lambda`,
`aws-lambda` or `@middy/core`, whose function directories each declare one, or
which holds Terraform that declares a function or a route — including a
repository of nothing but Terraform, which is still a service: it has routes and
no bodies.

**Every function is an `invoke` entry** under the name it is deployed with,
`entry:<service>:invoke:<name>`, and it `handles` to the export its handler
names: `index.createLoan` is `createLoan` exported from `index.ts` in the
directory the function is packaged from. That directory is read from the archive
the configuration builds (`filename = data.archive_file.x.output_path`, with its
`source_dir` or `source_file`), and a directory of compiled output is mapped
back to its source through the `outDir` and `rootDir` of the tsconfig that wrote
it, so a function packaged from `dist/returns` lands on `src/returns`. Where
nothing says what the package is built from — a zip a script makes, an object in
a bucket — the module is searched for by name, and the edge is `heuristic`
(`handlerFoundBy: "search"`) if exactly one source file of that name exports the
handler, and a row otherwise. A handler wrapped in a chain —
`middy(createLoan).use(jsonBodyParser())` — or by a wrapper lands on the function
it wraps, with the chain and the wrappers as middleware in front of it, in the
order they run. `flow invoke:<name>` starts from a function.

**A wrapper's own body is on the route's walk (P276).** Every wrapper drawn in
front of a way in this way - a file-system router's (`export default
withTracing(handler)`) and a deployed function's - that names a function of
this repository has its body walked as a handler's is: the wrapper's node
`calls` the function (`meta.wrapper: true`), and what it reaches - a session
it reads, a request it makes, a function it calls by name - is drawn from it.
The function is the wrapper a call is made of, a middleware handed to a chain
by its name, the factory a middleware handed to a chain was made by
(`requireRole('admin')`), or a middleware written in place; a wrapper from a
package names nothing here.

**An object of functions a factory hands back (P276).** `const Gateway = () =>
({ listOrders(id) {…}, placeOrder: async () => … })` with `export default
Gateway()`: a call `Gateway.listOrders(id)` lands on the member written in the
literal, a function of its own named by the factory and the member
(`Gateway.listOrders`), and so does `this.listOrders()` in another member. Its body
is a scope like any function's, so the requests and queries in it hang off it;
a factory that does nothing but hand the object back is its members and holds
nothing of its own, one that does more keeps its own body too. A member of a
value that may be either of two objects is not landed on.

**A handler re-exported lands where it is declared.** `export { processReturns }
from './operations'` and `export * from './operations'` are followed to the
declaration they re-export, and so is an export that is a name for something
else: `export const processReturns = operations.processReturns` with
`import * as operations`, the same in brackets (`operations['processReturns']`),
or a `const` bound to another such name. The edge is `static`
(`fixtures/lambda-namespace-handlers`). The same reading of a name serves every
reader that follows one — a wrapper's argument, a factory, a constant — and only
a `const` is followed, because a name assigned twice holds whatever was assigned
last. A function whose handler could not be read is a row recorded against its
`invoke` entry, so a `flow` that reaches it counts it.

**A wrapper is a call handed exactly one function**, written in place, named, or
a name for what another wrapper built, wherever it sits among the arguments:
`traced('createLoan', createLoan)`, `withRetry({ attempts: 3 }, recordReturn)`
and `instrument(placeHold, { segment: 'holds' })` all land on the function, and
so do `middy(traced('renewLoan', renewLoan))` and `middy(createLoanLogic)` with
`const createLoanLogic = traced('createLoan', async (event) => …)`. How far the
landing is trusted follows what could be read of the wrapper:

- a wrapper this repository declares is read, and is one when its body visibly
  hands the function on — returns it, calls it from the function it builds with
  everything that function was called with, returns what it returns, or hands
  it to another wrapper and returns what that built. The edge is `static`. A
  function of the repository that only uses what it was handed — calls it with
  one piece of a request, or while it is being built — is a factory, not a
  wrapper, and lands nowhere;
- a wrapper from an installed package is read as far as its declarations go,
  and one whose types say it hands back a function is taken at its word:
  `static`;
- a wrapper from a package that is not installed cannot be read at all. The
  edge is `heuristic`, and the entry's `wrapperUnread` says which wrapper and
  why. A wrapper of this repository that hands the function to such a package is
  no surer than the package.

A wrapper called by another name is the wrapper it names: taken off a namespace
into a `const` (`const traced = tracing.traced`, `tracing['withRetry']`), a
name of such a name, imported under another name (`import { traced as t }`), or
re-exported by a barrel under one. Each is read through the same reading of a
name as a re-exported handler, so a factory called by another name is still a
factory and lands nowhere (`fixtures/lambda-wrapper-alias`).

A call handed two or more functions — `firstOf(fromCache, fromTable)` — is not a
wrapper of any of them, because which one runs is not in the call, and stays a
`function-handler-unread` row naming the call (`fixtures/lambda-wrapped-handlers`).
The Express, Fastify, Koa and Hono reader follows a route's handler by the same
rule, and so do the file-system routers (P269): a verb export - or the pages
router's default export, `export default withTracing(handler)` - that is a call
of wrappers handed a function this repository declares is read as that
function, with each wrapper in front of it as middleware, in the order they run;
a function written in place inside the wrappers is pointed at where it is
written; a landing through a wrapper nobody installed is `heuristic` with
`wrapperUnread`. A pages router file's way in answers the verbs its handler
compares the request's method to (`switch (method)`, `req.method !== 'POST'`)
and `ALL` where it compares none (`fixtures/next-wrapped-pages`).

**Every route is an `http` entry onto the same handler.** A REST API's path is
built from its `aws_api_gateway_resource` tree, `{loanId}` read as a parameter
and `{proxy+}` as the rest of the path; an HTTP API's from the `route_key`. A
greedy `{proxy+}`, and every `{name+}`, is keyed `*` as any other catch-all is,
so a request any depth under it reaches it, in the Serverless, SAM,
CloudFormation and CDK readers too, where an HTTP API's `$default` route, a
quick-create API, a `LambdaRestApi` and a `defaultIntegration` are
`ANY /{proxy+}` (P283). The
integration names the function by a reference (`invoke_arn`, `arn`, the ARN
written inside an invoke address, an alias), or by name through a `data`
block. An authoriser in front of the route (`authorization`,
`authorization_type`) is a guard, so `route-unguarded` sees it.

**An API created from an OpenAPI document** (`body` on `aws_api_gateway_rest_api`
or `aws_apigatewayv2_api`) is read from the document: each operation under
`paths` - and `x-amazon-apigateway-any-method`, as `ALL` - is a route, and its
`x-amazon-apigateway-integration` says what answers it, read exactly as an
integration resource is: a function by its ARN or invoke ARN, or SQS, SNS or
EventBridge integrated directly. The body may be `templatefile("openapi.yaml", {...})`,
`file()`, `jsonencode({...})` or a heredoc, in JSON or YAML. A template
variable that is a reference (`create_loan_arn = aws_lambda_function.create_loan.arn`)
stays the reference, so `uri: ${create_loan_arn}` and
`uri: arn:aws:apigateway:${region}:lambda:path/2015-03-31/functions/${create_loan_arn}/invocations`
both name the function; a part the files do not settle - an account id - does not
matter to which function or queue is named. An operation's `security` (or the
document's) is a guard. Each route is placed on its line in the document. The
walk over the operations is the one a service declared by its OpenAPI document
is read with (`fixtures/lambda-terraform-openapi`). A body that is not read -
a path the files do not settle, text that is not JSON or YAML, no `paths` - is
one `api-body-unread` row.

**A WebSocket API** (`protocol_type = "WEBSOCKET"`) has no paths and no verbs:
each `aws_apigatewayv2_route` is a way in of its own, an `event` entry keyed
`websocket/<api>/<route key>` - `$connect`, `$disconnect`, `$default`, or the
value the route selection expression picks out of a message, `askLibrarian` -
that runs whatever its integration invokes, or publishes onto the queue or bus
it sends to. `meta.authorization` records an authoriser on `$connect`
(`fixtures/lambda-terraform-websocket`).

**Other ways a function is run** (`fixtures/lambda-terraform-other-ways-in`):

| Declared as | Read as |
|---|---|
| `aws_lambda_function_url` | an `http` entry `ALL /*` on the function, keyed `ALL:/*@<function>` (`:<qualifier>` after it where one is named) so two URLs stay apart; `AWS_IAM` authorisation is a guard |
| `aws_lb_listener_rule` (or a listener's `default_action`) forwarding to an `aws_lb_target_group` with `target_type = "lambda"` and its `aws_lb_target_group_attachment` | an `http` entry per `path_pattern` and `http_request_method` (`ALL /*` where none is given) on each function registered; `host_header` values are kept as `meta.hosts` |
| `aws_cognito_user_pool` with `lambda_config` | an `event` entry `cognito/<pool>/<trigger>` per step - `pre_sign_up`, `post_confirmation`, `custom_email_sender`... - on its function |
| `aws_iot_topic_rule` | an `event` entry `iot/<topic filter>`, the filter read out of `sql`, running its `lambda` action's function, publishing onto the queue or topic of each `sqs` and `sns` action, onto `kinesis/<stream>` for each `kinesis` action and `dynamodb/<table>` for each `dynamodb` and `dynamodbv2` action (reaching whatever that stream runs), and starting the state machine of each `step_functions` action as `StartExecution` does; an `error_action`'s action is drawn the same way with `when: "failure"` on what it draws, a workflow or a function named elsewhere included, whose edge the linker draws with it; any other action - `firehose`, `s3`, `republish`, `http`, `cloudwatch_logs` and the rest - is one `iot-action-not-read` row at `info` naming it |
| `aws_lambda_permission` for any other principal - `logs.amazonaws.com`, another account | one `invoker-not-read` row at `info`, naming the principal: the function is run by something not read, and is still not called unused |

**Base paths and stages.** A custom domain's `aws_api_gateway_base_path_mapping`
or `aws_apigatewayv2_api_mapping` puts its base path in front of every route of
the API it maps, because that is the address a caller writes:
`https://api.library.example/v1/items/42` calls `GET /items/{itemId}` of the API
mapped at `v1`, and is joined to it as `GET /v1/items/:param`. An API mapped at
two base paths has each route at both. The route records `basePath`, `domains`
and the `stages` it is reached through; an API nothing maps records the stages
it is deployed to (`aws_api_gateway_stage`, `aws_api_gateway_deployment`,
`aws_apigatewayv2_stage`) and puts none of them in front, because a caller
reaches a stage through its invoke URL, which already carries it. A point of an
API another repository publishes carries the base path too. A mapping whose API
or base path is not read is a `route-base-path-unread` row, and the routes of
that API are at an address nothing joins to (`fixtures/lambda-terraform-base-paths`).

**Where an API nothing maps is served** (P294): each of its routes also records
`meta.servedAt`, as the Serverless reader does - the gateway host of the region
of the `aws` provider the API is created with (`provider = aws.<alias>` names
an aliased one; a module uses its own provider block, else the one its call's
`providers = { aws = aws.west }` hands it, else the caller's, P298; a region no
file sets is any region), the id left open, once per stage: `$default` at the
root, any other stage under its name, a stage named by a root module's
`var.<name>` or `terraform.workspace` - directly, or through a `local` or a
child module's input written over either (P298) - open with the value it has
where nothing sets it, and a stage chosen elsewhere where none is read. A
stage the workspace names is open once with what it is in the `default`
workspace and once with what it is in each workspace a map it is looked up in
is keyed by (P304); only the default's is the stage where none is given, each
other one carrying the workspace that deploys to it (`chosenIn: "the workspace
production"`, said so in the note), and an API nothing maps lists them all
under `stages` (P308), as a mapping onto a custom domain does for a stage the
workspace names in it or in the stage it references (P316). A
quick-create HTTP API (`target`) is served at its `$default` stage, and an API
whose `disable_execute_api_endpoint` is `true` is served at none. A request
written out with the id is joined to it as a Serverless API's is
(`fixtures/gateway-served-everywhere`).

**Where a mapped API is served** (P298): the routes of an API mapped onto a
custom domain record `servedAt` at each domain (`host` the domain name, no
base, since the base path is already in front of every route) and at the API's
own address as above, unless it is turned off, with `under` naming the base
path that address does not write, so `https://<id>.execute-api.<region>.amazonaws.com/<stage>/submit`
asks the route drawn at `/orders/submit`. Of an API mapped at several base
paths, the routes of the first carry its own address
(`fixtures/gateway-served-at-deploy-choices`).

A mapping's domain the workspace names (P322, P328), in the mapping or in
the domain resource's own `domain_name`, is read per workspace: each name it
takes in the `default` workspace and in each workspace a map it is looked up
in is keyed by (another workspace's carrying `chosenIn`), a lookup's
fallback as any other workspace's; and where the workspace's own name is
written into it (`` "${terraform.workspace}.orders.example.com" ``), the
pattern every workspace's is, `**.orders.example.com`, with `chosenHost` the
default workspace's and `hostChosenBy: "the workspace"`. `**` is one label or
several, since Terraform takes a workspace's name with dots in it, so
`eu.prod.orders.example.com` matches it; the linker takes such a domain only
for a request with a route there, saying "at whatever host the workspace
names" (`fixtures/aliased-fields-workspace-domains-table-grants`,
`fixtures/alias-reads-keyed-fields-dotted-workspaces`).

**A shared API is joined across repositories.** A route that hangs from a
point of an API another repository owns — looked up through a parameter
(`data.aws_ssm_parameter.x.value`) or another state's output
(`data.terraform_remote_state.x.outputs.y`) — has the part of its path this
repository adds and the name of the point. The repository that writes that
point (an `aws_ssm_parameter` holding a resource's id, or an output of a root
module with a backend) publishes its path, and the linker joins the two by
name, the way a channel is joined, so the route has its full address:
`POST /v1/loans`. A route integrated with a function another repository deploys
is given that function's handler, joined on the deployed name. Nothing published
under that name, or two places for it, is a row and no join
(`fixtures/multi-repo-lambda`).

**What is evaluated, and what is not.** Variables (their defaults,
`terraform.tfvars`, `*.auto.tfvars`), locals, `path.module`, string templates,
references to other blocks and modules, and the functions that address things —
`format`, `lookup`, `merge`, `join`, `replace`, `file`, `templatefile`,
`jsonencode`, `jsondecode`, `try` and a few dozen more — are evaluated.
Anything else is unknown, never guessed at: a function name that does not
evaluate in full is an entry with no name (`${…}@<declaration>` in its id) and
a row saying what to set, never a name built from the parts that did. A
`count` or `for_each` over something the files settle is expanded; over
something they do not, it is one instance with its key unknown, and says so.
Nothing needs `terraform init` or state: only the checked-out files are read.
Configuration written as JSON (`*.tf.json`) is read into the same tree as the
native syntax, with a line on every block and argument: a string is a template
(`"${aws_lambda_function.x.arn}"` is the reference), a variable's `default` is
JSON as written, and `"//"` is a comment. A member is a block where the language
makes it one - `lifecycle`, `dynamic`, a backend - and an argument everywhere
else, which every reader accepts in place of a nested block
(`fixtures/lambda-terraform-json`).

**Environments.** Several `*.tfvars` files that give one name two values are
two environments, and the tool does not pick one:

```json
{ "name": "loans", "repo": "./loans", "type": "lambda", "infra": { "vars": ["infra/env/dev.tfvars"] } }
```

reads the deployment `dev` describes. Without `infra.vars`, a function whose
name depends on such a variable has no name and a `function-name-disputed` row
names the variable and the files.

**A module from elsewhere, described.** A local module (`source = "./modules/x"`)
is read with its inputs bound. One whose source is a registry or another
repository cannot be read, so what it declares is described, in the module's own
language, beside the broker and HTTP descriptions:

```jsonc
{
  "adapters": {
    "infra": {
      "modules": [
        {
          // the source as a call writes it; a pinned ?ref= is ignored, * matches anything
          "source": "git::https://git.example.com/platform/terraform-api-route.git",
          // defaults for inputs a call may leave out, as expressions
          "variables": { "authorization": "\"AWS_IAM\"" },
          // each resource it declares, by its address in the module,
          // each argument an expression over var.<input>
          "resources": {
            "aws_api_gateway_resource.this": {
              "rest_api_id": "var.rest_api_id",
              "parent_id": "var.parent_resource_id",
              "path_part": "var.path_part"
            },
            "aws_api_gateway_method.this": {
              "rest_api_id": "var.rest_api_id",
              "resource_id": "aws_api_gateway_resource.this.id",
              "http_method": "var.http_method",
              "authorization": "var.authorization"
            },
            "aws_api_gateway_integration.this": {
              "rest_api_id": "var.rest_api_id",
              "resource_id": "aws_api_gateway_resource.this.id",
              "http_method": "var.http_method",
              "uri": "var.lambda_invoke_arn"
            }
          },
          // which output is which attribute, for a caller that hands one on
          "outputs": { "resource_id": "aws_api_gateway_resource.this.id" }
        }
      ]
    }
  }
}
```

A string is an expression, so a literal is written with its quotes
(`"\"AWS_PROXY\""`); a number, `true`, `false` and `null` are themselves. A
resource may repeat with `count` or `for_each` and use `each` like any other, and
a description is read by exactly the code that reads a module whose source is
present. `terraform-aws-modules/lambda/aws`,
`terraform-aws-modules/apigateway-v2/aws` and
`terraform-aws-modules/step-functions/aws` ship described; a description with the
same source in the configuration is tried first. A remote module nothing
describes is one `infra-module-undescribed` row naming the module, its source
and the inputs it was given — at `info` unless one of those inputs looks like a
handler, a function or a route (`fixtures/lambda-terraform-modules`).

Terraform is one reader of the interface the adapter is written against; the
Serverless Framework, the CDK, SAM and plain CloudFormation are four more
(below), each into the same shape. SST and Architect are named when a repository is written for one
(`deployment-unread`), and read by none.

### Subscribers declared in Terraform

The publishing half of an AWS channel is a call in a handler; the receiving half
is in Terraform, and is read from there, onto the channel the publisher names in
the grammar above. The two meet on one node, across repositories, by name.

| Declared as | Read as |
|---|---|
| `aws_cloudwatch_event_rule` with an `event_pattern` (`jsonencode`, heredoc or a string), and each of its `aws_cloudwatch_event_target`s | a consumer of every `eventbridge/<bus>/<source>/<detail type>` the pattern selects, reaching the target |
| a rule with a `schedule_expression`, and `aws_scheduler_schedule` | a `cron` entry on its target, the entry keyed by the rule's or the schedule's name |
| `aws_lambda_event_source_mapping` from a queue | a consumer of `sqs/<queue>` reaching the function |
| the same from a DynamoDB table's stream or a Kinesis stream | an `event` entry, `dynamodb/<table>` or `kinesis/<stream>`, on the function, and a consumer of the channel of that name that `triggers` it: a write in code onto the table or the stream reaches the function through it; `filter_criteria` is on the edge and one `stream-filter-not-matched` row at `info` |
| `aws_dynamodb_table` with `stream_enabled = true` or a `stream_view_type`, and `aws_kinesis_stream` | the channel `dynamodb/<table>` or `kinesis/<stream>`, declared: a table write lands only on a declared one |
| `aws_sns_topic_subscription` with protocol `lambda` or `sqs` | a consumer of `sns/<topic>` reaching the function or the queue; any other protocol is read and not followed (`info`) |
| `redrive_policy` on `aws_sqs_queue`, and `aws_sqs_queue_redrive_policy` | a `triggers` edge from the queue to a publisher onto its dead-letter queue — not a reader, so a queue nothing reads is still one `dead` reports |
| `aws_lambda_function_event_invoke_config` with `destination_config` | a `triggers` edge from the function's `invoke` entry, `meta.when: "success"` or `"failure"`, to the destination function's entry or a publisher onto its queue, topic or bus; a destination function another service deploys, named by its ARN or name, is joined by the linker by the same `triggers` edge with the same `meta.when`; a result put on a bus is the event `eventbridge/<bus>/lambda/Lambda Function Invocation Result - Success` (or `- Failure`), which rules take by name; a configuration of a function this deployment does not create draws a `result` consumer in this service, `meta.resultOf: "invoke:<name>"`, which the linker joins from that function's `invoke` entry in whichever service declares it by a `triggers` edge with `meta.when`, or a `reference-not-found` row where none does (`fixtures/lambda-terraform-destinations`) |
| `destination_config.on_failure` on `aws_lambda_event_source_mapping` | the same, `when: "failure"`, from where the mapping's batches come in: the stream's `event` entry, or the queue's consumer |
| `aws_pipes_pipe` | a consumer of its source reaching its target; a bus target with `eventbridge_event_bus_parameters` publishes exactly that event |
| `aws_s3_bucket_notification`: each `lambda_function`, `queue` and `topic` block, with its `events`, `filter_prefix` and `filter_suffix` | a consumer of `s3/<bucket>` taking those events and keys, reaching the function, or a publisher onto `sqs/` or `sns/`; a block the files do not settle - a `dynamic` block over what is known only once deployed - is `bucket-notification-unread` |
| the same written as a list of objects: the JSON form (`.tf.json`), and `terraform-aws-modules/s3-bucket/aws//modules/notification`, whose `lambda_notifications`, `sqs_notifications` and `sns_notifications` are keyed by id and whose `eventbridge` is read as below | the same consumers |
| a bucket that keeps versions: `aws_s3_bucket_versioning` with `status` `Enabled` or `Suspended`, the bucket's older `versioning { enabled = true }`, or `terraform-aws-modules/s3-bucket/aws` with its `versioning` input set (`{ enabled = true }`, `{ status = "Enabled" }`, or `enabled = false`, which the module turns into `Suspended`) | each notification of it takes a `DeleteObject` or `DeleteObjects` that names no `VersionId` as `s3:ObjectRemoved:DeleteMarkerCreated`, the marker it leaves, and not as `s3:ObjectRemoved:Delete`; a delete that names a version, read or not, is `s3:ObjectRemoved:Delete` alone |
| the same with `eventbridge = true` | a consumer of `s3/<bucket>` per family of events a write fires, publishing onto `eventbridge/default/aws.s3/Object Created` and `.../Object Deleted`, where the default bus's rules take them as any event |
| an API Gateway integration with SQS (`arn:aws:apigateway:<region>:sqs:path/<account>/<queue>`, `sqs:action/SendMessage`), SNS (`sns:action/Publish`) or EventBridge (`events:action/PutEvents`, the HTTP API subtypes `SQS-SendMessage` and `EventBridge-PutEvents`) | the route is the way in and a publisher onto that channel: no function runs |

**A target** is reached by what it is. A function this deployment creates is
reached through its own `invoke` entry; a schedule or a stream runs it as an
entry onto its handler, the way a route in front of it does. A function or a
workflow deployed elsewhere is a reference by its deployed name, joined to the
one entry in any service that answers to it (`reference-not-found` where none
does). A queue, a topic or a bus is a publisher of its own onto that channel; a
rule that puts the events it takes on another bus forwards each under the same
source and detail type, where that bus's rules see them. A rule that names its
events exactly forwards those; one that takes them by a pattern forwards
whichever channels the pattern matches across the project, each put on the other
bus by the linker with the match's confidence and `forwardedFrom` on the edge, and
a rule on that bus matches them in turn (`fixtures/lambda-terraform-bus-forward`).
A table or a stream joins the same way: a handler's write onto `dynamodb/<table>`
reaches the mapping from the table's stream, which triggers the `event` entry
on the function it runs, so `flow` and `impact` follow Lambda A → table → stream
→ Lambda B, across repositories when the writer and the table are in two
(`fixtures/lambda-terraform-table-stream`). A declared stream something reads
and nothing configured writes is one `stream-no-writer` row at `info`. Each is named by a reference to what the
configuration declares or looks up, by an ARN or URL written out, or by a
template whose name part is written out — `"arn:aws:lambda:${var.region}:${local.account}:function:library-notify"`
names its function even though neither the region nor the account is known. A
queue, a topic or a bucket the block gives no name (or only a `name_prefix`) is
named by its address, `sqs/${…}@aws_sqs_queue.inbox`, because the provider
names it when it is created: what the configuration points at it by joins it,
`static`, and nothing outside can (`deployed-name-generated`, a note; P246).

**Matching an event to a rule.** A pattern is a filter, not a name. Where it
names `source` and `detail-type` exactly, every combination is a channel, and
the join is `static`. Anything else — `prefix`, `suffix`, `anything-but`,
`exists`, `wildcard`, `equals-ignore-case`, or a field the pattern leaves out —
is matched as written against every channel the project publishes, and the join
is `heuristic`, with the reason on the edge, which `--format json` shows:

```json
"edge": {
  "type": "consumes",
  "confidence": "heuristic",
  "because": ["source \"library.loans\" matches prefix \"library.\""],
  "notMatchedOn": ["detail"]
}
```

A filter on `detail`, on any other field, or a subscription's `filter_policy` and
a mapping's `filter_criteria`, is recorded (`notMatchedOn`) and not matched on.
An unnamed bus is `default` on both sides. A pattern that selects nothing any
configured service publishes is one `subscription-matches-nothing` row at `info`:
a rule for events from outside — another account, a partner, the platform — is a
way in with no producer, not a fault. So is a rule that names its events exactly
and has no publisher here: its channel is drawn with a consumer and no producer,
and `dead --kind channels` lists it.

**Values a function is deployed with.** Every variable of a function's
`environment` block is kept on its `invoke` entry, as written, as text where the
files settle it, and as the deployed thing it names (`aws_sqs_queue.returns.url`
names the queue `library-returns` though its URL is not known until the queue
exists). The linker asks, per function, which code that function's handler
reaches, and completes every address waiting on the environment from that
function's values: two functions that run one helper and set its queue
differently send to two queues, each edge saying for which function. A function
that runs the code and does not set the variable is an `environment-not-set` row
naming both; a value two variable files set differently is an
`environment-value-unread` row naming the files, and `services[].infra.vars`
chooses. Every settings key a function sets says where its value comes from on
the `reads_config` edge that reads it (`setBy`).

A variable no function that runs the code is deployed with, and that the code
writes no default for, is read from the files at the top of the repository, the
same ones and under the same rules as a base address: written once, the same
way everywhere, it completes the address, the edge is `heuristic` with
`fromFiles` naming the file, and an `environment-from-files` row at level `info`
stands where `environment-not-set` would have. A producer no deployed function
runs at all is completed from the value every function of its repository is
deployed with, where they all are given one (SAM's `Globals`), `heuristic` with
`meta.everyFunction` (P299), and otherwise the same way, from the files alone.

**A default the code writes beside the variable** —
`process.env.RETURNS_QUEUE_URL ?? '<url>'`, `|| DEFAULT_TOPIC` with a `const`,
`const { BUS = 'library' } = process.env` — is where the code sends from a
function deployed without the variable. The address still waits on the
deployment, and the deployment's value wins where it is set; a function that
does not set it sends to the default, read through the same URL and ARN forms,
instead of being an `environment-not-set` row. The edge's `defaults` names the
variables the code's default stood in for, beside the `variables` the
deployment set. A value the deployment sets and the files do not settle is
still a row: the default is not what runs there. A default that is not one
name — an empty string, a pattern, or one behind a second variable — is not
taken (`fixtures/sqs-environment-fallback`).

`terraform-aws-modules/eventbridge/aws`, `terraform-aws-modules/sqs/aws`,
`terraform-aws-modules/sns/aws`, `terraform-aws-modules/s3-bucket/aws` (its bucket and versioning) and
`terraform-aws-modules/s3-bucket/aws//modules/notification` ship described, beside the function and route
modules (`fixtures/eventbridge-terraform`, `fixtures/sqs-sns-terraform`,
`fixtures/multi-repo-events`).

### Deployment settings that contradict the code

A deployment and the code it runs are read side by side (P389), and where the
settings of one contradict the other the build writes a finding, ranked and
listed by `findings` like any other. Only values the files settle are compared:
a value written, or the default of the format that writes it (a function runs
3 seconds where nothing is written, 6 under the Serverless Framework; a queue
hides a message for 30). A check that needs a value the files do not settle, a
queue or a function declared outside the repository's deployments, or a handler
that is not read is not made, and one `deployment-setting-unread` note on the
mapping lists each check left and why. Terraform, the Serverless Framework, SAM,
CloudFormation and the CDK are read alike; a disabled mapping is not checked.

| Finding | When |
|---|---|
| `batch-failures-unreported` | a mapping from a queue says `ReportBatchItemFailures`, and its handler never returns `batchItemFailures`: nothing the handler runs (its own code and the repository's code it calls, three calls deep) names the field or a batch helper (`@aws-lambda-powertools/batch`, `@middy/sqs-partial-batch-failure`), and every value it returns is one the read holds. The platform takes such an answer as a batch that succeeded, so a failed message is deleted |
| `batch-failures-ignored` | the handler returns `batchItemFailures`, or uses such a helper, and the mapping does not say `ReportBatchItemFailures`: the list is ignored |
| `queue-visibility-short` | the queue hides a message for less than six times the function's timeout plus the mapping's batch window, as the platform recommends; under the timeout itself it says the platform refuses the mapping |
| `queue-redrive-missing` | a queue a function reads has no redrive policy, written on it or as a policy of its own; said once per queue, on its declaration |
| `queue-receives-few` | its redrive policy hands a message on after fewer than 5 receives |
| `workflow-task-untimed` | a task waiting on an activity, a `.sync` job or a task token (`.waitForTaskToken`) has no `TimeoutSeconds` (or `TimeoutSecondsPath`), and the state machine has none |
| `workflow-callback-no-heartbeat` (info) | a task waiting on a task token has no `HeartbeatSeconds` |
| `workflow-function-unretried` | a task invoking a function (the integration or the function's ARN) retries none of `Lambda.ServiceException`, `Lambda.AWSLambdaException`, `Lambda.SdkClientException`, `Lambda.ClientExecutionTimeoutException`, `Lambda.TooManyRequestsException`, `States.ALL` or `States.TaskFailed`; at `info` where a `Catch` takes them |

A handler that returns what a package outside the repository returns (a batch
helper of its own, say) is not judged: the note says so. The state machine
checks read the definition alone, so they hold for a definition file read on
its own as well as one a deployment hands over (`fixtures/deployment-settings-terraform`).

### Functions declared with the Serverless Framework

A `serverless.yml`, `serverless.yaml`, `serverless.json`, `serverless.ts` or
`serverless.js` is read into exactly what the Terraform reader gives for the
same deployment: the functions, the routes, the subscribers, the streams and
the workflows, which the same adapter draws and the same linker joins (P57). A
repository may hold one service at its top or one per directory below it
(`services/orders/serverless.yml`); each is read, its handlers relative to its
own directory. `init` and `link` propose the `lambda` type for such a
repository. Nothing is run: no `serverless print`, no plugin, no account.

**Variables are resolved where the files settle them**, innermost first:
`${self:...}`, `${sls:stage}`, `${opt:<name>}` from `services[].infra.options`
or its fallback, `${env:NAME}` from `.env` and `.env.<stage>` where the service
loads them (`useDotenv`, or version 4), `${file(./x.yml):a.b}`,
`${param:name}` from `params.<stage>` then `params.default`, `${aws:region}` and
`${strToBool(...)}`. The stage is the option, else `provider.stage`, else the
framework's own `dev`; the region likewise, else `us-east-1`. A value read from
the deployed account - `${ssm:...}`, `${s3:...}`, `${aws:accountId}` - is
never read; a name that holds one is not a name, and the row names the
variable. `${cf:<stack>.<output>}` is another stack's output, joined where that
stack is read (see "Values shared between deployments"). An ARN whose account is unread still names its
resource.

```json
{ "name": "orders", "repo": "./orders", "type": "lambda", "infra": { "options": { "stage": "prod" } } }
```

**Functions** are named `name`, or `<service>-<stage>-<key>` as the framework
names them; `provider.environment` and the function's own `environment` are
its values, each a `!Ref` or `!GetAtt` naming the resource it is. A
`package.artifact` leaves the directory unread, and the handler is searched for
by name, `heuristic`, as for a zip Terraform does not build.

| Written as | Read as |
|---|---|
| `http: POST orders`, `http: { method, path, authorizer, private }` | a route of the REST API `provider.apiName`, or `<stage>-<service>` |
| `httpApi: 'GET /orders'`, `httpApi: '*'` | a route of the HTTP API `provider.httpApi.name`, or `<stage>-<service>`; `*` is `ALL /{proxy+}` |
| `url: true` | the function URL, `ALL /*` |
| `websocket: $connect`, `websocket: { route }` | a way in of `provider.websocketsApiName`, or `<stage>-<service>-websockets` |
| `sqs`, `stream` | a mapping from the queue, the table's stream or the Kinesis stream the ARN, `!GetAtt` or `!Ref` names; `filterPatterns` recorded, not matched |
| `sns: <name>`, `sns: { arn, topicName, filterPolicy }` | a subscription; a name that is not an ARN is a topic the framework creates |
| `schedule: rate(...)`, `schedule: { rate: [...], name }` | a schedule per expression, its entry keyed by `name` |
| `eventBridge: { eventBus, pattern }`, `cloudwatchEvent` | a rule on the bus, the default one where none is named |
| `s3: <bucket>`, `s3: { bucket, event, rules }` | a notification of the bucket, its prefix and suffix |
| `cognitoUserPool: { pool, trigger }` | `cognito/<pool>/<trigger>`, the trigger spelled as Terraform spells it |
| `destinations: { onSuccess, onFailure }` | what a run ends in, onto a function by its key, a queue, a topic or a bus |
| any other event: `alb`, `iot`, `kafka`, ... | an `invoker-not-read` row at `info` |

`resources.Resources` is read as CloudFormation: queues and their
`RedrivePolicy`, topics and subscriptions, tables and their
`StreamSpecification`, Kinesis streams, buses, rules and their `Targets`,
buckets and their `NotificationConfiguration`, mappings and state machines.
`Ref`, `Fn::GetAtt`, `Fn::Sub` and `Fn::Join` are followed to what they name,
the framework's own logical ids (`PlaceDashorderLambdaFunction`) included;
`Fn::ImportValue` is another stack's output, joined where that stack is read. **A resource with no physical
name** is named by its declaration - `sqs/${…}@resources.Resources.NoticesQueue`
- because CloudFormation names it when the stack is created: everything in the
service that points at it spells it that way and joins, `static`, and nothing
outside can (`deployed-name-generated`, a note).

**An API Gateway address written out** in a function's `environment` -
`https://<id>.execute-api.<region>.amazonaws.com/<stage>/<path>`, its id a value
written down after the first deployment - is the service's own REST API where
the region is the provider's and the stage the one it is deployed to, and its
HTTP API where no stage is written; a request rooted at it asks for `<path>` on
it, joined `heuristic` with a `base-url-from-files` note, because an address of
another API of the same region and stage would read the same (P268). An address
of API Gateway or of a function URL is never read as a queue.

**Where each API is served** (P284): every route of the service's own REST API
records it (`meta.servedAt`) - `*.execute-api.<region>.amazonaws.com`, the id
left open, under its stage - and every route of its HTTP API the same host with
no stage. The stage the file gives - written out (`stage: prod`), left to the
command line (`${opt:stage, 'prod'}`), or none written - is the one deployed
to where nothing chooses (`chosenDefault`), and any stage the service may be
run with, since `--stage` overrides it; only the configuration's
`infra.options` settles it (P294). The region likewise (P298): the one the
file gives - written out, `${opt:region, 'eu-central-1'}`, or the framework's
`us-east-1` - is deployed to where nothing chooses (`chosenHost`, the gateway
host of that region beside a `host` of any region), and any region the service
may be run with, since `--region` overrides it; `infra.options.region` settles
it. A region the files do not settle is any region. SAM and CloudFormation templates, CDK apps and Terraform record the
same for the APIs they create (P294): see each reader. A request written
anywhere in the project - a browser's or another service's - to an address
with an id no file holds is joined to the one API served at its host and
stage, asking for the path after the stage, `heuristic` (`meta.via:
'served-at'` on a browser's edge, `'servedAt'` on a service's) with a
`base-url-from-files` note; of several, an API with a route for the request is
asked before one without, a stage the deployment fixes before one it leaves
open, and of those one deployed to by default at the stage the address writes
before the rest - and of regions left open, one deployed to by default at the
host the address writes, an API reached at another region taken only where it
has a route for the request (P298); several still left are an
`ambiguous-route-target` row naming them. A host the configuration places (`services[].hosts`) is the
configuration's answer first.

The `serverless-step-functions` plugin's `stepFunctions.stateMachines` are
workflows: the definition is the file's own value, each state drawn at its
line, and `Fn::GetAtt` of a function by its key or its logical id fills the
step that invokes it. Their `schedule` and `eventBridge` events start them; an
`http` event is a `route-target-unread` row, as a route onto a workflow is in
Terraform. Another plugin's section that declares functions or queues
(`constructs`) is a `deployment-plugin-unread` row (`fixtures/serverless-orders`,
`fixtures/serverless-shapes`).

### Functions declared in an AWS CDK app

A CDK app in TypeScript is read the way it runs, without running it: from the
entry its `cdk.json` names (`npx ts-node bin/app.ts`), statement by statement,
with `this` the construct being built, each construct of the app's own made
with what it is handed, helpers called with their arguments, constants and
imports followed across files, `for ... of`, `.forEach` and `.map` over a list
the files settle taken once per element, and an `if` the files settle decided
(P57). `aws-cdk-lib` need not be installed: what a construct is comes from the
module it is imported from - `aws-cdk-lib/aws-lambda`, `{ aws_lambda as
lambda } from 'aws-cdk-lib'`, version 1's `@aws-cdk/aws-lambda`, the `-alpha`
modules. `cdk.json`'s `context` answers `tryGetContext`, under
`services[].infra.options` (what `--context stage=prod` would be). Every
construct's address is its path in the tree (`OrdersStack/Api/Rest`), and a
construct a helper of the same file makes is placed at the helper's call.

| Written as | Read as |
|---|---|
| `new lambda.Function(...)` | a function: `functionName`, the handler in the directory `Code.fromAsset` names (compiled output mapped back to its source), `runtime`, `environment` and `addEnvironment` |
| `new NodejsFunction(...)` | its `entry` and `handler`, or the construct's default, `<file>.<id>.ts` beside the file that makes it |
| `Function.fromFunctionName`, `Queue.fromQueueArn`, ... | a construct named, joined wherever it is deployed |
| `RestApi`, `LambdaRestApi` | routes by the resource tree, `root.addResource(...).addMethod(verb, new LambdaIntegration(fn))`, `addProxy`, `proxy: true`; the API named `restApiName`, else its id, as the CDK names it; `authorizer` and `authorizationType` as guards |
| `HttpApi.addRoutes`, `new HttpRoute`, `WebSocketApi` | HTTP routes, and socket routes from `connectRouteOptions`, `disconnectRouteOptions`, `defaultRouteOptions` and `addRoute` |
| `fn.addFunctionUrl()`, `new FunctionUrl` | the function URL |
| `addEventSource(new SqsEventSource(q))`, `SnsEventSource`, `DynamoEventSource`, `KinesisEventSource`, `S3EventSource`, `new EventSourceMapping` | mappings, subscriptions and notifications onto the function |
| `topic.addSubscription(new LambdaSubscription(fn))`, `SqsSubscription` | subscriptions |
| `new events.Rule({ eventPattern, schedule, targets })`, `addTarget` | rules, the pattern's `detailType` as `detail-type` and `Match.prefix(...)` as a content filter; `Schedule.cron({ hour: '2' })` is `cron(* 2 * * ? *)` as the CDK writes it, and one naming both `day` and `weekDay` is left unread, as the CDK refuses it (P348) |
| `new scheduler.Schedule({ schedule, target })` | a schedule onto its target |
| `deadLetterQueue: { queue }` | a redrive |
| `bucket.addEventNotification(...)`, `eventBridgeEnabled` | notifications, and the bucket's events on the default bus |
| `Table({ stream })`, `TableV2({ dynamoStream })`, `kinesis.Stream` | streams a write in code publishes onto |
| `UserPool({ lambdaTriggers })`, `addTrigger` | `cognito/<pool>/<trigger>` |
| `onSuccess`, `onFailure` | what a run ends in |
| `new sfn.StateMachine({ definitionBody })` | a workflow: a chain of `Pass`, `Wait`, `Choice`, `Parallel`, `Map`, `Succeed`, `Fail` and the tasks (`LambdaInvoke`, `SqsSendMessage`, `SnsPublish`, `EventBridgePutEvents`, `StepFunctionsStartExecution`, `Dynamo*`, `CallAwsService`) written out as the States Language the CDK synthesises; `DefinitionBody.fromFile` with `definitionSubstitutions`; `fromString` |

**Where each API is served** (P294): every route of an API the app creates
records `meta.servedAt`, as a Serverless API's routes do - the gateway host of
the `env.region` of the nearest stack or stage it is made in, any region where
none is written, the id left open - once per stage: a REST API's
`deployOptions.stageName` (`prod` where none is written; none with `deploy:
false`) and every `apigateway.Stage` of its deployments; an HTTP API's default
stage at the root (unless `createDefaultStage: false`) and every stage
`addStage` or `new HttpStage` gives it; a stage the app does not settle, or none
at all, is any stage. A stage or a region the app takes from its context
(`this.node.tryGetContext('stage') ?? 'beta'`, in a name, a prop handed to a
stack, or the record written; handed to a function or a class of the app as an
argument, defaulted by a parameter, kept in a field or destructured out of a
record, P304) is any one `cdk deploy -c` names, the one it
reads where nothing does kept as its default (`chosenDefault`, `chosenHost`);
a key `services[].infra.options` sets is that one (P298). A context value no
file sets, handed to what is not the app's own - a library's call or
construct, Node's `path` - or written in a function's `environment`, is a
value chosen when the app is synthesized rather than nothing: unread with
the reason `context`, saying `-c <key>=...` gives it or it is left out
(P332). So is one written at any depth in a record handed to a library
construct, a queue's `queueName` (P336), while a stage's name and a stack's
region keep the reading above; a bus's `grantPutEventsTo` handed such a
value as its statement id is an unread grant saying it is written where `-c`
gives an id and dropped where none is
(`fixtures/assigned-fields-either-class-unset-context`,
`fixtures/untyped-callers-framework-held-outside-writes`).

**A construct with no name of its own** - a queue with no `queueName`, a
function with no `functionName` - is named by its path,
`sqs/${…}@OrdersStack.Inbox`: the function that sends to it through
`environment: { INBOX_URL: inbox.queueUrl }`, the mapping that reads it and the
step that sends to it all spell it that way and join, `static`
(`deployed-name-generated`, a note). **What the files do not settle is a row**:
a construct per element of a list read at run time is read once
(`construct-repeated-unread`; a function's is `function-repeated-unread`); one
under a condition the files do not settle is read and what reaches it drawn
`heuristic` (`construct-conditional`); a stack the app declares and never makes
is `construct-unreached`; a token the deployment fills in - `Aws.ACCOUNT_ID`,
`Fn.importValue`, a parameter looked up - is unread where a value needs it; a
construct of a module nothing reads that is handed a function is
`invoker-not-read`; and a `cdk.json` whose app is not a TypeScript file of the
repository is `deployment-app-unread`, with every stack read on its own and what
it is handed unread (`fixtures/cdk-orders`, `fixtures/cdk-shapes`).

**What a function is granted, through the principals it acts as.** Beside its
own role, a function carries the grants of the role it is handed (`role:
orderRole`): what is granted to the role, the statements added to it
(`addToPolicy`, `addToPrincipalPolicy`, `Grant.addToPrincipal`), its
`inlinePolicies` and every `Policy` attached to it (P289). Its managed
policies (`managedPolicies`, `addManagedPolicy`, a `ManagedPolicy` attached)
count too - one the app creates by its statements, an AWS managed one by what
it allows, one looked up by name a grant left open naming it - and so do an
IAM user whose access key the function is deployed with (in its environment,
or in a secret it names) and every group that user is in; a grant to a
`CompositePrincipal` is a grant to each of its members (P299). A secret's
`SecretValue.unsafePlainText(...)` or `plainText(...)` is the value it wraps,
so a key kept that way is followed (P306). A role the app imports
(`Role.fromRoleArn`, `fromRoleName`) leaves every kind open, by a row naming
it, since what the account attaches to it is not in the app; what the app
attaches to it is read as for any role, unless it is imported `mutable:
false`, which takes nothing (P306). A grant of a queue, a topic, a bucket or a
function the app creates to such a role is still read where the CDK writes it
into the resource's own policy instead - the role's ARN writing out an account
other than the one the resource's stack writes, or the stack writing none
(`by` saying `grantSendMessages, on the queue's own policy`) - and not where
the stack is in the role's account, where its account is read only when the
app runs (`process.env.CDK_DEFAULT_ACCOUNT`), or where the role's ARN writes
no account (P316; `fixtures/cdk-imported-role-grants`,
`fixtures/shared-queues-and-resource-grants`).

Which grants go into a resource's own policy depends on the CDK's version,
and is read as of its source (P322). A grant of a stream, a table or a bus to
a role that takes nothing is written on the resource where the `aws-cdk-lib`
the repository uses does so: a stream's from 2.180.0; a table's from 2.144.0
where the table is made with a `resourcePolicy`, and from 2.222.0 for any
table; a bus's `grantPutEventsTo` from 2.186.0, with a statement id, under
the `@aws-cdk/aws-events:requireEventBusPolicySid` flag set in `cdk.json`'s
context or `services[].infra.options`, and only to a role imported with `addGrantsToResources: true` -
whatever its account: a bus's grant to a role of another account that does
not ask for it is dropped, as is any other grant of a bus to a role that
takes nothing. The version is the `aws-cdk-lib` installed under
`node_modules`, else the one the nearest lockfile pins (`package-lock.json`,
`npm-shrinkwrap.json`, `pnpm-lock.yaml` or `yarn.lock`), else the range a
`package.json` asks for (`@aws-cdk/core`'s for version 1), each looked for
from the app's directory up to the service's repository, and on to the
outermost workspace that declares it a member, whose root lockfile a member
is installed with (P348); several pinned versions, or a range, settle it only
where every version they allow gives the same answer, and where they do not,
or nothing pins it, the grant is unread, saying why. A role imported
`mutable: false` with `addGrantsToResources:
true` asks for its grants on resources, so a grant to it of a queue, a topic,
a bucket or a function goes on the resource's policy in its own account too;
a role imported by an ARN naming another account than the one its stack
writes takes nothing itself, its grants going on the resources (where the
stack writes no account, or reads it only when the app runs, the role takes
what the app attaches to it, as a mutable import does). The statement id a bus's
grant is handed decides it as the CDK does (P328): `undefined` or `null` drops
the grant, an import or a token is an id, and a value the files do not read
is an unread grant saying the bus's policy takes the grant only with an id
(`fixtures/aliased-fields-workspace-domains-table-grants`,
`fixtures/alias-reads-keyed-fields-dotted-workspaces`).

### Functions declared in an AWS SAM template

A template written for the `AWS::Serverless-2016-10-31` transform - a
`template.yaml`, the one `samconfig.toml`'s `template_file` names, or any YAML
or JSON file of the repository that is a template naming the transform (see
"which files are templates" below) - is read into what the Terraform reader
gives for the same deployment (P246). Nothing is run: no `sam build`, no
transform, no account; `.aws-sam` is the CLI's own output and is not read.
`init` and `link` propose the `lambda` type.

**What a template is deployed with** is read from the `samconfig.toml` (or
`samconfig.yaml`) that deploys it - the one beside a `template.yaml`, or the
one in its directory or above whose `template_file` names it: the stack's `stack_name` and `region`, and each
parameter's value from `parameter_overrides`, `deploy` over `global`, in the
environment `services[].infra.options.config_env` names, else `default`. Any
other option is a parameter's value (`--parameter-overrides` written down), and
`stack_name` and `region` override the file's:

```json
{ "name": "library", "repo": "./library", "type": "lambda", "infra": { "options": { "config_env": "prod", "Owner": "desk" } } }
```

A parameter takes that value, else its `Default`; one with neither is unread,
and every name or value built from it says which parameter it waits on. Then,
before anything is read: `Conditions` are decided (`Fn::Equals`, `Fn::And`,
`Fn::Or`, `Fn::Not`, the pseudo parameters `samconfig` settles), `Fn::If` takes
its branch, `Fn::FindInMap`, `Fn::Select`, `Fn::Split` and `Fn::Join` of text
are worked out, `!Ref AWS::NoValue` removes its property, `Fn::ForEach` (the
language extensions) is written out once per element, and `Globals` is merged
under each function, API and state machine as the transform merges it. A
resource whose condition is settled false is not read; one under a condition
nothing settles is read, and what reaches it is drawn `heuristic`
(`construct-conditional`, a note).

**A name a parameter gives that has no value** - no `Default`, nothing in
`samconfig.toml`, a parameter file or the options - is the same value
wherever the parameter is written whole, so a function, a queue, a topic, a
bus, a table or a stream named `!Ref <Parameter>` is named by the parameter's declaration,
`kinesis/${…}@Parameters.ChangeStreamName`, and a function deployed with
`!Ref <Parameter>` in its environment is handed that resource: the code that
sends to it and the mapping that reads it join, and nothing outside the
deployment can (`deployed-name-from-parameter`, a note; P268). A part of the
value - `Fn::Select` of `Fn::Split` of it - is not the parameter. An
`AWS::Kinesis::StreamConsumer` is the stream its `StreamARN` names, so a
`Kinesis` event on its `ConsumerARN` reads that stream. A service file's
`${param:<name>}` the files give no value, written whole, is the same value
the same way, named `${…}@params.<name>` (P272).

**An address of the template's own API** a function is deployed with -
`!Sub https://${Api}.execute-api.${AWS::Region}.amazonaws.com/${Stage}/orders`,
an HTTP API's `!GetAtt Api.ApiEndpoint` - is that API, and a request rooted at
it joins the route after the stage (P272). The reference says which API it is,
so the join is as sure as the deployment, where an address written out with an
id is taken by its region and stage, `heuristic`; an address at another stage,
or the API's id alone, is not an address of it.

**Functions** - `AWS::Serverless::Function` and a plain `AWS::Lambda::Function`
- are named `FunctionName`, or by their declaration where the platform names
them (`invoke:${…}@Resources.LendFunction`, `deployed-name-generated`). The
handler is the module `Handler` names in the directory `CodeUri` names (or
`Code`, a local directory); built with esbuild (`Metadata.BuildMethod`), the
entry point whose name the handler's module has is the source. An image, inline
code and a runtime other than Node.js are rows.

| Written as | Read as |
|---|---|
| `Api`, `HttpApi` events | a route of the API `RestApiId` / `ApiId` points at, named `Name`; with none, the API the transform makes, named after the stack; `Auth.Authorizer`, `Auth.ApiKeyRequired` and the API's `DefaultAuthorizer` as guards; an `HttpApi` event with no path is `ALL /{proxy+}` |
| `FunctionUrlConfig`, `AWS::Lambda::Url` | the function URL, `ALL /*`; `!GetAtt <Function>Url.FunctionUrl` handed to code names it, so a `fetch` of it joins the function (P54) |
| `SQS`, `DynamoDB`, `Kinesis` events | a mapping from the queue, the table's stream or the stream; `FilterCriteria` recorded, not matched; `DestinationConfig.OnFailure` where its batches go |
| `SNS` | a subscription; `SqsSubscription` recorded |
| `S3` | a notification of a bucket of the template, its `Filter` rules |
| `Schedule`, `ScheduleV2`, `AWS::Scheduler::Schedule` | a schedule, its entry keyed by `Name` |
| `EventBridgeRule`, `CloudWatchEvent` | a rule on `EventBusName`, the default bus where none is named |
| `Cognito`, a user pool's `LambdaConfig` | `cognito/<pool>/<trigger>` |
| `IoTRule` | `iot/<topic filter>`, as Terraform spells it |
| `EventInvokeConfig`, `DeadLetterQueue`, `AWS::Lambda::EventInvokeConfig` | what a run ends in |
| any other event: `CloudWatchLogs`, `MSK`, `MQ`, ... | an `invoker-not-read` row at `info` |

**APIs written on their own** are read too: the OpenAPI body of an
`AWS::Serverless::Api` or `HttpApi` - in place, through `AWS::Include`, or a
`DefinitionUri` file of the repository - each path whose integration URI holds
the ARN of a function of the template; an HTTP or WebSocket API written as
`AWS::ApiGatewayV2` routes and integrations, or made in one resource with
`Target` (the `$default` route, or the `RouteKey` it names, onto that function,
P248); and a REST API written as `AWS::ApiGateway` resources and methods, its
path built up from `ParentId`, `AuthorizationType` and `ApiKeyRequired` its
guards.

**Where each API is served** (P294): every route of an API the template
creates records `meta.servedAt`, as a Serverless API's routes do - the gateway
host of the samconfig's or the parent's region, any region where none is
given, the id left open - once per stage: the transform's `StageName` (`Prod`
for the REST API it makes, the root of `$default` for its HTTP API, unless
`Globals` names one), every `AWS::ApiGateway::Stage`, `Deployment` or
`AWS::ApiGatewayV2::Stage` of an API written as resources, `$default` for a
quick-create API, and a stage chosen elsewhere where none is read. A stage
named by a parameter (`!Ref Stage`, `${Stage}` in a `!Sub`) is open, with the
value the files give it where nothing overrides it, since `sam deploy
--parameter-overrides` may - a nested template's parameter too where its parent
hands it down from a parameter of its own the parent's deployment may override
(`Parameters: { Stage: !Ref Stage }`, P298); a parameter `services[].infra.options` sets is that
stage.

**State machines** (`AWS::Serverless::StateMachine`) are workflows: a
`Definition` written in place, each state drawn at its line, or a
`DefinitionUri` file read as Terraform reads a rendered template, every
`${...}` answered from `DefinitionSubstitutions`; a step naming a function with
`!GetAtt` or through a substitution invokes it. Their `Schedule`, `ScheduleV2`,
`EventBridgeRule` and `CloudWatchEvent` events start them; an `Api` event is a
`route-target-unread` row. Everything else is read as CloudFormation, by the
same table the Serverless Framework's `resources.Resources` is read through.

**A nested application** (`AWS::Serverless::Application`, or
`AWS::CloudFormation::Stack`) whose `Location` is a template of the repository
is read in place, under the parameters handed to it - a queue's `!Ref` handed
down is the queue - its addresses under the application's logical id
(`Notices.Resources.SenderFunction`), and `!GetAtt Notices.Outputs.X` is what
its output names. One published elsewhere is `nested-deployment-unread`. A
layer is a `layer-not-followed` note, a macro the template names in
`Transform` other than the language extensions is `deployment-plugin-unread`,
and a loop over a collection nothing settles is `construct-repeated-unread`
(`fixtures/sam-orders`, `fixtures/sam-shapes`).

### Functions declared in a plain CloudFormation template

A CloudFormation template with no SAM transform is read by the same code as a
SAM template, as a reader of its own (`cloudformation`, in `meta.deployedBy`):
it is a SAM template with none of the transform's types, no `Globals` and no
API made for events, so everything above that is plain CloudFormation reads
the same - parameters, conditions, mappings, `Fn::If`, `Fn::ForEach`, functions
(`AWS::Lambda::Function`, its code in the local directory `Code` names for
`aws cloudformation package`), mappings, URLs, destinations, APIs written as
resources or as an OpenAPI `Body`, rules, schedules, subscriptions, bucket
notifications, user pools, state machines and nested stacks (P248). `init` and
`link` propose the `lambda` type.

**Which files are templates.** Any `.yaml`, `.yml`, `.json` or `.template`
file of the repository, to four directories down, that says it is one: an
`AWSTemplateFormatVersion`, or a `Resources` map with an `AWS::` type in it. A
template that names the SAM transform is SAM's; any other is this reader's.
Not read as templates of their own:

| Left out | Because |
|---|---|
| `node_modules`, `dist`, `build`, `coverage`, `__snapshots__`, any directory starting with `.` (`.aws-sam`, `.serverless`) | installs and build output |
| a template another nests (`AWS::CloudFormation::Stack`'s `TemplateURL`, a SAM application's `Location`) | read in place through its parent |
| the copy `aws cloudformation package` or `sam package` writes of a template | the same resources as a template of the repository, its local paths swapped for uploads |
| a file a Serverless Framework service loads into its `resources` (`${file(...)}`) | the Serverless reader's |
| `cdk.out` beside a `cdk.json` | the templates `cdk synth` writes for an app the CDK reader reads itself; a `cdk.out` with no app beside it is read |

**What a template is deployed with**: the `samconfig.toml` that names it in
`template_file`, as `sam deploy` deploys a plain template too; otherwise
`services[].infra.options`, each option a parameter's value as
`aws cloudformation deploy --parameter-overrides` takes them, and `stack_name`
and `region` the pseudo parameters:

```json
{ "name": "orders", "repo": "./orders", "type": "lambda", "infra": { "options": { "Stage": "dev", "region": "eu-west-1" } } }
```

Each template's addresses are under its file (`stacks/orders.Resources.PlaceOrderFunction`),
since a repository often keeps several in one directory. A `.template` file is
JSON where it opens with a brace and YAML otherwise; `DefinitionS3Location` and
`BodyS3Location` naming a file of the repository are read like SAM's
`DefinitionUri` (one in a bucket is `workflow-definition-not-loaded` /
`api-body-unread`). An `AWS::Lambda::Permission` for a principal no reader
follows (`logs.amazonaws.com`, an account) is an `invoker-not-read` note, as
Terraform's is; the permission behind a function URL, or for a service whose
invocations are read from the resources that make them, adds nothing. An
`AWS::Serverless::*` type or `Globals` in a template that names no transform is
`deployment-plugin-unread`, and none of it is read.

**Stacks of one repository import from one another.** An output with
`Export.Name` in one template - SAM or plain - is what `Fn::ImportValue` of
that name in another is, read as statically as a `Ref`: the queue the storage
stack declares is the queue a mapping in the functions stack reads and the
queue a handler sends to through an imported environment value, by its name or
its stand-in. Every template is read for its exports until a reading adds
none, so an export of an import is settled too. An import two templates of
the repository export is an unread value saying so; one no template of the
repository exports is looked for in the other repositories' deployments, as
the next section says (`fixtures/cloudformation-orders`, where the deployment
of `terraform-orders` is two stacks joined by their exports and reads as the
same graph; `fixtures/cloudformation-shapes`).

### Values shared between deployments

Repositories deployed with CloudFormation - a Serverless service, an AWS SAM
template, an AWS CDK app - share what they create by writing it out as an
**output**, and read it back in another stack (P249). Both halves are read, and
the linker joins them on the name both write, as it joins a route to a shared
Terraform root above:

| Published as | Read back as | Key |
|---|---|---|
| an output with `Export.Name` (`resources.Outputs` of a service, `Outputs` of a template, `new CfnOutput(this, id, { exportName })`) | `Fn::ImportValue: <name>`, `!ImportValue <name>`, `Fn.importValue('<name>')` | `export:<name>` |
| any output of a stack whose name the files settle (`<service>-<stage>` or `provider.stackName`, `samconfig.toml`'s `stack_name`, a CDK stack's `stackName` or id, for an output that is a direct child of the stack) | `${cf:<stack>.<output>}`, `${cf(<region>):<stack>.<output>}` | `stack:<stack>#<output>` |

The framework's own outputs are published too, where it creates the API they
describe: `ServiceEndpoint` (exported as `sls-<service>-<stage>-ServiceEndpoint`),
`HttpApiId` and `HttpApiUrl`.

**What an output names** is read as any value is: a queue, a topic, a bus, a
table, a function, a function's URL - or an API. An output that is a REST API's
id or its root (`!Ref ApiGatewayRestApi`, `!GetAtt Api.RootResourceId`,
`api.restApiId`, `api.restApiRootResourceId`), an HTTP API's id
(`!Ref HttpApi`, `httpApi.apiId`) or a REST resource of the stack
(`!Ref V1Resource`, `resource.resourceId`) is also a **point of the API** other
repositories hang routes from; its URL (`!Sub https://${ApiGatewayRestApi}...`,
`api.url`) is its address.

**Routes on an API another repository creates.** A Serverless service whose
`provider.apiGateway.restApiId` (or `provider.httpApi.id`) is such an import, a
CDK app that looks the API up with
`RestApi.fromRestApiAttributes(this, id, { restApiId, rootResourceId })` or
`HttpApi.fromHttpApiAttributes(this, id, { httpApiId })`, and a SAM template
whose `AWS::ApiGateway::Resource` `ParentId` (or a `Method`'s `ResourceId`) or
`AWS::ApiGatewayV2::Route` `ApiId` imports one, hang their routes from that
point. The linker gives each its full path, and the route is a route of the
publishing service as well as its own: a client whose base address is the
publisher - by `baseUrlEnv`, by a host, or by an imported API address in the
environment it is deployed with - lands on the handler in the repository that
holds it. An API id written as anything else (a literal id, a parameter of the
account) draws no route and is a `route-path-unread` row; so is a SAM `Api`
event whose `RestApiId` is imported, which the transform refuses.

**Queues, topics and values of the environment.** An `sqs`, `sns`, `stream` or
`eventBridge` event, a SAM `SQS`, `SNS`, `DynamoDB`, `Kinesis` or
`EventBridgeRule` event, and a CDK construct looked up by an import
(`Queue.fromQueueArn(this, 'Q', Fn.importValue('orders-placed-arn'))`) read the
thing the import names, drawn under a stand-in for its key
(`sqs/${…}@import.export.orders-placed-arn`) that the linker renames to what the
publisher says it is, before the repositories are merged: the producer's queue
and its importer's are one channel. A value of the environment that is an
import is given what the output names, so a publish through it lands on the
channel and a request through an imported API address joins that API's routes.

| Situation | Row |
|---|---|
| no configured service publishes the key | `export-not-found`, at the import |
| two services publish it | `export-ambiguous` |
| its value is not read, or is not the kind of thing the import reads (a topic where a queue is read) | `export-mismatched` |
| a route hangs from a point no configured service publishes | `route-root-not-found` |

(`fixtures/multi-repo-exports`: a Serverless gateway, a CDK orders app and a SAM
catalog over one REST API and one HTTP API, a queue and a topic each side reads
of the other, and an import nobody publishes.)

**A `serverless-compose.yml`** (`.yaml`, `.json`, `.ts`, `.js`) is read as one
deployment of the services it lists: each `services.<key>` with its `path` (and
`config`) is read as a service of the repository, with the compose file's
`params` given to its `${param:...}` ahead of the file's own `params`, and a
param `${<service>.<Output>}` is the output of that service's stack, joined as
any import is. A service file a compose file lists is not read again on its
own, and its functions carry `meta.composedAs`. A service whose folder is
outside the repository, missing, or holds no service file is a
`compose-service-unread` row (`fixtures/serverless-compose`).

#### Parameters of the account, an app's own stacks, and imports whose kind the use does not say

**A parameter of the account** one deployment writes and another reads by name
is joined as an output is (P253), whatever each is written with, under the key
Terraform's shared roots already use:

| Written as | Read back as | Key |
|---|---|---|
| `AWS::SSM::Parameter` with a `Name` (a Serverless service's `resources`, a SAM or plain template), `new ssm.StringParameter(this, id, { parameterName, stringValue })`, Terraform's `resource "aws_ssm_parameter"` | `{{resolve:ssm:<name>}}` (a version after it or not), a template parameter typed `AWS::SSM::Parameter::Value<String>`, `${ssm:<name>}` (`${ssm(<region>):...}`, `~true`), `StringParameter.valueForStringParameter(this, '<name>')`, `valueFromLookup`, `fromStringParameterName(...).stringValue`, Terraform's `data "aws_ssm_parameter"` `.value` | `parameter:<name>` |

A parameter whose value is a point of an API is published as one, so a route
hung from `{{resolve:ssm:/shop/api/root}}` joins a Terraform `aws_ssm_parameter`
holding `root_resource_id`, and the other way round. A Serverless service that
names `provider.apiGateway.restApiRootResourceId` hangs its routes from that
point rather than from `restApiId`. A parameter two templates of one repository
write and read is the value itself, as an in-repository export is. A secure
parameter and a secret (`{{resolve:ssm-secure:...}}`, `secretsmanager`) are not
read. A parameter nobody configured writes is an `export-not-found` row naming
it.

**An app's own stacks.** A construct one stack of a CDK app hands another is
the same construct; an output the app exports (`new CfnOutput(..., { exportName })`,
`stack.exportValue(value, { name })`) or a parameter it writes, read back by
another of its stacks (`Fn.importValue`, `valueForStringParameter`), is the
value itself, with no import left for the linker. `exportValue` is published
under its export name for other repositories.

**Parameter files.** A template's parameters are given values from a parameter
file - a list of `ParameterKey` / `ParameterValue`, a list of `Key=Value`, or a
pipeline's template configuration `{ "Parameters": {...} }` - where
`services[].infra.vars` names one (every template takes it), where its
`samconfig` names one (`parameter_overrides = "file://params.json"`), or where
one sits beside it under a name that says so: `<template>.parameters.json`,
`-parameters.json`, `.params.json`, `-params.json`, `.config.json`,
`-config.json`, `-configuration.json`, and, for a template alone in its
folder, `parameters.json`, `params.json`, `template-config.json`,
`template-configuration.json`. Two beside one template are a
`parameter-file-ambiguous` row, and neither is read. The options win over
every file, the configuration's files over the `samconfig`'s overrides, those
over a file beside the template.

**Imports whose kind the use does not say.** A mapping's `EventSourceArn`, a
function's `DestinationConfig` (and a mapping's failure destination, a
dead-letter target with no `Type`), the same in Terraform and the CDK, read a
value another deployment publishes without saying whether it is a queue, a
stream, a table's changes, a topic, a bus or a function. A mapping with no
starting position reads a queue; any other such use is read once per kind it
may be, each under its own address, and the linker keeps the reading the
publisher's value is - under the address it was written at - and drops the
others with what only they drew. Nothing is drawn for an import nothing
publishes. An ARN or an address built around an import
(`!Sub https://sqs.${AWS::Region}.amazonaws.com/${AWS::AccountId}/${QueueName}`,
`arn:aws:sqs:...:${ssm:/shop/queue-name}`) names the thing of the kind the
text says, by the import's stand-in; the publisher's value - the thing, or its
name as text - finishes it.

**A value published under a generated name.** A queue or a topic with no name
of its own is named by where it is declared; where another repository imports
it, the name is given the publishing repository's
(`sns/${…}@catalog@stacks.catalog.Resources.Topic`) in both graphs, so the
importer meets the producer's channel and no other repository's that happens
to declare something unnamed at the same address
(`fixtures/multi-repo-parameters`).

#### The tools a template is deployed with, rule targets and endpoints of an import, and names built of several

**Parameter files in YAML.** The three documents a parameter file is - a list
of `ParameterKey` / `ParameterValue`, a list of `Key=Value`, a template
configuration `Parameters:` - are read written as YAML too (P259), under the
same names with `.yaml` or `.yml` (`<template>.parameters.yaml`, ...), from
`services[].infra.vars` and from a `samconfig`'s `file://`. A document whose
`Parameters` are objects of a type and a default is a template, not a file of
values.

**sceptre.** A template under a project's `templates/` is read with the values
of the stack configuration that names it (`config/<group>/<stack>.yaml`,
`template_path` or `template: { path }`): its `parameters`, its `stack_name` or
else the project's `project_code` and the stack's path joined by `-`
(`shop-prod-platform`), and the `region` the nearest group `config.yaml`
gives. A resolver (`!file_contents`, any `!tag` not read below) and a Jinja
expression this does not render are values not known from the files - never
the parameter's default (`!stack_output`, `!environment_variable` and Jinja
over literal values are read since P261, below). Several stacks naming one template are several environments: the
one `services[].infra.vars` names by its file, or the group
`services[].infra.options.config_env` names, is read; otherwise a
`parameter-file-ambiguous` row names them and none is.

**rain.** A `rain deploy <template> [<stack>]` written in a `package.json`
script or a Makefile recipe beside the template or above it gives the template
its `--params K=V,...` over the values of its `--config` file (a template
configuration, JSON or YAML), its stack the name it writes or the template's
own, and its region `--region`. A shell variable on the command is a value not
known. Two commands with different values are a `parameter-file-ambiguous` row.

Precedence, highest first: the options; the configuration's files; a
`samconfig`'s inline overrides; the files its `parameter_overrides` names, else
a sceptre stack or a rain command, else a file beside the template; the
`Default`. Every file read is stamped for the build cache.

**Rule targets and subscription endpoints of an import.** A rule's or a
schedule's target (`Targets[].Arn: !ImportValue ...`,
`aws_cloudwatch_event_target.arn = data.aws_ssm_parameter...value`) is read
once per kind it may be - a function, a queue, a topic, a bus or a workflow -
and the linker keeps the one the publisher's value is, as it does for a
mapping or a destination (P253). A subscription's endpoint, a bucket
notification's target and a dead-letter queue are of the kind their protocol
or their property says, and are read as that one. A Terraform mapping read as
alternatives draws its failure destination once per reading, kept and dropped
with it; a destination that is itself an import is read once per kind under
each reading (P261, below).

**Names built of several imports.** An address with two imports or more written
into it (`!Sub` with `!ImportValue` variables, `!Join`, a Serverless string with
`${cf:...}` and `${ssm:...}`) reads each one: an import outside the name - the
account - does not change which thing it is, and a name built of imports and
text (`${Prefix}-orders-audit`) is written by the linker, part by part, where
every part is joined; where one is not, the name is kept whole and the part is
an `export-not-found` row (`fixtures/multi-repo-shared-values`).

#### Two values in one string in the CDK and Terraform, a choice inside a choice, and what sceptre and rain are run with

**The CDK and Terraform read a string part by part too (P261).** In a CDK app,
a template literal, a `+`, `Fn.sub(text, { Name: value })` and
`Fn.join(separator, [...])` with `Fn.importValue(...)` or
`StringParameter.valueForStringParameter(...)` among their parts are read as a
CloudFormation `!Sub` is: `this.region`, `this.account` and a pseudo parameter
are parts known only once deployed, and a name built of the imports and text
(`` `arn:aws:sqs:${this.region}:${this.account}:${prefix}-${stage}-audit` ``)
is written by the linker where every part is joined. In Terraform, an
interpolation is read the same way over `data "aws_ssm_parameter"` values and
outputs of another configuration's state
(`data.terraform_remote_state.<name>.outputs.<output>`), which are values
another deployment publishes under `state:<backend identity>#<output>`; a
root module whose backend is written publishes each of its outputs under that
key - a point of an API as before, anything else as what it names or its text
- so a state output a deployment reads is joined to the configuration that
writes it.

**A failure destination of an import, under a mapping read as alternatives.**
Where a mapping reads an import (a stream or a table's changes) and hands what
it gives up on to an import too (a queue or a topic), the destination is drawn
once per kind under each of the mapping's readings, its own import listing
them: the linker keeps the destination of the kind its publisher says, of the
reading the mapping's publisher says, and renames it back through both choices
to the address it is written at. No row.

**sceptre: inheritance, Jinja, stack outputs.** A stack inherits the
`parameters` and `sceptre_user_data` of every group `config.yaml` above it,
merged key by key, the nearer winning. Every configuration file is rendered
first: `{{ var.x }}` with what the commands that launch the stack give it -
`sceptre --var x=y --var-file f.yaml launch <path>` written in a
`package.json` script, a Makefile recipe, a shell script, a GitHub Actions
step or a GitLab CI job, where the path is the stack, its group or a group
above it - and the var files `services[].infra.vars` names; `{{
environment_variable.X }}` and `!environment_variable X` with the environment
those commands run in (an `export`, an assignment before the command, a
pipeline's `env:` or `variables:`); `| default(<literal>)` where nothing gives
the value. Jinja beyond what the statements and filters below run - a value
nothing gives among them - stays a value not known. `!stack_output <stack>.yaml::<Output>` is the
output of that stack of the project, by the name it is launched under, and
`!stack_output_external <stack name>::<Output>` of a stack by its name: each
is joined to the deployment that publishes `stack:<name>#<Output>`, in this
repository or another. A template ending in `.j2` under a project's
`templates/` is rendered with the stack's `sceptre_user_data` where every
expression in it is `{{ sceptre_user_data.x }}` of a plain value; otherwise
none of it is read, and an `infra-file-unparsed` row says which expression is
not rendered. Several commands launching one stack with values of their own
are a `parameter-file-ambiguous` row, and naming one's var file under
`services[].infra.vars` chooses it.

**rain: every option, every place a command is written.** `rain deploy` is
read in the same places as sceptre's commands - a shell script's `cd` and a
pipeline's `working-directory` followed, a line ending in `\` joined to the
next - with every option of `rain deploy`: `--params` written more than once,
the switches (`-y`, `--keep`, `--detach`, ...), and the options with a value
(`--node-style`, `--role-arn`, `--s3-bucket`, ...) whose value is not taken
for the stack. An option this does not know written before a word leaves the
stack's name unread rather than taking the word for it. A pipeline expression
(`${{ inputs.stage }}`) is a value not known, as a shell variable is. The same
command in a pipeline and a script is one deployment
(`fixtures/multi-repo-deploy-values`).

#### Failure destinations of every mapping, Jinja statements, sceptre's resolvers and Terraform directives

**A mapping's failure destination, wherever it is written (P264).** A
CloudFormation or SAM `AWS::Lambda::EventSourceMapping`'s
`DestinationConfig.OnFailure.Destination`, a SAM stream event's
`DestinationConfig.OnFailure` (of the kind its `Type: SQS | SNS | S3` says), a
Serverless stream event's `destinations.onFailure` (an ARN, or `{ arn, type }`)
and the CDK's `onFailure` of a stream event source or an `EventSourceMapping`
(`new SqsDlq(queue)`, `new SnsDlq(topic)`, `new S3OnFailureDestination(bucket)`,
whose class says the kind) hand what the mapping gives up on to the
destination, as Terraform's `destination_config` does. Where the mapping reads
a value another deployment publishes and the destination is one too, the
destination is read once per kind under each of the mapping's readings, and
the linker keeps the one under the reading kept, as it does for Terraform
(P261). A bucket is a destination nothing is delivered to, and is said at
`info`.

**Jinja statements and filters in sceptre's files.** Every configuration file
and `.j2` template is rendered with `{% if %}` / `{% elif %}` / `{% else %}`,
`{% for %}` over a list or a mapping's `items()` (with `loop`), `{% set %}`,
`~`, `+`, comparisons, `and` / `or` / `not`, `in`, `is defined`, `a if c else b`,
and the filters `default` (`d`), `lower`, `upper`, `trim`, `replace`, `join`,
`int`, `string`, `title`, `capitalize`, `length` and `tojson`; `-` trims the
space beside a tag. Macros and the files a file names are run too (P273):
`{% macro %}` and its calls (positional, keyword and default parameters, every
way a condition inside goes, `{% call %}` with `caller()`), `{% include %}`
(with the current names; `without context`, `ignore missing`),
`{% import ... as m %}` and `{% from ... import a, b as c %}` (a file's macros
and top-level `set`s, without the current names unless `with context` says so),
`{% extends %}` with `{% block %}` and `super()`, and `{% raw %}`,
`{% with %}`, `{% filter %}` and a `{% set %}` block. A file is looked for as
sceptre's Jinja loader looks for it: beside the configuration file or the
template being rendered, never above it; one not there (and not `ignore
missing`) leaves the file read as before. A template a stack names is one
whatever its own text declares (it may only extend a base), and a `.j2` file
another includes, imports or extends and no stack names is a part of those,
not a template of its own. A template whose undecided conditions render it
differently is not read, and says which condition
(`fixtures/multi-repo-jinja-files`). A condition on a value the files do not give is rendered
both ways, up to 16 ways in all, and only what every way writes alike is read:
a parameter the ways write differently is a value not known, naming the
condition. A loop over a value not given, a filter, a test or a statement not
listed here leave the file read as before - a configuration file with a
statement is passed over, a template not read. `{{ stack_group_config.x }}` is
the configuration of the groups above the file, merged down, as sceptre
renders it; `sceptre --merge-vars` merges its var files key by key at every
depth rather than replacing their top-level keys.

The rest of what templates commonly write is run too (P289): `loop.cycle(...)`,
`loop.revindex`, `previtem` and `nextitem`, several names set at once
(`{% set a, b = x, y %}`) and tuples, what a macro is handed past its
parameters as `varargs` and `kwargs`, `range` and `dict`, the methods of a
text (`lower()`, `split()`, `replace()`, `format()`, ...) and of a mapping
(`get()`, `keys()`, `values()`), `parts.0`, filters with named arguments,
and the filters `first`, `last`, `list`, `unique`, `sort`, `reverse`,
`float`, `abs`, `round`, `min`, `max`, `sum`, `map`, `items`, `dictsort`,
`format`, `indent`, `safe`, `escape` and `center`. And (P299)
`namespace()` with `{% set ns.x = ... %}`, the tests `is` takes and the
filters `select`, `reject`, `selectattr`, `rejectattr` and `groupby`
(`.grouper`, `.list`), a macro reading a name its file binds after it,
`loop.changed`, a loop's `if`, and `recursive` loops calling `loop(...)`.
What a template's objects share is shared as Jinja shares it (P306): a
namespace set inside a macro's body, a `{% call %}`'s `caller()`, a set block,
a filter block or a recursive `loop(...)` is set for what follows, ways that
set it differently agreeing attribute by attribute and the rest a value not
known; `loop.changed` keeps one value per loop, each call compared with the
call before it, two in one item too. Every file is rendered with Jinja's
strict undefined, as sceptre renders it.

**Which stacks a command launches, and projects that name one another.** A
`sceptre launch` launches the stacks it names and every stack they depend on -
the `dependencies` a stack's configuration and its groups write, and every
stack a `!stack_output` reads - with the values it hands them, and `{{
command_path }}` is the path it launches split into its parts, or the stack's
own path where no command is written (P289). A command written beside another
sceptre project that runs `sceptre --dir <this project>` launches this one's
stacks as one written here would (P299). A project's stacks may deploy a
template another project or any folder of the repository holds, named by a
relative path climbing out of its `templates/`, and the commands around a
project a configuration ties to this one by such a path launch this one's
stacks wherever it is; a path climbing out of the repository names nothing
(P306). A stack's or its group's `hooks` are commands sceptre runs around the
launch, a `deployment-unread` row (P299).

**sceptre's other resolvers.** `!file <path>` is the contents of a file of
the project (a `.yaml` or `.json` one read as YAML), `!stack_attr <field>`
another field of the stack's merged configuration (`parameters.Prefix`,
`sceptre_user_data.stage`), `!join [sep, [...]]`, `!split [sep, value]`,
`!select [index, list]` and `!sub [format, { name: value }]` the join, split,
pick and format of what they are handed - a stack output among the parts kept
in place, so a name built of it and text is written by the linker once the
output is joined - and `!no_value` leaves the parameter to the template's
`Default`. `!rcmd` and `!cmd` run a command when the stack is launched, and
are said as a value not known; `!ssm <name>` (or `{ name }`) is a parameter of
the account sceptre reads when the stack is launched, a value not known said by
the parameter it names (P289).

**Terraform template directives around an import.** `%{ if }` / `%{ else }` and
`%{ for }` in a string template, or in a file `templatefile` renders, are read
part by part as an interpolation is: a condition the files decide renders its
branch, a loop over a list they settle each item, with every value another
deployment publishes inside kept in place. A condition they do not decide is
read both ways: a name every way writes alike is read (a region chosen by
`var.secondary` beside the name), and one the ways write differently is not -
the value says which condition decides it (`fixtures/multi-repo-failure-values`).

### Procedures

A tRPC server's ways in are not routes: each procedure is a key in a tree of
object literals, and its address is every key from the root down to it —
`orders.list`, the same string its callers write. Each is an entry of kind `rpc`,
with its body, its guards and the mount file that serves the tree
(`fixtures/trpc-router`). A tree that is the value a call produced, a member
under a computed key, and a branch imported from a package this repository does
not have are each a row rather than an invented way in.

A guard written in place — `authedProcedure.use(async ({ ctx, next }) => …)` —
is a node named for where it is (`bookingsProcedure.use@20`), and the queries,
requests and settings in its body hang off that node, so a walk from the way in
reaches what its guard reads. What every handler and guard is handed as `ctx` is
read from the one place the source writes it, the type argument of
`initTRPC.context<…>()` — through the function it names, where that is how the
context is built — so `ctx.prisma.booking.findFirst(…)` and
`const { prisma } = ctx` are read with nothing installed. A client handed to a
transaction's callback, `prisma.$transaction(async (tx) => …)`, is read as the
client it was handed by (`fixtures/trpc-inferred-context`).

A caller writes the same path as property accesses on a client proxy —
`trpc.orders.list.useQuery(input)`, `client.orders.create.mutate(order)` — and
each call is a request of kind `rpc` carrying the path and what it does on the
server's side, `query` or `mutation`. The linker joins it by the path in exactly
two places: the caller's own service, then the services its `apiTarget` names.
It never joins on the string alone, because a procedure path is short and common,
and an edge made on a coincidence would be two services that never speak. A call
made as a mutation to a procedure declared a query joins and says so in a
`procedure-call-mismatch` row (`fixtures/trpc-join`). `adapters.entry.procedures`
exposes the description the shipped reader is written as, for another framework
of the same family. Every field says where something is or what something is
called; none says how to walk the tree:

| Key | Default | Says |
|---|---|---|
| `name` | required | how the description is named in reports and on its entries |
| `packages` | `[]` (tried everywhere) | dependencies any one of which means it is in use |
| `assembledBy` | required | functions that assemble a tree out of one object literal, by name |
| `terminators` | required | the last link of a chain and the kind of way in it opens (`{ "query": "rpc", "mutation": "rpc" }`) |
| `separator` | `.` | how the keys down the tree are joined into one address |
| `inputMethod`, `outputMethod` | none | the chain links carrying what a caller sends and what the way in answers with |
| `guardMethod` | none | the chain link that installs something in front of a way in, read on the chain and on what it starts from |
| `errorsMethod` | none | the chain link declaring the failures a way in may answer with, keyed by code, each with an optional `status` |
| `routeMethod` | none | the chain link giving a way in an HTTP route of its own, `{ method, path }` in its first argument |
| `prefixMethod` | none | the link, on the assembling call, prefixing the HTTP route of every way in under it |
| `context` | none | `{ method, key }`: the root call given the context's type (`context` in `initTRPC.context<T>()`) and the member it arrives under (`ctx`) |
| `plainTrees` | `false` | an object literal whose values are ways in is a tree with no call around it |
| `implementedBy` | `[]` | functions taking a contract and handing back a builder whose property accesses name its members |
| `lazyBy` | `[]` | functions loading a tree from a module when first asked for (`lazy(() => import(…))`) |
| `mounts[]` | `[]` | where a tree is hung so that requests reach it: `call` (required), the tree as argument `treeArg` (`0`) or options key `treeKey` (dotted), `constructed` (made with `new`), `routes` (each way in also at its own HTTP route), the address from `prefixKey` / `prefixDefault`, from `prefixFrom: { method, key, arg }` on what the mount made, from the path argument of the call it is handed to (`handedTo: { method, pathAt }`), or from the file's own route (`fileRoute`); `plugin: { method, at }` for a mount handed to a registering call; `protocol`, the name `meta.mounted` gives it |

**oRPC** is the second row of the same description, read by the same walk
(`fixtures/orpc-next`, `fixtures/orpc-contract`). What differs:

- **A procedure** ends in `.handler(fn)`, so every one is `rpc` and every
  client call asks for `handler`. Its `.input(…)` and `.output(…)` give the
  signature (zod, valibot or any schema whose type says what it checks), and
  `.errors({ NOT_FOUND: {…}, RATE_LIMITED: { status: 429 } })` declares the
  failures it answers with, recorded with their statuses under `meta.errors`
  (the library's table where the declaration writes none).
- **A router** is any object whose values are procedures. `os.router({…})` is
  read too, and what its chain installs - `os.use(audit).prefix('/v1')` - is in
  front of every procedure under it, before the procedure's own guards; the
  prefix applies to the REST route of each one that writes a path.
  `lazy(() => import('./reports'))` is followed into that module's default
  export - by the checker, through `compilerOptions.paths` and the aliases a
  Vite configuration or Nuxt declares (P256: the procedure adapters state Vite's
  `resolve.alias` as the browser adapters do, so a server Vite builds resolves
  `import('@lib/reports')` too), or, where it cannot resolve the `import()` (an
  alias declared nowhere, P252), by the one file of the service its path names
  (relative to the importing file, or what follows `@/`, `~/`, `~~/` or `#`,
  with the endings a bundler tries and `index`). A lazy branch neither finds
  is `procedure-branch-unread`, saying it is a lazy branch, and a module whose
  path ends as the `import()` writes it is not read as a root of its own (the
  row names it). A computed key is `procedure-key-dynamic`.
- **Contract-first.** `implement(contract)` hands back a builder whose property
  accesses name the contract's members: `os.orders.list.handler(fn)` reads its
  input, output, errors and route off `contract.orders.list`, through
  `oc.prefix(…).router({…})`. An implementation of a member the contract does
  not have, or a contract that cannot be followed, is
  `procedure-contract-unread`, and the procedure keeps what it writes itself.
- **Mounts** are handler objects, `new RPCHandler(router)` and `new
  OpenAPIHandler(router)` from any adapter, and the prefix each answers under is
  the `prefix` option of its `handle(…)` calls in the same file. Every
  procedure records where it is mounted (`meta.mounted`: protocol, prefix,
  file). Under an `OpenAPIHandler`, each procedure is also an HTTP route at the
  prefix plus its `.route({ method, path })`, or `POST` plus its keys where it
  writes none, with the same handler and guards and `meta.procedure` naming it;
  a REST caller joins it as it joins any route. A prefix that is not text, or a
  mount nothing in its file hands a request, is `procedure-prefix-unread`.
- **Callers.** `client.orders.list(input)` on a client from `createORPCClient`,
  and the query utilities' `queryOptions({ input })`, `mutationOptions()`,
  `infiniteOptions`, `call`, are requests; `key()` is not. The URL of the link
  the client was made with - `new RPCLink({ url })`, `new OpenAPILink(contract,
  { url })` - is read through the browser reader's address reading into
  `meta.link`, and its settings key decides the service: the one the caller's
  `apiTarget` names for it, or the one service that claims it (`via:
  link-url`). A URL worked out per request is `procedure-link-dynamic`, and the
  join falls back to the caller's own service and `apiTarget`. A link sent to a
  path where no mount of its protocol serves the tree joins and writes
  `procedure-link-unserved`.
- **In process.** `createRouterClient(router)` and `call(procedure, input)`
  are requests that never leave the service (`meta.inProcess`), joined by the
  procedure's declaration (`meta.procedureAt`), exact even where the path is
  relative to a branch.
- **Failures.** `throw new ORPCError('NOT_FOUND')` and `throw errors.NOT_FOUND()`
  are read into `meta.fails` at the code's status (`errors.X` at the status the
  procedure declares), what a function guard throws is read from its body, and
  a procedure with an input can fail with the 400 its schema refuses with.
  The same reader reads `new TRPCError({ code })`.
- `dead` and the route survey count a procedure's REST route as called when the
  procedure is, and the catch-all route of the file that mounts the tree when a
  request crosses it.

`contracts` compares a caller of a procedure with it in both directions (P247,
`fixtures/rpc-contracts`): the input the call hands against the procedure's
`.input(…)`, and, where the call returns the answer - `client.orders.get(input)`,
`.query(input)`, `.mutate(input)`, `call(procedure, input)` - what it reads back
against the procedure's `.output(…)` or its resolver's return. A worker whose
hand-copied type of the tree says `qty` where the procedure takes `quantity` is
a `missing_required` error and an `extra_field` note, as a request body would
be. An answer handed to a hook or a query's options is typed where it is read,
so nothing at the call states it (`procedure-output-inferred`).

**A plain request to a procedure's REST route** is compared both ways too
(P256, `fixtures/rpc-shared-types`). The OpenAPI handler hands the procedure
one input assembled from the request, so the caller's half is assembled the
same way from what it writes:

- by default (`compact`), the route's path parameters (`{id}` in its route)
  merged with the query for a `GET`, or with the body for any other verb;
- for a route written `.route({ inputStructure: 'detailed' })`, `{ params,
  query, headers, body }`, each part the call writes under its own key, the
  headers by the names it writes in place (`meta.headerKeys`, lower-cased:
  `headers: { 'X-Tenant': t }`, `new Headers(...)`, Angular's `HttpHeaders`,
  P258). A twin route records `meta.inputStructure` /
  `meta.outputStructure` where they are `detailed`.

A `detailed` input's headers are compared from the procedure's end too
(P262). Only the names the procedure declares are sent to the comparison - a
request carries headers its middleware, proxy and platform read and no input
names - each lower-cased, as a server hands every header on; a name the
procedure's schema spells with a capital (`'X-Region'`) is never handed to it
as spelled, and the finding says so. A request's headers include those its
client instance is made with (`axios.create({ headers })`, `ky.create`,
`extend`, `ofetch.create`) and those an Angular interceptor sets with
`req.clone({ setHeaders: { ... } })`. Where they are written and cannot be
read (a name, a spread, a field), or where something the reader cannot see
may add to them - a hook or an interceptor of the instance, the call's own
hook, a default header written in a way not read (below), an Angular
interceptor that sets its headers another way - the request records
`meta.headersUnread`, and the headers are not compared (`any-unknown-skip:
headers` in the edge's `rulesApplied`) rather than called missing. A call that
writes none and runs through nothing that adds any sends none: what the
procedure requires there is missing.

What a function a client runs before every request does to the headers is
read where it is written (P265): an axios interceptor
(`api.interceptors.request.use(fn)`), ofetch's `onRequest` (`options.headers`)
and ky's `beforeRequest` (`request.headers`), and on the server the same
interceptor on an axios instance or the module, and the NestJS client's
(`httpService.axiosRef.interceptors`, with `HttpModule.register({ headers })`
or a `registerAsync` factory answering one) - so a server's request carries the
headers its client adds, as a browser's does. A name set unconditionally, as a
literal or a constant of one (`config.headers['X-Tenant'] = t`,
`config.headers.Authorization = t`, `headers.set('X', v)`, `{
...config.headers, X: v }`, `Object.assign(config.headers, {...})`), is a
header every request through the client carries. A name written as code, one
set under a condition (an early `return` included), one removed, the options
or the headers handed to another function or read in a callback, and options
answered with that are not the ones handed in, leave the request
`meta.headersUnread`; a function that does nothing to the headers adds none,
and no longer makes them unread. A set written in place of the request's own
(`config.headers = { ... }`, an Angular `headers: new HttpHeaders({...})`)
replaces them. An Angular interceptor's `req.clone({ headers: req.headers.set('X',
v) })` - chained, with `.append`, through a `const` - is read as `setHeaders`
is; `.delete` leaves them unread.

A header written to a client's defaults is read the same way, in the browser
and on the server (P276): `api.defaults.headers.common['X-Tenant'] = t`,
`axios.defaults.headers.common.Authorization = token`,
`api.defaults.headers['X-Client'] = 'shop'` and a whole set
(`api.defaults.headers.common = { ... }`) are headers every request of that
client carries - and an instance carries its module's, being made with its
defaults. A name written as code, one written under a condition, a removal
(`delete ...`), a set that cannot be read, and a header kept for one verb
(`defaults.headers.post[...]`) leave the client's requests
`meta.headersUnread`, as does a write to a client nothing here places.

The headers a caller reads off a `detailed` answer are compared with the ones
the procedure's output declares (P265). Each reader records the names a
request's caller reads off its answer, where the request is made where it is
read (`meta.responseHeaderKeys`): through `get` or `has`
(`res.headers.get('X-Total')`, the platform's response, ky's, ofetch's
`.raw`, an Angular call observing the whole response with `observe:
'response'`), lower-cased since the lookup ignores case; as a key
(`response.headers['x-total']`, axios's), as written. A name written as code,
or the headers handed on, is `meta.responseHeadersUnread`. An answer handed
back from the function the request is made in (`return
this.http.get(url, { observe: 'response' })`, through `pipe` operators that
hand it on as it is - `tap`, `catchError`, `retry`, `shareReplay`, ... - or
`return await fetch(...)`) is read where each caller of that function holds
it, a component subscribing to the service's method, two functions out at
most (P276). The answer is then
compared as `{ headers, body }`, from the caller's end: only the names it reads
are compared, so a header the procedure declares and nobody reads is nothing;
one it reads that the output declares agrees; one read as a key with a capital
is never there, as a client hands every name lower-cased (`missing_required`,
error, saying why); one the output does not declare is `missing_required`
softened to a warning by the rule `header-not-declared`, since a middleware or
the platform may still set it; one the HTTP layer writes by itself (`etag`,
`content-type`, `cache-control`, ...) is not compared
(`http-layer-header:headers.etag` in `rulesApplied`). A body neither end types is
compared with nothing and said (`any-unknown-skip:body`), and the headers are
still compared.

A path parameter and a query key are compared by name alone: the address
carries text, and whether the schema coerces it is the schema's to say. The
query is read from the address (`?category=tea&sort=price`) and from the
client's query option written in place - axios's `params`, ky's and got's
`searchParams`, ofetch's `query` or `params`, Angular `HttpClient`'s `params`
- which a request records as `meta.queryKeys` and `meta.queryType` (and
`meta.queryUnread` where its options are handed by a name). A query built in
code is read the same way (P258): `new URLSearchParams({ ... })`, `('a=1')`
or `([['a', '1']])`, and each `append` / `set` on the name holding it in the
scope it is declared in; Angular's `new HttpParams().set('a', x)` chains,
`params = params.set(...)` and `new HttpParams({ fromObject })`; one built
into the address (`` `/products?${params}` ``), whose keys are recorded
beside the `${…}` the address shows (`meta.queryInAddress`); and on a server,
the `query` / `params` / `searchParams` a wrapper writes itself, beside what
its caller hands it (`{ ...params, limit }` is the caller's keys and
`limit`). A key written as code leaves the query `queryUnread`; one held in
a name whose type is one string - `const PAGE = 'page'`, a member of an `as
const` object or of an enum, `{ [PAGE]: 1 }` - is that key (P262). An address
built with `+` after its `?` (`'/products?' + params.toString()`, `` `${base}/search?`
+ params ``) is the address before the `?`, with the query `${…}` and its keys
recorded where the query is built, in the browser, Angular and the server
readers alike (P262). The body is
compared field by field. A `GET` that writes no query and no path parameter
sends an empty input, and what the procedure requires is missing. What the
call reads back (`axios.get<Product>`, `fetch<Order>`) is compared with the
procedure's output, or the output's `body` for `outputStructure: 'detailed'`;
a call that types no answer is `no-type-on-receiver`. A query written in a
way nothing reads (a query string built elsewhere, options handed by a name)
is `procedure-input-by-name` with detail `query`; a body with no type is
`no-type-on-sender`. A procedure's own client that reaches the route keeps
its rows.

**Where a tRPC tree is served** (P247) is read from its mount, so a tRPC link's
path is checked against it as an oRPC one is (`procedure-link-unserved`):
`app.use('/trpc', createExpressMiddleware({ router }))` (the path of the `use`
call it is handed to, in place or by its name), `fetchRequestHandler({ endpoint
})`, `createHTTPServer({ router, basePath })` and `createHTTPHandler` (`/`
without one), and a Next.js handler by the file it is in, its last parameter
taken off (`pages/api/trpc/[trpc].ts` and `app/api/trpc/[trpc]/route.ts` are
`/api/trpc`), Fastify's plugin by the `register` call it is handed to,
`server.register(fastifyTRPCPlugin, { prefix, trpcOptions: { router } })` (`/`
without a prefix), and Hono's middleware `trpcServer({ router, endpoint })`
(`/trpc` without one; P256). Every tRPC procedure records it in
`meta.mounted` with protocol `trpc`; an address that cannot be read is
`procedure-prefix-unread` (info). A description's mount may say the same of
any framework: `plugin: { method, at }` for a plugin handed to a call rather
than called, and a dotted `treeKey`.

**A tree a workspace package holds** (P256) is read as the ways in of the
service that mounts it, and of no service that only imports it for its type:
a browser application whose client is `createTRPCClient<AppRouter>`, with
`AppRouter` exported by the package the server mounts, holds the package in
its extent and reads no procedures from it. Its calls join the server's
procedures by their links, and are compared through the shared type. A service
mounts a package's tree where it mounts the tree or any tree it holds (R179): a
Next.js application that serves a root a feature at a time, a file per feature
(`pages/api/trpc/orders/[trpc].ts` is `createNextApiHandler(ordersRouter)`),
and never the root itself, reads the root's ways in, named from the root as its
client writes them (`shop.orders.list`), each `served` by its feature's file
(`fixtures/next-workspace-api`).

**A server's client** of another service's tree is read the same way, by the
same reader (`fixtures/rpc-server-to-server`). A NestJS, Express, Hono or plain
Node service, or a worker, that builds an oRPC client
(`createORPCClient(new RPCLink({ url }))`, `OpenAPILink`, a client typed by a
contract) or a tRPC client (`createTRPCClient`, `createTRPCProxyClient`,
`createTRPCUntypedClient`) and calls a procedure through it -
`orders.orders.place(input)`, `billing.invoices.create.mutate(input)`,
`untyped.mutation('invoices.refund', input)` - gets an `http_out` of kind `rpc`
carrying the path, joined to the `entry:<service>:rpc:<path>` of the service the
link's address names:

- **Where the client is.** A module-level name, a hook's result, or the class
  member a provider keeps it in, set where the member is declared or in the
  constructor (`this.orders.orders.place(…)`). A member injected by a token -
  `@Inject(BILLING) private readonly billing`, or Angular's `inject(BILLING)` -
  holds what the repository provides for the token, `{ provide: BILLING,
  useFactory }` (the client the factory returns, written in place, named, or one
  call of the repository's own away) or `{ provide: BILLING, useValue }` (P247).
  One provider of the token is followed; none or several is nothing, and the
  injection reader's rows say why. The `call-through-token` row at a call read
  this way goes.
- **A configured module** (P256). A provider a module's own method builds -
  `OrdersClientModule.forRoot({ url })`, `forRootAsync({ useFactory, inject })`,
  written in this service or in a workspace package it declares - counts where
  the method is called; the one beside it nothing calls provides nothing. Its
  link's options and URL are followed through a parameter one call away: a
  parameter of a method or function is the argument of the repository's one
  call of it (`options.url`, or `{ url }` destructured), and a parameter of a
  provider's factory is what is provided for the token in its place of
  `inject`, a factory handed in (`useFactory: options.useFactory`) being the
  one written at the call. Two calls, or two providers, are nothing followed.
  The NestJS injection reader finds such a token by the same index (P259); an
  alias it finds (`{ provide: LEDGER_CLIENT, useExisting: LEDGER }`) is
  followed to the class or the provider the aliased token is, and an alias of
  a token nothing provides is `di-token-unknown` naming both (P261).
- **A settings object's token** (P261). `@Inject(appConfig.KEY)`, `appConfig`
  a `registerAs('app', ...)` of `@nestjs/config`, and
  `@Inject(getConfigToken('app'))` are provided by a provider where the
  `registerAs` is written, where the application loads it
  (`ConfigModule.forRoot({ load: [appConfig] })`, `ConfigModule.forFeature(appConfig)`);
  one nothing loads is `di-token-unknown`. Read from the import's package name,
  so a repository whose packages are not installed reads the same.
- **A module import chosen in the repository** (P261). An entry of `imports:`
  chosen by a condition literals decide (`IN_MEMORY ? MemoryModule : database()`
  with `const IN_MEMORY = false`), a `const` holding one, the answer of a
  function of the repository (`database()` returning `DatabaseModule.forRoot(...)`),
  and the modules spread in from such a list (`...(STAGE === 'prod' ? [MetricsModule] : [])`)
  are followed to the module each is; a condition read when the application
  runs (`process.env.MAIL`) stays `module-import-dynamic`
  (`fixtures/nest-followed-tokens`).
- **A module of a package that is not installed** (P264). An `imports:` entry
  whose class is imported from a package the repository has not installed
  (`import { BullModule } from '@nestjs/bullmq'`) is no computed import: it is
  read as the module its import names, of the package its specifier names,
  as an installed package's module is - so the tokens a known module provides
  (`ClientsModule.register([{ name: 'EVENTS' }])`) are provided - and said by a
  `module-import-not-installed` row naming the package, since its class is not
  there to read. `module-import-dynamic` is kept for an import computed when
  the application runs.
- **The address.** Read by the server's own address reading, the one every
  request between services gets: `process.env.ORDERS_URL`, a configuration
  service's `get('ORDERS_URL')`, a constant. A setting goes to the service that
  claims it under `services[].baseUrlEnv`, or to the one its values name (P77);
  a host written in the URL goes to the service `services[].hosts` says is
  reached there, and another host is a third party. A join through a value the
  deployment does not give is `heuristic` and says so in a
  `base-url-from-files` row; a setting nothing places is `unknown-base-url-env`,
  as for any request. Only the service the link names is asked; a path it does
  not declare is `procedure-not-found`, naming both services asked. A link
  at a port of this machine where a service is heard only by its framework's
  assumed default is placed at that service only where it declares the
  procedure, or, for a gRPC method, implements the method's service (P305).
- **tRPC's links**, in the browser as in a server: the last link of
  `links: [...]` sends (`httpBatchLink`, `httpLink`, `httpBatchStreamLink`,
  `httpSubscriptionLink`), the links in front of it are stepped over, and
  `splitLink({ true, false })` sends where its branches agree. A proxy whose
  factory is handed no link - `createTRPCReact()`, `useTRPC()`, a client handed
  to a provider - sends where the repository's own chains of links send, when
  they all send to one address (`meta.link.from: repository`). Branches or
  chains that send to different addresses, or a last link this does not read,
  are `procedure-link-dynamic`.
- **A WebSocket link** (`wsLink`) opens a socket whose address is the WebSocket
  client's, which is not read: a subscription sent through one, or any request
  through a client whose only link is one, is `procedure-link-socket` and is
  joined as a request with no link is.
- **Both halves at once.** A repository the browser half reads as well has its
  calls read there first; the server's pass leaves those sites alone, so no
  call is two requests. A receiver the calls reader could not type because the
  client is `any` is no longer a `call-dynamic-receiver` row once the call is
  read as a request.
- **A setting nothing places** is evidence of a repository that is not here,
  as for any request rooted at it: `doctor`'s *Probably missing* counts the
  link's setting and the hosts its values name (P247).

**An Angular application's client** is read by the same reader too (P247): a
tRPC or oRPC client made at the top of a module, or provided for a token and
injected, called from a component's or a service's method, is a `ui_api_call`
of kind `rpc`, its link read by the Angular reader's address reading.

### Workflows written as state machines

A state machine written in the Amazon States Language is the order a project's
steps happen in, written down. Every repository a server reader reads is also
searched for definitions kept as files of their own - `*.asl.json`,
`*.asl.yaml`, `*.asl.yml`, the convention the public samples and editors use -
and each is drawn as a way in of kind `workflow`. Nothing to configure.

- **The machine** is an entry, `entry:<service>:workflow:<name>`, that `handles`
  its `StartAt` state. `flow workflow:<name>` names it.
- **Each state** is a `function` node of kind `state`, with the state's type in
  `meta.stateType` and its id `<service>#<file>:<workflow>/<state>`. A state
  nested in a `Parallel` branch or a `Map` processor is a node like any other,
  with `meta.scope` saying where it sits. What a state is given and passes on -
  `Parameters`/`Arguments`, `ResultSelector`, `ResultPath`, `InputPath`,
  `OutputPath`, `Output`, `Assign` - and its `Retry` are kept on the node as
  written, so `--detail 2` shows them. Nothing is evaluated.
- **Every transition** is a `calls` edge from one state to the next, and
  `meta.transitions` on it says which way it is: `next`, `choice` (with the rule
  as written), `default`, `catch` (with the errors), `branch` (with its index)
  or `item-processor`. Two ways between the same pair of states - a rule and the
  default both going to one state - are one edge listing both. Every branch is
  drawn and none is preferred.
- **A task that starts another workflow** (`states:startExecution`, with
  `.sync`, `.sync:2` and `.waitForTaskToken`, and the SDK's `sfn` spelling) is
  joined to that workflow's entry by the name in its `StateMachineArn`, in
  whichever service declares it, the way a publisher and a consumer meet on a
  channel's name.
- **A task that invokes a function** (`lambda:invoke` with `FunctionName` as a
  name, a partial ARN or a full one, or the function's ARN as the `Resource`)
  carries a reference to the function by its deployed name, `invoke:<name>`, and
  the linker joins it to the `invoke` entry of that name in whichever service
  deploys it (see [Functions and routes declared in
  Terraform](#functions-and-routes-declared-in-terraform)). A name no configured
  service deploys is a `reference-not-found` row.
- **A task that reads or writes a table** (`dynamodb:getItem`, `putItem`,
  `updateItem`, `deleteItem`, and through the SDK `query`, `scan` and the batch
  and transaction calls) is a `db_query` on that table. A write - `putItem`,
  `updateItem`, `deleteItem`, `batchWriteItem`, `transactWriteItems`, optimised
  or `aws-sdk:` - is also a producer at the step onto `dynamodb/<table>`, kept
  only where some service declares the table's stream, exactly as a function's
  write is ("A write to a table is a publish only where its stream is"): so a workflow's write reaches the function the
  stream runs. A transaction's `ConditionCheck` writes nothing and names no
  table (P55). A batch or a transaction whose whole list is chosen at run
  time - `RequestItems.$`, `TransactItems.$`, or the list as a JSONata
  expression - names no table, and is one `workflow-target-dynamic` row for
  the state, naming that field (P62).
- **A task that puts a record on a stream** (`aws-sdk:kinesis:putRecord`,
  `putRecords`, by `StreamName` or `StreamARN`) is a producer onto
  `kinesis/<stream>`, joined to a mapping from that stream by name (P55).
- **A task that sends a message** (`sqs:sendMessage`, `sns:publish`,
  `events:putEvents`, their batch forms, and the `aws-sdk:` spellings) is a
  producer at the step, the way a call that sends is one in code, `static`,
  with an `emits` edge onto each channel it names: `sqs/<queue>`,
  `sns/<topic>`, `eventbridge/<bus>/<source>/<detail type>`, the bus an entry
  leaves out written `default`. The message it is given is kept as written on
  that edge, `meta.payload` (`{ "MessageBody.$": "$.notice" }`). The channel is
  spelled the way the subscriber a deployment declares spells it (see
  [Subscribers declared in Terraform](#subscribers-declared-in-terraform)), so a
  mapping from the queue, a subscription to the topic or a rule on the bus, in
  any repository, is joined to the step by name. An event whose source or
  detail type is chosen at run time names no channel and is a row, like any
  other name that is not written.
- **Any other integration** - `aws-sdk:s3:putObject`, `glue:startJobRun.sync` -
  is a step whose `meta.task` says the service, the action and how the state
  waits for it. It joins nothing, and is still in every walk.

**What is never guessed.** A name the definition does not state is a row, and no
edge: `workflow-target-dynamic` where the state chooses it at run time (a
`.$` path, a `States.` intrinsic, a JSONata `{% %}` expression), which is
nothing to fix; `workflow-template-unbound` where it is a `${...}` placeholder
that whatever deploys the definition fills in first; and
`workflow-target-unreadable` where the field is missing or names nothing. A
placeholder standing only for the region or the account in front of a written
name - `arn:aws:lambda:${AWS::Region}:${AWS::AccountId}:function:notify-borrower`
- still names the function.

**What a definition on its own cannot say** is the name it is deployed under. So
a workflow read from a file is named after the file - `loan-approval.asl.json`
is `loan-approval` - its entry says `meta.nameFrom: "file-name"`, a
`workflow-named-by-file` row says so, and every join made to it by that name is
`heuristic` rather than `static`. Two definitions in one service with one file
name are a `workflow-name-duplicate` row, and only the first is drawn. A file
that does not parse, or parses into something with no `StartAt` and `States`,
is one `workflow-definition-unreadable` row and nothing else; a definition that
names a state that is not there is drawn as written beside a
`workflow-definition-invalid` row (`fixtures/stepfunctions-asl-files`).

A definition file is stamped with the sources, so changing one rebuilds its
service.

#### A state machine declared in Terraform

Where the repository's Terraform declares the machine -
`aws_sfn_state_machine`, directly, through a local module, or through
`terraform-aws-modules/step-functions/aws`, which ships described - the
workflow is read from there, under the `name` the machine is deployed with,
evaluated: `name = "${var.prefix}-loan-approval"` is `lending-loan-approval`,
whatever the definition's file is called. Its entry says
`meta.nameFrom: "deployment"`, `meta.declaredAs` and `meta.declaredIn` say
where, and every join made to it by name is `static`. The definition is read
however it is written, followed back through any variable or local that only
hands it on:

| Written as | Read as | Placed on the lines of |
|---|---|---|
| `file("${path.module}/loan-approval.asl.json")` | the file | the file |
| `templatefile("loan-renewal.asl.json", { ... })` | the template, rendered with the variables it is handed, directives included | the template |
| `jsonencode({ ... })` | the value | the `.tf` file, each state where its key is written |
| a heredoc, or a quoted string | the text, rendered | the `.tf` file |
| `jsonencode(yamldecode(file(...)))`, `jsondecode` likewise | the file, in the format the decoder names | the file |

A value that is not text yet - a template variable holding
`aws_lambda_function.x.arn`, `module.f.lambda_function_arn` or
`aws_sfn_state_machine.y.arn`, a `Resource = aws_lambda_function.x.arn` inside
`jsonencode`, an interpolation in a heredoc - is left in the definition as a
placeholder, and the deployment fills it with what it addresses: the deployed
name of the function, the workflow, the table, the queue, the topic or the bus
it refers to, created or looked up by a `data` block. So a task names its
function through Terraform as plainly as by a literal, and its edge is `static`
where every name resolved. A placeholder the files do not settle - a variable
with no default and no variable file - stays unfilled, and the step that uses
it is one `workflow-template-unbound` row and no edge; the rest of the workflow
is drawn.

A definition that is also named `*.asl.json` is read once, by the deployment
that loads it, and not a second time under its file's name. A machine whose
name is not read is drawn keyed by its declaration, which nothing can join to,
beside a `workflow-name-unread` row saying what to set; a definition that
cannot be read at all - a path or a directive the files do not settle - is one
`workflow-definition-not-loaded` row and nothing else. Every file `file()`,
`templatefile()` or `fileexists()` opened while the configuration was read is
stamped with the sources, by the path the evaluator was handed - built through a
local or a variable as readily as written out - so changing it rebuilds the
service (`fixtures/stepfunctions-terraform`,
`fixtures/multi-repo-stepfunctions`).

What starts a machine - a schedule, an event rule, another service's code - is
joined to the same entry, `workflow:<deployed name>`, as those are read.

#### Walking a workflow

`flow workflow:<name>` takes, at each step, what the step does first - the
function it invokes, the table it writes - and then where control goes next in
the order it goes there: a `Parallel`'s branches, a `Map`'s processor, each
`Choice` rule and its `Default`, `Next`, and each `Catch` last, wherever each is
written in the file. Without `--depth`, a walk from a workflow goes one hop per
step the workflow has, which is enough to reach its last step along the
longest way through it, and the usual eight beyond that, into whatever the
deepest step reaches; `--max-nodes` still bounds what is printed. `impact`
without `--depth` is lengthened the same way, read backwards: a walk up from a
handler climbs a workflow one step at a time from whichever step reaches it, so
it goes the usual eight hops and one more for every step it climbs, and reaches
whatever starts the workflow - a route in another repository, a rule, another
workflow - without being told how far (`fixtures/multi-repo-stepfunctions`).
The `impact` tool of the graph server does the same from its own twelve.

### Code that starts a workflow or a function

A handler that starts a state machine or invokes another function names it by
the name it is deployed under, and the call is joined to the `workflow` or
`invoke` entry of that name, in whichever service deploys it, the way a step of
a workflow is. So `flow 'POST /loans'` goes on from the handler into the
workflow it starts and every function that workflow invokes. The call is drawn
as a producer labelled with what it does and the name - `start
lending-loan-approval`, `invoke lending-hold-copies` - that carries a reference
(`meta.reaches`) the linker joins, and never as a channel: a workflow or a
function has exactly one receiver, which the deployment names.

**Through the SDK** (see [The AWS SDK](#the-aws-sdk)):

| Operation | Starts | Name from | Recorded as |
|---|---|---|---|
| Step Functions `StartExecution` | the workflow | `stateMachineArn`, its version or alias dropped | `start` |
| Step Functions `StartSyncExecution` | the workflow, and waits for it | `stateMachineArn` | `start-sync` |
| Lambda `Invoke` | the function | `FunctionName`: a name, a partial or a full ARN, a `name:alias` | `invoke`, or `invoke-async` where `InvocationType` is `Event` (`invoke-dry-run` for `DryRun`) |
| Step Functions `SendTaskSuccess`, `SendTaskFailure` | nothing: it answers a run waiting on a `.waitForTaskToken` step | - | `task-success`, `task-failure`, a leaf on the handler that joins nothing, because a token names a run and no workflow |

A name read from `process.env` is completed from the deployment exactly as a
queue's is: the call waits on the variable (`meta.awaiting`, and a
`start-from-environment` row), and where a function whose Terraform sets it -
`LOAN_APPROVAL_ARN = aws_sfn_state_machine.loan_approval.arn` - runs the call,
the name is that workflow's and the row goes (`fixtures/start-workflow-sdk`).

**Through a helper whose source is read.** Where the call is inside a method or
a function of the project's own - in a workspace package, one installed, or the
service itself - and the name it starts is that helper's parameter, the start is
the caller's: each call of the helper is followed out, the argument passed there
is read as the name would have been, and the start is drawn at that call, in the
caller. A caller that is itself handing the name on is followed further. Nothing
is drawn inside the helper unless nothing calls it, a call may land in another
implementation, or a caller's argument reads less than the helper's own: a
caller is drawn on only where it says as much as the helper does, so following
a value out is never worse than leaving it where it is written. This is the forwarding every reader shares - a shared
HTTP client's requests get it too - and it follows a method through its
receiver, and a function written `function start(arn)` or `const start = (arn)
=> …` called by its name, by a name it was imported as, or through its module's
namespace (`fixtures/start-workflow-function-helper`). A request followed out to
a caller whose value is not read keeps the address it states: a hole that fills
one segment stays a route parameter, and one that fills part of a segment -
`bot${token}` - leaves the request in the helper, `static`, with the caller's
call into it (`fixtures/nest-helper-keeps-request`).

**Through a helper whose source is not here, described.** A package shared by
a project's services is often not installed where someone first reads one: a
private registry, a repository nobody here has cloned. `adapters.starters`
describes its call:

```jsonc
"starters": [{
  "module": "@library/orchestration",   // the package the helper is imported from
  "function": "run",                    // or "receiverType" and "method"
  "target": "workflow",                 // or "invoke"
  "name": [{ "kind": "argument", "index": 0 }],
  "names": { "Process.LoanApproval": "lending-loan-approval" }
}]
```

| Key | Means |
|---|---|
| `module` | the package. With `function`, the call is `run(...)` imported under that name or `orchestrator.run(...)` on anything imported from the package, matched on the import, so an absent package is matched as readily as an installed one. With `receiverType` and `method`, it is the package the receiver's class comes from |
| `function`, or `receiverType` and `method` | which call it is, as for a [`broker.custom`](#adapters) producer |
| `target` | `workflow` or `invoke`: what the name is the deployed name of |
| `name` | where the name is written, in any [locator](#where-the-channel-name-is-written), tried in order |
| `names` | optional: what the code says, to the deployed name, where the two differ. A key is what the name reads as, or the expression as written where that cannot be read - an enum member of a package that is not here is `Process.LoanApproval` |
| `kind` | optional: what the call is recorded as; `start` or `invoke` by default |

**A start addressed by a record made one call earlier.** Some helpers record
what to start in one call and start it in the next, by the record's id:

```ts
const run = await orchestrator.create({ process: Process.LoanApproval, loanId });
await orchestrator.start({ runId: run.id });
```

The second call is the start, and its arguments do not hold the name. The
`origin-call-argument` locator reads it from the first:

```jsonc
"starters": [{
  "module": "@library/orchestration",
  "function": "start",
  "target": "workflow",
  "name": [{ "kind": "origin-call-argument", "call": "create", "path": ["process"] }],
  "names": { "Process.LoanApproval": "lending-loan-approval" }
}]
```

| Key | Means |
|---|---|
| `call` | the call that made the record: a method on the same receiver as the start, or a function imported from the same module |
| `path` | properties inside that call's argument, as for `argument-path`; empty is the argument itself |
| `index` | optional: which argument of that call the path starts in, the first by default |

A value the start is handed - `run.id`, `id` from `const { id } = await
create(...)`, a `const` holding either - is followed back to the call that made
it. Only within the body the start is written in, only through `const`
bindings, and only to exactly one call of that name. Anything else - an id from
the request, a `let`, a record made in another function, two records either of
which could be the one, a path that ends at a parameter - reads as
`start-name-unread`, and nothing is guessed (`fixtures/start-workflow-by-record`).

**How far each join is trusted.** A name the code states and the deployment
confirms is `static`, whether the SDK, a read helper or a described one states
it. A name taken from a `names` table is `declared`: somebody wrote the mapping,
nothing here can check it, and a stale table must not read as proof - the same
level a service read from its OpenAPI document has. A deployed name is never
guessed from an enum member's spelling; a convention can be written in `names`,
and is never inferred.

It is a description of its own rather than a `broker.custom` producer because
what it describes is not a message. Described as a publish, every state machine
would be a channel and every function a consumer of one, and `dead` and the
reverse walk would answer about them in channel terms.

**`doctor` says which helper to describe.** A call from the handler of a
deployed function into a package whose source is not read has the shape of a
start nobody has described when one of these holds, tried in order:

| The package | The call |
|---|---|
| is not installed | is handed an id - `id`, `runId`, `executionArn` - read off what a call into the same package returned earlier in the same body |
| is installed with its declared types only | is declared in types that import a client that starts something: Step Functions or Lambda, version 3 or 2 |

A call handed a string or a member of an enum and nothing else is not enough:
error builders, response mappers and code converters are handed exactly that,
and start nothing. Each shape is one `starter-undescribed` row per package and
function, at the first call, with the description to write in the hint and in
`meta.description`: an `origin-call-argument` locator pointing at the call that
made the id, where there is one, and the `target` the client's types say where
they say one. Filling in the deployed name is left to you. A call another
reader already drew - a request, a query - is not reported. Making the
package's source readable here answers the row as well
(`fixtures/start-workflow-by-record`).

A described call is read, so it leaves no `call-dynamic-receiver` row: the call
graph writes one for a receiver it cannot type, as every call into a package
that is not here has, and takes it back once a description - a starter, or a
broker producer - reads the call. An undescribed one keeps it.

---

## Annotations

From `@flowatlas/markers`, for the places static reading is blind. An annotated
edge is recorded with `confidence: "marker"`, so it is always clear which edges
were told rather than found.

```ts
import { CallsService } from '@flowatlas/markers';

@CallsService('admin-api', 'POST /orders')
async submit(order: Order) {
  return this.transport.send(this.route, order);
}
```

Code that takes no decorator — a function, a worker's handler, a browser
method — says the same thing in its documentation comment:

```ts
/** @flowatlas-calls catalog GET /items */     // a service, a verb and a path
export const loadItems = (path: string) => fetch(path);

/** @flowatlas-calls GET /orders */            // browser only: no service
orders(path: string) { return this.http.get(path); }
```

The service is a configured name or one of its `services[].aliases`. On a
browser method or function (Angular and React) it is asked before `apiTarget`
or anything else, and the request joins there or is a `marker-service-unknown`
/ `marker-route-not-found` row; without a service the request goes wherever its
settings key says, as a read address would. The server readers take only the
form with a service. A tag is read on one line, and one with no verb in first
or second place names no request.

An annotation wins over what the settings key would have said, and adds no
second edge. One naming a service or a route that does not exist is reported and
the automatic answer is kept, so a stale annotation degrades rather than lies.

**Naming more than one.** `@Emits`, `@Consumes` and the routes of
`@CallsService` take a name, several names, or a list of them, and all of the
forms mean what a stack of single annotations means:

```ts
import { CART_CHANNELS } from '@acme/events';   // ['cart:joined', 'cart:left'] as const

@Emits('cart:joined', 'cart:left')              // several arguments
@Emits(['cart:joined', 'cart:left'])            // a list written in place
@Emits(CART_CHANNELS)                           // a catalogue, read through the const
@CallsService('orders', 'POST /orders', 'GET /orders/:id')
```

A catalogue resolves whether or not it is `as const`, and whether or not it is
readonly: what matters is that the array is *written down* where the reader can
see it. One assembled — `[...BASE, 'cart:left']`, or `NAMES.map(...)` — is read
at run time and cannot be followed, and says so rather than resolving to
nothing. `@FlowEntry` takes exactly one name, deliberately: an entry point is
where one flow begins.

**A channel with a part not read** is named the way the graph spells it:
`@Emits('order:${…}:opened')` for the channel a publish to
`` `order:${id}:opened` `` lands on (R183). A `*` in a marker's name is a
character, as everywhere else: `@Consumes('order:*:opened')` names a channel of
that very name, which a publish built from a template never reaches.

**Where an annotation lands (R202).** Where the readers drew what an
annotation names, it lands there. A `@Consumes` on a handler drawn on each
transport its hybrid application connects (R194) is joined on each of those
consumers, with no plain consumer beside them. A name of an event the service
emits or listens to in one process (P408) is that bus's channel, the
service's own (`order.created@shop`), published or heard by an end of the
bus, so a pattern of the bus selects it; a name nothing in the process uses is
the channel every service shares by name, as before. A `@Consumes` spelling
the key of a binding on a topic exchange (P411) - `order.*`, its channel drawn
`order.* (exchange orders)` - says what the code says: no second consumer is
drawn, and `doctor` says to remove it. A marker cannot name a transport, so
one on a handler drawn on several is joined on all of them.

**An argument that names nothing is reported, never dropped.** `doctor` says
which of the three it was: `marker-unknown-arg` for an argument the resolver
could not follow, `marker-arg-not-a-name` for one that resolved to something
that is not a string or a list of them, and `marker-names-nothing` for an
annotation that was given arguments and named nothing by the end of them. An
annotation that fails quietly is worse than no annotation, because the person
who wrote it believes the tool agreed with them.

---

## Environment

| Variable | Does |
|---|---|
| `FLOWATLAS_PIN_<SERVICE>` | with `check --env` and `diff --env`: the ref a service runs, over the pins file and under `--pin`; the service name upper-cased, every character that is not a letter or digit `_` |
| `NO_COLOR` | any value turns colour off everywhere, the same as `--no-color` |
| `FLOWATLAS_UPSTREAM` | `off` stops `doctor` and `start_here` saying a checkout is behind its upstream branch (`checkout-behind`, `behind`): for a report that must not depend on what the checkout last fetched |
| `FLOWATLAS_LOG_QUESTIONS` | `1` turns the [question log](#the-question-log) on, as `"log": { "questions": true }` does; any other value, or none, leaves the configuration to decide (off by default) |
| `GITHUB_TOKEN`, then `GH_TOKEN` | the token `pull` sends for a `gh:owner/repo/artifact` source; with neither, the `gh` command's own login (`gh auth token`) |
| the variable `remote.tokenEnv` names | the token `pull` sends to an `https://` source, as `Authorization: Bearer`, and never to another origin after a redirect ([team.md](team.md)) |
| `NODE_OPTIONS` | a heap limit already on it (`--max-old-space-size`) wins over the share of the machine `build` asks for each repository read; `--heap` does too |
| `CLAUDE_PROJECT_DIR` | set by Claude Code when it runs the hooks `agents install --hook` writes: where they find the index each one reads; without it, the working directory the hook call names |

Nothing else in the environment changes what the tool does. The GitHub Action
reads its inputs and the runner's own variables (`GITHUB_EVENT_PATH`,
`GITHUB_OUTPUT` and the like); see [ci.md](ci.md).
