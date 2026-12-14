## Context

A collection or schema stores its primary reference in the parent's `reference_id`. Its other
references are rows in a child table: `additional_collection_refs` keyed by `collection_id`, and
`additional_schema_refs` keyed by `schema_id`. The API's `referenceLinks` codec returns those rows as
`additionalReferences`, unordered and unfiltered.

The explore session on 2026-12-14 traced each layer:

```
  SOURCE                      MIGRATION                  DB                        API
  Classic secondary_refs  ──▶ migrate-collections   ──▶ additional_collection_ ──▶ referenceLinks.merge
  277,996 / 278,151 colls     copies every row          refs: 277,995 repeats      returns rows as
  list their primary                                                                stored
  PBot Schema 04304e5a    ──▶ migrate-pbot-schemas  ──▶ additional_schema_refs ──▶ (same codec)
  one Reference, twice        item 0 = primary,         1 row, a repeat
  (order "" both)             the rest additional
```

Classic seems to treat `secondary_refs` as "every reference of the collection". Its key
`UNIQUE (collection_no, reference_no)` rules out duplicates other than the primary. In PBot, the
duplicate is a second relationship to the same Reference node. Neither the schema nor the column
types change.

The version swing (`swing_fks_to_new_version`, `entity-versioning-triggers`) affects every design
choice below. When a new version of X is inserted, every FK that points at the old version of X is
re-pointed at the new one, with an UPDATE. That has two consequences:
- When a new collection or schema version is inserted, its child rows **move** to it, by an UPDATE
  of `collection_id` or `schema_id`.
- When a new **refs** version is inserted, `collections.reference_id` and
  `additional_collection_refs.reference_id` are both updated in place, from the old refs id to the
  new one. A parent's `reference_id` does change in place, through this path.

Because both pointers swing together, they always point at the same refs version. Comparing ids is
therefore equivalent to comparing permids.

Decisions already taken with the user: the primary is never repeated (2026-12-10). The fix is all
three of a migration filter, UNIQUE and a trigger, and the trigger is deferred. A write that cites the
primary again is a 400, and the server does not swap for the client (all 2026-12-14).

## Goals / Non-Goals

**Goals:**
- No child row cites its parent's primary, in migrated data or after any later write. The database
  enforces this.
- No child row is duplicated within a parent.
- A writer can swap the primary with an additional reference in one transaction, in any order.
- The sources, specs and docs stop describing the repeat.

**Non-Goals:**
- The API write path. The 400 rule is recorded for the write path, and no route implements it here.
- The committee's question about order. This change works with both of its outcomes.
- Version history of child rows. The swing moves them, so an old version keeps none. This is
  pre-existing behaviour, and nothing can see it today because reads serve heads only.
- Telling PBot about its duplicate relationship. The user may do this separately.

## Decisions

### D1. Filter on the resolved `refs.id`, per parent

Both scripts decide on the `refs.id` a citation resolves to, not on the source's number or `pbotID`.
In `pbot-schemas`, the `pbdbid` fallback can map two different PBot references onto one Classic ref.
Comparing `pbotID`s would let that repeat through.

- **Collections:** skip a `secondary_refs` row when its resolved id equals the collection's resolved
  primary id. The script resolves the primary while staging, so it keeps that id next to the
  collection's other details for the child-row pass. Duplicates other than the primary cannot occur,
  given Classic's unique key and a one-to-one `reference_no → refs.id` map. If one ever did, UNIQUE
  would fail the step loudly, so the script carries no dedupe set it doesn't need.
- **Schemas:** skip an additional reference when its resolved id is the primary's, or one already
  inserted for this schema (a per-schema `Set`). PBot's data is live and can gain more duplicate
  relationships, so a duplicate between two additional references is a real possibility here.

