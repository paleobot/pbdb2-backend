# api-description Specification

## Purpose

The API describes its own read operations in a served OpenAPI 3.1 document, generated from the route
schemas: the query parameters each GET accepts and the shape of each response, published from the
payload sources' `out` variants without storage detail. Created by `add-openapi-for-reads`.
## Requirements
### Requirement: The API serves an OpenAPI 3.1 description of its reads

The system SHALL serve an OpenAPI 3.1 document describing the API's GET operations at
`/api/v1/openapi.json`, and a human-readable viewer of that document at `/api/v1/docs`. The
document SHALL be generated from the route schemas the application registers, not written by hand,
so that it describes the routes that exist. It SHALL be a valid OpenAPI 3.1 document. Neither route
uses the response envelope (`api-foundation`). The viewer SHALL carry PBDB branding, not the
framework's: its title is the version node's name, and its favicon and top-bar logo are PBDB's,
served from files in the repository rather than fetched from another site.

#### Scenario: The document is served

- **WHEN** a client requests `/api/v1/openapi.json`
- **THEN** the system responds with HTTP 200 and a JSON body whose `openapi` is a 3.1 version
- **AND** the body validates as an OpenAPI 3.1 document

#### Scenario: The viewer is served

- **WHEN** a client requests `/api/v1/docs`
- **THEN** the system responds with an HTML page that renders the document

#### Scenario: The viewer carries PBDB branding

- **WHEN** a client requests `/api/v1/docs`
- **THEN** the page's title is `PBDB2 API`
- **AND** its icon links point to the PBDB favicon, which the system serves, and not to the
  framework's default favicons
- **AND** the viewer's script replaces the top-bar logo with the PBDB emblem

### Requirement: Every documented operation states its parameters and its response

Every GET operation in the document SHALL list each query parameter the route accepts, with its type,
bounds and, for a parameter whose field declares an inline `enum`, its legal values in order. Rules
that span parameters or that the route enforces in code SHALL be stated in the parameter's
`description`: `ids` cannot be combined with `limit` or `cursor`; `ids` holds at most 100 distinct
permids; a `cursor` is opaque and is obtained from `links.next` / `links.prev`. An `include` parameter
(`resource-routes`, "Named includes") SHALL be documented as an array whose items enumerate the
route's include names, serialized `style: form` with `explode: false` (one comma-separated value),
and its description SHALL name what each include adds and which names are in the read's default
include set. A field filter's
description SHALL state how it matches (equality, the whole value, words contained, family names, a
year or range) and what it ignores (case, accents, runs of whitespace, a DOI prefix); the
`publicationYear` description SHALL state that both years of a range are included and the earlier
comes first. The description of a `references` filter on a field that only some publication types
allow SHALL name those types, computed from the reference source's `PUBLICATION_TYPES` (a type
allows a field when its `fields` list names it or it is unrestricted). Each operation
SHALL describe its HTTP 200 response as the envelope with its `data` schema, under
`application/json`. An operation that offers CSV (`csv-output`) SHALL also describe a `text/csv`
200 response as a string, and SHALL state that a request with no `limit` returns the whole result.
An operation that offers RIS (`ris-output`), list or single read, SHALL also describe an
`application/x-research-info-systems` 200 response as a string whose description says the format is
RIS for reference managers; on a list it SHALL state that a request with no `limit` returns the
whole result.

#### Scenario: A list's filters are discoverable

- **WHEN** the document's `GET /api/v1/references` operation is read
- **THEN** it lists `ids`, `limit`, `cursor`, `publicationType`, `doi`, `title`, `authors`,
  `firstAuthor`, `publicationYear`, `journalTitle`, `seriesTitle`, `bookTitle`, `publisher`,
  `publicationCity` and `bookType`
- **AND** `limit` is an integer with minimum 1 and maximum 1000
- **AND** `publicationType` lists the reference source's publication types in enum order

#### Scenario: A filter's match rule is documented

- **WHEN** the document's `GET /api/v1/references` operation is read
- **THEN** `publicationYear` is a string with the pattern `^\d{4}(-\d{4})?$`
- **AND** its description says both years of a range are included
- **AND** the `authors` description says the names are comma-separated and all must be present
- **AND** the `journalTitle` description says the whole value must match

#### Scenario: A type-specific filter names the types that allow its field

- **WHEN** the document's `GET /api/v1/references` operation is read
- **THEN** the `journalTitle` description names `journal article` and `other`
- **AND** the `publisher` description names `standalone book`, `edited collection`,
  `article in edited collection`, `serial monograph` and `other`
