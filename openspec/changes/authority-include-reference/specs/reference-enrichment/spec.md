## MODIFIED Requirements

### Requirement: Authority reads embed their reference

A read of an `authorities` resource (single or list item) SHALL include a
`reference` field resolved from the `authorities.reference_id` foreign key. It is
declared in the authority payload source as
`link({ target: "references", label: "title" })` and resolved by the
`referencePermid` codec.

Authorities SHALL declare one include name, `reference` ("Named includes",
`resource-routes`). Its content is the full referenced record.

When `reference` is not in the read's include set, the value SHALL be the link
stub `{ title, permid, href }`:
- `title` is the referenced `refs` row's `reference->>'title'`, and the key is left
  out when that is NULL;
- `permid` is that row's `permid`;
- `href` is `<base>/api/v1/references/{permid}`, where `<base>` is the public base URL.

When `reference` is in the read's include set, the value SHALL be the referenced
reference's record exactly as `GET /api/v1/references/{permid}` returns it as
`data` (every field of the reference source's `out` variant that the record holds,
`legacyIDs` included), plus `href`. No field SHALL be renamed or left out. An
untitled reference SHALL have no `title` key, as its stub has none.

The single read's default include set SHALL be `{ reference }`: `GET
/api/v1/authorities/{permid}` SHALL return the full reference with no parameter,
and SHALL accept `include=reference`, which changes nothing. The list's default
include set SHALL be empty: list items, including those of an `ids` read, SHALL
carry the stub unless the request sends `include=reference`.

The references a list page cites SHALL be read together, in one read of the
references' current heads, so a page of up to the maximum page size SHALL have
every reference filled whatever the number of distinct references it cites. A
reference that is no longer a current head by the time it is read SHALL leave
that authority's stub in place.

When the referenced reference is soft-removed, `reference` SHALL be `null`, with
or without the include. Authorities SHALL declare no descriptor `links`.

#### Scenario: The list carries the stub by default

- **WHEN** the authorities list is read with no `include`
- **THEN** each item's `reference` is `{ title, permid, href }`
- **AND** `title` is the referenced row's `reference->>'title'`
- **AND** `permid` is the referenced lineage's `permid`
- **AND** `href` is `<base>/api/v1/references/{permid}`

#### Scenario: The list fills the reference on request

- **WHEN** the authorities list is read with `include=reference`
- **THEN** each item's `reference`, without its `href`, equals the `data` of
  `GET /api/v1/references/{permid}` for its `permid`
- **AND** it carries `href` as the stub does

#### Scenario: The single read fills the reference by default

- **WHEN** an authority with a live referenced `refs` row is read by `permid`, with
  or without `include=reference`
- **THEN** `data.reference` is the full reference record plus `href`
- **AND** both responses have the same `data`

#### Scenario: Single and list reads agree

- **WHEN** an authority is read with `GET /api/v1/authorities/{permid}` and with
  `GET /api/v1/authorities?ids={permid}&include=reference`
- **THEN** the single read's `data` equals the list's one item

#### Scenario: A page citing more than 100 references

- **WHEN** a list page of authorities citing more than 100 distinct references is
  read with `include=reference`
- **THEN** every item's `reference` is filled
- **AND** the references were read in one query

#### Scenario: Untitled reference

- **WHEN** an authority's referenced `refs` head has no `title`
- **THEN** its stub is `{ permid, href }`, and its filled reference has no `title`
  key

#### Scenario: Removed authority reference is suppressed

- **WHEN** an authority's referenced `refs` head is soft-removed
- **THEN** `data.reference` is `null`, with or without `include=reference`

### Requirement: Stub reads expose the enriched shape

The stubbed `authorities`, `collections`, and `schemas` responses SHALL include
the same reference fields (`reference`, or `primaryReference` +
`additionalReferences`) when no PostgreSQL connection is configured and reads
fall back to stub data, so the response shape is identical whether or not a
database is present. With no database there is nothing to fill a link from, so
an include such as `include=reference` SHALL be accepted and the stub's link
returned unfilled. The `authorities`, `collections` and `schemas` stubs SHALL be
payloads in their sources' shapes, carrying only fields their sources declare. The
schema single-read stub's character and state nodes SHALL likewise be in the
character and state sources' shapes.

#### Scenario: Stub authority carries a reference field

- **WHEN** authorities are read with no database configured
- **THEN** the stub `data` includes a `reference` object of the enriched shape
- **AND** it carries no field the authority source does not declare

#### Scenario: Stub collection and schema carry primary and additional references

- **WHEN** collections or schemas are read with no database configured
- **THEN** the stub `data` includes `primaryReference` and `additionalReferences`
  fields of the enriched shape

#### Scenario: Stub collection follows its source

- **WHEN** collections are read with no database configured
- **THEN** the stub `data` carries its country and state under
  `location.toponym.administrativeArea`, not as top-level `country` and `state`
- **AND** it carries no field the collection source does not declare

#### Scenario: Stub schema follows its source

- **WHEN** schemas are read with no database configured
- **THEN** the stub `data` carries no field the schema source does not declare,
  apart from the single read's `characters` tree
- **AND** its state node carries `quantitative`

#### Scenario: An include on a stub read leaves the stub link

- **WHEN** authorities are read with `include=reference` and no database configured
- **THEN** the system responds with HTTP 200
- **AND** the stub `data` carries its `reference` link unfilled
