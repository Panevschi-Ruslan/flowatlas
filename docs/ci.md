# Running flowatlas in CI

One job, and a decision about how strict to be on the first day.

`flowatlas doctor` reads a graph and answers in six sections. Without `--strict`
it reports and exits 0, because a report is not a failure. With `--strict` it
fails a build on four things and nothing else:

- an annotation that is wrong,
- a contract error between two repositories,
- a violation of an architecture rule at `error` the baseline does not hold,
- more unresolved places than the project has accepted.

Everything else is printed and costs nothing.

With one exception, which is not about how strict you asked it to be. Four
graphs are refused with exit 2 — the code that has always meant "the check could
not be run" — with or without `--strict`:

- a graph that holds nothing;
- a graph whose build recorded that a repository could not be read;
- a graph a service was read into and contributed nothing to;
- a graph where most of one service's ways in have no handler that was read.
  The growth check sees a change only when the change adds a row, and a change
  inside a body nobody read never does, so for that service the gate would be
  blind rather than lax. It is decided service by service, so a service read end
  to end cannot carry a hollow one past the check, and `doctor` prints the two
  numbers, found and read, above the rows. A few unread handlers among many read
  ones are ordinary rows.

A job that treats 2 as a failure is treating it correctly: the reading is broken
rather than the project, and 0 over one of those graphs is a clean bill of health
on something nobody read. `--accept` refuses the same four, so a baseline can
never be written over one.

## What to turn on first

Almost no project can adopt all four on the first day, and one that fails on
every branch is switched off within a week. Turn them on in the order the
numbers allow.

Start by seeing where you stand:

```sh
flowatlas build
flowatlas doctor
```

The last line says it in one sentence:

```
unresolved: total=40 (missing) · markers: errors=0 warnings=0 · desync=0 · contracts: errors=1 ignored=0 · rules: errors=0 new=0 · exit=0
```

Read it as four separate decisions.

**Annotations.** `markers: errors=0` means every `@CallsService`, `@Emits` and
`@Consumes` in the project is true. If that is your number, it costs nothing to
keep it that way, and it is the check that catches an annotation left behind by
a rename.

**Unresolved growth.** Accept what is there today:

```sh
flowatlas doctor --accept
git add flowatlas.baseline.json && git commit -m "flowatlas: accept what is unresolved today"
```

The baseline is a decision your team made, so it is committed like a lockfile.
It counts places rather than rows and names each by where it is and what it is,
never by which line it sits on, so a reformat does not fail a build. It leaves
out the rows that describe what static reading cannot see: no edit removes one,
so growing on them would fail a build nobody can fix.

After an update of flowatlas new rows may be what the new version reads in code
nobody changed. `doctor --strict` then says beside them that another version
accepted the baseline, with the command that accepts them after a look; it still
fails (R242).

A gap that will never be fixed can be accepted on its own rather than counted,
with a note saying why: `flowatlas accept <reason> --service <name> --note '…'`,
or by rule with `--path` or a file glob. `doctor` then leaves it out of every
count, including the growth check. It writes `accepted.json` beside `graph.db`,
in the configured output; for the job to see it, commit that file too, even if
the rest of the output directory is ignored.

**Contracts.** These are the ones a project usually has a backlog of. If
`contracts: errors=N` with N large, leave them out until they have been read:

```sh
flowatlas doctor --strict --no-contracts
```

and turn them on by deleting that flag once N is 0.

An update from 0.8.1 or earlier may bring errors with no change to the code: the
types of a repository's own packages are compared now without being listed in
`sharedPackages` (R256). `contracts` and `doctor` say in one line how many of the
findings those are. They are real and count at once. To look at them later, set
`"types": { "localPackages": false }`, which 0.8.1 and earlier do not accept: update
every machine that reads the configuration first.