- **AND** no shared-field filter's description names publication types

#### Scenario: bookType is documented without an enum

- **WHEN** the document's `GET /api/v1/references` operation is read
- **THEN** `bookType` is a string with no `enum`

#### Scenario: An include is discoverable

- **WHEN** the document's `GET /api/v1/taxa` operation is read
- **THEN** it lists `include` as an array whose items enumerate exactly `containingTaxa` and
  `authority`
- **AND** its description says when the authority's reference is where the name was published
- **AND** the parameter has `style: form` and `explode: false`
- **AND** it does not list `includeContainingTaxa`

#### Scenario: A single read documents its include

- **WHEN** the document's `GET /api/v1/taxa/{permid}` operation is read
- **THEN** it lists `include` with the item enum `containingTaxa`, `authority`
- **AND** its description says both are in the single read's default include set

#### Scenario: Authorities document the reference include

- **WHEN** the document's `GET /api/v1/authorities` and `GET /api/v1/authorities/{permid}`
  operations are read
- **THEN** each lists `include` with the item enum `reference`, `legacyIDs`
- **AND** only the single read's description says `reference` is in its default include set

#### Scenario: Collections and schemas document the reference includes

- **WHEN** the document's `GET /api/v1/collections`, `GET /api/v1/collections/{permid}`,
  `GET /api/v1/schemas` and `GET /api/v1/schemas/{permid}` operations are read
- **THEN** each lists `include` with the item enum `primaryReference`, `additionalReferences`,
  `legacyIDs`
- **AND** only the single reads' descriptions say `primaryReference` is in their default include
  set

#### Scenario: Occurrences document their includes

- **WHEN** the document's `GET /api/v1/occurrences` and `GET /api/v1/occurrences/{permid}`
  operations are read
- **THEN** each lists `include` with the item enum `collection`, `reference`,
  `identification.reference`, `acceptedTaxon.containingTaxa`, `legacyIDs`
- **AND** neither description names a default include set

#### Scenario: A CSV list documents both formats

- **WHEN** the document's `GET /api/v1/collections` operation is read
- **THEN** its 200 response has `application/json` and `text/csv` content

#### Scenario: The references list documents three formats

- **WHEN** the document's `GET /api/v1/references` operation is read
- **THEN** its 200 response has `application/json`, `text/csv` and `application/x-research-info-systems` content

#### Scenario: The reference single read documents RIS

- **WHEN** the document's `GET /api/v1/references/{permid}` operation is read
- **THEN** its 200 response has `application/json` and `application/x-research-info-systems` content
- **AND** it has no `text/csv` content

#### Scenario: A read with no CSV documents JSON only

- **WHEN** the document's `GET /api/v1/schemas` operation is read
- **THEN** its 200 response has no `text/csv` content

#### Scenario: Only references document RIS

- **WHEN** the document's `GET /api/v1/authorities` and `GET /api/v1/collections/{permid}` operations are read
- **THEN** neither 200 response has `application/x-research-info-systems` content

#### Scenario: legacyIDs is documented as opt-in everywhere

- **WHEN** the document's list and single-read operations for references, authorities, collections,
  schemas, occurrences and an occurrence's identifications are read
- **THEN** each lists `legacyIDs` among its `include` names, and none says it is in the default
  include set
- **AND** its description says the permid already holds a migrated record's Classic number

### Requirement: The document covers exactly the operations a client can rely on

The document SHALL contain every GET operation that the discovery documents reach,
including the routes nested under a resource (an occurrence's identifications,
reached through each embedded identification's `href`), and SHALL NOT contain an
operation whose response is not real data. The stub write routes, the read-only
`taxa` and `occurrences` groups' 405 write routes, every `specimens` route (stub
reads), and the description's own routes SHALL be hidden from it. A hidden route
still answers as before.

#### Scenario: Coverage matches discovery

- **WHEN** the GET paths reachable from `/api/v1` discovery are compared with the document's paths
- **THEN** each reachable path has a GET operation in the document, single reads included

#### Scenario: Nested reads are documented

- **WHEN** the document is read
- **THEN** it has GET operations for `/api/v1/occurrences/{permid}/identifications`
  and `/api/v1/occurrences/{permid}/identifications/{identificationPermid}`

#### Scenario: Stubs and write verbs are absent

- **WHEN** the document is read
- **THEN** it contains no POST, PUT, PATCH or DELETE operation and no `specimens` path

