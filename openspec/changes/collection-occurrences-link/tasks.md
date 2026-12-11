## 1. The field (design D1–D3)

- [x] 1.1 `api/src/routes/api/v1/collections/index.js`: pass `registerCrudRoutes` a `hydrate` that
  runs `hydrateSourceLinks` and then sets
  `record.occurrences = { href: <publicBaseUrl><groupBase(prefix, 'occurrences')>?collection=<permid> }`.
  Leave a record with no `permid` alone.
- [x] 1.2 Confirm the export path (CSV) doesn't take its columns from `hydrate`, so the collections
  CSV header is unchanged. (Still true; 6.2 adds the count column through `exportSource`.)

## 2. Published component (design D4)

- [x] 2.1 `api/src/lib/published-schemas.js`: add `occurrences` to `Collection`. It is a read-only
  object, `href` is a required string, and it has no other properties. Its description says it is
  always present and may lead to an empty list. Don't add it to `Collection.required`.

## 3. Unit tests

- [x] 3.1 Collections (`test/source-reads.test.js` or a new `test/collection-occurrences.test.js`):
  - the single read, list items and `ids` read carry `occurrences.href` for their own permid, under
    `DEFAULT_PUBLIC_BASE_URL`;
  - it is the last key;
  - the stub read carries it;
  - responses validate against the published `Collection`;
  - no extra query is made.
- [x] 3.2 `test/source-reads.test.js` field-order test: the collections entry tolerates
  `occurrences` after `legacyIDs`. Check that it comes last.
- [x] 3.3 `test/openapi.test.js`: `Collection.properties.occurrences` is read-only with required
  `href`, and `occurrences` is not in `Collection.required`.
- [x] 3.4 CSV: the collections CSV header has no `occurrences` column. (Superseded by 6.2/6.4: it
  now has `occurrences.count`, and still no `href` column.)
- [x] 3.5 Update existing tests that deep-equal a whole collection record (`source-reads.test.js`,
  `public-base-url.test.js`, `reference-includes.test.js`, `routing.test.js`, …).
- [x] 3.6 `npm test` passes.

## 4. Integration tests

- [x] 4.1 `test/integration/reads.test.js` (done in `test/integration/occurrences.test.js`, whose
  fixtures already give one collection exactly two occurrences; a third collection with none added):
  - a fixture collection with two occurrences and one with none;
  - each read carries `occurrences.href`;
  - following the first `href` (its path and query through `app.inject`) lists exactly its two
    occurrences, and following the second returns an empty page;
  - responses validate. Use the existing occurrence fixtures/helpers.
- [x] 4.2 Update integration assertions that deep-equal whole collection records.
- [x] 4.3 `npm run test:integration` passes.

## 5. Verify on localhost and wrap up

- [x] 5.1 Run the server against localhost `pbdb`:
  - `GET /api/v1/collections/COL-1-79` carries the link;
  - following it returns that collection's occurrences;
  - a collection with no occurrences links to an empty page.
- [x] 5.2 Docs:
  - `api/docs/occurrences.md`: collections link to their occurrences;
  - `api/CLAUDE.md`: the collections `hydrate` and the published field;
  - `docs/api-design-backlog.md` ("Including related resources"): the first reverse relation is
    done as `{ href }`, and this is the pattern for later ones (count and include still open);
    taxon → occurrences is the next candidate.
- [x] 5.3 `openspec validate collection-occurrences-link --strict` passes. Rollback is a revert: no
  data, DDL or deployment changes.

## 6. The count (added 2026-12-10 after seeing the href in operation; design D2–D6)

- [x] 6.1 `api/src/lib/occurrence-repository.js`: export a function that counts the occurrences of a
  set of collection permids in one query, by the `collection` filter's head rule. It returns a
  `Map` of permid to count, and makes no query for an empty set.
- [x] 6.2 `api/src/routes/api/v1/collections/index.js`:
  - wrap the repository so `readHeads` and `readHead` set `record.occurrences = { count }`;
  - `hydrate` keeps the count and adds the `href`;
  - the stub record carries `occurrences: { count: 0 }`;
  - pass an `exportSource` with a read-only `occurrences: { count }` property.
- [x] 6.3 `api/src/lib/published-schemas.js`: `count` is a required non-negative integer before
  `href`.
- [x] 6.4 Unit tests:
  - the counts on the single, list and `ids` reads;
  - one count query per page, with its permids;
  - `count: 0` for a collection the fake doesn't return and for the stub;
  - the CSV's last column is `occurrences.count`, with its values;
  - the openapi check covers `count`;
  - `npm test` passes.
- [x] 6.5 Integration (`test/integration/occurrences.test.js`):
  - counts 2 and 0, and the count equals the number of occurrences the `href` lists;
  - the collections CSV's `occurrences.count`;
  - `npm run test:integration` passes.
- [x] 6.6 Localhost: `COL-1-79` has count 37, equal to its occurrences; a collection with none has 0.
  Time a 1,000-collection page and its CSV with the count, and record the numbers in the design.
- [x] 6.7 Docs: `api/docs/occurrences.md`, `api/docs/csv-output.md`, `api/CLAUDE.md`, the backlog
  (the count is no longer open). `openspec validate collection-occurrences-link --strict` passes.
