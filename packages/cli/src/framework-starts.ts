/**
 * Tells the core how the frameworks this command reads start an application in
 * code (R233), which the core cannot name. Which submodules are applications
 * hangs on it, so it is said as this module loads, before any command can walk,
 * and imported by what every way in goes through: the command itself (the
 * `extract` child of a build, the watch, doctor, the graph server), the
 * readers a build and a comparison open, and what `init` and `link` type a
 * directory by.
 */
import { rememberStartCommands, rememberStarts } from '@flowatlas/core';
import { NEST_STARTS } from '@flowatlas/extractor-nestjs';
import { NESTJS_EXTRACTOR } from './readers.js';

rememberStarts(NESTJS_EXTRACTOR, NEST_STARTS);

/** The end of a command, or a flag: a folder or a project named after it starts what is there, a library's playground say. */
const ALONE = String.raw`(?=\s*(?:$|["'&|;]|-))`;

/**
 * The commands that start an application. A compiler, a bundler watching, a
 * component workbench is none of these, and is not listed: what is not known
 * to start an application is not taken for one, and the submodule with that
 * script stays part of the service around it.
 */
rememberStartCommands({
  serves: new RegExp(
    String.raw`(?<![\w./@-])(?:nest start|next (?:dev|start)|nuxt (?:dev|start|preview)|nuxi (?:dev|start|preview)|ng serve|react-scripts start|vue-cli-service serve|astro dev|remix dev|react-router dev|gatsby develop|expo start|wrangler dev|strapi (?:develop|start))${ALONE}`,
  ),
  runs: /(?<![\w./@-])(?:node|nodemon|bun|deno|tsx|ts-node|ts-node-dev)\s/,
});
