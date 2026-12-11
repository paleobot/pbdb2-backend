## Context

`add-occurrence-reads` gave occurrences a `collection` link filter: `GET /api/v1/occurrences?collection=<COL permid>`.
It lists every occurrence whose `collection_id` is the head row of that collection
(`COLLECTION_ID_SQL` in `lib/occurrence-repository.js`). The filter checks the prefix (`COL`), and
a well-formed permid that names nothing returns an empty 200. The occurrences route has no
`removed` predicate: the cache holds only live occurrences.

The backlog ("Including related resources") set the general direction:
- reverse relations are open, since pagination, a count and embedding are questions for the first
  caller;
- the cheap first step is an `href` alone, which also helps discoverability;
- the collection → occurrences `href` (and maybe a count) is the first candidate.

This change first did the `href` alone. Seeing it in operation, the user asked for the count too
(2026-12-10). This design covers both.

Today a collection record is the collection payload source's `out` variant, read through `merge()`.
`hydrateSourceLinks` adds an `href` to each forward link, and the published `Collection` component
is that `out` variant, published (`lib/published-schemas.js`). The API already composes fields
that aren't in a source, each added to its published component in `publishedComponents()`:
- a schema single read's `characters`;
- a taxon's `containingTaxa`;
- an identification's `name`.

A route's repository is read through two methods, `readHeads` (lists, `ids` reads, CSV batches)
and `readHead` (single reads). `withLinkIncludes` already wraps them to add data after a read.

Measured on localhost `pbdb` (2026-12-10):
- 2,010,858 occurrences in 276,706 collections, 1 to 1,227 per collection (median 3);
- 2,893 of the 279,599 current collections have none.

The count query (D5), warm:

| Page | Collections with occurrences | Occurrences counted | Time |
|---|---|---|---|
| First 1,000 collections in permid order | 992 | 3,684 | 2.5 ms |
| The 1,000 collections with the most occurrences | 1,000 | 143,497 | 13–27 ms |

The plan for the worst page is a nested loop: `collections_permid_head_idx` finds the
collections, then an index-only scan of `occurrences_collection_idx` (no heap fetches) counts each.

Through the API on localhost (after implementation, 2026-12-10; median-ish of 6 runs):
- `COL-1-79` counts 37, the number of rows its `href` lists. `COL-123927-36`, the largest, counts
  1,227, and paging its `href` lists 1,227.
- `GET /collections?limit=1000`: 65–75 ms as JSON, 59–60 ms as CSV. The count query is about
  2.5 ms of that.
- The whole collections CSV export (279,599 rows, 142 MB) took 16.6 s, with about 280 count
  queries. Its `occurrences.count` column sums to 2,010,858, exactly the number of occurrences.
  Exactly 2,893 rows count 0.

## Goals / Non-Goals

**Goals:**

- Every collection record says where its occurrences are and how many there are.
- One count query per read or page, never one per collection.
- The count always equals the number of occurrences the `href` lists.
- The shape can grow (an include could later fill it) without breaking clients.
- The published `Collection` describes the field, and every collection response still validates.

**Non-Goals:**

- Embedded occurrences, or `include=occurrences`.
- Reverse links on taxa, references or specimens.
- Filtering or sorting collections by count.
- Changing how occurrences are filtered or paged.

## Decisions

### D1. `occurrences: { count, href }`, an object

The field is `occurrences`, a domain noun matching the route it points to. Its value is
`{ count, href }`, in that order, so `href` comes last as it does in a forward link.

*Alternatives:*
- **A bare string or number (`occurrencesHref`, `occurrenceCount`).** Two loose fields for one
  relation, with names tied to their representation.
- **A record-level `links` object (`links: { occurrences }`).** The API puts relations inside
  records as objects with `href` (forward links), and keeps the envelope's `links` for registered
  relations only (`separate-index-links`). A second, per-record `links` convention would be new.

### D2. Always present. The `href` is composed, the count is read

The `href` is `<publicBaseUrl><prefix-of-occurrences>?collection=<permid>`. It is built from the
collection's `permid` with the same `groupBase()` the forward links use, so it follows the
configured public base URL and the `/api/v1` prefix.

The count is read (D5). A collection with none has `count: 0` and still gets the `href`, which
returns an empty page. The field is never dropped: a client can always read `occurrences.count`.

