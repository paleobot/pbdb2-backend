## ADDED Requirements

### Requirement: Taxa authority includes

The `taxa` routes SHALL declare two link includes ("Named includes", `resource-routes`) on the
`authority` link:
- `authority` SHALL fill the link with the authority's record exactly as the authorities list returns
  it (`GET /api/v1/authorities?ids={permid}`), plus `href`. Its `reference` is a stub and it carries no
  `legacyIDs`;
- `authority.reference` SHALL add to the link the authority's `reference`, filled with the full
  reference record as `GET /api/v1/authorities?ids={permid}&include=reference` returns it. The link's
  other fields are unchanged.

With both, the link SHALL be the authority's record with its `reference` filled, whatever the order of
the names. A `null` `authority` SHALL stay `null`.

Both SHALL be in the single read's default include set and in no list's. Both SHALL be available in
CSV (`csv-output`).

The description of `authority.reference` SHALL say that the reference is where the name was published
only when the authority's `publishedInReference` is true, and that `authority` includes that field.

#### Scenario: A list is unchanged by default

- **WHEN** a client sends GET to the `taxa` list endpoint, with or without `ids`, and no `include`
- **THEN** each item's `authority` has exactly `permid`, `citation` and `href`
- **AND** no authority or reference record is read

#### Scenario: The authority is filled

- **WHEN** a taxon is read in a list with `include=authority`
- **THEN** its `authority`, without its `href`, equals the one item of
  `GET /api/v1/authorities?ids={permid}` for the authority's permid
- **AND** `authority.reference` has only `permid`, `title` and `href`
- **AND** `authority` has no `legacyIDs`

#### Scenario: Only the reference is added

- **WHEN** a taxon is read in a list with `include=authority.reference`
- **THEN** its `authority` has exactly `permid`, `citation`, `reference` and `href`
- **AND** `authority.reference` equals the `reference` of the one item of
  `GET /api/v1/authorities?ids={permid}&include=reference`

#### Scenario: Both, in either order

- **WHEN** a taxon is read in a list with `include=authority,authority.reference` and with
  `include=authority.reference,authority`
- **THEN** both responses have the same `data`
- **AND** its `authority`, without its `href`, equals the one item of
  `GET /api/v1/authorities?ids={permid}&include=reference`

#### Scenario: The single read includes both by default

- **WHEN** a client reads a single taxon with no `include`
- **THEN** its `authority` carries the authority's `year` and `publishedInReference`, and a `reference`
  with its `publicationType`

#### Scenario: A page's authorities are read once

- **WHEN** a page of taxa is read with `include=authority,authority.reference`
- **THEN** the distinct authorities the page cites are read in one read of the authorities' current
  heads, and the distinct references those cite in one read of the references'

#### Scenario: Occurrences do not read authorities

- **WHEN** an occurrence is read with `include=acceptedTaxon.containingTaxa`
- **THEN** its `acceptedTaxon` has no `authority`, and no authority record is read

## MODIFIED Requirements

### Requirement: Taxa resource representation

The system SHALL expose a `taxa` route group whose read representation carries
the taxon's `permid` and `name`, its `rank` and `nomenclaturalStatus` as text
values flattened from their dictionaries, its `authority` and `accepted` as
resolved link objects (`authority` filled or added to when the read's include set
names it, "Taxa authority includes"), and — per the containing-taxa rules below —
its `containingTaxa` chain. Field names SHALL be camelCase, matching every other
resource representation.

`nomenclaturalStatus` SHALL be null when the taxon has no nomenclatural status
recorded, which is the representation of a nomenclaturally valid name.
`authority` SHALL be null when the taxon has no authority recorded.

The representation SHALL NOT expose internal serial ids, the winning-opinion
foreign keys, `original_permid`, or `accepted_spelling_permid`.

#### Scenario: Single taxon read

- **WHEN** a client sends GET to the `taxa` path with a `permid` that exists
- **THEN** the system responds with HTTP 200 in the standard envelope
- **AND** `meta.type` is `taxon`
- **AND** `data` carries `permid`, `name`, `rank`, `nomenclaturalStatus`,
  `authority`, `accepted` and `containingTaxa`

#### Scenario: Taxon not found

- **WHEN** a client sends GET to the `taxa` path with a `permid` that has no row
- **THEN** the system responds with HTTP 404 in the standard error shape

#### Scenario: Internal columns are never exposed

- **WHEN** any taxon is returned, singly or in a list
- **THEN** its representation carries no internal serial id, no
  `winning_*_opinion_id`, no `original_permid` and no `accepted_spelling_permid`

### Requirement: The chain is always present on single reads and opt-in on lists

The `taxa` routes SHALL declare the include name `containingTaxa`, whose content is the
`containingTaxa` chain ("Named includes", `resource-routes`), beside `authority` and
`authority.reference` ("Taxa authority includes"). Its description SHALL call the
chain the taxon's classification, so the include is found under that word. `classification` is
not an include name: it is rejected as any unknown name is.

A single taxon read's default include set SHALL be `{ containingTaxa, authority,
authority.reference }`: it SHALL always carry its
`containingTaxa` chain, with no parameter required and none available to suppress it. The single
read SHALL accept `include=containingTaxa`, which changes nothing.

A taxa list read's default include set SHALL be empty: its items SHALL omit `containingTaxa` unless
the request's `include` names it. This SHALL apply to a multi-entity `ids` read, which
is a list and carries list semantics.

#### Scenario: List omits the chain by default

- **WHEN** a client sends GET to the `taxa` list endpoint with no `include` parameter
- **THEN** no list item carries a `containingTaxa` field

#### Scenario: List includes the chain on request

- **WHEN** a client sends GET to the `taxa` list endpoint with `include=containingTaxa`
- **THEN** every list item carries its `containingTaxa` chain

#### Scenario: The include is accepted alongside ids

- **WHEN** a client sends GET to the `taxa` list endpoint with both `ids` and
  `include=containingTaxa`
- **THEN** the system responds with HTTP 200
- **AND** each returned taxon carries its `containingTaxa` chain

#### Scenario: An unknown include name is rejected

- **WHEN** a client sends GET to a `taxa` read with `include` naming anything other than
  `containingTaxa`, `authority` and `authority.reference`
- **THEN** the system responds with HTTP 400 in the standard error shape

#### Scenario: The former name is rejected

- **WHEN** a client sends GET to a `taxa` read with `include=classification`
- **THEN** the system responds with HTTP 400 in the standard error shape
- **AND** the error names `classification` and lists `containingTaxa`, `authority` and
  `authority.reference`

#### Scenario: The single read always carries the chain

- **WHEN** a client reads a single taxon, with or without `include=containingTaxa`
- **THEN** `containingTaxa` is present
