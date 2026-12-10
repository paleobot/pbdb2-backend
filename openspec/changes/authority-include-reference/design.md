## Context

`taxa-include-classification` added named includes:
- a descriptor declares `includes: { name: { description, singleDefault? } }`;
- the routes accept a comma-separated `include` on the list and the single read;
- `collectIncludes` hands the repository a `Set`, and each repository attaches what it is asked for;
- any include in CSV is a 400 (`sendExport`).

Its only include, `classification`, is built inside the taxa repository. There, `singleDefault` is
documentation: `readHead` attaches the chain unconditionally.

An authority's `reference` is a source-backed link. The `referencePermid` codec reads it from
`authorities.reference_id` into `{ permid, title }`, and `hydrateSourceLinks` adds `href`. The
generic repository builds the authority record and knows nothing about references beyond that codec
lookup. The references route has its own repository (`repositoryForResource(fastify, 'references')`),
whose `readHeads({ ids })` merges each reference through `referenceSource`. That is exactly the
record `GET /references/{permid}` returns.

Measured on localhost `pbdb`: 166,992 head authorities, every one with a reference, citing 53,020
distinct references. None point at a removed or superseded reference. A list page of 1,000
authorities cites 298 to 342 distinct references.

Decided in exploration (2026-12-09):
- the include is `reference`;
- the single read's default set is `{ reference }`, and the list's is empty;
- `ReferenceLink` is extended (stub rule 2), not replaced by a `oneOf`;
- the embedded reference is the references route's own record, `legacyIDs` included;
- the include works in CSV;
- a page's references are read in one query with an explicit limit.

## Goals / Non-Goals

**Goals:**

- `include=reference` on the authorities list, and `{ reference }` as the single read's default,
  fill the stub with the reference's full record plus `href`.
- The fill is a general step for a single-valued link include on a source-backed resource, so
  collections and schemas can declare `primaryReference` later without new machinery.
- One extra query per page (or single read), whatever the number of distinct references, with no
  silent truncation.
- CSV with `include=reference` has the reference's columns; CSV with an include that can't be
  flattened stays a 400.
- Every response still validates against the published components.

**Non-Goals:**

- Arrays of links (`additionalReferences`), includes on collections, schemas or occurrences, and
  descriptor links (taxa, occurrences).
- Nested includes. The embedded reference's own links stay stubs; references declare none today.
- Changing the `title` label, or anything about the authority's copied `citation` and `year`.

## Decisions

### D1. A link include is declared by naming the link, and filled by a repository wrapper

The authorities descriptor declares:

```js
includes: {
  reference: {
    description: "the reference's full record, as `GET /references/{permid}` returns it",
    link: 'reference',      // the source property to fill; its x-link names the target
    singleDefault: true,
  },
},
```

`withLinkIncludes(repository, { source, includes, targets })` (new module `lib/link-includes.js`)
returns a repository with the same two methods:

- `readHeads(criteria)` calls the base `readHeads`, then fills each link include in
  `criteria.includes`.
- `readHead(permid, { includes })` calls the base `readHead`, then fills each link include in
  `includes` ∪ the `singleDefault` names.

`targets` maps a target route group to its repository. The authorities route passes
`{ references: repositoryForResource(fastify, 'references') }`. The route wraps its repository
once, and passes the wrapped repository to `registerCrudRoutes`. The list handler, the single
handler and the export path all call the repository, so all three get the fill with no change to
the handlers beyond passing `includes` through.

For a link include, `singleDefault` is now behaviour: the wrapper applies it. For `classification`,
which isn't a link include and isn't wrapped, the taxa repository still attaches the chain itself.
Both meet the same rule from outside, and the `Include` typedef says which part applies to which.

*Alternatives:*
- **Fill in `crud-routes.js` handlers.** Three call sites (single, list, export), each needing the
  target repository.
- **Fill inside the generic repository's `toRecords`.** That couples the generic repository to other
  resources' repositories, and to route-level knowledge of includes.

### D2. One read per page, with an explicit limit

The fill collects the distinct permids of the included link across the records. Null links (a
removed reference) are skipped. It reads them with

```js
target.readHeads({ ids, page: { limit: ids.length } })
```

The generic `readHeads` applies `DEFAULT_LIMIT` (100) when no `page` is given. Without the explicit
limit, a 1,000-authority page citing about 300 references would get 100 back, and the other
authorities would silently keep stubs. A list page or export batch is at most `MAX_LIMIT` (1,000)
records, so `ids.length` ≤ 1,000 and one `= ANY` read suffices; no chunking.

