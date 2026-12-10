## 1. The field (design D1–D3)

- [ ] 1.1 `api/src/routes/api/v1/collections/index.js`: pass `registerCrudRoutes` a `hydrate` that
  runs `hydrateSourceLinks` and then sets
  `record.occurrences = { href: <publicBaseUrl><groupBase(prefix, 'occurrences')>?collection=<permid> }`.
  Leave a record with no `permid` alone.
- [ ] 1.2 Confirm the export path (CSV) doesn't take its columns from `hydrate`, so the collections
  CSV header is unchanged.

## 2. Published component (design D4)

- [ ] 2.1 `api/src/lib/published-schemas.js`: add `occurrences` to `Collection`. It is a read-only
  object, `href` is a required string, and it has no other properties. Its description says it is
  always present and may lead to an empty list. Don't add it to `Collection.required`.

## 3. Unit tests

- [ ] 3.1 Collections (`test/source-reads.test.js` or a new `test/collection-occurrences.test.js`):
  - the single read, list items and `ids` read carry `occurrences.href` for their own permid, under
    `DEFAULT_PUBLIC_BASE_URL`;
  - it is the last key;
  - the stub read carries it;
  - responses validate against the published `Collection`;
  - no extra query is made.
- [ ] 3.2 `test/source-reads.test.js` field-order test: the collections entry tolerates
  `occurrences` after `legacyIDs`. Check that it comes last.
- [ ] 3.3 `test/openapi.test.js`: `Collection.properties.occurrences` is read-only with required
  `href`, and `occurrences` is not in `Collection.required`.
- [ ] 3.4 CSV: the collections CSV header has no `occurrences` column.
- [ ] 3.5 Update existing tests that deep-equal a whole collection record (`source-reads.test.js`,
  `public-base-url.test.js`, `reference-includes.test.js`, `routing.test.js`, …).
- [ ] 3.6 `npm test` passes.

## 4. Integration tests

- [ ] 4.1 `test/integration/reads.test.js`:
  - a fixture collection with two occurrences and one with none;
  - each read carries `occurrences.href`;
  - following the first `href` (its path and query through `app.inject`) lists exactly its two
    occurrences, and following the second returns an empty page;
  - responses validate. Use the existing occurrence fixtures/helpers.
- [ ] 4.2 Update integration assertions that deep-equal whole collection records.
- [ ] 4.3 `npm run test:integration` passes.

## 5. Verify on localhost and wrap up

- [ ] 5.1 Run the server against localhost `pbdb`:
  - `GET /api/v1/collections/COL-1-79` carries the link;
  - following it returns that collection's occurrences;
  - a collection with no occurrences links to an empty page.
- [ ] 5.2 Docs:
  - `api/docs/occurrences.md`: collections link to their occurrences;
  - `api/CLAUDE.md`: the collections `hydrate` and the published field;
  - `docs/api-design-backlog.md` ("Including related resources"): the first reverse relation is
    done as `{ href }`, and this is the pattern for later ones (count and include still open);
    taxon → occurrences is the next candidate.
- [ ] 5.3 `openspec validate collection-occurrences-link --strict` passes. Rollback is a revert: no
  data, DDL or deployment changes.
