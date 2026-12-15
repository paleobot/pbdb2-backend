## Why

A reference does not say what in the database cites it. `add-reference-filters` made the citing
records listable (`/occurrences?reference=…` and the like), but a client reading a reference cannot
tell whether those lists hold nothing or 11,000 records without following each one. Classic answers
it with `refs show=counts`, an opt-in block. Unlike a collection, whose occurrences are its contents
(so `occurrences: { count, href }` is always present), a reference is complete without its citers:
what cites it is a reverse index over the rest of the database, wanted by some callers, not most.

## What Changes

- References declare an include, `citedBy`, that adds one field, `citedBy`, after `legacyIDs`:
  an object holding four reverse relations in alphabetical order, `authorities`, `collections`,
  `occurrences` and `schemas`, each `{ count, href }`:
  - `href` is the list the `reference` filter gives (`…/api/v1/<group>?reference=<permid>`);
  - `count` is the number of records that list holds, following the filter's rule A (any
    reference field the record shows), and `0` when nothing cites the reference.
- `citedBy` is in the single read's default include set (`GET /references/{permid}`), and opt-in on
  the list and `ids` reads. A reference filled into another resource's record does not carry it
  (filling is one level deep; single-read defaults do not apply).
- The counts are read only when `citedBy` is in the include set, in a fixed number of queries per
  read (one per relation), never one per reference.
- The published `Reference` component describes `citedBy` as read-only and not required. It is not
  a field of the reference payload source.
- CSV: with `include=citedBy`, the references CSV gains `citedBy.authorities.count`,
  `citedBy.collections.count`, `citedBy.occurrences.count` and `citedBy.schemas.count` after the
  source's columns, with no `href` columns. Without it the CSV is unchanged. RIS is unchanged.
- The occurrences cache gains `winning_identification_reference_id` (the winning identification's
  reference; `reference_id` remains the root's), a foreign key to `refs`, with a partial index on
  the occurrences whose winner cites another reference than their root. `rebuild_occurrences()`
  maintains it. It makes the occurrence count cheap (7–40 ms per page of 1,000, against 125–1,100
  ms through the identifications), and the `reference` filter on occurrences uses it instead of
  joining through `identifications`.
- Not in this change: filling a relation with its records (`include=citedBy.occurrences`), the
  block on filled references (`include=reference.citedBy`), a relation to specimens (their route is
  a stub), and counts on other resources.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `resource-routes`: a new requirement, "A reference's `citedBy` include".
- `occurrence-schema`: the cache gains `winning_identification_reference_id`, and its partial
  index.
- `occurrence-derivation`: a new requirement that the rebuild sets the winning identification's
  reference.
- `occurrence-reads`: "Occurrence filters on links" states that `reference` matches the cached
  winning identification's reference.

## Impact

- `db/03-taxa.sql`: the column, its partial index, `rebuild_occurrences()` and
  `derive_occurrences()`. Localhost `pbdb` and Aurora `pbdb2_migration_test` are altered in place:
  add the column, fill it from each winning identification, set NOT NULL, create the index. No
  rebuild. Data integrity: the cache is derived, so a wrong value would be a wrong count, never
  lost data; the backfill is checked row by row against `identifications`, and a rebuild after it
  must change no row.
- API: the references descriptor (`includes`, `exportSource`), the references read in
  `lib/target-reads.js` (counts when `citedBy` is requested, `href`s), CSV columns that appear only
  with their include, `lib/occurrence-repository.js` (the filter), the references stub.
- Tests: unit and integration (each count equals the length of the list its `href` returns).
- Docs: `api/docs/response-contracts.md`, `api/docs/csv-output.md`, `api/CLAUDE.md`,
  `docs/api-design-backlog.md`.
- Not breaking: a new include; the single read gains one field at the end.
