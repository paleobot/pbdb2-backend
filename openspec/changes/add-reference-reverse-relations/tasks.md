## 1. The cache column (D3)

- [x] 1.1 `db/03-taxa.sql`: add `winning_identification_reference_id bigint NOT NULL REFERENCES refs("id")` to `occurrences`, with its comment, a full index `occurrences_winning_ident_reference_idx` (for the version swing, like every FK column of the cache) and the partial index `occurrences_winning_identification_reference_idx` (`WHERE reference_id <> winning_identification_reference_id`); update the table's header comment
- [x] 1.2 `derive_occurrences()` returns the winner's `reference_id`; `rebuild_occurrences()` inserts it, updates it and counts a change in it. `DROP FUNCTION IF EXISTS derive_occurrences(text[])` before its `CREATE`
- [x] 1.3 Load the DDL into a scratch database, then drop it; `db/tests` layout guard passes
- [x] 1.4 Integration tests for the derivation (occurrence-derivation's new scenarios): root wins, reidentification wins, a new winner updates the column and counts as changed, a reference's new version swings the column; a second rebuild changes nothing. Done: `api/test/integration/occurrence-winning-reference.test.js` (3 tests)

## 2. In place on localhost (D4)

- [x] 2.1 Make sure nothing else is connected to localhost `pbdb`; in one transaction: add the column, fill it from each winning identification, set NOT NULL, comment, both indexes, drop and recreate the two functions from `db/03-taxa.sql`. Done 2026-12-14: 2m40s in all, one transaction, no other connections
- [x] 2.2 `SELECT rebuild_occurrences()` reports 0 rows changed; the column equals `identifications.reference_id` of every winner; 32,208 rows differ from `reference_id`. Done: 0 changed, 0 mismatched, 32,208 differ

## 3. The occurrence filter uses the column

- [x] 3.1 `occurrence-repository.js`: the `reference` filter's winner side reads `winning_identification_reference_id` (D3) instead of joining `identifications`; update its unit test. Done: `UNION ALL` (the sides are disjoint); unit and cites-reference integration tests pass
- [x] 3.2 Re-time the most-cited occurrence reference (REF-11407-16) and the reference with the most differing winners, first and last page. Done (pages of 1,000, warm): REF-11407-16 11,220 occurrences, 12 pages, first 106 ms, last 31 ms; REF-6294-82 (5,981 differing winners) 5,992 occurrences, 6 pages, first 118 ms, last 76 ms. First page of 100: 22–28 ms and 30–33 ms, against 48–61 ms before for REF-11407-16

## 4. The `citedBy` include (D1, D2, D5)

- [x] 4.1 Count functions, one query per relation for a page of reference permids: authorities, collections (primary + additional, current non-removed heads), occurrences (root + differing winner), schemas (primary + additional); each returns a Map permid → count. Done: `lib/reference-citations.js` (`countCitations`)
- [x] 4.2 References descriptor: declare `citedBy` (`singleDefault`, `csv`, a description naming what each relation counts); no `link`
- [x] 4.3 `target-reads.js`: wrap the references repository so a read whose include set has `citedBy` (always on `readHead`) sets the four counts with four queries, and no count query runs otherwise; `hydrate` adds each `href` (`…/<group>?reference=<permid>`) when `citedBy` is present; `citedBy` last, its relations in alphabetical order. A reference filled by another route's include carries none
- [x] 4.4 The references stub carries `citedBy` (each `count: 0`) wherever the include set has it. Stubs now receive the read's include set (`stub(permid, includes)`)
- [x] 4.5 Published `Reference`: `citedBy` read-only and not required, its four relations required inside it, each with `count` and `href` required; the reference payload source is unchanged. `ReferenceLink` leaves out a target's own (non-link) include fields, since a filled record has none
- [x] 4.6 CSV (D5): the references `exportSource` with `citedBy` (counts only); the serializer for an include set leaves out a non-link include's columns when the include is absent, so only `include=citedBy` adds the four `citedBy.*.count` columns. Done: `exportSourceFor()` in `link-includes.js`, used by the route's serializers and by link expansion
- [x] 4.7 RIS: a single read with its default set and a list are 200s with unchanged output; `include=citedBy` in RIS is a 400 like any include not served in RIS. (the 400 is on lists, where includes are checked per format)

## 5. Tests

- [x] 5.1 Unit: the single read has `citedBy` last, its four relations in order; a list has none and runs no count query; `include=citedBy` on the list and `ids` read; four count queries per read whatever the page size; `href`s; the stub; published-schema validation; the OpenAPI include parameter; CSV header with and without the include; RIS. Done: `test/reference-cited-by.test.js` (7), one in `authority-includes.test.js`, 9 existing tests updated; 345 pass
- [x] 5.2 Integration (real DDL): for references cited by each kind of record, every `count` equals the number of records its `href` lists (paging to the end); an occurrence whose root and winner cite the same reference counts once; a reference cited only by a superseded identification counts 0 occurrences; a reference nothing cites has four zeros; a removed collection or authority is not counted; a filled reference (authorities `include=reference`) has no `citedBy`. Done: two tests in `test/integration/cites-reference.test.js` on its fixtures (plus a removed collection and authority citing rP); four filled-reference tests in `reads.test.js` now compare with the list record. A removed reference has no single read, so it has no `citedBy` to check
- [x] 5.3 `npm test` and `npm run test:integration` pass. Done: root 166, migrations 146, API 345, integration 121; none fail

## 6. Measure (localhost)

- [x] 6.1 Against the running API: the single read of REF-11407-16, REF-82981-52 and REF-6930-17; references pages of 100 and 1,000 with `include=citedBy` (first page, and pages holding the most-cited references) and without it; a whole references CSV export with and without it; compare the reads without the include with the same reads before the change; record in design.md. Done: in design.md, "Measured". The counts now go by reference id after one lookup (D2): by permid they took 111 ms a page of 1,000, by id 55 ms
- [x] 6.2 Check the counts against SQL for the most-cited reference of each relation. Done: five references, every count matches

## 7. Aurora `pbdb2_migration_test`

- [x] 7.1 With the VM on the VPN and nothing else connected: apply D4 in one transaction, record its time; `rebuild_occurrences()` reports 0 changed. Done 2026-12-14: committed; 0 mismatches, 32,208 differ. The rebuild check hung on a nested-loop plan (an estimate in `derive_occurrences()`, not this change; design.md, "Aurora"), was cancelled, and with `enable_nestloop = off` ran in 65 s: 0 changed
- [x] 7.2 `EXPLAIN ANALYZE` the four count queries for an ordinary and a worst page of 1,000, and the occurrence filter; record them beside localhost's. Done: design.md, "Aurora"
- [x] 7.3 Rollback: revert the commit; drop the index and the column; reload the two functions from the reverted DDL (drop `derive_occurrences` first). Written in design.md, "Migration Plan"; not run
- [x] 7.4 D6: `rebuild_occurrences()` sets `enable_nestloop = off` itself (`db/03-taxa.sql`); drop the runner's `SET LOCAL` (`migrate-occurrences.js`) and update `occurrences.md`; `ALTER FUNCTION` on localhost and Aurora; a no-op rebuild on each, with no session setting, reports 0 changed. Done 2026-12-14: localhost 50 s, Aurora 72 s, 0 changed on both

## 8. Docs

- [x] 8.1 `api/docs/response-contracts.md`: the `citedBy` include (shape, counts follow the filter, single-read default, not on filled references)
- [x] 8.2 `api/docs/csv-output.md`: the four `citedBy.*.count` columns, only with the include
- [x] 8.3 `api/CLAUDE.md`: reverse relations on collections (always) and references (`citedBy`, an include); the references read's counts wrapper; CSV columns of a non-link include; the cache column
- [x] 8.4 `docs/api-design-backlog.md`: the reference relations are done as the `citedBy` include, single-read default (decided 2026-12-14). Record why: a collection's occurrences are its contents (always present), a reference's citers a reverse index (opt-in, as Classic's `refs show=counts`); `include=counts` breaks the naming rule, `<relation>.count` is a third kind of include, `include=<relation>` stays reserved for filling with records (`citedBy.occurrences` later); `citations` reads as works citing the paper. Specimens get a relation when their route is real; `include=reference.citedBy` on other resources stays open; removing `citedBy` from the single-read default after release would be breaking
