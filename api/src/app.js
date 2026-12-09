import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import Fastify from 'fastify';
import autoload from '@fastify/autoload';

import { normalizePublicBaseUrl } from './config.js';
import { createAjv } from '../../payloadSchemas/lib/ajv.js';
import { normalizeQuery, formatQueryErrors } from './lib/query-schemas.js';
import { publishedComponents } from './lib/published-schemas.js';
import { negotiate, ALL_FORMATS, JSON_TYPE } from './lib/formats.js';
import pkg from '../../package.json' with { type: 'json' };

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * The minimum Node.js version in an `engines.node` value. Only
 * `>=MAJOR.MINOR.PATCH` is accepted, so the guard never interprets a general
 * semver range; any other form throws, naming the value.
 */
export function readMinimumNode(range) {
  const match = /^>=(\d+\.\d+\.\d+)$/.exec(range ?? '');
  if (!match) {
    throw new Error(`engines.node must be ">=MAJOR.MINOR.PATCH", got ${JSON.stringify(range)}`);
  }
  return match[1];
}

/** Whether `version` is at least `minimum`, comparing major, minor, patch as numbers. */
export function isAtLeast(version, minimum) {
  const v = version.split('.').map(Number);
  const m = minimum.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (v[i] !== m[i]) return v[i] > m[i];
  }
  return true;
}

// Refuse to load below the root package.json's minimum (CVE-2026-111497). The
// check runs here, at module load, because the server entry and every API test
// import this module.
const minimumNode = readMinimumNode(pkg.engines?.node);
if (!isAtLeast(process.versions.node, minimumNode)) {
  throw new Error(`Node.js ${process.versions.node} is running; the API requires ${minimumNode} or later`);
}

/**
 * The public base URL `build()` uses when none is passed. Fixed rather than read
 * from the environment, so tests see the same links whatever `.env` holds;
 * `server.js` passes the configured one.
 */
export const DEFAULT_PUBLIC_BASE_URL = 'http://localhost:3000';

/** Concurrent unbounded exports per instance when none is configured (csv-output). */
export const DEFAULT_MAX_CONCURRENT_EXPORTS = 4;

/**
 * Build a fully configured Fastify instance WITHOUT listening.
 *
 * Keeping construction (`build`) separate from listening (`server.js`) is what
 * lets tests drive the app in-process via `app.inject()` — no socket, fast and
 * parallel-safe.
 *
 * Load order matters: cross-cutting plugins in `plugins/` (envelope, auth,
 * sensible) are registered before `routes/`, so the decorators they add
 * (`reply.sendData`, `fastify.authenticate`, …) exist by the time routes load.
 */
export function build(opts = {}) {
  // `pg` is a test seam, not a Fastify option: `build({ pg })` injects a fake
  // postgres client so route logic can be driven with no database. The postgres
  // plugin sees the decorator already exists and skips connecting.
  //
  // `publicBaseUrl` is the base every link in a response starts with
  // (`links.self`, `next`/`prev`, `href`, discovery). It is validated here, so a
  // bad value throws before the app exists.
  // `maxConcurrentExports` caps unbounded non-JSON exports on this instance
  // (csv-output); `server.js` passes the configured value.
  const {
    pg,
    publicBaseUrl = DEFAULT_PUBLIC_BASE_URL,
    maxConcurrentExports = DEFAULT_MAX_CONCURRENT_EXPORTS,
    ...fastifyOpts
  } = opts;
  const base = normalizePublicBaseUrl(publicBaseUrl);

  const app = Fastify({
    logger: false,
    // Treat `/api/v1` and `/api/v1/` as the same route (applies to all routes).
    routerOptions: { ignoreTrailingSlash: true },
    ...fastifyOpts,
  });

  app.decorate('publicBaseUrl', base);
  if (pg) app.decorate('pg', pg);
  app.decorate('exports', { max: maxConcurrentExports, running: 0 });

  // Content negotiation (csv-output). Every GET/HEAD response varies by
  // `Accept`. A request that selects a non-JSON format its route does not offer
  // is a 406 here, before its query is validated; one naming a type the API
  // never produces carries on to JSON. Unmatched routes keep their 404.
  app.addHook('onRequest', async (request, reply) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return;
    reply.header('Vary', 'Accept');
    if (request.is404) return;
    const chosen = negotiate(request.headers.accept, ALL_FORMATS);
    if (chosen === JSON_TYPE) return;
    const offered = request.routeOptions.config?.formats ?? [];
    if (!offered.includes(chosen)) {
      throw app.httpErrors.notAcceptable(`This resource is not available as ${chosen}; it is available as ${[JSON_TYPE, ...offered].join(', ')}`);
    }
  });

  // Route schemas compile with the backend's own Ajv (draft 2020-12, the
  // annotation keywords registered), not Fastify's draft-07 default. Every
  // query value arrives as a string, so querystrings and params coerce; nothing
  // is stripped (an unknown parameter is a 400, not ignored), every error is
  // reported, and no default is applied before the `ids` rule reads `limit`.
  // `verbose` gives the error formatter each error's schema. Any other part (a
  // request body, once writes are real) gets no coercion: a body's "12" is a
  // client bug, not 12.
  // `style` and `explode` are OpenAPI parameter annotations on an array
  // parameter (`include`): @fastify/swagger copies them to the description.
  const queryAjv = createAjv({ coerceTypes: true, removeAdditional: false, useDefaults: false, verbose: true });
  for (const keyword of ['style', 'explode']) queryAjv.addKeyword({ keyword });
  const bodyAjv = createAjv();
  app.setValidatorCompiler(({ schema, httpPart }) =>
    (httpPart === 'querystring' || httpPart === 'params' ? queryAjv : bodyAjv).compile(schema),
  );
  app.addHook('preValidation', normalizeQuery);
  app.setSchemaErrorFormatter((errors, dataVar) => formatQueryErrors(app.httpErrors, errors, dataVar));

  // Response schemas document the contract; they do not reshape it. A response
  // is serialized as the handler built it, so a field a schema does not declare
  // is never dropped, coerced or blanked (fast-json-stringify would). Tests
  // validate real responses against the published schemas instead.
  app.setSerializerCompiler(() => JSON.stringify);

  // The published components (`Collection`, `ReferenceLink`, …) that route
  // response schemas reference as `'<Name>#'`, and the description lists under
  // `components.schemas`. Shared schemas must exist before routes load.
  for (const schema of publishedComponents()) app.addSchema(schema);

  // Cross-cutting plugins first (each is fastify-plugin wrapped, so its
  // decorators apply to this root instance rather than being encapsulated).
  app.register(autoload, {
    dir: join(__dirname, 'plugins'),
  });

  // Resource routes. The URL prefix is derived from the directory layout:
  // routes/api/v1/<resource>/index.js -> /api/v1/<resource>.
  app.register(autoload, {
    dir: join(__dirname, 'routes'),
  });

  // Structured 404 for unmatched routes.
  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({
      error: {
        statusCode: 404,
        error: 'Not Found',
        message: `Route ${request.method} ${request.url} not found`,
      },
    });
  });

  // Structured error body for everything else, preserving HTTP status codes.
  app.setErrorHandler((err, request, reply) => {
    const statusCode = err.statusCode ?? 500;
    if (statusCode >= 500) request.log.error(err);
    reply.code(statusCode).send({
      error: {
        statusCode,
        error: err.name || 'Error',
        message: err.message,
      },
    });
  });

  return app;
}
