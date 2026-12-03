# browser-socket-field

A NestJS gateway and a React browser joined on socket.io events, with nothing
installed in either (R210). Neither service has a `node_modules`: `socket.io`
and `socket.io-client` are named by their imports and manifests alone, so the
checker gives every socket below no type.

- `live` is a gateway on the namespace `live`
  (`@WebSocketGateway({ namespace: 'live' })`). It handles `like_add`,
  `like_remove`, `comment_typing` and `post_watch`, and emits `like_added`,
  `like_removed`, `user_typing` and `comment_posted` to rooms.
- `web` keeps its socket in a class field, `private socket: Socket | null`,
  opened later with `io(`${base}/live`)` and cleared with `null`. It emits
  through the field (`if (!this.socket) return; this.socket.emit(...)` and
  `this.socket?.emit(...)`), and listens through the class's own
  `on(event, cb)` helper, which `onLikeAdded`, `onLikeRemoved` and
  `onCommentPosted` call with an event from a const object and the listener
  their caller hands them. A screen function, `watchPost`, hands in the
  listeners.
- `web` also opens a second socket in a module's own statements,
  `services/presence.ts` (R213): it listens for `user_typing` with a function
  of the module and, in the listener it hands its `connect`, emits
  `post_watch`. And a class component, `LatestComment`, opens a socket of its
  own in its constructor and listens for `comment_posted` with a field holding
  an arrow.
- `web/src/services/relays.ts` holds classes only their place names (R217),
  named as the broker reader names them: `relays.Liker` (a property of a
  `const` object) emits `like_remove`, `fallbacks[0]` (an element of a `const`
  array) listens for `like_removed` in its constructor with a field holding an
  arrow, and the class `makeWatcher` returns, `makeWatcher()`, emits
  `post_watch`.
- `live` has two more gateways, on `/alerts` (handles `alert:ack`, emits
  `alert:raised` and `alert:cleared`) and on `/inbox` (emits
  `message:received` to a room). `web` opens both through a factory of its
  own, `openAuthedSocket(namespace)` in `services/authed-socket.ts`, which
  returns `io(`${origin}${namespace}`)` and listens for `unauthorized` itself
  (R219): `features/alerts.ts` keeps `openAuthedSocket('/alerts')` in a
  `let`, `features/inbox.ts` hands it a `const`.

| Expected | Why |
|---|---|
| `live/like_add`, `live/like_remove`, `live/comment_typing` and `live/post_watch` joined from `web` to `live` | the field's declared `Socket`, past `| null`, is `socket.io-client`'s, and the path of the URL handed to `io()` is the namespace |
| `live/like_added`, `live/like_removed` and `live/comment_posted` joined from `live` to `web`, handled by `watchPost` | the event is read at each caller of the `on` helper, and the listener at the caller that hands it in |
| `live/user_typing` joined from `live` to `web`, handled by `showTyping` | a module's own statements are read as `presence.ts:top` (R213) |
| `live/post_watch` emitted from `presence.ts:top` too | a listener written in place at the top is the top's |
| `live/comment_posted` handled by `LatestComment.onPosted` as well as `watchPost` | a class's constructor is read, and the field holding the listener is its handler (R213) |
| `live/like_remove` and `live/post_watch` emitted from `relays.Liker.unlike` and `makeWatcher().watch`, `live/like_removed` handled by `fallbacks[0].onRemoved` too | a class held in a property, an array or a function's return is named by core's `classHeldAs`, the naming the broker reader uses, not `class@<line>` (R217) |
| every browser `emits` and `consumes` edge `heuristic` | the receiver is what the source states, not what a compiler checked |
| a `receiver-type-stated` note and a build line for `web` | where the reading came from is said once, and installing the dependencies reads the socket by its type |
| a `channel-const-unresolved` row in `attachListeners` | it re-registers every event its map holds, a name no reading can tell |
| `alerts/alert:raised` and `inbox/message:received` joined from `live` to `web`, `alerts/alert:ack` from `web` to `live` | a socket a factory of the repository's own returns is on the path its caller hands the factory (R219) |
| `alerts/alert:cleared` with no consumer | nothing in `web` listens for it |
| a `channel-dynamic` row for the factory's own `unauthorized` listener | it is on whichever namespace each caller hands in, none it can name |

What is held by unit tests rather than here: a field opened on two namespaces
(a row), a URL whose path is not written (a row), a `let` of the module opened
later and a path kept in a `const`, `connect` and a default import as the
opening function (`packages/adapters-broker/src/browser-socket-field.test.ts`),
and the callers and listeners of the React reader, a helper's event handed in
at a module's top, a class written as an expression and one declared inside a
hook, and a call two readings hold drawn once
(`packages/extractor-react/src/sockets.test.ts`); a factory's default, an
arrow held in a `const`, a class's method, one from another workspace
package, a wrapper, a namespace the caller cannot read and returns that
disagree (`packages/adapters-broker/src/socket-factory-namespace.test.ts`).
