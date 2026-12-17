# reference-enrichment

## Purpose

Read responses for resources that cite other resources SHALL embed those
relationships — resolved from foreign keys — as `{ <label>, permid, href }`
objects in `data`. Links are declared as data on each resource's descriptor and
resolved through a link-target registry, so new link targets are added by
declaration rather than by new query code.

The registered targets are `references`, `authorities` and `taxa`. The first two
carry JSONB payloads and take their label from a key inside one; `taxa` is a
derived table of typed columns and takes its label from a plain column, which is
why a target declares its label source rather than assuming a payload.

On the citing side: `authorities` carry a single `reference`; `collections` and
`schemas` carry a `primaryReference` and an `additionalReferences` array; `taxa`
carry an `authority` and a self-referential `accepted`. `specimens` follows the
same primary + additional pattern once it has a backing table.
## Requirements
### Requirement: Links are declared per resource against a link-target registry

Relationship enrichment SHALL be declared in one of two ways:
- **In the resource's payload source**, by a property built with the `link` helper
  (`x-link: { target, label }`), or by an array property whose `items` are built
  with it, for a resource that reads through its source (`data-access`). The codec
  named by the property's `x-storage` resolves the link, and the label is read from
  the codec's source.
- **As data on the resource's descriptor**, for a resource with no payload source
  (`taxa`, `occurrences`): a map of output field name to a link declaration naming
  the **target route group** and the column carrying the foreign key. The column
  SHALL be on the resource's own row or on a row its repository joins one-to-one
  with it (`occurrences`: the winning identification and the identified taxon), and
  the link projection SHALL be correlated to that row. A descriptor link SHALL be
  single-valued; there is no join-table form. A multi-valued link is declared in a
  payload source, as an array whose `items` are links. The system SHALL resolve a
  target route group through a registry supplying that group's backing table, its
  label source, and the label's name.

Either way, the target's route-group name SHALL be the single identifier used to
derive the `href` base. For descriptor links it also selects the SQL source, so the
two cannot drift apart. The registry SHALL contain `references` (backing table
`refs`, label at JSONB payload key `title` in column `reference`), `authorities`
(backing table `authorities`, label at JSONB payload key `citation` in column
`authority`), `collections` (backing table `collections`, label at JSONB payload key
`name` in column `collection`), and `taxa` (backing table `taxa`, label at plain
column `name`).

A resource that declares no links SHALL be read exactly as before, with no
enrichment applied.

#### Scenario: A declared link resolves against its target group

- **WHEN** a resource declares a link naming a target route group and a foreign
  key column, and a resource with a live target row is read
- **THEN** the named output field is an object carrying that target's label,
  its `permid`, and an `href`
- **AND** the label is read from the target group's declared label source

#### Scenario: A source link resolves through its codec

- **WHEN** a resource reading through its payload source has a property declared
  with `link({ target: "references", label: "title" })`
- **THEN** that field is an object carrying the reference's `title` and `permid`,
  resolved by the property's codec, plus an `href` into the `references` group

#### Scenario: Source link items resolve through their codec

- **WHEN** a resource reading through its payload source has an array property
  whose `items` are `link({ target: "references", label: "title" })`
- **THEN** each item is an object carrying the reference's `title` and `permid`,
  resolved by the array's codec, plus an `href` into the `references` group

#### Scenario: An href is derived from the target's route group

- **WHEN** any enriched link object is returned
- **THEN** its `href` is the read URL of the target route group for that
  `permid`, derived from the citing group's mounted prefix and the target's
  group name

#### Scenario: A self-referential link resolves within one group

- **WHEN** a resource declares a permid-keyed link whose target is its own route
  group
- **THEN** the link resolves against that same table
- **AND** its `href` points into that same group

#### Scenario: A link through a joined row

- **WHEN** an occurrence is read
- **THEN** `identification.reference` resolves from the winning identification's
  `reference_id`, and `acceptedTaxon` from the identified taxon's `concept_permid`

#### Scenario: A collection link

