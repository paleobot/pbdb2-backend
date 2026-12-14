# migration-runner Specification

## Purpose
Define `src/run-migrations.js`: the frozen order in which the ten migrations run, followed by the `taxa`
step that derives the taxa tables from the migrated opinions, the dependency edges that justify that
order, and the database-state assertions that enforce it. The runner exists because the order is otherwise
reconstructible only by reading each script's PostgreSQL pre-loads, because five of the ten migrations
duplicate their rows on a second run, and because one of them under-migrates while still exiting 0. It
spawns migrations; it never performs one.
## Requirements
### Requirement: The migration run order is frozen in the runner
`src/run-migrations.js` SHALL execute the migration scripts in exactly this order, and this order SHALL be
the authoritative statement of the sequence:

| # | Step name | Entry point |
|---|---|---|
| 1 | `persons` | `src/persons-migration/migrate-persons.js` |
| 2 | `pbot-persons` | `src/pbot-persons-migration/migrate-pbot-persons.js` |
| 3 | `refs` | `src/refs-migration/migrate-refs.js` |
| 4 | `pbot-refs` | `src/pbot-refs-migration/migrate-pbot-refs.js` |
| 5 | `pbot-schemas` | `src/pbot-schemas-migration/migrate-pbot-schemas.js` |
| 6 | `authorities` | `src/authorities-migration/migrate-authorities.js` |
| 7 | `authority-opinions` | `src/authority-opinions-migration/migrate-authority-opinions.js` |
| 8 | `opinions` | `src/opinions-migration/migrate-opinions.js` |
| 9 | `collections` | `src/collections-migration/migrate-collections.js` |
| 10 | `specimens` | `src/specimens-migration/migrate-specimens.js` |
| 11 | `taxa` | `src/rebuild-taxa.js` |
| 12 | `occurrences` | `src/occurrences-migration/migrate-occurrences.js` |

Every entry point in this table sits under `src/`. The table is the runner's own `STEPS` array restated,
so it is verifiable by reading `src/run-migrations.js` rather than by trusting this specification.

Rows 1–10 and 12 are migrations. Row 11 is not: `taxa` reads no legacy system, and its script calls
`rebuild_taxa_full()` (`db/03-taxa.sql`) to derive `taxa_linnaean`, `taxa_clades`, `taxa_attachments` and
`taxa` from the opinion tables earlier steps loaded. It is a step so that a full run leaves the taxa tables
populated, and so that it is held to the same ordering, precondition, postcondition and logging rules as
every other step.

The order SHALL satisfy these dependency edges, each of which exists because the later step reads from
PostgreSQL what the earlier step wrote:

```
persons ──┬─▶ pbot-persons ──┐
          │                  ├─▶ pbot-refs ──▶ pbot-schemas
          └─▶ refs ──────────┤
                             ├─▶ authorities ──▶ authority-opinions ──▶ opinions ──▶ taxa
                             ├─────────────────────────────────────────────▶ (refs)
                             ├─▶ collections ───────────────┐
                             ├──────────────────────────────┼─▶ specimens
                             ├─▶ (name_opinions) ───────────┤
                             └──────────────────────────────┴─▶ occurrences
```

- `pbot-persons` matches and updates the rows `persons` created.
- `refs` requires `persons` for its `authorizer_person_id` / `enterer_person_id` foreign keys.
- `pbot-refs` resolves its enterer through `persons.person->'legacyIDs'->>'pbotID'` and deduplicates
  against `refs`.
- `pbot-schemas` resolves its enterer through `persons.person->'legacyIDs'->>'pbotID'` and its primary
  reference through `refs.reference->'legacyIDs'->>'pbotID'`.
- `authorities` reads `refs` filtered on `reference->'legacyIDs'->>'oldpbdbID' IS NOT NULL`.
- `authority-opinions` reads `authorities`.
- `opinions` builds its name permid map from `name_opinions` and its reference map from `refs`.
- `collections` reads `refs` filtered on `reference->'legacyIDs'->>'oldpbdbID' IS NOT NULL`.
- `specimens` reads `refs` and `collections` through `legacyIDs.oldpbdbID`, and `name_opinions` through
  `oldpbdb_taxon_no`. It is the only step that reads from three other steps' output at once.
- `taxa` reads `name_opinions`, `assignment_opinions` and `validity_opinions`, which `authority-opinions`
  and `opinions` wrote. Nothing reads from it.
