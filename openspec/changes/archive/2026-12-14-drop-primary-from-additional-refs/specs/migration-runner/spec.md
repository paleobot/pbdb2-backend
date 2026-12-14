## MODIFIED Requirements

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
