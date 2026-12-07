# esm-and-commonjs-sources

TypeScript written as ES modules (`.mts`) and CommonJS modules (`.cts`), which
the loader never opened before R216: neither service below had a route, a call
or a queue in the graph, and nothing said why.

- `orders` (`module: NodeNext`) starts its server in `src/server.mts`, which
  imports its router as `./routes/orders.mjs` (the file is `orders.mts`) and a
  second one as `./routes/health.js` (`health.ts`). The router takes its order
  type from `./types.mjs`, a declaration file (`types.d.mts`) that is reached
  but never read as a source, and its store from `./store.cjs` (`store.cts`),
  which adds every order placed to the `order-placed` queue.
- `storefront` (`module: commonjs`) holds no `.ts` file at all: its server,
  its client of `orders` and its `order-placed` worker are all `.cts`, and it
  is still read as TypeScript, its imports of `./orders-client.cjs` and
  `./notify.cjs` reaching the `.cts` files.
- `orders/src/orders.test.mts` declares a route and is a test by its name:
  never read, whatever its extension.

What is drawn: `GET /orders`, `POST /orders` and `GET /health` on `orders`,
each `fetch` of `storefront` joined to its route on port 4600, and the queue
joined from the store's `add` to the worker.