- `occurrences` reads `persons`, `refs` and `collections` through `legacyIDs.oldpbdbID`, and `name_opinions`
  through `oldpbdb_taxon_no`, the same inputs as `specimens`. It does not read `specimens` or the taxa tables.

The order SHALL NOT be changed except by a change that records the new order in this specification.

Rows 10 and 11 are additions rather than relocations: each introduces a step that did not previously
exist, where the nine preceding rows reached their current form by moving scripts already in the
repository. `taxa` could run as early as position 9, since it depends only on `opinions`; it is appended
instead, so that rows 1–10 keep their positions and a `--from` selection keeps the meaning it had.
Row 12 is likewise appended: `occurrences` could run as early as position 10, but inserting it would
renumber `taxa`.

#### Scenario: Full pipeline runs in the specified order
- **WHEN** `src/run-migrations.js` is invoked with no step-selection flag
- **THEN** it runs all twelve steps in the order given in the table, and does not begin a step until the preceding step has completed successfully

#### Scenario: Every entry point resolves under src/
- **WHEN** the runner spawns any of the twelve steps
- **THEN** the path it spawns is under `src/`, because no migration entry point remains at the repository root

#### Scenario: A new migration is appended, not inserted
- **WHEN** `specimens` is added to the run order
- **THEN** it takes position 10 after `collections`, and the preceding nine rows are left byte-for-byte unchanged, because its dependency edges are all satisfied by steps that already run before it

#### Scenario: The taxa step is appended after specimens
- **WHEN** `taxa` is added to the run order
- **THEN** it takes position 11, and rows 1–10 are left unchanged, even though its only dependency is `opinions` at position 8

#### Scenario: A full run populates the taxa tables
- **WHEN** a full run completes against an empty database
- **THEN** `taxa_linnaean`, `taxa_clades`, `taxa_attachments` and `taxa` are all non-empty, because the `taxa` step has called `rebuild_taxa_full()` over the loaded opinion tables

#### Scenario: The occurrences step is appended after taxa
- **WHEN** `occurrences` is added to the run order
- **THEN** it takes position 12, and rows 1–11 are left unchanged, even though its dependencies are all satisfied by position 10

#### Scenario: A full run populates the occurrence tables
- **WHEN** a full run completes against an empty database
- **THEN** `identifications`, `occurrence_abundances` and `occurrences` are all non-empty

### Requirement: Steps are addressed by name
The runner SHALL identify steps by the step names in the run-order table, and SHALL NOT require or accept
a numeric position as a step identifier. A step name SHALL remain stable when the script it names is
relocated, and SHALL NOT change when steps are appended to the pipeline.

A step name is nonetheless literal: it changes only by a deliberate decision recorded in this
specification, and SHALL NOT be changed as incidental cleanup by a passing reader, nor as a side effect of
relocating the script it names. This mirrors the rule `migration-script-layout` applies to migration
directory names, and it is what distinguishes a renamed step from a step whose name drifted.

Relocation-stability and deliberate renaming are therefore separate rules, not competing ones: a relocation
SHALL NOT change a step name, and a change that does rename a step SHALL record the reason here rather than
letting the rename ride along unexplained with a move that happens to accompany it.

The runner SHALL provide `--list`, which prints the step names in run order and exits without running any
migration or connecting to any database.

#### Scenario: Step named, not numbered
- **WHEN** a user selects a step on the command line
- **THEN** they write `--from authorities`, and `--from 6` is rejected as an unknown step name

#### Scenario: Name survives relocation
- **WHEN** `migrate-collections.js` was relocated to `src/collections-migration/migrate-collections.js`
- **THEN** the step name `collections` was unchanged and only the entry-point path in row 9 of the run-order table was edited, so `--only collections` kept working across the move

#### Scenario: Relocation already exercised this guarantee
- **WHEN** `migrate-authorities.js` was relocated to `src/authorities-migration/migrate-authorities.js`
- **THEN** the step name `authorities` did not change, so `--from authorities` and `--only authorities` kept working across the move and only row 6's entry-point path was edited

#### Scenario: Relocation-stability has no remaining cases
- **WHEN** a reader asks which steps might still change their entry point through a relocation
- **THEN** the answer is none, because all eleven entry points are under `src/`, and the relocation-stability rule now governs only hypothetical future moves rather than pending ones

