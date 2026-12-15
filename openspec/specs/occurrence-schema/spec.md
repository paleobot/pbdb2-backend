# occurrence-schema Specification

## Purpose
The target shape of the derived `occurrences` table: an unversioned cache, one row per occurrence, rebuilt from `identifications` (see `identification-schema` and `occurrence-derivation`). It requires a collection and a reference, keeps the legacy join key, and is indexed by taxon and collection. Schema only; the migration from classic `occurrences` and `reidentifications` is a separate capability.

## Requirements

### Requirement: An occurrence requires a collection and a reference
`collection_id` and `reference_id` SHALL be `NOT NULL` foreign keys to `collections` and `refs`, on the derived `occurrences` row and
on its root identification. An occurrence has no meaning outside its collection.

#### Scenario: An occurrence without a collection is rejected
- **WHEN** an occurrence is inserted with `collection_id` NULL
- **THEN** the insert fails with a not-null violation

#### Scenario: An occurrence without a reference is rejected
- **WHEN** an occurrence is inserted with `reference_id` NULL
- **THEN** the insert fails with a not-null violation

### Requirement: The legacy join keys and creation time are preserved
The `occurrences` table SHALL carry `oldpbdb_occurrence_no` (the root's), SHALL index it, and SHALL carry a `created_at` that the
derivation sets to the first-entry time of the root's lineage. The legacy reidentification number lives only on `identifications`.

#### Scenario: The join key is indexed
- **WHEN** the table's indexes are listed
- **THEN** one covers `oldpbdb_occurrence_no`

#### Scenario: Creation time follows the root
- **WHEN** an occurrence is derived from a root whose first version's `created_at` is T
- **THEN** the occurrence row's `created_at` is T

### Requirement: Occurrences are a derived, unversioned cache
The `occurrences` table SHALL be defined as a plain, unversioned table with a `bigint` identity `id`, an `OCC` `permid` that is
`text COLLATE "C"`, checked, a foreign key to the `permids` registry, and UNIQUE, and that equals its root identification's permid, a
generated `permid_no` that is UNIQUE (`prefixed-permids`), `collection_id`, `reference_id`, `taxon_permid` (the winner's `TXN` permid,
with the same CHECK and registry foreign key as on `identifications`), an `identification` jsonb column holding the winning
identification's name block, a `plant_organs` column, `winning_identification_id`, `winning_identification_reference_id` (the winning identification's
`reference_id`, a foreign key to `refs`, NOT NULL; `reference_id` is the root's), `removed` and `created_at`. It SHALL NOT have the
`preceded_by_id` / `succeeded_by_id` version columns and SHALL NOT be written to by the application: its contents are derived from
`identifications` (see the `occurrence-derivation` capability).

#### Scenario: The cache is not versioned
- **WHEN** the `occurrences` columns are listed
- **THEN** neither `preceded_by_id` nor `succeeded_by_id` is among them

#### Scenario: One row per permid
- **WHEN** two rows are inserted with the same `permid`
- **THEN** the second insert fails with a unique violation

#### Scenario: The permid is an OCC permid
- **WHEN** an occurrence is inserted with a valid, registered `COL-…` permid
- **THEN** PostgreSQL rejects it with a check-constraint violation

#### Scenario: The winning identification is recorded
- **WHEN** the table's columns are listed
- **THEN** `winning_identification_id` references `identifications`

#### Scenario: The winning identification's reference is recorded
- **WHEN** the table's columns are listed
- **THEN** `winning_identification_reference_id` is NOT NULL and references `refs`

### Requirement: The derived occurrences are indexed by taxon and collection
The `occurrences` table SHALL have plain indexes on `taxon_permid` and `collection_id`. The table keeps no history, so there is no
head predicate to restrict them to.
It SHALL also have an index on `winning_identification_reference_id`, so that the version swing updates it by index as it does
the other foreign-key columns, and a second index on it restricted to the rows where it differs from `reference_id`, so that
the occurrences whose winner cites another reference than their root can be found by that reference.

#### Scenario: Lookups use an index
- **WHEN** the table's indexes are listed
- **THEN** one covers `taxon_permid` and one covers `collection_id`

#### Scenario: Winners citing another reference are indexed
- **WHEN** the table's indexes are listed
- **THEN** one covers `winning_identification_reference_id` for every row
- **AND** another covers it restricted to `reference_id <> winning_identification_reference_id`
