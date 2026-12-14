## MODIFIED Requirements

### Requirement: Per-entity link filters

The system SHALL support link filters declared per resource on its list endpoint.
A link filter matches the links a resource's record carries, held in columns of
its row or of its child tables rather than in payload fields, against one permid
sent as the parameter's value. Its declaration SHALL name the permid prefix its
value must carry, and the parameter's querystring schema SHALL enforce that
prefix and the permid's form (`<PREFIX>-<digits>-<two digits>`). A value that fails
it SHALL be rejected with HTTP 400 in the standard error shape, naming the
parameter. The check digits SHALL NOT be verified: a well-formed permid that names
nothing SHALL yield an empty result with HTTP 200.

Link filters SHALL compose with field filters, with one another, with `ids` and with
pagination (logical AND), and SHALL appear in the API description with the other
parameters. A link-filter parameter present with an empty value SHALL be rejected
with HTTP 400. `occurrences` declares `collection`, `taxon`, `withinTaxon` and
`reference` (`occurrence-reads`); `collections`, `schemas` and `authorities` declare
`reference` ("The `reference` filter").

#### Scenario: A link filter is declared and described

- **WHEN** the description's `GET /api/v1/occurrences` operation is read
- **THEN** it lists `collection`, `taxon`, `withinTaxon` and `reference` as query parameters

#### Scenario: Wrong prefix

- **WHEN** a client sends a link filter whose value carries another prefix
- **THEN** the system responds with HTTP 400 naming the parameter

#### Scenario: Not a permid

- **WHEN** a client sends `?collection=123`
- **THEN** the system responds with HTTP 400 naming `collection`

#### Scenario: Empty value

- **WHEN** a client sends `?taxon=`
- **THEN** the system responds with HTTP 400

## ADDED Requirements

### Requirement: The `reference` filter

The `collections`, `schemas` and `authorities` lists SHALL accept a `reference` link
filter taking one `REF` permid. It SHALL select the records that cite that reference
in any of their reference fields:

- `collections` and `schemas`: the record's `primaryReference` is that reference, or
  one of its `additionalReferences` is;
- `authorities`: the record's `reference` is that reference.

The permid SHALL be matched against the reference's current head, whether or not
that head is removed. The filter SHALL follow the link-filter contract ("Per-entity
link filters"), SHALL apply to the JSON list, the multi-entity `ids` read, the CSV
list and the whole-result CSV export alike, and its description SHALL say which
fields it matches. A record SHALL appear at most once in a result however many of
its fields cite the reference.

#### Scenario: A collection is matched by its primary reference

- **WHEN** a client sends `GET /api/v1/collections?reference=<permid>`
- **THEN** every collection whose `primaryReference.permid` is that permid is reachable through the pages

#### Scenario: A collection is matched by an additional reference

- **WHEN** a client sends `GET /api/v1/collections?reference=<permid>`
- **THEN** every collection whose `additionalReferences` include that permid is reachable through the pages
- **AND** no returned collection cites the reference in neither field

#### Scenario: A schema is matched like a collection

- **WHEN** a client sends `GET /api/v1/schemas?reference=<permid>`
- **THEN** the schemas whose `primaryReference` or `additionalReferences` cite that permid are returned

#### Scenario: An authority is matched by its reference

- **WHEN** a client sends `GET /api/v1/authorities?reference=<permid>`
- **THEN** every returned authority's `reference.permid` is that permid
- **AND** every authority with that reference is reachable through the pages

#### Scenario: Wrong prefix

- **WHEN** a client sends `GET /api/v1/authorities?reference=COL-1-00`
- **THEN** the system responds with HTTP 400 naming `reference`

#### Scenario: A reference no record cites

- **WHEN** a client sends `GET /api/v1/collections?reference=<a REF permid no collection cites>`
- **THEN** the system responds with HTTP 200 and an empty `data` array

#### Scenario: The filter applies to CSV

- **WHEN** a client sends `GET /api/v1/collections?reference=<permid>` with `Accept: text/csv`
- **THEN** the CSV rows are exactly the collections the JSON list returns for that filter

#### Scenario: The filter composes with `ids`

- **WHEN** a client sends `reference` together with `ids`
- **THEN** only the named records that cite the reference are returned

#### Scenario: The filter is described

- **WHEN** the description's `GET /api/v1/collections`, `GET /api/v1/schemas` and `GET /api/v1/authorities` operations are read
- **THEN** each lists `reference` as a query parameter whose description names the fields it matches
