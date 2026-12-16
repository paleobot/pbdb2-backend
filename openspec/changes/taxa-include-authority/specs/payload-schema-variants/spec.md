## MODIFIED Requirements

### Requirement: The taxon source
`payloadSchemas/taxon.schema.js` SHALL export `taxonSource` (and `default`), the taxon as the API reads it: `permid`, `name`, `rank`, `nomenclaturalStatus`, `authority` and `accepted` (`taxa-reads`). It SHALL declare `readOnly: true` at its root, because `taxa` is derived output with no write path. Every property SHALL carry `x-storage` naming the `taxa` column it is read from (`permid`, `name`, `rank_id`, `nomenclatural_status_id`, `authority_id`, `concept_permid`), since nothing is stored as jsonb; its `db` variant is therefore an empty object. `rank` and `nomenclaturalStatus` SHALL carry `x-enumFrom` naming `taxonomy_ranks.taxonomy_rank` and `nomenclatural_statuses.status`; `nomenclaturalStatus` SHALL allow `null`. `authority` SHALL be `link({ target: 'authorities', label: 'citation' })` and `accepted` SHALL be `link({ target: 'taxa', label: 'name' })`.

The `containingTaxa` chain is not part of the source: it is an include composed by the API (`include=containingTaxa`). Nor does the source describe an `authority` the API fills (`include=authority`, `include=authority.reference`, both on a single read by default): `out` describes the link, and the published `Taxon` describes both (`api-description`). `taxa` reads do not use `merge()`; the source describes the response and conformance tests keep it true.

#### Scenario: The taxon out variant describes a taxon response
- **WHEN** an item of a taxa list read with no `include` is validated against `deriveVariant(taxonSource, 'out')`
- **THEN** it is valid

#### Scenario: The taxon source stores nothing in jsonb
- **WHEN** `deriveVariant(taxonSource, 'db')` is derived
- **THEN** it declares no properties
