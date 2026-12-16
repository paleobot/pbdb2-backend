## MODIFIED Requirements

### Requirement: Occurrence resource representation

The system SHALL expose an `occurrences` route group whose read representation is
read from the derived `occurrences` table and carries, in this order:

- `permid`: the occurrence's permid (its root identification's);
- `collection`: a link to the occurrence's collection (label `name`);
- `reference`: a link to the **root identification's** reference, the
  publication the occurrence was first recorded from;
- `identification`: the winning identification, embedded (see "The embedded
  identification");
- `acceptedTaxon`: a link to the accepted concept of the identified taxon
  (label `name`), or `null` when the occurrence has no identified taxon or the
  identified taxon has no `taxa` row;
- `plantOrgans`: the organs as the derived table holds them, or absent when none;
- `abundance`: `{ value, unit }` from the occurrence's current, non-removed
  abundance (each key absent when not recorded), or `null` when there is none;
- `legacyIDs`: `{ oldpbdbID }`, the Classic `occurrence_no` as a string, when the
  occurrence was migrated and the read's include set has `legacyIDs`
  (`resource-routes`, "The `legacyIDs` include"); absent otherwise.

`meta.type` SHALL be `occurrence`. The representation SHALL NOT expose internal
serial ids, `winning_identification_id`, the abundance's own permid, reference or
people, or `created_at`. The derived table's `removed` column SHALL NOT be read:
nothing writes it, and an occurrence whose root is removed has no row.

#### Scenario: Single occurrence read

- **WHEN** a client sends GET to the `occurrences` path with a `permid` that has a row
- **THEN** the system responds with HTTP 200 in the standard envelope
- **AND** `meta.type` is `occurrence`
- **AND** `data` carries `permid`, `collection`, `reference`, `identification`,
  `acceptedTaxon` and `abundance`, in that order, and no `legacyIDs`
- **AND** with `include=legacyIDs`, `legacyIDs` is last

#### Scenario: Occurrence not found

- **WHEN** a client sends GET to the `occurrences` path with a `permid` that has no row
- **THEN** the system responds with HTTP 404 in the standard error shape

#### Scenario: The occurrence's reference is the root's

- **WHEN** an occurrence whose winning identification is a reidentification citing
  a different reference is read
- **THEN** `reference` is the root identification's reference
- **AND** `identification.reference` is the reidentification's reference

#### Scenario: Accepted taxon of a synonym

- **WHEN** an occurrence identified as a junior synonym is read
- **THEN** `identification.taxon` is the synonym
- **AND** `acceptedTaxon` is the taxon whose permid is the synonym's concept permid

#### Scenario: An occurrence with no abundance

- **WHEN** an occurrence with no current abundance is read
- **THEN** `abundance` is `null`

#### Scenario: Internal columns are never exposed

- **WHEN** any occurrence is returned, singly or in a list
- **THEN** it carries no internal serial id, no `winningIdentificationId` and no
  `createdAt`

### Requirement: An occurrence's identifications

The system SHALL serve, read-only, under each occurrence:

- `GET /occurrences/{permid}/identifications`: every current, non-removed
  identification of that occurrence, the root included, as a list in the standard
  envelope, following `list-pagination` (ordered by permid number, so the root comes
  first) and accepting `ids`;
- `GET /occurrences/{permid}/identifications/{permid}`: one identification's full
  record.

`meta.type` SHALL be `identification`. The full record SHALL be the identification
read through its payload source: `permid`, `taxon`, `reference`, the stored
`identification` rank block, `plantOrgans` and `comments`, plus the formatted
`name`, and `legacyIDs` when the read's include set has it. The ranks stay under
`identification` here, as stored.

Both routes SHALL accept one include name, `legacyIDs` (`resource-routes`, "The
`legacyIDs` include"), in neither read's default include set.

Both routes SHALL answer HTTP 404 when the occurrence does not exist. The single read
SHALL answer HTTP 404 when the identification does not exist or belongs to a
different occurrence. These routes SHALL expose no write verbs, and SHALL offer no
CSV.

#### Scenario: All identifications of an occurrence

- **WHEN** a client sends GET to the identifications of an occurrence with one
  reidentification
- **THEN** `data` holds two identifications, the root first

#### Scenario: Full record

- **WHEN** a client sends GET to one identification of an occurrence
- **THEN** `data` carries `permid`, `name`, `identification`, `taxon`, `reference`,
  and, when recorded, `plantOrgans` and `comments`, and no `legacyIDs`

#### Scenario: An identification of another occurrence

- **WHEN** a client requests `/occurrences/{A}/identifications/{B}` where B
  identifies a different occurrence
- **THEN** the system responds with HTTP 404

#### Scenario: Unknown occurrence

- **WHEN** a client requests the identifications of a permid that is not an occurrence
- **THEN** the system responds with HTTP 404

#### Scenario: CSV is not offered

- **WHEN** a client sends the identifications list with `Accept: text/csv`
- **THEN** the system responds with HTTP 406

#### Scenario: A reidentification's Classic numbers

- **WHEN** a reidentification migrated from Classic is read with `include=legacyIDs`, singly or in
  its occurrence's list
- **THEN** it carries `legacyIDs: { oldpbdbID, oldpbdbReidID }`

### Requirement: Occurrence includes

The occurrence list (including an `ids` read and a CSV list) and the single occurrence read SHALL
accept five include names ("Named includes", `resource-routes`):

- `collection`: `collection` is filled with the collection's record;
- `reference`: `reference`, the root identification's reference, is filled with the reference's
  record;
- `identification.reference`: the `reference` inside the embedded `identification`, the winning
  identification's reference, is filled with the reference's record;
- `acceptedTaxon.containingTaxa`: the accepted taxon's `containingTaxa` chain is added to the
  `acceptedTaxon` stub, which is otherwise unchanged;
- `legacyIDs`: the occurrence's `legacyIDs` is added ("The `legacyIDs` include",
  `resource-routes`).

Each filled link, and the added chain, SHALL be as described in "A filled link is its target's
list record, and a target include adds one field" (`reference-enrichment`). A link that is `null`
SHALL stay `null`. An `acceptedTaxon` whose permid has no taxa row gets no chain.

The default include set of the list and of the single read SHALL be empty: with no `include`, an
occurrence read carries stub links, no chain and no `legacyIDs`.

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
- **AND** the error lists the five declared names