#### Scenario: The taxa step's name survived its script's move
- **WHEN** the `taxa` step's script was moved from `src/taxa-rebuild/rebuild-taxa.js` to `src/rebuild-taxa.js`
- **THEN** the step name `taxa` did not change, and only row 11's entry-point path was edited

#### Scenario: A deliberate rename is recorded, not inferred from a move
- **WHEN** the step `authorities-opinions` is renamed to `authority-opinions` in the same change that relocates its script
- **THEN** the rename is justified by its own recorded reason — *authority* is attributive, so the singular is correct — and not by the relocation, which on its own would have left the name untouched exactly as it did for `authorities` and `collections`

#### Scenario: Old step name stops resolving
- **WHEN** `--only authorities-opinions` is passed after that step has been renamed
- **THEN** it is rejected as an unknown step name, because step names are addresses rather than aliases and the runner keeps no historical spellings

### Requirement: Steps run as isolated child processes
The runner SHALL execute each step as a child process invoking the step's entry point with `node`, and
SHALL NOT import a step's module into the runner process. Each step SHALL therefore manage its own
connection pools and produce its own exit code.

When `--pbot-include-private` is given, the runner SHALL pass it as an argument to `pbot-refs` and
`pbot-schemas`, and SHALL NOT pass it to any other step.

This is required because the entry points are not uniform: six of the eleven, `src/rebuild-taxa.js`
among them, call `main()` unconditionally at module load, and five guard it behind an
`import.meta.url === file://${process.argv[1]}` check.

#### Scenario: Unconditional-main script is spawned safely
- **WHEN** the runner reaches `refs`, whose module calls `main()` at load time with no `invokedDirectly` guard
- **THEN** the runner spawns it as a child process, so module load and migration execution stay inside that child

#### Scenario: Child inherits configuration
- **WHEN** a step is spawned
- **THEN** it inherits the parent environment, so all steps resolve the same `PG_*` and `MARIADB_*` connection settings from `.env`

#### Scenario: The include-private flag reaches only the steps it affects
- **WHEN** the full pipeline runs with `--pbot-include-private`
- **THEN** `pbot-refs` and `pbot-schemas` are spawned with `--pbot-include-private` in their arguments, and `pbot-persons` and every other step are spawned without it

### Requirement: Preflight assertions run once before the first step
Before spawning any step, the runner SHALL verify all of the following and SHALL abort without spawning
anything if any check fails:

1. **Environment.** Every variable required by the selected steps is set. `PG_HOST`, `PG_USER`,
   `PG_PASSWORD`, and `PG_DATABASE` are required by every step. `MARIADB_HOST`, `MARIADB_USER`,
   `MARIADB_PASSWORD`, and `MARIADB_DATABASE` are required by `persons`, `refs`, `authorities`,
   `authority-opinions`, `opinions`, and `collections`. `PBOT_TOKEN` is required by `pbot-persons`, and
   by `pbot-refs` and `pbot-schemas` only when `--pbot-include-private` is given. The required set SHALL
   be the union over the *selected* steps only. When `pbot-refs` or `pbot-schemas` is selected, the
   environment check SHALL report the PBot record scope: `token, including private records` with the
   flag, otherwise `anonymous, public records only`.
2. **Connectivity.** The PostgreSQL connection succeeds, and the MariaDB connection succeeds if any
   selected step requires it.
3. **Dictionaries.** All 22 `dictionaries.*` tables — `genders`, `roles`, `interval_types`, `zone_types`,
   `taxonomy_ranks`, `book_types`, `parts_preserved`, `notable_features`, `namechange_reasons`,
   `nomenclatural_statuses`, `admin0`, `admin1`, `maritime`, and the payload vocabularies
   `collection_methods`, `coordinate_bases`, `geographic_scales`, `lithologies`, `lithology_adjectives`,
   `dating_methods`, `preservation_modes`, `institution_codes`, `languages` — exist and are non-empty.
   `reference_types` is not among them: it no longer exists.
4. **First-writer emptiness.** Every target table that a selected step is the *first* writer of is empty.
5. **Required input files.** Every file a selected step reads from disk exists and is readable. Each step
   SHALL declare its input files, and the runner SHALL check the declared paths rather than inferring
   them. The inputs at present are `src/refs-migration/inputs/doi-verdicts.csv`, read by `refs`, and
   `mistagged-original-spelling.csv`, read by `opinions`.

