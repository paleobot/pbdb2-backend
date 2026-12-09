## MODIFIED Requirements

### Requirement: The chain is always present on single reads and opt-in on lists

The `taxa` routes SHALL declare one include name, `classification`, whose content is the
`containingTaxa` chain ("Named includes", `resource-routes`).

A single taxon read's default include set SHALL be `{ classification }`: it SHALL always carry its
`containingTaxa` chain, with no parameter required and none available to suppress it. The single
read SHALL accept `include=classification`, which changes nothing.

A taxa list read's default include set SHALL be empty: its items SHALL omit `containingTaxa` unless
the request carries `include=classification`. This SHALL apply to a multi-entity `ids` read, which
is a list and carries list semantics.

#### Scenario: List omits the chain by default

- **WHEN** a client sends GET to the `taxa` list endpoint with no `include` parameter
- **THEN** no list item carries a `containingTaxa` field

#### Scenario: List includes the chain on request

- **WHEN** a client sends GET to the `taxa` list endpoint with `include=classification`
- **THEN** every list item carries its `containingTaxa` chain

#### Scenario: The include is accepted alongside ids

- **WHEN** a client sends GET to the `taxa` list endpoint with both `ids` and
  `include=classification`
- **THEN** the system responds with HTTP 200
- **AND** each returned taxon carries its `containingTaxa` chain

#### Scenario: An unknown include name is rejected

- **WHEN** a client sends GET to a `taxa` read with `include` naming anything other than
  `classification`
- **THEN** the system responds with HTTP 400 in the standard error shape

#### Scenario: The single read always carries the chain

- **WHEN** a client reads a single taxon, with or without `include=classification`
- **THEN** `containingTaxa` is present
