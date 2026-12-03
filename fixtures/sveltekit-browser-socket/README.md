# sveltekit-browser-socket

A NestJS gateway and a SvelteKit web service joined on socket.io events, with
nothing installed in either (R220). The SvelteKit service is read by the
server reader with its browser half handed to the browser reader, as every
full-stack framework is.

- `live` is a gateway with no namespace
  (`@WebSocketGateway({ path: '/api/socket.io', ... })`). It handles
  `order_watch`, and emits `on_order_delete` to a room and `on_order_update`
  to everyone. It also tells the other servers of its cluster
  `CacheFlush` through a helper, `clusterSend(event)`, that calls
  `serverSideEmit`, and listens for each of `clusterEvents`
  (`['CacheFlush', 'ConfigReload'] as const`) in a loop over its server's
  `on`.
- `web` keeps its socket in a store module, `src/lib/stores/socket.ts`:
  `const socket: Socket<Events> = io({ path, transports, autoConnect })`,
  opened with its options alone, then listened on at the module's top in one
  chain, `socket.on('connect', ...).on('disconnect', ...).on('on_order_delete',
  removeOrder).on('on_order_update', (order) => ...)`. A function of the
  module emits `order_watch`. A component, `OrderBadge.svelte`, opens its own
  socket in its script and listens for `on_order_update`.

| Expected | Why |
|---|---|
| `on_order_delete` and `on_order_update` joined from `live` to `web` | a socket opened with its options alone is on the root namespace, the gateway's; `path` is no namespace |
| `on_order_delete` handled by `removeOrder`, `on_order_update` by `socket.ts:top` and by `OrderBadge` | each call of a chain is a listener on the socket the chain starts from; a listener written in place at the top is the top's (R213); a component's script is the component |
| `order_watch` joined from `web` to `live` | the emit in `watchOrder` |
| one consumer per browser subscription, none a way in of `web` | the browser half drew them, so the server half of the directory leaves them alone |
| each listener of the chain at its own line | a call whose method is on a later line than its start is placed at the method |
| `CacheFlush` published by `LiveGateway.flushCaches` and consumed by `LiveGateway.onClusterEvent` | `serverSideEmit` is a server's publish to the cluster, read at the helper's caller, heard on the server's `on` |
| `ConfigReload` consumed with no publisher | nothing in the service sends it |
| a `receiver-type-stated` note for `web` | the chain is read on the socket its declaration types, `Socket` of `socket.io-client` |

What is held by unit tests rather than here: options kept in a `const`, an
address beside options, a Vue store and a plain script read the same way
(`packages/extractor-react/src/sockets-every-browser.test.ts`,
`packages/adapters-broker/src/browser-socket-options.test.ts`).
