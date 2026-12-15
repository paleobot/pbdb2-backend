## Why

A reference does not say what in the database cites it. `add-reference-filters` made the cited
records listable (`/occurrences?reference=…` and the like), but a client reading a reference cannot
tell whether those lists hold nothing or 11,000 records without following each one. Classic answers
it with `refs show=counts`. The collection → occurrences link (`{ count, href }`) set the pattern:
an always-present object, with a count when it costs about one indexed query per page.

## What Changes

- Every reference the API returns carries four reverse relations, after `legacyIDs`, in
  alphabetical order: `authorities`, `collections`, `occurrences` and `schemas`. Each is
  `{ count, href }`:
  - `href` is the list the `reference` filter gives (`…/api/v1/<group>?reference=<permid>`);
  - `count` is the number of records that list holds, following the filter's rule A (any
    reference field the record shows), and `0` when nothing cites the reference.
  This applies to the single read, list, `ids` read, stub read, and every reference filled by an
  include on another resource.
- The counts are read in a fixed number of queries per read (one per relation), never one per
  reference.
- The published `Reference` component describes the four fields as read-only and not required;
  `ReferenceLink` gains them as optional, like its other fields. They are not fields of the
  reference payload source.
- The references CSV gains `authorities.count`, `collections.count`, `occurrences.count` and
  `schemas.count` after the source's columns, with no `href` columns. RIS is unchanged.
- The occurrences cache gains `winning_identification_reference_id` (the winning identification's
  reference; `reference_id` remains the root's), a foreign key to `refs`, with a partial index on
  the occurrences whose winner cites another reference than their root. `rebuild_occurrences()`
  maintains it. It makes the occurrence count cheap (7–40 ms per page of 1,000, against 125–1,100
  ms through the identifications), and the `reference` filter on occurrences uses it instead of
  joining through `identifications`.
- Not in this change: a relation to specimens (their route is a stub), includes that fill these
  relations, and counts on other resources.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `resource-routes`: a new requirement, "A reference links to the records that cite it".
- `occurrence-schema`: the cache gains `winning_identification_reference_id`, and its partial
  index.
- `occurrence-derivation`: a new requirement that the rebuild sets the winning identification's
  reference.
- `occurrence-reads`: "Occurrence filters on links" states that `reference` matches the cached
  winning identification's reference.

## Impact

- `db/03-taxa.sql`: the column, its partial index, `rebuild_occurrences()`. Localhost `pbdb` and
  Aurora `pbdb2_migration_test` are altered in place: add the column, fill it from each winning
  identification, set NOT NULL, create the index. No rebuild. Data integrity: the cache is derived,
  so a wrong value would be a wrong count, never lost data; the backfill is checked row by row
  against `identifications`, and a rebuild after it must change no row.
- `api/src/lib/target-reads.js` (the references read: counts wrapper and `href`s),
  `api/src/lib/occurrence-repository.js` (the filter), the references route's stub and `exportSource`
  in `resource-tables.js`, `api/src/lib/published-schemas.js` if the components need it.
- Tests: unit and integration (each count equals the length of the list its `href` returns).
- Docs: `api/docs/response-contracts.md`, `api/docs/csv-output.md`, `api/CLAUDE.md`,
  `docs/api-design-backlog.md`.
- Not breaking: new read-only fields and CSV columns appended at the end.
