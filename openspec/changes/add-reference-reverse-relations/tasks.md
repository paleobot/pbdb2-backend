## 1. The cache column (D3)

- [ ] 1.1 `db/03-taxa.sql`: add `winning_identification_reference_id bigint NOT NULL REFERENCES refs("id")` to `occurrences`, with its comment, and the partial index `occurrences_winning_identification_reference_idx` (`WHERE reference_id <> winning_identification_reference_id`); update the table's header comment
- [ ] 1.2 `derive_occurrences()` returns the winner's `reference_id`; `rebuild_occurrences()` inserts it, updates it and counts a change in it. `DROP FUNCTION IF EXISTS derive_occurrences(text[])` before its `CREATE`
- [ ] 1.3 Load the DDL into a scratch database, then drop it; `db/tests` layout guard passes
- [ ] 1.4 Integration tests for the derivation (occurrence-derivation's new scenarios): root wins, reidentification wins, a new winner updates the column and counts as changed, a reference's new version swings the column; a second rebuild changes nothing

## 2. In place on localhost (D4)

- [ ] 2.1 Make sure nothing else is connected to localhost `pbdb`; in one transaction: add the column, fill it from each winning identification, set NOT NULL, comment, partial index, drop and recreate the two functions from `db/03-taxa.sql`
- [ ] 2.2 `SELECT rebuild_occurrences()` reports 0 rows changed; the column equals `identifications.reference_id` of every winner; 32,208 rows differ from `reference_id`

## 3. The occurrence filter uses the column

- [ ] 3.1 `occurrence-repository.js`: the `reference` filter's winner side reads `winning_identification_reference_id` (D3) instead of joining `identifications`; update its unit test
- [ ] 3.2 Re-time the most-cited occurrence reference (REF-11407-16) and the reference with the most differing winners, first and last page

## 4. The four relations on references (D1, D2)

- [ ] 4.1 Count functions, one query per relation for a page of reference permids: authorities, collections (primary + additional, current non-removed heads), occurrences (root + differing winner), schemas (primary + additional); each returns a Map permid → count
- [ ] 4.2 `target-reads.js`: wrap the references repository so every read (list, `ids`, single, and the fills other routes make) sets the four counts; `hydrate` adds each `href` (`…/<group>?reference=<permid>`), the four fields last, in alphabetical order
- [ ] 4.3 The references stub carries the four fields with `count: 0`
- [ ] 4.4 Published components: `Reference` gains the four read-only objects (`count` and `href` required, the fields not required); `ReferenceLink` gains them optional; the reference payload source is unchanged
- [ ] 4.5 `resource-tables.js`: the references `exportSource` with the four `count` columns last (D5); check a filled reference in another CSV expands with them
- [ ] 4.6 RIS output unchanged: its test still passes, and no tag carries the new fields

## 5. Tests

- [ ] 5.1 Unit: field order and shape on the single, list, `ids` and stub reads; four count queries per read, whatever the page size; `href`s; published-schema validation; CSV header; RIS
- [ ] 5.2 Integration (real DDL): for references cited by each kind of record, every `count` equals the number of records its `href` lists (paging to the end); an occurrence whose root and winner cite the same reference counts once; a reference cited only by a superseded identification counts 0 occurrences; a reference nothing cites has four zeros; a removed collection or authority is not counted; a filled reference (authorities `include=reference`) equals the reference's list item
- [ ] 5.3 `npm test` and `npm run test:integration` pass

## 6. Measure (localhost)

- [ ] 6.1 Against the running API: references pages of 100 and 1,000 (first page, and pages holding the most-cited references), the single read of REF-11407-16 and REF-82981-52, a whole references CSV export, and the worst collections page with `include=additionalReferences` (1,909 references); compare with the same reads before the change; record in design.md
- [ ] 6.2 Check the counts against SQL for the most-cited reference of each relation

## 7. Aurora `pbdb2_migration_test`

- [ ] 7.1 With the VM on the VPN and nothing else connected: apply D4 in one transaction, record its time; `rebuild_occurrences()` reports 0 changed
- [ ] 7.2 `EXPLAIN ANALYZE` the four count queries for an ordinary and a worst page of 1,000, and the occurrence filter; record them beside localhost's
- [ ] 7.3 Rollback: revert the commit; drop the index and the column; reload the two functions from the reverted DDL (drop `derive_occurrences` first)

## 8. Docs

- [ ] 8.1 `api/docs/response-contracts.md`: the four relations on references (shape, counts follow the filter, on filled references too)
- [ ] 8.2 `api/docs/csv-output.md`: the four count columns
- [ ] 8.3 `api/CLAUDE.md`: reverse relations now on collections and references; the references read's counts wrapper; the cache column
- [ ] 8.4 `docs/api-design-backlog.md`: done; specimens get a relation when their route is real; `include=<relation>` stays open. Record the model decided 2026-12-14: `{ count, href }` is the stub of a reverse relation, as `{ permid, label, href }` is of a forward link, so it is always present and never opt-in; `include=<relation>` is reserved for filling the relation with its records, as `include=<link>` fills a forward link. Counts behind an include (`counts`, `<relation>.count`) were considered and rejected: a third kind of include, and `counts` breaks the naming rule. Moving the stubs to opt-in after the API is released would be breaking. A later relation with an expensive count (taxon → occurrences) should make the count cheap rather than ship a different stub shape; reword the "`{ href }` by default" line then