A skipped row is counted and reported. Collections report one total, `Primary repeats skipped:`,
because 277,995 individual lines would bury the log. Schemas log each skip with the schema's and the
reference's `pbotID`, so it can be reported to PBot, and put the total on the existing summary line:
`Additional refs: inserted=<n>, repeats=<m>`. The runner parses only the `Schemas:`, `Characters:` and
`States:` lines, so it is unaffected.

*Alternative:* filter in SQL after the insert, with `DELETE … WHERE reference_id = parent.reference_id`.
Rejected because the script would first write rows it already knows are wrong, and the deferred
trigger would fail its COMMIT anyway.

**Runner (found at apply).** The runner fails a step that leaves any of its `writes` tables unchanged.
After the filter, `pbot-schemas` writes 0 rows to `additional_schema_refs`, because PBot's only additional
reference is the repeat. The table leaves `writes` but stays in `firstWriterOf`, the precedent being taxa's
`cycle_cuts`, which "may legitimately be empty". The `Additional refs: … repeats=` line still reports what
happened.

### D2. UNIQUE on `(parent_id, reference_id)`, immediate

Declared in the `CREATE TABLE`s, not by `ALTER`:
- `additional_collection_refs`: `UNIQUE (collection_id, reference_id)`. The plain
  `additional_collection_refs_collection_idx` is dropped, because the unique index leads with
  `collection_id` and serves the API's `collection_id = ANY(…)` read.
- `additional_schema_refs`: `UNIQUE (schema_id, reference_id)`. This also gives that table its first
  index on `schema_id`.

The constraint is immediate, not `DEFERRABLE`, because nothing needs it deferred:
- A collection swing moves rows onto a version that has none yet.
- A refs swing moves `reference_id` onto a fresh id that no row holds yet.
- In a swap, a writer that inserts a reference already listed is wrong at any moment.

An immediate unique index can also serve `ON CONFLICT` later.

### D3. Deferred constraint triggers that check the final state

One generic function per side. Each takes the table and column names as trigger arguments, in the
same style as `install_version_triggers`.

- **Child side:** `CREATE CONSTRAINT TRIGGER … AFTER INSERT OR UPDATE ON <child> DEFERRABLE INITIALLY
  DEFERRED FOR EACH ROW`, on both child tables. At COMMIT the function re-reads the child row by `id`
  and skips it if it has since been deleted. It then reads the parent's current `reference_id` and
  raises an error if they are equal. It fires on any UPDATE, not only `UPDATE OF` the parent column,
  because a refs swing changes `reference_id`.
- **Parent side:** `CREATE CONSTRAINT TRIGGER … AFTER UPDATE OF reference_id ON <parent> DEFERRABLE
  INITIALLY DEFERRED FOR EACH ROW`, on `collections` and `schemas`. At COMMIT it re-reads the parent's
  current `reference_id` and raises an error if any child row of that parent cites it. This covers an
  in-place update of the primary, including the refs swing. A parent INSERT needs no check of its own:
  a new version's child rows arrive by the swing's UPDATE, and a first version's arrive by INSERT, and
  the child side checks both.

The error uses `ERRCODE = 'check_violation'` (23514). Its message names the child table, the row id,
the parent id and the reference id. That is the 23xxx class a future write path would map, although
the API's own validation is meant to answer first, with a 400.

**Why deferred.** A swap done correctly goes through a state that breaks the rule. With v1 having
primary A and child rows [B, C], inserting v2 with primary B swings [B, C] onto v2. An immediate check
fails there, before the writer can delete B and insert A. The rule is about what a version ends up
with, so it is checked at COMMIT. Outside an explicit transaction, each statement commits on its own,
so a single bad INSERT still fails at once.

*Alternatives:*
- (a) An immediate trigger, with every writer ordering its steps: delete the colliding rows, insert
  the new version, then insert the new rows. Rejected because a correct request from a writer that
  got the order wrong would fail with a 500.
- (b) A trigger that deletes the colliding row itself. Rejected because the database would silently
  change data that a writer had sent.
