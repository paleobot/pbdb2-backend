# payload-schema-variants Specification

## Purpose
Derive every payload schema in use (`db`, `in-create`, `patch-guard`, `out`) from one annotated source per entity (`payloadSchemas/*.schema.js`), and split and merge payloads between the API shape and their storage (jsonb, columns, child rows) using the same annotations (`x-storage`, `readOnly`, `x-create`) and named codecs. PATCH follows merge-then-validate (`payloadSchemas/DESIGN_NOTES.md`).
## Requirements
### Requirement: One annotated source per converted entity
`payloadSchemas/collection.schema.js`, `payloadSchemas/specimen.schema.js`, `payloadSchemas/person.schema.js`, `payloadSchemas/reference.schema.js`, `payloadSchemas/authority.schema.js`, `payloadSchemas/schema.schema.js`, `payloadSchemas/character.schema.js`, `payloadSchemas/state.schema.js` and `payloadSchemas/taxon.schema.js` SHALL each export a single annotated source schema describing the entity object as the API sees it. The object SHALL NOT be wrapped in a `{ collection }`, `{ specimen }`, `{ person }`,
`{ reference }`, `{ authority }`, `{ schema }`, `{ character }`, `{ state }` or `{ taxon }` envelope. None of the nine files SHALL export a hand-maintained variant
(`collectionMigrationSchema`, `completeCollectionProperties`, `personSchema`, `referenceSchema`,
`authoritySchema`, `schemaSchema`, `characterSchema`, `stateSchema`, `createSchema`, `editSchema`, `patchSchema`, `getSchema`), fastify `response` blocks, or
`getPropertiesForPubType`. Every variant SHALL be obtained through `deriveVariant`.

#### Scenario: No hand-maintained variants remain
- **WHEN** the nine modules are imported
- **THEN** each exposes only its annotated source (plus optional non-schema helpers), and none of the listed names is exported

#### Scenario: Person source is not enveloped
- **WHEN** `payloadSchemas/person.schema.js` is imported
- **THEN** it exports `personSource`, whose `properties` are the person's own fields, and it does not export `personSchema`

#### Scenario: Reference source is not enveloped
- **WHEN** `payloadSchemas/reference.schema.js` is imported
- **THEN** it exports `referenceSource`, whose `properties` are the reference's own fields, with no `reference` wrapper and no `allowDuplicate`, and it does not export `referenceSchema` or `getSchema`

#### Scenario: Authority source is not enveloped
- **WHEN** `payloadSchemas/authority.schema.js` is imported
- **THEN** it exports `authoritySource` (and `default`), whose `properties` are the authority's own fields with no `authority` wrapper, and it does not export `authoritySchema`

#### Scenario: Schema source is not enveloped
- **WHEN** `payloadSchemas/schema.schema.js` is imported
- **THEN** it exports `schemaSource` (and `default`), whose `properties` are the schema's own fields with no `schema` wrapper, and it does not export `schemaSchema`

#### Scenario: Character and state sources are not enveloped
- **WHEN** `payloadSchemas/character.schema.js` and `payloadSchemas/state.schema.js` are imported
- **THEN** they export `characterSource` and `stateSource` respectively (each also as `default`), whose `properties` are the entity's own fields with no `character` or `state` wrapper, and neither exports `characterSchema` or `stateSchema`

