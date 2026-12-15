## MODIFIED Requirements

### Requirement: Occurrence filters on links

The `occurrences` list SHALL accept these filters, each taking one permid:

- `collection`: the occurrences whose collection is the collection with that
  permid;
- `taxon`: the occurrences whose winning identification names exactly that taxon
  permid, matched as stored, with no synonym or subtaxon resolution;
- `withinTaxon`: the occurrences whose identified taxon is in the subtree of that
  taxon's accepted concept: the concept itself, every concept contained in it at
  any depth, and every name (synonym or spelling) of each of those concepts. A
  junior synonym's permid SHALL therefore select its senior's whole subtree;
- `reference`: the occurrences that cite that reference in either reference field
  of the record: `reference` (the root identification's, where the occurrence was
  recorded) or `identification.reference` (the current winning identification's, as the cache
  records it in `winning_identification_reference_id`).
  A reference cited only by a superseded identification SHALL NOT match. The permid
  SHALL be matched against the reference's current head, whether or not that head
  is removed, and an occurrence SHALL appear at most once however many of its
  fields cite it.

A value that is not a permid of the filter's prefix (`COL` for `collection`, `TXN`
for `taxon` and `withinTaxon`, `REF` for `reference`) SHALL be rejected with HTTP
400 in the standard error shape, naming the parameter. A well-formed permid that
names nothing SHALL yield an empty result with HTTP 200. `withinTaxon` SHALL never
match an occurrence whose taxon permid has no `taxa` row; `taxon` SHALL match it.

#### Scenario: Occurrences of a collection

- **WHEN** a client sends `GET /api/v1/occurrences?collection=<permid>`
- **THEN** every returned occurrence's `collection.permid` is that permid
- **AND** every occurrence of that collection is reachable through the pages

#### Scenario: Exact taxon

- **WHEN** a client sends `GET /api/v1/occurrences?taxon=<genus permid>`
- **THEN** every returned occurrence's `identification.taxon.permid` is that permid
- **AND** an occurrence identified as a species of that genus is not returned

#### Scenario: Subtree

- **WHEN** a client sends `GET /api/v1/occurrences?withinTaxon=<genus permid>`
- **THEN** occurrences identified as the genus, as any species in it, or as any
  synonym of either are returned

#### Scenario: A synonym selects its senior's subtree

- **WHEN** `withinTaxon` is a junior synonym's permid
- **THEN** the result equals the result for the senior synonym's permid

#### Scenario: Occurrences recorded in a reference

- **WHEN** a client sends `GET /api/v1/occurrences?reference=<permid>`
- **THEN** every occurrence whose `reference.permid` is that permid is reachable through the pages

#### Scenario: Occurrences whose current name comes from a reference

- **WHEN** an occurrence was recorded in reference A and its winning identification cites reference B
- **THEN** `?reference=<B>` returns it, as does `?reference=<A>`

#### Scenario: A superseded identification's reference does not match

- **WHEN** an occurrence's only citation of reference C is an identification that is not the winner
- **THEN** `?reference=<C>` does not return it

#### Scenario: Both fields cite the reference

- **WHEN** an occurrence's `reference` and `identification.reference` are the same reference
- **THEN** `?reference=<that permid>` returns the occurrence once

#### Scenario: Wrong prefix

- **WHEN** a client sends `GET /api/v1/occurrences?collection=TXN-1-00`
- **THEN** the system responds with HTTP 400 naming `collection`

#### Scenario: A well-formed permid matching nothing

- **WHEN** a client sends `GET /api/v1/occurrences?taxon=<a TXN permid no identification names>`
- **THEN** the system responds with HTTP 200 and an empty `data` array

#### Scenario: Filters combine

- **WHEN** a client sends `collection` and `withinTaxon` together
- **THEN** only occurrences matching both are returned
