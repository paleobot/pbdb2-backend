## MODIFIED Requirements

### Requirement: Schemas aggregate read representation

The `schemas` resource SHALL return its read representation as an aggregate that
composes the schema together with its nested characters and states, rather than
as a flat single-record payload. On read, the aggregate SHALL be assembled from
data persisted in PostgreSQL, following only current, non-removed versions at the
schema, character, and state levels. A read for a `permid` with no current,
non-removed schema head SHALL respond with HTTP 404. Write handling for the
nested characters and states remains out of scope.

The schema part of the aggregate SHALL be the same record the `schemas` list
returns for that schema under the same include set ("Named includes"; the single
read's default set is `{ primaryReference }`), and every character and state in it SHALL carry the
fields its payload source declares, including a state's `quantitative`
(`data-access`, "Schema aggregate tree read").

#### Scenario: Reading a schema returns its tree

- **WHEN** a client requests a single schema by its `permid` that has a current,
  non-removed head
- **THEN** `data` contains the schema together with its nested characters and
  states, drawn from PostgreSQL

#### Scenario: The schema part matches the list under the same include set

- **WHEN** a client reads a schema with `GET /api/v1/schemas/{permid}` and with
  `GET /api/v1/schemas?ids={permid}&include=primaryReference`
- **THEN** the single read's `data`, without `characters`, equals the list's one item

#### Scenario: Reading a missing schema

- **WHEN** a client requests a schema `permid` with no current, non-removed head
- **THEN** the system responds with HTTP 404 in the standard error shape

#### Scenario: A schema's states report quantitative

- **WHEN** a client reads a schema whose tree holds a state with
  `states.quantitative = true`
- **THEN** that state in `data` carries `quantitative: true`

### Requirement: Named includes

A read route that declares include names SHALL accept them through one `include` parameter. Include
names are domain nouns, each naming content that the read can add to its records; a route need not
declare any. A route that declares any SHALL accept an `include` query parameter whose value is a
comma-separated list of those names. Surrounding whitespace on each name SHALL be ignored, and so
SHALL empty entries and repeated names. `include` SHALL be accepted on the list and the multi-entity
`ids` read alike, and on the single read when the route declares names for it.

The system SHALL reject with HTTP 400 in the standard error shape:

- a name the route does not declare, naming the unknown name and listing the declared names;
- an `include` with no name in it (`include=`, `include=,`);
- `include` sent more than once, like any repeated parameter ("Strict query-param handling").

Each read SHALL have a **default include set**: the names whose content its records carry when no
`include` is sent. A list read's default set SHALL be empty. A single read's default set MAY name
some of the route's includes. A response SHALL carry the content of every name in its read's
default set together with every name the request sends. A requested name that is already in the
default set SHALL be accepted and SHALL NOT change the response. The shape of a record SHALL
therefore depend only on the resource and the union of the default set and the requested names, not
on whether it was read singly or in a list.

There SHALL be no name that requests every include, and no parameter that removes content from a
default set.

#### Scenario: A declared include is applied to a list

- **WHEN** a client sends `GET /api/v1/taxa?include=classification`
- **THEN** the system responds with HTTP 200
- **AND** every list item carries the content `classification` names

#### Scenario: Whitespace, empty entries and repeats are ignored

- **WHEN** a client sends `GET /api/v1/taxa?include=%20classification%20,,classification`
- **THEN** the system responds as for `include=classification`

#### Scenario: An unknown name is rejected

- **WHEN** a client sends `GET /api/v1/taxa?include=synonyms`
- **THEN** the system responds with HTTP 400 in the standard error shape
- **AND** the error names `synonyms` and lists `classification`

#### Scenario: An include with no name is rejected

- **WHEN** a client sends `GET /api/v1/taxa?include=` or `GET /api/v1/taxa?include=,`
- **THEN** the system responds with HTTP 400 in the standard error shape

#### Scenario: A repeated include is rejected

- **WHEN** a client sends `GET /api/v1/taxa?include=classification&include=classification`
- **THEN** the system responds with HTTP 400 in the standard error shape

#### Scenario: A name in the single read's default set changes nothing

- **WHEN** a client reads a single taxon with and without `include=classification`
- **THEN** both responses are HTTP 200 with the same `data`

#### Scenario: Single and list reads agree on a record's shape

- **WHEN** a client reads a taxon with `GET /api/v1/taxa/{permid}` and with
  `GET /api/v1/taxa?ids={permid}&include=classification`
- **THEN** the single read's `data` equals the list's one item

#### Scenario: A route with no includes rejects the parameter

- **WHEN** a client sends `include=primaryReference` to `GET /api/v1/references` or
  `GET /api/v1/references/{permid}`
- **THEN** the system responds with HTTP 400 naming `include` as unrecognized

#### Scenario: The schema tree is not an include

- **WHEN** a client sends `include=characters` to `GET /api/v1/schemas` or
  `GET /api/v1/schemas/{permid}`
- **THEN** the system responds with HTTP 400 in the standard error shape
- **AND** the error names `characters` and lists `additionalReferences` and `primaryReference`
