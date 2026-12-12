## ADDED Requirements

### Requirement: Occurrence includes

The occurrence list (including an `ids` read and a CSV list) and the single occurrence read SHALL
accept four include names ("Named includes", `resource-routes`):

- `collection`: `collection` is filled with the collection's record;
- `reference`: `reference`, the root identification's reference, is filled with the reference's
  record;
- `identification.reference`: the `reference` inside the embedded `identification`, the winning
  identification's reference, is filled with the reference's record;
- `acceptedTaxon.containingTaxa`: the accepted taxon's `containingTaxa` chain is added to the
  `acceptedTaxon` stub, which is otherwise unchanged.

Each filled link, and the added chain, SHALL be as described in "A filled link is its target's
list record, and a target include adds one field" (`reference-enrichment`). A link that is `null`
SHALL stay `null`. An `acceptedTaxon` whose permid has no taxa row gets no chain.

The default include set of the list and of the single read SHALL be empty: with no `include`, an
occurrence read is unchanged by this requirement.

There SHALL be no include for the identified taxon's chain. The chain of `identification.taxon` is
always the chain of `acceptedTaxon`, because every name in a taxon concept has its concept's
classification; the include's description SHALL say so.

The two reference includes SHALL be independent: one fills its link and leaves the other a stub.
When both are requested, the references they cite SHALL be read together in one read.

#### Scenario: Collection filled on request

- **WHEN** a client sends `GET /api/v1/occurrences?include=collection&limit=5`
- **THEN** each item's `collection` equals the item of `GET /api/v1/collections?ids={permid}` for
  that collection's permid, including its `occurrences: { count, href }`

#### Scenario: Collection stub by default

- **WHEN** a client reads a single occurrence with no `include`
- **THEN** its `collection` is `{ name, permid, href }`
- **AND** its `reference`, `identification.reference` and `acceptedTaxon` are stubs

#### Scenario: Only the winner's reference is filled

- **WHEN** an occurrence whose winning identification cites a different reference from its root
  identification is read with `include=identification.reference`
- **THEN** `identification.reference` carries the winner's reference's full record
- **AND** `reference` is the root's reference stub

#### Scenario: The accepted taxon with its chain

- **WHEN** an occurrence whose name resolved to a taxon is read with
  `include=acceptedTaxon.containingTaxa`
- **THEN** `acceptedTaxon` is its stub, `{ permid, name, href }`, with `containingTaxa` added
- **AND** that `containingTaxa` equals the one of the item of
  `GET /api/v1/taxa?ids={permid}&include=containingTaxa` for its permid
- **AND** every entry of its `containingTaxa` chain has an `href`
- **AND** `acceptedTaxon` carries no `rank`, `nomenclaturalStatus`, `authority` or `accepted`

#### Scenario: The identified taxon's chain is the accepted taxon's

- **WHEN** an occurrence identified under a name that is not the accepted one is read
- **THEN** `GET /api/v1/taxa/{identification.taxon.permid}` and
  `GET /api/v1/taxa/{acceptedTaxon.permid}` return the same `containingTaxa`

#### Scenario: An unresolved name

- **WHEN** an occurrence whose name did not resolve to a taxon is read with
  `include=acceptedTaxon.containingTaxa`
- **THEN** its `acceptedTaxon` is `null`

#### Scenario: Including the identified taxon is rejected

- **WHEN** a client sends `GET /api/v1/occurrences?include=identification.taxon.containingTaxa`
- **THEN** the system responds with HTTP 400 in the standard error shape
- **AND** the error lists the four declared names