### Requirement: Annotation vocabulary
Sources SHALL use these annotations:
- `x-enumFrom`: defined by the payload-schema-enums capability.
- `x-storage` on a property: the property is not stored in the entity's jsonb. Its value is `{ column: <name> }`, `{ column: <name>, codec: <name> }`, or `{ table: <name>, codec: <name> }`.
- `readOnly: true` (standard JSON Schema) on a property: the value is supplied by the server and accepted in no input. `readOnly` MAY appear at any depth. A property is server-supplied when the server assigns it (`permid`, `legacyIDs`, person `totalHours`) or when it is resolved from another resource (a link's label and `href`).
- `x-link: { target, label }` on a property, or on the `items` of an array property: the value, or each item, is a link to a resource of route group `target`, embedding that resource's `label` field. It SHALL be declared only through the `link` helper.
- `x-create` on an object schema: a subschema applied at that node only in the `in-create` variant.

`readOnly` and `x-storage` SHALL be independent. For the collection and specimen sources:
- `permid` SHALL carry both.
- `legacyIDs` SHALL carry `readOnly` only.
- collection `location.coordinates.latitude` and `longitude` SHALL carry `x-storage: { column: "location", codec: "wgs84Point" }`.
- collection `primaryReference` SHALL be a link property carrying `x-storage: { column: "reference_id", codec: "referencePermid" }` and no `readOnly` of its own.
- collection `additionalReferences` SHALL be an array whose `items` are links, carrying `x-storage: { table: "additional_collection_refs", codec: "referenceLinks" }` and no `readOnly` of its own.

For the person source:
- `permid` SHALL carry both, as on the other two.
- `legacyIDs` SHALL carry `readOnly` only.
- `totalHours` SHALL carry `readOnly` and `x-storage: { column: "total_hours" }`.
- `role` SHALL carry `x-storage: { column: "role_id", codec: "roleName" }` and no `readOnly`.
- `authorizer` SHALL carry `x-storage: { column: "authorizer_person_id", codec: "personPermid" }` and no `readOnly`.
- `active` SHALL carry `x-storage: { column: "active" }` and no `readOnly`.

For the authority source:
- `permid` SHALL carry both.
- `legacyIDs` SHALL carry `readOnly` only.
- `reference` SHALL be a link property (`x-link: { target: "references", label: "title" }`) carrying `x-storage: { column: "reference_id", codec: "referencePermid" }` and no `readOnly` of its own. Its `title` and `href` are read-only.

For the schema source:
- `permid` SHALL carry both, as on collection and specimen.
- `legacyIDs` SHALL carry `readOnly` only.
- `primaryReference` SHALL be a link property carrying `x-storage: { column: "reference_id", codec: "referencePermid" }` and no `readOnly` of its own, as on collection.
- `additionalReferences` SHALL be an array whose `items` are links, carrying `x-storage: { table: "additional_schema_refs", codec: "referenceLinks" }` and no `readOnly` of its own, as on collection.

For the character and state sources:
- `permid` SHALL carry both.
- `legacyIDs` SHALL carry `readOnly` only.
- state `quantitative` SHALL carry `x-storage: { column: "quantitative" }` and no `readOnly`.

`readOnly` marks a value the server supplies, not one only a privileged caller may set. `role`, `authorizer`
and `active` are settable by an authorized caller, and which callers those are is a route concern that JSON
Schema cannot express; marking them `readOnly` would make them unsettable by anyone, because `in-create`
removes them and `patch-guard` rejects them. The person source SHALL define no `password` property and no
`createdAt` property.

#### Scenario: Read-only yet stored in jsonb
- **WHEN** the collection source is inspected at `legacyIDs`
- **THEN** it has `readOnly: true` and no `x-storage`

#### Scenario: Stored elsewhere yet writable
- **WHEN** the collection source is inspected at `location.coordinates.latitude`
- **THEN** it has `x-storage` naming the `location` column and the `wgs84Point` codec, and no `readOnly`

#### Scenario: Nested read-only accepted
- **WHEN** the authority source marks `reference.title` and `reference.href` as `readOnly`
- **THEN** every variant derives without error

#### Scenario: A link is writable while its label is not
- **WHEN** the authority source is inspected at `reference`
- **THEN** `reference` carries `x-link` and `x-storage` and no `readOnly`, and `reference.title` and `reference.href` carry `readOnly`

#### Scenario: A link on array items
- **WHEN** the collection source is inspected at `additionalReferences`
- **THEN** `x-storage` sits on the array and `x-link` on its `items`, and neither node carries `readOnly`

#### Scenario: Privileged but writable
- **WHEN** the person source is inspected at `role`, `authorizer` and `active`
- **THEN** none of them carries `readOnly`, and each carries `x-storage`

#### Scenario: Person read-only set
- **WHEN** the person `patch-guard` variant is derived
- **THEN** its `propertyNames.not.enum` is exactly `permid`, `legacyIDs` and `totalHours`

#### Scenario: Credentials are not a payload field
- **WHEN** the person source is inspected
- **THEN** it defines no `password` property, because credentials are handled by a separate flow, and no `createdAt` property, matching collection and specimen

### Requirement: Variants are derived by a pure function
`deriveVariant(source, variant)` SHALL accept `variant` ∈ {`db`, `in-create`, `patch-guard`, `out`}, return a new schema, and SHALL NOT modify `source`. It SHALL apply its rules recursively through `properties`, `items`, `allOf`, `anyOf`, `oneOf`, `if`, `then`, and `else`. Each variant SHALL have `$id` `https://pbdb2.example.com/schemas/<entity>.<variant>.json`. `db`, `in-create`, and `out` SHALL keep `unevaluatedProperties: false` at the entity root. Any other variant name SHALL throw.

A source whose root declares `readOnly: true` has no write path. For such a source `deriveVariant` SHALL throw for `in-create` and `patch-guard`, naming the source as read-only, and SHALL derive `db` and `out` as for any source.

#### Scenario: Source untouched
- **WHEN** all four variants are derived from the collection source
- **THEN** a deep comparison of the source before and after shows no change

#### Scenario: Unknown variant
- **WHEN** `deriveVariant(source, 'in-update')` is called
- **THEN** it throws listing the four valid variant names

#### Scenario: A read-only source has no write variants
- **WHEN** `deriveVariant(taxonSource, 'in-create')` or `deriveVariant(taxonSource, 'patch-guard')` is called
- **THEN** it throws, naming the taxon source as read-only
- **AND** `deriveVariant(taxonSource, 'out')` returns the response schema

### Requirement: The `db` variant describes the jsonb at rest
The `db` variant SHALL:
- remove every property carrying `x-storage`, and remove its name from any `required` list;
- keep `readOnly` properties that carry no `x-storage`;
- keep base `required` lists;
- drop every `x-create`;
- keep both resolved and inline enums.

#### Scenario: Column-backed fields absent
- **WHEN** the collection `db` variant is derived
- **THEN** it has no `permid`, `primaryReference`, `additionalReferences`, `location.coordinates.latitude`, or `location.coordinates.longitude` property, yet keeps `location.coordinates.basis` and `altitude`

#### Scenario: Stored jsonb with a stored-elsewhere key fails
- **WHEN** a collection payload containing a top-level `permid` is validated against the `db` variant
- **THEN** validation fails on the unevaluated property

#### Scenario: Create-only rules not applied
- **WHEN** a collection payload with `admin0: "US"` and no `admin1` is validated against the `db` variant
- **THEN** validation passes

### Requirement: The `in-create` variant enforces create-time completeness
The `in-create` variant SHALL:
- remove every `readOnly` property, at any depth, and remove its name from the `required` list of the node that declared it;
- keep `x-storage` properties;
- keep base `required` lists;
- merge each node's `x-create` into that node as an `allOf` entry.

For the collection source, `x-create` SHALL:
- at the root, require `context` and `primaryReference`;
- at `location.coordinates`, require `latitude` and `longitude`;
- at `ages.measurements[]`, require `error` and `method`;
- at `location.toponym.administrativeArea`, carry `if: { required: ["admin0"], properties: { admin0: { enum: ["US","CN","RU","AU","CA"] } } }, then: { required: ["admin1"] }`.

#### Scenario: Read-only field rejected on create
- **WHEN** a create payload includes `permid` or `legacyIDs`
- **THEN** validation fails on the unevaluated property

#### Scenario: A link's label rejected on create
- **WHEN** an authority create body carries `reference: { permid: "<p>", title: "x" }`
- **THEN** validation fails on `/reference/title`, and `reference: { permid: "<p>" }` passes

#### Scenario: A link item's label rejected on create
- **WHEN** a collection create body carries `additionalReferences: [{ permid: "<p>", title: "x" }]`
- **THEN** validation fails on `/additionalReferences/0/title`, and `additionalReferences: [{ permid: "<p>" }]` passes

#### Scenario: Primary reference required on create
- **WHEN** an otherwise complete collection create body has no `primaryReference`
- **THEN** validation fails requiring it, and the same body with `primaryReference` and no `additionalReferences` passes

#### Scenario: admin1 required for listed countries
- **WHEN** a create payload has `location.toponym.administrativeArea: { admin0: "CA" }`
- **THEN** validation fails requiring `admin1`

#### Scenario: admin1 optional elsewhere
- **WHEN** a create payload has `location.toponym.administrativeArea: { admin0: "FR" }` and is otherwise complete
- **THEN** validation passes

### Requirement: The `patch-guard` variant screens a JSON Merge Patch body
The `patch-guard` variant SHALL be exactly `{ $id, type: "object", propertyNames: { not: { enum: [<names of the source's root readOnly properties>] } } }`. When the source has no root `readOnly` properties, `propertyNames` SHALL be omitted. Nested `readOnly` properties are not named in the guard. How a PATCH that touches one is rejected is a write-path decision outside this change: the merged-document check can't catch it, because step 3 would remove the field first.

PATCH follows merge-then-validate (`payloadSchemas/DESIGN_NOTES.md`):
1. the stored parts are `merge`d into a full document;
2. the patch is applied to it;
3. `readOnly` properties are removed;
4. the result is validated as a whole document;
5. it is `split` for writing.

Which variant validates the merged document is an API policy decision outside this change. No variant validates a patch body field by field.

The guard is needed because step 3 would otherwise silently hide a patch that tries to change a root `readOnly` property.

#### Scenario: Ordinary patch passes the guard
- **WHEN** the patch `{ "location": { "scale": "outcrop" }, "akaName": null }` is checked against the collection `patch-guard`
- **THEN** validation passes

#### Scenario: Read-only key rejected
- **WHEN** the patch `{ "legacyIDs": { "oldpbdbID": "1" } }` or `{ "permid": "…" }` is checked
- **THEN** validation fails naming the property

#### Scenario: Non-object body rejected
- **WHEN** the patch body is `[]` or `"x"`
- **THEN** validation fails

#### Scenario: Stored-elsewhere fields are patchable
- **WHEN** the patch `{ "location": { "coordinates": { "latitude": 10, "longitude": 20 } } }` is checked
- **THEN** validation passes

#### Scenario: Nested read-only is not a guard concern
- **WHEN** the authority `patch-guard` variant is derived
- **THEN** its `propertyNames.not.enum` is exactly `permid` and `legacyIDs`

### Requirement: The `out` variant describes a full response
The `out` variant SHALL:
- keep all properties, including `x-storage` and `readOnly` ones;
- keep base `required` lists;
- drop every `x-create`;
- remove `enum` from every schema that carries `x-enumFrom`, keeping the `x-enumFrom` annotation;
- keep inline enums;
- allow `null` for every **property** carrying `x-link`, meaning the linked resource has been removed. No other variant allows it. A link schema reached through `items` SHALL NOT allow `null`, because a removed item is omitted, not nulled.

#### Scenario: Dictionary value removed after storage
- **WHEN** a stored collection holds a `lithology` value that is no longer in `dictionaries.lithologies`, and its merged response is validated against `out`
- **THEN** validation passes

#### Scenario: Column-backed fields present
- **WHEN** the collection `out` variant is derived
- **THEN** it defines `permid`, `primaryReference`, `additionalReferences`, `latitude`, and `longitude`

#### Scenario: A removed link target
- **WHEN** an authority response has `reference: null`, or a collection response has `primaryReference: null`
- **THEN** it is valid against `out`, and a create body with that link `null` is invalid against `in-create`

#### Scenario: A null link item
- **WHEN** a collection response has `additionalReferences: [null]`
- **THEN** it is invalid against `out`

### Requirement: Split and merge are driven by `x-storage`
`split(source, payload, ctx)` SHALL return `{ jsonb, columns, children }`:
- `jsonb` is the payload with every `x-storage` property removed;
- `columns` maps column names to storage values;
- `children` maps child table names to arrays of rows.

`merge(source, { jsonb, columns, children }, ctx)` SHALL be its inverse. A property with `x-storage.column`
and no codec SHALL map one-to-one to that column. A codec SHALL receive all sibling properties that name it
and produce one storage value or one set of child rows, and SHALL provide the inverse for `merge`. `ctx` is
the codec context defined below; it SHALL be optional, and a codec that declares no sources SHALL ignore it.

A codec serving a single property SHALL receive:
- that property's name as `storage.property`, and SHALL read and emit the value under that name;
- the property's `x-link`, or its `items`' `x-link`, as `storage.link`.

A codec serving several properties (`wgs84Point`) receives neither, and names its own keys.

For any payload valid against `in-create`, the `jsonb` returned by `split` SHALL be valid against `db`. For
any stored row, `split(merge(row))` with root `readOnly` properties removed SHALL equal the row after codec
normalization. A codec SHALL ignore the nested read-only fields it emitted on merge, such as a link's label.

#### Scenario: Split yields valid jsonb
- **WHEN** a payload valid against the collection `in-create` variant is split
- **THEN** the returned `jsonb` validates against the collection `db` variant

#### Scenario: Unknown codec
- **WHEN** a source names a codec absent from the registry
- **THEN** `split` and `merge` throw naming the codec

#### Scenario: Context-free codecs are unaffected
- **WHEN** a collection payload is split and merged with no `ctx` argument
- **THEN** `wgs84Point` behaves exactly as before, and the reference codecs throw for want of a context

#### Scenario: Authority round trip ignores the label
- **WHEN** a stored authority is merged (yielding `reference: { permid, title }`), its root read-only properties are removed, and the result is split
- **THEN** `columns.reference_id` equals the stored value

#### Scenario: One codec under two property names
- **WHEN** an authority and a collection are merged
- **THEN** `referencePermid` emits the authority's `reference` and the collection's `primaryReference`

#### Scenario: Collection round trip with a repeated primary
- **WHEN** a stored collection with `reference_id = 7` and child rows citing 7 and 12 is merged, and the result is split
- **THEN** `columns.reference_id` is `"7"` and the child rows cite 7 and 12, in their stored order

### Requirement: A codec declares the lookup sources it needs
A codec that cannot be computed from the payload alone SHALL declare a `sources` array. Each entry SHALL be
`{ table: <qualified name>, key: <column>, value: <column> }`, naming a table to read and the two columns
that form the mapping. It MAY carry `versioned: true` to declare that the table holds a succession lineage,
and either `payload: <column>`, naming the table's jsonb column from which link labels are read as keys, or
`labelColumns: true`, declaring that link labels are plain columns of the table (a derived table with no
jsonb, such as `taxa`).
`x-storage` SHALL NOT carry the lookup's table or columns: the annotation keeps the three forms the annotation
vocabulary defines, and the codec is what knows its own source.

`collectCodecSources(source)` SHALL walk the source's `x-storage` codecs and return the union of their
declared sources, with duplicates removed. For a property that carries `x-link`, or whose `items` carry it,
the returned source SHALL carry `labels` listing that link's `label`. Duplicates SHALL be identified by
`table`, `key` and `value`, and their `labels` lists SHALL be merged. A source carrying `labels` SHALL
declare `payload` or `labelColumns`, and SHALL NOT declare both.

`codecKeyColumns(source)` SHALL return, per looked-up table, the `x-storage` columns whose values are that
source's keys, so that a caller reading rows in batches can build its selection by following the annotations
rather than by naming the columns itself. A codec whose `x-storage` names a child table rather than a column
contributes nothing. A looked-up table that any such codec in the source also reads SHALL be left out of the
map entirely, even when another codec reads it through a column, because some of its keys live in child rows.
A caller SHALL read such a source in full rather than per batch. `codecKeySites` is the function that also
reports child-row keys.

When a property carries both `x-enumFrom` and a codec declaring a source in the `dictionaries` schema, the
two SHALL name the same table. Source validation SHALL throw naming the property when they do not, because
the accepted values and the stored key would otherwise be free to drift apart.

#### Scenario: Sources collected from the source schema
- **WHEN** `collectCodecSources(personSource)` is called
- **THEN** it returns the `dictionaries.roles` and `persons` entries declared by `roleName` and `personPermid`, each once

#### Scenario: A link asks for its label
- **WHEN** `collectCodecSources(authoritySource)` is called
- **THEN** it returns one `refs` source carrying `payload: "reference"` and `labels: ["title"]`

#### Scenario: Link items ask for their label
- **WHEN** `collectCodecSources(collectionSource)` is called
- **THEN** it returns one `refs` source carrying `payload: "reference"` and `labels: ["title"]`, shared by `primaryReference` and `additionalReferences`

#### Scenario: Annotation carries no lookup detail
- **WHEN** the person source is inspected at `role`
- **THEN** its `x-storage` is exactly `{ column: "role_id", codec: "roleName" }`

#### Scenario: Enum and codec disagree
- **WHEN** a property carries `x-enumFrom: { table: "genders", column: "name" }` and a codec declaring `dictionaries.roles`
- **THEN** source validation throws naming that property

#### Scenario: A child-table codec offers no key columns
- **WHEN** `codecKeyColumns(collectionSource)` is called
- **THEN** it returns no entry for `refs`, although `primaryReference` names `reference_id`, because `referenceLinks` reads `refs` through `additional_collection_refs` rows

#### Scenario: A column-labelled source
- **WHEN** `collectCodecSources(identificationSource)` is called
- **THEN** it returns a `taxa` source carrying `labelColumns: true` and `labels: ["name"]`, and a `refs` source carrying `payload: "reference"` and `labels: ["title"]`

#### Scenario: Both label forms declared
- **WHEN** a codec source declares both `payload` and `labelColumns`
- **THEN** source validation throws naming the codec

### Requirement: The codec context is loaded per selection and applied purely
`loadCodecContext(pg, sources, selection, reuse)` SHALL return a `Map` from each source's table name to
`{ byKey, byValue }` lookup maps, both populated from one read per source. The same read SHALL also populate:
- `labels`, a `Map` from key to `{ <label>: <value> }`, when the source carries `labels`. Each label is read as `"<payload>"->>'<label>'`, or as the column `"<label>"` when the source declares `labelColumns`, and left out when NULL;
- `removed`, a `Set` of the keys whose rows are soft-removed, when the source is `versioned`.

A source declaring `versioned: true` SHALL be read with its superseded rows excluded, so that both `byKey` and
`byValue` are built from lineage heads only. On such a table many rows share one permid and `value → key` is
not a function; only the head restriction makes it one. Excluding superseded rows from `byKey` as well is
deliberate: foreign keys into a versioned table always denote the head, so nothing is lost, and a stored id
that does not resolve is a violated invariant that SHALL surface as a throw rather than resolve quietly.
Soft-removed heads SHALL NOT be excluded: they stay in `byKey` and `byValue` and are listed in `removed`, so
that a codec ignoring `removed` resolves exactly as before, and a codec that cares decides what a removed
target means.

`reuse` SHALL be an already-loaded context that seeds the result, and a source whose table it already holds
SHALL NOT be read again. Each call SHALL return a new `Map`, so that one batch's selection never accumulates
into the next one's.

`selection` SHALL name, per source, the column being restricted on and the values to restrict to, so that the
table is read by `WHERE <column> = ANY($1)` rather than in full. The restriction SHALL be expressible in
either direction: on the source's `key` column, which is what `merge` needs when it starts from a stored
column, and on its `value` column, which is what `split` needs when it starts from a payload — resolving a
permid to a `refs.id`, for instance, restricts on `permid`. A source omitted from `selection` SHALL be read
in full.

A source whose table is in the `dictionaries` schema SHALL be read once per run, in full, and SHALL NOT be
restricted per batch: these are curated vocabularies, and `dictionaries.roles` holds six rows. For every other
source the caller SHALL decide: one it can build a selection for SHALL be restricted per batch, so that
iterating a large table never loads more of a looked-up table than the batch references; one it cannot SHALL
be pre-loaded once for the run. Size is not the criterion — a lookup table is what is loaded, and it is
routinely far smaller than the number of rows citing it.

`split` and `merge` SHALL perform no I/O. A caller SHALL be able to supply a hand-built `Map` in place of a
loaded one, so that codecs are testable without a database, as `applyEnums` already is.

A codec SHALL throw, naming the codec and the unresolved value, when the context lacks a mapping it needs.

#### Scenario: Selection restricts an entity source
- **WHEN** the audit resolves a batch of 5,000 rows against the `persons` source
- **THEN** one query reads only the `persons` ids appearing in that batch

#### Scenario: Restriction in the value direction
- **WHEN** a caller is about to `split` payloads naming references by permid
- **THEN** it may select on the source's `value` column, and `refs` is read by `WHERE permid = ANY($1)`

#### Scenario: One read serves both directions
- **WHEN** a batch is merged and then split back
- **THEN** no second query is issued for the return direction, because the read that populated `byKey` populated `byValue`

#### Scenario: Dictionary source is not batched
- **WHEN** an audit of 275,554 collections runs in 5,000-row batches against a source in `dictionaries`
- **THEN** that source is read once for the run and passed to each batch as `reuse`, not read once per batch

#### Scenario: Versioned source resolves to the head
- **WHEN** a permid is held by both a superseded ref and its head
- **THEN** the context maps that permid to the head's `id`, and the superseded row appears in neither map

#### Scenario: Unversioned source is not filtered
- **WHEN** a source does not declare `versioned`
- **THEN** no succession filter is applied, and a source such as `persons` resolves by its `UNIQUE` permid alone

#### Scenario: Labels loaded with the keys
- **WHEN** the authority sources are loaded for a page citing two refs, one with a title and one without
- **THEN** one query reads both rows, `labels` holds `{ title }` for the first and `{}` for the second

#### Scenario: A removed head is marked, not dropped
- **WHEN** the head ref at `id = 7` is soft-removed and the `refs` source is loaded
- **THEN** `byKey` still maps `7` to its permid, and `removed` contains `7`

#### Scenario: Selection columns follow the annotations
- **WHEN** `codecKeyColumns(personSource)` is called
- **THEN** it maps `dictionaries.roles` to `role_id` and `persons` to `authorizer_person_id`, the columns `x-storage` names for the two codecs

#### Scenario: Tests resolve from fixtures
- **WHEN** a test calls `split(personSource, payload, fixtureContext)` with no database connection
- **THEN** it returns the same result a loaded context would produce

#### Scenario: Missing mapping
- **WHEN** `merge` is given a `role_id` absent from the context
- **THEN** it throws naming `roleName` and that id

#### Scenario: Context absent entirely
- **WHEN** `split` is called on a source whose codecs declare sources and no `ctx` is given
- **THEN** it throws rather than silently dropping the property

#### Scenario: Labels read from a column
- **WHEN** the `taxa` source with `labelColumns: true` and `labels: ["name"]` is loaded for a page citing one taxon
- **THEN** one query reads `"name"` as a column, and `labels` holds `{ name }` for that permid

### Requirement: `wgs84Point` codec
The `wgs84Point` codec SHALL:
- map sibling `latitude` and `longitude` to the text `SRID=4326;POINT(<longitude> <latitude>)`;
- map both absent to a NULL column;
- throw when exactly one of the two is present.

On merge it SHALL accept the column as GeoJSON (as selected by `ST_AsGeoJSON(location)::json`) and emit `latitude = coordinates[1]` and `longitude = coordinates[0]`. A NULL column SHALL emit neither.

It SHALL declare `select(column)`, returning `ST_AsGeoJSON("<column>")::json`, so a reader selects the
column in the form merge expects without naming PostGIS itself.

#### Scenario: Coordinates to geography text
- **WHEN** a payload has `latitude: 45.5, longitude: -110.25`
- **THEN** `columns.location` is `SRID=4326;POINT(-110.25 45.5)`

#### Scenario: Half a coordinate pair
- **WHEN** a payload has `latitude` but no `longitude`
- **THEN** `split` throws

#### Scenario: Select expression
- **WHEN** `wgs84Point.select("location")` is called
- **THEN** it returns `ST_AsGeoJSON("location")::json`

### Requirement: `roleName` codec
The `roleName` codec SHALL declare the source `{ table: "dictionaries.roles", key: "id", value: "name" }`.

On split it SHALL map the payload's `role` name to that row's `id` in `columns.role_id`. On merge it SHALL
map `columns.role_id` to that row's `name`. An absent `role` on split SHALL emit no column, leaving the
default to the caller.

The payload carries the role's name and never its id, because this project exposes permids rather than
internal ids, and `dictionaries.roles` has no permid; an id would also be meaningless to a client without a
roles route.

#### Scenario: Name to id
- **WHEN** a person payload has `role: "Authorizer"` and `dictionaries.roles` holds that name at `id = 3`
- **THEN** `columns.role_id` is `3`

#### Scenario: Id to name
- **WHEN** a stored row has `role_id = 6`
- **THEN** the merged payload has `role: "Person"`

#### Scenario: Unknown role name
- **WHEN** a payload has `role: "Curator"` and no such row exists
- **THEN** `split` throws naming `roleName` and `'Curator'`

### Requirement: `personPermid` codec
The `personPermid` codec SHALL declare the source `{ table: "persons", key: "id", value: "permid" }`, without
`versioned`, because `persons` holds no succession lineage.

On split it SHALL map the payload's `authorizer` permid to that person's `id` in
`columns.authorizer_person_id`. On merge it SHALL map `columns.authorizer_person_id` to that person's
`permid`. An absent `authorizer` on split SHALL emit no column.

Resolving a permid to an `id` is exact rather than approximate, and two separate facts make it so. On
`persons`, which is unversioned, `permid` is `NOT NULL UNIQUE`, so at most one row bears it and the reverse
direction is a function. That reasoning does not transfer: on a versioned table every version shares one
permid, `UNIQUE` is absent by design, and it is the head restriction of the requirement above that makes the
reverse direction a function. What `swing_fks_to_new_version()` provides is the forward direction — it keeps
every foreign key pointing at the lineage head, so a stored id always denotes the head on either kind of table.

#### Scenario: Permid to id
- **WHEN** a person payload names an `authorizer` whose permid belongs to `persons.id = 1106`
- **THEN** `columns.authorizer_person_id` is `1106`

#### Scenario: Id to permid
- **WHEN** a stored row has `authorizer_person_id = 1106`
- **THEN** the merged payload's `authorizer` is that person's `permid`, and no `persons.id` appears in the payload

#### Scenario: Unknown permid
- **WHEN** a payload names an `authorizer` permid held by no person
- **THEN** `split` throws naming `personPermid` and that permid

### Requirement: A shared ajv factory registers the annotations
`createAjv(options)` SHALL return an ajv instance for draft 2020-12 (`ajv/dist/2020.js`), the schema dialect of OpenAPI 3.1, with `allErrors: true` and `strict: true`, except `strictRequired: false`. `options` SHALL be merged over those defaults, so that a caller validating query strings can add type coercion; called with no argument it SHALL behave exactly as before. `x-create` merges as an `allOf` entry whose `required` names properties defined on the parent node, which that check rejects. `x-enumFrom`, `x-storage`, `x-create`, `x-link`, and `x-variant` (the root marker `deriveVariant` sets) SHALL be registered as annotation keywords, so that every variant compiles in strict mode. The converted migrations, the opinion migrations' attribution checks, the audit and the API's contract tests SHALL obtain their validators from `createAjv()`; none SHALL construct an ajv instance of its own.

Every annotated source and `opinionAttributionSchema` SHALL declare `$schema: "https://json-schema.org/draft/2020-12/schema"`, and every variant `deriveVariant` returns SHALL carry the same `$schema`, so that the draft schemas are tested under is the draft a published description applies.

#### Scenario: Strict compile succeeds
- **WHEN** each variant of each converted entity is resolved and compiled with `createAjv()`
- **THEN** compilation succeeds without unknown-keyword errors

#### Scenario: Every schema declares 2020-12
- **WHEN** each annotated source, `opinionAttributionSchema`, and each variant derived from a source is inspected
- **THEN** its `$schema` is `https://json-schema.org/draft/2020-12/schema`

#### Scenario: Attributions validate through the shared factory
- **WHEN** the opinions migration (`migrations/src/lib/attribution.js`) or the authority-opinions migration checks a built attribution
- **THEN** the validator it uses was compiled by `createAjv()` from `opinionAttributionSchema`

#### Scenario: Options extend the defaults
- **WHEN** `createAjv({ coerceTypes: true })` compiles `{ type: 'integer' }`
- **THEN** it accepts `"5"`, and `createAjv()` with no argument rejects it
- **AND** both instances register the annotation keywords and run in strict mode

### Requirement: The reference source defines its publication types once
`payloadSchemas/reference.schema.js` SHALL define its publication types in a single table, `PUBLICATION_TYPES`,
mapping each type name to the fields that type allows and the fields it requires on create. Every rule that
depends on the set of types SHALL be generated from that table:

- `publicationType` SHALL carry an inline `enum` equal to the table's keys, in table order.
- The source's `properties` SHALL declare every field any type allows, at the top level. No property SHALL
  be declared inside a conditional.
- `x-create` SHALL hold one conditional per type,
  `if: { properties: { publicationType: { const: <type> } }, required: ["publicationType"] }`, whose `then`
  requires that type's required fields and restricts the object's keys with
  `propertyNames: { enum: [<shared fields>, <that type's fields>] }`.

The `required` inside each `if` is load-bearing: without it, an object with no `publicationType` would satisfy
every `if` at once.

A type MAY be declared unrestricted, in which case its conditional carries no `propertyNames`. `other` SHALL be
unrestricted and SHALL require nothing beyond the base and `x-create` requirements every type shares, because
it is the catch-all for publications no other type describes.

The types, their allowed fields beyond the shared ones, and their create-time required fields SHALL be:

| type | allowed | required on create |
|---|---|---|
| `journal article` | `journalTitle`, `journalVolume`, `journalNumber` | `journalTitle`, `journalVolume` |
| `standalone book` | `bookType`, `publisher`, `publicationCity` | `publisher`, `authors`, `pages` |
| `serial monograph` | `publisher`, `publicationCity`, `seriesTitle`, `seriesVolume`, `seriesNumber`, `editors` | `seriesTitle`, `seriesVolume`, `publisher`, `authors`, `pages` |
| `article in edited collection` | `bookTitle`, `publisher`, `editors`, `publicationCity` | `bookTitle`, `authors`, `publisher`, `editors`, `pages` |
| `edited collection` | `publisher`, `editors`, `publicationCity` | `publisher`, `editors`, `pages` |
| `unpublished` | `description` | `authors`, `description` |
| `other` | every declared field | — |

`seriesNumber` SHALL be declared, like `journalNumber`, as a string of at most 10 characters, immediately after
`seriesVolume` in the source's `properties`, so that responses and CSV columns list it there.

The shared fields are `permid`, `legacyIDs`, `publicationType`, `title`, `authors`, `publicationYear`, `pages`,
`doi`, `language` and `comments`. Base `required` SHALL be `publicationType` and `publicationYear`; `title` SHALL
be required by `x-create` only, because stored refs without a title are legitimate history.

`permid` SHALL carry `x-storage: { column: "permid" }` and `readOnly`. `legacyIDs` SHALL be `readOnly`.
`authorizer_person_id` and `enterer_person_id` SHALL NOT be exposed as payload fields.

The source SHALL carry no hand-written description of per-type fields; the table is the documentation.

#### Scenario: The enum follows the table
- **WHEN** `referenceSource` is inspected at `publicationType`
- **THEN** its `enum` equals the keys of `PUBLICATION_TYPES`, and it carries no `x-enumFrom`

#### Scenario: Stored legacy extras validate at rest
- **WHEN** a stored journal article carrying `publisher: "Elsevier BV"` is validated against the `db` variant
- **THEN** it passes, because `db` declares every field and applies no per-type rule

#### Scenario: A client is told which field its type forbids
- **WHEN** a create body `{ publicationType: "journal article", title, publicationYear, journalTitle, journalVolume, publisher: "Elsevier BV" }` is validated against `in-create`
- **THEN** it fails with a `propertyNames` error naming `publisher`

#### Scenario: Create-time required fields per type
- **WHEN** a create body of type `serial monograph` omits `seriesVolume`
- **THEN** `in-create` rejects it naming `seriesVolume`, and the `db` variant accepts the same object

#### Scenario: Serial monograph may name editors
- **WHEN** a complete `serial monograph` create body carries `editors: "S. G. Lucas and M. Morales"`
- **THEN** it passes `in-create`

#### Scenario: Other allows every declared field
- **WHEN** a create body of type `other` carries `publisher`, `publicationCity`, `editors` and `journalTitle`
- **THEN** it passes `in-create`, and an undeclared key is still rejected by `unevaluatedProperties`

#### Scenario: Missing type satisfies no conditional
- **WHEN** a create body omits `publicationType`
- **THEN** `in-create` rejects it for the missing base `required` field, and no type's `then` is applied

#### Scenario: Title is required on create only
- **WHEN** a stored ref with no `title` is validated against `db`, and the same object as a create body against `in-create`
- **THEN** `db` accepts it and `in-create` rejects it naming `title`

#### Scenario: Book type is allowed where it belongs
- **WHEN** a complete `standalone book` create body carries `bookType: "Ph.D. thesis"`
- **THEN** it passes `in-create`, and the same field on a `journal article` fails with a `propertyNames` error naming `bookType`

#### Scenario: Serial monograph may carry a series number
- **WHEN** a complete `serial monograph` create body carries `seriesNumber: "3"`
- **THEN** it passes `in-create`, and the same body without `seriesNumber` also passes

#### Scenario: Series number belongs to serial monographs
- **WHEN** a complete `journal article` create body carries `seriesNumber: "3"`
- **THEN** `in-create` rejects it with a `propertyNames` error naming `seriesNumber`

#### Scenario: Series number is bounded like a journal number
- **WHEN** a stored serial monograph carries a `seriesNumber` of 11 characters
- **THEN** the `db` variant rejects it, as it would a `journalNumber` of 11 characters

### Requirement: The authority source
`authoritySource` SHALL declare exactly these root properties:

| property | schema | annotations |
|---|---|---|
| `permid` | string | `readOnly`, `x-storage: { column: "permid" }` |
| `legacyIDs` | object with `oldpbdbIDs`: array of strings | `readOnly` |
| `reference` | `link({ target: "references", label: "title" })`: `{ permid, title, href }` | `x-storage: { column: "reference_id", codec: "referencePermid" }` |
| `citation` | string | |
| `descriptors` | array of strings | |
| `year` | string, `maxLength: 4` | |
| `publishedInReference` | boolean | |

Base `required` SHALL be `citation`, `publishedInReference` and `reference`. Because `reference` is an
`x-storage` property, the `db` variant SHALL neither declare nor require it, and SHALL require only `citation`
and `publishedInReference`, as the legacy schema did.

`x-create` SHALL constrain `year`, when present, to `pattern: "^[0-9]{4}$"`, declared with `type: "string"` so
that the `in-create` variant compiles in strict mode. `year` SHALL NOT be required on create. The `db` variant
SHALL carry no pattern on `year`: the 1,299 migrated scenario ④ authorities store `year: "0"` and 898 store
none, and both are legitimate history.

`citation` SHALL carry no constraint on its value. The scenario ④ sentinel `"authority unknown"` SHALL be
valid in every variant.

Every jsonb key SHALL keep the name and shape the authorities migration writes. `legacyIDs.oldpbdbIDs` stays a
plural array, because dedup merges several `taxon_no`s into one authority.

`authorizer_person_id` and `enterer_person_id` SHALL NOT be exposed as payload fields.

#### Scenario: Stored payload validates at rest
- **WHEN** `{ legacyIDs: { oldpbdbIDs: ["478544", "478546"] }, citation: "Brazidec and Perrichot 2022", descriptors: ["Brazidec", "Perrichot"], year: "2022", publishedInReference: true }` is validated against `db`
- **THEN** it passes, with no `reference` and no `permid` present

#### Scenario: Sentinel payload validates at rest
- **WHEN** `{ legacyIDs: { oldpbdbIDs: ["12"] }, citation: "authority unknown", descriptors: [], year: "0", publishedInReference: false }` is validated against `db`
- **THEN** it passes

#### Scenario: Legacy requirements carried over
- **WHEN** a payload omitting `citation`, or omitting `publishedInReference`, or with `year: "19690"`, or with an undeclared key, is validated against `db`
- **THEN** it fails

#### Scenario: Reference required on create
- **WHEN** a create body with `citation` and `publishedInReference` but no `reference` is validated against `in-create`
- **THEN** it fails naming `reference`

#### Scenario: Reference is a link object on create
- **WHEN** create bodies otherwise valid carry `reference: "<permid>"`, `reference: {}` and `reference: { permid: "<permid>" }`
- **THEN** `in-create` rejects the first two and accepts the third

#### Scenario: Four-digit year on create
- **WHEN** create bodies otherwise valid carry `year: "0"`, `year: "abc"` and `year: "1969"`
- **THEN** `in-create` rejects the first two and accepts the third

#### Scenario: Year optional on create
- **WHEN** a create body `{ reference: { permid }, citation: "authority unknown", descriptors: [], publishedInReference: false }` omits `year`
- **THEN** `in-create` accepts it

#### Scenario: Patch guard blocks the read-only fields
- **WHEN** the `patch-guard` variant is derived
- **THEN** it rejects exactly `permid` and `legacyIDs` as keys

### Requirement: `referencePermid` codec
The `referencePermid` codec SHALL declare the source
`{ table: "refs", key: "id", value: "permid", versioned: true, payload: "reference" }`, the same source
`referenceLinks` declares.

It serves one link property and reads and emits it under `storage.property`: authority `reference`,
collection `primaryReference`, and schema `primaryReference`.

On merge it SHALL map the column `x-storage` names to the link object:
- a NULL column SHALL emit no property;
- an id listed in the context's `removed` SHALL emit `null`;
- any other id SHALL emit `{ permid }`, plus the label `storage.link` names when the context's `labels` holds one for that id.

On split it SHALL read the link's `permid`, ignore every other key of the link object, and map the permid to
that reference's head `id` in the column `x-storage` names. An absent or `null` link SHALL emit no
column. A permid whose head is removed SHALL throw, because nothing may cite a removed reference.

Ids SHALL be keyed as strings, as in `referenceLinks`, because `refs.id` is a bigint that node-postgres
returns as a string.

An unresolvable permid on split, or an unresolvable id on merge, SHALL throw naming `referencePermid` and the
value. With `authorities.reference_id`, `collections.reference_id` and `schemas.reference_id` NOT NULL foreign keys that the swing
trigger keeps on the head, an unresolvable id is an integrity failure, not a data state.

Because the codec is annotated with a `column`, `codecKeyColumns` SHALL map `refs` to that column for a source
using it, so that a batched caller can select `refs` by the ids its rows hold, unless a child-table codec in
the same source also reads `refs`.

#### Scenario: Permid to id
- **WHEN** an authority payload names `reference: { permid }` whose permid belongs to the head ref at `refs.id = 7`
- **THEN** `columns.reference_id` is `"7"`

#### Scenario: Id to link object
- **WHEN** a stored authority has `reference_id = 7`, and that ref's title is "Fossil leaves"
- **THEN** the merged payload's `reference` is `{ permid: <that ref's permid>, title: "Fossil leaves" }`, and no `refs.id` appears in the payload

#### Scenario: Collection primary
- **WHEN** a stored collection has `reference_id = 7`
- **THEN** the merged payload's `primaryReference` is that ref's link object, and no `reference` key is emitted

#### Scenario: Schema primary
- **WHEN** a stored schema has `reference_id = 7`
- **THEN** the merged payload's `primaryReference` is that ref's link object, and no `references` key is emitted

#### Scenario: Untitled reference
- **WHEN** the ref at `id = 7` has no title
- **THEN** the merged `reference` is `{ permid }` with no `title` key

#### Scenario: Removed reference
- **WHEN** the head ref at `id = 7` is soft-removed
- **THEN** the merged `reference` is `null`, and splitting a payload naming its permid throws naming `referencePermid`

#### Scenario: Label ignored on split
- **WHEN** a merged `reference: { permid, title }` is split
- **THEN** only `columns.reference_id` is emitted, and `title` reaches neither the jsonb nor any column

#### Scenario: Superseded reference resolves to the head
- **WHEN** the ref at `id = 7` is superseded by a new version sharing its permid
- **THEN** splitting a payload naming that permid yields the new head's `id`, not `7`

#### Scenario: Unknown reference permid
- **WHEN** a payload names a `reference` permid held by no reference
- **THEN** `split` throws naming `referencePermid` and that permid

#### Scenario: Key column for batched selection
- **WHEN** `codecKeyColumns(authoritySource)` is called
- **THEN** it maps `refs` to `reference_id`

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

### Requirement: The character source
`characterSource` SHALL declare exactly these root properties:

| property | schema | annotations |
|---|---|---|
| `permid` | string | `readOnly`, `x-storage: { column: "permid" }` |
| `legacyIDs` | object with `pbotID`: string | `readOnly` |
| `name` | string | |
| `definition` | string | |

Base `required` SHALL be `name` only. `definition` SHALL NOT be required in any variant, and SHALL NOT admit
`null`: a character without a definition omits the key.

`x-create` SHALL constrain `name` to `minLength: 1`, declared with `type: "string"` so that the `in-create`
variant compiles in strict mode. The `db` variant SHALL carry no length constraint on `name`.

The source SHALL declare no parent and no sibling order. `characters.parent_schema_id`,
`characters.parent_character_id` and `characters.sort_order` stay columns that no payload field maps to, until
the API decides whether a character is created on its own or within its schema's tree.

`authorizer_person_id` and `enterer_person_id` SHALL NOT be exposed as payload fields.

#### Scenario: Stored payloads validate at rest
- **WHEN** `{ legacyIDs: { pbotID: "c-1" }, name: "General Features", definition: "Position, attachement, organ" }` and `{ legacyIDs: { pbotID: "c-2" }, name: "Leaf attachment" }` are validated against `db`
- **THEN** both pass

#### Scenario: Null definition rejected
- **WHEN** `{ legacyIDs: { pbotID: "c-2" }, name: "Leaf attachment", definition: null }` is validated against `db`
- **THEN** it fails

#### Scenario: Legacy requirement carried over
- **WHEN** a payload omitting `name`, or with an undeclared key such as `order` or `parentCharacter`, is validated against `db`
- **THEN** it fails

#### Scenario: Non-empty name on create
- **WHEN** create bodies `{ name: "" }` and `{ name: "Leaf shape" }` are validated against `in-create`
- **THEN** the first is rejected and the second accepted

#### Scenario: Patch guard blocks the read-only fields
- **WHEN** the character `patch-guard` variant is derived
- **THEN** it rejects exactly `permid` and `legacyIDs` as keys

### Requirement: The state source
`stateSource` SHALL declare exactly these root properties:

| property | schema | annotations |
|---|---|---|
| `permid` | string | `readOnly`, `x-storage: { column: "permid" }` |
| `legacyIDs` | object with `pbotID`: string | `readOnly` |
| `name` | string | |
| `definition` | string | |
| `quantitative` | boolean | `x-storage: { column: "quantitative" }` |

`required`, `definition` and the create-time `name` rule SHALL be as on the character source.

`quantitative` SHALL NOT be required in any variant and SHALL NOT be `readOnly`. It is set by the client, and a
create body that omits it SHALL leave the column to its default, `false`: `split` emits no `quantitative`
column when the property is absent. It is independent of `name`; no variant ties it to the name `quantity`.

The source SHALL declare no parent, no sibling order and no measured value. `states.parent_character_id`,
`states.parent_state_id` and `states.sort_order` stay columns that no payload field maps to. A quantitative
value belongs to an observation of the state, not to the state.

`authorizer_person_id` and `enterer_person_id` SHALL NOT be exposed as payload fields.

#### Scenario: Stored payload validates at rest
- **WHEN** `{ legacyIDs: { pbotID: "s-1" }, name: "quantity", definition: "Midsection = middle 50% of lamina between apex and base (degrees)" }` is validated against `db`
- **THEN** it passes, with no `quantitative` present

#### Scenario: Quantitative lives in a column
- **WHEN** a payload carrying `quantitative: true` is validated against `db`
- **THEN** it fails on the undeclared key

#### Scenario: Quantitative is settable and optional on create
- **WHEN** create bodies `{ name: "length", quantitative: true }` and `{ name: "ovate" }` are validated against `in-create`
- **THEN** both pass

#### Scenario: Quantitative round-trips through its column
- **WHEN** a stored state with `quantitative = true` is merged
- **THEN** the payload carries `quantitative: true`, and splitting it back yields `columns.quantitative` equal to `true`

#### Scenario: Patch guard blocks the read-only fields
- **WHEN** the state `patch-guard` variant is derived
- **THEN** it rejects exactly `permid` and `legacyIDs` as keys, and accepts `{ quantitative: false }`

### Requirement: Link properties are declared with the `link` helper
`payloadSchemas/lib/links.js` SHALL export `link({ target, label })`, returning the schema of a link: the
value of a link property, or the `items` of an array of links.

| key | value |
|---|---|
| `type` | `"object"` |
| `properties.permid` | `{ type: "string" }`: the linked resource's permid, the only writable key |
| `properties[label]` | `{ type: "string", readOnly: true }`: the linked resource's `label` field |
| `properties.href` | `{ type: "string", readOnly: true }`: the linked resource's read URL, added by the API |
| `required` | `["permid"]` |
| `additionalProperties` | `false` |
| `x-link` | `{ target, label }` |

`target` SHALL be the linked resource's route-group name (for example `references`), and `label` the name of
a field of that resource (for example `title`). The label is not required: a target may lack it.

A link object's fields SHALL use the target's own names: `permid` is the target's id and `label` names one of
the target's fields. That keeps a later include of the whole target additive
(`api/docs/response-contracts.md` §4).

The storage layer SHALL NOT build or read `href`. It is declared so that `out` describes the response the
API sends.

#### Scenario: Helper output
- **WHEN** `link({ target: "references", label: "title" })` is called
- **THEN** it returns an object schema with `permid` (required), read-only `title` and read-only `href`, no other properties allowed, and `x-link: { target: "references", label: "title" }`

#### Scenario: Unknown key in a link object
- **WHEN** an authority response's `reference` carries `{ permid, title, href, authors }` and is validated against `out`
- **THEN** validation fails on `authors`

#### Scenario: Unknown key in a link item
- **WHEN** a collection response's `additionalReferences` item carries `{ permid, title, href, order }` and is validated against `out`
- **THEN** validation fails on `order`

#### Scenario: Label may be absent
- **WHEN** an authority's merged `reference` is `{ permid }`, because the reference has no title
- **THEN** it is valid against `out`

### Requirement: `storageColumns` lists a source's column-backed properties
`storageColumns(source)` in `payloadSchemas/lib/storage.js` SHALL return the distinct column names that the
source's `x-storage` annotations name with `column`, at any depth reached through nested `properties`.
A caller reading stored rows SHALL be able to select exactly the columns that `merge` needs from it.
Annotations naming a child `table` SHALL contribute nothing.

#### Scenario: Authority columns
- **WHEN** `storageColumns(authoritySource)` is called
- **THEN** it returns `permid` and `reference_id`

#### Scenario: Child tables are not columns
- **WHEN** `storageColumns(collectionSource)` is called
- **THEN** it includes `permid` and `location`, and no `additional_collection_refs`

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

### Requirement: `referenceLinks` codec
The `referenceLinks` codec SHALL declare the source
`{ table: "refs", key: "id", value: "permid", versioned: true, payload: "reference" }`, the same one that
`referencePermid` declares. It SHALL declare `keyColumn: "reference_id"`, the
child-row column that holds a `refs.id`.

It maps an unordered array of reference links, the property it serves (`storage.property`), to rows of the
child table its `x-storage` names. It writes no column on the parent. The foreign key from a child row back
to its parent is supplied by the caller, not by the codec. It has two callers: collection
`additionalReferences` (`additional_collection_refs`) and schema `additionalReferences`
(`additional_schema_refs`).

On merge it SHALL:
- take the rows of `storage.table`, ordered by `id` ascending;
- leave out any row whose `reference_id` is in the context's `removed`;
- map each remaining row to `{ permid }`, plus the label `storage.link` names when the context's `labels`
  holds one for that id;
- emit the result under `storage.property`. The result SHALL be `[]` when there are no rows or every row was
  removed, so the key is never left out.

On split it SHALL:
- read `permid` from each item and ignore every other key;
- map each permid to that reference's head `id`;
- emit one row of `storage.table` carrying `reference_id` per item, in item order, and no columns;
- throw for a permid whose head is removed;
- emit nothing when the property is absent or `null`.

An unresolvable permid on split, or an unresolvable id on merge, SHALL throw naming `referenceLinks` and the
value. Ids SHALL be keyed as strings.

#### Scenario: Child rows to links
- **WHEN** a stored collection has child rows citing `refs.id` 12 (id 3) and 7 (id 2), and ref 7 is titled "Fossil leaves" while ref 12 has no title
- **THEN** the merged `additionalReferences` is `[{ permid: <7's permid>, title: "Fossil leaves" }, { permid: <12's permid> }]`

#### Scenario: Removed reference omitted
- **WHEN** one of a collection's two child rows cites a soft-removed head
- **THEN** the merged `additionalReferences` holds only the other one

#### Scenario: Nothing left
- **WHEN** a collection has no child rows, or every child row cites a soft-removed head
- **THEN** the merged `additionalReferences` is `[]`

#### Scenario: Label ignored on split
- **WHEN** a merged `additionalReferences` with titled items is split
- **THEN** one `additional_collection_refs` row with `reference_id` is emitted per item, and no `title` reaches the jsonb, a column or a row

#### Scenario: Removed reference may not be cited
- **WHEN** a payload's `additionalReferences` names the permid of a soft-removed head
- **THEN** `split` throws naming `referenceLinks`

#### Scenario: Child table follows the annotation
- **WHEN** a schema payload with `additionalReferences` naming two references is split
- **THEN** two rows of `additional_schema_refs` are emitted, and nothing is emitted for `additional_collection_refs`

### Requirement: `storageSelects` and `codecKeySites` describe what a reader selects
`payloadSchemas/lib/storage.js` SHALL export:
- `storageSelects(source)`: one `{ column, expression }` per column `storageColumns(source)` returns. The
  expression is the codec's `select(column)` when the column's codec declares one, and the quoted column
  otherwise.
- `codecKeySites(source)`: a `Map` from each looked-up table to `{ columns, children }`:
  - `columns` lists the parent columns that `x-storage` names for codecs reading that table;
  - `children` maps each child table named by such a codec to that codec's `keyColumn`.

  A reader restricts the codec context to the keys found at those sites.

A codec MAY declare `select(column)`, which returns the SQL expression its `merge` expects for that column. A
codec annotated with a child `table` MAY declare `keyColumn`. Both are optional. A codec without them
behaves as before.

#### Scenario: A column read through an expression
- **WHEN** `storageSelects(collectionSource)` is called
- **THEN** `location` is selected as `ST_AsGeoJSON("location")::json`, and `permid` and `reference_id` are selected as plain quoted columns

#### Scenario: Keys in a column and in child rows
- **WHEN** `codecKeySites(collectionSource)` is called
- **THEN** it maps `refs` to `{ columns: ["reference_id"], children: { additional_collection_refs: ["reference_id"] } }`

#### Scenario: Keys in a column only
- **WHEN** `codecKeySites(authoritySource)` is called
- **THEN** it maps `refs` to `{ columns: ["reference_id"], children: {} }`

### Requirement: The taxon source
`payloadSchemas/taxon.schema.js` SHALL export `taxonSource` (and `default`), the taxon as the API reads it: `permid`, `name`, `rank`, `nomenclaturalStatus`, `authority` and `accepted` (`taxa-reads`). It SHALL declare `readOnly: true` at its root, because `taxa` is derived output with no write path. Every property SHALL carry `x-storage` naming the `taxa` column it is read from (`permid`, `name`, `rank_id`, `nomenclatural_status_id`, `authority_id`, `concept_permid`), since nothing is stored as jsonb; its `db` variant is therefore an empty object. `rank` and `nomenclaturalStatus` SHALL carry `x-enumFrom` naming `taxonomy_ranks.taxonomy_rank` and `nomenclatural_statuses.status`; `nomenclaturalStatus` SHALL allow `null`. `authority` SHALL be `link({ target: 'authorities', label: 'citation' })` and `accepted` SHALL be `link({ target: 'taxa', label: 'name' })`.

The `containingTaxa` chain is not part of the source: it is an include composed by the API (`include=containingTaxa`). Nor does the source describe an `authority` the API fills (`include=authority`, on a single read by default): `out` describes the link, and the published `Taxon` describes both (`api-description`). `taxa` reads do not use `merge()`; the source describes the response and conformance tests keep it true.

#### Scenario: The taxon out variant describes a taxon response
- **WHEN** an item of a taxa list read with no `include` is validated against `deriveVariant(taxonSource, 'out')`
- **THEN** it is valid

#### Scenario: The taxon source stores nothing in jsonb
- **WHEN** `deriveVariant(taxonSource, 'db')` is derived
- **THEN** it declares no properties

### Requirement: `taxonPermid` codec
The `taxonPermid` codec SHALL declare the source `{ table: "taxa", key: "permid", value: "permid", labelColumns: true }`
and serve one property, read and emitted under `storage.property`, from a column holding a `TXN` permid
(`identifications.taxon_permid`). Its `merge` SHALL emit:
- nothing when the column is NULL, so the property is absent;
- `{ permid }` plus the label `storage.link` names, when the context's `labels` holds one for that permid;
- `{ permid }` alone when `taxa` has no row for the permid. This SHALL NOT throw: the column holds a root
  name opinion's permid, which is not a foreign key to `taxa`, and a name opinion whose taxon was not derived
  is data, not a broken invariant.

Its `split` SHALL write the link's `permid` to the column unchanged, and nothing when the property is absent
or `null`. It needs no lookup, since the column holds the permid itself; the column's foreign key to the permid
registry and its `TXN` check are what refuse an unregistered or foreign permid. A write path that must also
require a root `name_opinions` row adds that check there, not here.

The API's `x-storage` selection for this codec SHALL restrict `taxa` by `permid` per page.

#### Scenario: A resolved taxon
- **WHEN** an identification whose `taxon_permid` has a `taxa` row named `Dielasma` is merged
- **THEN** `taxon` is `{ permid, name: "Dielasma" }`

#### Scenario: A taxon permid with no taxa row
- **WHEN** an identification whose `taxon_permid` names a root name opinion with no `taxa` row is merged
- **THEN** `taxon` is `{ permid }`, and nothing is thrown

#### Scenario: No taxon
- **WHEN** an identification with `taxon_permid` NULL is merged
- **THEN** the merged payload has no `taxon` key

#### Scenario: Split writes the permid
- **WHEN** `split(identificationSource, { taxon: { permid: "TXN-38613-69", name: "Tyrannosaurus" } }, ctx)` is called
- **THEN** the columns include `taxon_permid: "TXN-38613-69"`, and the label is ignored

#### Scenario: The identification round trip
- **WHEN** a stored identification is merged and its result split back
- **THEN** `taxon_permid` and `reference_id` are reproduced, whether or not the taxon has a `taxa` row

### Requirement: The occurrence source
`payloadSchemas/occurrence.schema.js` SHALL export `occurrenceSource` (and `default`), the occurrence as the API
reads it (`occurrence-reads`). It SHALL declare `readOnly: true` at its root, because `occurrences` is derived
output with no write path, and its `db` variant is therefore an empty object. Its properties, in this order,
SHALL be:

- `permid`;
- `collection`: `link({ target: "collections", label: "name" })`;
- `reference`: `link({ target: "references", label: "title" })`;
- `identification`: an object of `permid`, `href`, `name` (string or `null`), the four rank objects, `taxon`
  (`link({ target: "taxa", label: "name" })`, or `null`) and `reference`
  (`link({ target: "references", label: "title" })`). The rank objects SHALL be taken from
  `identificationSource.properties.identification.properties`, so that their resolution enums have one
  definition;
- `acceptedTaxon`: `link({ target: "taxa", label: "name" })`, or `null`;
- `plantOrgans`: the identification source's `plantOrgans` schema;
- `abundance`: an object of `value` and `unit` (strings), or `null`;
- `legacyIDs`: `{ oldpbdbID }`.

Properties read from a column SHALL carry descriptive `x-storage` naming it. `occurrences` reads do not use
`merge()`: the source describes the response, and the API's conformance tests keep it true.

#### Scenario: The occurrence out variant describes an occurrence response
- **WHEN** an occurrence single read's `data` is validated against `deriveVariant(occurrenceSource, 'out')`
- **THEN** it is valid

#### Scenario: The occurrence source stores nothing in jsonb
- **WHEN** `deriveVariant(occurrenceSource, 'db')` is derived
- **THEN** it declares no properties

#### Scenario: Resolutions have one definition
- **WHEN** the occurrence source's `identification.genus.resolution` enum is compared with the identification source's
- **THEN** they are the same array

#### Scenario: Writes are refused
- **WHEN** `deriveVariant(occurrenceSource, 'in-create')` is requested
- **THEN** it throws, as for every read-only source
