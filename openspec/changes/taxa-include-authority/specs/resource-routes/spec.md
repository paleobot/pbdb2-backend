## MODIFIED Requirements

### Requirement: Named includes

A read route that declares include names SHALL accept them through one `include` parameter. Each
include name SHALL be the name of the field it adds to its records or fills in: a link include is
named after its link's field, and an include that adds a field is named after that field. A dotted
name is a path, read step by step: a step naming an object embedded in the record walks into it
(`identification.reference` fills the `reference` link inside `identification`); a name that ends
at a link fills that link with its target's record; and a name that continues past a link names an
include of the target, and adds only that include's field to the link, which otherwise stays a stub
(`acceptedTaxon.containingTaxa` adds `containingTaxa` to the `acceptedTaxon` stub). A name thus adds
exactly the field its last step names. A request MAY name both a link and an include of its target
(`authority,authority.reference` on taxa): the link is then filled, and carries the added field too.
The order of the names SHALL NOT change the response. A route need not declare any. A route that declares any SHALL accept an `include` query parameter whose value is a
comma-separated list of those names. Surrounding whitespace on each name SHALL be ignored, and so
SHALL empty entries and repeated names. `include` SHALL be accepted on the list and the multi-entity
`ids` read alike, and on the single read when the route declares names for it.

The system SHALL reject with HTTP 400 in the standard error shape:

- a name the route does not declare, naming the unknown name and listing the declared names;
- an `include` with no name in it (`include=`, `include=,`);
- `include` sent more than once, like any repeated parameter ("Strict query-param handling").

Each read SHALL have a **default include set**: the names whose content its records carry when no
`include` is sent. A list read's default set SHALL be empty. A single read's default set MAY name
some of the route's includes. A response SHALL carry the content of every name in its read's
default set together with every name the request sends. A requested name that is already in the
default set SHALL be accepted and SHALL NOT change the response. The shape of a record SHALL
therefore depend only on the resource and the union of the default set and the requested names, not
on whether it was read singly or in a list.

There SHALL be no name that requests every include, and no parameter that removes content from a
default set.

#### Scenario: A declared include is applied to a list

- **WHEN** a client sends `GET /api/v1/taxa?include=containingTaxa`
- **THEN** the system responds with HTTP 200
- **AND** every list item carries the content `containingTaxa` names

#### Scenario: An include is named after its field

- **WHEN** a client sends `GET /api/v1/taxa?include=containingTaxa`
- **THEN** every list item carries a field named `containingTaxa`
- **AND** for each include any route declares, the records it fills or extends carry a field of
  the include's name

#### Scenario: A dotted name is a path to what it fills

- **WHEN** a client sends `GET /api/v1/occurrences?include=identification.reference,acceptedTaxon.containingTaxa`
- **THEN** each item's `identification.reference` is filled, and its top-level `reference` is a stub
- **AND** each item's `acceptedTaxon` that is not `null` is its stub with `containingTaxa` added

#### Scenario: Whitespace, empty entries and repeats are ignored

- **WHEN** a client sends `GET /api/v1/taxa?include=%20containingTaxa%20,,containingTaxa`
- **THEN** the system responds as for `include=containingTaxa`

#### Scenario: An unknown name is rejected

- **WHEN** a client sends `GET /api/v1/taxa?include=synonyms`
- **THEN** the system responds with HTTP 400 in the standard error shape
- **AND** the error names `synonyms` and lists `containingTaxa`, `authority` and
  `authority.reference`

#### Scenario: An include with no name is rejected

- **WHEN** a client sends `GET /api/v1/taxa?include=` or `GET /api/v1/taxa?include=,`
- **THEN** the system responds with HTTP 400 in the standard error shape

#### Scenario: A repeated include is rejected

- **WHEN** a client sends `GET /api/v1/taxa?include=containingTaxa&include=containingTaxa`
- **THEN** the system responds with HTTP 400 in the standard error shape

#### Scenario: A name in the single read's default set changes nothing

- **WHEN** a client reads a single taxon with and without `include=containingTaxa`
- **THEN** both responses are HTTP 200 with the same `data`

#### Scenario: Single and list reads agree on a record's shape

- **WHEN** a client reads a taxon with `GET /api/v1/taxa/{permid}` and with
  `GET /api/v1/taxa?ids={permid}&include=containingTaxa,authority,authority.reference`
- **THEN** the single read's `data` equals the list's one item

#### Scenario: The order of names does not matter

- **WHEN** a client sends the same include names to the same read in two different orders
- **THEN** both responses have the same `data`

#### Scenario: A route with no includes rejects the parameter

- **WHEN** a client sends `include=primaryReference` to `GET /api/v1/specimens` or
  `GET /api/v1/specimens/{permid}`
- **THEN** the system responds with HTTP 400 naming `include` as unrecognized

#### Scenario: The schema tree is not an include

- **WHEN** a client sends `include=characters` to `GET /api/v1/schemas` or
  `GET /api/v1/schemas/{permid}`
- **THEN** the system responds with HTTP 400 in the standard error shape
- **AND** the error names `characters` and lists `additionalReferences`, `primaryReference` and
  `legacyIDs`