Each record's link is then replaced by the target record found for its permid. `hydrate` runs
after the fill, as now, and `addHref` adds `href` to the filled object, which still has `permid`.
A permid the read didn't return (the reference was removed between the two reads) keeps its stub.

### D3. The filled link is the target's record, unmodified

The filled object is the target repository's record as `GET /references/{permid}` returns it as
`data`: `permid`, `title` and every other `out` field, `legacyIDs` included, plus `href`. Stub rule 1
holds because these are the target's own fields. An untitled reference has no `title` key, as its
stub has none. No field is renamed, dropped or added except `href`.

### D4. `ReferenceLink` gains the target's fields, only for targets an include fills

`published-schemas.js` builds `<Target>Link` from the stub's properties (`permid`, the label). When
any descriptor declares a link include into a target, that target's `Link` component also gets every
property of the target's published component as optional. `required` is unchanged, so one component
describes the stub and the filled link (stub rule 2). `AuthorityLink`, `CollectionLink` and
`TaxonLink` are untouched until an include fills them.

*Alternatives:*
- **Extend every link component.** It would document fields that no include can produce.
- **`oneOf: [ReferenceLink, Reference + href]`** at the authority's `reference`. Rejected in
  exploration: it is against stub rule 2 and hard on generated clients.

### D5. CSV: an include says whether it flattens, and a filled link expands in place

`Include` gains `csv: boolean`. A link include into a single-valued link sets it, and
`classification` doesn't. `sendExport` rejects only includes without `csv`; the message is unchanged.

`csvColumns(source, { expand })` takes the link properties to expand (`{ reference: referenceSource
}`). At an expanded link, the walk emits the target's `out` columns under the link's path, instead
of `<field>.permid` and `<field>.<label>`. That gives `reference.permid`, `reference.title`,
`reference.publicationType`, `reference.authors.familyName`, … `reference.legacyIDs.…`. `href` is
skipped as everywhere. The target's `permid` and `title` come first in its schema order, so the first
two columns match the stub's. The existing array rules apply unchanged: `authors` is the first array
level, so `|`.

The CSV serializer is built once per route and include set. `listReadHandler` keeps a small cache
keyed by the sorted CSV-capable include names, so the header stays a function of the include set
only, never of the records.

### D6. No database: the stub stays a stub

With no PostgreSQL connection, reads fall back to stubs and there is no references repository. The
include is still accepted (the parameter is validated as usual), and the stub's link is returned
unfilled. This is the one case where the include set doesn't decide the shape. It only happens in
the no-database fallback, which already returns placeholder data.

## Risks / Trade-offs

- **The single authority read gets heavier by default:** one more query, and a bigger `reference`.
  → Measured during apply on localhost. It is one `= ANY` read of one row, and was the decision taken
  in exploration.
- **The fill depends on the target route's read staying in step with its own route.** → The wrapper
  calls the same repository the references route uses, so they can't drift. An integration test
  compares a filled link with `GET /references/{permid}`'s `data`.
- **`ReferenceLink` documents fields at sites that can't carry them yet** (collections, schemas,
  occurrences). → They are optional, and each of those sites gets the include in a later change. A
  note in the component's description says the extra fields appear only when the reference is
  included.
- **A wide CSV.** The reference adds about 25 columns, more with `legacyIDs`. → Only with
  `include=reference`; the default header is unchanged.
- **Mixed meanings of `singleDefault`** (behaviour for link includes, documentation for
  `classification`). → One typedef comment states it, and the observable rule is identical.

## Migration Plan

No data, DDL or deployment steps. Rollback is a revert; the single read returns to the stub.

## Open Questions

None blocking.

Measured during apply (2026-12-10, localhost `pbdb`, warm, `curl` total time, median of 60 requests
for one record and 15 for a page; `AUT-1-33`):

| Read | Median | Min |
|---|---|---|
| `GET /authorities/AUT-1-33` (default fill) | 3.4–3.6 ms | 1.8–2.2 ms |
| `GET /authorities?ids=AUT-1-33` (stub) | 2.8–3.1 ms | 1.5–1.6 ms |
| `GET /authorities?limit=1000` (stub) | 17.7 ms | 12.2 ms |
| `GET /authorities?limit=1000&include=reference` | 22.8 ms | 18.0 ms |

The default fill costs the single read about half a millisecond. The 1,000-item page cites 298
distinct references, all filled by one read; it costs about 5 ms more and grows from 449 kB to
750 kB.