**Architecture rules.** Write down the rules the team already believes are
true - a frontend reaching only its gateway, one owner per table - under
`rules` in `flowatlas.config.json` (the CLI reference has the four shapes), and
look before anything fails:

```sh
flowatlas rules --list      # how many nodes each side of each rule selects
flowatlas rules             # each violation, where it crosses, and why the rule exists
```

A side that selects nothing is a typo, and is listed as not checked rather than
passed. Turn them on in this order: first as `severity: "warning"` while the
violations are read; then accept what is real and planned for, with a note
(`flowatlas accept rule:<name> --service <name> --note '…'`) or by
`flowatlas doctor --accept`, which writes their keys into the baseline; then
`error`, so `doctor --strict` fails on a new one. A violation along a guessed
edge is shown and never fails a run until `rulesSettings.failOnHeuristic` says
so - leave it off until the guesses are rare.

**Findings.** `flowatlas findings` lists what looks broken between the
services, each row with its precision, and exits 0 unless asked. Start with
the kinds that are nearly always a defect where their evidence holds - a call
to a route that does not exist, a field read and never sent, a type of message
nothing publishes, a contract error:

```sh
flowatlas findings                  # read them first
flowatlas findings --fail-on high   # then fail on a high-precision finding
```

`--fail-on medium` adds the settings no deployment sets, likely N+1 loops and
one-ended channels; `low` adds unguarded routes, which an internal service
often has by design. A row whose evidence did not hold is never listed: it is
counted under `held back` with why.

## The job

```yaml
name: flowatlas

on:
  push:
    branches: [main]
  pull_request:

jobs:
  flowatlas:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0          # `flowatlas diff` needs the history

      - uses: actions/setup-node@v7
        with:
          node-version: 22

      # Every repository the configuration names has to be on disk, and each
      # needs its own dependencies: the type checker resolves against them, and
      # without them a repository reads as though half its code were missing.
      - run: npm ci

      - run: npx @flowatlas/cli build
      - run: npx @flowatlas/cli doctor --strict --no-contracts --format github
      # Pages whose doc blocks no longer say what the graph says.
      - run: npx @flowatlas/cli docs --check --format github
      # The architecture rules on their own, once they are at error; doctor
      # --strict already fails on a new violation, so this is for a report.
      - run: npx @flowatlas/cli rules --format github --fail-on error
      # What looks broken between the services, failing on the surest kinds.
      - run: npx @flowatlas/cli findings --fail-on high
```

`--format github` prints one `::error file=…,line=…::` per finding, so they
appear against the lines that caused them rather than only in the log.

