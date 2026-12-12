## Why

An occurrence links to four things by stub: its `collection`, the root identification's `reference`,
the winning identification's `identification.reference`, and its `acceptedTaxon`. A client showing a
page of occurrences with where they were found, what they were published in, or where they sit in the
tree has to make a second read per target. On localhost a 1,000-occurrence page cites on average 175
collections (max 588), 51 references (max 223) and 418 taxa (max 821). The include mechanism already
fills links on authorities, collections and schemas; occurrences are the next caller, and the first
whose links sit inside an embedded object (`identification.reference`) and whose useful content is a
target's own include (the accepted taxon's classification).

## What Changes

- Occurrences declare four includes, each named after the field path it fills (decided in
  exploration on 2026-12-11):
  - `collection`: fills `collection` with the collection's record;
  - `reference`: fills the root identification's `reference` with the reference's record;
  - `identification.reference`: fills the winning identification's `reference`, inside the embedded
    `identification`, with the reference's record;
  - `acceptedTaxon.containingTaxa`: adds the accepted taxon's `containingTaxa` chain to the
    `acceptedTaxon` stub, which otherwise stays a stub.
- **Path rule.** A dotted include name is the path to what it adds, and adds exactly the field its
  last step names. A step through an embedded object walks into it (`identification.`). A name that
  ends at a link fills that link; a name that continues past a link names an include of the link's
  target, whose one field is added to the stub (`acceptedTaxon.containingTaxa` is the taxa read's
  own `containingTaxa`). The link itself is not filled. (Revised 2026-12-11 after the first
  implementation filled the whole taxon; design D3a.)
- **No `identification.taxon.containingTaxa`.** The identified taxon's chain is always the accepted
  taxon's: `classification_path` is built once per concept, and every name in a concept carries it.
  On localhost, 425,229 of 1,958,994 occurrences are identified under a non-accepted name, and none
  has a different chain. One include is enough; the docs say so.
- **No `acceptedTaxon` alone.** Filling the taxon adds rank, status and two stubs; no caller wants it
  yet. If one does, `include=acceptedTaxon,acceptedTaxon.containingTaxa` composes the two.
- **No default include set.** The occurrence list and single read both default to none.
- **A filled record is the target's list record.** Each filled link is exactly what the target's list
  returns for that permid (`GET /collections?ids=X`), with every `href` the target route adds,
  including a filled collection's `occurrences: { count, href }`. Filled records do not get their
  own targets' single-read defaults, so a filled collection's `primaryReference` is a stub. An added
  field is likewise exactly the target list item's (`GET /taxa?ids=X&include=containingTaxa`), chain
  `href`s included.
- **CSV.** `collection`, `reference` and `identification.reference` fit the column model: the
  target's CSV columns under the field's path (`collection.`, `reference.`,
  `identification.reference.`). `acceptedTaxon.containingTaxa` is a 400 in CSV for now, like
  `containingTaxa` on taxa; the backlog records that it may get a CSV form later.
- **Published components.** `CollectionLink` gains every field of `Collection` as optional, as
  `ReferenceLink` already does; `TaxonLink` gains only `containingTaxa`.

Not in this change:
- `include=occurrences` on collections, and taxon → occurrences.
- Includes on the nested identification reads.
- Any CSV form for a taxon chain.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `occurrence-reads`: a new requirement for occurrence includes: the four names, what each fills,
  no default set, the same chain for identified and accepted taxa.
- `resource-routes`: "Named includes" states the path rule for dotted names (embedded objects walked,
  a name ending at a link fills it, a trailing target include adds its one field to the stub).
- `reference-enrichment`: link includes reach a link inside an embedded object; a filled record is
  the target's list record with its route's `href`s and reverse relations; a target include adds its
  one field, as the target's list item carries it, to the stub.
- `csv-output`: "Only includes that flatten are available in CSV" names the occurrence includes that
  fit and the one that does not; an expanded link takes its target's CSV columns.
- `api-description`: `CollectionLink` carries the collection's fields as optional and `TaxonLink`
  the added `containingTaxa`; the
  occurrence list and single read document `include`.

## Impact

- **API clients:** additive only. Occurrence reads without `include` are unchanged; `include` was a
  400 on occurrences and is now accepted.
- **Code (`api/`):**
  - `lib/resource-tables.js`: the occurrences descriptor names its source and declares includes; an
    include may name one include of its target;
  - `lib/link-includes.js`: dotted link paths, a target include whose field is added to the stub,
    target records hydrated by the target route's own hydration;
  - a shared per-target read (repository plus hydration) used by the target routes themselves and
    by every route whose includes fill them, so a filled record cannot drift from the target's own;
  - `routes/api/v1/occurrences/index.js`, and the collections, taxa, authorities and schemas routes
    that move to the shared target reads;
  - `lib/published-schemas.js`: `CollectionLink`, `TaxonLink`.
- **Tests:** unit and integration tests for the four includes, the CSV expansions and the CSV 400,
  the published components, and the identified/accepted chain equality on the integration database.
- **Docs:** `api/docs/occurrences.md`, `api/docs/csv-output.md`, `api/CLAUDE.md`,
  `docs/api-design-backlog.md`.
- **Data integrity:** none at risk. Reads only; no DDL, migration or stored data changes.
- **Performance:**
  - `include=collection` adds one collections read (merge, child table, occurrence count) per page,
    for up to 588 collections;
  - `include=acceptedTaxon.containingTaxa` adds one taxa read and one ancestor read per page, and
    can make a 1,000-occurrence page several MB as JSON. Sizes and timings are measured during
    implementation.
