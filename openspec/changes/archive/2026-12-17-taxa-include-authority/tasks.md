Revised on 2026-12-16 after the first implementation, when `authority.reference` was dropped (D1).

## 1. The include mechanism

- [x] 1.1 `api/src/lib/link-includes.js` (D3): `fillWith` on a link include, checked at startup like
      `targetInclude`; the target is read with it and the link takes the whole record. Existing
      includes keep their reads.
- [x] 1.2 `linkExpansions` and `api/src/lib/csv.js` (D4): an expansion is `{ source, expand }`, and
      `csvColumns` passes the nested `expand` on. The headers of existing exports don't change.
- [x] 1.3 Unit tests in `link-includes.test.js`: the authority filled with its reference from one read;
      a null link and one not returned; the nested expansion; an undeclared `fillWith` throws. The
      existing tests keep their expectations, apart from the shape of an expansion.

## 2. Taxa

- [x] 2.1 `api/src/lib/resource-tables.js`: the taxa descriptor gains `source: taxonSource` and
      `authority`, with the `publishedInReference` sentence in its description. The generic repository
      still refuses `taxa`.
- [x] 2.2 `api/src/lib/target-reads.js` (D5): an `authorities` builder, used by the authorities route
      in place of its own wiring; the `taxa` builder wraps its repository with the taxa include.
- [x] 2.3 `api/src/lib/taxa-repository.js` and `api/src/routes/api/v1/taxa/index.js`: comments, and
      `exportSource` from the descriptor.
- [x] 2.4 `api/src/lib/published-schemas.js` (D6): `AuthorityLink` gains the authority's fields, without
      `legacyIDs`, and says which read it matches. `TaxonLink` is unchanged.

## 3. Tests

- [x] 3.1 `api/test/taxa.test.js`: the list default, the include, the single read's default, single read
      = `ids` read with both names, a `null` authority, the reads counted, `authority.reference` a 400,
      the error messages that list the include names.
- [x] 3.2 A filled authority equals `GET /authorities/{permid}`, read in the same test.
- [x] 3.3 CSV through the taxa route: the header, a record's cells, `containingTaxa` still a 400.
- [x] 3.4 `openapi.test.js`: the taxa enums, defaults and descriptions; `AuthorityLink`'s properties.
- [x] 3.5 `occurrences.test.js`: `acceptedTaxon.containingTaxa` reads no authority.
- [x] 3.6 Integration: `taxa.test.js` against real rows, and `csv-output.test.js` with the include over
      more than one batch.

## 4. Docs

- [x] 4.1 `api/CLAUDE.md`, "Named includes": the include, `fillWith`, the CSV expansion's shape,
      `AuthorityLink`.
- [x] 4.2 `api/docs/csv-output.md`: the include and its columns.
- [x] 4.3 `api/docs/taxa-classification-reads.md`: a dated note in §7.
- [x] 4.4 `docs/api-design-backlog.md`, "Including related resources": a dated update with D1 and D2,
      and what stays open.

## 5. Verification

- [x] 5.1 `npm test` and `npm run test:integration` pass.
- [x] 5.2 On localhost, measure through the routes: the first page of 1,000, the page after
      `TXN-38009-38`, and a single read.
- [x] 5.3 On localhost, compare taxa with the authorities route: a junior synonym, one under "authority
      unknown", one whose reference has no title, and a random sample.
- [x] 5.4 On localhost, export all taxa as CSV with the include; check the rows, widths, time and size.
- [x] 5.5 Other resources' large pages are byte-identical to before the change.
- [x] 5.6 `openspec validate taxa-include-authority --strict` passes.
- [x] 5.7 Rollback check: the diff touches nothing under `db/`, `migrations/` or `payloadSchemas/`, so
      reverting the commit restores the old reads.
