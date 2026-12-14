# additional-refs-integrity Specification

## Purpose
Keep a collection's or schema's additional references apart from its primary reference, and
list each one once, in the database itself. `additional_collection_refs` and `additional_schema_refs`
carry a `UNIQUE (parent, reference_id)` constraint and deferred constraint triggers. The triggers check
at COMMIT that no child row cites its parent's `reference_id`, so a swap of primary and additional
in one transaction, or a version swing that moves child rows, commits cleanly.

## Requirements

### Requirement: An additional reference is never the primary
The database SHALL refuse to commit a state in which a row of `additional_collection_refs` has the
`reference_id` of the `collections` row named by its `collection_id`. It SHALL likewise refuse a row of
`additional_schema_refs` with the `reference_id` of the `schemas` row named by its `schema_id`.

Constraint triggers declared in `db/02-core.sql`, `DEFERRABLE INITIALLY DEFERRED`, SHALL enforce this.
The checks run at COMMIT, on the state as it is then:
- On each child table, after INSERT or UPDATE of a row. The check SHALL re-read the row by `id` and pass
  if it no longer exists, then compare its `reference_id` with its parent's current `reference_id`.
- On `collections` and `schemas`, after UPDATE OF `reference_id`. The check SHALL re-read the parent's
  current `reference_id`, and fail if any child row of that parent cites it.

A failure SHALL raise SQLSTATE `23514` (`check_violation`), with a message naming the child table, the
child row's `id`, the parent's `id` and the `reference_id`. A `NULL` on either side SHALL pass. The
trigger functions SHALL take the table and column names as trigger arguments, so that one function per
side serves both pairs of tables.

#### Scenario: Inserting the primary as an additional reference fails
- **WHEN** collection head C has `reference_id = 7`, and a statement outside an explicit transaction inserts an `additional_collection_refs` row `(collection_id = C, reference_id = 7)`
- **THEN** the statement fails with SQLSTATE `23514`, and no row is stored

#### Scenario: The same holds for schemas
- **WHEN** schema head S has `reference_id = 7`, and an `additional_schema_refs` row `(schema_id = S, reference_id = 7)` is inserted and committed
- **THEN** the commit fails with SQLSTATE `23514`

#### Scenario: A swap in one transaction succeeds
- **WHEN** collection v1 has primary A and child rows citing B and C, and one transaction inserts v2 of the same permid with primary B, which swings the child rows onto v2, then deletes v2's row citing B and inserts one citing A
- **THEN** the transaction commits, and v2 has primary B and child rows citing A and C

#### Scenario: A swap left half-done fails
- **WHEN** collection v1 has primary A and child rows citing B and C, and one transaction inserts v2 with primary B and commits without touching the child rows
- **THEN** the commit fails with SQLSTATE `23514`, and v1 is still the head with its child rows

#### Scenario: An in-place change of the primary is checked
- **WHEN** collection C has `reference_id = 7` and a child row citing 12, and `UPDATE collections SET reference_id = 12 WHERE id = C` is committed
- **THEN** the commit fails with SQLSTATE `23514`

#### Scenario: A new reference version keeps the data valid
- **WHEN** collection C cites ref version 7 as primary and ref version 12 in a child row, and a new version of ref 12's lineage is inserted, which swings both pointers to 12's lineage onto the new id
- **THEN** the transaction commits, because the primary and the child row still cite different references

#### Scenario: A row deleted before COMMIT is not checked
- **WHEN** one transaction inserts a child row citing the parent's primary and then deletes it
- **THEN** the transaction commits

### Requirement: An additional reference is listed once per parent
`additional_collection_refs` SHALL declare `UNIQUE (collection_id, reference_id)` and
`additional_schema_refs` SHALL declare `UNIQUE (schema_id, reference_id)`, both in their `CREATE TABLE`
and neither deferrable. The index behind the collection constraint SHALL serve reads by
`collection_id`. The separate `additional_collection_refs_collection_idx` SHALL NOT be declared.

#### Scenario: A duplicate is refused at once
- **WHEN** collection C already has a child row citing 12, and a second row `(collection_id = C, reference_id = 12)` is inserted
- **THEN** the insert fails with SQLSTATE `23505` (`unique_violation`)

#### Scenario: A schema duplicate is refused
- **WHEN** schema S already has a child row citing 12, and a second one citing 12 is inserted
- **THEN** the insert fails with SQLSTATE `23505`

#### Scenario: The version swing does not trip it
- **WHEN** a new version of a collection with child rows citing 12 and 15 is inserted
- **THEN** both rows move to the new version, and no unique violation is raised

#### Scenario: No separate collection_id index
- **WHEN** `db/02-core.sql` is read
- **THEN** it declares no `additional_collection_refs_collection_idx`, and the unique constraint on `additional_collection_refs` leads with `collection_id`
