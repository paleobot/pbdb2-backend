## Why

A client cannot ask which records come from a given paper. A reference is linked from occurrences,
collections, authorities and schemas, but no list can be filtered by it, so "everything in the
database from this reference" means paging through whole tables. Classic answers it with `ref_id`
(and `any_ref_id` on collections). It is also the prerequisite for a later reverse relation on
references (`occurrences: { count, href }` and the like), whose `href` needs a filter to point at.

## What Changes

- A `reference` link filter on the `occurrences`, `collections`, `authorities` and `schemas` lists.
  It takes one `REF` permid and matches a record when that reference appears in **any** of the
  record's reference fields (decided 2026-12-14, "rule A"):
  - occurrences: `reference` (the root identification's) or `identification.reference` (the
    current winning identification's). An older, superseded identification's reference does not
    count, because the record does not show it;
  - collections and schemas: `primaryReference` or any item of `additionalReferences`;
  - authorities: `reference`.
- The filter follows the existing link-filter contract: a value that is not a `REF` permid is a
  400 naming `reference`, an empty value is a 400, and a well-formed permid naming nothing is an
  empty 200. It composes with `ids`, the other filters, pagination, CSV and the whole-result
  export, and appears in the API description.
- The generic repository (collections, authorities, schemas) learns to translate link filters;
  today only the occurrence repository does. A link filter may now match more than one column,
  including a child table's.
- `db/02-core.sql` gains indexes on `collections(reference_id)`, `authorities(reference_id)` and
  `additional_collection_refs(reference_id)`. They are created in place on localhost and Aurora
  `pbdb2_migration_test`; no rebuild.
- Not in this change: field-specific filters (`primaryReference=`, `identificationReference=`), a
  filter on taxa (through the authority), occurrences cited only by a superseded identification,
  and reverse relations on references.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `resource-routes`: "Per-entity link filters" allows a link filter to match several links of the
  record, a child table's included, and lists the resources that declare `reference`; a new
  requirement defines `reference` on collections, schemas and authorities.
- `occurrence-reads`: "Occurrence filters on links" adds `reference`, matching the root or the
  current winner's reference.

## Impact

- `api/src/lib/resource-tables.js` (filter declarations), `api/src/lib/field-filter-ops.js` (the
  link kind's description), `api/src/lib/repository.js` (link-filter translation),
  `api/src/lib/occurrence-repository.js` (the `reference` predicate).
- `db/02-core.sql`: three indexes. Indexes only: no data is written or changed, so there is no
  risk to data integrity. Creating them on Aurora takes a lock on each table while it builds
  (seconds); nothing else uses `pbdb2_migration_test`.
- Tests: unit (querystring, translation, descriptions) and integration against the real DDL.
- Docs: `api/docs/occurrences.md`, `api/CLAUDE.md` (link filters), `docs/api-design-backlog.md`
  (the reference filter is done; reverse relations on references are next).
- No breaking change: a new optional parameter on four lists.
