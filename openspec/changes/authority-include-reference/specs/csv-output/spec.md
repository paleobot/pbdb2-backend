## MODIFIED Requirements

### Requirement: Columns are fixed by the resource's schema

A resource's CSV columns SHALL be derived from its `out` variant, in schema order, and from the request's include set, and SHALL NOT depend on the records returned. Every response from a resource with the same include set SHALL have the identical header line, including a response with no records. A key in a record that the `out` variant does not declare SHALL NOT be exported. The header line SHALL be the first line, with no metadata lines before it.

#### Scenario: The header does not vary with the filter

- **WHEN** a client requests `references` as CSV filtered to `publicationType=journal article`, and again filtered to `publicationType=standalone book`
- **THEN** both responses have the identical header line

#### Scenario: An empty result

- **WHEN** a CSV list matches no records
- **THEN** the system responds with HTTP 200 and a body holding only the header line

#### Scenario: Permid is the first column

- **WHEN** any CSV list is returned
- **THEN** its first column is `permid`

#### Scenario: The header depends on the include set only

- **WHEN** a client requests `authorities` as CSV with `include=reference` for two different pages, one of them empty
- **THEN** both responses have the identical header line
- **AND** it differs from the header without `include=reference`

### Requirement: Complex fields are flattened by rule

Fields SHALL be flattened as follows:

- A nested object SHALL produce one column per property, named by its dotted path.
- A link SHALL produce `<field>.permid` and `<field>.<label>`, and no `href`.
- A link whose include is in the request's include set SHALL instead produce one column for each column of its target's `out` variant, flattened by these same rules and named under `<field>.`, in the target's schema order, with no `href`. Arrays inside it SHALL start at the outermost separator.
- An array of scalars SHALL produce one column, its elements joined with `|`.
- An array of objects SHALL produce one column per property, named by dotted path, with elements in array order joined with `|`. An element lacking the property SHALL still occupy its position.
- An array within an array of objects SHALL have its elements joined with `;`, and the groups joined with `|`.
- An array of links SHALL produce `<field>.permid` only.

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
- **THEN** the header has `reference.permid`, `reference.title`, `reference.publicationType`, `reference.authors.familyName`, `reference.publicationYear` and `reference.legacyIDs.…` columns, in the reference source's order
- **AND** `reference.authors.familyName` holds the reference's authors' family names joined with `|`
- **AND** the header has no `reference.href`

## ADDED Requirements

### Requirement: Only includes that flatten are available in CSV

Each include SHALL state whether its content fits the column model. A CSV list request whose include set holds an include that does not SHALL be rejected with HTTP 400 in the standard error shape, naming `include` and that name, before any record is read. An include that does fit SHALL be applied, and its columns SHALL follow "Complex fields are flattened by rule". `reference` on authorities fits; `classification` on taxa does not, because `containingTaxa` is a recursive object, not an array.

#### Scenario: Classification

- **WHEN** a client sends `GET /api/v1/taxa?include=classification` with `Accept: text/csv`
- **THEN** the system responds with HTTP 400 naming `include=classification`

#### Scenario: Reference

- **WHEN** a client sends `GET /api/v1/authorities?include=reference&limit=5` with `Accept: text/csv`
- **THEN** the system responds with HTTP 200 and a CSV whose header has the reference's columns

## REMOVED Requirements

### Requirement: Includes are not available in CSV

**Reason**: `reference` on authorities is the first include that fits the column model, so an include is no longer refused in CSV as such.

**Migration**: "Only includes that flatten are available in CSV" keeps the 400 for an include that does not fit (`classification`).
