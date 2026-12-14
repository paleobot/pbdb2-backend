## MODIFIED Requirements

### Requirement: The schema source
`schemaSource` SHALL declare exactly these root properties:

| property | schema | annotations |
|---|---|---|
| `permid` | string | `readOnly`, `x-storage: { column: "permid" }` |
| `legacyIDs` | object with `pbotID`: string | `readOnly` |
| `primaryReference` | `link({ target: "references", label: "title" })`: `{ permid, title, href }` | `x-storage: { column: "reference_id", codec: "referencePermid" }` |
| `additionalReferences` | array whose `items` are `link({ target: "references", label: "title" })` | `x-storage: { table: "additional_schema_refs", codec: "referenceLinks" }` |
| `title` | string | |
| `year` | string, `maxLength: 4` | |
| `purpose` | string | |
| `authors` | array, `minItems: 1`, of `{ familyName: string, givenName: string, order: integer ≥ 1 }` | |
| `acknowledgments` | string | |
| `partsPreserved` | array of strings | items `x-enumFrom: { table: "parts_preserved", column: "name" }` |
| `notableFeatures` | array of strings | items `x-enumFrom: { table: "notable_features", column: "name" }` |

The references SHALL be declared exactly as on the collection source ("The collection source declares its
stored references"): `additionalReferences` is an unordered set with no `order`, no `minItems` and no
`uniqueItems`; it holds every `additional_schema_refs` row of the schema, none of which cites the
primary (`additional-refs-integrity`); and neither property carries `readOnly`. The source SHALL NOT
declare a `references` property. Its comment SHALL say that the rows are returned as stored, that the
database refuses a row citing the primary, and SHALL point at `docs/api-design-backlog.md`, "Collection
reference model", whose answer on order applies to schemas as to collections. The description of
`additionalReferences` SHALL NOT say that it may include the primary.

Base `required` SHALL be `title` and `year`. Root `x-create` SHALL require `primaryReference` and SHALL
constrain `year` to `pattern: "^[0-9]{4}$"`, declared with `type: "string"` so that the `in-create` variant
compiles in strict mode. `additionalReferences` is optional on create. The `db` variant SHALL declare
neither reference property, SHALL require only `title` and `year`, as the legacy schema did, and SHALL
carry no pattern on `year`.

Every jsonb key SHALL keep the name and shape the PBot schema migration writes. The source SHALL declare no
character or state tree: whether the API creates a schema's characters and states in the same call is not
decided, and the stored jsonb holds none. The commented-out `$defs` and `schemaDefinition` sketches MAY remain
in the file as comments.

`authorizer_person_id` and `enterer_person_id` SHALL NOT be exposed as payload fields.

#### Scenario: Stored payload validates at rest
- **WHEN** `{ legacyIDs: { pbotID: "p-1" }, title: "Fungi Morphology", year: "2023", purpose: "…", authors: [{ order: 1, givenName: "Claire", familyName: "Cleveland" }], partsPreserved: ["leaf"] }` is validated against the resolved `db` variant
- **THEN** it passes, with no reference property and no `permid` present

#### Scenario: Legacy requirements carried over
- **WHEN** a payload omitting `title`, or omitting `year`, or with `year: "20230"`, or with `authors: []`, or with an author `order: 0`, or with an undeclared key, is validated against `db`
- **THEN** it fails

#### Scenario: Dictionary values enforced
- **WHEN** a payload with `partsPreserved: ["bark"]` or `notableFeatures: ["pith structure"]` is validated against the resolved `db` variant
- **THEN** it fails, because neither value is in its dictionary table

#### Scenario: Primary reference required on create
- **WHEN** a create body with `title` and `year` but no `primaryReference` is validated against `in-create`
- **THEN** it fails, and the same body with `primaryReference: { permid: "<p>" }` and no `additionalReferences` passes

#### Scenario: The old references array is rejected
- **WHEN** a create body carries `references: [{ permid: "<p>", order: "1" }]` in place of `primaryReference`
- **THEN** `in-create` rejects it

#### Scenario: No order on an additional reference
- **WHEN** a create body carries `additionalReferences: [{ permid: "<p>", order: "2" }]`
- **THEN** validation against `in-create` fails on `order`

#### Scenario: Four-digit year on create
- **WHEN** create bodies otherwise valid carry `year: "0"`, `year: "abc"` and `year: "2023"`
- **THEN** `in-create` rejects the first two and accepts the third

#### Scenario: Patch guard blocks the read-only fields
- **WHEN** the `patch-guard` variant is derived
- **THEN** it rejects exactly `permid` and `legacyIDs` as keys

#### Scenario: No tree in the payload
- **WHEN** the schema source is inspected
- **THEN** it declares no `characters`, `states` or `schemaDefinition` property and no `$defs`

### Requirement: The collection source declares its stored references
The collection source SHALL describe a collection's references the way they are stored now. They SHALL NOT
be a `references[]` array with an `order`.

| property | schema | annotations |
|---|---|---|
| `primaryReference` | `link({ target: "references", label: "title" })`: `{ permid, title, href }` | `x-storage: { column: "reference_id", codec: "referencePermid" }` |
| `additionalReferences` | array whose `items` are `link({ target: "references", label: "title" })` | `x-storage: { table: "additional_collection_refs", codec: "referenceLinks" }` |

- `additionalReferences` SHALL be an unordered set. It SHALL declare no `order`, no `minItems` and no
  `uniqueItems`. Items are emitted in a stable order, but the contract promises none.
- `additionalReferences` SHALL hold every `additional_collection_refs` row of the collection. None of
  them cites the primary reference: the migration skips Classic's repeat of it, and the database
  refuses one (`additional-refs-integrity`). The source SHALL NOT filter rows itself. Its comment and
  the description of `additionalReferences` SHALL say that the primary is not among them, and SHALL
  NOT say that it usually or may repeat.
- Neither property SHALL carry `readOnly`. Their labels and `href` are read-only through `link`.
- Root `x-create` SHALL require `primaryReference`. `additionalReferences` is optional on create.

The reference model is with a committee (`docs/api-design-backlog.md`, "Collection reference model"). If
order turns out to be wanted, this requirement changes.

#### Scenario: Primary and additional references are links
- **WHEN** the collection source is inspected
- **THEN** `primaryReference` carries `x-link` and `x-storage` naming `reference_id` and `referencePermid`
- **AND** `additionalReferences.items` carries `x-link`, and `additionalReferences` carries `x-storage` naming `additional_collection_refs` and `referenceLinks`
- **AND** no `references` property is declared

#### Scenario: No order on an additional reference
- **WHEN** a create body carries `additionalReferences: [{ permid: "<p>", order: "2" }]`
- **THEN** validation against `in-create` fails on `order`

#### Scenario: The description does not promise a repeat
- **WHEN** the collection source's `additionalReferences` description is read
- **THEN** it does not say the primary is or may be included