- **WHEN** an occurrence is read
- **THEN** `collection` carries the collection's `name`, its `permid`, and an
  `href` into the `collections` group

#### Scenario: A resource with no declared links is unenriched

- **WHEN** a resource whose descriptor declares no links is read
- **THEN** its `data` carries no enrichment fields and the read is otherwise
  unchanged

#### Scenario: A descriptor link has no join-table form

- **WHEN** the descriptor link declarations are inspected
- **THEN** none names a `joinTable` or `joinKey`, and the link projection builds
  no join-table sub-select

### Requirement: A link target's label may be a plain column

A link target SHALL declare where its label is read from: a key within its JSONB
payload column, or a plain column on its backing table. The resolved link object
SHALL carry the same shape either way — the label under its declared name, plus
`permid`, plus the hydrated `href` — so a citing resource cannot tell which kind
of target it linked to.

This exists because not every linkable resource stores its content as JSONB. A
derived table carries typed columns and has no payload column at all; its label
is read directly from the column.

#### Scenario: A target with a payload label resolves from JSONB

- **WHEN** a link resolves against a target declaring a JSONB payload label
- **THEN** the label is read from that payload column at the declared key

#### Scenario: A target with a column label resolves from the column

- **WHEN** a link resolves against a target declaring a plain-column label
- **THEN** the label is read directly from that column
- **AND** the resulting link object carries the label, `permid` and `href`, in
  the same shape as a payload-labelled target

### Requirement: Links may be keyed by serial id or by permid

A link declaration SHALL state whether its foreign key column holds the target
row's internal serial id or the target lineage's `permid`. An id-keyed link SHALL
resolve by matching the target's internal id; a permid-keyed link SHALL resolve
by matching the target's `permid`, requiring no id-to-permid translation. Both
forms SHALL produce the same `{ <label>, permid, href }` object shape, and
neither SHALL expose an internal serial identifier.

#### Scenario: An id-keyed link resolves

- **WHEN** a resource declares an id-keyed link and is read
- **THEN** the target is resolved by its internal id
- **AND** no internal serial identifier appears in the response

#### Scenario: A permid-keyed link resolves

- **WHEN** a resource declares a permid-keyed link whose column holds a target
  `permid`, and is read
- **THEN** the target is resolved by matching that `permid`
- **AND** the resulting object has the same shape as an id-keyed link's

### Requirement: Suppression and href hydration apply to every link target

The soft-removal and HTTP-agnosticism rules established for references SHALL
apply to every link, however it is declared and whatever its target. A link whose
resolved target row is soft-removed SHALL yield `null` for a single-valued link
and SHALL be omitted from a multi-valued link's array. The persistence layer SHALL
emit only `{ <label>, permid }` for every link, and `href` SHALL be added at the
route/envelope boundary from data already filtered for soft-removal, so no `href`
can point at a suppressed resource. For a source link, the boundary SHALL find the
links by the source's root properties that carry `x-link` (adding `href` to the
value) or whose `items` carry it (adding `href` to each item of the array).

#### Scenario: A removed target is suppressed for any group

- **WHEN** a declared link's resolved target row is soft-removed, for any target
  route group
- **THEN** a single-valued link is `null`
- **AND** a multi-valued link omits that entry from its array

#### Scenario: The persistence layer emits no href for any link

- **WHEN** the read repository or the taxa repository produces any link object
- **THEN** it yields the label and `permid` without an `href`
- **AND** the `href` is added only at the route/envelope boundary

#### Scenario: Link items are hydrated

- **WHEN** a collection with two additional references is read
- **THEN** each `additionalReferences` item carries `href` equal to
  `<base>/api/v1/references/{permid}`, where `<base>` is the public base URL

### Requirement: Authority reads embed their reference

A read of an `authorities` resource (single or list item) SHALL include a
`reference` field resolved from the `authorities.reference_id` foreign key. It is
declared in the authority payload source as
`link({ target: "references", label: "title" })` and resolved by the
`referencePermid` codec.

Authorities SHALL declare the include name `reference` ("Named includes",
`resource-routes`), whose content is the full referenced record, beside
`legacyIDs` ("The `legacyIDs` include").

