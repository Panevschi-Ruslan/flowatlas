# dev-dependency-clients

A broker client declared only in `devDependencies` (R205): `ingest` is a
`kafkajs` consumer bundled into one file, so its manifest keeps `kafkajs`
beside `esbuild` and `typescript`, and `src/main.ts` imports it. `emitter`
declares `kafkajs` for run time and publishes `events.raw`.

| Expected | Why |
|---|---|
| `ingest` consumes `events.raw` with `store`, joined to `emitter`'s publish | the transport is switched on only by a client in `devDependencies`, and a source file of the service imports it |
| `build` prints `ingest read with nestjs-kafka from devDependencies: kafkajs, imported by src/main.ts` | where the detection came from is said, as arm's length is |

A client that only a test or a tool's `*.config.ts` imports switches nothing
on, and `build` says so; that leaves nothing in a graph to show, so it is held
by `packages/cli/src/init-leftovers.test.ts`.

The `kafkajs` stubs are in each service's `node_modules`.
