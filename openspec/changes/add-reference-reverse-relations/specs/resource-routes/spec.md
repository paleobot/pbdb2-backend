## ADDED Requirements

### Requirement: A reference's `citedBy` include

The `references` routes SHALL declare an include named `citedBy`. It SHALL add one field,
`citedBy`, after every field of the reference payload source, `legacyIDs` included. `citedBy` SHALL
be an object with four fields, `authorities`, `collections`, `occurrences` and `schemas`, in that
order, each an object `{ count, href }`:

- `href` SHALL be `<base>/api/v1/<group>?reference=<permid>`, where `<base>` is the public base URL,
  `<group>` the field's name and `<permid>` the reference's own permid, so following it lists
  exactly the records the `reference` filter selects ("The `reference` filter", and
  "Occurrence filters on links" in `occurrence-reads`);
- `count` SHALL be the number of records that `href` lists, and `0` when none does.

`citedBy` SHALL be in the single read's default include set and in no other read's: the list and the
`ids` read carry it only when `include=citedBy` is sent. A reference filled into another resource's
record by an include SHALL NOT carry it. The stub reads with no database SHALL carry it, every
`count` `0`, wherever the include set has it. When `citedBy` is in a read's include set its counts
SHALL be read in at most one query per relation for the whole read, never one per reference; when
it is not, no count query SHALL run.

The published `Reference` component SHALL describe `citedBy` as read-only and not required, with
its four fields required, each with a required integer `count`, a required string `href` and no
other properties. `citedBy` SHALL NOT be a field of the reference payload source. The include
SHALL be served in CSV: with `include=citedBy`, a references CSV SHALL end with the columns
`citedBy.authorities.count`, `citedBy.collections.count`, `citedBy.occurrences.count` and
`citedBy.schemas.count`, and without it SHALL have none of them; no column SHALL hold an `href`.
RIS output SHALL be unchanged, and the single read's default set SHALL NOT make a RIS single read
fail.

#### Scenario: A single read carries citedBy by default

- **WHEN** a client reads `GET /api/v1/references/{permid}`
- **THEN** `data.citedBy` has `authorities`, `collections`, `occurrences` and `schemas`, in that order, each `{ count, href }`
- **AND** `citedBy` is the last key of `data`
- **AND** `data.citedBy.occurrences.href` is `<base>/api/v1/occurrences?reference={permid}`

#### Scenario: A list carries it only when asked

- **WHEN** a client reads `GET /api/v1/references`
- **THEN** no item has `citedBy`, and no count query runs
- **AND** with `include=citedBy` every item has it, its `href`s naming that item's permid

#### Scenario: Each count is the length of its list

- **WHEN** a client follows any of a reference's four `citedBy` `href`s, paging to the end
- **THEN** the number of records returned is that relation's `count`

#### Scenario: An occurrence counts once for its reference

- **WHEN** an occurrence's root identification and winning identification both cite a reference
- **THEN** the occurrence adds 1 to that reference's `citedBy.occurrences.count`

#### Scenario: A reference nothing cites

- **WHEN** a reference that no authority, collection, occurrence or schema cites is read
- **THEN** each of its four relations has `count: 0`, and following each `href` returns an empty first page

#### Scenario: Counts are read per read, not per reference

- **WHEN** a client reads a page of references with `include=citedBy`
- **THEN** at most four count queries run for the whole page

#### Scenario: A filled reference does not carry it

- **WHEN** a client reads authorities with `include=reference`
- **THEN** no filled `reference` has `citedBy`

#### Scenario: The stub single read carries it

- **WHEN** no database is configured and a reference is read singly
- **THEN** `data.citedBy` has the four relations, each `{ count: 0, href }`, the `href`s naming the requested permid

#### Scenario: It is published

- **WHEN** the OpenAPI document's `Reference` component is read
- **THEN** it has a read-only `citedBy` property, not required, whose four properties each have a required integer `count` and a required `href`
- **AND** every reference response validates against it

#### Scenario: CSV columns only with the include

- **WHEN** references are returned as CSV with `include=citedBy`
- **THEN** the header ends with `citedBy.authorities.count`, `citedBy.collections.count`, `citedBy.occurrences.count`, `citedBy.schemas.count`
- **AND** without the include the header has none of them, and no column holds an `href`

#### Scenario: RIS is unchanged

- **WHEN** a reference is returned as RIS, singly or in a list
- **THEN** the system responds with HTTP 200 and no tag carries a count or an `href`
