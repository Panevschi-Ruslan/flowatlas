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

| Expected | Why |
|---|---|
| `live/like_add`, `live/like_remove`, `live/comment_typing` and `live/post_watch` joined from `web` to `live` | the field's declared `Socket`, past `| null`, is `socket.io-client`'s, and the path of the URL handed to `io()` is the namespace |
| `live/like_added`, `live/like_removed` and `live/comment_posted` joined from `live` to `web`, handled by `watchPost` | the event is read at each caller of the `on` helper, and the listener at the caller that hands it in |
| `live/user_typing` with no handler | nothing in the browser listens for it |
| every browser `emits` and `consumes` edge `heuristic` | the receiver is what the source states, not what a compiler checked |
| a `receiver-type-stated` note and a build line for `web` | where the reading came from is said once, and installing the dependencies reads the socket by its type |
| a `channel-const-unresolved` row in `attachListeners` | it re-registers every event its map holds, a name no reading can tell |

What is held by unit tests rather than here: a field opened on two namespaces
(a row), a URL whose path is not written (a row), a `let` of the module opened
later and a path kept in a `const`, `connect` and a default import as the
opening function (`packages/adapters-broker/src/browser-socket-field.test.ts`),
and the callers and listeners of the React reader
(`packages/extractor-react/src/sockets.test.ts`).
