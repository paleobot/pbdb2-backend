## 1. The include mechanism

- [ ] 1.1 `api/src/lib/link-includes.js`, fill (D4): group the requested names by link into
      `{ fill, adds }`, then do one `readHeads` per target and set of target includes. A filled link
      takes the record as read; one only added to keeps its stub and gains each added field. Update
      the header comment and `withLinkIncludes`'s.
- [ ] 1.2 Unit tests in `link-includes.test.js`: both names in both orders give the same record from
      one target read; `authority.reference` alone; two links into one target with different sets get
      two reads. The existing tests pass unchanged, including those that count reads.
- [ ] 1.3 `linkExpansions` and `api/src/lib/csv.js` (D5): an expansion is `{ source, expand }`; a link
      only added to has its `permid`, label and the added fields' columns. `csvColumns` passes the
      nested `expand` on, through arrays too. Adapt the tests that compare `expand` directly; the
      CSV headers they cover must not change.

## 2. Taxa

- [ ] 2.1 `api/src/lib/resource-tables.js`: the taxa descriptor gains `source: taxonSource` and the two
      includes after `containingTaxa`, each `csv: true` and `singleDefault: true`. The description of
      `authority.reference` carries the `publishedInReference` warning (D3). Check that the generic
      repository still refuses `taxa`.
- [ ] 2.2 `api/src/lib/target-reads.js` (D6): an `authorities` builder, used by the authorities route
      in place of its own wiring; the `taxa` builder wraps its repository with the taxa includes.
- [ ] 2.3 `api/src/lib/taxa-repository.js`: correct the comments that say taxa declares no other
      include. `api/src/routes/api/v1/taxa/index.js`: header comment, and `exportSource` from the
      descriptor.
- [ ] 2.4 `api/src/lib/published-schemas.js` (D7): confirm that `AuthorityLink` gains the authority's
      fields through the existing rule, without `legacyIDs`, and that `TaxonLink` is unchanged.

## 3. Tests

- [ ] 3.1 `api/test/taxa.test.js`: the list default, each include, both in either order, the single
      read's default, single read = `ids` read with all three names, a `null` authority, the reads
      counted; the error messages that list the include names.
- [ ] 3.2 A filled authority equals the authorities list's item (minus `href`), and the added reference
      equals that of `include=reference`, read through the two routes in the same test.
- [ ] 3.3 CSV through the taxa route: the three headers of D5; `containingTaxa` still a 400, alone and
      beside `authority`; a record's cells, including `authority.reference.authors.familyName`.
- [ ] 3.4 `openapi.test.js`: the taxa enums, defaults and descriptions; `AuthorityLink`'s properties.
- [ ] 3.5 `occurrences.test.js`: `acceptedTaxon.containingTaxa` adds no `authority` and reads none.
- [ ] 3.6 Integration: `reads` or a taxa suite for the four list shapes and the single read against
      real rows, and `csv-output.test.js` with both includes over more than one batch.

## 4. Docs

- [ ] 4.1 `api/CLAUDE.md`, "Named includes": the two taxa includes, a link both filled and added to, one
      read per target and set of target includes, the CSV expansion's shape, `AuthorityLink`.
- [ ] 4.2 `api/docs/csv-output.md`: the includes that work in CSV, and an added field's columns.
- [ ] 4.3 `api/docs/taxa-classification-reads.md`: §7's target representation gets a dated note on the
      authority includes and the single read's default set.
- [ ] 4.4 `docs/api-design-backlog.md`, "Including related resources": a dated update with D1, D2 and
      D4, and what stays open (`acceptedTaxon.authority`, an authority's taxa, filters on taxa).

## 5. Verification

- [ ] 5.1 `npm test` and `npm run test:integration` pass.
- [ ] 5.2 On localhost, repeat design.md's measurements through the routes (the first page, the page
      after `TXN-38009-38`, and a single read), and record sizes, times and query counts. Expect
      about 0.9 MB at most, and fewer queries than the probe's 6.
- [ ] 5.3 On localhost, compare taxa with the authorities route for a sample: a junior synonym, a taxon
      whose `publishedInReference` is `false`, one under "authority unknown" (`AUT-3-27`), and an
      untitled reference.
- [ ] 5.4 On localhost, export all taxa as CSV with both includes. Record the time and size, and check
      the row count against `taxa` and that every row has the header's number of fields.
- [ ] 5.5 Sizes and times of an occurrences page with all its includes are unchanged by 1.1.
- [ ] 5.6 `openspec validate taxa-include-authority --strict` passes.
- [ ] 5.7 Rollback check: the diff touches nothing under `db/`, `migrations/` or `payloadSchemas/`, so
      reverting the commit restores the old reads.
