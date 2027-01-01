/**
 * What `doctor` knows of a Python directory that may be a missing repository
 * (P437): its name, the manifest it is told by, and whether `link` takes it.
 */
import { documentAdvice, freeName, pythonProjectAt } from '../python-projects.js';

/** What a Python manifest adds to a candidate; nothing for a directory without one. */
export interface PythonFacts {
  name?: string;
  /** The manifest, where it is not a package.json. */
  manifest?: string;
  /** What it is built on, where nothing here reads that: `link` refuses it. */
  unread?: string;
}

export const pythonFactsOf = (dir: string): PythonFacts => {
  const project = pythonProjectAt(dir);
  if (project === undefined) return {};
  const { manifest, framework, isRead } = project;
  return {
    ...(manifest.name === undefined ? {} : { name: manifest.name }),
    manifest: manifest.file,
    ...(isRead ? {} : { unread: framework }),
  };
};

/** The facts of a described directory that a report keeps beside its name. */
export const keptFacts = ({ manifest, unread }: PythonFacts): Pick<PythonFacts, 'manifest' | 'unread'> => ({
  ...(manifest === undefined ? {} : { manifest }),
  ...(unread === undefined ? {} : { unread }),
});

/** How a directory with no name of its own is described. */
export const namelessSaid = (manifest: string | undefined): string =>
  manifest === undefined ? 'no package.json; by its name only' : `a Python project by its ${manifest}; by its name only`;

/**
 * What to do with a candidate: the command that links it, or for a project
 * nothing here reads, which that command would refuse, the entry its document
 * joins by, under a name none of the services in `taken` has.
 */
export const joinSaid = (candidate: PythonFacts, token: string, command: string, taken: Iterable<string> = []): string =>
  candidate.unread === undefined
    ? command
    : `${candidate.unread}, which nothing here reads; join it by its OpenAPI document, in services: ${documentAdvice(freeName(candidate.name ?? token, new Set(taken)))}`;