#### Scenario: Missing token fails before any work
- **WHEN** `PBOT_TOKEN` is unset and the full pipeline is selected
- **THEN** the runner aborts during preflight, before spawning `persons`, because `pbot-persons` requires it, rather than failing at step 2 after `persons` has loaded

#### Scenario: Public-only run reports its scope
- **WHEN** the full pipeline is selected without `--pbot-include-private` and `PBOT_TOKEN` is set
- **THEN** preflight passes and the environment line reports `PBot records: anonymous, public records only`

#### Scenario: Private records need the token for every PBot step
- **WHEN** `--only pbot-schemas --pbot-include-private` is passed and `PBOT_TOKEN` is unset
- **THEN** preflight fails naming `PBOT_TOKEN`, although `pbot-schemas` alone does not require it without the flag

#### Scenario: Unselected step's environment is not demanded
- **WHEN** the runner is invoked with `--from authorities` and `PBOT_TOKEN` is unset
- **THEN** preflight passes, because no selected step requires `PBOT_TOKEN`

#### Scenario: Unseeded dictionaries are caught up front
- **WHEN** the target database has the schema created but `dictionaries.taxonomy_ranks` is empty
- **THEN** preflight fails naming that table, because the steps that read it would otherwise fail partway through the pipeline

#### Scenario: Populated target refuses a full run
- **WHEN** the full pipeline is selected and `authorities` already contains rows
- **THEN** preflight fails, because `migrate-authorities.js` inserts without an upsert or natural key and would duplicate every row

#### Scenario: Missing input file fails before the pipeline starts
- **WHEN** the full pipeline is selected and `mistagged-original-spelling.csv` is absent
- **THEN** preflight fails naming that file, rather than the `opinions` step failing on `readFileSync` after the six preceding steps have already loaded their data

#### Scenario: Missing DOI verdict file fails before the pipeline starts
- **WHEN** the full pipeline is selected and `src/refs-migration/inputs/doi-verdicts.csv` is absent
- **THEN** preflight fails naming that file, before `persons` is spawned

#### Scenario: Input files are declared, not discovered
- **WHEN** a step reads a file from disk
- **THEN** its path appears in that step's declared input list, so preflight checks it without parsing the step's source

#### Scenario: Unseeded payload vocabulary is caught up front
- **WHEN** the target database has the schema created but `dictionaries.lithologies` is empty
- **THEN** preflight fails naming that table, rather than the `collections` step failing at enum resolution after eight steps have loaded

#### Scenario: Unseeded languages is caught up front
- **WHEN** the target database has the schema created but `dictionaries.languages` is empty
- **THEN** preflight fails naming that table, rather than the `refs` step failing at enum resolution

### Requirement: Per-step preconditions assert what earlier steps produced
Immediately before spawning each step, the runner SHALL assert that step's preconditions against the
target database, and SHALL abort without spawning that step if any fails. Because three target tables have
two writers each — `persons` (steps 1, 2), `refs` (steps 3, 4), and `name_opinions` (steps 7, 8) — a
precondition SHALL be a per-step predicate rather than a uniform "target table is empty" rule.

| Step | Preconditions |
|---|---|
| `persons` | `persons` is empty |
| `pbot-persons` | `persons` is non-empty; no `persons` row has `person->'legacyIDs'->>'pbotID'` |
| `refs` | `refs` is empty; `persons` is non-empty |
| `pbot-refs` | `refs` is non-empty; no `refs` row has `reference->'legacyIDs'->>'pbotID'`; at least one `persons` row has `person->'legacyIDs'->>'pbotID'` |
| `pbot-schemas` | `schemas`, `characters`, and `states` are empty; at least one `persons` row has `person->'legacyIDs'->>'pbotID'`; at least one `refs` row has `reference->'legacyIDs'->>'pbotID'` |
| `authorities` | `authorities` is empty; at least one `refs` row has `reference->'legacyIDs'->>'oldpbdbID'` |
| `authority-opinions` | `name_opinions` is empty; `authorities` is non-empty |
| `opinions` | `assignment_opinions` and `validity_opinions` are empty; `name_opinions` is non-empty; `refs` is non-empty |
| `collections` | `collections` and `additional_collection_refs` are empty; at least one `refs` row has `reference->'legacyIDs'->>'oldpbdbID'` |
| `specimens` | `specimens` is empty; `collections` is non-empty; `name_opinions` is non-empty; at least one `refs` row has `reference->'legacyIDs'->>'oldpbdbID'` |
| `taxa` | `taxa` is empty; `name_opinions`, `assignment_opinions` and `validity_opinions` are non-empty |
| `occurrences` | `identifications`, `occurrence_abundances` and `occurrences` are empty; `collections` is non-empty; `name_opinions` is non-empty; at least one `refs` row has `reference->'legacyIDs'->>'oldpbdbID'` |

