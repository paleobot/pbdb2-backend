## MODIFIED Requirements

### Requirement: Migrate secondary references into additional_collection_refs
The script SHALL read `secondary_refs` (`collection_no`, `reference_no`) and insert one `additional_collection_refs` row per surviving secondary reference, with `collection_id` set to the migrated collection and `authorizer_person_id`/`enterer_person_id` inherited from the parent collection. Secondary refs whose `reference_no` is orphaned SHALL be skipped and logged individually, without dropping the collection. A secondary ref whose `reference_no` resolves to the same `refs.id` as the collection's primary reference SHALL be skipped and counted, not inserted and not logged individually: Classic's `secondary_refs` lists most collections' primary there, and pbdb2 does not repeat it (`additional-refs-integrity`). The comparison SHALL be on the resolved `refs.id`. No `order` value is stored.

#### Scenario: Secondary ref inherits collection audit
- **WHEN** a `secondary_refs` row links `collection_no = 123` to a surviving `reference_no`
- **THEN** an `additional_collection_refs` row is created with the collection's `collection_id` and the collection's authorizer/enterer person ids

#### Scenario: Orphan secondary ref skipped without dropping collection
- **WHEN** a `secondary_refs.reference_no` has no surviving `refs` row
- **THEN** that secondary ref is skipped and logged, and the parent collection is still migrated

#### Scenario: Secondary ref citing the primary is skipped
- **WHEN** collection 123 has `reference_no = 500` and `secondary_refs` rows for 500 and 501, both surviving
- **THEN** one `additional_collection_refs` row is inserted, for the `refs.id` of 501
- **AND** the primary-repeat counter goes up by one and nothing is logged for the 500 row

#### Scenario: A collection whose only secondary ref is its primary
- **WHEN** collection 124's only `secondary_refs` row cites its own `reference_no`
- **THEN** the collection is inserted with its `reference_id` and no `additional_collection_refs` row

### Requirement: Insert within a transaction and report outcomes
The migration SHALL insert `collections` and `additional_collection_refs` within a transaction (rolling back on failure), reset the identity sequences afterward, and report counters for inserted collections, inserted secondary refs, and each skip/flag category (orphan primary ref, no toponym match, dropped altitude, orphan secondary ref, primary repeat). The primary-repeat count SHALL be printed on its own summary line, `Primary repeats skipped:`.

#### Scenario: Transactional insert with counters
- **WHEN** the migration completes successfully
- **THEN** all rows are committed in one transaction, identity sequences are reset, and a summary of inserted and skipped/flagged counts is printed, including `Primary repeats skipped:`

#### Scenario: Rollback on failure
- **WHEN** an insert fails mid-run
- **THEN** the transaction rolls back and no partial data remains

#### Scenario: A constraint failure at COMMIT rolls back
- **WHEN** the deferred additional-reference check (`additional-refs-integrity`) refuses a row when the transaction commits
- **THEN** the script reports the error, exits non-zero, and no `collections` or `additional_collection_refs` row remains
