## Why

A taxon names its authority only as `{ permid, citation, href }`. To show who established a name, in
what year and in which publication, a client needs a second request, for the authority, whose own
single read fills in the reference. For a list, that is one more `ids` read per 100 authorities.
Authorities, collections, schemas and occurrences can already fill their links; taxa cannot. The
obstacle was size: filling authorities with their `legacyIDs` would have added up to 71.7 MB to a page
of 1,000 taxa. `legacy-ids-include` removed it.

## What Changes

- Taxa declare a new include name, `authority`. It fills the `authority` link with the authority's
  record, its `reference` filled too: what `GET /authorities/{permid}` returns.
- The reference always comes with the authority. For half of the taxa it is not where the name was
  published, and only the authority's `publishedInReference` says so, so the two are never separated.
  This is the one include that fills a link inside the record it fills.
- The single taxon read includes it by default, beside `containingTaxa`. `GET /taxa/{permid}`
  therefore returns more than today; no field is removed or renamed. Lists and `ids` reads stay as
  they are unless asked.
- It works in CSV. `include=containingTaxa` still doesn't.

Not in this change: filters on taxa, an authority's taxa (`taxa: { count, href }`), and an
authority include on occurrences.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `taxa-reads`: the include, the single read's default include set, and the representation of
  `authority`.
- `resource-routes`: the taxa scenarios of "Named includes".
- `reference-enrichment`: a link include may read its target with one of the target's own includes.
- `csv-output`: the columns of such an include, and `authority` on taxa.
- `api-description`: the taxa `include` names, and `AuthorityLink` carrying the authority's fields.
- `payload-schema-variants`: the taxon `out` variant describes a taxon list item. It no longer
  describes the single read, whose authority is filled.

## Impact

- **Code (`api/`):** `lib/link-includes.js` and `lib/csv.js` (the nested fill and its columns),
  `lib/resource-tables.js` (the taxa descriptor), `lib/target-reads.js` (an authorities read, shared
  with its route; the taxa read wrapped), `lib/published-schemas.js`, the taxa and authorities routes,
  tests and docs.
- **Clients:** additive. `GET /taxa/{permid}` grows by about 0.5 KB.
- **Cost:** a taxa page of 1,000 with the include is at most about 0.9 MB and 35 ms on localhost,
  against 0.34 MB and 14 ms without (measured on the page citing the most references, 512).
- **Data integrity:** none at risk. No DDL, migration or data change; reads only.
