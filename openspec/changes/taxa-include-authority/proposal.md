## Why

A taxon names its authority only as `{ permid, citation, href }`. To show who established a name, in
what year and in which publication, a client needs a second request, for the authority, whose own
single read then fills in the reference. For a list, that is one more `ids` read per 100 authorities.
Authorities, collections, schemas and occurrences can already fill their links; taxa cannot. The
obstacle was size: filling authorities with their `legacyIDs` would have added up to 71.7 MB to a page
of 1,000 taxa. `legacy-ids-include` removed it.

## What Changes

- Taxa declare two new include names:
  - `authority` fills the `authority` link with the authority's record, as the authorities list
    returns it (its `reference` a stub);
  - `authority.reference` adds the authority's full reference to the `authority` link, which
    otherwise stays a stub. With both names, the authority is filled and so is its reference.
- The single taxon read includes both by default, beside `containingTaxa`. `GET /taxa/{permid}`
  therefore returns more than today; no field is removed or renamed. Lists and `ids` reads stay as
  they are unless asked.
- Both work in CSV. `include=containingTaxa` still doesn't.
- **Fix:** a link that is both filled and added to gets both, in whatever order the names are sent.
  Today the fill mechanism would lose the added field for one order. No declared pair of includes
  can trigger it yet; these two would be the first.
- **Fix:** in CSV, an include that adds one field to a link expands into that field's columns only,
  not the whole target's. Again, no CSV-capable include does this yet.

Not in this change: filters on taxa, an authority's taxa (`taxa: { count, href }`), and an
authority include on occurrences (`acceptedTaxon.authority`).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `taxa-reads`: the two includes, the single read's default include set, and the representation of
  `authority`.
- `resource-routes`: "Named includes": the order of names doesn't matter, a link can be both filled
  and added to, and the taxa scenarios.
- `reference-enrichment`: a filled link that is also added to, and how many reads a fill costs.
- `csv-output`: the columns of an include that adds a field to a link, and the two new includes.
- `api-description`: the taxa `include` names, and `AuthorityLink` carrying the authority's fields.
- `payload-schema-variants`: the taxon `out` variant describes a taxon list item. It no longer
  describes the single read, whose authority is filled.

## Impact

- **Code (`api/`):** `lib/link-includes.js` (fill and CSV expansion), `lib/csv.js` (nested
  expansion), `lib/resource-tables.js` (the taxa descriptor), `lib/target-reads.js` (an authorities
  read, shared with its route; the taxa read wrapped), `lib/published-schemas.js`, the taxa and
  authorities routes, tests and docs.
- **Clients:** additive. `GET /taxa/{permid}` grows by about 0.5 KB.
- **Cost:** a taxa page of 1,000 with both includes is at most about 0.9 MB and 35 ms on localhost,
  against 0.33 MB and 8 ms without (measured on the page citing the most references, 512).
- **Data integrity:** none at risk. No DDL, migration or data change; reads only.
