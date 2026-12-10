## Why

An authority's `reference` is a stub (`permid`, `title`, `href`). A client that wants to show where
a name was published (authors, year, journal, DOI) has to read every reference separately. A list
page of 1,000 authorities cites about 300 different references, so that's 300 extra requests.
`taxa-include-classification` gave the API named includes. This change adds the first include that
fills in a forward link, on the simplest case: a single-valued, source-backed link that every
authority has (166,992 head authorities on localhost, all with a reference, 53,020 distinct).

## What Changes

- Authorities declare one include, `reference`. With it, an authority's `reference` carries the
  reference's full record (exactly what `GET /references/{permid}` returns as `data`, `legacyIDs`
  included) plus `href`, in place of the stub.
- **Default include sets:** the single authority read's default is `{ reference }`, so
  `GET /authorities/{permid}` returns the full reference with no parameter. The list's default is
  empty, so list items keep the stub unless the request sends `include=reference`. This changes the
  single read's response, but only by adding fields: the stub's `permid`, `title` and `href` are
  still there with the same meanings.
- A page's references are read in one query: the distinct permids the page cites, read through the
  references repository with an explicit limit equal to their number. The repository's default page
  size (100) would otherwise drop the rest without an error.
- **The published `ReferenceLink` component** gains every `Reference` field as an optional,
  read-only property (stub rule 2 in `api/docs/response-contracts.md` §4). One component describes
  a reference link with or without the include, at every site that links to a reference.
- **CSV:** an include now states whether it fits the column model. `reference` does: with
  `include=reference`, the authorities CSV has a column for each field of the reference's `out`
  variant under `reference.` (`reference.authors.familyName`, `reference.publicationYear`,
  `reference.legacyIDs.…`), in place of `reference.permid` and `reference.title` alone. The header
  depends on the include set, never on the records. An include that doesn't fit (`classification` on
  taxa) is still a 400 in CSV.
- The single authority CSV/RIS question doesn't arise: authorities offer CSV on the list only.

Not in this change:
- `include=reference` on collections, schemas or occurrences, and arrays of links
  (`additionalReferences`).
- Nested includes (the embedded reference's own links stay stubs; references have none today).
- Reconciling an authority's `citation` and `year` with its reference (backlog, "The authority's
  copy of its reference's data"). The include makes the reference's current values visible to
  clients; it doesn't change what's stored.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `reference-enrichment`: "Authority reads embed their reference" splits by include set. Without the
  include, it's the stub. With `reference` in the read's include set, it's the full reference record
  plus `href`. The single read includes it by default. A page with more than 100 distinct references
  fills every one.
- `csv-output`: "Includes are not available in CSV" becomes "only includes that fit the column model
  are available". "Columns are fixed by the resource's schema" adds that the columns depend on the
  include set. "Complex fields are flattened by rule" gains the rule for a filled-in link.
- `api-description`: the link components (at least `ReferenceLink`) describe the target's fields as
  optional, and the authorities list and single read document `include`.

## Impact

- **API clients:** `GET /authorities/{permid}` returns more fields under `reference`; nothing is
  removed or renamed. The authorities list and its CSV are unchanged unless `include=reference` is
  sent.
- **Code (`api/`):**
  - `lib/resource-tables.js`: the authorities `includes` declaration.
  - A route-level step that fills a link from the target's repository (new, or in
    `lib/crud-routes.js`).
  - `lib/repository.js`: the explicit-limit `ids` read and `readHead` options.
  - `lib/published-schemas.js`: link components carry the target's fields.
  - `lib/csv.js` and `lib/export.js`: per-include CSV columns and the per-include CSV flag.
- **Tests:** authorities unit and integration tests, `openapi.test.js`, `csv-output.test.js`,
  `source-reads.test.js` (published-schema conformance with a filled-in link).
- **Docs:** `api/docs/csv-output.md`, `api/CLAUDE.md`, `docs/api-design-backlog.md`.
- **Data:** none. No DDL, migration or stored data changes.
- **Performance:** one extra query per page or single read when the include applies (plus the
  references codec context). The single authority read always pays it, by default.
