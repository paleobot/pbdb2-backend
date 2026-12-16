# Occurrences

An occurrence is one fossil (or lot of fossils) found in a collection and identified as a taxon:
`GET /api/v1/occurrences` and `GET /api/v1/occurrences/{permid}`. They are read-only. The decisions
behind them are in the OpenSpec change `add-occurrence-reads` and the `occurrence-reads` spec.

## An occurrence and its identifications

An occurrence is named by **identifications**. The first one records the occurrence; later ones
reidentify it. The occurrence's permid is its first identification's permid.

- `identification` in an occurrence is the identification that **currently** names it: the one
  whose reference was published most recently (ties go to the one entered last). Its ranks (`genus`, `subgenus`, `species`,
  `subspecies`) are placed directly in it. `identification.name` is a display string made from
  them; the ranks are the authoritative form.
- `identification.href` is that identification's full record, with its `comments` and its own
  `plantOrgans`. There the ranks stay under `identification`, as stored.
- `GET /api/v1/occurrences/{permid}/identifications` lists all of them, the original first. Each
  identification's permid is valid only under its own occurrence.

## Two references

| Field | Meaning |
|---|---|
| `reference` | where the occurrence was **first recorded**: its original identification's reference |
| `identification.reference` | where its **current name** was published |

They are the same unless a reidentification wins (about 32,000 occurrences). To cite where a
fossil was described, use `reference`; to cite its current name, `identification.reference`.

`reference=<REF permid>` finds the occurrences that cite a reference in **either** field: recorded
in it, or currently named from it. A reference cited only by an identification that no longer wins
is not shown in the record, so it does not match. The same filter on collections and schemas
matches the primary and every additional reference, and on authorities their reference.

## Two taxa, and two taxon filters

| Field | Meaning |
|---|---|
| `identification.taxon` | the taxon name the identification resolved to, as written: possibly a junior synonym. It has a permid but no `name` or `href` when the name opinion has no derived taxon (about 550 occurrences), and is `null` when the name did not resolve (about 51,000) |
| `acceptedTaxon` | the accepted name of that taxon's concept; `null` when there is no taxon |

| Filter | Matches |
|---|---|
| `taxon=<TXN permid>` | occurrences identified as **exactly** that name. Not its synonyms, and nothing within it: `taxon=<a genus>` does not find occurrences identified to species |
| `withinTaxon=<TXN permid>` | occurrences identified as anything **in the subtree** of that taxon's accepted concept: the concept, every taxon within it at any depth, and every synonym or spelling of each. A junior synonym's permid gives its senior's whole subtree |
| `collection=<COL permid>` | the occurrences of one collection |
| `reference=<REF permid>` | the occurrences whose `reference` or `identification.reference` is that reference (see above) |

Filters combine (AND), and combine with `ids` and paging. A value that is not a permid of the
filter's prefix is a 400; a well-formed permid that names nothing gives an empty list.

Every collection links to this list and says how long it is. The last field of each collection
record is `occurrences: { count, href }`:
- `href` is `…/api/v1/occurrences?collection=<its permid>`;
- `count` is the number of occurrences that `href` lists.

A collection with no occurrences has `count: 0`, and its `href` returns an empty first page. The
collections CSV has the count as its last column, `occurrences.count`, and no column for the
`href`.

## Including related records

By default an occurrence's links are short: `{ permid, <label>, href }`. `include` replaces them
with the linked records, on the list (and `ids`, and CSV) and on the single read alike. Nothing is
included by default. Name several with commas: `include=collection,reference`.

| Name | Fills | With |
|---|---|---|
| `collection` | `collection` | the collection's record |
| `reference` | `reference` | the reference the occurrence was first recorded from |
| `identification.reference` | `identification.reference` | the reference its current name was published in |
| `acceptedTaxon.containingTaxa` | `acceptedTaxon` | its `containingTaxa` chain, added to the link |
| `legacyIDs` | `legacyIDs` | the occurrence's own Classic number, a field of the record rather than a link |

A name is the path to what it adds, and adds exactly the field its last step names. A step through
an object in the occurrence walks into it (`identification.` reaches the `reference` inside
`identification`). A name that ends at a link fills the link with the linked record. A name that
continues past a link names an include of the linked resource, and adds only that field to the link:
with `acceptedTaxon.containingTaxa`, `acceptedTaxon` stays `{ permid, name, href }` and gains
`containingTaxa`, the taxa's own include. It does not gain the taxon's `rank` or `authority`.

A filled link is the linked resource's own list item, plus its `href`: `collection` is exactly what
`GET /api/v1/collections?ids=<permid>` returns for it, including `occurrences: { count, href }`.
Filling is one level deep: a filled collection's `primaryReference` is still a link, not the record
its own single read would include. An added chain is exactly the `containingTaxa` of
`GET /api/v1/taxa?ids=<permid>&include=containingTaxa`, every entry with its `href`.

There is no include for the identified taxon's chain. `identification.taxon` and `acceptedTaxon` are
names of the same taxon concept, and every name of a concept has the concept's classification, so
the chain of `acceptedTaxon` is the identified name's too. `acceptedTaxon` is `null`, and stays
`null`, when the name did not resolve to a taxon.

Sizes: on a page of 1,000 occurrences, `include=collection` reads up to about 650 collections, and
`acceptedTaxon.containingTaxa` repeats a whole chain per occurrence; all four together can make a
page 5 to 7.5 MB of JSON. Ask only for what you need.

`legacyIDs` is the one include the nested identification reads accept too. An occurrence's permid
already holds its Classic `occurrence_no`, so there it rarely adds anything. A reidentification's
permid does not hold its Classic number: `GET /api/v1/occurrences/{permid}/identifications?include=legacyIDs`
gives its `reid_no` as `legacyIDs.oldpbdbReidID`. The include never adds `legacyIDs` to a filled
collection or reference, or to the `identification` inside an occurrence.

In CSV, `collection`, `reference` and `identification.reference` expand into the linked resource's
columns under the field's path (see `csv-output.md`). `acceptedTaxon.containingTaxa` is a nested
chain with no column form, so it is a 400 in CSV. `legacyIDs` adds `legacyIDs.oldpbdbID`.
