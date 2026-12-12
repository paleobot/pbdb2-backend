## Context

Named includes exist on taxa (`containingTaxa`, built by the taxa repository), authorities
(`reference`), and collections and schemas (`primaryReference`, `additionalReferences`). The link
includes all go through `withLinkIncludes` (`api/src/lib/link-includes.js`), which wraps a route's
repository and, after each read, replaces stubs with the target's records: one `readHeads({ ids })`
per target per read, uncapped. So far every link it fills is a root property of a payload source,
every target is `references`, and a reference record has no links of its own, so a filled reference
needs no hydration beyond the `href` the citing route adds.

Occurrences break all three assumptions:
- `identification.reference` is a link inside the embedded `identification` object;
- the targets include `collections`, whose records carry links (`primaryReference`,
  `additionalReferences`) and a reverse relation (`occurrences: { count, href }`) that the collections
  route adds in a repository wrapper and its `hydrate`; and `taxa`, whose chain entries get their
  `href`s from the taxa route's `hydrate`;
- `acceptedTaxon.containingTaxa` names an include of a link's target, read under that include.

Occurrences have their own repository (`occurrence-repository.js`) and descriptor `links` for SQL
projection; `occurrenceSource` (`payloadSchemas/occurrence.schema.js`) describes the read and already
marks all four links `x-link`. It is used today only as the CSV `exportSource`.

Decisions from exploration (2026-12-11): the four names; only the accepted taxon's chain; no default
include set; the chain include is a 400 in CSV, with a backlog note.

Data (localhost): per 1,000-occurrence page, 175 collections on average (max 588), 51 references
(max 223), 418 taxa (max 821). Identified and accepted chains never differ (D2).

## Goals / Non-Goals

**Goals:**
- `include=collection`, `reference`, `identification.reference` and `acceptedTaxon.containingTaxa`
  on the occurrence list (and `ids`, CSV, export) and single read.
- A filled record equals what the target's own list returns for it, `href`s and reverse relations
  included, by construction rather than by a parallel code path; so does a field a target include
  adds.
- The path rule for dotted names is enforced where includes are declared, and a name adds exactly
  the field its last step names.

