## ADDED Requirements

### Requirement: Named includes

A read route that declares include names SHALL accept them through one `include` parameter. Include
names are domain nouns, each naming content that the read can add to its records; a route need not
declare any. A route that declares any SHALL accept an `include` query parameter whose value is a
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

- **WHEN** a client sends `GET /api/v1/taxa?include=classification`
- **THEN** the system responds with HTTP 200
- **AND** every list item carries the content `classification` names

#### Scenario: Whitespace, empty entries and repeats are ignored

- **WHEN** a client sends `GET /api/v1/taxa?include=%20classification%20,,classification`
- **THEN** the system responds as for `include=classification`

#### Scenario: An unknown name is rejected

- **WHEN** a client sends `GET /api/v1/taxa?include=synonyms`
- **THEN** the system responds with HTTP 400 in the standard error shape
- **AND** the error names `synonyms` and lists `classification`

#### Scenario: An include with no name is rejected

- **WHEN** a client sends `GET /api/v1/taxa?include=` or `GET /api/v1/taxa?include=,`
- **THEN** the system responds with HTTP 400 in the standard error shape

#### Scenario: A repeated include is rejected

- **WHEN** a client sends `GET /api/v1/taxa?include=classification&include=classification`
- **THEN** the system responds with HTTP 400 in the standard error shape

#### Scenario: A name in the single read's default set changes nothing

- **WHEN** a client reads a single taxon with and without `include=classification`
- **THEN** both responses are HTTP 200 with the same `data`

#### Scenario: Single and list reads agree on a record's shape

- **WHEN** a client reads a taxon with `GET /api/v1/taxa/{permid}` and with
  `GET /api/v1/taxa?ids={permid}&include=classification`
- **THEN** the single read's `data` equals the list's one item

#### Scenario: A route with no includes rejects the parameter

- **WHEN** a client sends `include=characters` to `GET /api/v1/schemas` or
  `GET /api/v1/schemas/{permid}`
- **THEN** the system responds with HTTP 400 naming `include` as unrecognized

## MODIFIED Requirements

### Requirement: Strict query-param handling

The system SHALL reject a request carrying an unrecognized query parameter with
HTTP 400, naming the unrecognized parameter or parameters. This SHALL apply to
single reads as well as list reads, so that parameter handling does not differ by
endpoint shape.

A parameter is recognized when it is one of the universal list parameters
(`ids`, `limit`, `cursor`), a field filter the resource declares, a link filter
the resource declares, or `include` on a read for which the resource declares
include names ("Named includes"). A resource that declares no filters and no
includes therefore recognizes only the universal list parameters on its list
endpoint, and none on its single read.

Each read route SHALL declare the parameters it recognizes as a querystring
schema, and the system SHALL validate requests against that schema, so that the
parameters the API description lists are the parameters the route enforces
(`api-description`). Before validation, every query value SHALL be trimmed of
surrounding whitespace, and a parameter declared as an integer SHALL be a bare
string of digits (so `1e3`, `0x10` and `1.0` are rejected, not converted). Each
parameter SHALL carry one value: a repeated parameter SHALL be rejected with HTTP
400. A validation failure SHALL be reported in the standard error shape with the
same message the parameter's rule gives on a hand-checked request, so declaring
the schema changes no response.

This replaces the previous provisional leniency, under which an unrecognized
parameter was ignored. The reason is that a silently ignored parameter yields a
response indistinguishable from a correct one — a misspelled filter returns an
unfiltered list that reads as "everything matched", and a misspelled include
name returns a record without the content that reads as "there was nothing to
include".

The same reasoning applies to filter *values*. A value outside the legal values
that the resource's payload source declares for that field SHALL be rejected with
HTTP 400 (see "Per-entity field filters"), and so SHALL a link-filter value that is
not a permid of the filter's prefix (see "Per-entity link filters"), because an
empty result for a value that cannot exist reads as "nothing matched". Where the
source declares no enum for the field, values remain opaque: a well-formed value
that matches no stored value SHALL yield an empty result rather than an error.

#### Scenario: Unknown query parameter is rejected

- **WHEN** a client sends a query parameter the resource does not recognize
- **THEN** the system responds with HTTP 400 in the standard error shape
- **AND** the error names the unrecognized parameter

#### Scenario: Unknown parameter is rejected on a single read

- **WHEN** a client sends an unrecognized query parameter to a single-resource
  read
- **THEN** the system responds with HTTP 400, as it would on a list read

#### Scenario: Declared parameters are accepted

- **WHEN** a client sends a field filter, link filter or `include` that the
  resource declares
- **THEN** the request is not rejected for that parameter

#### Scenario: The retired taxa expansion is unrecognized

- **WHEN** a client sends `GET /api/v1/taxa?includeContainingTaxa=true`
- **THEN** the system responds with HTTP 400 naming `includeContainingTaxa` as
  unrecognized
- **AND** the error lists `include` among the accepted parameters

#### Scenario: A legal filter value matching nothing is not an error

- **WHEN** a client sends a declared field-filter value that is legal for its
  field but matches no stored value
- **THEN** the system responds with HTTP 200 and an empty `data` array, not an
  error

#### Scenario: The declared schema is what is enforced

- **WHEN** the querystring schema a list route declares is compared with the
  parameters the route accepts
- **THEN** every declared parameter is accepted and any other is a 400 naming it

#### Scenario: Surrounding whitespace is trimmed

- **WHEN** a client sends `?publicationType=%20standalone%20book%20`
- **THEN** the filter matches `standalone book`, as without the spaces

#### Scenario: A non-decimal limit is rejected

- **WHEN** a client sends `?limit=1e3`, `?limit=0x10` or `?limit=1.0`
- **THEN** the system responds with HTTP 400 saying `limit` must be a positive integer

#### Scenario: A repeated parameter is rejected

- **WHEN** a client sends `?limit=5&limit=6`
- **THEN** the system responds with HTTP 400 in the standard error shape
