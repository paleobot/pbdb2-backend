## 1. Declarations (design D1, D6)

- [x] 1.1 `api/src/lib/resource-tables.js`: the `Include` typedef gains `targetInclude?: string` (9.1),
  and `link` is documented as a dotted path through object properties (arrays only at its end).
- [x] 1.2 The `ResourceDescriptor` typedef's `source`: the source a resource's records conform to;
  read through `merge()` only for a descriptor with a `jsonbColumn`.
- [x] 1.3 The occurrences descriptor names `source: occurrenceSource` and declares `includes`:
  `collection`, `reference`, `identification.reference` (each `link` = its name, `csv: true`) and
  `acceptedTaxon.containingTaxa` (`link: 'acceptedTaxon'`, `targetInclude: 'containingTaxa'`, no
  `csv`). No `singleDefault`. The chain include's description says the identified taxon's chain is
  the same (D2).

## 2. Link includes (design D1, D3, D5)

- [x] 2.1 `api/src/lib/link-includes.js`, `linkIncludes()`: resolve a dotted `link` through the
  source's object properties; check the `targetInclude` against the target descriptor's
  `includes`; check the include's name is `link` or `link.targetInclude`; return
  `{ path, target, many, targetInclude? }`. Each failure throws naming the include.
- [x] 2.2 `withLinkIncludes`: `targets` becomes `Record<group, { repository, hydrate }>`; group fills
  by `(target, targetInclude)`; read each group once with
  `readHeads({ ids, page: { limit: ids.length }, includes })`; hydrate each returned record with the
  target's `hydrate`; at the path (walking object steps, skipping a `null` or absent parent), single
  or array, replace each stub with the record, or with a target include add its field to the stub
  (9.2).
- [x] 2.3 `linkExpansions()`: key `expand` by the link's dotted path, and expand into the target
  descriptor's `exportSource ?? source` (D7).
- [x] 2.4 Update the module header: dotted paths, target includes, the filled record as the target's
  hydrated list record, one read per target and target include.

## 3. Shared target reads (design D4)

- [x] 3.1 New `api/src/lib/target-reads.js`: per group (`references`, `collections`, `taxa`), build
  `{ repository, hydrate }` from the Fastify instance and the group's own prefix (derived with
  `groupBase()` from the caller's prefix). Collections: the repository wrapped by `withLinkIncludes`
  (references target) and the occurrence-count wrapper, and the collection `hydrate` with its
  `occurrences.href`. Taxa: the taxa repository and the taxa `hydrate` (links + chain `href`s).
  References: the references repository and `hydrateSourceLinks`. With no database, `repository` is
  undefined.
- [x] 3.2 Move `withOccurrenceCounts` and the collection `hydrate` out of
  `routes/api/v1/collections/index.js`, and the taxa `hydrate` out of `routes/api/v1/taxa/index.js`,
  into the shared reads; both routes build themselves from them.
- [x] 3.3 The authorities, collections and schemas routes pass `targets` from the shared reads.

## 4. Occurrences route

- [x] 4.1 `routes/api/v1/occurrences/index.js`: wrap the occurrence repository with
  `withLinkIncludes` (`source: descriptor.source`, `includes: descriptor.includes`, targets
  `collections`, `references`, `taxa`); pass `includes` to `registerCrudRoutes`; take `exportSource`
  from `descriptor.source`.
- [x] 4.2 Check the route's `hydrate` leaves filled records intact: `hydrateLinkHrefs` rewrites the
  same `href`, and `identification` keeps its filled `reference`.
- [x] 4.3 Update the route's header comment and the occurrences descriptor comment.

## 5. Published components (design D8)

- [x] 5.1 Confirm `filledLinkTargets()` now yields `collections` and `taxa`, and that
  `published-schemas.js` gives `CollectionLink` every `Collection` property as optional, `required`
  unchanged, and `TaxonLink` only `containingTaxa` (9.3).
- [x] 5.2 The `include` parameter descriptions on both occurrence operations list the four names and
  no default set.

## 6. Unit tests

- [x] 6.1 `api/test/link-includes.test.js`: a dotted path fills inside an embedded object and skips a
  `null` parent; the target include is passed to the target read and only its field is added to
  the stub; the target's `hydrate` runs on each record; two includes into one target with the same
  target include share one read, with different ones two; declaration checks throw (unknown target
  include, name not equal to the path, path through a non-object).
