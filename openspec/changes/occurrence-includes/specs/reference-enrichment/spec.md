## ADDED Requirements

### Requirement: A filled link is its target's list record

A link include ("Named includes", `resource-routes`) SHALL replace each stub it fills with the
target's record exactly as the target's list returns it as an item of `data` for that permid, read
with the include's target includes as its include set (none, unless the include's name continues
past the link, as `acceptedTaxon.containingTaxa` does): `GET /api/v1/<target>?ids=<permid>` or
`GET /api/v1/<target>?ids=<permid>&include=<target includes>`. That record SHALL carry everything
the target route adds to it: the `href` of each of its own links and chain entries, and its reverse
relations (a filled collection's `occurrences: { count, href }`). The filled object SHALL also carry
its own `href`.

The target's single-read default include set SHALL NOT apply to a filled record: filling is one
level deep, so a filled collection's `primaryReference` is a stub.

A link include SHALL reach a link that is a property of an object embedded in the record
(`identification.reference` on occurrences); an embedded object that is `null` or absent SHALL be
skipped, like a `null` link.

The links a read fills SHALL be read in one read per target and target include set, across every
requested include into it, whatever the number of distinct permids. A permid that read does not
return SHALL leave its stub in place.

#### Scenario: A filled collection is the collections list item

- **WHEN** an occurrence is read with `include=collection`
- **THEN** its `collection`, without its `href`, equals the one item of
  `GET /api/v1/collections?ids={permid}` for the collection's permid
- **AND** its `collection.primaryReference` is a stub with an `href`
- **AND** its `collection.occurrences` has a `count` and an `href`

#### Scenario: A filled taxon carries its target include

- **WHEN** an occurrence is read with `include=acceptedTaxon.containingTaxa`
- **THEN** its `acceptedTaxon`, without its `href`, equals the one item of
  `GET /api/v1/taxa?ids={permid}&include=containingTaxa`

#### Scenario: Two includes into one target share a read

- **WHEN** a page of occurrences is read with `include=reference,identification.reference`
- **THEN** the references both fields cite are read in one read of the references' current heads
