## 1. DDL guarantees (`db/02-core.sql`)

- [x] 1.1 Add `UNIQUE (collection_id, reference_id)` to `additional_collection_refs` and `UNIQUE (schema_id, reference_id)` to `additional_schema_refs`, in their `CREATE TABLE`s. Drop `additional_collection_refs_collection_idx` and update its comment to say the unique index serves the `collection_id = ANY(…)` read (D2)
- [x] 1.2 Add the child-side trigger function, which takes the parent table and FK column as trigger arguments. It re-reads the row by `id` (and passes if the row is gone), compares the row's `reference_id` with the parent's current `reference_id`, and raises `23514` with the child table, row id, parent id and reference id (D3)
- [x] 1.3 Add the parent-side trigger function, which takes the child table and FK column as arguments. It re-reads the parent's current `reference_id` and raises `23514` if any child row of that parent cites it (D3)
- [x] 1.4 Declare the four `CREATE CONSTRAINT TRIGGER … DEFERRABLE INITIALLY DEFERRED FOR EACH ROW`s: AFTER INSERT OR UPDATE on both child tables, and AFTER UPDATE OF `reference_id` on `collections` and `schemas`. Place each after its tables in `02-core.sql`
- [x] 1.5 Run `npm test`, which includes the `db/tests/ddl-layout.test.js` guard, and confirm the layout guard passes with the new functions and triggers in `02-core.sql`

## 2. DDL integration tests (`api/test/integration/additional-refs.test.js`)

- [x] 2.1 Primary inserted as an additional reference fails with `23514`, for collections and for schemas
- [x] 2.2 A swap in one transaction (insert v2 with primary B, delete the swung B row, insert A) commits, and v2 has primary B and rows A and C
- [x] 2.3 A swap left half-done (insert v2 with primary B only) fails at COMMIT, and v1 is still the head with its rows
- [x] 2.4 An in-place `UPDATE collections SET reference_id = <a child's ref>` fails at COMMIT
- [x] 2.5 A new version of a cited reference (refs swing) commits, and a row inserted then deleted in one transaction commits
- [x] 2.6 A duplicate `(parent, reference)` fails at once with `23505` on both tables. A collection version swing with child rows raises no unique violation

## 3. Migration filters

- [x] 3.1 `migrate-collections.js`: keep the collection's resolved primary `refs.id` in `collectionMeta`, skip a secondary ref resolving to it, count the skips, and print `Primary repeats skipped:` in the final report (D1)
- [x] 3.2 `migrate-pbot-schemas.js`: move the choice of which additional references to insert into an exported pure helper. It takes the primary's resolved id and the resolved additional ids, and returns the ids to insert and the repeats. Skip the primary's id and ids already seen, log each repeat with the schema's and the reference's `pbotID`, and print `Additional refs: inserted=<n>, repeats=<m>` (D1)
- [x] 3.3 Unit-test the helper in `migrations/src/tests/pbot-schemas-refs.test.js`: the same reference listed twice, two references resolving to one Classic ref through `pbdbid`, an additional reference listed twice, and no repeats
- [x] 3.4 Check that `parsePbotSchemasSummary` still passes on a summary with `repeats=1`, and add that case to `pbot-schemas-summary.test.js`
- [x] 3.5 (Found at 6.1.) `run-migrations.js`: `additional_schema_refs` leaves the `pbot-schemas` step's `writes` (it may stay empty) but stays in `firstWriterOf`, like `cycle_cuts`. Add a delta spec for `migration-runner`

## 4. Sources, fixtures and docs

- [x] 4.1 `payloadSchemas/collection.schema.js`: rewrite the comment above `primaryReference` (dropping its out-of-date counts) and the `additionalReferences` description, so they say the primary is not among the rows and that the database refuses it
- [x] 4.2 `payloadSchemas/schema.schema.js`: rewrite the header comment's reference paragraph and the `additionalReferences` description ("may include the primary") in the same way
- [x] 4.3 `payloadSchemas/tests`: in `sources.test.js` drop the "the primary may repeat" assertions and the repeat case from the `out` tests, and in `storage.test.js` change the "keeping a repeated primary" tests to use a different reference
- [x] 4.4 `api/test` unit tests: change the `source-reads.test.js`, `reference-includes.test.js` and `repository.test.js` fixtures so no child row repeats its primary, and rename the tests and comments that describe a repeat. Leave `link-includes.test.js` as it is
- [x] 4.5 `api/test/integration`: in `reads.test.js`, the schema read (line ~135), the include test (~373), the 1,005-reference test (exclude the primary from the child rows, which then number 1,004) and the merge test (~533). In `csv-output.test.js`, the seed's `r.id IN (c.reference_id, min(id))` becomes a non-primary reference, and its `additionalReferences` assertions are adjusted to match. Rename the repeat-describing tests
- [x] 4.6 `api/docs/response-contracts.md`: replace the two "repeats … returned as stored" sentences with a note that the repeat was dropped by this change
- [x] 4.7 `docs/api-design-backlog.md`, "Collection reference model": record the fix as done (sources, the three guards, the new counts), keep the committee's order question open, and add the write-path rule to "Write path": a merged result citing the primary among `additionalReferences` is a 400, the server does not swap them, and a client sends both fields (D4)

