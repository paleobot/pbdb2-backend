## ADDED Requirements

### Requirement: The `legacyIDs` include

The API SHALL declare an include named `legacyIDs` on the `references`, `authorities`,
`collections`, `schemas` and `occurrences` routes, and on the nested identification routes of an
occurrence. It SHALL add one field, `legacyIDs`: the record's identifiers in the systems it was migrated from, as its payload
source declares them. `taxa` has no such field and SHALL NOT declare the include.

`legacyIDs` SHALL be in no read's default include set, single reads included. A record SHALL carry
the field only when the request names it and the record has legacy IDs; a record with none SHALL have
no `legacyIDs` key, with or without the include. When present the field SHALL be in the position its
payload source declares.

On a schema single read the include SHALL apply to the schema and to every character and state in its
tree. A record filled into another by an include SHALL NOT carry `legacyIDs`.

The include SHALL be served in CSV, where the `legacyIDs` columns SHALL appear only with it. RIS
SHALL NOT export the field: a RIS list that names the include SHALL be refused with HTTP 400, like
any include in RIS, and a RIS single read SHALL be unchanged by it. Its description SHALL say that a migrated record's permid already
holds its Classic number, and name what it does not hold.

#### Scenario: Absent by default

- **WHEN** a client reads a reference, authority, collection, schema or occurrence that has legacy
  IDs, singly, in a list or by `ids`, with no `include`
- **THEN** no record has a `legacyIDs` key

#### Scenario: Present when asked for

- **WHEN** a client reads a reference migrated from PBot with `include=legacyIDs`, singly and in a
  list
- **THEN** the record carries `legacyIDs: { pbotID }` with its stored value, after every other field
  its source declares

#### Scenario: A record with no legacy IDs

- **WHEN** a record that was not migrated is read with `include=legacyIDs`
- **THEN** the system responds with HTTP 200 and the record has no `legacyIDs` key

#### Scenario: A schema's tree

- **WHEN** a client reads `GET /api/v1/schemas/{permid}?include=legacyIDs`
- **THEN** the schema, and each character and state in its tree that has legacy IDs, carries
  `legacyIDs`
- **AND** without the include none of them does

#### Scenario: A filled record does not carry it

- **WHEN** a client reads authorities with `include=reference,legacyIDs`
- **THEN** each authority that has `legacyIDs` carries it, and no filled `reference` does

#### Scenario: CSV columns only with the include

- **WHEN** references are returned as CSV with `include=legacyIDs`
- **THEN** the header has `legacyIDs.oldpbdbID` and `legacyIDs.pbotID`
- **AND** without the include the header has no column beginning `legacyIDs.`

#### Scenario: RIS does not export it

- **WHEN** a client requests the references list as RIS with `include=legacyIDs`
- **THEN** the system responds with HTTP 400 naming `include=legacyIDs`
- **AND** a single reference as RIS is the same with and without the include

#### Scenario: Taxa do not declare it

- **WHEN** a client sends `GET /api/v1/taxa?include=legacyIDs`
- **THEN** the system responds with HTTP 400 naming `legacyIDs` and listing `containingTaxa`

## MODIFIED Requirements

### Requirement: Named includes

A read route that declares include names SHALL accept them through one `include` parameter. Each
include name SHALL be the name of the field it adds to its records or fills in: a link include is
named after its link's field, and an include that adds a field is named after that field. A dotted
name is a path, read step by step: a step naming an object embedded in the record walks into it
(`identification.reference` fills the `reference` link inside `identification`); a name that ends
at a link fills that link with its target's record; and a name that continues past a link names an
include of the target, and adds only that include's field to the link, which otherwise stays a stub
(`acceptedTaxon.containingTaxa` adds `containingTaxa` to the `acceptedTaxon` stub). A name thus adds
exactly the field its last step names. A route need not declare any. A route that declares any SHALL accept an `include` query parameter whose value is a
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

- **WHEN** a client sends `GET /api/v1/taxa?include=containingTaxa`
- **THEN** the system responds with HTTP 200
- **AND** every list item carries the content `containingTaxa` names

#### Scenario: An include is named after its field

- **WHEN** a client sends `GET /api/v1/taxa?include=containingTaxa`
- **THEN** every list item carries a field named `containingTaxa`
- **AND** for each include any route declares, the records it fills or extends carry a field of
  the include's name

#### Scenario: A dotted name is a path to what it fills

- **WHEN** a client sends `GET /api/v1/occurrences?include=identification.reference,acceptedTaxon.containingTaxa`
- **THEN** each item's `identification.reference` is filled, and its top-level `reference` is a stub
- **AND** each item's `acceptedTaxon` that is not `null` is its stub with `containingTaxa` added

#### Scenario: Whitespace, empty entries and repeats are ignored

- **WHEN** a client sends `GET /api/v1/taxa?include=%20containingTaxa%20,,containingTaxa`
- **THEN** the system responds as for `include=containingTaxa`

#### Scenario: An unknown name is rejected

- **WHEN** a client sends `GET /api/v1/taxa?include=synonyms`
- **THEN** the system responds with HTTP 400 in the standard error shape
- **AND** the error names `synonyms` and lists `containingTaxa`

#### Scenario: An include with no name is rejected

- **WHEN** a client sends `GET /api/v1/taxa?include=` or `GET /api/v1/taxa?include=,`
- **THEN** the system responds with HTTP 400 in the standard error shape

#### Scenario: A repeated include is rejected

- **WHEN** a client sends `GET /api/v1/taxa?include=containingTaxa&include=containingTaxa`
- **THEN** the system responds with HTTP 400 in the standard error shape

#### Scenario: A name in the single read's default set changes nothing

- **WHEN** a client reads a single taxon with and without `include=containingTaxa`
- **THEN** both responses are HTTP 200 with the same `data`

#### Scenario: Single and list reads agree on a record's shape

- **WHEN** a client reads a taxon with `GET /api/v1/taxa/{permid}` and with
  `GET /api/v1/taxa?ids={permid}&include=containingTaxa`
- **THEN** the single read's `data` equals the list's one item

#### Scenario: A route with no includes rejects the parameter

- **WHEN** a client sends `include=primaryReference` to `GET /api/v1/specimens` or
  `GET /api/v1/specimens/{permid}`
- **THEN** the system responds with HTTP 400 naming `include` as unrecognized

#### Scenario: The schema tree is not an include

- **WHEN** a client sends `include=characters` to `GET /api/v1/schemas` or
  `GET /api/v1/schemas/{permid}`
- **THEN** the system responds with HTTP 400 in the standard error shape
- **AND** the error names `characters` and lists `additionalReferences`, `primaryReference` and
  `legacyIDs`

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
(`data-access`, "Schema aggregate tree read"), except `legacyIDs`, which the schema, characters and
states SHALL carry only with `include=legacyIDs` ("The `legacyIDs` include").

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
