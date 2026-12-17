# CLAUDE.md

Guidance for Claude Code working in this repository.

## Project

The REST API for PBDB2, a ground-up redevelopment of the Paleobiology
Database. It lives in `api/` of the `pbdb2-backend` monorepo
(https://github.com/paleobot/pbdb2-backend), next to the DDL (`db/`), the
payload schemas (`payloadSchemas/`) and the migrations (`migrations/`); it was
the separate `pbdb2-api` repo until 2026-10-01. Nothing in `api/` may import
or read from `migrations/` (`tests/repository-layout.test.js` enforces it).

The backend database is PostgreSQL, JSONB-heavy: each resource row stores its domain content as a JSONB payload
alongside relational metadata, a stable `permid`, and an immutable version chain
(`preceded_by_id` / `succeeded_by_id`) with soft deletion (`removed`). The API
reads that database; writes are still stubbed, and without `PG_*` configured
`build()` falls back to stub reads (the server refuses to start).

## Stack & conventions

- **Runtime:** Node.js, ES modules (`"type": "module"` — use `import`/`export`,
  not `require`).
- **Framework:** [Fastify](https://fastify.dev/) v5.
- **Identity:** `permid` is the public identifier for every resource. Internal
  serial database ids are never exposed.
- **License:** ISC.
- One `.env` for the whole backend, at the repository root (copy the root
  `.env.example`); never `api/.env`. `src/server.js` and the integration
  harness load it by path, so any working directory works. A relative
  `PG_CA_CERT` resolves against the repository root. New variables go in the
  root `.env.example`.

## Commands

Run from the repository root (`npm install` there installs every workspace;
there is no `api/package-lock.json`):

- `npm start -w api` — run the server (`src/server.js`). Honors `HOST`, `PORT`,
  `NODE_ENV` (defaults: `0.0.0.0`, `3000`, `development`) and `PUBLIC_BASE_URL`
  (default `http://localhost:$PORT`; required when `NODE_ENV` is not
  `development`).
- `npm test -w api` — the API's unit tests (`node --test`, no database).
  The root `npm test` runs them along with every other area's tests.
- `npm run test:integration` — the API's integration suite against an
  ephemeral database built from the DDL in `db/` (`DDL_DIR` overrides).

## Layout

Paths below are relative to `api/` (as are paths in the API's specs; see
`openspec/specs/repository-layout`).

```
src/
  app.js                build() factory — configures Fastify, no listen()
  server.js             entry point — build() + listen()
  config.js             env → config
  lib/crud-routes.js    shared CRUD route factory (readOnly option → 405)
  lib/query-schemas.js  GET querystring schemas, query normalizer, 400 formatter
  lib/field-filter-ops.js  filter match kinds: field (eq, doi, foldedEq, allWords, …) and link
                        (linkPermid, taxonExact, taxonSubtree)
  lib/taxa-repository.js       reads the derived `taxa` table
  lib/occurrence-repository.js reads the derived `occurrences` cache, and each occurrence's
                        identifications through `merge()`
  lib/identified-name.js  the formatted `name` of an identification
  lib/published-schemas.js  published response components (Collection, ReferenceLink, …)
  lib/formats.js        non-JSON format registry (text/csv, RIS) + negotiate(accept, offered)
  lib/csv.js            CSV columns from a source's `out` variant, cells, RFC 4180 lines
  lib/ris.js            RIS records for references: TY by type, tags in a fixed order
  lib/export.js         a list read in a non-JSON format: page, ids, or streamed whole result
  lib/link-includes.js  link includes: fills a link's stubs with its target's records, or adds a target
                        include's field to them (one read per target and target include per page)
  lib/target-reads.js   each fillable group's read (repository + hydrate), shared by its own route and
                        every route whose includes fill it (references, authorities, collections,
                        taxa)
  lib/legacy-ids.js     the `legacyIDs` include's definition, and the helper that removes the field
                        from a read that didn't ask for it
  plugins/              autoloaded first (fastify-plugin wrapped, global)
    envelope.js         reply.sendData / reply.sendList → { data, meta, links }, + their schemas
    discovery.js        /, /api, /api/v1 index documents: children in data.resources
    openapi.js          @fastify/swagger + swagger-ui: /api/v1/openapi.json, /api/v1/docs
    auth.js             stubbed fastify.authenticate (no-op preHandler)
    sensible.js         @fastify/sensible
  routes/api/v1/        autoloaded; URL prefix derived from directory layout
    references/  authorities/  collections/  specimens/   uniform CRUD
                        (specimens: stub reads, hidden from the description)
    schemas/            CRUD + aggregate schema→characters→states read
    taxa/               READ-ONLY (405 on writes); derived table, no JSONB
    occurrences/        READ-ONLY (405 on writes); derived cache, no JSONB; nested
                        /{permid}/identifications (GET only, no CSV)
test/                   node:test suites, driven via app.inject()
assets/                 docs-page logo + favicon (PBDB Classic's, a stopgap)
docs/                   design notes (e.g. response-envelope rationale)
```

### Key patterns

- **`build()` vs `server.js`:** `src/app.js` exports `build()`, which returns a
  configured instance **without** listening. `src/server.js` calls it and
  listens. This split is what lets tests use `app.inject()` (in-process, no
  socket) — keep it intact.
- **Response envelope:** every successful response is `{ data, meta, links }`,
  produced only via the `reply.sendData` / `reply.sendList` decorators in
  `plugins/envelope.js`. Single resource → `data` is an object; list → `data` is
  an array with counts in `meta`. The rationale and the comparison against the
  legacy `data1.2` envelope are in `docs/api-response-envelope-comparison.md`.
  The only unenveloped successes are the description's own routes
  (`/api/v1/openapi.json`, `/api/v1/docs`), CSV and RIS.
- **Formats by `Accept` only:** a route offering a non-JSON format declares it
  in `config.formats` (`registerCrudRoutes({ formats, singleFormats, exportSource })`);
  today the five large lists offer `text/csv`, and references also offer
  `application/x-research-info-systems` (RIS) on the list and, through
  `singleFormats`, on the single read, which sends one record as
  `<permid>.ris`. A single read never offers CSV. Serializers are built once per
  route (a list's once per include set) as `serializer(source, { baseHref, expand })`; RIS uses `baseHref` for `UR`.
  `negotiate()` (`lib/formats.js`) serves JSON unless the request ranks an
  offered format strictly above `application/json`. An
  `onRequest` hook in `app.js` sets `Vary: Accept` on every GET/HEAD and answers 406
  when a request selects a registry format its route does not offer. A CSV list with
  no `limit` streams the whole result in batches of `MAX_LIMIT`
  (`lib/export.js`), capped per instance by `MAX_CONCURRENT_EXPORTS` (default 4,
  `build({ maxConcurrentExports })`); the first batch is read before the response
  starts, and a later failure aborts the connection; RIS shares the slots. Client-facing
  rules: `docs/csv-output.md`, `docs/ris-output.md`. A new format adds a registry
  entry and a serializer; the record source in `lib/export.js` is format-agnostic.
- **Absolute links:** every URL in a response body (`links.self`, `next`/`prev`,
  each `href`, discovery links) is the public base URL followed by the path.
  `build({ publicBaseUrl })` validates it and decorates `fastify.publicBaseUrl`;
  the default is the fixed `DEFAULT_PUBLIC_BASE_URL` (`http://localhost:3000`),
  never the environment, so tests assert against that constant. `server.js`
  passes the configured value. The base is never taken from `Host` or
  `X-Forwarded-*`. Paths are still built as paths (`groupBase()`) and the base is
  prefixed where each link is written.
- **Versioning:** `/api/v1` is derived from the `routes/api/v1/` directory via
  `@fastify/autoload`. A future `v2` is a new sibling directory, not a rewrite.
- **Auth seam:** write verbs (POST/PUT/PATCH/DELETE) attach the
  `fastify.authenticate` preHandler; GET is open. `authenticate` is currently a
  **no-op stub** — real JWT verification and a login route are a future change.
  Replace the decorator body without touching routes. A **read-only** group
  (`taxa`) attaches no preHandler to its write verbs: they answer 405, so a
  refused method never presents as an auth failure.
- **`taxa` is the exception to almost everything.** It is materialized output of
  the backend's `derive_taxa()`: no JSONB payload, no version chain, no write
  path, and `removed` is never written. It therefore has its own
  `lib/taxa-repository.js` (the generic one would emit SQL referencing columns
  that do not exist) but reuses the shared `linkProjections()`. Its decisions and
  their evidence are in `openspec/changes/add-taxa-reads/design.md`; the
  measurements are in `docs/taxa-classification-reads.md`.
- **`occurrences` is the second derived, read-only group**, beside `taxa`: a
  cache (`rebuild_occurrences()`) of the `identifications` ledger, with its own
  `lib/occurrence-repository.js`, no stub (503 with no database) and no
  `removed` predicate. A page is chosen from `occurrences` alone in a subquery
  and only its rows are joined to the winning identification (`w`), the
  identified taxon (`it`) and the current abundance; descriptor links name
  the joined row they are on (`row`), and `linkProjections()` is correlated to
  its alias. Two references are kept apart: `reference` is the root
  identification's (where the occurrence was recorded), `identification.reference`
  the winner's (where its current name was published). The embedded
  `identification` is the winner with its ranks lifted; its `href` points to the
  nested full record. **Nested identifications** (`/{permid}/identifications`,
  `/{permid}/identifications/{identificationPermid}`) are not a route group: GET
  only, no 405s, no CSV, 404 for an unknown occurrence or another occurrence's
  identification; they read through `merge(identificationSource, …)`. A taxon
  permid with no `taxa` row is `{ permid }` with no `href` (`link-hydration.js`
  skips a `taxa` link with no `name`). The descriptor names `occurrenceSource` as its `source`
  (never merge()d: no `jsonbColumn`) for its includes, CSV and published component, and keeps its
  `links` for SQL projection. Four includes, none by default: `collection`, `reference`,
  `identification.reference`, `acceptedTaxon.containingTaxa` (the identified taxon's chain is always
  the accepted one's, so it has no include). Client notes: `docs/occurrences.md`.
- **Link filters** are descriptor `filters` whose kind matches columns, not a
  payload field (`linkPermid`, `taxonExact`, `taxonSubtree`, `citesReference` in
  `lib/field-filter-ops.js`): one permid of a declared `prefix`, enforced by the
  querystring schema (wrong prefix or not a permid → 400; a well-formed permid
  naming nothing → empty 200). `occurrences` declares `collection`, `taxon`
  (exact), `withinTaxon` (subtree, synonyms resolved; the names are resolved
  once per request and hidden from the planner behind an InitPlan) and
  `reference`; its repository translates all four. `reference` (`citesReference`)
  matches any reference field the record shows (rule A): on occurrences the
  root's or the current winner's, on `collections` and `schemas` the primary or
  an additional one, on `authorities` the one. Only `citesReference` has a
  `predicate`, which the generic repository calls with `table`, `ident`, `def`
  and `childFk`: `via` is the row's column and each of `children` (checked at
  build against the descriptor's `children`) a child table with a column of that
  name, matched as `id IN (… UNION …)` against the reference's head row. Indexes
  on `reference_id` back it (`db/02-core.sql`). On occurrences it reads the cache's
  `winning_identification_reference_id` (the winner's reference, kept by
  `rebuild_occurrences()`), on the rows where it differs from `reference_id`, which
  is what a partial index holds.
- **Reads through a payload source:** a descriptor naming a `source` (from
  `payloadSchemas/`) is read with `merge()` and one codec-context query per
  page, plus one query per child table the descriptor lists in `children`
  (collections: `additional_collection_refs`; schemas:
  `additional_schema_refs`). A column whose codec declares a `select`
  expression is read through it (`location` as GeoJSON). Links come from the
  source's `x-link` properties and array `items`, and `href` is added by
  `hydrateSourceLinks`. Each response validates against the source's `out`
  variant as published (`lib/published-schemas.js`), which
  `test/source-reads.test.js` checks. The first reverse relation is
  `occurrences: { count, href }`, last on every collection:
  - the collections read (`lib/target-reads.js`) wraps its repository so each read
    sets the counts with one query (`countOccurrencesByCollection` in
    `lib/occurrence-repository.js`, using the `collection` filter's head-row rule);
  - its `hydrate` adds `href: …/occurrences?collection=<permid>`;
  - it is published read-only on `Collection`, where it is not required;
  - the CSV gets `occurrences.count` from the descriptor's `exportSource`; the
    payload source is unchanged.
  The second is a reference's `citedBy` (`authorities`, `collections`,
  `occurrences`, `schemas`, each `{ count, href }`), an include the references read
  builds itself (no `link`), on the single read by default:
  - the references read (`lib/target-reads.js`, `withCitedBy`) counts only when the
    read's include set has `citedBy` (always on `readHead`): one lookup of the page's
    reference ids, then one query per relation (`lib/reference-citations.js`), each
    the `reference` filter's rule, so `count` is what `href` lists;
  - a reference filled by another route's include never carries it (fills ask for
    no target include), and `ReferenceLink` leaves out a target's own non-link
    include fields;
  - in CSV, `exportSourceFor()` (`lib/link-includes.js`) drops a non-link include's
    field from the export source unless the include is asked for, so
    `citedBy.<group>.count` columns appear only with `include=citedBy`;
  - stubs are given the read's include set (`stub(permid, includes)`).
  Every version-chained
  resource reads this way (`authorities`, `collections`, `references`,
  `schemas`): the generic repository refuses a descriptor with no `source`. A
  schema single read adds its characters tree (`lib/schema-tree.js`), each
  node merged through `characterSource`/`stateSource`, and is contract-tested
  in one validation against the published `Schema`. Only `taxa` and
  `occurrences` keep descriptor `links` (single-valued, through
  `linkProjections`) and have their own repositories; their responses are
  described by the read-only `payloadSchemas/taxon.schema.js` and
  `occurrence.schema.js`. `specimens` is a stub (see
  `api/docs/response-contracts.md`).
- **Field order is the schema's.** `merge()` emits a record's fields in the order
  its payload source declares them (undeclared keys after), so `permid`, then
  `name`/`title`/`citation`, comes first and `legacyIDs`, when asked for, last. Reordering a
  schema's properties reorders responses and the description. It is a convention
  for people reading in a browser, asserted directly in the tests because deep
  equality and schema validation ignore key order.
- **Route schemas validate queries and document responses.** Every GET route
  declares a `querystring` schema built from its descriptor's `filters` and
  `includes` (`lib/query-schemas.js`) and, for documented resources, a 200
  `response` schema: the envelope (`plugins/envelope.js`) around a published
  component. Fastify validates querystrings with the backend's own
  `createAjv()` (2020-12; coercing, never stripping, all errors, no defaults);
  a `preValidation` hook trims values, rejects a repeated parameter and requires
  bare digits for an integer, and the schema error formatter keeps the
  hand-written 400 messages. What a schema cannot express (cursor decoding, the
  100-distinct-ids cap, the default `limit`, parsing a filter's value) stays in
  `collectListFilters`.
- **Field filters name a match kind.** A descriptor filter is `{ jsonPath, op, note? }`;
  `op` is a kind in `lib/field-filter-ops.js`, which defines its parameter
  schema, description, value parsing and SQL predicate in one place; `note` is
  appended to the description. `references` has `publicationType` (`eq`), `doi`,
  `title`, `authors`, `firstAuthor` and `publicationYear` on shared fields, and
  `journalTitle`, `seriesTitle` (`foldedEq`), `bookTitle`, `publisher`,
  `publicationCity` (`allWords`) and `bookType` (`eq`) on fields only some types
  allow. Those match on any type; their `note` (`allowedOn()`) names the types
  that allow the field. The text kinds use the `unaccent` extension (`db/02-core.sql`).
- **Named includes:** a descriptor's `includes` (`{ name: { description, link?, targetInclude?, csv?, singleDefault? } }`)
  declares names a read accepts as one comma-separated `include` (list and single read alike).
  `normalizeQuery` splits it; the schema enumerates the names (an unknown, empty or repeated
  `include` is a 400), and `collectIncludes` hands the repository a `Set`. Each read has a default
  include set: a list's is empty; a single read's is its `singleDefault` names. Asking for a
  default name changes nothing. An include's name is the path of the field it adds or fills
  (`reference` fills `reference`, `containingTaxa` adds `containingTaxa`). Two kinds:
  - a **link include** (`link: '<x-link path>'`: one link or an array whose `items` are links, at
    the end of a dotted path through embedded objects, `identification.reference`) is filled by
    `withLinkIncludes` (`lib/link-includes.js`), which wraps the route's repository. A name adds
    exactly the field its last step names: ending at the link, it FILLS the link with the target's
    record; with a `targetInclude` (`acceptedTaxon.containingTaxa`, `targetInclude: 'containingTaxa'`)
    the link stays a stub and only that include's field is ADDED to it. `linkIncludes()` checks at
    startup that the path resolves, the target declares the target include, and the name is `link`
    or `link.targetInclude`. Targets are the target routes' own reads from `lib/target-reads.js`
    (`{ repository, hydrate }`, built for the target group's own prefix), so a filled record is
    exactly the target's list item (a filled collection carries `occurrences: { count, href }`) and
    an added chain has its entries' `href`s; single-read defaults do not apply (one level deep). The one
    exception is declared with `fillWith: '<target include>'`: `authority` on taxa reads the authority
    with its `reference` include, so the reference never appears without the `publishedInReference`
    that says whether the name was published there (half the time it wasn't). For
    each target and target include, the distinct permids of every requested include into it are read
    in ONE `readHeads({ ids, page: { limit: ids.length }, includes })` (not capped at `MAX_LIMIT`: a
    collections page can cite 1,909), each record is hydrated, and each stub, or array item in place,
    is replaced by a copy or given the added field (a permid not returned keeps its bare stub; a
    `null` link or embedded object stays `null`). The wrapper applies
    `singleDefault` on `readHead`. With no database the stub stays unfilled. `reference` on
    authorities; `primaryReference` and `additionalReferences` on collections and schemas
    (`REFERENCE_INCLUDES`; only `primaryReference` is a single read default); `authority` on
    taxa (a single read default); the four on occurrences;
  - an include its repository builds itself (`containingTaxa` on taxa, the chain), where
    `singleDefault` only documents what `readHead` always attaches. `legacyIDs` is one on every
    resource but taxa, and on both nested identification reads: a stored field that no read serves
    unless asked, single reads included. `merge()` still returns it, so every read that merges a
    payload passes its record and include set through `withLegacyIdsIf` (`lib/legacy-ids.js`). On
    `/schemas/{permid}` the one name covers the character and state tree too. A filled record never
    has it.
  An include flagged `csv` is served in CSV; any other include in CSV/RIS is a 400
  (`lib/export.js`). A CSV link include expands the link into its target's CSV columns
  (`exportSource ?? source`, so a collection brings `occurrences.count`) under the link's dotted
  path (`csvColumns(source, { expand })`), an array of links as an array of objects (`|`
  between items, `;` inside one). Each entry of `expand` is `{ source, expand }`, the inner
  `expand` holding the target's own expansions (a taxon's `authority` expands its `reference`). So
  `listReadHandler` caches one serializer per include set. A
  target some link include fills (`filledLinkTargets()`) gets every field of its
  published component on its `<Target>Link` component, optional (`ReferenceLink`,
  `AuthorityLink`, `CollectionLink`); a target that a target include only adds to gets that field alone
  (`TaxonLink`: `containingTaxa`); other link
  components stay `permid` + label + `href`. The document lifts each parameter's `style` and
  `explode` out of its schema (`liftParameterFields`, `plugins/openapi.js`). Rules:
  `docs/api-design-backlog.md`, "Including related resources".
- **Strict query params:** an unrecognized query parameter is a **400** naming it,
  on single reads, lists and indexes alike. A filter *value* outside its field's
  inline enum in the payload source is also a 400 listing the legal values; a
  legal value matching nothing is an empty 200, and a field with no enum keeps
  opaque values.
- **Responses are serialized with `JSON.stringify`**, never through the response
  schema (`setSerializerCompiler`): fast-json-stringify drops undeclared fields
  and coerces types. So a response schema has no runtime effect, and
  `test/published.js` is what keeps it true: every resource's reads are
  validated against the **published** components, in unit and integration tests.
- **The description** (`plugins/openapi.js`) is generated by `@fastify/swagger`
  from the route schemas; components come from `lib/published-schemas.js`
  (`out` variants with storage annotations stripped, dictionary fields named
  rather than enumerated, links as `<Target>Link`). A route with `schema.hide`
  is left out of the document **and** of discovery: stub writes, taxa's 405s,
  every `specimens` route, and the description's own routes. `/api/v1` links
  the description by the RFC 8631 relations `service-desc` (the OpenAPI
  document) and `service-doc` (the viewer).
- **Index documents** (`plugins/discovery.js`): `/`, `/api` and `/api/v1` list
  their children in `data.resources` as `{ <segment>: { href } }`, derived from
  the route table. Their `links`, like every response's, holds only registered
  link relations, never a child's name; `INDEX_ENVELOPE` is closed to enforce it.
- **Tests:** `node:test` + `node:assert` driven through `app.inject()`. No
  test-runner dependency. Vitest is the agreed fallback if watch/coverage
  ergonomics later justify it.

## Deferred (not yet built)

Request-body validation (from the `in-create` / `patch-guard` variants, which
also unhides the write routes in the description), real JWT auth + login, the write path (for taxonomy that means the
*opinion* tables — `taxa` itself is never written), the per-entity `/versions`
history sub-resource (`taxa` will never have one — it is not version-chained),
and name-ordered taxa lists (viable but needs a `(name, permid)` index in
`db/`; the opaque cursor keeps it open).

PostgreSQL integration and pagination have LANDED — `add-reads-pg-layer` and
`add-pagination` respectively — despite previously being listed here.

## OpenSpec workflow

The backend is spec-driven via one OpenSpec root at the repository root
(`openspec/config.yaml`, `schema: spec-driven`), shared with the DDL, payload
schemas and migrations. The API's capability specs (`api-discovery`,
`api-description`, `api-foundation`, `auth-stub`, `csv-output`, `data-access`, `list-pagination`,
`occurrence-reads`, `reference-enrichment`, `resource-routes`, `ris-output`, `taxa-reads`) live in
`openspec/specs/` with the others; completed changes are in
`openspec/changes/archive/`. The workflow is exposed as skills/slash commands:

- `/opsx:explore` — think through an idea before committing to a change.
- `/opsx:new` or `/opsx:ff` — create a change (step by step, or all artifacts at once).
- `/opsx:apply` — implement the tasks from a proposed change.
- `/opsx:sync` — sync delta specs into the main specs.
- `/opsx:archive` — finalize and archive a completed change.

Prefer this flow for non-trivial work: new/ff → apply → sync/archive. New work
modifies the specs in `openspec/specs/` via change deltas rather than editing
them directly.
