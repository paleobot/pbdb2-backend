## 1. Declarations (design D1, D4)

- [ ] 1.1 `api/src/lib/resource-tables.js`: the collections and schemas descriptors each declare
  `includes`:
  - `primaryReference: { description, link: 'primaryReference', singleDefault: true, csv: true }`;
  - `additionalReferences: { description, link: 'additionalReferences', csv: true }`.
- [ ] 1.2 Update the `Include` typedef's `link` comment: the named property may be a single link or
  an array whose `items` are links.

## 2. Filling links (design D1–D3)

- [ ] 2.1 `api/src/lib/link-includes.js`, `linkIncludes()`: accept `x-link` on the property or on
  its `items`, and return `{ field, target, many }`. Anything else still throws.
- [ ] 2.2 The fill, per read:
  - group the requested link includes by target;
  - for each target, collect the distinct non-null permids from every requested field (single link
    and array items);
  - read them once with `readHeads({ ids, page: { limit: ids.length } })`;
  - replace each single link and each array item in place, keeping stubs for permids not returned,
    and keeping array order and length.
- [ ] 2.3 Correct the module header: one read per target per page, and why it needs no cap past
  `MAX_LIMIT` (D3).
- [ ] 2.4 `api/src/routes/api/v1/collections/index.js`: wrap the repository with `withLinkIncludes`
  (`targets: { references: … }`), and pass `includes: descriptor.includes` to `registerCrudRoutes`.
- [ ] 2.5 `api/src/routes/api/v1/schemas/index.js` (D5):
  - wrap the repository the same way;
  - pass `includes` to `listRouteSchema` and `listReadHandler`;
  - pass `includes` to `singleRouteSchema`;
  - in the single read, call `repository.readHead(permid, { includes: collectIncludes(request.query) })`
    before composing `characters`;
  - update the file's header comment.

## 3. CSV (design D6)

- [ ] 3.1 `api/src/lib/csv.js`, `walk()`: at an array whose `items` carry `x-link` and whose path is
  in `expand`, descend into the target's `out` variant under `[...at, '[]']` at `depth + 1`, instead
  of emitting `<field>.permid` alone.
- [ ] 3.2 Update the `csv.js` header comment with the list-of-links expansion and an example
  (`additionalReferences.authors.familyName`).
- [ ] 3.3 Confirm `linkExpansions` and the serializer cache in `crud-routes.js` need no change. The
  cache key is the sorted CSV-capable include names, so the four include sets give four headers.

## 4. Unit tests

- [ ] 4.1 `api/test/link-includes.test.js`, with fake repositories:
  - an array link include fills every item in place, keeping order, repeats and length;
  - a single and an array include on the same target → one target read, with `limit` equal to the
    distinct permids across both;
  - more than 1,000 distinct permids → still one read, with that limit;
  - a permid not returned keeps its stub, single or item;
  - an empty array stays `[]`, and a null single link stays `null`;
  - `linkIncludes` returns `many` and still throws for a property that isn't a link.
- [ ] 4.2 Collections and schemas routes (a new `api/test/reference-includes.test.js`, or extend
  `authority-includes.test.js`), with a fake `pg`:
  - list stubs by default;
  - each include fills only its field;
  - the single read fills `primaryReference` by default, with the same `data` with and without
    `include=primaryReference`;
  - `/collections/X` equals `/collections?ids=X&include=primaryReference`;
  - the schema single read keeps `characters` and its schema part equals the `ids` read with
    `include=primaryReference`;
  - `include=characters` on schemas is a 400 naming `characters` and listing both names;
  - responses validate against the published `Collection` and `Schema` (`test/published.js`).
- [ ] 4.3 No database: the collections and schemas reads accept both includes, and their stub links
  are unfilled.
- [ ] 4.4 `api/test/csv.test.js`:
  - `csvColumns(collectionSource, { expand: { additionalReferences: referenceSource } })` replaces
    `additionalReferences.permid` with the reference's columns, in order, starting with
    `additionalReferences.permid` and `additionalReferences.title`, and with no `href`;
  - two items with authors `[Smith, Jones]` and `[Lee]` give
    `additionalReferences.authors.familyName` = `Smith;Jones|Lee`;
  - an item lacking a title keeps its position (`T1||T3`).
- [ ] 4.5 `api/test/csv-output.test.js`:
  - the collections CSV header differs for each of the four include sets, and is the same for an
    empty page;
  - `include=primaryReference` gives `primaryReference.*` columns.
- [ ] 4.6 `api/test/openapi.test.js`: the collections and schemas list and single reads document
  `include` with enum `[primaryReference, additionalReferences]`, and only the single reads name
  `primaryReference` as a default.
- [ ] 4.7 Move the "route with no includes" test from schemas to references, wherever it is
  asserted (`query-validation.test.js` or similar).
- [ ] 4.8 Update existing tests that assert a single collection or schema read's `primaryReference`
  is the three-field stub (`link-enrichment.test.js`, `source-reads.test.js`,
  `public-base-url.test.js`, `routing.test.js`, and others found by grep).
- [ ] 4.9 `npm test` passes.

## 5. Integration tests

- [ ] 5.1 `api/test/integration/reads.test.js`, collections:
  - a filled `primaryReference` and each filled `additionalReferences` item (without `href`)
    deep-equal `GET /references/{permid}`'s `data`;
  - the stub list, the single read's default, and single == `ids` + `include=primaryReference`;
  - the primary repeated in `additionalReferences` is filled in both places;
  - a removed primary stays `null`, and a removed additional reference stays omitted, with the
    includes;
  - responses validate against the published components.
- [ ] 5.2 Same file, schemas: the list with both includes; the single read's default fill, with
  `characters` present.
- [ ] 5.3 A fixture page whose additional references total more than 1,000 distinct references
  (mint them with `mintPermid(pool, 'REF')`): `GET /collections?ids=…&include=additionalReferences`
  fills every item. If an `ids` read can't reach that many, use `limit` over fixture collections.
- [ ] 5.4 `api/test/integration/csv-output.test.js`: a collections CSV with
  `include=primaryReference,additionalReferences` has both column sets and the expected values for
  one fixture collection (`|` across items, `;` across one item's authors).
- [ ] 5.5 `npm run test:integration` passes.

## 6. Verify on localhost and wrap up

- [ ] 6.1 Run the server against localhost `pbdb`:
  - `/api/v1/collections/COL-161726-32?include=additionalReferences` fills all 466 items;
  - the single read equals the `ids` read with `include=primaryReference`;
  - `/api/v1/schemas/{permid}` fills `primaryReference` and keeps its tree;
  - a CSV with both includes and `limit=5` looks right.
- [ ] 6.2 Time, warm, and record in design.md (Open Questions):
  - the single collection read with the default fill, against the `ids` read without it;
  - the worst 1,000-collection page (1,909 distinct additional references) with and without
    `include=additionalReferences`: time and size.
- [ ] 6.3 Docs:
  - `api/docs/csv-output.md`: both collection includes and their columns, including the
    list-of-links expansion;
  - `api/CLAUDE.md`: link includes on arrays, and one read per target;
  - `docs/api-design-backlog.md` ("Including related resources"): `primaryReference` and arrays of
    links are done. Still open: references on occurrences, nested includes, reverse relations (the
    collection → occurrences `href` is next).
- [ ] 6.4 `openspec validate collection-schema-include-references --strict` passes. Rollback is a
  revert: no data, DDL or deployment changes.