## 5. Verify

- [x] 5.1 Run `npm test` and `npm run test:integration`. Both pass
- [x] 5.2 Record the collections step's time on localhost before the rebuild (the last runner log is the baseline). Baseline: 42.9 s and 40.9 s (the two localhost `--createdb` runs of 2026-11-25); Aurora took 607 s the same day
## 6. Rebuild localhost

- [x] 6.1 Rename localhost `pbdb` to `pbdb_pre_drop_primary` as the backup and rollback point. Create a fresh `pbdb` with `CREATE EXTENSION postgis`, then run the full runner with `--createdb` (MariaDB `pbdb_2026_10_18`, public PBot only) Done 2026-12-14; the first attempt stopped at `pbot-schemas` on the runner's "must grow" check (fixed in 3.5)
- [x] 6.2 Confirm `additional_collection_refs` = 163,519, `Primary repeats skipped:` = 277,995, and `additional_schema_refs` = 0 with `repeats=1`. Compare every other table's count with `pbdb_pre_drop_primary`: all unchanged. Compare the collections step's time with 5.2 Result: only `additional_collection_refs` 441,514 → 163,519, `additional_schema_refs` 1 → 0, and `persons`/`permids` +1 (PBot gained one public person). Collections step 40.9 s, as before
- [x] 6.3 Confirm that the dropped rows are exactly the repeats: `pbdb_pre_drop_primary`'s child rows minus those citing their parent's primary equal the new child rows, compared by (parent permid, reference permid), for both tables Result: identical (163,519 keys, by legacy IDs); old had no duplicate keys
- [x] 6.4 Run the payload audit, and query that no child row cites its parent's primary in either table Result: audit clean (12 steps); 0 child rows cite their primary
- [x] 6.5 Spot-check the API against localhost: a collection that had only its primary returns `additionalReferences: []`, and one with other references returns them without the primary Result: COL-2-76 (only its primary before) → `[]`; COL-26-54 → REF-5-07, REF-24441-05 without its primary REF-24432-32; SCH-10000003-48 → `[]`; CSV agrees
- [x] 6.6 Once 6.2–6.5 pass, drop `pbdb_pre_drop_primary` Dropped 2026-12-14

## 7. Rebuild Aurora `pbdb2_migration_test`

- [x] 7.1 Make sure the VM is on the VPN (a "Connection refused" from the cluster host means it isn't). From `migrations/`, set `PG_HOST/PG_PORT/PG_USER/PG_PASSWORD` from the `PG_MIGRATED_*` values, `PG_DATABASE=pbdb2_migration_test` and `PG_CA_CERT` to the repo-root `global-bundle.pem`. Done 2026-12-14: reachable, PG 18.3, 0 connections
- [x] 7.2 Drop and recreate `pbdb2_migration_test` in place, `CREATE EXTENSION postgis`, and run the full runner with `--createdb` (same sources as 6.1). The last run took about 38 minutes. Done 2026-12-14: PostGIS 3.6.3; success, 12 steps, audit clean, 78m06s (collections 5m46s, occurrences 30m03s); `additional_collection_refs` 163,519, `Primary repeats skipped:` 277,995, `additional_schema_refs` 0 with `repeats=1`
- [x] 7.3 Run the payload audit on Aurora. Compare every table's count, and every table's content sorted with `COLLATE "C"`, against localhost. Everything should match except the known 1,039 reprojected `collections.location` rows. Done 2026-12-14: audit 0 violations on all 10 entities; counts and per-table row fingerprints (md5 of each row as jsonb, summed) identical on all 50 tables except `collections.location` and the build-time `created_at` of `occurrences`, `taxa`, `taxa_linnaean` and `taxa_clades` (every other column of those four matches)
- [x] 7.4 Rollback for both databases: revert the commit and rebuild in the same way. The dropped rows can be re-derived from `secondary_refs` and PBot
