## Context

`add-reference-filters` (archived 2026-12-14) gave the occurrences, collections, authorities and
schemas lists a `reference` filter that matches any reference field a record shows (rule A). The
reference record itself still says nothing about what cites it. The one reverse relation so far,
collection → occurrences (`collection-occurrences-link`), is always present on every collection:
`occurrences: { count, href }`, the count read once per page by a repository wrapper in
`lib/target-reads.js`, the `href` added by the route's `hydrate`, the CSV column through the
descriptor's `exportSource`.

Decisions taken with the user (2026-12-14):
- four relations, `schemas` included, in alphabetical order;
- grouped under one field, `citedBy`, added by `include=citedBy`, which is in the single read's
  default set (D1);
- the occurrences cache gains `winning_identification_reference_id` (the user's name, in the
  cache's `winning_…` convention) (D3).

Count cost per page of 1,000 references, localhost (the "worst" set is the 1,000 references with the
most occurrences, an upper bound rather than a real page):

| Relation | Ordinary page | Worst | Query |
|---|---|---|---|
| authorities | 4–6 ms | 10–17 ms | GROUP BY on `authorities_reference_idx` |
| collections | 13–18 ms | 79–117 ms | primary + additional, per reference |
| occurrences, through `identifications` | 125–137 ms | 880–1,100 ms | root count + winner join |
| occurrences, with the new column | 7 ms | 40 ms | root count + partial index |
| schemas | — | — | 8 rows |

## Goals / Non-Goals

**Goals:**
- `include=citedBy` adds `citedBy: { authorities, collections, occurrences, schemas }` to a
  reference, each `{ count, href }`, each count exactly the length of its `href`'s list.
- The single read carries it by default; lists, `ids` reads, filled references, RIS and the default
  CSV are unchanged.
- When requested, a fixed number of count queries per read, each indexed.
- The occurrences cache records the winning identification's reference, so the count and the filter
  need no join.

**Non-Goals:**
- Filling a relation with its records (`include=citedBy.occurrences`), and the block on filled
  references (`include=reference.citedBy` and the like). Both fit the include grammar; neither has
  a caller.
- A relation to specimens (stub route), to taxa (no `reference` filter), or to opinions.
- Counts that differ from the filter (for example, every identification ever citing the reference).
- Keeping the cache current between rebuilds (unchanged: it is rebuilt, as today).

## Decisions

### D1. One field, `citedBy`, behind an include of the same name

```
GET /references/{permid}            (citedBy is a single-read default)
{ …, legacyIDs,
  citedBy: { authorities: { count, href }, collections: { count, href },
             occurrences: { count, href }, schemas:     { count, href } } }
```

`citedBy` follows the naming rule (an include is named for the field it adds), like `containingTaxa`
on taxa: an include the resource builds itself, adding a derived field that is not stored. Its four
relations are in alphabetical order, always all four when the field is present. `href` is
`<base>/api/v1/<group>?reference=<permid>`, `count` the number of records it lists (rule A, the
filter's head-row and removal rules), `0` when none.

Why opt-in, unlike a collection's `occurrences` (user, 2026-12-14): a collection's occurrences are
its contents, while a reference is complete without its citers; what cites it is a reverse index.
Classic made the same split (`colls n_occs` in the basic block, `refs show=counts` opt-in).

Considered and rejected:
- **Four top-level stubs, always present** (the first plan, f778baf): the stubs cost queries and CSV
  columns on every filled reference (about 300 per authorities page, up to 1,909 per collections
  page) for data few callers want.
- **`include=counts`**: names no field, so it breaks the naming rule.
- **`include=<relation>.count`** (`occurrences.count`): follows the rule but needs four names for
  the usual request, and makes a third kind of include, one that adds part of a stub.
- **`include=<relation>` adding the stub**: that name is reserved for filling the relation with its
  records, as `include=<link>` fills a forward link.
- **`citations`**: in bibliographic use, a reference's citations are the works citing it, not
  database records. `citedBy` is less likely to be misread, and its description says what it
  counts.

Default on the single read (user, 2026-12-14): a reference's own page is where the counts are most
wanted. Filling is one level deep and single-read defaults do not apply to it, so filled references
never carry `citedBy`. The published `Reference` component describes `citedBy` read-only and not
required, with its four properties required inside it, each `{ count, href }` required.

### D2. Counted only when requested, one query per relation per read

`target-reads.js`'s references builder wraps the repository, as `withOccurrenceCounts` does for
collections, but acts only when `citedBy` is in the read's include set (`readHeads({ includes })`),
or always on `readHead` (its default set). It counts the page's reference permids per relation and
sets `citedBy` on each record; `hydrate` adds each `href` when `citedBy` is present. Four queries per
read, keyed by the page's reference ids (`= ANY($1)` on the head rows of those permids):

- authorities: `count(*)` per `reference_id` over current, non-removed heads;
- collections: per reference, current, non-removed collections whose `reference_id` is it, plus
  those with an `additional_collection_refs` row for it. A collection cannot cite one reference in
  both (additional-refs-integrity), so the sum is exact; a test checks it against the filter;
- occurrences: `count(*)` per `reference_id`, plus `count(*)` per
  `winning_identification_reference_id` where it differs from `reference_id` (D3);
- schemas: as collections, on `schemas` and `additional_schema_refs`.

The four queries count by the page's reference ids, found first in one lookup
(`permid = ANY` on `refs`' head rows), not by permid (found at apply, 2026-12-14). Joined to
`refs` by permid, every subquery repeated a sequential scan of `refs`: the planner prefers one
for a thousand-value `permid = ANY`, and exploration, which counted from a list of ids, did not
see it. For the first page of 1,000 the four counts took 111 ms by permid (authorities 34,
collections 52, occurrences 25, schemas 2) against 55 ms after a lookup by id (lookup 6,
authorities 4, collections 25, occurrences 19, schemas 1).

Rejected: one combined query (UNION ALL of the four). It saves three round trips but couples four
plans; separate queries are each simple to test and time.

### D3. `occurrences.winning_identification_reference_id`

`bigint NOT NULL REFERENCES refs("id")`, commented "the winning identification's reference;
`reference_id` is the root's". `derive_occurrences()` returns it (the winner's `reference_id`) and
`rebuild_occurrences()` inserts it, updates it and treats a change in it as a change. Being a
foreign key to `refs`, the version swing (`swing_fks_to_new_version`) keeps it on the reference's
head, as it does `reference_id`.

Indexes (two; the full one added at apply, user, 2026-12-14):
- `occurrences_winning_ident_reference_idx ON occurrences (winning_identification_reference_id)`, full,
  like every foreign-key column of the cache: the version swing updates the column
  `WHERE winning_identification_reference_id = <old id>`, which only a full index serves (about 21
  MB, the size of `occurrences_reference_idx`);
- `occurrences_winning_identification_reference_idx ON occurrences
  (winning_identification_reference_id) WHERE reference_id <> winning_identification_reference_id`,
  for the counts and the filter.
Only the 32,208 occurrences whose winner cites another reference are in it. Measured on a temporary
copy of the cache: 41 / 121 ms (first / worst page of 1,000) with a full index, 7 / 40 ms with the
partial one. The occurrence `reference` filter uses the same split:

```sql
o.id IN (SELECT id FROM occurrences WHERE reference_id = R
         UNION ALL   -- the two sides are disjoint
         SELECT id FROM occurrences
          WHERE winning_identification_reference_id = R AND reference_id <> R)
```

Changing `derive_occurrences()`'s result type needs `DROP FUNCTION` before `CREATE`: `CREATE OR
REPLACE` cannot change a function's `RETURNS TABLE`. The DDL file does so; the in-place update of
the two databases does the same.

Kept although the counts are now opt-in (user, 2026-12-14): a requested page of 1,000 counts its
occurrences in 7–40 ms with it and 125–1,100 ms without, and the filter loses its join.

### D4. In place on the existing databases

Localhost `pbdb` and Aurora `pbdb2_migration_test`, in one transaction each:
1. `ALTER TABLE occurrences ADD COLUMN winning_identification_reference_id bigint REFERENCES refs(id)`;
2. `UPDATE occurrences o SET winning_identification_reference_id = w.reference_id FROM
   identifications w WHERE w.id = o.winning_identification_id`;
3. `ALTER … SET NOT NULL`, the comment, the two indexes;
4. `DROP FUNCTION derive_occurrences(text[])`, then the new `derive_occurrences` and
   `rebuild_occurrences` from `db/03-taxa.sql`.

Then `SELECT rebuild_occurrences()` must report 0 rows changed, which shows the backfill equals what
the derivation produces.

### D5. CSV and RIS

`citedBy` is flagged `csv`. The references descriptor gains an `exportSource`: the reference source
with `citedBy` as a read-only object of four objects, each with `count` only. The serializer for an
include set leaves out a non-link include's columns when the include is not in the set, so the
default references CSV is unchanged, and `include=citedBy` appends `citedBy.authorities.count`,
`citedBy.collections.count`, `citedBy.occurrences.count`, `citedBy.schemas.count`. RIS ignores
`citedBy`; asking for it in RIS is a 400 as for any include not served in that format, and the
single read's default set does not make a RIS single read a 400.

## Measured (localhost, 2026-12-14)

The API on its own port, warm, median of five. "Before" is the same reads on the code
before `citedBy` (after the occurrence filter moved to the cache column).

| Read | Before | After |
|---|---|---|
| single REF-6930-17 (8,461 authorities) | 2 ms | 7 ms |
| single REF-11407-16 (11,220 occurrences, 724 collections) | 2 ms | 28 ms |
| single REF-82981-52 (31,701 collections) | 3 ms | 92 ms |
| list, first page of 100 | 6 ms | 6 ms; 21 ms with `include=citedBy` |
| list, first page of 1,000 | 18 ms | 22 ms; 77 ms with `include=citedBy` |
| `ids` of the 100 most occurrence-cited | 4 ms | 4 ms; 42 ms with `include=citedBy` |
| `ids` of the 100 most collection-cited | 3 ms | 4 ms; 49 ms with `include=citedBy` |
| every page of 1,000 with `include=citedBy` (97 pages) | — | median 75 ms, max 153 ms |
| whole CSV export (24.9 MB) | 1.5–1.6 s | 1.5–1.7 s; 6.5–6.7 s with `include=citedBy` (25.7 MB) |

Reads without the include are unchanged. The single read's worst case is REF-82981-52, the
reference most collections cite, all as an additional reference: with the row count known, the
planner hash-joins `additional_collection_refs` to a scan of `collections` (about 100 ms) rather
than probing 31,701 collection ids. Accepted: it is the one reference cited that often, and its
`/collections?reference=` pages take 115–137 ms each.

The counts match independent SQL (occurrences through `identifications`, not the cache column)
for the most-cited reference of each relation: REF-11407-16 (2, 724, 11,220, 0), REF-82981-52
(0, 31,701, 0, 0), REF-6930-17 (8,461, 3, 1, 0), REF-6294-82 (384, 3,097, 5,992, 0) and
REF-10000004-96 (0, 0, 0, 1).

### Aurora `pbdb2_migration_test` (2026-12-14)

D4 committed in one transaction (column, backfill, both indexes, functions). The column matches
every winner's `identifications.reference_id` (0 mismatches), and 32,208 rows differ from
`reference_id`, as on localhost.

The check that a rebuild changes nothing did not finish: `derive_occurrences(NULL)` was still
running after 31 minutes, on CPU, and was cancelled. Its plan on Aurora is a nested loop between
every derived row and the plant-organs rows (estimated 54 × 18, really about 2 million × 115,929).
The cause is an estimate, not this change: the `roots` CTE's `occurrence_permid = permid` (two
columns of one row) gets a default selectivity, about 10,000 rows for about 2 million, on both
servers. Localhost still chooses merge and hash joins; Aurora, since `identifications` was
autoanalyzed at 22:12 (after the full rebuild's own 241 s rebuild at 22:08), chooses the nested
loop. The function as it was before this change gets the same plan there. With
`SET enable_nestloop = off` in the session the check ran in 65 s and reported 0 rows changed.
The runner's occurrences step already ran with `SET LOCAL enable_nestloop = off` for the same
hang at the first load; other callers did not.

D6, decided 2026-12-14: `rebuild_occurrences()` turns nested loops off itself
(`SET enable_nestloop = off` on the function, restored when it returns), and the runner's
`SET LOCAL` goes. The estimate stays wrong; a full rebuild reads every occurrence, so a nested loop
is never its right plan, and working around the planner is one line, against rewriting
`derive_occurrences()` or adding a column with statistics. Seeded calls of `derive_occurrences()`
are unaffected: they derive a few rows. A no-op rebuild with no session setting: localhost 50 s,
Aurora 72 s, 0 changed on both.

Server-side times (EXPLAIN ANALYZE, median of five; the VPN adds about 80 ms a round trip):

| Query | localhost | Aurora |
|---|---|---|
| id lookup, page of 1,000 | 2 ms | 2 ms |
| authorities count: first page / 1,000 most occurrence-cited | 1 / 5 ms | 1 / 5 ms |
| collections count | 29 / 72 ms | 9 / 178 ms |
| occurrences count | 28 / 87 ms | 19 / 136 ms |
| schemas count | 0.1 / 0.0 ms | 0.7 / 0.7 ms |
| occurrence filter, REF-11407-16 / REF-6294-82 (count of all matches) | 12 / 10 ms | 46 / 25 ms |

## Risks / Trade-offs

- [The cache column is stale between a winning identification's new version citing another
  reference and the next rebuild] → the same is true today of `identification` and `taxon_permid`;
  the cache is rebuilt, and the filter and count agree with each other because both read the
  column.
- [The single read now runs four count queries] → indexed; for the most-cited references measured
  during implementation.
- [A sum for collections double-counts if a collection ever cites a reference in both fields] →
  the database forbids it (additional-refs-integrity); a test compares each count with the filter.
- [Altering the cache on Aurora locks `occurrences` for the UPDATE of 2,010,858 rows] → nothing else
  uses `pbdb2_migration_test`; the time is recorded.
- [Moving the single-read default later] → removing `citedBy` from the default set would remove a
  field from single reads, breaking once the API has outside clients; adding it to a list default
  would be additive.

## Migration Plan

1. `db/03-taxa.sql`: the column, the index, the two functions.
2. Localhost, then Aurora: D4, then `rebuild_occurrences()` reports 0 changed.
3. Deploy the API code.

Rollback: revert the commit; `DROP INDEX`, `ALTER TABLE occurrences DROP COLUMN
winning_identification_reference_id`, and reload the two functions from the reverted
`db/03-taxa.sql` (with `DROP FUNCTION` first).

## Open Questions

None blocking.
