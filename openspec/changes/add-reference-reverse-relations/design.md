## Context

`add-reference-filters` (archived 2026-12-14) gave the occurrences, collections, authorities and
schemas lists a `reference` filter that matches any reference field a record shows (rule A). The
reference record itself still says nothing about what cites it. The one reverse relation so far,
collection → occurrences (`collection-occurrences-link`), set the pattern: an object always present
after the source's fields, `{ count, href }`, the count read once per page by a repository wrapper
in `lib/target-reads.js`, the `href` added by the route's `hydrate`, the CSV column through the
descriptor's `exportSource`.

Decisions taken with the user (2026-12-14): four relations, `schemas` included; alphabetical order;
the occurrences cache gains `winning_identification_reference_id` (the user's name, in the cache's
`winning_…` convention).

Count cost per page of 1,000 references, localhost (the "worst" set is the 1,000 references with the
most occurrences, an upper bound rather than a real page):

| Relation | Ordinary page | Worst | Query |
|---|---|---|---|
| authorities | 4–6 ms | 10–17 ms | GROUP BY on `authorities_reference_idx` |
| collections | 13–18 ms | 79–117 ms | primary UNION ALL additional, distinct per reference |
| occurrences, through `identifications` | 125–137 ms | 880–1,100 ms | root count + winner join |
| occurrences, with the new column | 7 ms | 40 ms | root count + partial index |
| schemas | — | — | 8 rows |

The first ordinary page of references already cites 130,634 occurrences, so the join is costly on
every page, not only on outliers.

## Goals / Non-Goals

**Goals:**
- Every reference record, wherever it appears, carries `authorities`, `collections`, `occurrences`
  and `schemas`, each `{ count, href }`, the count exactly the length of the `href`'s list.
- A fixed number of count queries per read, each indexed: under about 50 ms per relation per page
  of 1,000 for an ordinary page.
- The occurrences cache records the winning identification's reference, so the count and the filter
  need no join.

**Non-Goals:**
- A relation to specimens (stub route), to taxa (no `reference` filter), or to opinions.
- Includes that fill a relation with its records (`include=occurrences` and the like).
- Counts that differ from the filter (for example, all identifications ever citing the reference).
- Keeping the cache current between rebuilds (unchanged: it is rebuilt, as today).

## Decisions

### D1. Four fields after `legacyIDs`, alphabetical, always present

`authorities`, `collections`, `occurrences`, `schemas`, each `{ count, href }`. `href` is
`<base>/api/v1/<group>?reference=<permid>`, `count` the number of records it lists (rule A, the
filter's head-row and removal rules), `0` when none. Present on the single read, list, `ids` read,
stub read (counts `0`), CSV and every filled reference (a filled record is the target's list
record, `reference-enrichment`). They are not payload fields: the published `Reference` gains them
read-only and not required, as `Collection` has `occurrences`; `ReferenceLink` gains them optional,
as it carries every `Reference` field.

Always present, not opt-in (user, 2026-12-14, after considering `include=counts`): `{ count, href }` is the stub of a
reverse relation, as `{ permid, label, href }` is the stub of a forward link, and stubs are never opt-in. `include=<relation>`
stays reserved for filling the relation with its records, as `include=<link>` fills a forward link; an include that only added
the stub (`counts`, or `<relation>.count`) would be a third kind of include, and `counts` breaks the naming rule.

`schemas` is included although only 8 schemas exist (user, 2026-12-14): every relation the filter
offers is visible, and its count costs one trivial query.

### D2. One query per relation per read, through a wrapper on the references read

`target-reads.js`'s references builder wraps the repository like `withOccurrenceCounts` does for
collections: after a read, the page's reference permids are counted per relation, and the counts
set on each record; `hydrate` then adds each `href`. Four queries per read, each keyed by the
page's reference ids (`= ANY($1)` on the head rows of those permids):

- authorities: `count(*)` per `reference_id` over current, non-removed heads;
- collections: per reference, the number of distinct current, non-removed collections whose
  `reference_id` is it or that have an `additional_collection_refs` row for it. With the
  additional-refs-integrity rule a collection cannot cite one reference in both, so a plain sum of
  the two counts is exact; the query sums, and a test checks it against the filter;
- occurrences: `count(*)` per `reference_id` plus `count(*)` per
  `winning_identification_reference_id` where it differs from `reference_id` (D3);
- schemas: as collections, on `schemas` and `additional_schema_refs`.

Rejected: one combined query (UNION ALL of the four). It saves three round trips but couples four
plans; separate queries are each simple to test and time. Revisit if round trips show up.

Because a filled reference is the references read's record, an include into references (for
example `additionalReferences` on a page of collections, up to 1,909 references) also pays the four
queries, once per page.

