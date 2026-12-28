import { join, relative, resolve, sep } from 'node:path';
import { LISTEN_META, type ListenPort, type LoadedConfig, type RepoGraph } from '@flowatlas/core';
import { dockerfileCommand, dockerfileEnvironment, wordsOf } from '@flowatlas/serverless';
import { PYTHON_SERVICE_TYPE } from '../../python-projects.js';
import { isDeclared } from '../declared.js';
import { readComposeFile, type ComposeService } from './compose.js';
import { readEnvFile } from './dotenv.js';
import { isComposeFile } from './files.js';
import { dotEnvVariables, filesAt, read, realOf } from './read.js';

/**
 * Where a Python service listens, as the command that starts its server says
 * (P439): `uvicorn`, `gunicorn`, `hypercorn` and FastAPI's own command, in a
 * Dockerfile, a compose file or a `Procfile`. A Python server seldom names its
 * port in the code, so without this `http://localhost:8000` is nobody's.
 *
 * What the code itself says (`uvicorn.run(app, port=8000)`) is the reader's.
 */

type Port = Pick<ListenPort, 'port' | 'setting' | 'default'>;

/** What each listens on where nothing is said: https://uvicorn.dev/settings/, https://gunicorn.org/reference/settings/, https://hypercorn.readthedocs.io, https://fastapi.tiangolo.com/fastapi-cli/. */
const DEFAULT: Port = { port: 8000, default: true };

/** How each is told its port: by itself, or behind an address. */
const PROGRAMS: Readonly<Record<string, { readonly port?: readonly string[]; readonly bind?: readonly string[]; readonly verbs?: readonly string[] }>> = {
  uvicorn: { port: ['--port'] },
  gunicorn: { bind: ['--bind', '-b'] },
  hypercorn: { bind: ['--bind', '-b'] },
  fastapi: { port: ['--port'], verbs: ['run', 'dev'] },
};

/** Options after which the port is not where this looks: a socket of another kind, a file of the server's own settings. */
const ELSEWHERE: ReadonlySet<string> = new Set(['--uds', '--fd', '-c', '--config']);

/** Words that run what comes after them. */
const RUNNERS: ReadonlySet<string> = new Set(['exec', 'env', 'nohup', 'tini', 'dumb-init', 'python', 'python3', 'poetry', 'uv', 'pipenv', 'pdm', 'hatch', 'rye', 'run', 'opentelemetry-instrument', 'ddtrace-run']);

const nameOf = (word: string): string => word.split('/').pop() ?? word;

/** A command's words as the commands a shell runs one after another. */
const commandsIn = (words: readonly string[]): string[][] => {
  const out: string[][] = [[]];
  for (const word of words) {
    if (/^(?:&&|\|\||[;|&])$/.test(word)) out.push([]);
    else {
      out[out.length - 1]?.push(word.replace(/;$/, ''));
      if (word.endsWith(';')) out.push([]);
    }
  }
  return out;
};

/** The server a command starts, with the words after its name; nothing where another program is run. */
const serverIn = (words: readonly string[]): { readonly program: string; readonly rest: readonly string[] } | undefined => {
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i] as string;
    const name = nameOf(word);
    if (Object.hasOwn(PROGRAMS, name)) return { program: name, rest: words.slice(i + 1) };
    if (word.startsWith('-')) {
      // An option of the runner, and what it is given: `uv run --extra web uvicorn`.
      const next = words[i + 1];
      if (word !== '--' && next !== undefined && !next.startsWith('-') && !RUNNERS.has(nameOf(next)) && !Object.hasOwn(PROGRAMS, nameOf(next))) i += 1;
    } else if (!RUNNERS.has(name) && !/^[A-Za-z_]\w*=/.test(word)) return undefined;
  }
  return undefined;
};

/** `8000`, `$PORT`, `${PORT:-8000}`; nothing for any other. */
const portWritten = (text: string): Port | undefined => {
  if (/^\d+$/.test(text)) return Number(text) > 0 && Number(text) < 65_536 ? { port: Number(text) } : undefined;
  const [, bare, braced, fallback] = /^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)(?::?-(\d+))?\})$/.exec(text) ?? [];
  const setting = bare ?? braced;
  return setting === undefined ? undefined : { ...(fallback === undefined ? {} : { port: Number(fallback) }), setting };
};