**Docs.** A page that names a flow in a doc block (see
[`flowatlas docs`](CLI.md#flowatlas-docs-paths)) is checked like code:
`docs --check` exits 1 when a flow a block describes gained or lost a step
since the block was written, when its id names nothing any more, or when it
names more than one thing, and `--format github` puts a `::warning` at the
block's opening line. The fix is `flowatlas docs --write`, committed with the
change; a reformat or a line moved never fails it, because the fingerprint is
of the steps, not of the text. Set `docs.files` in the configuration to read
only the pages that hold blocks.

## Code scanning

Workflow annotations vanish with the job and cannot be dismissed. A SARIF log
is the same findings in the format code scanning keeps: each result on the line
it is about in the pull request, an alert that stays open while the finding is
there, closes when it is fixed, and can be dismissed with a reason.

```yaml
name: flowatlas code scanning

on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read
  security-events: write    # what the upload needs

jobs:
  scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 22
      - run: npm ci

      - run: npx @flowatlas/cli build
      - run: npx @flowatlas/cli contracts --format sarif --output contracts.sarif
      # Last, because --strict is the step that fails the job.
      - run: npx @flowatlas/cli doctor --strict --format sarif --output doctor.sarif

      # always(): a failing gate still uploads what it found.
      - if: always()
        uses: github/codeql-action/upload-sarif@v4
        with:
          sarif_file: doctor.sarif
          category: flowatlas/doctor/
      - if: always()
        uses: github/codeql-action/upload-sarif@v4
        with:
          sarif_file: contracts.sarif
          category: flowatlas/contracts/
```

One file and one `category` per command. Each log already carries its
category (`automationDetails.id`, `flowatlas/<command>/`); the step names the
same one. Code scanning replaces a category's alerts on each upload, so one
category per command is what keeps the doctor's alerts open on a run that
uploaded only contracts. `findings`, `rules`, `dead`, `cycles`, `diff`,
`check`, `spec diff` and `spec --against` take `--format sarif --output <file>`
the same way; `findings` writes each kind as a `finding/<kind>` rule whose
level follows its precision (`high` an error, `medium` a warning, `low` a
note), and `dead` is notes only, worth uploading once its rows have been read.

The format decides no exit code: `doctor --strict` fails on what it always
failed on, and `contracts` only with `--fail-on`. Each result's fingerprint is
made of the key the baseline already uses, never a line, so a reformat keeps an
alert open. A contract finding, which no baseline holds, is known as `diff`
knows it: by its two ends and the functions they stand in, the kind, the type
and the field. Results with one key are numbered in the order of the file, so
where one of them goes, those below it take the number before. One thing still
follows its line: a rule violation or an unused row of a function with no name
of its own, a route written in place (`POST /checkout@14`). A row the baseline holds is marked `unchanged`, and a gap or rule
violation `accepted.json` names, or a contract finding `@ContractIgnore`
excuses, is written suppressed with the note it was accepted with, so it shows
as dismissed rather than new.

**A project in several repositories.** Paths are written as the
configuration's directory sees them (`billing/src/invoices/x.ts`), which is
right when the configuration sits at the root of one checkout holding every
service. When each repository uploads to itself, run the command once per
repository with `--sarif-root <that checkout>`: paths are then relative to it,
and a result whose place is in another repository is left out of that log and
counted in a notification, to be uploaded by the job of the repository it
belongs to.

The upload is GitHub's feature, not a flowatlas service: the tool writes a
file, and the workflow decides where it goes. Any code host that reads SARIF
2.1.0 reads the same file.

## On a pull request

### The action

One step, in the repository that holds the configuration:

```yaml
on: pull_request
permissions:
  contents: read
  pull-requests: write          # the comment
jobs:
  flowatlas:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: Panevschi-Ruslan/flowatlas/action@v0.8.1
        with:
          repositories: |
            orders=acme/orders
            billing=acme/billing@main
          token: ${{ secrets.FLOWATLAS_READ_TOKEN }}   # can read those repositories
```

It installs flowatlas at the action's own version, clones every other service the configuration names into the
directory the configuration expects (one it cannot fetch is named, and the run
fails: flowatlas reads no project with a service missing), restores the base graphs from
the cache under the commits compared with, runs `flowatlas diff --format comment`, and keeps
**one comment** on the pull request up to date: found by a marker that names the
configuration, so a repository with two projects keeps two, and written by the
action's own token. The marker can be computed from the configuration, so a
comment somebody else wrote with it in is never the one updated: with a
person's token the comment must be that person's (`GET /user` names them), and
with the job's `github.token` or an app's token, which cannot ask who they are,
it must be a bot's (`github-actions[bot]`, `<app>[bot]`). The comment opens
with three lines:

```
Reaches 5 ways in, in 3 services.
1 new contract break · 1 new rule break · 2 docs made stale
Verdict: unsafe
```

and the whole report under them. With nothing to say it posts nothing, and
updates a comment it posted before to say nothing changed. The job summary gets
the same text every time, which is where a pull request from a fork is told:
its token cannot comment.

| Input | Default | Does |
|---|---|---|
| `config` | `flowatlas.config.json` | the configuration, relative to the repository |
| `base` | the pull request's base | the commit to compare against, or a branch or tag; a repository the action clones is compared with the commit cloned |
| `repositories` | none | the services not in this checkout, `name=owner/repo` or `name=owner/repo@ref`, one a line |
| `token` | `github.token` | reads those repositories and comments; the default reads this one only |
| `comment` | `update` | `update` one comment, post a `new` one each time, or `off` |
| `comment-when` | `changes` | or `always` |
| `fail-on` | `contract-break,rule-break` | fail the check on new breaks of these kinds - `broken-call` too, a call between the services the branch leaves landing nowhere (P384), and `api-break`, an API or message change a consumer in the project feels (P390) - or `stale-docs` for doc blocks this branch makes stale; empty never fails |
| `sarif` | `false` | also upload the new and fixed findings to code scanning; the job then needs `security-events: write` too, and `actions: read` in a private repository |
| `api` | `true` | list the API changes (`diff --spec`), each weighed by the consumers it meets, with the flows to them (P390); `false` leaves the list out, unless `fail-on` has `api-break`, and the changes are still counted and weighed in the verdict (R240) |
| `docs-check` | `true` | also `flowatlas docs --check`, as annotations, against the branch's graph `diff` built (`--head-db`); it fails nothing by itself, and one that cannot run is said under the comment |
| `install` | `none` | `ci` runs `npm ci --ignore-scripts` in each repository first, for types the checker can follow |
| `version` | the action's | the flowatlas version to install |

Outputs: `verdict`, `reaches`, `contract-breaks`, `rule-breaks`, `stale-docs`,
`api-breaks`, `comment-url`.

A step that asks `verdict == 'unsafe'` misses a break where a part of the base came
from a graph of another configuration: the verdict is `unknown` then (R261). Ask
`verdict != 'safe'`, or whether any of `contract-breaks`, `rule-breaks` and `api-breaks`
is not `'0'`: they count what was found whatever the verdict is.

**What each repository is compared with.** The pull request changes the
repository it is in, so that one is compared with `base`, fetched when the
checkout does not have it. A repository the action clones is the same on both
sides, and its base is the commit cloned. Another one the workflow checks out
itself is compared with `base` too and has to have it: nothing is fetched into
it. A service that could not be read at its base is named in the log with what
to do, the verdict is `unknown`, and `fail-on` fails the check. Services that are
folders of one repository are compared with its base, all of them, and need no
`repositories`.

When the pull request is in a superproject and the services are its submodules,
each is compared with the commit the superproject's base records for it. Give
`actions/checkout` `submodules: recursive`, with a token that reads them, and leave
them out of `repositories`: a submodule at any other commit than the pull request
records is not the change, so nothing is compared then. The recorded commits of
the base are fetched where the checkout does not have them.

**It compares only a change it can see.** For a pull request, the checkout of
its repository has to be at the pull request: its last commit, its merge commit,
or a commit that comes after it. On `pull_request` `actions/checkout` does that
by itself. On `pull_request_target` it takes the default branch, so nothing of
the change is there: the verdict is `unknown`, and the log says which commit is
checked out and what to do. It is `unknown` too when no service is the pull
request's repository, going by each checkout's `origin`: a pull request in a
repository that holds only the configuration, or a checkout from a mirror with
another name.

**What it touches.** The action clones only where there is nothing, or an empty
folder. A checkout that was there before it keeps its files, its commit, its
branches and its depth; what is added is refs under `refs/flowatlas/`. On a
runner that keeps its workspace the clones of an earlier run are used as they
are, and the log and the comment say that they may be old: clean the workspace
first.

The docs check never fails a pull request for a block that was stale before
it: those are annotations, like the rest. `fail-on: stale-docs` fails it on
the blocks the branch itself makes stale, the `stale-docs` the comment and the
output count.

The other repositories are cloned with the token as an `Authorization` header
handed to git through its environment (`GIT_CONFIG_COUNT`, git 2.31 or later),
the way `actions/checkout` sends it: never in the remote's address, so it is not
left in a clone's `.git/config` on a runner that keeps its workspace, and never
on a command line, and masked in the log.

**Never run it with `pull_request_target` and `install: ci`.** flowatlas reads
code and never runs it, and the action never runs a repository's install
scripts, but `pull_request_target` hands a fork's code a token that can write.

The action lives in this repository's `action/` folder and is tagged with the
command, so the action and the flowatlas it installs never drift apart. That
folder is its source. The GitHub Marketplace lists only a repository that holds
an action and nothing else, so a listing is made from a copy of the folder,
which `scripts/action-mirror.mjs` writes at a release.

**Publishing the team's graph.** On a push to the main branch, `publish: true`
builds the graph and uploads it as the artifact `flowatlas-graph`, for
`flowatlas pull gh:owner/repo/flowatlas-graph` ([one graph for the
team](team.md)). `pull` takes only an artifact from a push that succeeded,
never one a pull request's run made.

### By hand

`flowatlas diff` answers the question a reviewer has, which is not which lines
moved:

```sh
flowatlas diff origin/main --format markdown --output diff.md
```

It reads each repository at its own commit through a detached worktree, so
uncommitted work is never touched, and it remembers each graph under the commit
that produced it, so the second run is much faster than the first.

The report has four parts. What changed, and what reaches it from anywhere in
the project — including a node that is gone, walked on the base graph, because a
removal nobody can see the effect of is the dangerous kind. What each of those
ways in does now that it did not before: under **Changed flows**, one Mermaid
sequence diagram per changed flow across the services, added steps in green,
removed ones in red with a cross, a changed request body named in a note, and
the same steps listed as text under it for a reader whose mail or client does
not render Mermaid. What the revision did to the contracts, sorted into new,
fixed (or not compared, where another version built the base or another
configuration was used for it), already there and
excused, and to the architecture rules the same way.
And which types changed shape. Where the project has doc blocks, **Docs this
branch makes stale** lists the ones that were true on the base and are not on
this branch, at their `file:line`, so the page is updated in the same pull
request.

The comment stays under `--max-chars` (60,000 by default; a GitHub comment
holds 65,536): the diagrams are dropped from the last one back, then whole
flows, each counted, and the line that says so names `diff.json`, which always
has every flow. `--max-diagrams` (5) and `--context` (3 unchanged steps on each
side of a change) keep a large branch readable, and `--no-diagrams` lists the
steps alone. Posting it is the workflow's job:

```sh
flowatlas diff origin/main --output diff.md
gh pr comment "$PR" --body-file diff.md
```

To see one flow's diagram locally, as the comment draws it without the marks:
`flowatlas flow "POST /orders" --format sequence`.

To fail only on a break this branch introduced:

```sh
flowatlas diff origin/main --fail-on-contract-break --fail-on-rule-break
```

`--fail-on-broken-call` (P384) fails on a call between the services the
branch breaks: a join the base side made that the head side loses (a route
renamed under a caller), or a new request to a route nothing serves, counted as
`check` counts them; each is printed as a `broken call:` line.
`--fail-on-api-break` (P390) fails on an API or message change a consumer in
the project feels - it reads the removed field, omits one now required, or
calls a route that is gone - and never on one only its kind calls breaking;
each is printed as an `api break:` line.

The second flag does for the architecture rules what the first does for the
contracts: the comment's **Rules** section sorts violations into new, fixed,
already there and excused, and only a new one at `error` fails the build.

A pre-existing error is somebody else's problem and an excused one is nobody's,
so neither stops the build.

## An API change

`flowatlas spec diff` writes each side's OpenAPI and AsyncAPI documents from
the graph in memory and sorts the change into kinds - `endpoint-removed`,
`request-property-added-required`, `response-property-removed`,
`channel-removed` and the rest ([the catalogue](CLI.md#flowatlas-spec-diff-base-ref-head-ref)) -
each with the callers in the project it breaks:

```sh
flowatlas spec diff origin/main --format markdown --output api.md
```

It exits 1 on a breaking change (`--fail-on error`, the default). A breaking
change nobody in the project calls, on a route nothing marks public, is a
warning that says so rather than a failure: removing a route only a forgotten
test called is not an outage. A route other people call from outside the
project is public; say so with `/** @flowatlas-public <why> */` on the handler
or under `doctor.publicRoutes`, and its breaking changes fail the job whoever
calls it. `--format sarif` uploads each change at the route it is about, its
callers as related locations. The same table can ride in the `diff` comment
with `flowatlas diff origin/main --spec`.

Each change is then weighed by what its consumers do with it (P390): an error
only where a consumer in the project reads the removed field, sends one now
invalid, omits one now required or calls a route that is gone; an info where
no consumer reads it, among the ones counted; a warning where one takes the
value whole or what it reads is not known (a response field is weighed by the
fields each browser client reads of the answer; a request whose client is not
read, a server's among them, is a warning and said so). A message change says which side to
deploy first. In SARIF, each flow from a way in to a consumer it breaks is a
code flow across repositories, and a removal is placed on the nearest line of
its file the branch keeps, or said in the summary where the file went, since
code scanning annotates only lines in the diff. A coverage line says how many
consumers in how many repositories were counted; consumers outside them are
unknown.

A repository that commits its own document can keep it honest. flowatlas never
writes into a repository it reads, so write the document under the output
(`flowatlas spec --service orders`, into `<output>/spec/`), copy it into the
repository yourself, commit it, and fail the job when it is out of date:

```sh
flowatlas spec --service orders --out orders/api --check
```

`--check` writes nothing, so it may read the committed copy inside the
repository, and exits 1 when a file there differs from what would be written
now, is missing, or is one the run no longer writes.

## A committed catalogue

A Backstage catalogue and a C4 model are kept by hand, and they rot where
nobody looks: the `consumesApis` and `dependsOn` a new call should have added.
`flowatlas export` writes both from the joins the graph made, and `--check`
keeps a committed copy true. Write under the output (never into a repository
the configuration reads), copy the files where the catalogue lives, commit
them, and fail the job when they are out of date:

```sh
flowatlas export backstage                      # into <output>/export/backstage/
cp .flowatlas/export/backstage/* catalog/bookshop/
flowatlas export backstage --out catalog/bookshop --check
flowatlas export structurizr --out docs/architecture --check
```

`--check` writes nothing and exits 1 when a file differs from what would be
written now, is missing, or is one the run no longer writes, printing the first
line each file gained and lost with the entity and field it is under:

```
gateway.yaml: differs
  + gateway spec.consumesApis: - orders-asyncapi
```

That is the relation the branch added; run the export again and commit the
files with the change. `catalog-locations.yaml` lists every entity file, so the
catalogue registers one location. What the code cannot say (owner, lifecycle,
system) comes from `services[].catalog` and is `unknown` until somebody writes
it; the run lists every such service.

## Before a deploy

A pull request is compared with `main`. A deploy should be compared with what
runs: `main` of another service is often ahead of what is deployed, so a branch
that agrees with it can still break production. `flowatlas check` reads every
service at the ref an environment runs and puts the one being shipped in its
place:

```sh
flowatlas check --env prod --service orders --head "$GITHUB_SHA" --format markdown --output check.md
```

The running versions come from a committed `flowatlas.deployed.json`, or from the
deploy job itself, which usually knows them already:

```sh
flowatlas check --env prod --service orders --head "$GITHUB_SHA" \
  --pin billing="$BILLING_RUNNING" --pin gateway="$GATEWAY_RUNNING"
# or: FLOWATLAS_PIN_BILLING=v2.3.1 FLOWATLAS_PIN_GATEWAY=4f1c2a9 flowatlas check --env prod --service orders
```

It exits 0 when deployable, 1 when deploying would introduce a contract error, a
violation of a rule at `error`, a call or channel left with nothing to join
(each named with the file and line of the end left behind), or a field of a body,
an answer or an event the other side still needs (named at both ends, with the
one to deploy first), and 2 when it cannot decide: a wrong ref, or a type or a
crossing that was read of what runs and is not of what ships (R241). Let the job
stop on 2 as on 1. What was not known before the deploy either is a note and
stops nothing. Problems already running in that environment are listed and never fail
the job. Several environments at once (`--env staging --env prod`) are one
section each, and the exit is the worst.

Every pinned ref must be in the checkout. Check every repository out with its
whole history and tags, or the run refuses rather than guess:

```yaml
- uses: actions/checkout@v7
  with: { repository: acme/billing, path: billing, fetch-depth: 0 }
- run: git -C billing fetch --tags
```

After the deploy, record what ran, by commit, and commit the file back (or keep
it in the pipeline's own store and pass `--pins`):

```sh
flowatlas deployed set prod orders "$GITHUB_SHA" --resolve
git commit -m "deployed orders to prod" flowatlas.deployed.json
```

`flowatlas deployed show` prints each environment's pins with their commits and
ages, and warns of a pin that names a branch, which moves.

## What traffic says

Everything above reads code. When a pipeline also has trace files of the service
running - an OTLP export from a test environment, a HAR from a browser run, an
X-Ray or Lambda export on AWS - `flowatlas observe` lays them over the graph and
adds them to `observed.json` beside `graph.db`. Nothing is sent anywhere.

```sh
flowatlas build
flowatlas observe traces/*.json --since 7d     # add a week of traffic, cut older hours
flowatlas doctor --strict-runtime              # fail on a failure the code does not declare
```

The rows it adds are `info` and move neither the exit code nor the baseline,
since traffic differs per environment and per week: `--strict-runtime` is the
switch for a team that wants the job to fail on a failure traffic answered that
the code does not declare, or one it declares that no request answered.
Two observed files, from before and after a deploy, compare without a build:

```sh
flowatlas observe --diff before/observed.json after/observed.json
```

which lists the ways in that got slower, fail more, are newly seen or no longer
seen. `flowatlas visualise --observed-diff before.json after.json` puts the same
on the page as a tab.

## Three things that will bite you otherwise

**Every repository needs its dependencies installed.** flowatlas reads types, and
a repository with no `node_modules` resolves nothing outside itself. It is still
read — what its own source states is read, and marked `heuristic` — and the run
says once, at the head of `doctor` and after `build`'s `missed · notes · findings` line, that
the read was partial. But a CI job is the one place the install costs nothing,
and a graph read with every type resolved is the one to gate on. Install without
running scripts if you must, and know that a client a postinstall script
generates is then absent either way.

**`fetch-depth: 0`.** A shallow clone has no `origin/main` to compare against,
and `diff` will tell you the ref was not found rather than guess.

When the services are git submodules of the repository checked out, ask for them
too, with their history: `diff main` reads each at the commit the superproject's
`main` records, which a shallow submodule does not hold.

```yaml
- uses: actions/checkout@v7
  with: { submodules: true, fetch-depth: 0 }   # `recursive` when submodules hold submodules
```

Services that are folders of the repository checked out need nothing more than
its history: `diff main` reads all of them at `main`.

A recorded commit that is not there is named with the `git fetch` that brings
it, and `--fail-on-contract-break` fails rather than pass over that service.

**A large monorepo wants a larger heap.** Each repository is read in a process
of its own and held in memory while it is read. `build` asks for a share of the
machine, divided by how many repositories it reads at once, and a read that
still does not fit exits 2 naming the repository, the limit that did not hold and
the flag that raises it. On a small runner, lower `--concurrency` so each read
gets a larger share, or set `--heap` to what the runner can actually give.
