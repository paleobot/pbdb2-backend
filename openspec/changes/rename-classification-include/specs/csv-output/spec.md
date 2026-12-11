## MODIFIED Requirements

### Requirement: Only includes that flatten are available in CSV

Each include SHALL state whether its content fits the column model. A CSV list request whose include set holds an include that does not SHALL be rejected with HTTP 400 in the standard error shape, naming `include` and that name, before any record is read. An include that does fit SHALL be applied, and its columns SHALL follow "Complex fields are flattened by rule". `reference` on authorities, and `primaryReference` and `additionalReferences` on collections, fit. `containingTaxa` on taxa does not, because the chain is a recursive object, not an array.

#### Scenario: Containing taxa

- **WHEN** a client sends `GET /api/v1/taxa?include=containingTaxa` with `Accept: text/csv`
- **THEN** the system responds with HTTP 400 naming `include=containingTaxa`

#### Scenario: Reference

- **WHEN** a client sends `GET /api/v1/authorities?include=reference&limit=5` with `Accept: text/csv`
- **THEN** the system responds with HTTP 200 and a CSV whose header has the reference's columns

#### Scenario: Primary reference

- **WHEN** a client sends `GET /api/v1/collections?include=primaryReference&limit=5` with `Accept: text/csv`
- **THEN** the system responds with HTTP 200 and a CSV whose header has the reference's columns under `primaryReference.`

#### Scenario: Additional references

- **WHEN** a client sends `GET /api/v1/collections?include=primaryReference,additionalReferences&limit=5` with `Accept: text/csv`
- **THEN** the system responds with HTTP 200 and a CSV whose header has the reference's columns under `primaryReference.` and under `additionalReferences.`

