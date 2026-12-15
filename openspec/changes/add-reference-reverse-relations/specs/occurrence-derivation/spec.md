## ADDED Requirements

### Requirement: The cache records the winning identification's reference
Deriving occurrences SHALL give each occurrence `winning_identification_reference_id`, equal to the
`reference_id` of its winning identification, and rebuilding SHALL write it, update it, and count a
change in it as a change like any other derived value. `reference_id` SHALL remain the root
identification's reference.

#### Scenario: A reidentification from another reference wins
- **WHEN** an occurrence recorded in reference A is reidentified in a later reference B, and occurrences are rebuilt
- **THEN** its `reference_id` is A's head id and its `winning_identification_reference_id` is B's

#### Scenario: The root wins
- **WHEN** an occurrence has only its root identification
- **THEN** `winning_identification_reference_id` equals `reference_id`

#### Scenario: A new winner updates the column
- **WHEN** a further identification citing reference C becomes the winner, and occurrences are rebuilt
- **THEN** the occurrence's `winning_identification_reference_id` is C's head id, and the rebuild counts the row as changed

#### Scenario: A reference's new version keeps the column on its head
- **WHEN** a new version of the winning identification's reference is created
- **THEN** `winning_identification_reference_id` names the new head, as `reference_id` would
