## MODIFIED Requirements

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
level deep, so a filled collection's `primaryReference` is a stub. Nor SHALL a filled record carry a
field that only one of the target's includes adds (`legacyIDs`, a reference's `citedBy`), even when
the request names that include for the citing record.

A link include SHALL reach a link that is a property of an object embedded in the record
(`identification.reference` on occurrences); an embedded object that is `null` or absent SHALL be
skipped, like a `null` link.

The links a read fills SHALL be read in one read per target and target include (or none), across every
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

#### Scenario: The citing record's own includes do not reach a filled record

- **WHEN** an occurrence is read with `include=collection,legacyIDs`
- **THEN** the occurrence carries `legacyIDs`, and its `collection` does not
