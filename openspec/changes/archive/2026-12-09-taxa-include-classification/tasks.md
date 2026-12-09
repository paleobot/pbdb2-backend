## 1. Declaration and querystring schemas (design D1, D3)

- [x] 1.1 `lib/resource-tables.js`: the taxa descriptor's `expansions: { includeContainingTaxa: … }`
  becomes `includes: { classification: { description, singleDefault: true } }`. Replace the
  `Expansion` typedef with `Include` and the `expansions` property doc with `includes`.
- [x] 1.2 `lib/query-schemas.js`: `listQuerySchema({ filters, source, includes })` adds an `include`
  property when `includes` is non-empty:
  - `type: 'array'`, `items: { enum: includes }`, `minItems: 1`, `style: 'form'`, `explode: false`;
  - a description naming what `classification` adds, and which names are in the read's default set
    (none on a list).
- [x] 1.3 `lib/query-schemas.js`: replace `SINGLE_QUERY_SCHEMA` with `singleQuerySchema({ includes })`.
  With no includes it is the same closed, empty schema. With includes, it is the `include` property
  above, and its description says `classification` is in the single read's default set.
- [x] 1.4 Register `style` and `explode` as annotation keywords on the query Ajv (`app.js`), so
  strict Ajv accepts them. In `plugins/openapi.js`, lift them from each parameter's `schema` onto the
  parameter (`transformObject`), since @fastify/swagger leaves them in the schema.
- [x] 1.5 `normalizeQuery`: after the repeated-parameter check, for a property declared
  `type: 'array'`, split the value on commas, trim, drop empty entries and duplicates, and hand Ajv
  the array. Key this off the declared type, not the name `include`.
- [x] 1.6 `formatQueryErrors` / `messageFor`:
  - an `enum` error under `/include/<n>` names the unknown value (`error.data`) and lists the declared
    names;
  - `minItems` on `include` gives "`include` must have a value";
  - the boolean branch of `type` errors goes if nothing else uses it.

## 2. Passing includes to repositories (design D2)

- [x] 2.1 `lib/list-filters.js`: `collectListFilters(query, httpErrors, filterDefs)` returns
  `filters.includes` as a `Set` when `include` was sent, and no longer takes or returns `expansions`.
  Update the module and function comments.
- [x] 2.2 `lib/crud-routes.js`:
  - `registerCrudRoutes` and `listRouteSchema` take `includes` in place of `expansions`;
  - the single route's schema comes from `singleQuerySchema({ includes })`;
  - the single handler passes `{ includes }` to `repository.readHead(permid, …)`;
  - the list handler passes `includes` to `readHeads` (the export path refuses any include first,
    so it passes none).
- [x] 2.3 `lib/taxa-repository.js`:
  - `readHeads` attaches the chain when `includes?.has('classification')`;
  - `readHead(permid, { includes } = {})` keeps attaching it always, and its comment says
    `classification` is the single read's default;
  - the JSDoc criteria lose `expansions`.
- [x] 2.4 `routes/api/v1/taxa/index.js`: pass `includes: descriptor.includes`.

## 3. CSV and the description (design D4, D6)

- [x] 3.1 `lib/export.js`: `sendExport` rejects any `filters.includes` with a 400 naming it
  ("`include=classification` is not available as text/csv"), before any read.
- [x] 3.2 `lib/published-schemas.js`: the `containingTaxa` description becomes "Present when the
  read's include set has `classification`: by default on a single read, with
  `include=classification` on a list".
- [x] 3.3 `payloadSchemas/taxon.schema.js`: its comment calls the chain an include, not an expansion.

## 4. Unit tests

- [x] 4.1 `test/taxa.test.js`, replacing the `includeContainingTaxa` cases:
  - the list omits the chain by default and carries it with `include=classification`, also with
    `ids`;
  - whitespace, empty entries and a duplicate name are ignored;
  - an unknown name is a 400 naming it and listing `classification`;
  - `include=` and `include=,` are 400s, and so is a repeated `include`;
  - `includeContainingTaxa=true` is a 400 that lists `include`;
  - the single read accepts `include=classification`, and its body is the same as without it.
- [x] 4.2 A schemas list and single read with `include=characters` are 400s naming `include` as
  unrecognized.
- [x] 4.3 `test/openapi.test.js`:
  - `GET /api/v1/taxa` and `GET /api/v1/taxa/{permid}` list `include` as an array with item enum
    `[classification]`, `style: form`, `explode: false`;
  - neither lists `includeContainingTaxa`;
  - the single read's description names the default set.
- [x] 4.4 `test/csv-output.test.js`: `include=classification` with `Accept: text/csv` is a 400 naming
  `include=classification`.
- [x] 4.5 `npm test` passes.

## 5. Integration tests

- [x] 5.1 `test/integration/taxa.test.js`:
  - replace the `includeContainingTaxa` cases with `include=classification`;
  - add the shape scenario: `GET /taxa/{permid}` `data` deep-equals the one item of
    `GET /taxa?ids={permid}&include=classification`;
  - the responses still validate against the published `Taxon`.
- [x] 5.2 `npm run test:integration` passes.

## 6. Docs and wrap-up

- [x] 6.1 `api/docs/csv-output.md`: the `includeContainingTaxa` note becomes `include` (every include
  is a 400 in CSV today; `classification` is a recursive object).
- [x] 6.2 `api/CLAUDE.md`:
  - "expansions" becomes "includes" in the route-schema key pattern;
  - add a short key pattern for named includes and default include sets.
- [x] 6.3 Confirm with grep that no `expansion` or `includeContainingTaxa` remains in `api/src`,
  `api/test` or `payloadSchemas/` except deliberate test cases for the retired name.
- [x] 6.4 At sync, fix the `taxa-reads` Purpose paragraph (it names `includeContainingTaxa`; deltas
  can't reach it). Also replace "expansions" in `resource-routes` "Per-entity field filters" ("so that
  parameters, expansions and response fields share one camelCase vocabulary").
- [x] 6.5 Run the server against localhost `pbdb` and check by hand:
  - `/api/v1/taxa?include=classification&limit=2`;
  - `/api/v1/taxa/{permid}?include=classification`;
  - the OpenAPI document's `include` parameter in the docs page.
- [x] 6.6 `openspec validate taxa-include-classification --strict` passes. Rollback is a revert: no
  data, DDL or deployment changes.