/** `0.0.0.0:8000`, `:$PORT`, `[::]:80`, an address alone; nothing for `unix:app.sock`. */
const portBound = (text: string): Port | undefined => {
  if (/^(?:unix|fd):/.test(text)) return undefined;
  const at = /:(\d+|\$\w+|\$\{[^}]*\})$/.exec(text);
  if (at !== null) return portWritten(at[1] as string);
  return /[:$]/.test(text) ? undefined : DEFAULT;
};

/** What an option is given each time it is written: `--port 80`, `--port=80`, `-b:80`. */
const given = (words: readonly string[], options: readonly string[]): string[] =>
  words.flatMap((word, i) => {
    const option = options.find((each) => word === each || word.startsWith(`${each}=`) || (/^-\w$/.test(each) && word.startsWith(each)));
    if (option === undefined) return [];
    return word === option ? [words[i + 1] ?? ''] : [word.slice(option.length).replace(/^=/, '')];
  });

/** What a program is started with, by name; `undefined` for what is set to nobody here reads what. */
type Environment = ReadonlyMap<string, string | undefined>;

/** `NAME=value` words, as a shell sets them. */
const assignedIn = (words: readonly string[]): [string, string][] =>
  words.flatMap((word) => {
    const [, name, value] = /^([A-Za-z_]\w*)=(.*)$/.exec(word) ?? [];
    return name === undefined || value === undefined ? [] : [[name, value] as [string, string]];
  });

/** The variable each takes its port from where the command names none; `gunicorn` reads a line of options from one too. */
const PORT_SETTING: Readonly<Record<string, string>> = { gunicorn: 'PORT', uvicorn: 'UVICORN_PORT' };
const MORE_OPTIONS = 'GUNICORN_CMD_ARGS';

/** The port of a server whose own command names none: what it is started with says it, or it is the default. */
const portOutside = (program: string, environment: Environment): Port[] => {
  if (program === 'uvicorn' && (environment.has('UVICORN_UDS') || environment.has('UVICORN_FD'))) return [];
  const setting = PORT_SETTING[program];
  if (setting === undefined || !environment.has(setting)) return [DEFAULT];
  const port = portWritten(environment.get(setting) ?? '')?.port;
  return [{ ...(port === undefined ? {} : { port }), setting }];
};

/** Every port a command starts a Python server on, in the environment it is run in (P439). */
export const pythonPortsIn = (words: readonly string[], environment: Environment = new Map()): Port[] => {
  const [first, second, third] = words;
  if (/^(?:ba|da|z)?sh$/.test(nameOf(first ?? '')) && /^-\w*c$/.test(second ?? '') && third !== undefined) return pythonPortsIn(wordsOf(third), environment);
  const exported = new Map(environment);
  return commandsIn(words).flatMap((command) => {
    if (command[0] === 'export') for (const [name, value] of assignedIn(command)) exported.set(name, value);
    const server = serverIn(command);
    if (server === undefined) return [];
    const { program, rest } = server;
    const { port = [], bind = [], verbs } = PROGRAMS[program] as (typeof PROGRAMS)[string];
    if (verbs !== undefined && !verbs.includes(rest[0] ?? '')) return [];
    const own = new Map([...exported, ...assignedIn(command.slice(0, command.length - rest.length - 1))]);
    const more = program === 'gunicorn' && own.has(MORE_OPTIONS) ? own.get(MORE_OPTIONS) : '';
    // What the command says comes before what the variable does.
    for (const options of [rest, more === undefined ? [] : wordsOf(more)]) {
      const ports = [...given(options, port).map(portWritten), ...given(options, bind).map(portBound)];
      if (ports.length > 0) return ports.flatMap((each) => each ?? []);
      if (options.some((word) => ELSEWHERE.has(word.split('=')[0] as string))) return [];
    }
    return more === undefined ? [] : portOutside(program, own);
  });
};

