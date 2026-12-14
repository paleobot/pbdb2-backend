## Context

Link filters exist only on occurrences (`collection`, `taxon`, `withinTaxon`), and only the occurrence
repository translates them into SQL. The generic repository (`api/src/lib/repository.js`), which
reads authorities, collections, references and schemas, translates field filters only: each is a
predicate on the payload built by its match kind in `field-filter-ops.js`.

Where references are cited (localhost, current heads, 2026-12-14):

| Record | Reference fields | Distinct refs | Most records for one ref | Index on `reference_id` |
|---|---|---|---|---|
| occurrences | root `reference`, winner's `identification.reference` | 60,380 root | 11,183 | yes (both tables) |
| collections | `primaryReference`, `additionalReferences[]` | 40,952 / 38,907 | 1,129 / 31,701 | no / no |
| authorities | `reference` | 53,020 | 8,461 | no |
| schemas | `primaryReference`, `additionalReferences[]` | 8 rows | — | no |

On occurrences, the winner's reference differs from the root's on 32,208 occurrences. A further 2,519
occurrences have a superseded current identification citing a third reference that neither field
shows.

Classic offers `ref_id` on occurrences, collections and taxa, and `any_ref_id` (primary or
secondary) on collections.

## Goals / Non-Goals

**Goals:**
- `reference=<REF permid>` on the occurrences, collections, authorities and schemas lists, meaning
  "this reference appears in one of the record's reference fields".
- The same contract as the existing link filters (400s, empty 200, composition, description, CSV).
- Every page under about 100 ms on localhost for the most-cited reference of each resource.

**Non-Goals:**
- Field-specific filters (`primaryReference=`, `identificationReference=`). They can be added later
  without changing what `reference` means.
- `reference` on taxa (through the authority), and on specimens (a stub route).
- Matching an occurrence through a superseded identification.
- Reverse relations on references (`occurrences: { count, href }` and the like): the next change.
- More than one permid per filter value.

## Decisions

### D1. `reference` matches any reference field the record shows (rule A)

The user chose it on 2026-12-14. One name, one meaning on every resource: "what in the database
comes from this paper". A field-specific filter can be added later to narrow it; narrowing
`reference` itself later would break clients.

Rejected: **rule F**, a filter per field (`reference` = root only on occurrences,
`primaryReference` and `additionalReference` on collections). It gives `reference` different reach
on different resources and misses the 32,208 occurrences whose current name comes from another paper.

"Shows" decides the occurrence case: the record shows the root's and the winner's references, so
those match. A superseded identification's reference is not in the record, so it does not match
(user, 2026-12-14).

### D2. A new link kind, `citesReference`

`field-filter-ops.js` gains a link kind `citesReference`: one permid of the declared prefix
(`permidSchema`, as `linkPermid`), no payload predicate. Its description reads "Only items citing
the reference with this permid" and the resource's `note` names the fields, for example "as their
primary reference or one of their additional references". A separate kind, rather than
`linkPermid`, because its description is about citing, not about one link, and because the generic
repository needs to tell it from a field filter (D3).

Declarations in `resource-tables.js`:

```js
reference: { op: 'citesReference', prefix: 'REF', target: 'references',
             via: 'reference_id', children: ['additional_collection_refs'], note: '…' }
```

`via` is the parent row's column; `children` lists child tables whose `reference_id` also counts
(each table's join column is its `fk` in the descriptor's `children`). Authorities declare no
`children`; schemas name `additional_schema_refs`. The occurrences declaration names no columns: its
repository translates `reference` itself, as it does its other link filters.

### D3. The generic repository translates `citesReference`

`readHeads` builds, for a sent `reference`, with `R` = `(SELECT id FROM refs WHERE permid = $n AND
succeeded_by_id IS NULL)`:

- no `children`: `reference_id = R`;
- with `children`: `id IN (SELECT id FROM <table> WHERE reference_id = R UNION SELECT <fk> FROM
  <child> WHERE reference_id = R)`.

`R` is the reference's head row, whether or not it is removed, the rule the occurrences
`collection` filter uses: the version swing keeps every FK on the head. Child rows sit on the
parent's head (they move with the swing), and the head filter still applies to the outer query.

Measured on localhost with the D5 indexes (2026-12-14, created and rolled back), most-cited additional
reference (REF-82981-52, 31,701 collections), first page of 100: `OR EXISTS (…)` 118 ms, the
`id IN (… UNION …)` form 69 ms. Most-cited primary reference: 3.8 ms. Authorities, most-cited
reference: 2.9 ms with the index, 26 ms without it.

### D4. Occurrences: root or winner, by two index lookups

In `occurrence-repository.js`, inside the page subquery on `occurrences o`:

```sql
o.id IN (SELECT id FROM occurrences WHERE reference_id = R
         UNION
         SELECT o2.id FROM identifications w
           JOIN occurrences o2 ON o2.winning_identification_id = w.id
          WHERE w.reference_id = R)
```

It uses `occurrences_reference_idx`, `identifications_reference_idx` and
`occurrences_winning_ident_idx`, which exist. Measured for the most-cited root reference
(REF-11407-16, about 11,220 occurrences): 33 ms; `reference_id = R OR EXISTS (winner …)` took
380 ms, because it walks occurrences in key order. The cache gains no `winner_reference_id`
column. Measured again in `permid_no` order during implementation.

### D5. Three indexes

`db/02-core.sql` adds:
- `collections(reference_id)`;
- `authorities(reference_id)`;
- `additional_collection_refs(reference_id)`. The `UNIQUE (collection_id, reference_id)` index
  leads with `collection_id`, so it cannot serve a lookup by reference.

`additional_schema_refs` and `schemas` (8 rows) get none. On the existing databases they are created
in place (`CREATE INDEX IF NOT EXISTS`), so neither database is rebuilt.

### D6. Everything else goes through the existing seam

Link filters already reach the repository through `collectListFilters`, the querystring schema and
the description, and CSV and the whole-result export read through `readHeads`. Declaring the filter
is enough for those; the tests check each.

## Risks / Trade-offs

- [A very widely cited reference makes every page of its list sort the whole match set (31,701
  collections: 69 ms a page, so about 2 s for a whole-result CSV export in 1,000-row batches)] →
  acceptable; measured, not guessed. A keyset-friendly form can come if a reference ever reaches
  hundreds of thousands.
- [The planner may choose a worse plan on Aurora than on localhost] → time the worst references on
  Aurora too after the indexes exist.
- [Rule A on occurrences surprises a client who wants only where an occurrence was recorded] → the
  parameter description says it matches either reference; a narrower filter can come later.
- [An index build locks writes on its table] → no writes reach these databases; seconds each.

## Migration Plan

1. `db/02-core.sql`: add the three indexes, so every new database has them.
2. Localhost `pbdb` and Aurora `pbdb2_migration_test`: run the three `CREATE INDEX IF NOT EXISTS`
   statements in place, then `ANALYZE` the three tables.
3. Deploy the API code.

Rollback: revert the commit; `DROP INDEX` the three indexes (optional, they are harmless).

## Open Questions

None blocking.
