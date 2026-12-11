## Why

A collection's occurrences are readable as `GET /api/v1/occurrences?collection=<permid>`, but nothing
in a collection says so. A client has to know the filter exists and build the URL itself. It also
can't tell how many there are without following the URL.

The backlog ("Including related resources") names this as the first reverse relation, and its cheap
first step was an `href` alone. Seen in operation, a link with no count tells a reader too little.
Whether a collection has 0, 3 or 1,227 occurrences is the first thing a reader wants to know, and
Classic's collection output carries it (`n_occs`). The count costs one indexed query per page, so
it comes with the link. Embedding the occurrences themselves stays out.

## What Changes

- Every collection record (single read, list item, `ids` read, stub) carries
  `occurrences: { count, href }`:
  - `href` is `<base>/api/v1/occurrences?collection=<permid>`, built by the API from the
    collection's `permid`;
  - `count` is the number of occurrences that `href` lists. It is read in one query per page,
    which also means one per single read, per `ids` read and per CSV batch. The query matches
    collections the same way the `collection` filter does: by the collection's current head row.
- The field is present whether or not the collection has occurrences:
  - a collection with none has `count: 0`, and its link returns an empty first page (2,893 of
    279,599 collections on localhost);
  - the stub collection (no database) has `count: 0`.
- It comes after the record's own fields (after `legacyIDs`), as a schema single read's
  `characters` does.
- The published `Collection` component documents `occurrences` as a read-only object with a
  required integer `count` and a required string `href`. The field is not stored and is not part of
  the collection payload source, so a later write body that sends it will be rejected.
- The collections CSV gains one column, `occurrences.count`, after the `legacyIDs` columns. No
  column holds the `href`, because no CSV column ever holds one.

Not in this change:
- `include=occurrences` to embed them. It needs a cap or paging, since one collection has 1,227.
- Reverse links on other resources:
  - taxon → occurrences (`withinTaxon=`);
  - reference → occurrences (no filter yet);
  - collections on specimens (still stubbed).
- Filtering or sorting collections by their count.
- Any change to the occurrences route or its `collection` filter.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `occurrence-reads`: adds the requirement "A collection links to its occurrences". It covers the
  field, its URL and count, its presence on every collection read, the published component, and
  the CSV column.

## Impact

- **API clients:** every collection response gains one field, `occurrences`. The collections CSV
  gains one column, `occurrences.count`, at the end. Nothing is removed or renamed.
- **Code (`api/`):**
  - `lib/occurrence-repository.js`: counts the occurrences of a set of collection permids;
  - `routes/api/v1/collections/index.js` gains three things:
    - a repository wrapper that attaches the counts;
    - a `hydrate` that adds the `href`;
    - a CSV export source with the count column;
  - `lib/published-schemas.js`: `occurrences` on `Collection`.
- **Tests:**
  - collections unit and integration reads: the field, its URL and count, one count query per
    page, and that following the link lists that many of that collection's occurrences;
  - `openapi.test.js`;
  - the field-order test in `source-reads.test.js`;
  - the collections CSV.
- **Docs:** `api/CLAUDE.md`, `api/docs/occurrences.md`, `api/docs/csv-output.md` and
  `docs/api-design-backlog.md`.
- **Data integrity:** none at risk. Reads only; no DDL, migration or stored data changes.
- **Performance:** one query per collection read or page, served from the index alone
  (`occurrences_collection_idx`). On localhost it takes 2.5 ms for a typical 1,000-collection page,
  and 13–27 ms for the worst possible one.