### Requirement: The published schemas describe the contract, not storage

The component schemas in the document SHALL be derived from the payload sources' `out` variants,
transformed for publication:
- the storage annotations `x-storage`, `x-enumFrom`, `codec` and `x-variant`, and `$schema` and
  `$id`, SHALL be removed;
- a property carrying `x-enumFrom` SHALL be published as a string whose `description` names its
  vocabulary in words and says curators may add values; its values SHALL NOT be listed;
- each `x-link` node SHALL be replaced by a reference to a generated component named for its target
  (`ReferenceLink`, `AuthorityLink`, `TaxonLink`), keeping `null` where `out` allows it; the
  component SHALL describe the link's fields and name its target's URL pattern. Two link
  declarations naming the same target with different labels SHALL make generation fail. When an
  include fills links into a target (`reference` on authorities fills `ReferenceLink`, `collection` on
  occurrences fills `CollectionLink`, `authority` on taxa fills `AuthorityLink`), that target's link component SHALL also carry every property
  of the target's published component as optional, except a field that only one of the target's own
  includes adds (`legacyIDs`, `citedBy`), with its `required` list unchanged, so that one
  component describes the link with and without the include; its description SHALL say the extra
  fields appear only when the link is included. When an include only adds a target include's field
  to links into a target (`acceptedTaxon.containingTaxa` adds `containingTaxa` to `TaxonLink`), the
  link component SHALL carry that field alone as optional, and its description SHALL say how it is
  added. A link component for a target no include fills or adds to SHALL carry only the link's fields;
- the schema tree's nodes (`Character`, `State`) and the taxon containing chain
  (`ContainingTaxon`) SHALL be named, recursive components;
- no `x-` keyword SHALL remain in the document.

Descriptions SHALL NOT name tables or columns.

#### Scenario: A link is a named type

- **WHEN** the published `Collection` schema is read
- **THEN** `primaryReference` is a `ReferenceLink` or `null`, and `additionalReferences` is an array
  of `ReferenceLink`

#### Scenario: Storage does not leak

- **WHEN** the document is searched
- **THEN** it contains no `x-storage`, `x-enumFrom`, `x-link` or `codec` key, no `dictionaries.`
  qualified name, and no child-table name such as `additional_collection_refs`

#### Scenario: A dictionary field is named, not enumerated

- **WHEN** the published `Collection` schema's `lithofacies` items' `lithology` is read
- **THEN** it is a string with a description naming its vocabulary, and it has no `enum`

#### Scenario: A filled link's component carries the target's fields

- **WHEN** the published `ReferenceLink` component is read
- **THEN** it has `permid`, `title`, `publicationType`, `authors`, `publicationYear` and `doi` among
  its properties, and neither `legacyIDs` nor `citedBy`
- **AND** its `required` list is the same as without the include

#### Scenario: A collection link carries its target's fields; a taxon link only the added chain

- **WHEN** the published `CollectionLink` and `TaxonLink` components are read
- **THEN** `CollectionLink` has `permid`, `name`, `href`, `location`, `primaryReference` and
  `occurrences` among its properties
- **AND** `TaxonLink`'s properties are exactly `permid`, `name`, `href` and `containingTaxa`
- **AND** each `required` list is the same as without the includes

#### Scenario: An authority link carries the authority's fields

- **WHEN** the published `AuthorityLink` component is read
- **THEN** it has `permid`, `citation`, `href`, `descriptors`, `year`, `publishedInReference` and
  `reference` among its properties, and no `legacyIDs`
- **AND** its `reference` is a `ReferenceLink` or `null`
- **AND** its `required` list is the same as without the include

#### Scenario: An opt-in field says when it appears

- **WHEN** the `legacyIDs` property of a published component that has one is read
- **THEN** it is not required, and its description says it is present only with `include=legacyIDs`

### Requirement: Responses conform to the published schemas without being reshaped

Every documented GET response SHALL validate against the schema the document publishes for it.
Tests SHALL validate real responses against the **published** schemas (after the publication
transform), for every documented resource, single reads and lists. The response schema SHALL NOT
alter the body: responses SHALL be serialized as the handler built them, so that a field missing
from a schema can never be dropped, coerced or blanked in a response.

#### Scenario: Real responses validate

- **WHEN** a single read and a list of each documented resource are validated against the published
  schemas
- **THEN** every response is valid

#### Scenario: An undeclared field is not dropped

- **WHEN** a handler's result carries a field its response schema does not declare
- **THEN** the field is present in the response body as the handler built it
