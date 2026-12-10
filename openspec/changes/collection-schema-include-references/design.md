## Context

`authority-include-reference` built the link-include machinery (`api/src/lib/link-includes.js`):
- a descriptor's include names a source property (`link: 'reference'`) whose `x-link` gives the
  target;
- `withLinkIncludes` wraps the resource's repository, so the list, the single read and the export
  path all fill the link;
- a page's distinct permids are read once from the target's own repository, with
  `page: { limit: ids.length }`;
- `csv: true` lets a CSV expand the link into the target's columns (`linkExpansions`);
- the references target is already in `filledLinkTargets()`, so `ReferenceLink` already carries
  every `Reference` field as optional.

`linkIncludes()` accepts only a single-valued link: it reads `properties[link]['x-link']` and
throws otherwise. `fillLink` replaces `record[field]` and knows nothing of arrays.

Collections and schemas each have:
- `primaryReference`: a single link (`referencePermid` codec, `null` when removed);
- `additionalReferences`: an array whose `items` are links (`referenceLinks` codec, child rows in
  id order, removed ones omitted).

Collections use `registerCrudRoutes` (list + single, CSV on the list). Schemas register their own
routes: the list through `listReadHandler`, and a single read that composes the repository head with
`readSchemaCharacters`. Schemas offer no CSV and today declare no includes. The `resource-routes`
"route with no includes" scenario uses `include=characters` on schemas.

Measured on localhost `pbdb` (2026-12-10):

| | Collections | Schemas |
|---|---|---|
| Current heads | 279,599 | 8 |
| With child rows | 278,150 | 1 |
| Child rows | 441,514 (mean 1.59, max 466) | 1 |
| Child rows citing a non-head reference | 0 | 0 |

Child-row counts per collection: 190,670 have 1, 65,148 have 2, 14,180 have 3–4, 6,047 have 5–9,
1,713 have 10–19, 343 have 20–48, 35 have 51–96 and 14 have 100–466 (the largest is
`COL-161726-32`). The primary is among the child rows for all but 155 collections that have them.

Distinct references per 1,000-collection page (permid order): the first five pages cite 75–309, and
the worst page cites 1,909 in `additionalReferences`. The primaries are almost always a subset of
these.

Decided in exploration (2026-12-10): one include per field (option A), so `primaryReference` and
`additionalReferences`, not a combined `references`. Both work in CSV. Exploration first said
`additionalReferences` couldn't, assuming a third separator level was needed. But a reference's
only array is `authors` (checked with `csvColumns(referenceSource)`: 25 columns, two of them under
`authors`), so within `additionalReferences` it needs only the second separator, `;`. The user chose
to expand it.

## Goals / Non-Goals

**Goals:**

- `include=primaryReference` and `include=additionalReferences` on the collections and schemas list
  and single reads, filling stubs with the reference's full record plus `href`.
- `primaryReference` in each single read's default set.
- One target read per page however many link includes ask for that target, with no silent
  truncation even past 1,000 distinct references.
- Collections CSV with either include, by the existing column rules.
- Every response still validates against the published components, with no component change.

**Non-Goals:**

- The collection → occurrences reverse `href` (next change).
- A combined `references` include, nested includes, includes on occurrences or taxa.
- Any change to how the primary and additional references are stored or ordered (the committee's
  question, `docs/api-design-backlog.md`, "Collection reference model").
- Making the schema tree (`characters`) a named include.

## Decisions

### D1. A link include may name an array of links

`linkIncludes()` accepts a property whose `x-link` is on the property itself (one link) or on its
`items` (a list of links), and records which: `{ field, target, many }`. Anything else still throws
at startup.

The declarations, identical in shape on collections and schemas:

```js
includes: {
  primaryReference: {
    description: "the primary reference's full record, as `GET /references/{permid}` returns it",
    link: 'primaryReference',
    singleDefault: true,
    csv: true,
  },
  additionalReferences: {
    description: "each additional reference's full record, as `GET /references/{permid}` returns it",
    link: 'additionalReferences',
    csv: true,
  },
},
```

Schemas declare the same two names. Their `csv` flags have no effect, since schemas offer no CSV,
but are kept so the two declarations stay alike.

### D2. One target read per page, for every link include that names that target

`withLinkIncludes` groups the link includes in the read's include set by target. For each target,
it:
1. collects the distinct non-null permids from every requested field of every record (the single
   link's `permid`, and each array item's `permid`);
2. reads them once, `target.readHeads({ ids, page: { limit: ids.length } })`;
3. replaces each stub, single or item, with the record found for its permid. A permid the read
   didn't return keeps its stub, as before.

Array items are replaced in place, so order, the repeated primary and the stored length are
unchanged. A removed item is already absent (codec), and a removed primary is already `null`.

Grouping by target is the second caller the authorities change didn't have. With both includes,
`primaryReference` would otherwise read references that `additionalReferences` reads anyway (all
but 155 collections). It is a dozen lines, and it keeps the "one extra query" cost model true.

*Alternatives:*
- **One read per include.** Simpler, but it reads the primaries twice when both are asked for.
- **A combined `references` include.** Rejected in exploration (option B): it can't be honest in
  CSV.

### D3. No cap on a target read

The authorities change argued that `ids.length ≤ MAX_LIMIT` because a page holds at most 1,000
records with one link each. With arrays that no longer holds: the worst localhost page cites 1,909
distinct references. The read stays one `permid = ANY($1)` with `limit = ids.length`. The generic
repository applies the given limit and never clamps it (`MAX_LIMIT` is enforced only on the request
query schema), so no chunking is needed. A 2,000-element array parameter is routine for PostgreSQL.
The module's header comment is corrected to say why one read suffices.