The stub collection (no database) is `{ count: 0, href }`. The stub's own record carries
`occurrences: { count: 0 }`, and `hydrate` adds the `href`. The occurrences route answers 503 with
no database, which is consistent with the rest of a stub deployment.

### D3. The repository reads the count, the route's `hydrate` adds the `href`

The data and the URL come from different layers:
- **Count:** the collections route wraps its repository (after `withLinkIncludes`). After each
  `readHeads` or `readHead`, the wrapper sets `record.occurrences = { count }` from one count
  query (D5). A permid the query doesn't return gets `0`. Setting the key last puts it after
  `legacyIDs`.
- **`href`:** the route's `hydrate` runs `hydrateSourceLinks`, then sets
  `record.occurrences = { ...record.occurrences, href }`. The repository knows no API paths ("the
  storage layer never knows API paths"), so the `href` is written at the API boundary.

Every read path goes through both:
- JSON single reads, lists and `ids` reads, and the CSV export (page, `ids` and every streamed
  batch) all read through `readHeads` or `readHead`;
- JSON responses go through `hydrate`.

*Alternative:* count inside `merge()`, as a computed column of the collections read. The count is
a different table's fact, and the generic repository has no such hook. A wrapper keeps it out of
the shared code, as `withLinkIncludes` does.

### D4. Published, read-only, outside the payload source

`publishedComponents()` adds to `Collection` a read-only `occurrences` object. Its properties are
`count` (a non-negative integer) and `href` (a string). Both are required, and no other property is
allowed.

`occurrences` is not added to `Collection`'s `required`. The integration tests validate unwrapped
repository output (which has neither) against the same component, and `characters` isn't required
on `Schema` either. Every API response carries the field, and the tests assert that.

The payload source is unchanged, because the field isn't stored. When request-body validation
arrives, the body schemas come from the source, where `occurrences` doesn't exist. A body carrying
it is therefore an unknown property and is rejected.

### D5. One count query per read, matching the filter

`lib/occurrence-repository.js` (which owns the filter's head rule) exports a function that counts
the occurrences for a set of collection permids:

```sql
SELECT c.permid, count(*)::int AS count
FROM collections c JOIN occurrences o ON o.collection_id = c.id
WHERE c.permid = ANY($1) AND c.succeeded_by_id IS NULL
GROUP BY c.permid
```

This is the `collection` filter's join (the head row), so `count` is exactly the number of items
its `href` lists. Absent permids count `0`. An empty set makes no query. Each `readHeads` call
(at most 1,000 collections) makes one count query, and so does each `readHead`. Costs are in the
Context table.

### D6. The CSV gets `occurrences.count`

A count is data and fits the CSV column model (a path into the record). The `href` doesn't, as no
CSV column ever holds one. The collections route therefore passes `registerCrudRoutes` an
`exportSource`: the collection source plus a read-only `occurrences: { count }` property. Its
columns are the source's own, then `occurrences.count` last. The published component and the
payload source itself are unchanged. Link includes, which expand through the export source, see the
same properties as before.

*Alternative:* no CSV column. A collection download without its occurrence count misses what
Classic's has (`n_occs`), and the column costs the same query the JSON read already makes.

## Risks / Trade-offs

- **One more query on every collection read.** → 2.5 ms typical, under 30 ms for the worst
  possible page, served from the index alone. A whole-result CSV export makes one per batch of
  1,000.
- **The count and the list are read at different moments.** → A write between the two could
  make them differ. Writes are still stubbed, and a count is a snapshot like `meta.returned`.
- **A reverse relation that isn't a forward link may set a precedent.** → Recorded in the backlog
  as the pattern for later reverse relations: always an object with an `href`, and a default
  `count` only when it costs about one indexed query per page. An include of the related records
  would fill the same object. Taxon → occurrences, whose count walks a subtree per taxon, probably
  gets `{ href }` alone by default.
- **Every collection read pays for the count, wanted or not.** → Kept as a default after
  discussion (2026-12-10). It is the reverse-relation counterpart of a forward link's
  always-present stub, it costs little and a fixed amount, and it makes the relation visible.

## Migration Plan

No data, DDL or deployment steps. Rollback is a revert: the field and the CSV column disappear, and
no client could have written them.

## Open Questions

None.
