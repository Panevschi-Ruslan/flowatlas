/**
 * How an entry file starts an application of this framework (R233), as text: it
 * is asked of a directory nothing has opened yet. A context alone
 * (`createApplicationContext`) serves nothing, and a command-line tool is one.
 */
export const NEST_STARTS = /\bNestFactory\s*\.\s*create(?:Microservice)?\s*[<(]/;