`taxa` is the first writer of `taxa_linnaean`, `taxa_clades`, `taxa_attachments` and `taxa`, so preflight
also requires all four to be empty when it is selected. `rebuild_taxa_full()` is itself safe to re-run,
but the runner loads an empty database once, like every other step: refreshing the taxa tables after the
opinion tables change is a direct `rebuild_taxa_full()` call, not a runner invocation.

#### Scenario: Reversed persons order is refused
- **WHEN** `pbot-persons` is selected against an empty `persons` table
- **THEN** its precondition fails, because `persons.id = person_no` holds only when `migrate-persons.js` inserts explicit ids before `migrate-pbot-persons.js` draws from the identity sequence

#### Scenario: Second writer requires a non-empty table
- **WHEN** `opinions` is about to run
- **THEN** its precondition on `name_opinions` is that the table is *non-empty*, and its guard against a repeat run is that `assignment_opinions` and `validity_opinions` are empty

#### Scenario: Stale PBot prerequisites are caught before the step runs
- **WHEN** `pbot-schemas` is about to run and no `refs` row carries `reference->'legacyIDs'->>'pbotID'`
- **THEN** its precondition fails and the step is not spawned, rather than the step exiting 0 having silently skipped every schema whose primary reference could not be resolved

#### Scenario: Specimens requires all three of its input tables
- **WHEN** `specimens` is about to run against a database where `collections` is populated but `name_opinions` is empty
- **THEN** its precondition fails and the step is not spawned, rather than the step running and leaving `name_opinions_permid` null on every row it could otherwise have resolved

#### Scenario: Taxa requires the opinion ledgers
- **WHEN** `--only taxa` is passed against a database where `opinions` never ran
- **THEN** the precondition that `assignment_opinions` is non-empty fails and the step is not spawned, rather than `rebuild_taxa_full()` deriving empty taxa tables and the step reporting no rows written

#### Scenario: The runner does not refresh populated taxa tables
- **WHEN** `--only taxa` is passed against a database whose `taxa` table already has rows
- **THEN** preflight fails on `taxa` not being empty and nothing is spawned, and the operator refreshes the tables by calling `rebuild_taxa_full()` directly

#### Scenario: Occurrences requires collections and name opinions
- **WHEN** `--only occurrences` is passed against a database where `name_opinions` is empty
- **THEN** its precondition fails and the step is not spawned, rather than loading every identification with a NULL `taxon_permid`

### Requirement: Per-step postconditions verify the step produced rows
Exit code 0 SHALL NOT by itself be treated as step success. After each step exits, the runner SHALL verify
that the exit code is 0 **and** that the row count of every table that step writes increased relative to
the count captured immediately before the step was spawned. The runner SHALL record each table's before
count, after count, and delta.

Tables written per step: `persons` → `persons`; `pbot-persons` → `persons`; `refs` → `refs`; `pbot-refs` →
`refs`; `pbot-schemas` → `schemas`, `characters`, `states`; `authorities` →
`authorities`; `authority-opinions` → `name_opinions`; `opinions` → `assignment_opinions`,
`name_opinions`, `validity_opinions`; `collections` → `collections`, `additional_collection_refs`;
`specimens` → `specimens`; `taxa` → `taxa_linnaean`, `taxa_clades`, `taxa_attachments`, `taxa`;
`occurrences` → `identifications`, `occurrence_abundances`, `occurrences`.

`rebuild_taxa_full()` also rewrites `cycle_cuts`, but `cycle_cuts` is not among the tables `taxa` writes
for this purpose: it is a snapshot of the current cycle cuts and may legitimately be empty, so "the count
increased" is not a valid check on it.

`pbot-schemas` also writes `additional_schema_refs`, but it is not among the tables `pbot-schemas` writes for
this purpose either: a schema's additional references that repeat its primary, or each other, are skipped
(`pbot-schema-migration`), and PBot's only one is such a repeat, so the table may legitimately be empty. It
stays a table `pbot-schemas` writes first, so the preflight still requires it to be empty.

