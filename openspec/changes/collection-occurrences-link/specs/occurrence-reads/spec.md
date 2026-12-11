## ADDED Requirements

### Requirement: A collection links to its occurrences

Every collection record the API returns SHALL carry an `occurrences` field whose
value is an object `{ count, href }`. This applies to the single read, each list
item, the `ids` read, and the stub read with no database.
- `href` SHALL be `<base>/api/v1/occurrences?collection=<permid>`, where `<base>` is
  the public base URL and `<permid>` is the collection's own permid, so following it
  lists exactly that collection's occurrences ("Occurrence filters on links").
- `count` SHALL be the number of occurrences that `href` lists, and `0` for a
  collection that no occurrence cites. The stub collection's `count` SHALL be `0`.

The `href` SHALL be composed by the API from the collection's permid. The counts
SHALL be read in one query per read: one for a single read, and one for each list
page, `ids` read or CSV batch, never one per collection. The field SHALL be present
whether or not the collection has occurrences. It SHALL come after every field of
the collection payload source, `legacyIDs` included.

The published `Collection` component SHALL describe `occurrences` as a read-only
object with a required integer `count`, a required string `href`, and no other
properties. `occurrences` SHALL NOT be a field of the collection payload source.
A collections CSV SHALL have an `occurrences.count` column after the source's
columns, and no column holding the `href`.

#### Scenario: A collection read carries the link and count

- **WHEN** a client reads a collection with `GET /api/v1/collections/{permid}`
- **THEN** `data.occurrences` is `{ count: N, href: "<base>/api/v1/occurrences?collection={permid}" }`, where N is the number of its occurrences
- **AND** `occurrences` is the last key of `data`

#### Scenario: Every list item carries its own link and count

- **WHEN** a client reads `GET /api/v1/collections` or `GET /api/v1/collections?ids=…`
- **THEN** each item's `occurrences.href` names that item's permid
- **AND** each item's `occurrences.count` is that item's number of occurrences

#### Scenario: One count query per page

- **WHEN** a client reads a page of collections
- **THEN** the counts for the whole page are read in one query

#### Scenario: Following the link lists the counted occurrences

- **WHEN** a client follows a collection's `occurrences.href`, paging to the end
- **THEN** the system responds with HTTP 200
- **AND** every returned occurrence's `collection.permid` is that collection's permid
- **AND** the number of occurrences returned is `occurrences.count`

#### Scenario: A collection with no occurrences

- **WHEN** a collection that no occurrence cites is read
- **THEN** it carries `occurrences: { count: 0, href }`
- **AND** following the `href` returns an empty first page

#### Scenario: The stub collection carries the link

- **WHEN** no database is configured and a collection is read
- **THEN** `data.occurrences` is `{ count: 0, href }`, with `href` naming the requested permid

#### Scenario: The link is published

- **WHEN** the OpenAPI document's `Collection` component is read
- **THEN** it has an `occurrences` property that is read-only, with a required integer `count` and a required `href`
- **AND** every collection response validates against it

#### Scenario: The CSV has the count, not the link

- **WHEN** collections are returned as CSV
- **THEN** the header ends with an `occurrences.count` column, holding each collection's count
- **AND** no column holds the `href`
