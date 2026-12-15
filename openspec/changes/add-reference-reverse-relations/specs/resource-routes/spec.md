## ADDED Requirements

### Requirement: A reference links to the records that cite it

Every reference record the API returns SHALL carry four fields, `authorities`, `collections`,
`occurrences` and `schemas`, in that order, after every field of the reference payload source,
`legacyIDs` included. Each SHALL be an object `{ count, href }`:

- `href` SHALL be `<base>/api/v1/<group>?reference=<permid>`, where `<base>` is the public base URL,
  `<group>` the field's name and `<permid>` the reference's own permid, so following it lists
  exactly the records the `reference` filter selects ("The `reference` filter", and
  "Occurrence filters on links" in `occurrence-reads`);
- `count` SHALL be the number of records that `href` lists, and `0` when none does.

This SHALL apply to the single read, each list item, the `ids` read, the stub read with no database
(every `count` `0`), and every reference filled into another resource's record by an include. The
counts SHALL be read in a fixed number of queries per read (at most one per field), never one per
reference.

The published `Reference` component SHALL describe each of the four fields as read-only, with a
required integer `count`, a required string `href` and no other properties, and SHALL NOT require
the fields themselves. The published `ReferenceLink` component SHALL describe them as optional, as
it does every `Reference` field. They SHALL NOT be fields of the reference payload source. A
references CSV SHALL end with the columns `authorities.count`, `collections.count`,
`occurrences.count` and `schemas.count`, and SHALL have no column holding an `href`. RIS output
SHALL be unchanged.

#### Scenario: A reference read carries the four links and counts

- **WHEN** a client reads `GET /api/v1/references/{permid}`
- **THEN** `data.authorities`, `data.collections`, `data.occurrences` and `data.schemas` are each `{ count, href }`
- **AND** they are the last four keys of `data`, in that order
- **AND** `data.occurrences.href` is `<base>/api/v1/occurrences?reference={permid}`

#### Scenario: Each count is the length of its list

- **WHEN** a client follows any of a reference's four `href`s, paging to the end
- **THEN** the number of records returned is that field's `count`

#### Scenario: An occurrence counts once for its reference

- **WHEN** an occurrence's root identification and winning identification both cite a reference
- **THEN** the occurrence adds 1 to that reference's `occurrences.count`

#### Scenario: A reference nothing cites

- **WHEN** a reference that no authority, collection, occurrence or schema cites is read
- **THEN** each of its four fields has `count: 0`, and following each `href` returns an empty first page

#### Scenario: Every list item carries its own counts

- **WHEN** a client reads `GET /api/v1/references` or `GET /api/v1/references?ids=…`
- **THEN** each item's four `href`s name that item's permid, and each `count` is that item's

#### Scenario: Counts are read per read, not per reference

- **WHEN** a client reads a page of references
- **THEN** at most four count queries run for the whole page

#### Scenario: A filled reference carries them too

- **WHEN** a client reads authorities with `include=reference`
- **THEN** each filled `reference` carries the four fields, equal to the reference's own list item

#### Scenario: The stub reference carries the links

- **WHEN** no database is configured and a reference is read
- **THEN** each of the four fields is `{ count: 0, href }`, with `href` naming the requested permid

#### Scenario: The links are published

- **WHEN** the OpenAPI document's `Reference` component is read
- **THEN** it has the four properties, each read-only with a required integer `count` and a required `href`, none of them required
- **AND** every reference response validates against it

#### Scenario: The CSV has the counts, not the links

- **WHEN** references are returned as CSV
- **THEN** the header ends with `authorities.count`, `collections.count`, `occurrences.count`, `schemas.count`
- **AND** no column holds an `href`

#### Scenario: RIS is unchanged

- **WHEN** references are returned as RIS
- **THEN** no tag carries a count or an `href` of the four fields