The runner SHALL NOT compare deltas against hard-coded expected row counts, so that the assertion does not
drift as the source data changes.

#### Scenario: Clean exit that wrote nothing is a failure
- **WHEN** a step exits 0 but the row count of a table it writes is unchanged
- **THEN** the runner reports the step as failed and halts

#### Scenario: Counts are recorded, not asserted against constants
- **WHEN** `authorities` completes
- **THEN** the runner records the observed delta in the run log and asserts only that it is positive, rather than comparing it to a fixed expected total

#### Scenario: Specimens writes exactly one table
- **WHEN** `specimens` completes
- **THEN** the runner verifies that `specimens` gained rows, and asserts nothing about `collections`, `identifications`, `occurrences`, or any measurement table, because the step writes none of them

#### Scenario: Taxa must fill all four ledgers
- **WHEN** `taxa` exits 0 but `taxa_attachments` is still empty
- **THEN** the runner reports the step as failed and halts, and makes no assertion about `cycle_cuts`

#### Scenario: Occurrences must fill all three tables
- **WHEN** `occurrences` exits 0 but `occurrence_abundances` is still empty
- **THEN** the runner reports the step as failed and halts

#### Scenario: pbot-schemas may leave additional_schema_refs empty
- **WHEN** `pbot-schemas` exits 0, inserts schemas, characters and states, and skips its only additional reference as a repeat of the primary
- **THEN** the step succeeds although `additional_schema_refs` is unchanged at 0

### Requirement: The pbot-schemas step is verified beyond its exit code
The runner SHALL capture the `pbot-schemas` step's standard output, parse its final summary lines, and
treat a non-zero `schemasSkipped`, `charactersSkipped`, or `statesSkipped` counter as a step failure.
This is necessary because `migrate-pbot-schemas.js` warns and continues when an enterer or primary
reference cannot be resolved, increments the corresponding counter, and still exits 0.

This textual check is a backstop, not the primary guard. The primary guard is structural: the
pbotID-coverage postcondition of `pbot-refs` is a precondition of `pbot-schemas`, which catches stale
prerequisites before the step runs. The counter check covers the residual case of a PBot record whose
prerequisite was never exposed to an earlier step at all.

#### Scenario: Silent under-migration is reported as failure
- **WHEN** `migrate-pbot-schemas.js` exits 0 having reported `skipped=3` for schemas
- **THEN** the runner reports the step as failed and halts, rather than proceeding on the strength of the exit code

#### Scenario: Orphan counters are distinct from skip counters
- **WHEN** the step reports non-zero `characterOrphans` or `stateOrphans` but zero skip counters
- **THEN** the runner records those orphan counts in the run log and does not fail the step, because an orphan is a recorded outcome rather than an unresolved prerequisite

### Requirement: `--createdb` initializes an empty database and cannot reset a populated one
When `--createdb` is passed, the runner SHALL apply the DDL: the files `db/[0-9][0-9]-*.sql` in `db/` at
the repository root, outside `migrations/` (`01-dictionaries.sql`, `02-core.sql`, `03-taxa.sql`, see
`ddl-layout`), read in sorted name order and concatenated, executed as a single `pg` query through the
existing pool, before preflight's dictionary and emptiness checks and before the first step. The runner
SHALL locate `db/` from its own file's location, not from the working directory. Reading `db/` from
`migrations/` is the permitted direction of `repository-layout`'s dependency rule.

The files contain no `psql` meta-commands, no `COPY`, and no explicit `BEGIN`/`COMMIT`, so PostgreSQL
executes the concatenation as one implicit transaction: it either applies completely or rolls back
completely. The runner SHALL NOT shell out to `psql`, which would require an external binary and a
separately constructed connection string and would leave a partially built schema on failure.

The files have no top-level `DROP`, and the concatenation begins with `01-dictionaries.sql`'s unqualified
`CREATE SCHEMA dictionaries`, so applying it to a database that already has that schema fails before any
row is touched. `--createdb` therefore initializes an empty database and SHALL NOT be described or used as
a way to reset a populated one. Creating the database itself is outside the runner's scope.

#### Scenario: Schema is applied atomically
- **WHEN** `--createdb` is passed against an empty database and a statement in any of the three files fails
- **THEN** the whole script rolls back and the database is left empty, rather than partially built, even if earlier files applied without error

