## Why

A collection's occurrences are readable as `GET /api/v1/occurrences?collection=<permid>`, but nothing
in a collection says so. A client has to know the filter exists and build the URL itself. The
backlog ("Including related resources") names this as the first reverse relation, to be done as a
cheap first step: an `href` alone, with no count and no embedding. That makes the relation
discoverable without opening the pagination and size questions an include would raise.

## What Changes

- Every collection record (single read, list item, `ids` read, stub) carries
  `occurrences: { href }`, where `href` is `<base>/api/v1/occurrences?collection=<permid>`. It is
  composed by the API from the collection's `permid`: no query, and nothing stored.
- It is present whether or not the collection has occurrences. On localhost, 2,893 of 279,599
  collections have none, and their link returns an empty first page. A count would need a query per
  page and is left for later.
- It is an object, not a bare URL string, so a `count` can be added later without changing the
  shape.
- It comes after the record's own fields (after `legacyIDs`), as a schema single read's
  `characters` does.
- The published `Collection` component documents `occurrences` as a read-only, API-composed
  property. It is not part of the collection payload source, so:
  - the collections CSV has no column for it (CSV columns come from the source, and no CSV column
    is an `href`);
  - a later write body that sends it will be rejected under the existing read-only rule.

Not in this change:
- A count of occurrences, or `include=occurrences` to embed them.
- Reverse links on other resources: taxon → occurrences (`withinTaxon=`), reference →
  occurrences (no filter yet), and collections on specimens (stubbed).
- Any change to the occurrences route or its `collection` filter.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `occurrence-reads`: adds the requirement "A collection links to its occurrences", covering the
  field, its URL, its presence on every collection read, the published component, and the absence of
  a CSV column.

## Impact

- **API clients:** every collection response gains one field, `occurrences`. Nothing is removed
  or renamed. CSV is unchanged.
- **Code (`api/`):**
  - `routes/api/v1/collections/index.js`: a `hydrate` that adds the field after the source links;
  - `lib/published-schemas.js`: `occurrences` on `Collection`.
- **Tests:** collections unit and integration reads (the field, its URL, that following it lists
  that collection's occurrences), `openapi.test.js`, the field-order test in `source-reads.test.js`,
  and the collections CSV header.
- **Docs:** `api/CLAUDE.md`, `api/docs/occurrences.md` and `docs/api-design-backlog.md`.
- **Data integrity:** none at risk. Reads only; no DDL, migration or stored data changes.
- **Performance:** none. A string per record, no query.