When `reference` is not in the read's include set, the value SHALL be the link
stub `{ title, permid, href }`:
- `title` is the referenced `refs` row's `reference->>'title'`, and the key is left
  out when that is NULL;
- `permid` is that row's `permid`;
- `href` is `<base>/api/v1/references/{permid}`, where `<base>` is the public base URL.

When `reference` is in the read's include set, the value SHALL be the referenced
reference's record exactly as the references list returns it
(`GET /api/v1/references?ids={permid}`: every field of the reference source's
`out` variant that the record holds, except `legacyIDs`), plus `href`. No other
field SHALL be renamed or left out. An
untitled reference SHALL have no `title` key, as its stub has none.

The single read's default include set SHALL be `{ reference }`: `GET
/api/v1/authorities/{permid}` SHALL return the full reference with no parameter,
and SHALL accept `include=reference`, which changes nothing. The list's default
include set SHALL be empty: list items, including those of an `ids` read, SHALL
carry the stub unless the request sends `include=reference`.

The references a list page cites SHALL be read together, in one read of the
references' current heads, so a page of up to the maximum page size SHALL have
every reference filled whatever the number of distinct references it cites. A
reference that is no longer a current head by the time it is read SHALL leave
that authority's stub in place.

When the referenced reference is soft-removed, `reference` SHALL be `null`, with
or without the include. Authorities SHALL declare no descriptor `links`.

#### Scenario: The list carries the stub by default

- **WHEN** the authorities list is read with no `include`
- **THEN** each item's `reference` is `{ title, permid, href }`
- **AND** `title` is the referenced row's `reference->>'title'`
- **AND** `permid` is the referenced lineage's `permid`
- **AND** `href` is `<base>/api/v1/references/{permid}`

#### Scenario: The list fills the reference on request

- **WHEN** the authorities list is read with `include=reference`
- **THEN** each item's `reference`, without its `href`, equals the one item of
  `GET /api/v1/references?ids={permid}` for its `permid`
- **AND** it has no `legacyIDs`
- **AND** it carries `href` as the stub does

#### Scenario: The single read fills the reference by default

- **WHEN** an authority with a live referenced `refs` row is read by `permid`, with
  or without `include=reference`
- **THEN** `data.reference` is the full reference record plus `href`
- **AND** both responses have the same `data`

#### Scenario: Single and list reads agree

- **WHEN** an authority is read with `GET /api/v1/authorities/{permid}` and with
  `GET /api/v1/authorities?ids={permid}&include=reference`
- **THEN** the single read's `data` equals the list's one item

#### Scenario: A page citing more than 100 references

- **WHEN** a list page of authorities citing more than 100 distinct references is
  read with `include=reference`
- **THEN** every item's `reference` is filled
- **AND** the references were read in one query

#### Scenario: Untitled reference

- **WHEN** an authority's referenced `refs` head has no `title`
- **THEN** its stub is `{ permid, href }`, and its filled reference has no `title`
  key

#### Scenario: Removed authority reference is suppressed

- **WHEN** an authority's referenced `refs` head is soft-removed
- **THEN** `data.reference` is `null`, with or without `include=reference`

### Requirement: Collection and schema reads embed primary and additional references

A read of a `collections` or `schemas` resource (single or list item) SHALL
include a `primaryReference` field resolved from the main table's
`reference_id`, and an `additionalReferences` array resolved from the resource's
additional-references child table (`additional_collection_refs` keyed by
`collection_id`; `additional_schema_refs` keyed by `schema_id`).

Both declare them the same way, in their payload sources. `primaryReference` is
`link({ target: "references", label: "title" })`, resolved by `referencePermid`.
`additionalReferences` is an array of those links, resolved by `referenceLinks`.
Neither collections nor schemas SHALL declare descriptor `links`. The two SHALL
stay alike: the answer on the reference model applies to both.

Collections and schemas SHALL each declare two reference includes ("Named
includes", `resource-routes`), one per field: `primaryReference` and
`additionalReferences`, beside `legacyIDs` ("The `legacyIDs` include").

When a field's include is not in the read's include set, the field SHALL carry
link stubs. `primaryReference` SHALL be an object `{ title, permid, href }` of the
same shape as an authority's unfilled `reference`, or `null` when the primary
reference is soft-removed. The `title` key is left out when the reference has
none. `additionalReferences` SHALL be an array of those objects with soft-removed
references omitted, and it SHALL be `[]` when there are none.

When a field's include is in the read's include set, each stub in that field
SHALL instead be the referenced reference's record exactly as the references list
returns it (`GET /api/v1/references?ids={permid}`: every field of the reference
source's `out` variant that the record holds, except `legacyIDs`), plus `href`.
No other field SHALL be renamed or left out, and an untitled reference
SHALL have no `title` key. Filling SHALL NOT change which items
`additionalReferences` holds, their number or their order: a `null` primary stays
`null`, and soft-removed additional references stay omitted.

The single read's default include set SHALL be `{ primaryReference }`, for
collections and for the schema part of a schema read. `additionalReferences`
SHALL be in no default set. List defaults SHALL be empty, so list items,
including those of an `ids` read, carry stubs unless the request names the
include.

The references a page or a single read cites, across every requested reference
include, SHALL be read together in one read of the references' current heads.
Every stub SHALL be filled whatever the number of distinct references, including
more than the maximum page size. A reference that is no longer a current head by
the time it is read SHALL leave its stub in place.

`additionalReferences` SHALL be unordered, and SHALL carry one object per stored
child row. The read SHALL NOT filter or deduplicate the rows: the primary never
appears among them because no stored row cites it (`additional-refs-integrity`).
Whether order is real data awaits the collection reference model
(`docs/api-design-backlog.md`).

#### Scenario: Collection read includes primary and additional references

- **WHEN** a collection with a primary reference and two additional references
  is read with `GET /api/v1/collections?ids={permid}`
- **THEN** `data[0].primaryReference` is `{ title, permid, href }`
- **AND** `data[0].additionalReferences` is an array of two `{ title, permid, href }`
  objects

#### Scenario: The single read fills the primary reference by default

- **WHEN** a collection with a live primary reference is read by `permid`, with or
  without `include=primaryReference`
- **THEN** `data.primaryReference`, without its `href`, equals the one item of
  `GET /api/v1/references?ids={permid}` for its `permid`
- **AND** it carries `href` as the stub does
- **AND** `data.additionalReferences` holds stubs
- **AND** both responses have the same `data`

#### Scenario: Single and list reads agree

- **WHEN** a collection is read with `GET /api/v1/collections/{permid}` and with
  `GET /api/v1/collections?ids={permid}&include=primaryReference`
- **THEN** the single read's `data` equals the list's one item

#### Scenario: The list fills additional references on request

- **WHEN** the collections list is read with `include=additionalReferences`
- **THEN** each item of each record's `additionalReferences`, without its `href`,
  equals the one item of `GET /api/v1/references?ids={permid}` for its `permid`
- **AND** each record's `additionalReferences` has the same length and order as
  without the include
- **AND** `primaryReference` is still a stub

#### Scenario: Both includes read the references once

- **WHEN** a list page of collections is read with
  `include=primaryReference,additionalReferences`
- **THEN** both fields are filled
- **AND** the references were read in one query

#### Scenario: A page citing more than the maximum page size

- **WHEN** a list page of collections citing more than 1,000 distinct references
  in `additionalReferences` is read with `include=additionalReferences`
- **THEN** every item of every record's `additionalReferences` is filled

#### Scenario: The primary is not among the additional references

- **WHEN** a collection or schema is read, with or without either include
- **THEN** no item of `data.additionalReferences` has the `permid` of
  `data.primaryReference`

#### Scenario: Schema read includes primary and additional references

- **WHEN** a schema with a primary reference and additional references is read by
  `permid`
- **THEN** `data.primaryReference` is the full reference record plus `href`
- **AND** `data.additionalReferences` holds stubs of the same shape as on a
  collection, each carrying `href`
- **AND** the schema's nested characters and states are present

#### Scenario: Schema list fills on request

- **WHEN** the schemas list is read with `include=primaryReference,additionalReferences`
- **THEN** each record's `primaryReference` and each item of its
  `additionalReferences` is the full reference record plus `href`

#### Scenario: No additional references yields an empty array

- **WHEN** a collection or schema has a primary reference but no additional
  references, read with or without `include=additionalReferences`
- **THEN** `data.additionalReferences` is `[]`

#### Scenario: Removed references are suppressed

- **WHEN** a collection's or schema's primary reference is soft-removed, or any
  of its additional references is soft-removed
- **THEN** the soft-removed primary resolves to `null`, with or without
  `include=primaryReference`
- **AND** soft-removed additional references are omitted from
  `data.additionalReferences`, with or without `include=additionalReferences`

#### Scenario: Untitled schema reference

- **WHEN** a schema's primary reference has no title
- **THEN** its stub is `{ permid, href }`, and its filled reference has no `title`
  key

### Requirement: Enriched references are embedded in data with a navigable href

Enriched links SHALL be embedded as domain fields within `data` (not within the
envelope `links`), and each link object SHALL carry an `href` pointing at the
target lineage's read URL so the same object is navigable in both single reads
and list items. That URL SHALL be absolute: the public base URL
(`api-foundation`) followed by the target's path. For links targeting the
`references` group it is `<base>/api/v1/references/{permid}`. The `href` SHALL be
hydrated at the route/envelope boundary from the resolved `permid`; the
persistence layer SHALL emit only the label and `permid` and SHALL NOT construct
URLs. Hydration SHALL derive `href`
only from link objects already filtered for soft-removal, so no `href` can point
at a suppressed resource.

#### Scenario: Reference objects carry a resolvable href

- **WHEN** any enriched reference object is returned
- **THEN** it includes `href` equal to `<base>/api/v1/references/{permid}` for its
  `permid`

#### Scenario: Persistence layer is HTTP-agnostic

- **WHEN** the read repository produces a reference
- **THEN** it yields `{ title, permid }` without an `href`
- **AND** the `href` is added only at the route/envelope boundary

### Requirement: References resolve to the current head of the referenced lineage

Reference resolution SHALL read `title` and `permid` directly from the row a
resource's `reference_id` (and its additional-references join rows) point at,
yielding the current head's `title` and the lineage's stable `permid` without
separate version resolution. This is sound because the backend version triggers
swing inbound foreign keys to the new head on every re-version, so those FKs
always point at the current head of the referenced lineage.

#### Scenario: Edited reference is reflected on re-read

- **WHEN** a referenced reference is edited (a new version is created) and the
  citing resource is read again
- **THEN** the embedded reference's `title` reflects the new head version
- **AND** its `permid` is unchanged

#### Scenario: Edited citing resource retains its additional references

- **WHEN** a collection or schema is edited (a new version is created) and read
  again
- **THEN** its `additionalReferences` are still present, resolved via the join
  table swung to the new head

### Requirement: Stub reads expose the enriched shape

The stubbed `authorities`, `collections`, and `schemas` responses SHALL include
the same reference fields (`reference`, or `primaryReference` +
`additionalReferences`) when no PostgreSQL connection is configured and reads
fall back to stub data, so the response shape is identical whether or not a
database is present. With no database there is nothing to fill a link from, so
an include such as `include=reference` SHALL be accepted and the stub's link
returned unfilled. The `authorities`, `collections` and `schemas` stubs SHALL be
payloads in their sources' shapes, carrying only fields their sources declare. The
schema single-read stub's character and state nodes SHALL likewise be in the
character and state sources' shapes.

#### Scenario: Stub authority carries a reference field

- **WHEN** authorities are read with no database configured
- **THEN** the stub `data` includes a `reference` object of the enriched shape
- **AND** it carries no field the authority source does not declare

#### Scenario: Stub collection and schema carry primary and additional references

- **WHEN** collections or schemas are read with no database configured
- **THEN** the stub `data` includes `primaryReference` and `additionalReferences`
  fields of the enriched shape

#### Scenario: Stub collection follows its source

- **WHEN** collections are read with no database configured
- **THEN** the stub `data` carries its country and state under
  `location.toponym.administrativeArea`, not as top-level `country` and `state`
- **AND** it carries no field the collection source does not declare

#### Scenario: Stub schema follows its source

- **WHEN** schemas are read with no database configured
- **THEN** the stub `data` carries no field the schema source does not declare,
  apart from the single read's `characters` tree
- **AND** its state node carries `quantitative`

#### Scenario: An include on a stub read leaves the stub link

- **WHEN** authorities are read with `include=reference` and no database configured
- **THEN** the system responds with HTTP 200
- **AND** the stub `data` carries its `reference` link unfilled

### Requirement: A filled link is its target's list record, and a target include adds one field

A link include ("Named includes", `resource-routes`) whose name ends at the link SHALL replace each
stub it fills with the target's record exactly as the target's list returns it as an item of `data`
for that permid (`GET /api/v1/<target>?ids=<permid>`). That record SHALL carry everything the target
route adds to it: the `href` of each of its own links, and its reverse relations (a filled
collection's `occurrences: { count, href }`). The filled object SHALL also carry its own `href`.

A link include whose name continues past the link with an include of the target (`<link>.<target
include>`, as `acceptedTaxon.containingTaxa`) SHALL NOT fill the link. It SHALL keep the stub and
add to it the one field the target include is named for, exactly as that field appears on the
target's list item read with that include (`GET /api/v1/<target>?ids=<permid>&include=<target
include>`), with every `href` the target route adds inside it (each chain entry's). The stub keeps
its own fields and `href`; nothing else of the target's record is added.

The target's single-read default include set SHALL NOT apply to a filled record: filling is one
level deep, so a filled collection's `primaryReference` is a stub. The one exception is `authority` on
taxa, declared to read the authority with its own `reference` include: the filled record is the item
`GET /api/v1/authorities?ids=<permid>&include=reference` returns, so that the reference always comes
with the `publishedInReference` that qualifies it (`taxa-reads`, "Taxa authority include"). Nor SHALL a filled record carry a
field that only one of the target's includes adds (`legacyIDs`, a reference's `citedBy`), even when
the request names that include for the citing record.

A link include SHALL reach a link that is a property of an object embedded in the record
(`identification.reference` on occurrences); an embedded object that is `null` or absent SHALL be
skipped, like a `null` link.

The links a read fills SHALL be read in one read per target and include of it (or none), across every
requested include into it, whatever the number of distinct permids. A permid that read does not
return SHALL leave its stub in place, with no field added.

#### Scenario: A filled collection is the collections list item

- **WHEN** an occurrence is read with `include=collection`
- **THEN** its `collection`, without its `href`, equals the one item of
  `GET /api/v1/collections?ids={permid}` for the collection's permid
- **AND** its `collection.primaryReference` is a stub with an `href`
- **AND** its `collection.occurrences` has a `count` and an `href`

#### Scenario: A target include adds its field to the stub

- **WHEN** an occurrence is read with `include=acceptedTaxon.containingTaxa`
- **THEN** its `acceptedTaxon` has exactly `permid`, `name`, `href` and `containingTaxa`
- **AND** its `containingTaxa` equals that of the one item of
  `GET /api/v1/taxa?ids={permid}&include=containingTaxa`

#### Scenario: Two includes into one target share a read

- **WHEN** a page of occurrences is read with `include=reference,identification.reference`
- **THEN** the references both fields cite are read in one read of the references' current heads

#### Scenario: A taxon's authority is filled with its reference

- **WHEN** a taxon is read in a list with `include=authority`
- **THEN** its `authority`, without its `href`, equals the one item of
  `GET /api/v1/authorities?ids={permid}&include=reference` for the authority's permid

#### Scenario: The citing record's own includes do not reach a filled record

- **WHEN** an occurrence is read with `include=collection,legacyIDs`
- **THEN** the occurrence carries `legacyIDs`, and its `collection` does not
