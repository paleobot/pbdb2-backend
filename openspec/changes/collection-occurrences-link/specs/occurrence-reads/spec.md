## ADDED Requirements

### Requirement: A collection links to its occurrences

Every collection record the API returns SHALL carry an `occurrences` field whose
value is an object `{ href }`: on the single read, each list item, the `ids` read,
and the stub read with no database. `href` SHALL be `<base>/api/v1/occurrences?collection=<permid>`,
where `<base>` is the public base URL and `<permid>` is the collection's own permid,
so following it lists exactly that collection's occurrences ("Occurrence filters on
links").

The field SHALL be composed by the API from the collection's permid. It SHALL be
present whether or not the collection has occurrences, and reading it SHALL NOT
query the occurrences. It SHALL come after every field of the collection payload
source, `legacyIDs` included.

The published `Collection` component SHALL describe `occurrences` as a read-only
object with a required string `href` and no other properties. `occurrences` SHALL
NOT be a field of the collection payload source, so a collections CSV SHALL have
no column for it.

#### Scenario: A collection read carries the link

- **WHEN** a client reads a collection with `GET /api/v1/collections/{permid}`
- **THEN** `data.occurrences` is `{ href: "<base>/api/v1/occurrences?collection={permid}" }`
- **AND** `occurrences` is the last key of `data`

#### Scenario: Every list item carries its own link

- **WHEN** a client reads `GET /api/v1/collections` or `GET /api/v1/collections?ids=…`
- **THEN** each item's `occurrences.href` names that item's permid

#### Scenario: Following the link lists the collection's occurrences

- **WHEN** a client follows a collection's `occurrences.href`
- **THEN** the system responds with HTTP 200
- **AND** every returned occurrence's `collection.permid` is that collection's permid

#### Scenario: A collection with no occurrences

- **WHEN** a collection that no occurrence cites is read
- **THEN** it carries `occurrences.href` all the same
- **AND** following it returns an empty first page

#### Scenario: The stub collection carries the link

- **WHEN** no database is configured and a collection is read
- **THEN** `data.occurrences.href` names the requested permid

#### Scenario: The link is published

- **WHEN** the OpenAPI document's `Collection` component is read
- **THEN** it has an `occurrences` property that is read-only, with a required `href`
- **AND** every collection response validates against it

#### Scenario: No CSV column

- **WHEN** collections are returned as CSV
- **THEN** the header has no column whose name starts with `occurrences`
