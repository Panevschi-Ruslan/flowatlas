/**
 * Where the code says the service listens (P439): `uvicorn.run(app, port=8000)`,
 * wherever it stands. A port a variable moves is what stands in for it, and one
 * the code does not write is the library's own, 8000
 * (https://uvicorn.dev/settings/).
 */
import type { ListenPort } from '@flowatlas/core';
import { expressionsIn, settingIn, textIn, type Place, type Values } from './settings.js';
import { lastOf } from './survey.js';
import type { CallExpression, Statement } from './syntax/index.js';

const RUNS: ReadonlySet<string> = new Set(['uvicorn.run', 'uvicorn.main.run', 'uvicorn.Config', 'uvicorn.config.Config']);
const DEFAULT_PORT = 8000;

const portIn = (text: string | undefined): number | undefined => {
  const port = text === undefined || !/^\d+$/.test(text) ? 0 : Number(text);
  return port > 0 && port < 65_536 ? port : undefined;
};

/** One start of a server; nothing where it is asked for a port and what that is was not read, or for a socket of another kind. */
const listenOf = (call: CallExpression, place: Place, values: Values): ListenPort | undefined => {
  const at = { file: place.file, line: call.line };
  const said = (name: string) => call.keywords.find((each) => each.name === name)?.value;
  // `Config(app, host, port, uds, fd)`, by their places; `run` takes all but the first by name alone, and is read no worse for it.
  const [, , placed, ...others] = call.args;
  if (call.keywords.some(({ name }) => name === undefined) || call.args.some(({ kind }) => kind === 'starred') || said('uds') !== undefined || said('fd') !== undefined || others.length > 0) return undefined;
  const written = said('port') ?? placed;
  if (written === undefined) return { port: DEFAULT_PORT, ...at, default: true };
  // `int(os.environ.get("PORT", 8000))`.
  const inner = written.kind === 'call' && written.callee.kind === 'name' && written.callee.id === 'int' && written.args[0] !== undefined ? written.args[0] : written;
  const thing = values.of(inner, place);
  const setting = settingIn(thing);
  if (setting !== undefined) {
    const port = portIn(setting.default);
    return { ...(port === undefined ? {} : { port }), ...at, setting: setting.key };
  }
  const port = portIn(textIn(thing));
  return port === undefined ? undefined : { port, ...at };
};

export const listensOf = (values: Values): readonly ListenPort[] => {
  const found: ListenPort[] = [];
  const read = (body: readonly Statement[], place: Place): void =>
    expressionsIn(body, place, (each, at) => {
      if (each.kind !== 'call' || (lastOf(each.callee) !== 'run' && lastOf(each.callee) !== 'Config')) return;
      const by = values.of(each.callee, at);
      const listen = by.is === 'package' && RUNS.has(by.path) ? listenOf(each, at, values) : undefined;
      if (listen !== undefined && !found.some(({ port, setting }) => port === listen.port && setting === listen.setting)) found.push(listen);
    });
  for (const [file, body] of values.bodies) read(body, values.moduleOf(file));
  for (const info of values.functions) read(info.fn.body, values.placeOf(info));
  return found.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
};
