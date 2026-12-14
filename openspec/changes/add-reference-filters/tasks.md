## 1. Indexes (D5)

- [x] 1.1 `db/02-core.sql`: add indexes on `collections(reference_id)`, `authorities(reference_id)` and `additional_collection_refs(reference_id)`, each with a comment naming the `reference` filter
- [x] 1.2 Load the DDL into a scratch database to check it, then drop the scratch database; `db/tests` layout guard passes. Done: the three indexes load, guard 2/2
- [x] 1.3 Localhost `pbdb`: run the three `CREATE INDEX IF NOT EXISTS` statements in place and `ANALYZE` the three tables. Done 2026-12-14 (0.8 s)

## 2. Filter kind and declarations (D2)

- [x] 2.1 `field-filter-ops.js`: add the link kind `citesReference` (`permidSchema`, a description about citing, the resource's `note` appended)
- [x] 2.2 `resource-tables.js`: declare `reference` on `collections` (`via: 'reference_id'`, `children: ['additional_collection_refs']`), `schemas` (`additional_schema_refs`) and `authorities` (no `children`), each with a `note` naming the fields it matches; declare `reference` on `occurrences` (prefix `REF`, target `references`)
- [x] 2.3 Check at build time that a `citesReference` filter's `children` are tables the descriptor lists in its `children`, so a typo fails at startup

## 3. Translation

- [x] 3.1 `repository.js`: translate `citesReference` (D3): `reference_id = R` with no `children`, `id IN (… UNION …)` with them, `R` the reference's head row by permid
- [x] 3.2 `occurrence-repository.js`: translate `reference` (D4), root or current winner, by the two index lookups
- [x] 3.3 Unit tests: the generated SQL for each form, binding of the value, composition with `ids`, field filters and the cursor

## 4. Contract and description

- [x] 4.1 Unit tests through `app.inject()`: wrong prefix, not a permid and empty value are 400s naming `reference`, on all four lists. Done: `test/field-filters.test.js`, the four lists; also checks the permid reaches each list's read bound
- [x] 4.2 The description lists `reference` on the four list operations, each description naming its fields; update the description tests. Done: `test/openapi.test.js`; `test/occurrences.test.js` updated for the fourth link filter
- [x] 4.3 Published-schema validation still passes for filtered reads (`test/published.js`). Done: every filtered page in the integration tests is checked with `assertPublished`

## 5. Integration tests (real DDL)

- [x] 5.1 Collections: matched by primary, by additional, by both (returned once); a reference cited by none → empty 200; with `ids`; paging reaches every match; CSV rows equal the JSON list. Done (`test/integration/cites-reference.test.js`). A collection can no longer cite one reference in both fields (additional-refs-integrity), so "by both" is covered by two collections, one each way; the UNION still returns each once
- [x] 5.2 Schemas: matched by primary and by additional
- [x] 5.3 Authorities: matched by reference; paging reaches every match
- [x] 5.4 Occurrences: matched by root, by winner only, by both (returned once); a superseded identification's reference does not match; composes with `collection`
- [x] 5.5 A reference with a newer version: the filter matches by the permid, through the head row. Done, with a removed reference too
- [x] 5.6 `npm test` and `npm run test:integration` pass. Done: root 166, migrations 146, API 337, integration 116 (0 fail, 0 skipped)

## 6. Measure

- [x] 6.1 Localhost, against the running API: first page and a deep page for the most-cited reference of each list (additional REF-82981-52, primary REF-43142-65, authority REF-6930-17, occurrence root REF-11407-16), and a whole-result CSV export for the worst collection reference; record the times in design.md. Target: every page under about 100 ms. Done: see design.md "Verification". Every page under 100 ms except REF-82981-52 (the only reference cited by more than 5,000 collections): 115–137 ms, its export 3.5–3.7 s; accepted
- [x] 6.2 Check each count against SQL: the number of records the filter reaches equals a direct count over the tables. Done: all five counts match

## 7. Aurora `pbdb2_migration_test`

- [x] 7.1 With the VM on the VPN, run the three `CREATE INDEX IF NOT EXISTS` statements and `ANALYZE` in place (no rebuild). Done 2026-12-14: PG 18.3, no other connections; created in 3 s
- [x] 7.2 Run the 6.1 queries' SQL with `EXPLAIN ANALYZE` on Aurora and record the times; investigate any plan that differs from localhost's. Done: same plans as localhost, 1.5–4 times slower (worst collections page 89 ms; occurrences 85 ms warm, 3,994 ms on a cold cache); design.md "Verification"
- [x] 7.3 Rollback: revert the commit; the indexes may stay or be dropped. Recorded

## 8. Docs

- [x] 8.1 `api/docs/occurrences.md`: the `reference` filter and what it matches (root or current winner)
- [x] 8.2 `api/CLAUDE.md`: link filters now on four resources, the `citesReference` kind and the generic repository's translation
- [x] 8.3 `docs/api-design-backlog.md`: the reference filter is done (rule A); reverse relations on references (`occurrences`, `collections`, `authorities` with counts) are the next candidate; field-specific filters stay open