/** The line a server is started on, else the first. */
const lineOf = (text: string, from = 0): number => {
  const at = text.slice(from).search(/^(?!\s*#).*\b(?:uvicorn|gunicorn|hypercorn|fastapi (?:run|dev)|fastapi["', ]+(?:run|dev))\b(?!\s*(?:==|>=|~=))/m);
  return text.slice(0, at < 0 ? from : from + at).split('\n').length;
};

/** Where a Dockerfile's own command starts one: its last `CMD` or `ENTRYPOINT` that names it. */
const dockerfileLine = (text: string): number => {
  const lines = text.split('\n');
  const at = lines.findLastIndex((line) => /^\s*(?:CMD|ENTRYPOINT)\b/i.test(line));
  return at < 0 ? lineOf(text) : at + 1;
};

interface Image {
  readonly file: string;
  readonly text: string;
  readonly target?: string;
}

/** What an image sets for its containers; a setting it writes in a way that is not read is known to be set. */
const environmentOfImage = ({ text, target }: Pick<Image, 'text' | 'target'>): Environment => {
  const read = new Map<string, string | undefined>((dockerfileEnvironment(text, target === undefined ? {} : { target }) ?? []).map(({ name, raw }) => [name, raw]));
  for (const name of [...Object.values(PORT_SETTING), MORE_OPTIONS]) if (!read.has(name) && new RegExp(`^\\s*ENV\\s(?:.*\\s)?${name}(?:=|\\s)`, 'im').test(text)) read.set(name, undefined);
  return read;
};

/** What a container is started with over what its image sets, as the compose file and the environment files it names say. */
const environmentOfContainer = (container: ComposeService, dir: string): Environment => {
  const found = new Map<string, string | undefined>();
  for (const each of container.envFiles) {
    const text = read(resolve(dir, each));
    // A file that is not there, as one kept out of the repository is not, may set the port.
    if (text === undefined) found.set('PORT', undefined);
    else for (const { name, raw } of readEnvFile(text)) found.set(name, raw);
  }
  for (const { name, raw } of container.environment) found.set(name, raw);
  for (const name of container.unsettled ?? []) found.set(name, undefined);
  return found;
};

/** What a setting is, put in the place of a placeholder for it. */
const settled = (ports: readonly Port[], environment: Environment): Port[] =>
  ports.map((each) => {
    if (each.setting === undefined || !environment.has(each.setting)) return each;
    const { port: _, ...rest } = { port: undefined, ...each };
    const port = portWritten(environment.get(each.setting) ?? '')?.port;
    return { ...rest, ...(port === undefined ? {} : { port }) };
  });

/** The ports a container of an image listens on, by the image's own command. */
const portsOfImage = ({ file, text, target }: Image, labelled: (path: string) => string, over: Environment): ListenPort[] => {
  const environment = new Map([...environmentOfImage({ text, ...(target === undefined ? {} : { target }) }), ...over]);
  const words = dockerfileCommand(text, target === undefined ? {} : { target }) ?? [];
  return settled(pythonPortsIn(words, environment), environment).map((each) => ({ ...each, file: labelled(file), line: dockerfileLine(text) }));
};

/** `gunicorn` reads `gunicorn.conf.py` where it is started without being told to, and that file may bind anything. */
const configured = (dir: string): Environment => new Map(read(join(dir, 'gunicorn.conf.py')) === undefined ? [] : [[MORE_OPTIONS, undefined]]);

/** The service of the project a container runs, where one alone can be meant. */
const serviceOf = (container: ComposeService, dir: string, services: readonly { readonly name: string; readonly dir: string }[]): string | undefined => {
  const named = services.find(({ name }) => [container.name, ...container.aliases].some((each) => each.toLowerCase() === name.toLowerCase()));
  if (container.context === undefined) return named?.name;
  const built = realOf(resolve(dir, container.context));
  const there = services.filter((each) => realOf(each.dir) === built);
  if (there.length === 0) return named?.name;
  return there.find((each) => each.name === named?.name)?.name ?? (there.length === 1 ? there[0]?.name : undefined);
};

/**
 * Where the commands of the project start each Python service listening, by
 * service. A container a compose file builds from the service is read with the
 * command the file gives it, else with its image's; where no compose file
 * runs the service, its own `Dockerfile` is. A directory two services share
 * says of neither which it starts.
 */
export const pythonListening = (loaded: LoadedConfig): ReadonlyMap<string, readonly ListenPort[]> => {
  const { config, rootDir } = loaded;
  const found = new Map<string, ListenPort[]>();
  if (config.settingFiles.read === false) return found;
  const services = config.services.filter((service) => !isDeclared(service)).map((service) => ({ name: service.name, type: service.type, dir: loaded.repoDir(service) }));
  const python = new Map(services.filter(({ type }) => type === PYTHON_SERVICE_TYPE).map((service) => [service.name, service.dir]));
  if (python.size === 0) return found;
  const labelledIn = (dir: string) => (path: string): string => relative(realOf(dir), realOf(path)).split(sep).join('/');
  const add = (service: string, ports: readonly ListenPort[]): void => {
    const list = found.get(service) ?? [];
    for (const port of ports) if (!list.some((each) => each.port === port.port && each.setting === port.setting)) list.push(port);
    found.set(service, list);
  };

  const run = new Set<string>();
  const dirs = new Map([rootDir, ...services.map(({ dir }) => dir)].map((dir) => [realOf(dir), dir]));
  for (const dir of dirs.values()) {
    for (const name of filesAt(dir).filter(isComposeFile)) {
      const path = join(dir, name);
      const text = read(path) ?? '';
      for (const container of readComposeFile(text, dotEnvVariables(dir, [rootDir]))) {
        const service = serviceOf(container, dir, services);
        const own = service === undefined ? undefined : python.get(service);
        if (service === undefined || own === undefined) continue;
        run.add(service);
        const labelled = labelledIn(own);
        const over = new Map([...configured(own), ...environmentOfContainer(container, dir)]);
        const file = container.context === undefined || container.image?.inline !== undefined ? undefined : resolve(dir, container.context, container.image?.dockerfile ?? 'Dockerfile');
        const image = file === undefined ? undefined : read(file);
        const target = container.image?.target === undefined ? {} : { target: container.image.target };
        if (container.start !== undefined) {
          const environment = new Map([...(image === undefined ? [] : environmentOfImage({ text: image, ...target })), ...over]);
          const ports = settled(pythonPortsIn(container.start.words, environment), environment);
          add(service, ports.map((port) => ({ ...port, file: labelled(path), line: lineOf(text, container.start?.from) })));
        } else if (file !== undefined && image !== undefined) add(service, portsOfImage({ file, text: image, ...target }, labelled, over));
      }
    }
  }
  for (const [service, dir] of python) {
    if (services.filter((each) => realOf(each.dir) === realOf(dir)).length > 1) continue;
    const labelled = labelledIn(dir);
    const file = join(dir, 'Dockerfile');
    const image = run.has(service) ? undefined : read(file);
    if (image !== undefined) add(service, portsOfImage({ file, text: image }, labelled, configured(dir)));
    // Whoever runs a `Procfile` picks the port, and says it in `PORT`.
    const hosted = new Map([...configured(dir), ['PORT', undefined] as const]);
    const processes = read(join(dir, 'Procfile'));
    for (const [i, line] of (processes ?? '').split('\n').entries()) {
      const [, command] = /^\s*[\w-]+\s*:\s*(.+)$/.exec(line) ?? [];
      if (command !== undefined) add(service, pythonPortsIn(wordsOf(command), hosted).map((port) => ({ ...port, file: 'Procfile', line: i + 1 })));
    }
  }
  return found;
};

/**
 * The graphs with what the project's commands say put on each Python
 * service's own node, behind what its code says. Copies: the graphs handed in
 * are what the cache keeps, and a compose file is no part of what they are
 * read from.
 */
export const withPythonListening = (graphs: readonly RepoGraph[], loaded: LoadedConfig): RepoGraph[] => withListening(graphs, pythonListening(loaded));

/** The same of what was read before, where the files are gone once the graphs are linked. */
export const withListening = (graphs: readonly RepoGraph[], listening: ReadonlyMap<string, readonly ListenPort[]>): RepoGraph[] => {
  if (listening.size === 0) return [...graphs];
  return graphs.map((graph) => {
    const ports = listening.get(graph.repo) ?? [];
    if (ports.length === 0) return graph;
    return {
      ...graph,
      nodes: graph.nodes.map((node) => {
        if (node.type !== 'repo') return node;
        const own = (node.meta?.[LISTEN_META] ?? []) as readonly ListenPort[];
        return { ...node, meta: { ...node.meta, [LISTEN_META]: [...own, ...ports.filter((port) => !own.some((each) => each.port === port.port && each.setting === port.setting))] } };
      }),
    };
  });
};
