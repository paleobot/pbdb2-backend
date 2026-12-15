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

## 4. The `citedBy` include (D1, D2, D5)

- [ ] 4.1 Count functions, one query per relation for a page of reference permids: authorities, collections (primary + additional, current non-removed heads), occurrences (root + differing winner), schemas (primary + additional); each returns a Map permid → count
- [ ] 4.2 References descriptor: declare `citedBy` (`singleDefault`, `csv`, a description naming what each relation counts); no `link`
- [ ] 4.3 `target-reads.js`: wrap the references repository so a read whose include set has `citedBy` (always on `readHead`) sets the four counts with four queries, and no count query runs otherwise; `hydrate` adds each `href` (`…/<group>?reference=<permid>`) when `citedBy` is present; `citedBy` last, its relations in alphabetical order. A reference filled by another route's include carries none
- [ ] 4.4 The references stub carries `citedBy` (each `count: 0`) wherever the include set has it
- [ ] 4.5 Published `Reference`: `citedBy` read-only and not required, its four relations required inside it, each with `count` and `href` required; the reference payload source is unchanged
- [ ] 4.6 CSV (D5): the references `exportSource` with `citedBy` (counts only); the serializer for an include set leaves out a non-link include's columns when the include is absent, so only `include=citedBy` adds the four `citedBy.*.count` columns
- [ ] 4.7 RIS: a single read with its default set and a list are 200s with unchanged output; `include=citedBy` in RIS is a 400 like any include not served in RIS

## 5. Tests

- [ ] 5.1 Unit: the single read has `citedBy` last, its four relations in order; a list has none and runs no count query; `include=citedBy` on the list and `ids` read; four count queries per read whatever the page size; `href`s; the stub; published-schema validation; the OpenAPI include parameter; CSV header with and without the include; RIS
- [ ] 5.2 Integration (real DDL): for references cited by each kind of record, every `count` equals the number of records its `href` lists (paging to the end); an occurrence whose root and winner cite the same reference counts once; a reference cited only by a superseded identification counts 0 occurrences; a reference nothing cites has four zeros; a removed collection or authority is not counted; a filled reference (authorities `include=reference`) has no `citedBy`
- [ ] 5.3 `npm test` and `npm run test:integration` pass

## 6. Measure (localhost)

- [ ] 6.1 Against the running API: the single read of REF-11407-16, REF-82981-52 and REF-6930-17; references pages of 100 and 1,000 with `include=citedBy` (first page, and pages holding the most-cited references) and without it; a whole references CSV export with and without it; compare the reads without the include with the same reads before the change; record in design.md
- [ ] 6.2 Check the counts against SQL for the most-cited reference of each relation

## 7. Aurora `pbdb2_migration_test`

- [ ] 7.1 With the VM on the VPN and nothing else connected: apply D4 in one transaction, record its time; `rebuild_occurrences()` reports 0 changed
- [ ] 7.2 `EXPLAIN ANALYZE` the four count queries for an ordinary and a worst page of 1,000, and the occurrence filter; record them beside localhost's
- [ ] 7.3 Rollback: revert the commit; drop the index and the column; reload the two functions from the reverted DDL (drop `derive_occurrences` first)

## 8. Docs

- [ ] 8.1 `api/docs/response-contracts.md`: the `citedBy` include (shape, counts follow the filter, single-read default, not on filled references)
- [ ] 8.2 `api/docs/csv-output.md`: the four `citedBy.*.count` columns, only with the include
- [ ] 8.3 `api/CLAUDE.md`: reverse relations on collections (always) and references (`citedBy`, an include); the references read's counts wrapper; CSV columns of a non-link include; the cache column
- [ ] 8.4 `docs/api-design-backlog.md`: the reference relations are done as the `citedBy` include, single-read default (decided 2026-12-14). Record why: a collection's occurrences are its contents (always present), a reference's citers a reverse index (opt-in, as Classic's `refs show=counts`); `include=counts` breaks the naming rule, `<relation>.count` is a third kind of include, `include=<relation>` stays reserved for filling with records (`citedBy.occurrences` later); `citations` reads as works citing the paper. Specimens get a relation when their route is real; `include=reference.citedBy` on other resources stays open; removing `citedBy` from the single-read default after release would be breaking
