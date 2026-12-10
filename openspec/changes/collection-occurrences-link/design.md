## Context

`add-occurrence-reads` gave occurrences a `collection` link filter: `GET /api/v1/occurrences?collection=<COL permid>`.
It lists every occurrence whose collection is that one. The filter checks the prefix (`COL`), and a
well-formed permid that names nothing returns an empty 200.

The backlog ("Including related resources") settles the general direction:
- reverse relations are open, since pagination, a count and embedding are questions for the first
  caller;
- the cheap first step is an `href` alone, which also helps discoverability;
- the collection → occurrences `href` (and maybe a count) is the first candidate.

Today a collection record is the collection payload source's `out` variant, read through `merge()`.
`hydrateSourceLinks` adds an `href` to each forward link. The published `Collection` component is
that `out` variant, published (`lib/published-schemas.js`). The API already composes fields that
aren't in a source: a schema single read's `characters`, a taxon's `containingTaxa`, and an
identification's `name`. Each is added to its published component in `publishedComponents()`.

Measured on localhost `pbdb` (2026-12-10): 2,010,858 occurrences in 276,706 collections, 1 to
1,227 per collection (median 3). 2,893 of the 279,599 current collections have none.
`occurrences_collection_idx` exists, so a later count would be an indexed `GROUP BY`.

## Goals / Non-Goals

**Goals:**

- Every collection record says where its occurrences are, at no cost per read.
- The shape can grow a `count` (or become the target of an include) without breaking clients.
- The published `Collection` describes it, and every collection response still validates.

**Non-Goals:**

- A count, embedded occurrences, or `include=occurrences`.
- Reverse links on taxa, references or specimens.
- Changing how occurrences are filtered or paged.

## Decisions

### D1. `occurrences: { href }`, an object

The field is `occurrences`, a domain noun matching the route it points to, and its value is
`{ href }`.

*Alternatives:*
- **A bare string (`occurrencesHref: "…"`).** A later count would need a second field, and the
  name ties the field to its representation.
- **A record-level `links` object (`links: { occurrences }`).** The API puts relations inside
  records as objects with `href` (forward links), and keeps the envelope's `links` for registered
  relations only (`separate-index-links`). A second, per-record `links` convention would be new.

An object with `href` is the shape a forward link already has, minus `permid`. A later
`{ count, href }` is an additive change.

### D2. Always present; composed, not read

The `href` is `<publicBaseUrl><prefix-of-occurrences>?collection=<permid>`. It is built from the
collection's `permid` with the same `groupBase()` the forward links use, so it follows the
configured public base URL and the `/api/v1` prefix. No query checks whether the collection has
occurrences: a collection with none (2,893 on localhost) gets the link, and following it returns an
empty page. Asserting that there are occurrences would need the query this step is meant to avoid.

The stub collection (no database) gets the link too. The occurrences route answers 503 with no
database, which is consistent with the rest of a stub deployment.

### D3. Added by the collections route's `hydrate`, after the record's fields

The collections route passes `registerCrudRoutes` a `hydrate` that runs `hydrateSourceLinks` and
then sets `record.occurrences`. Appending puts it last, after `legacyIDs`, as `characters` comes
after a schema's own fields. Every read path that returns JSON (single, list, `ids`, stubs) already
goes through `hydrate`. The CSV export doesn't use it for columns.

*Alternative:* add it in the repository. The repository knows no API paths ("the storage layer
never knows API paths"), so the `href` has to be written at the API boundary.

### D4. Published, read-only, outside the payload source

`publishedComponents()` adds to `Collection`:

```js
occurrences: {
  type: 'object',
  readOnly: true,
  description: "The collection's occurrences: `href` lists them (`…/api/v1/occurrences?collection={permid}`)",
  properties: { href: { type: 'string', description: '…' } },
  required: ['href'],
  additionalProperties: false,
}
```

`occurrences` is not added to `Collection`'s `required`. The integration tests validate repository
output (which has no `href` and no `occurrences`) against the same component, and `characters`
isn't required on `Schema` either. Every API response carries it, and the tests assert that.

The payload source is unchanged, because the field isn't stored. Two consequences follow, both
wanted:
- `csvColumns(collectionSource)` doesn't see it, so the collections CSV gains no column. That
  matches the rule that no CSV column is an `href`.
- When request-body validation arrives, an `in`/`patch` body containing `occurrences` falls under
  the existing rule that read-only fields sent in a body are rejected. The body schemas come from the
  source, where `occurrences` doesn't exist, so a body carrying it is an unknown property and is
  rejected all the same.

## Risks / Trade-offs

- **A link to an empty list for 2,893 collections.** → Documented in the field's description. A
  count, when wanted, tells the client before it follows the link.
- **A reverse relation that isn't a forward link may set a precedent.** → Recorded in the backlog
  as the pattern for later reverse relations (`{ href }` now, `count` and an include later), so the
  next one (taxon → occurrences) follows it or decides otherwise on purpose.
- **Collection `ids` reads of 100 collections gain 100 short URLs.** → About 80 bytes each,
  negligible beside the records.

## Migration Plan

No data, DDL or deployment steps. Rollback is a revert: the field disappears, and no client could
have written it.

## Open Questions

None blocking. The count is the natural follow-up when a client asks for it. It needs one indexed
`GROUP BY collection_id` per page (`occurrences_collection_idx`).