- [x] 6.2 `api/test/occurrences.test.js` (fake `pg`): each of the four includes fills only its
  field; no include changes nothing; the single read has no default; `/occurrences/X?include=…`
  equals the `ids` read's item; an unknown name such as `identification.taxon.containingTaxa` is a
  400 listing the four names; a `null` `acceptedTaxon` stays `null`.
- [x] 6.3 A filled collection equals the collections `ids` item, `occurrences` and nested `href`s
  included, and its `primaryReference` is a stub; the added chain equals the taxa `ids` item's with
  `include=containingTaxa`, chain `href`s included, on an otherwise unchanged stub.
- [x] 6.4 CSV (`csv-output.test.js`, `csv.test.js`): `include=collection` gives the collections CSV
  columns under `collection.`, `collection.occurrences.count` included, no `href` column;
  `include=identification.reference` gives `identification.reference.` columns;
  `include=acceptedTaxon.containingTaxa` is a 400 naming it.
- [x] 6.5 `openapi.test.js`: the occurrence operations' `include` enum; `CollectionLink` carries the
  collection's fields and `TaxonLink` only `containingTaxa`, `required` unchanged; `AuthorityLink`
  unchanged.
- [x] 6.6 Existing collections, taxa, authorities and schemas tests pass unchanged after 3.2–3.3.
- [x] 6.7 Every filled occurrence response validates against the published `Occurrence` component
  (`test/published.js`).

## 7. Integration tests

- [x] 7.1 `test/integration`: on the test database, each include on an occurrence page and a single
  read; filled records equal the targets' `ids` items; responses validate against the published
  components.
- [x] 7.2 CSV with `include=collection,reference,identification.reference` (header and one row
  checked) and the chain include's 400.
- [x] 7.3 Where the test database has an occurrence identified under a non-accepted name: its
  identified and accepted taxa have the same `containingTaxa`.

## 8. Measure and document

- [x] 8.1 On localhost, time and size the worst 1,000-occurrence page (most distinct collections;
  most distinct taxa) with each include and with all four, against no include; record the numbers in
  design.md.
- [x] 8.2 `api/docs/occurrences.md`: the four includes, the path rule, the filled record, the chain
  note (identified = accepted), and the CSV 400.
- [x] 8.3 `api/docs/csv-output.md`: occurrence include columns; expansion uses the target's CSV
  columns.
- [x] 8.4 `docs/api-design-backlog.md`, "Including related resources": an update of 2026-12-11 for
  occurrence includes (path rule, filled record = target's list record with reverse relations,
  replacing the "carries no `occurrences`" note), and the note that chain includes on occurrences
  may get a CSV form later (a permid-chain column or rank columns). Also a note (discussed
  2026-12-11): a derived include vocabulary, every `x-link` path up to a depth limit, is feasible
  because the grammar is already recursive (`collection.primaryReference` would be one declaration
  today), and the vocabulary stays small (about 13 occurrence paths at depth 2); kept declared for now
  because derivation would bring back paths left out on purpose (`acceptedTaxon` alone,
  `identification.taxon.containingTaxa`), compound fan-out per level, and make CSV fit structural
  rather than decided; revisit when declared paths pile up. Moving to it later is additive.
- [x] 8.5 `api/CLAUDE.md`: Named includes (dotted paths, target includes, shared target reads),
  and the occurrences description.
- [x] 8.6 `openspec validate occurrence-includes --strict`; unit and integration suites green.

## 9. Revision: a target include adds its one field (design D3a, 2026-12-11)

- [x] 9.1 `targetIncludes: string[]` becomes `targetInclude: string`; the name check is `link` or
  `link.targetInclude`.
- [x] 9.2 `fillLinks`: with a target include, keep the stub and add the field the include is named
  for, from the hydrated target record; a permid not returned keeps the bare stub.
- [x] 9.3 `filledLinkTargets()` returns target → `'record'` or the added fields; `TaxonLink` gains
  only `containingTaxa`, with a description saying how it is added.
- [x] 9.4 Specs (resource-routes, reference-enrichment, occurrence-reads, api-description), design
  (D1, D3, D3a, D4, D5, D8, measurements), proposal, include description, docs, backlog and
  `api/CLAUDE.md` updated; unit and integration tests updated and green; sizes re-measured.
