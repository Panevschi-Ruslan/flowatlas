# flowatlas diff

Says on a pull request what the change does to the whole project, across its
repositories: which routes, screens and consumers it reaches, and which
contracts and architecture rules it breaks. It keeps one comment up to date, and
can fail the check on a new break.

The comment opens with the short answer, and the whole report is folded under it:

> **Reaches 5 ways in, in 3 services.**  
> 1 new contract break · 1 new rule break · 2 docs made stale  
> Verdict: **unsafe**

It is the pull request side of [flowatlas](https://github.com/Panevschi-Ruslan/flowatlas),
which reads TypeScript services and front ends and draws one graph of how they
call each other. The project needs a `flowatlas.config.json` naming its
services; `npx @flowatlas/cli init` writes one.

## Use it

In the repository of a service that also holds the configuration, with the other
services in repositories beside it:

```yaml
name: flowatlas
on: pull_request
permissions:
  contents: read
  pull-requests: write          # the comment, when token is the job's own
jobs:
  flowatlas:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: Panevschi-Ruslan/flowatlas-action@v0.8.1
        with:
          repositories: |
            orders=acme/orders
            billing=acme/billing
          token: ${{ secrets.FLOWATLAS_READ_TOKEN }}
```

This repository is compared with the pull request's base. The ones the action
clones are the same before and after the pull request, so they are compared with
the commit cloned.

### Several services in one repository

Services that are folders of this repository are compared with the pull
request's base, all of them, with what they share: leave `repositories` out for
them. Declare the local packages a service calls code of in its own `package.json`:
when code it imports and does not declare changed, the verdict is `unknown`. List the
packages it takes types from under `sharedPackages` in the configuration:
`flowatlas doctor` names the ones that are missing, and a change in one is `unknown`
until it is listed. A listed package is read from its source, whatever its `dist`
holds, and is compared from then on: mismatches that were there all along can appear.

When they are git submodules of this repository, give `actions/checkout`
`submodules: recursive` and a `token` that reads them, and leave them out of
`repositories` too. Each is compared with the commit this repository's base
records for it.

### The configuration in a repository of its own

When the configuration lives in a project repository, a service's workflow
checks that one out first and itself inside it, at the folder the configuration
names (`./orders` here):

```yaml
    steps:
      - uses: actions/checkout@v7
        with:
          repository: acme/project
          token: ${{ secrets.FLOWATLAS_READ_TOKEN }}
      - uses: actions/checkout@v7
        with:
          path: orders
      - uses: Panevschi-Ruslan/flowatlas-action@v0.8.1
        with:
          repositories: |
            gateway=acme/gateway
            billing=acme/billing
          token: ${{ secrets.FLOWATLAS_READ_TOKEN }}
```

The comment goes to the pull request the workflow runs on, the service's own.

### With code scanning

`sarif: true` also uploads the new and fixed findings, which needs two more
permissions:

```yaml
permissions:
  contents: read
  pull-requests: write
  security-events: write        # the upload
  actions: read                 # the upload, in a private repository
jobs:
  flowatlas:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: Panevschi-Ruslan/flowatlas-action@v0.8.1
        with:
          sarif: true
```

### The secret it needs

The job's own token reads only its own repository. To clone private
repositories, make a token, keep it as a secret (`FLOWATLAS_READ_TOKEN` above)
and pass it as `token`. The same token writes the comment, so a fine-grained one
needs **Contents: read** on the repositories it clones and **Pull requests:
write** on this one. Without the second, the report is in the job summary only.

## Inputs

| Input | Default | What it does |
|---|---|---|
| `config` | `flowatlas.config.json` | the configuration, relative to the workspace |
| `base` | the pull request's base commit | what to compare against: a commit, a branch such as `main`, or a tag. The repositories the action clones are compared with the commit cloned |
| `repositories` | none | the services not in this checkout, `name=owner/repo` or `name=owner/repo@ref`, one a line; `name` is the service's name in the configuration |
| `token` | `${{ github.token }}` | clones those repositories and writes the comment |
| `comment` | `update` | `update` one comment, post a `new` one each time, or `off` |
| `comment-when` | `changes` | `changes` posts only when there is something to say, and updates a comment already there to say nothing changed; or `always` |
| `fail-on` | `contract-break,rule-break` | the new breaks that fail the check, below; empty never fails on one |
| `sarif` | `false` | `true` also uploads the new and fixed findings to code scanning |
| `api` | `true` | list the API changes, each weighed by the consumers it meets; `false` leaves the list out, unless `fail-on` has `api-break`, and the changes are still counted and weighed in the verdict |
| `docs-check` | `true` | also check the project's doc blocks against the code, as annotations; fails nothing by itself |
| `install` | `none` | `ci` runs `npm ci --ignore-scripts` in each repository first, so that types from packages are read |
| `version` | the action's own version | the `@flowatlas/cli` version to install, or `installed` for the one already on the path |
| `max-chars` | `60000` | the most characters the comment holds |
| `publish` | `false` | `true` on the main branch builds the graph and uploads it for the team instead of commenting ([one graph for the team](https://github.com/Panevschi-Ruslan/flowatlas/blob/main/docs/team.md)) |
| `retention-days` | `30` | how long that upload is kept |

`fail-on` takes any of these, comma-separated:

| Value | Fails on |
|---|---|
| `contract-break` | a service sending what the other no longer accepts |
| `rule-break` | a new violation of an architecture rule at `error` |
| `broken-call` | a call between the services that no longer lands anywhere |
| `api-break` | an API or message change that a consumer in the project feels |
| `stale-docs` | a doc block this branch makes stale |

All but `stale-docs` also fail when a service could not be read at its base: the
log names it and says what to do.

## Outputs

| Output | Holds |
|---|---|
| `verdict` | `safe`, `unsafe` or `unknown` |
| `reaches` | how many ways in the change reaches |
| `contract-breaks` | how many new contract breaks |
| `rule-breaks` | how many new rule breaks |
| `stale-docs` | how many doc blocks this branch makes stale |
| `api-breaks` | how many API or message changes a consumer in the project feels |
| `comment-url` | the comment's address, when one was posted or updated |

With `publish: true` they are all empty.

## What it reads, and where that goes

**It downloads** Node 22, through `actions/setup-node`, and `@flowatlas/cli` with
its dependencies from npm. With `install: ci`, also the packages your
repositories' lockfiles name.

**It reads** the checkouts, the base commit, which it fetches from this
repository's `origin` when the checkout does not have it (and from a submodule's,
the commit the base records), and the repositories you name, which it clones from github.com. It reads your code and never runs it,
nor your packages' install scripts.

**It changes nothing in a checkout that was there before it**: not its files,
its commit, its branches or its depth. It adds refs of its own under
`refs/flowatlas/`, flowatlas's output folder (`.flowatlas`) beside the
configuration, and, with `install: ci`, the `node_modules` of this repository. It
clones only where there is nothing, or an empty folder.

**It writes** in your own GitHub repository only:

- the comment on the pull request, through `api.github.com`, and the job
  summary, the outputs and the annotations of the run;
- the graphs of the commits it read, in the repository's Actions cache;
- with `sarif: true`, the findings, in code scanning;
- with `publish: true`, the graph, as the artifact `flowatlas-graph`.

These name services, files, routes and types of **every** repository read, the
cloned ones too. In a public repository anybody can read the comment, so do not
clone private repositories there.

**The token** you give it goes to github.com, to clone, and to `api.github.com`,
to comment. It is handed to git through the environment, never on a command
line or in a clone's configuration.

**Nothing is sent to flowatlas's author.** There is no telemetry and no account,
and the action and flowatlas send what they read to GitHub only.

## Limits

- **github.com only.** GitHub Enterprise Server and other code hosts are not
  supported; [the command](https://github.com/Panevschi-Ruslan/flowatlas/blob/main/docs/ci.md#by-hand)
  works anywhere.
- **No comment on a pull request from a fork**: its token cannot write. The
  report is in the job summary.
- **Every service has to be in a git repository**, and a submodule at the commit
  the pull request records. Otherwise the verdict is `unknown` and `fail-on` fails
  the check; the log says which, and what to do.
- **The checkout has to be the pull request.** On `pull_request` it is. On
  `pull_request_target` `actions/checkout` takes the default branch, so nothing of
  the change is there to compare and the verdict is `unknown`. It is too when no
  service is the pull request's repository, going by each checkout's `origin`, as
  for a pull request in a repository that holds only the configuration.
- **A runner that keeps its workspace keeps the clones too**, and the action does
  not update them: the log and the comment say that they may be old. Clean the
  workspace first.
- **Never use it with `pull_request_target` and `install: ci`.** That event
  hands a fork's code a token that can write.
- A runner of your own needs version 2.327.1 or later, for Node 24 actions, and
  git 2.31 or later.

## Versions

The action and the flowatlas it installs have the same version, and
[the changelog](https://github.com/Panevschi-Ruslan/flowatlas/blob/main/CHANGELOG.md)
is one. Use an exact tag, as above; there is no moving `v0` or `v1`.

## Where to report and change things

The action's source is the `action/` folder of
[Panevschi-Ruslan/flowatlas](https://github.com/Panevschi-Ruslan/flowatlas), and
the repository `Panevschi-Ruslan/flowatlas-action` is generated from it at each
release: a change made there is overwritten. Issues and pull requests go to
`Panevschi-Ruslan/flowatlas`. The action can also be used from there, as
`Panevschi-Ruslan/flowatlas/action@v...`; it is the same one.

MIT licence.
