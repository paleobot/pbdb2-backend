## MODIFIED Requirements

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

Collections and schemas SHALL each declare two include names ("Named includes",
`resource-routes`), one per field: `primaryReference` and
`additionalReferences`.

When a field's include is not in the read's include set, the field SHALL carry
link stubs. `primaryReference` SHALL be an object `{ title, permid, href }` of the
same shape as an authority's unfilled `reference`, or `null` when the primary
reference is soft-removed. The `title` key is left out when the reference has
none. `additionalReferences` SHALL be an array of those objects with soft-removed
references omitted, and it SHALL be `[]` when there are none.

When a field's include is in the read's include set, each stub in that field
SHALL instead be the referenced reference's record exactly as
`GET /api/v1/references/{permid}` returns it as `data` (every field of the
reference source's `out` variant that the record holds, `legacyIDs` included),
plus `href`. No field SHALL be renamed or left out, and an untitled reference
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
child row. A row citing the primary reference SHALL be returned like any other,
so the primary usually appears in both fields: Classic's `secondary_refs`, which
`additional_collection_refs` copies, lists it there, and the one
`additional_schema_refs` row on localhost repeats its schema's primary too. Whether that changes awaits the
collection reference model (`docs/api-design-backlog.md`).

#### Scenario: Collection read includes primary and additional references

- **WHEN** a collection with a primary reference and two additional references
  is read with `GET /api/v1/collections?ids={permid}`
- **THEN** `data[0].primaryReference` is `{ title, permid, href }`
- **AND** `data[0].additionalReferences` is an array of two `{ title, permid, href }`
  objects

#### Scenario: The single read fills the primary reference by default

- **WHEN** a collection with a live primary reference is read by `permid`, with or
  without `include=primaryReference`
- **THEN** `data.primaryReference`, without its `href`, equals the `data` of
  `GET /api/v1/references/{permid}` for its `permid`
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
  equals the `data` of `GET /api/v1/references/{permid}` for its `permid`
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

#### Scenario: The primary repeats as stored

- **WHEN** a collection's child rows include one citing its primary reference
- **THEN** that reference appears both as `data.primaryReference` and as an item
  of `data.additionalReferences`, with or without either include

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