**Non-Goals:**
- `include=acceptedTaxon` or `identification.taxon[.containingTaxa]`.
- Transitive includes (a filled collection's `primaryReference` filled).
- `include=occurrences` on collections; includes on nested identification reads.
- A CSV form of a taxon chain.

## Decisions

### D1. An include names a link path and, optionally, one include of the target

`Include` gains `targetInclude?: string`: an include of the link's target (D3a). `link` may be a
dotted path through object properties of the source (`identification.reference`); arrays are
allowed only at its end, as today. At declaration time (`linkIncludes()`), each link include is
checked:
- the path resolves to an `x-link` property or an array of them, as today;
- its `targetInclude`, if any, is declared by the target's descriptor;
- the include's name is `link`, or `link.targetInclude`. This makes the naming rule ("an include's
  name is the path of the field it adds or fills") a startup failure rather than a convention. The
  existing names (`reference`, `primaryReference`, `additionalReferences`) already satisfy it.

One target include, not a list: the name adds exactly the field its last step names (D3a), and two
target includes would make `link.a.b` ambiguous between a path inside `a` and a second include.

Occurrences declare:

| name | link | targetInclude | csv |
|---|---|---|---|
| `collection` | `collection` | | yes |
| `reference` | `reference` | | yes |
| `identification.reference` | `identification.reference` | | yes |
| `acceptedTaxon.containingTaxa` | `acceptedTaxon` | `containingTaxa` | no |

None is `singleDefault`.

*Alternative:* a free-form `name` with `link` and `targetInclude` unchecked. Rejected: the rule was
just adopted and is cheap to enforce.

### D2. Only the accepted taxon's chain

`classification_path` is computed per concept (`db/03-taxa.sql`, the `_dt_path` build keyed by
`con_rep`) and stored on every taxa row of the concept, so an identified taxon's chain is its
accepted taxon's by construction. Checked on localhost: of 1,958,994 occurrences with a `taxa` row
for the identified taxon, 425,229 are identified under a name that is not the accepted one, and the
paths differ on 0. A second include would return the same chain on another link. The docs say the
accepted taxon's chain is also the identified name's.

### D3. A filled record is the target's list record, as the target route serves it

A filled link (an include whose name ends at the link) is exactly what `GET /<target>?ids=<permid>`
returns for that permid: the target repository's record, passed through the target route's own
record wrappers and `hydrate`. Concretely:
- a filled `reference` is unchanged from today (references have no wrapper and no links);
- a filled `collection` carries `href`s on its `primaryReference` and `additionalReferences` stubs and
  `occurrences: { count, href }`.

The list record, not the single record: the target's single-read defaults are not applied, so a
filled collection's `primaryReference` stays a stub. Filling is one level deep.

This settles the backlog's open note that a collection filled by `include=collection` "is read from
the collections repository, without the route's count wrapper": it carries the count. The cost is one
index-only count query per read, the same one a collections page pays.

*Alternatives:*
- The bare target repository, as today: a filled collection would lack `occurrences` and the `href`s
  on its own links, so it would not be what the collections route returns. Rejected.
- Hydrating filled records by walking their target's payload source: gives `href`s but not the count,
  and is a second description of each route's hydration that can drift. Rejected.

### D3a. A target include adds its one field to the stub (revised 2026-12-11)

An include whose name continues past the link (`acceptedTaxon.containingTaxa`) does not fill the
link. The target is read with the target include, through the same target read and `hydrate` as
D3, and the stub gets the one field the target include is named for, as the target's list item
carries it: `acceptedTaxon` becomes `{ permid, name, containingTaxa, href }`, the chain with every
entry's `href`. A permid the target read does not return keeps its bare stub.

The first version filled the link with the taxon's whole record and its chain. Seen in use, the
name read as "the accepted taxon's `containingTaxa`" while the response also carried `rank`,
`nomenclaturalStatus`, `authority` and `accepted`, which the name does not mention and which the
proposal had already judged unwanted. Under the revision:
- a name adds exactly the field its last step names, whether that step is a link (filled) or a
  target include (added);
- names compose without overlap: the whole taxon with its chain would be
  `include=acceptedTaxon,acceptedTaxon.containingTaxa`, the union of two independent names, should
  `acceptedTaxon` ever be declared;
- each occurrence carries less (no taxon fields beside the chain).

JSON:API's `include=comments.author` does include the intermediate `comments`, but its included
resources sit in a separate `included` array; here records embed in place, so the analogy buys
little.

The added field arrives after the stub's own fields and before the citing route's `href`, as `href`
comes last on every filled link.
### D4. Each route group's read is built once and shared

A new module (`lib/target-reads.js`) builds, per route group that a link include can fill
(`references`, `collections`, `taxa`), its read: `{ repository, hydrate }`, given the Fastify
instance and the group's own mounted prefix (derived from the citing group's prefix with
`groupBase()`; the taxa chain `href`s need the taxa group's own prefix). The collections and taxa
routes use it for themselves (moving `withOccurrenceCounts` and the collection and taxa `hydrate`
out of their route files), and every route with link includes passes the reads it needs as
`targets`. The collections read is itself wrapped by `withLinkIncludes` for its own includes; a
target read is called with only the include's `targetInclude` (or none), so those includes stay
unfilled.

`withLinkIncludes` takes `targets: Record<group, { repository, hydrate }>` and hydrates each record
the target read returns before replacing stubs. The citing route's own `hydrate` still runs over the
citing record afterwards; re-adding the filled link's `href` writes the same value.

*Alternative:* the occurrences route builds collections and taxa reads inline. Rejected: it would
copy the collections count wrapper and both `hydrate`s, which is the drift D3 exists to avoid.

### D5. One read per target and target include

Fills are grouped by `(target, targetInclude)`. Today's grouping by target becomes a special case:
`reference` and `identification.reference` share one references read per page (51 references on an
average page, 223 at most). An include into the same target with a different target include (or
none) gets its own read, so no record carries content it was not asked for.

Walking a dotted link: the stubs are gathered by following the path's object steps (`identification`)
and replaced in the same parent object. A missing or `null` parent is skipped, as a `null` link is.
The embedded `identification` is always present today.

### D6. The occurrences descriptor names its source

`occurrences` gains `source: occurrenceSource`, and the descriptor typedef's `source` changes meaning
slightly: it is the source a resource's records conform to, and reads go through `merge()` only for a
descriptor with a `jsonbColumn` (the generic repository, which already refuses a descriptor without a
source, is never built for occurrences). Occurrences keep their descriptor `links`, which drive SQL
projection and `href`s; the source's `x-link`s drive the includes, CSV and the published component.
The route then takes `exportSource` from the descriptor's `source`.

*Alternative:* pass `occurrenceSource` to `withLinkIncludes` in the route only. Rejected:
`filledLinkTargets()` and `linkExpansions()` find link includes from descriptors, and would miss
occurrences.

`taxa` gets no source in this change: nothing reads taxa through link includes or CSV expansion.

### D7. CSV expands into the target's CSV columns

`linkExpansions()` expands a link into its target descriptor's `exportSource ?? source`, so an
expanded collection gets `collection.occurrences.count` beside the collection's other columns,
matching D3. References have no `exportSource`, so existing CSVs are unchanged. `csvColumns` already
expands a dotted path (`identification.reference`) because it matches expansions by the joined path.
`acceptedTaxon.containingTaxa` has no `csv` flag, so a CSV request naming it is the existing 400.

An expanded collection is wide (every collection column, including location and lithology), which is
what the collections CSV already serves; no special case.

### D8. Published link components

`filledLinkTargets()` says, per target, what includes can put on a link into it: `'record'` for a
target some include fills (`references`, `collections`), otherwise the fields target includes add
(`taxa`: `containingTaxa`, D3a). So `CollectionLink` gains every `Collection` property as optional,
with its `required` list unchanged, as `ReferenceLink` did, and `TaxonLink` gains only
`containingTaxa` (a `ContainingTaxon` or `null`). `TaxonLink` is also used by links nothing adds to
(`identification.taxon`, a taxon's `accepted`); its description says the field is added only by an
include naming the link followed by `.containingTaxa`.

## Risks / Trade-offs

- [Chain pages are large: 418 distinct taxa per page, chains up to 70 deep, the same chain repeated
  per occurrence] → opt-in only, no default set; size and time measured on the worst localhost page
  during implementation and recorded in the change.
- [Filling collections runs the whole collections read (merge, child table, count) for up to 588
  collections] → it is one read per page, the same work a 588-item collections page does; measured
  with the above.
- [Moving the collections and taxa route internals into a shared module could change their own
  responses] → their existing unit, integration and conformance tests cover both routes unchanged.
- [`CollectionLink` grows many optional properties, which generated clients see on every use of
  that link] → the same trade-off accepted for `ReferenceLink`; one component per target keeps the
  description simple. `TaxonLink` grows by one (D8).
- [The identified/accepted chain equality is a property of the taxa build, not a constraint] → an
  integration test asserts it on the test database, and D2 names the code that guarantees it.

## Measurements

Taken 2026-12-11 on localhost (`pbdb`, 2,010,858 occurrences in 2,011 pages of 1,000 in `permid_no`
order), in process through `app.inject()`, the median of three warm runs per row (a throwaway script,
not kept). Paging by `permid_no` from the start gives an average of 172
distinct collections and 385 distinct taxa per page, slightly off the exploration's 175 and 418,
which paged differently; the worst pages below are the maxima under this paging.

| include | most collections (page 516: 650 collections, 55 taxa) | most taxa (page 1277: 233 collections, 829 taxa) |
|---|---|---|
| none | 31 ms, 1.19 MB | 27 ms, 1.13 MB |
| `collection` | 82 ms, 2.26 MB | 61 ms, 3.01 MB |
| `reference` | 30 ms, 1.59 MB | 30 ms, 1.45 MB |
| `identification.reference` | 26 ms, 1.59 MB | 29 ms, 1.45 MB |
| `acceptedTaxon.containingTaxa` | 41 ms, 3.28 MB | 81 ms, 4.77 MB |
| all four | 83 ms, 5.15 MB | 121 ms, 7.29 MB |

Re-measured after D3a: the chain include had been 3.58 and 5.07 MB when it filled the whole taxon,
so the taxon's other fields cost about 0.3 MB per page. Timings vary by about 20 ms between runs.
The chain include dominates size (each occurrence repeats its whole chain); the collections read
(merge, child table, count) dominates time. Both stay opt-in, with no default set.

## Migration Plan

None: reads only, additive. Rollback is reverting the commit.

## Open Questions

None blocking. Sizes and timings for D3/D5 are measured during implementation.
