## 1. Indexes (D5)

- [ ] 1.1 `db/02-core.sql`: add indexes on `collections(reference_id)`, `authorities(reference_id)` and `additional_collection_refs(reference_id)`, each with a comment naming the `reference` filter
- [ ] 1.2 Load the DDL into a scratch database to check it, then drop the scratch database; `db/tests` layout guard passes
- [ ] 1.3 Localhost `pbdb`: run the three `CREATE INDEX IF NOT EXISTS` statements in place and `ANALYZE` the three tables

## 2. Filter kind and declarations (D2)

- [ ] 2.1 `field-filter-ops.js`: add the link kind `citesReference` (`permidSchema`, a description about citing, the resource's `note` appended)
- [ ] 2.2 `resource-tables.js`: declare `reference` on `collections` (`via: 'reference_id'`, `children: ['additional_collection_refs']`), `schemas` (`additional_schema_refs`) and `authorities` (no `children`), each with a `note` naming the fields it matches; declare `reference` on `occurrences` (prefix `REF`, target `references`)
- [ ] 2.3 Check at build time that a `citesReference` filter's `children` are tables the descriptor lists in its `children`, so a typo fails at startup

## 3. Translation

- [ ] 3.1 `repository.js`: translate `citesReference` (D3): `reference_id = R` with no `children`, `id IN (… UNION …)` with them, `R` the reference's head row by permid
- [ ] 3.2 `occurrence-repository.js`: translate `reference` (D4), root or current winner, by the two index lookups
- [ ] 3.3 Unit tests: the generated SQL for each form, binding of the value, composition with `ids`, field filters and the cursor

## 4. Contract and description

- [ ] 4.1 Unit tests through `app.inject()`: wrong prefix, not a permid and empty value are 400s naming `reference`, on all four lists
- [ ] 4.2 The description lists `reference` on the four list operations, each description naming its fields; update the description tests
- [ ] 4.3 Published-schema validation still passes for filtered reads (`test/published.js`)

## 5. Integration tests (real DDL)

- [ ] 5.1 Collections: matched by primary, by additional, by both (returned once); a reference cited by none → empty 200; with `ids`; paging reaches every match; CSV rows equal the JSON list
- [ ] 5.2 Schemas: matched by primary and by additional
- [ ] 5.3 Authorities: matched by reference; paging reaches every match
- [ ] 5.4 Occurrences: matched by root, by winner only, by both (returned once); a superseded identification's reference does not match; composes with `collection`
- [ ] 5.5 A reference with a newer version: the filter matches by the permid, through the head row
- [ ] 5.6 `npm test` and `npm run test:integration` pass

## 6. Measure

- [ ] 6.1 Localhost, against the running API: first page and a deep page for the most-cited reference of each list (additional REF-82981-52, primary REF-43142-65, authority REF-6930-17, occurrence root REF-11407-16), and a whole-result CSV export for the worst collection reference; record the times in design.md. Target: every page under about 100 ms
- [ ] 6.2 Check each count against SQL: the number of records the filter reaches equals a direct count over the tables

## 7. Aurora `pbdb2_migration_test`

- [ ] 7.1 With the VM on the VPN, run the three `CREATE INDEX IF NOT EXISTS` statements and `ANALYZE` in place (no rebuild)
- [ ] 7.2 Run the 6.1 queries' SQL with `EXPLAIN ANALYZE` on Aurora and record the times; investigate any plan that differs from localhost's
- [ ] 7.3 Rollback: revert the commit; the indexes may stay or be dropped

## 8. Docs

- [ ] 8.1 `api/docs/occurrences.md`: the `reference` filter and what it matches (root or current winner)
- [ ] 8.2 `api/CLAUDE.md`: link filters now on four resources, the `citesReference` kind and the generic repository's translation
- [ ] 8.3 `docs/api-design-backlog.md`: the reference filter is done (rule A); reverse relations on references (`occurrences`, `collections`, `authorities` with counts) are the next candidate; field-specific filters stay open