*Alternative:* chunk at `MAX_LIMIT`. Rejected: it adds a loop for no measured need. If the apply
timing (task 7) shows the worst page is slow, revisit.

### D4. Default include sets: `{ primaryReference }` on the single read

- `primaryReference` is the single read's default, as `reference` is on authorities. A client
  showing one collection or schema wants its primary reference, and it costs one indexed read.
- `additionalReferences` is not in any default. It is unbounded (466 on one collection, 100+ on
  14), and the stub already lists every permid, so a client can opt in when it needs the details.
- Lists default to empty, per "Named includes".

`GET /collections/X` therefore equals `GET /collections?ids=X&include=primaryReference`, and the
same holds for the schema part of `GET /schemas/X`.

*Alternative:* both in the single default. That would make the largest single reads (hundreds of
embedded references) the default for a field most clients only list.

### D5. Schemas: pass includes through the hand-written routes

Schemas keep their own routes. The change wraps the schemas repository with `withLinkIncludes`, as
the authorities and collections routes do, and:
- passes `includes` to `listRouteSchema` and `listReadHandler` on the list;
- gives `singleRouteSchema` `includes`, and calls `repository.readHead(permid, { includes:
  collectIncludes(request.query) })` in the single read, before composing `characters`.

With no database the stub tree is returned with the stub link, as on the other routes (no target
repository).

The `resource-routes` scenario "A route with no includes rejects the parameter" moves to
`GET /api/v1/references` and `/references/{permid}`, which declare none. `include=characters` on
schemas becomes an unknown-name 400, which lists `additionalReferences, primaryReference`.

### D6. CSV: a list of links expands like a list of objects

`include=primaryReference` on the collections CSV goes through the existing path:
- `linkExpansions` maps `primaryReference` to `referenceSource`;
- `csvColumns` expands it at `['primaryReference']`, giving `primaryReference.permid`,
  `primaryReference.title`, `primaryReference.publicationType`,
  `primaryReference.authors.familyName`, … `primaryReference.legacyIDs.…`.

`include=additionalReferences` needs one branch in `csv.js`'s walk. Today an array whose `items`
carry `x-link` gives `<field>.permid` only. When the field is in `expand`, the walk instead
descends into the target's `out` variant under `[field, '[]']`, at the next depth, as it already
does for an array of plain objects. That gives `additionalReferences.permid`,
`additionalReferences.title`, … with items joined by `|`, and `additionalReferences.authors.familyName`
with each item's authors joined by `;`. The existing rules then apply unchanged:
- an item lacking a field still takes its position;
- an item whose stub was kept (its reference no longer a head) has only `permid` and `title`;
- `href` is skipped.

`linkExpansions` needs no change: it already maps the include's field to its target's source.

If the reference source ever gains an array inside `authors`, `csvColumns` throws at startup (its
existing depth check). The CSV then fails to boot rather than writing a wrong header, and the
`additionalReferences` flag would have to be dropped then.

*Alternative:* keep `additionalReferences` a 400 in CSV. Rejected by the user: it fits the column
model, and the backlog rule is CSV wherever an include fits.

## Risks / Trade-offs

- **Large responses with `include=additionalReferences`.** A 1,000-collection page can embed about
  1,900 distinct references (more items, since repeats are filled from the same record), and one
  collection embeds 466. → It's opt-in only. Apply measures the worst page's time and size and
  records them below.
- **The single collection and schema reads get heavier by default** (one more `= ANY` read). →
  The same trade was measured on authorities: about 0.5 ms.
- **Repeated references are separate copies in the JSON.** Filled items are spread copies, as on
  authorities, so a mutation of one can't alter another, and the serializer writes each in full. →
  Accepted. Sharing objects would save memory but couple records.
- **The target read grows past 1,000 ids.** → D3. One `= ANY` read; checked on the worst page
  during apply.
- **Schemas' route is hand-written, so the wrapper could be skipped on one path.** → Integration
  tests cover the schemas list and single read with and without the includes.

## Migration Plan

No data, DDL or deployment steps. Rollback is a revert: single reads return to the stub.

## Open Questions

None blocking.

Measured during apply (2026-12-10, localhost `pbdb`, warm, `curl` total time; median of 60
requests for one record and 15 for a page; the worst page is the 123rd 1,000-collection page in
permid order, from `COL-122217-25`, with 3,230 additional-reference items citing 1,909 distinct
references):

| Read | Median | Min | Size |
|---|---|---|---|
| `GET /collections/COL-1-79` (default fill) | 3.1 ms | 1.5 ms | 2 kB |
| `GET /collections?ids=COL-1-79` (stubs) | 2.4 ms | 1.3 ms | 1 kB |
| Worst page, stubs | 46.9 ms | 37.5 ms | 1,549 kB |
| Worst page, `include=additionalReferences` | 83.1 ms | 62.5 ms | 2,660 kB |
| Worst page, both includes | 82.4 ms | 66.6 ms | 3,000 kB |
| `GET /collections/COL-161726-32?include=additionalReferences` (466 items) | 14.3 ms | 11.2 ms | 296 kB |

The default fill costs the single read under a millisecond. On the worst page, the one uncapped
target read of 1,909 references costs about 36 ms and adds about 1.1 MB. Adding
`primaryReference` costs nothing measurable, since its references are already in that read
(design D2). No chunking is needed (D3).