### D3. `occurrences.winning_identification_reference_id`

`bigint NOT NULL REFERENCES refs("id")`, commented "the winning identification's reference;
`reference_id` is the root's". `derive_occurrences()` returns it (the winner's `reference_id`) and
`rebuild_occurrences()` inserts it, updates it and treats a change in it as a change. Being a
foreign key to `refs`, the version swing (`swing_fks_to_new_version`) keeps it on the reference's
head, as it does `reference_id`.

Index: `CREATE INDEX occurrences_winning_identification_reference_idx ON occurrences
(winning_identification_reference_id) WHERE reference_id <> winning_identification_reference_id`.
Only the 32,208 occurrences whose winner cites another reference are in it. A full index would hold
every occurrence and make the winner side of a count read about as many entries as the root side;
measured on a temporary copy of the cache: 41 / 121 ms (first / worst page of 1,000) with a full
index, 7 / 40 ms with the partial one. The occurrence `reference` filter uses the same split:

```sql
o.id IN (SELECT id FROM occurrences WHERE reference_id = R
         UNION
         SELECT id FROM occurrences
          WHERE winning_identification_reference_id = R AND reference_id <> R)
```

Changing `derive_occurrences()`'s result type needs `DROP FUNCTION` before `CREATE`: `CREATE OR
REPLACE` cannot change a function's `RETURNS TABLE`. The DDL file does so; the in-place update of
the two databases does the same.

Rejected: keeping the join (no DDL). 125–137 ms on an ordinary page of 1,000 for one relation fails
the "cheap count" rule of the reverse-relation pattern. Also rejected: `{ href }` alone for
occurrences, which the user declined.

### D4. In place on the existing databases

Localhost `pbdb` and Aurora `pbdb2_migration_test`, in one transaction each:
1. `ALTER TABLE occurrences ADD COLUMN winning_identification_reference_id bigint REFERENCES refs(id)`;
2. `UPDATE occurrences o SET winning_identification_reference_id = w.reference_id FROM
   identifications w WHERE w.id = o.winning_identification_id`;
3. `ALTER … SET NOT NULL`, the comment, the partial index;
4. `DROP FUNCTION derive_occurrences(text[])`, then the new `derive_occurrences` and
   `rebuild_occurrences` from `db/03-taxa.sql`.

Then `SELECT rebuild_occurrences()` must report 0 rows changed, which shows the backfill equals what
the derivation produces.

### D5. CSV

The references descriptor gains an `exportSource`: the reference source with the four read-only
objects, each with `count` only, so the CSV's last four columns are `authorities.count`,
`collections.count`, `occurrences.count`, `schemas.count`. A reference filled into another CSV
(`include=reference` on authorities and occurrences, `primaryReference`/`additionalReferences` on
collections) expands into the reference's `exportSource` columns, so it gains the four counts under
its prefix. RIS is built from named fields and ignores them.

## Risks / Trade-offs

- [The cache column is stale between a winning identification's new version citing another
  reference and the next rebuild] → the same is true today of `identification` and `taxon_permid`;
  the cache is rebuilt, and the filter and count agree with each other because both read the
  column.
- [Includes into references now cost four more queries per page] → each is an indexed GROUP BY;
  measured with the worst collections page (1,909 references) during implementation.
- [A sum for collections double-counts if a collection ever cites a reference in both fields] →
  the database forbids it (additional-refs-integrity); a test compares each count with the filter.
- [Altering the cache on Aurora locks `occurrences` for the UPDATE of 2,010,858 rows] → nothing else
  uses `pbdb2_migration_test`; the time is recorded.

## Migration Plan

1. `db/03-taxa.sql`: the column, the index, the two functions.
2. Localhost, then Aurora: D4, then `rebuild_occurrences()` reports 0 changed.
3. Deploy the API code.

Rollback: revert the commit; `DROP INDEX`, `ALTER TABLE occurrences DROP COLUMN
winning_identification_reference_id`, and reload the two functions from the reverted
`db/03-taxa.sql` (with `DROP FUNCTION` first).

## Open Questions

None blocking.