#### Scenario: Files are applied in load order
- **WHEN** `--createdb` is passed against an empty database
- **THEN** `01-dictionaries.sql`, `02-core.sql` and `03-taxa.sql` are applied in that order, and the resulting schema and dictionary seeds are the complete target DDL

#### Scenario: The DDL is found from any working directory
- **WHEN** the runner is started with `--createdb` from `migrations/` or from the repository root
- **THEN** it applies the files in `db/` at the repository root in both cases

#### Scenario: Populated database is protected
- **WHEN** `--createdb` is passed against a database that already contains the `dictionaries` schema
- **THEN** the operation fails on `CREATE SCHEMA dictionaries` without modifying any data, and the runner reports that `--createdb` initializes an empty database rather than resetting an existing one

#### Scenario: Database creation is out of scope
- **WHEN** `PG_DATABASE` names a database that does not exist
- **THEN** the runner fails to connect during preflight and reports that the database must be created before `--createdb` is used

### Requirement: `--from` and `--only` narrow the preflight tier but never the per-step tier
`--from <step>` SHALL select that step and every step after it in run order. `--only <step>` SHALL select
exactly that step.

Step selection SHALL narrow the preflight tier: the environment union and the first-writer-emptiness
checks apply to the selected steps only. Step selection SHALL NOT narrow the per-step precondition or
postcondition tiers, which apply in full to every step that runs.

Consequently these flags can skip work that has already been done, but cannot be used to run a step whose
prerequisites are absent.

#### Scenario: Resuming after a mid-pipeline failure
- **WHEN** `opinions` fails and is fixed, and the runner is re-invoked with `--from opinions`
- **THEN** preflight does not require `persons`, `refs`, or `authorities` to be empty, and does not require `PBOT_TOKEN`, and the run resumes at `opinions` and continues through `collections`

#### Scenario: Selection cannot bypass the dependency graph
- **WHEN** `--only opinions` is passed against a database where `authority-opinions` never ran
- **THEN** the `opinions` precondition that `name_opinions` is non-empty fails and the step is not spawned

#### Scenario: Selection does not relax postconditions
- **WHEN** a single step is run with `--only`
- **THEN** its postconditions, including the `pbot-schemas` skip-counter check where applicable, are enforced exactly as in a full run

### Requirement: Incoherent flag combinations are rejected
The runner SHALL reject the following combinations with a non-zero exit and an explanatory message, before
connecting to any database:

- `--from` together with `--only`.
- `--createdb` together with `--from <step>` where the step is not `persons`.
- `--createdb` together with `--only <step>` where the step is not `persons`.
- Any `--from` or `--only` value that is not a step name in the run-order table.
- `--pbot-include-private` when neither `pbot-refs` nor `pbot-schemas` is selected.

The runner SHALL NOT provide a flag that bypasses a failed precondition or postcondition.

#### Scenario: Reset plus resume is contradictory
- **WHEN** `--createdb --from authorities` is passed
- **THEN** the runner exits non-zero explaining that `--createdb` yields an empty database while `--from authorities` asserts that the five preceding steps have already run

#### Scenario: Unknown step name
- **WHEN** `--only taxon` is passed
- **THEN** the runner exits non-zero listing the valid step names, because step names are matched literally and `taxon` is not `taxa`

#### Scenario: No override exists
- **WHEN** a user wishes to run a step whose precondition fails
- **THEN** no flag permits it, because the preconditions are the runner's purpose rather than an advisory check

#### Scenario: Include-private with no PBot record step
- **WHEN** `--from authorities --pbot-include-private` is passed
- **THEN** the runner exits non-zero before connecting, explaining that `--pbot-include-private` affects only `pbot-refs` and `pbot-schemas` and neither is selected

### Requirement: The runner halts on the first failure
When any preflight check, precondition, step exit code, or postcondition fails, the runner SHALL stop
without spawning any subsequent step, and SHALL exit non-zero. It SHALL NOT continue past a failed step,
because every later step depends on database state a failed step was responsible for producing.

The runner SHALL report which step failed, which specific check failed, and the observed versus required
state.

#### Scenario: Failure stops the pipeline
- **WHEN** `authorities` exits non-zero during a full run
- **THEN** `authority-opinions`, `opinions`, and `collections` are not spawned, and the runner exits non-zero

#### Scenario: Failure is attributable
- **WHEN** a precondition fails
- **THEN** the message names the step, the predicate, and the observed value, so the operator can tell a stale database from a genuine ordering error

