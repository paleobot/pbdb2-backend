## Why

A collection's and a schema's references are stubs (`permid`, `title`, `href`). A client showing
where a collection was recorded from (authors, year, journal, DOI) has to read each reference
separately: on localhost a list page of 1,000 collections cites up to 1,909 distinct references.
`authority-include-reference` added the mechanism for filling a forward link, and noted
`primaryReference` on collections and schemas as the next sites. This change adds them, plus the
first include that fills a list of links, `additionalReferences`.

## What Changes

- Collections and schemas each declare two includes, named after their fields (one include per
  field, decided in exploration on 2026-12-10):
  - `primaryReference`: fills the primary reference's stub with the reference's full record (what
    `GET /references/{permid}` returns as `data`) plus `href`, as `reference` does on authorities;
  - `additionalReferences`: fills each item of the array the same way, in place, keeping the stored
    order and the repeated primary.
- **Default include sets:** a single read's default is `{ primaryReference }`. `additionalReferences`
  is opt-in on both reads, because one collection has 466 additional references. List defaults stay
  empty. The single read's response changes only by adding fields.
- **One read per target.** When both includes apply, a page's references are read together: the
  distinct permids across both fields, in one query with an explicit limit. On localhost the primary
  is in `additionalReferences` for all but 155 of 278,150 collections with child rows, so the second
  include costs almost nothing extra. A page can cite more than the maximum page size (1,909 on the
  worst 1,000-collection page); the read is not capped.
- **CSV (collections only; schemas offer no CSV):** both includes fit the column model.
  - `include=primaryReference` gives the reference's columns under `primaryReference.`, as on
    authorities.
  - `include=additionalReferences` gives the same columns under `additionalReferences.`, with items
    joined by `|`. A reference's only array, `authors`, sits one level down and joins with `;`
    (`additionalReferences.authors.familyName` = `Smith;Jones|Lee`), as `lithofacies.adjectives`
    already does. This is the first list of links a CSV expands: a small `csv.js` change.
    (Exploration first assumed this needed a third separator level. It doesn't.)
- **Schemas:**
  - the list and the single read accept `include`;
  - the single read's schema part follows the same default set, and the character/state tree is
    unchanged;
  - the `resource-routes` scenario that used `include=characters` on schemas as its "route with no
    includes" example moves to a route that still has none.
- `ReferenceLink` already describes every `Reference` field as optional (the references target is
  already filled), so the published components don't change. The operations gain `include`.

Not in this change:
- The collection → occurrences reverse `href` (a separate change, next).
- Nested includes, includes on occurrences or taxa, and an include covering both reference fields
  under one name (`references`).
- Anything about the collection reference model (whether the primary belongs among the additional
  references, and whether their order means anything): filled items are returned as stored.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `reference-enrichment`: "Collection and schema reads embed primary and additional references"
  splits by include set. With no include it's the stub, and with `primaryReference` or
  `additionalReferences` in the read's include set it's the full reference plus `href`. A single
  read fills `primaryReference` by default. The references a page cites are read in one query per
  target, however many there are.
- `csv-output`: "Complex fields are flattened by rule" expands an included list of links as well as
  a single link, with collections examples. "Only includes that flatten are available in CSV" names
  both collection includes as fitting.
- `api-description`: the collections and schemas list and single reads document `include`, with
  `primaryReference` as the single read's default.
- `resource-routes`:
  - "Named includes": its "route with no includes" scenario no longer uses schemas;
  - "Schemas aggregate read representation": the schema part follows the read's include set.

## Impact

- **API clients:**
  - `GET /collections/{permid}` and `GET /schemas/{permid}` return more fields under
    `primaryReference`; nothing is removed or renamed;
  - lists, their CSV, and `additionalReferences` everywhere are unchanged unless `include` is sent;
  - `include=characters` on schemas stays a 400, now as an unknown name rather than an unknown
    parameter.
- **Code (`api/`):**
  - `lib/resource-tables.js`: collections and schemas `includes`;
  - `lib/link-includes.js`: link includes on array items, and one read per target;
  - `lib/csv.js`: expand an included list of links;
  - `routes/api/v1/collections/index.js` and `routes/api/v1/schemas/index.js`: wrap their
    repositories, pass `includes` through, and the schemas single read passes its include set to
    `readHead`.
- **Tests:**
  - unit: `link-includes.test.js`, a collections/schemas includes test, `csv.test.js`,
    `csv-output.test.js`, `openapi.test.js`, and existing assertions that a single read's
    `primaryReference` is a stub;
  - integration: `reads.test.js` and `csv-output.test.js`.
- **Docs:** `api/docs/csv-output.md`, `api/CLAUDE.md`, `docs/api-design-backlog.md`.
- **Data integrity:** none at risk. Reads only; no DDL, migration or stored data changes.
- **Performance:**
  - the single collection and schema reads pay one more `= ANY` read, by default;
  - a list page with `include=additionalReferences` can be much larger (a full reference per
    item, and up to 466 items on one collection).
