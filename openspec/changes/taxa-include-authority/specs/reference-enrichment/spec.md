## MODIFIED Requirements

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

When a read's include set has both a name ending at a link and one or more names continuing past it
(`authority` and `authority.reference` on taxa), the link SHALL be filled with the target's record as
the target's list returns it with those target includes
(`GET /api/v1/<target>?ids=<permid>&include=<target include>`). The result SHALL NOT depend on the
order of the names.

The target's single-read default include set SHALL NOT apply to a filled record: filling is one
level deep, so a filled collection's `primaryReference` is a stub, as is a filled authority's `reference` unless
`authority.reference` is also in the include set. Nor SHALL a filled record carry a
field that only one of the target's includes adds (`legacyIDs`, a reference's `citedBy`), even when
the request names that include for the citing record.

A link include SHALL reach a link that is a property of an object embedded in the record
(`identification.reference` on occurrences); an embedded object that is `null` or absent SHALL be
skipped, like a `null` link.

The links a read fills or adds to SHALL be read in one read per target and set of target includes
(often the empty set), across every link that needs that target with that set, whatever the number of distinct permids. A permid that read does not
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

#### Scenario: A link both filled and added to

- **WHEN** a taxon is read in a list with `include=authority.reference,authority`
- **THEN** its `authority` is the authority's record, and `authority.reference` is the full reference
- **AND** the page's authorities were read in one read

#### Scenario: The citing record's own includes do not reach a filled record

- **WHEN** an occurrence is read with `include=collection,legacyIDs`
- **THEN** the occurrence carries `legacyIDs`, and its `collection` does not
