## MODIFIED Requirements

### Requirement: Complex fields are flattened by rule

Fields SHALL be flattened as follows:

- A nested object SHALL produce one column per property, named by its dotted path.
- A link SHALL produce `<field>.permid` and `<field>.<label>`, and no `href`.
- A link whose include is in the request's include set SHALL instead produce one column for each column of its target's own CSV (its `out` variant, plus any column the target's CSV adds, such as a collection's `occurrences.count`, and without the columns of a field that one of the target's includes adds, such as `legacyIDs`), flattened by these same rules and named under the link's dotted path, in the target's column order, with no `href`. Arrays inside it SHALL start at the outermost separator. A link inside an embedded object expands the same way (`identification.reference.title`).
- A link to which an include adds one of its target's fields (`authority.reference` on taxa) SHALL produce its usual `<field>.permid` and `<field>.<label>`, and the added field's columns under the link's dotted path, flattened as the target's own CSV flattens them with that include. When the link itself is also included, it SHALL produce every column of its target's own CSV read with that include.
- An array of scalars SHALL produce one column, its elements joined with `|`.
- An array of objects SHALL produce one column per property, named by dotted path, with elements in array order joined with `|`. An element lacking the property SHALL still occupy its position.
- An array within an array of objects SHALL have its elements joined with `;`, and the groups joined with `|`.
- An array of links SHALL produce `<field>.permid` only.
- An array of links whose include is in the request's include set SHALL instead produce one column for each column of its target's own CSV, named under `<field>.`, in the target's schema order, with no `href`, flattened as an array of objects: elements in array order joined with `|`, and arrays inside each element joined with `;`.

A null, an absent property and an empty array SHALL each be an empty cell. Within any multi-valued column, each element's `\`, `|` and `;` SHALL be preceded by `\`.

#### Scenario: A nested object

- **WHEN** a collection with coordinates is returned as CSV
- **THEN** the header has a `location.coordinates.latitude` column holding its latitude

#### Scenario: A link

- **WHEN** an authority is returned as CSV
- **THEN** the header has `reference.permid` and `reference.title`
- **AND** the header has no `reference.href`

#### Scenario: Parallel columns stay aligned

- **WHEN** a reference has authors `{familyName: "Smith", givenName: "A"}`, `{familyName: "Jones"}` and `{familyName: "Lee", givenName: "C"}`
- **THEN** `authors.familyName` is `Smith|Jones|Lee`
- **AND** `authors.givenName` is `A||C`

#### Scenario: A nested array

- **WHEN** a collection has two lithofacies with adjectives `["sandy", "fine"]` and `["shaly"]`
- **THEN** `lithofacies.adjectives` is `sandy;fine|shaly`

#### Scenario: An array of links

- **WHEN** a collection with additional references is returned as CSV
- **THEN** the header has `additionalReferences.permid` holding their permids joined with `|`
- **AND** the header has no `additionalReferences.title`

#### Scenario: A delimiter in a value

- **WHEN** an element of a multi-valued column contains `|`
- **THEN** that character is written as `\|`

#### Scenario: A backslash in a value

- **WHEN** the elements of a multi-valued column are `a\` and `b`
- **THEN** the cell is `a\\|b`, its separator bare

#### Scenario: A delimiter in a single-valued column

- **WHEN** a single-valued string column contains `|`
- **THEN** the value is written unchanged

#### Scenario: An included link

- **WHEN** authorities are returned as CSV with `include=reference`
- **THEN** the header has `reference.permid`, `reference.title`, `reference.publicationType`, `reference.authors.familyName` and `reference.publicationYear` columns, in the reference source's order
- **AND** it has no column beginning `reference.legacyIDs.`
- **AND** `reference.authors.familyName` holds the reference's authors' family names joined with `|`
- **AND** the header has no `reference.href`

#### Scenario: An included primary reference

- **WHEN** collections are returned as CSV with `include=primaryReference`
- **THEN** the header has `primaryReference.permid`, `primaryReference.title`, `primaryReference.publicationType`, `primaryReference.authors.familyName` and `primaryReference.publicationYear` columns, in the reference source's order, where it has `primaryReference.permid` and `primaryReference.title` without the include
- **AND** `additionalReferences.permid` is unchanged
- **AND** the header has no `primaryReference.href`

#### Scenario: Included additional references

- **WHEN** a collection with additional references R1 (authors Smith and Jones) and R2 (author Lee) is returned as CSV with `include=additionalReferences`
- **THEN** the header has `additionalReferences.permid`, `additionalReferences.title`, `additionalReferences.publicationType` and `additionalReferences.authors.familyName` columns, in the reference source's order, where it has `additionalReferences.permid` alone without the include
- **AND** `additionalReferences.permid` is R1's and R2's permids joined with `|`
- **AND** `additionalReferences.authors.familyName` is `Smith;Jones|Lee`
- **AND** the header has no `additionalReferences.href`

#### Scenario: An included collection

- **WHEN** occurrences are returned as CSV with `include=collection`
- **THEN** the header has the collections CSV's columns under `collection.`, in its order, including `collection.name`, `collection.location.coordinates.latitude`, `collection.primaryReference.permid`, `collection.additionalReferences.permid` and `collection.occurrences.count`
- **AND** the header has no `collection.href` and no `collection.occurrences.href`

#### Scenario: An included link inside an embedded object

- **WHEN** occurrences are returned as CSV with `include=identification.reference`
- **THEN** the header has the reference's columns under `identification.reference.`, in the reference source's order
- **AND** `reference.permid` and `reference.title` are unchanged

#### Scenario: An included authority

- **WHEN** taxa are returned as CSV with `include=authority`
- **THEN** the header has the authorities CSV's columns under `authority.`, in its order, including `authority.citation`, `authority.year`, `authority.publishedInReference`, `authority.reference.permid` and `authority.reference.title`
- **AND** it has no other column beginning `authority.reference.`, and none beginning `authority.legacyIDs.`

#### Scenario: A field added to a link

- **WHEN** taxa are returned as CSV with `include=authority.reference`
- **THEN** the columns beginning `authority.` are `authority.permid`, `authority.citation` and the reference's columns under `authority.reference.`, in the reference source's order
- **AND** there is no `authority.year`

#### Scenario: A link filled and added to

- **WHEN** taxa are returned as CSV with `include=authority,authority.reference`
- **THEN** the columns beginning `authority.` are those of `GET /api/v1/authorities?include=reference` as CSV, in its order, each under `authority.`

### Requirement: Only includes that flatten are available in CSV

Each include SHALL state whether its content fits the column model. A CSV list request whose include set holds an include that does not SHALL be rejected with HTTP 400 in the standard error shape, naming `include` and that name, before any record is read. An include that does fit SHALL be applied, and its columns SHALL follow "Complex fields are flattened by rule". `reference` on authorities; `primaryReference` and `additionalReferences` on collections; `collection`, `reference` and `identification.reference` on occurrences; `authority` and `authority.reference` on taxa; `citedBy` on references; and `legacyIDs` on every resource that declares it, fit. `containingTaxa` on taxa and `acceptedTaxon.containingTaxa` on occurrences do not, because the chain is a recursive object, not an array.

#### Scenario: Containing taxa

- **WHEN** a client sends `GET /api/v1/taxa?include=containingTaxa` with `Accept: text/csv`
- **THEN** the system responds with HTTP 400 naming `include=containingTaxa`

#### Scenario: Reference

- **WHEN** a client sends `GET /api/v1/authorities?include=reference&limit=5` with `Accept: text/csv`
- **THEN** the system responds with HTTP 200 and a CSV whose header has the reference's columns

#### Scenario: Primary reference

- **WHEN** a client sends `GET /api/v1/collections?include=primaryReference&limit=5` with `Accept: text/csv`
- **THEN** the system responds with HTTP 200 and a CSV whose header has the reference's columns under `primaryReference.`

#### Scenario: Additional references

- **WHEN** a client sends `GET /api/v1/collections?include=primaryReference,additionalReferences&limit=5` with `Accept: text/csv`
- **THEN** the system responds with HTTP 200 and a CSV whose header has the reference's columns under `primaryReference.` and under `additionalReferences.`

#### Scenario: Occurrence links

- **WHEN** a client sends `GET /api/v1/occurrences?include=collection,reference,identification.reference&limit=5` with `Accept: text/csv`
- **THEN** the system responds with HTTP 200 and a CSV whose header has the collection's columns under `collection.` and the reference's columns under `reference.` and under `identification.reference.`

#### Scenario: The accepted taxon's chain

- **WHEN** a client sends `GET /api/v1/occurrences?include=acceptedTaxon.containingTaxa` with `Accept: text/csv`
- **THEN** the system responds with HTTP 400 naming `include=acceptedTaxon.containingTaxa`

#### Scenario: A taxon's authority

- **WHEN** a client sends `GET /api/v1/taxa?include=authority,authority.reference&limit=5` with `Accept: text/csv`
- **THEN** the system responds with HTTP 200 and a CSV whose header has the authority's columns under `authority.` and the reference's under `authority.reference.`

#### Scenario: Legacy IDs

- **WHEN** a client sends `GET /api/v1/authorities?include=legacyIDs&limit=5` with `Accept: text/csv`
- **THEN** the system responds with HTTP 200 and a CSV whose header has `legacyIDs.oldpbdbIDs`, in its place in the authority source's order
- **AND** without the include the header does not have it