- (c) An exclusion constraint or CHECK. Rejected because neither can compare across two tables.

### D4. Writes: 400, no swap for the client (recorded, not built)

When the write path is built, a create, PUT or PATCH whose **merged** result has
`primaryReference.permid` among `additionalReferences[].permid` gets a 400 with the standard error
envelope, naming both fields. The server does not move the old primary into the additional references
or drop the new one from them, because either would be a guess at what the client meant. To swap, a
client sends both fields in one request. This is recorded in `docs/api-design-backlog.md`, "Collection
reference model", "Write path". It is not a requirement here, because no route writes these resources
yet.

The payload sources do not enforce the rule. JSON Schema can't compare one property's value with
another's items without `$data`, so the rule belongs in write-path validation, with the database as
the backstop. The sources stop saying that the primary "may" or "usually does" repeat. Instead they
say that the database refuses it.

### D5. Fixtures stop repeating the primary

Every test that sets up a primary repeat, whether as stored rows (integration) or as mocked rows
(unit), changes to use a different reference. Tests whose point *was* the repeat are dropped or
reworked:
- `reads.test.js` "a repeated primary", "the repeated primary is filled too"
- `source-reads.test.js` and `reference-includes.test.js` (`ref 7` repeated)
- `repository.test.js` ("one child row repeating its primary")
- `storage.test.js` ("keeping a repeated primary")
- `sources.test.js` ("the primary may repeat")

Against a real database, a repeat can no longer be inserted, so a mocked one would describe data that
can't exist. `link-includes.test.js` "keeping order, repeats and length" tests generic array filling,
not references, and stays as it is.

## Risks / Trade-offs

- **[Risk]** About 190k collections now return `additionalReferences: []` where clients saw their
  primary. → This is the intended effect, and it is **BREAKING** only for clients that relied on the
  repeat. The API is pre-release, so the change is recorded in `response-contracts.md` and the
  backlog.
- **[Risk]** The deferred child checks cost time at the collections step's COMMIT: about 163,519
  checks, each two primary-key lookups. → Measure the step's time before and after on localhost and
  record it in tasks. A cost of a few seconds is acceptable.
- **[Risk]** A refs swing over a heavily cited reference queues one parent check per collection version
  that cites it. → Each check is one lookup on the `(collection_id, reference_id)` unique index. Such
  swings come from the future write path, not from migrations.
- **[Risk]** A deferred error surfaces at COMMIT, not at the statement that caused it. → The message
  names the row, parent and reference, and the API's validation catches the case first, with a 400.
- **[Risk]** A pbot-schemas run in which PBot data changes between fetch and insert. → Nothing new; the
  per-schema `Set` handles any duplicates fetched.
- **[Trade-off]** The 155 collections whose child rows don't list their primary keep all their rows.
  Nothing about them is wrong under the new rule.

## Migration Plan

1. Land the DDL, the migration filters, the source and doc text, and the tests. Run `npm test` and
   `npm run test:integration`, both of which load the new DDL into a fresh database.
2. Rebuild localhost `pbdb` with the full runner, because the DDL changes. Keep the old database
   as `pbdb_pre_drop_primary` until the checks pass. Expect `additional_collection_refs` = 163,519,
   `Primary repeats skipped:` = 277,995, and `additional_schema_refs` = 0 with `repeats=1`. All other
   totals are unchanged, and the dropped rows are exactly the repeats. Run the payload audit.
3. Rebuild Aurora `pbdb2_migration_test` in place, in the same way, with the VM on the VPN. It should
   match localhost apart from the known 1,039 reprojected collection locations.
4. Rollback: revert the commit and rebuild. Nothing outside the rebuilt databases holds the dropped
   rows, and they can be re-derived from `secondary_refs` and PBot.

## Open Questions

None. One item left over from the explore session is the user's to act on: reporting the duplicate
relationship to PBot.