### Requirement: The runner appends a per-run log
The runner SHALL write `src/run-migrations.log`, appending one delimited block per run rather than
overwriting, so that a failed run can be compared against the last successful one.

Each run's block SHALL record the start timestamp, the full argument vector, and for each step attempted:
the step name, start and end timestamps, exit code, and the before/after/delta row counts for every table
that step writes. For `pbot-schemas` it SHALL additionally record the fetched, inserted, orphan, and
skipped counters. When the audit runs, the block SHALL record the entities audited, its start and end timestamps, exit code,
and per-entity rows-checked and violation counts. When it is not spawned because no selected step wrote an
audited table, the block SHALL say so. The block SHALL end with the overall outcome.

#### Scenario: Runs accumulate rather than replace
- **WHEN** a second run is executed after a failed first run
- **THEN** `src/run-migrations.log` contains both runs' blocks in order, and the first run's recorded deltas remain available for comparison

#### Scenario: Audit outcome recorded
- **WHEN** a run completes with the audit
- **THEN** the run's block records the audit's exit code and, per entity, rows checked and violations

### Requirement: The runner audits stored payloads after the last selected step
After the last selected step has passed its postconditions, the runner SHALL spawn `src/audit-payloads.js` as a child process, as it does for steps. The audit SHALL be scoped the same way postconditions are: the runner passes one `--entity` for each audit-registry entity whose table is written by a selected step (per the tables-written list in the postconditions requirement). Today `persons` → `person`, `refs` → `reference`, `authorities` → `authority`, `schemas` → `schema`, `characters` → `character`, `states` → `state`, `collections` → `collection`, `specimens` → `specimen`, `identifications` → `identification` and `occurrence_abundances` → `occurrence-abundance`; the `pbot-persons` and `pbot-refs` steps write the same tables as `persons` and `refs`. The tables `taxa` writes carry no payload and are not in the audit registry, so `taxa` adds no entity. `occurrences`, which the `occurrences` step also writes, is a derived cache with no payload of its own and is not in the registry either.

- When no selected step writes an audited table, the runner SHALL NOT spawn the audit, and it SHALL record in the run log that no audited tables were written.
- A non-zero audit exit SHALL be a run failure: the runner reports it and exits non-zero.
- The scope follows from the selection. The runner SHALL NOT provide a flag that skips or widens the audit.
- The audit SHALL NOT run when a step or check has already failed.

#### Scenario: Full run audits every audited entity
- **WHEN** `occurrences`, the last step, passes its postconditions in a full run
- **THEN** the runner spawns the audit with one `--entity` for each of `collection`, `specimen`, `person`, `reference`, `authority`, `schema`, `character`, `state`, `identification` and `occurrence-abundance`, and reports the run successful only if the audit exits 0

#### Scenario: Audit failure fails the run
- **WHEN** every step succeeds but the audit reports a violation
- **THEN** the runner exits non-zero and names the audit as the failed check

#### Scenario: Narrowed run audits only what it wrote
- **WHEN** the runner is invoked with `--only specimens`
- **THEN** the audit is spawned with `--entity specimen` only, and `collections` is not read

#### Scenario: Run that writes no audited table
- **WHEN** the runner is invoked with `--only authority-opinions`
- **THEN** the audit is not spawned, and the run log records that no audited tables were written

#### Scenario: The taxa step audits nothing
- **WHEN** the runner is invoked with `--only taxa`
- **THEN** the audit is not spawned, and the run log records that no audited tables were written

#### Scenario: No audit after a failure
- **WHEN** `collections` fails its postconditions
- **THEN** the runner halts without spawning the audit

#### Scenario: The refs steps audit reference
- **WHEN** the runner is invoked with `--only refs` or `--only pbot-refs`
- **THEN** the audit is spawned with `--entity reference` only

#### Scenario: The authorities step audits authority
- **WHEN** the runner is invoked with `--only authorities`
- **THEN** the audit is spawned with `--entity authority` only

#### Scenario: The pbot-schemas step audits schema, character and state
- **WHEN** the runner is invoked with `--only pbot-schemas`
- **THEN** the audit is spawned with `--entity schema`, `--entity character` and `--entity state`, and no other entity

#### Scenario: The occurrences step audits identification and occurrence-abundance
- **WHEN** the runner is invoked with `--only occurrences`
- **THEN** the audit is spawned with `--entity identification` and `--entity occurrence-abundance`, and no other entity
