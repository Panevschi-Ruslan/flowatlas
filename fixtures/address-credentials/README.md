# address-credentials fixture

Addresses written with a user name and a password in them,
`http://user:secret@orders.example.test/items`, in every place code writes an
address (R247). Every value is invented: `user-<case>` and `secret-<case>`,
named after the case, so that one found in an output says where it came from.

The expected files are the point: no `user-…` and no `secret-…` is in them.
`packages/cli/src/address-credentials.test.ts` builds a copy of this project,
searches every file the commands write and every answer they give, and compares
the joins with a second copy whose addresses have no password.

| Service | Type | What it is |
|---|---|---|
| `orders` | nestjs | the routes the others ask for; `hosts` names an older address with a password |
| `gateway` | nestjs | `fetch`, axios, ky, ofetch, Nest's `HttpService`, a broker, stores and sockets |
| `shop` | react | the same from a page, and an `EventSource` and a `WebSocket` |
| `console` | angular | `HttpClient`, an interceptor's base, an `EventSource` |

| Address | What is kept |
|---|---|
| a literal, a constant, a template, pieces joined with `+`, `new URL(…)` | the scheme, the host, the port and the path |
| the base of a client, the default of a setting | the same |
| a password that is a value of the code, `http://user:${PASSWORD}@orders…` | the same |
| a host nobody read, `http://user:secret@${HOST}/items/${id}` | `http://${…}/items/${…}` |
| a password with a slash in it, `http://user:sec/ret@orders…` | nothing: where the password ends cannot be told, so the request is said to be unread |
| the same for a store or a broker by a host of one word, `amqp://user:sec/ret@broker` | nothing |
| `//user:secret@orders…/literal` | `//orders…/literal`, read as a path as it is without them |
| `http://orders…/users/a@b.example` | all of it: an `@` in a path is no user name |
| a channel named by a `redis://` address, a type that is an address, code a row quotes | the address without them |
| an address put together over two lines, in code that is shown | `'…'`, and as many lines |
| `repository`, a script and a dependency of a `package.json` | nothing: only the way into a package is kept of it |
| `?token=…`, `?api_key=…`, `?sig=…`, `?key=…` beside `page` and `sort` | the names, and the values of `page` and `sort` (R249) |
| `'x-api-key': '…'`, `Authorization: 'Bearer …'` in quoted code and in code that is shown | the name, and `Bearer` |
| `config.get('BROKER_SASL', '…')` | that there is a default; that of `BROKER_SASL_MECHANISM` and of `SAS_URL` as it is |
| `config.get('STORE_PASS', '…')`, a default of a setting named as a secret | that there is one, and not what it is |
