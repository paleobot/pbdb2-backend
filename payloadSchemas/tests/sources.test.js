// The real collection, specimen, person, reference, authority, schema, character, state, taxon and occurrence sources: every variant resolves and
// compiles in strict mode, and the variant rules hold on them. DB-free (fixture
// enums).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as collectionModule from '../collection.schema.js';
import * as specimenModule from '../specimen.schema.js';
import * as identificationModule from '../identification.schema.js';
import * as occurrenceAbundanceModule from '../occurrenceAbundance.schema.js';
import * as personModule from '../person.schema.js';
import * as referenceModule from '../reference.schema.js';
import * as authorityModule from '../authority.schema.js';
import * as schemaModule from '../schema.schema.js';
import * as characterModule from '../character.schema.js';
import * as stateModule from '../state.schema.js';
import * as taxonModule from '../taxon.schema.js';
import * as occurrenceModule from '../occurrence.schema.js';
import { opinionAttributionSchema } from '../opinionAttribution.schema.js';
import { applyEnums, collectEnumSources } from '../lib/enums.js';
import { deriveVariant, VARIANTS } from '../lib/variants.js';
import { createAjv } from '../lib/ajv.js';
import { collectCodecSources, split, merge } from '../lib/storage.js';

const legacy = JSON.parse(readFileSync(new URL('./fixtures/legacy-enums.json', import.meta.url), 'utf8'));
const specimenExample = JSON.parse(readFileSync(new URL('./fixtures/specimen-example.json', import.meta.url), 'utf8'));
const identificationExample = JSON.parse(readFileSync(new URL('./fixtures/identification-example.json', import.meta.url), 'utf8'));
const occurrenceAbundanceExample = JSON.parse(readFileSync(new URL('./fixtures/occurrence-abundance-example.json', import.meta.url), 'utf8'));
const enums = new Map(Object.entries(legacy));
enums.set('admin0.iso', ['US', 'CN', 'RU', 'AU', 'CA', 'FR']);
enums.set('admin1.iso', ['US-MT', 'CA-AB']);
enums.set('maritime.iho_name', ['Arctic Ocean']);
enums.set('roles.name', ['Superadmin', 'Admin', 'Authorizer', 'Enterer', 'Student', 'Person']);
enums.set('book_types.name', ['monograph', 'compendium', 'Ph.D. thesis', 'M.S. thesis', 'guidebook', 'other']);
enums.set('taxonomy_ranks.taxonomy_rank', ['species', 'genus', 'family', 'unranked']);
enums.set('nomenclatural_statuses.status', ['nomen dubium', 'nomen nudum']);
enums.set('languages.name', ['Chinese', 'English', 'French', 'German', 'Italian', 'Japanese', 'Portuguese', 'Russian', 'Spanish', 'other', 'unknown']);

const sources = {
  collection: collectionModule.collectionSource,
  specimen: specimenModule.specimenSource,
  identification: identificationModule.identificationSource,
  occurrenceAbundance: occurrenceAbundanceModule.occurrenceAbundanceSource,
  person: personModule.personSource,
  reference: referenceModule.referenceSource,
  authority: authorityModule.authoritySource,
  schema: schemaModule.schemaSource,
  character: characterModule.characterSource,
  state: stateModule.stateSource,
  taxon: taxonModule.taxonSource,
  occurrence: occurrenceModule.occurrenceSource,
};
// A read-only source (root readOnly: true) has only db and out.
const variantsOf = (entity) => (sources[entity].readOnly ? ['db', 'out'] : VARIANTS);
const writable = Object.keys(sources).filter((entity) => !sources[entity].readOnly);
const compile = (entity, variant) => createAjv().compile(deriveVariant(applyEnums(sources[entity], enums), variant));

test('modules export only the annotated source', () => {
  assert.deepEqual(Object.keys(collectionModule).sort(), ['collectionSource', 'default']);
  assert.deepEqual(Object.keys(specimenModule).sort(), ['default', 'specimenSource']);
  assert.deepEqual(Object.keys(identificationModule).sort(), ['default', 'identificationSource']);
  assert.deepEqual(Object.keys(occurrenceAbundanceModule).sort(), ['default', 'occurrenceAbundanceSource']);
  assert.deepEqual(Object.keys(personModule).sort(), ['default', 'personSource']);
  assert.deepEqual(Object.keys(authorityModule).sort(), ['authoritySource', 'default']);
  assert.deepEqual(Object.keys(schemaModule).sort(), ['default', 'schemaSource']);
  assert.deepEqual(Object.keys(characterModule).sort(), ['characterSource', 'default']);
  assert.deepEqual(Object.keys(stateModule).sort(), ['default', 'stateSource']);
  assert.deepEqual(Object.keys(taxonModule).sort(), ['default', 'taxonSource']);
  assert.deepEqual(Object.keys(occurrenceModule).sort(), ['default', 'occurrenceSource']);
  // Plus the publication type table, which the PBot refs migration filters fields by.
  assert.deepEqual(Object.keys(referenceModule).sort(), ['PUBLICATION_TYPES', 'SHARED_FIELDS', 'default', 'referenceSource']);
});

test('every variant of every entity compiles in strict mode', () => {
  for (const entity of Object.keys(sources)) for (const v of variantsOf(entity)) assert.ok(compile(entity, v), `${entity}.${v}`);
});

// One draft everywhere: the one createAjv() compiles and OpenAPI 3.1 applies.
test('every schema and every variant declares draft 2020-12', () => {
  const DRAFT = 'https://json-schema.org/draft/2020-12/schema';
  assert.equal(opinionAttributionSchema.$schema, DRAFT, 'opinionAttribution');
  for (const [entity, source] of Object.entries(sources)) {
    assert.equal(source.$schema, DRAFT, entity);
    for (const v of variantsOf(entity)) assert.equal(deriveVariant(source, v).$schema, DRAFT, `${entity}.${v}`);
  }
});

const createCollection = (administrativeArea) => ({
  name: 'c',
  context: {},
  primaryReference: { permid: '1' },
  location: {
    toponym: { administrativeArea },
    coordinates: { latitude: 1, longitude: 2 },
    scale: 'outcrop',
  },
});

test('in-create: admin1 required for listed countries only', () => {
  const validate = compile('collection', 'in-create');
  assert.equal(validate(createCollection({ admin0: 'CA' })), false);
  assert.ok(validate.errors.some((e) => e.params?.missingProperty === 'admin1'));
  assert.equal(validate(createCollection({ admin0: 'CA', admin1: 'CA-AB' })), true, JSON.stringify(validate.errors));
  assert.equal(validate(createCollection({ admin0: 'FR' })), true, JSON.stringify(validate.errors));
});

test('in-create: coordinates, primary reference and context required', () => {
  const validate = compile('collection', 'in-create');
  const c = createCollection({ admin0: 'FR' });
  delete c.location.coordinates.longitude;
  assert.equal(validate(c), false);
  const { primaryReference, ...noPrimary } = createCollection({ admin0: 'FR' });
  assert.equal(validate(noPrimary), false);
  assert.ok(validate.errors.some((e) => e.params?.missingProperty === 'primaryReference'));
  const { context, ...noContext } = createCollection({ admin0: 'FR' });
  assert.equal(validate(noContext), false);
});

test('collection in-create: additional references are optional links carrying only a permid', () => {
  const validate = compile('collection', 'in-create');
  const body = createCollection({ admin0: 'FR' });
  assert.equal('additionalReferences' in body, false);
  assert.equal(validate(body), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...body, additionalReferences: [] }), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...body, additionalReferences: [{ permid: 'r-2' }, { permid: 'r-3' }] }), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...body, additionalReferences: [{ permid: 'r-2', title: 'x' }] }), false);
  assert.ok(validate.errors.some((e) => e.instancePath === '/additionalReferences/0' && e.params?.additionalProperty === 'title'));
  assert.equal(validate({ ...body, additionalReferences: [{ permid: 'r-2', order: '2' }] }), false, 'no order');
  assert.equal(validate({ ...body, primaryReference: { permid: '1', title: 'x' } }), false);
  assert.equal(validate({ ...body, references: [{ permid: '1', order: '1' }] }), false, 'references[] is gone');
});

test('collection db declares neither reference field', () => {
  const db = deriveVariant(sources.collection, 'db');
  for (const name of ['permid', 'primaryReference', 'additionalReferences', 'references']) {
    assert.equal(name in db.properties, false, name);
  }
});

test('collection out: a null primary, an empty set of links, and no null items', () => {
  const validate = compile('collection', 'out');
  const href = (p) => `/api/v1/references/${p}`;
  const read = (primaryReference, additionalReferences) => ({
    ...createCollection({ admin0: 'FR' }), permid: 'c-1', primaryReference, additionalReferences,
  });
  const r1 = { permid: 'r-1', title: 'T', href: href('r-1') };
  const r2 = { permid: 'r-2', href: href('r-2') };
  const r3 = { permid: 'r-3', title: 'U', href: href('r-3') };
  assert.equal(validate(read(r1, [r2, r3])), true, JSON.stringify(validate.errors));
  assert.equal(validate(read(r1, [])), true, 'no additional references');
  assert.equal(validate(read(null, [r2])), true, 'a removed primary');
  assert.equal(validate(read(r1, [null])), false, 'a removed item is omitted, not null');
  assert.equal(validate(read(r1, [{ ...r2, order: '2' }])), false, 'no order');
  assert.equal(validate(read(r1, [{ ...r2, authors: [] }])), false);
});

test('in-create rejects read-only fields', () => {
  const validate = compile('collection', 'in-create');
  assert.equal(validate({ ...createCollection({ admin0: 'FR' }), permid: 'x' }), false);
  assert.equal(validate({ ...createCollection({ admin0: 'FR' }), legacyIDs: { oldpbdbID: '1' } }), false);
});

test('db: legacy-shaped row passes; top-level permid fails; admin1 rule absent', () => {
  const validate = compile('collection', 'db');
  const row = {
    name: 'c',
    legacyIDs: { oldpbdbID: '1' },
    location: { toponym: { administrativeArea: { admin0: 'US' } }, coordinates: { basis: 'estimated from map' }, scale: 'unspecified' },
  };
  assert.equal(validate(row), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...row, permid: 'x' }), false);
  // Nested objects don't reject unknown keys yet (design non-goal), so check the
  // stored-elsewhere coordinates are absent from the db schema itself.
  const coords = deriveVariant(applyEnums(sources.collection, enums), 'db').properties.location.properties.coordinates;
  assert.deepEqual(Object.keys(coords.properties), ['basis', 'altitude']);
  assert.equal('allOf' in coords, false, 'x-create not merged into db');
});

test('patch-guard on the real sources', () => {
  for (const entity of writable) {
    const validate = compile(entity, 'patch-guard');
    assert.equal(validate({ notes: null, name: 'x' }), true);
    assert.equal(validate({ legacyIDs: { oldpbdbID: '1' } }), false);
    assert.equal(validate({ permid: 'x' }), false);
    assert.equal(validate([]), false);
  }
  assert.equal(compile('collection', 'patch-guard')({ location: { coordinates: { latitude: 10, longitude: 20 } } }), true);
});

test('specimen example is a valid stored payload', () => {
  const validate = compile('specimen', 'db');
  assert.equal(validate(specimenExample), true, JSON.stringify(validate.errors));
});

test('identification example is a valid stored payload', () => {
  const validate = compile('identification', 'db');
  assert.equal(validate(identificationExample), true, JSON.stringify(validate.errors));
});

test('identification payload admits the data quirks Classic holds', () => {
  const validate = compile('identification', 'db');
  // No taxon name at all (50 genus_name and 2,301 species_name are empty in Classic).
  assert.equal(validate({}), true);
  assert.equal(validate({ identification: { species: { name: 'sp.' } } }), true);
  // The ditto mark is kept verbatim.
  assert.equal(validate({ identification: { genus: { resolution: '"', name: 'Foo' } } }), true);
  // A resolution belongs to one rank: n. sp. is not a genus resolution.
  assert.equal(validate({ identification: { genus: { resolution: 'n. sp.' } } }), false);
  assert.equal(validate({ identification: { genus: { resolution: '' } } }), false);
  assert.equal(validate({ plantOrgans: ['not an organ'] }), false);
  assert.equal(validate({ unknownKey: 1 }), false);
});

test('abundance is not an identification field', () => {
  const validate = compile('identification', 'db');
  assert.equal(validate({ abundance: { value: '3', unit: 'specimens' } }), false);
});

test('identification links are not stored: db declares neither, and rejects either key', () => {
  const db = deriveVariant(sources.identification, 'db');
  assert.ok(!('taxon' in db.properties) && !('reference' in db.properties));
  const validate = compile('identification', 'db');
  assert.equal(validate({ taxon: { permid: 'TXN-1-00' } }), false);
  assert.equal(validate({ reference: { permid: 'REF-1-00' } }), false);
});

test('identification out declares the taxon and reference links', () => {
  const out = deriveVariant(sources.identification, 'out');
  assert.deepEqual(out.properties.taxon['x-link'], { target: 'taxa', label: 'name' });
  assert.deepEqual(out.properties.reference['x-link'], { target: 'references', label: 'title' });
  const validate = compile('identification', 'out');
  const read = {
    permid: 'OCC-1-00', identification: { genus: { name: 'Dielasma' } },
    taxon: { permid: 'TXN-1-00', name: 'Dielasma', href: 'http://x/taxa/TXN-1-00' },
    reference: { permid: 'REF-1-00', title: 'T', href: 'http://x/references/REF-1-00' },
  };
  assert.equal(validate(read), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...read, taxon: { permid: 'TXN-2-00' } }), true, 'an orphan taxon: permid alone');
  assert.equal(validate({ ...read, taxon: null }), true, 'an unresolved name');
});

test('identification codec sources: taxa by plain column, refs by payload', () => {
  assert.deepEqual(collectCodecSources(sources.identification), [
    { table: 'taxa', key: 'permid', value: 'permid', labelColumns: true, labels: ['name'] },
    { table: 'refs', key: 'id', value: 'permid', versioned: true, payload: 'reference', labels: ['title'] },
  ]);
});

test('occurrence abundance example is a valid stored payload', () => {
  const validate = compile('occurrenceAbundance', 'db');
  assert.equal(validate(occurrenceAbundanceExample), true, JSON.stringify(validate.errors));
});

test('occurrence abundance holds text, not numbers, and nothing else', () => {
  const validate = compile('occurrenceAbundance', 'db');
  assert.equal(validate({}), true);
  assert.equal(validate({ value: '3-5', unit: 'specimens' }), true);
  assert.equal(validate({ value: 3 }), false);
  assert.equal(validate({ count: '3' }), false);
});

// ---------- person ----------

const PERSON_STORED_ELSEWHERE = ['permid', 'role', 'authorizer', 'active', 'totalHours'];
const PERSON_READ_ONLY = ['permid', 'totalHours', 'legacyIDs'];

const createPerson = () => ({ givenName: 'g', familyName: 'f', gender: 'Other', email: 'g@example.com' });

test('person db drops every stored-elsewhere property and keeps the rest', () => {
  const db = deriveVariant(applyEnums(sources.person, enums), 'db');
  for (const name of PERSON_STORED_ELSEWHERE) assert.equal(name in db.properties, false, name);
  assert.deepEqual(Object.keys(db.properties), [
    'givenName', 'familyName', 'middle', 'email', 'orcid', 'countryCode', 'institution', 'gender', 'legacyIDs',
  ]);
  assert.deepEqual(db.required, ['familyName', 'givenName', 'gender']);
  assert.equal('allOf' in db, false, 'x-create not merged into db');
});

test('person in-create requires email and rejects the server-assigned fields', () => {
  const validate = compile('person', 'in-create');
  assert.equal(validate(createPerson()), true, JSON.stringify(validate.errors));
  const { email, ...noEmail } = createPerson();
  assert.equal(validate(noEmail), false);
  for (const name of PERSON_READ_ONLY) {
    const value = name === 'legacyIDs' ? { oldpbdbID: '1' } : name === 'totalHours' ? 3 : 'x';
    assert.equal(validate({ ...createPerson(), [name]: value }), false, name);
  }
  // Privileged but writable: settable on create, unlike the read-only three.
  assert.equal(validate({ ...createPerson(), role: 'Authorizer', authorizer: 'p', active: true }), true, JSON.stringify(validate.errors));
});

test('person patch-guard blocks exactly the read-only three', () => {
  const guard = deriveVariant(applyEnums(sources.person, enums), 'patch-guard');
  assert.deepEqual(guard.propertyNames.not.enum, PERSON_READ_ONLY);
  const validate = compile('person', 'patch-guard');
  assert.equal(validate({ role: 'Student', authorizer: 'p', active: false }), true);
  for (const name of PERSON_READ_ONLY) assert.equal(validate({ [name]: null }), false, name);
});

test('person carries no inline enum and no credentials field', () => {
  const { properties } = sources.person;
  for (const [name, prop] of Object.entries(properties)) assert.equal('enum' in prop, false, name);
  assert.equal(properties.gender['x-enumFrom'].table, 'genders');
  assert.equal(properties.role['x-enumFrom'].table, 'roles');
  assert.equal(properties.countryCode['x-enumFrom'].table, 'admin0');
  assert.equal('password' in properties, false);
  assert.equal('createdAt' in properties, false);
});

test('person annotations carry no lookup detail; the codecs declare it', () => {
  assert.deepEqual(sources.person.properties.role['x-storage'], { column: 'role_id', codec: 'roleName' });
  assert.deepEqual(collectCodecSources(sources.person), [
    { table: 'dictionaries.roles', key: 'id', value: 'name' },
    { table: 'persons', key: 'id', value: 'permid' },
  ]);
});

test('person and collection share one country vocabulary', () => {
  const resolved = applyEnums(sources.person, enums);
  const collection = applyEnums(sources.collection, enums);
  assert.deepEqual(
    resolved.properties.countryCode.enum,
    collection.properties.location.properties.toponym.properties.administrativeArea.properties.admin0.enum,
  );
});

// ---------- reference ----------

const { PUBLICATION_TYPES, SHARED_FIELDS } = referenceModule;

const createJournalArticle = () => ({
  publicationType: 'journal article',
  title: 't',
  publicationYear: '2021',
  journalTitle: 'Nature',
  journalVolume: '5',
});
const createSerialMonograph = () => ({
  publicationType: 'serial monograph',
  title: 't',
  publicationYear: '1998',
  authors: [{ familyName: 'Lucas', givenName: 'S. G.' }],
  pages: { first: 1, last: 20 },
  seriesTitle: 'NMMNH Bulletin',
  seriesVolume: '12',
  publisher: 'NMMNH',
});
const createStandaloneBook = () => ({
  publicationType: 'standalone book',
  title: 't',
  publicationYear: '1990',
  authors: [{ familyName: 'f' }],
  pages: { first: 1, last: 300 },
  publisher: 'p',
});
const propertyNamesErrorFor = (errors, field) =>
  errors.some((e) => e.keyword === 'propertyNames' && e.params?.propertyName === field);

test('reference publicationType is inline and generated from the type table', () => {
  const { properties } = sources.reference;
  assert.deepEqual(properties.publicationType.enum, Object.keys(PUBLICATION_TYPES));
  assert.equal('x-enumFrom' in properties.publicationType, false);
  assert.equal(properties.bookType['x-enumFrom'].table, 'book_types');
  assert.equal(properties.language['x-enumFrom'].table, 'languages');
  for (const [name, prop] of Object.entries(properties)) {
    if (name !== 'publicationType') assert.equal('enum' in prop, false, name);
  }
});

test('reference declares every type field at the top level, and nothing inside a conditional', () => {
  const declared = Object.keys(sources.reference.properties);
  for (const name of SHARED_FIELDS) assert.ok(declared.includes(name), name);
  for (const [type, { fields = [] }] of Object.entries(PUBLICATION_TYPES)) {
    for (const name of fields) assert.ok(declared.includes(name), `${type}: ${name}`);
  }
  for (const rule of sources.reference['x-create'].allOf) assert.equal('properties' in rule.then, false);
});

test('reference db accepts legacy extras; in-create rejects them by name', () => {
  const db = compile('reference', 'db');
  const inCreate = compile('reference', 'in-create');
  const withPublisher = { ...createJournalArticle(), publisher: 'Elsevier BV' };
  assert.equal(db(withPublisher), true, JSON.stringify(db.errors));
  assert.equal(inCreate(createJournalArticle()), true, JSON.stringify(inCreate.errors));
  assert.equal(inCreate(withPublisher), false);
  assert.ok(propertyNamesErrorFor(inCreate.errors, 'publisher'), JSON.stringify(inCreate.errors));
});

test('reference create-time required fields apply per type, not at rest', () => {
  const { seriesVolume, ...noVolume } = createSerialMonograph();
  const inCreate = compile('reference', 'in-create');
  assert.equal(inCreate(noVolume), false);
  assert.ok(inCreate.errors.some((e) => e.params?.missingProperty === 'seriesVolume'));
  assert.equal(compile('reference', 'db')(noVolume), true);
});

test('serial monograph may name editors', () => {
  const inCreate = compile('reference', 'in-create');
  const withEditors = { ...createSerialMonograph(), editors: 'S. G. Lucas and M. Morales' };
  assert.equal(inCreate(withEditors), true, JSON.stringify(inCreate.errors));
});

test('serial monograph may carry a series number, optionally', () => {
  const inCreate = compile('reference', 'in-create');
  assert.equal(inCreate({ ...createSerialMonograph(), seriesNumber: '3' }), true, JSON.stringify(inCreate.errors));
  assert.equal(inCreate(createSerialMonograph()), true, JSON.stringify(inCreate.errors));
});

test('series number belongs to serial monographs', () => {
  const inCreate = compile('reference', 'in-create');
  assert.equal(inCreate({ ...createJournalArticle(), seriesNumber: '3' }), false);
  assert.ok(propertyNamesErrorFor(inCreate.errors, 'seriesNumber'), JSON.stringify(inCreate.errors));
});

test('series number is bounded like a journal number', () => {
  const db = compile('reference', 'db');
  assert.equal(db({ ...createSerialMonograph(), seriesNumber: 'x'.repeat(11) }), false);
  assert.equal(db({ ...createJournalArticle(), journalNumber: 'x'.repeat(11) }), false);
  assert.equal(db({ ...createSerialMonograph(), seriesNumber: 'x'.repeat(10) }), true, JSON.stringify(db.errors));
});

test('other allows every declared field and still rejects an undeclared one', () => {
  const inCreate = compile('reference', 'in-create');
  const other = {
    publicationType: 'other', title: 't', publicationYear: '2001',
    publisher: 'GSA', publicationCity: 'Boulder', editors: 'e', journalTitle: 'j', bookType: 'other',
  };
  assert.equal(inCreate(other), true, JSON.stringify(inCreate.errors));
  assert.equal(inCreate({ ...other, bogus: 1 }), false);
});

test('a missing publicationType applies no type rule', () => {
  const inCreate = compile('reference', 'in-create');
  assert.equal(inCreate({ title: 't', publicationYear: '2001' }), false);
  assert.deepEqual(
    inCreate.errors.map((e) => e.params?.missingProperty).filter(Boolean),
    ['publicationType'],
  );
});

test('reference title is required on create only', () => {
  const { title, ...untitled } = createJournalArticle();
  assert.equal(compile('reference', 'db')(untitled), true);
  const inCreate = compile('reference', 'in-create');
  assert.equal(inCreate(untitled), false);
  assert.ok(inCreate.errors.some((e) => e.params?.missingProperty === 'title'));
});

test('bookType belongs to standalone books', () => {
  const inCreate = compile('reference', 'in-create');
  assert.equal(inCreate({ ...createStandaloneBook(), bookType: 'Ph.D. thesis' }), true, JSON.stringify(inCreate.errors));
  assert.equal(inCreate({ ...createJournalArticle(), bookType: 'Ph.D. thesis' }), false);
  assert.ok(propertyNamesErrorFor(inCreate.errors, 'bookType'));
});

test('reference patch-guard blocks exactly permid and legacyIDs', () => {
  const guard = deriveVariant(applyEnums(sources.reference, enums), 'patch-guard');
  assert.deepEqual(guard.propertyNames.not.enum, ['permid', 'legacyIDs']);
});

test('reference exposes no provenance columns and declares no codec', () => {
  const { properties } = sources.reference;
  for (const name of ['authorizer', 'enterer', 'authorizerPersonID', 'entererPersonID']) assert.equal(name in properties, false, name);
  assert.deepEqual(properties.permid['x-storage'], { column: 'permid' });
  assert.deepEqual(collectCodecSources(sources.reference), []);
});

// ---------- authority ----------

const storedAuthority = () => ({
  legacyIDs: { oldpbdbIDs: ['478544', '478546'] },
  citation: 'Brazidec and Perrichot 2022',
  descriptors: ['Brazidec', 'Perrichot'],
  year: '2022',
  publishedInReference: true,
});
const createAuthority = () => ({ reference: { permid: 'r-1' }, citation: 'Gaudry 1865', descriptors: ['Gaudry'], year: '1865', publishedInReference: false });

test('authority db declares neither permid nor reference and requires only the legacy two', () => {
  const db = deriveVariant(sources.authority, 'db');
  assert.deepEqual(Object.keys(db.properties), ['citation', 'descriptors', 'year', 'publishedInReference', 'legacyIDs']);
  assert.deepEqual(db.required, ['citation', 'publishedInReference']);
  assert.equal('allOf' in db, false, 'x-create not merged into db');
});

test('authority db: stored and sentinel payloads pass; legacy rules still hold', () => {
  const validate = compile('authority', 'db');
  assert.equal(validate(storedAuthority()), true, JSON.stringify(validate.errors));
  const sentinel = { legacyIDs: { oldpbdbIDs: ['12'] }, citation: 'authority unknown', descriptors: [], year: '0', publishedInReference: false };
  assert.equal(validate(sentinel), true, JSON.stringify(validate.errors));
  const { year, ...noYear } = storedAuthority();
  assert.equal(validate(noYear), true);
  const { citation, ...noCitation } = storedAuthority();
  const { publishedInReference, ...noPir } = storedAuthority();
  assert.equal(validate(noCitation), false);
  assert.equal(validate(noPir), false);
  assert.equal(validate({ ...storedAuthority(), year: '19690' }), false);
  assert.equal(validate({ ...storedAuthority(), extinct: true }), false);
  assert.equal(validate({ ...storedAuthority(), reference: 'r-1' }), false, 'reference lives in a column');
  assert.equal(validate({ ...storedAuthority(), descriptors: [1] }), false);
});

test('authority in-create requires reference and a four-digit year when one is given', () => {
  const validate = compile('authority', 'in-create');
  assert.equal(validate(createAuthority()), true, JSON.stringify(validate.errors));
  const { reference, ...noReference } = createAuthority();
  assert.equal(validate(noReference), false);
  assert.ok(validate.errors.some((e) => e.params?.missingProperty === 'reference'));
  assert.equal(validate({ ...createAuthority(), year: '0' }), false);
  assert.equal(validate({ ...createAuthority(), year: 'abc' }), false);
  assert.equal(validate({ ...createAuthority(), year: '1969' }), true);
  // The sentinel stays enterable, without a year.
  assert.equal(validate({ reference: { permid: 'r-1' }, citation: 'authority unknown', descriptors: [], publishedInReference: false }), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...createAuthority(), permid: 'x' }), false);
  assert.equal(validate({ ...createAuthority(), legacyIDs: { oldpbdbIDs: ['1'] } }), false);
});

test('authority in-create takes the reference as a link object carrying only its permid', () => {
  const validate = compile('authority', 'in-create');
  for (const reference of ['r-1', {}, null, { permid: 'r-1', title: 'T' }, { permid: 'r-1', href: '/x' }]) {
    assert.equal(validate({ ...createAuthority(), reference }), false, JSON.stringify(reference));
  }
  assert.equal(validate({ ...createAuthority(), reference: { permid: 'r-1', title: 'T' } }), false);
  assert.ok(validate.errors.some((e) => e.instancePath === '/reference' && e.params?.additionalProperty === 'title'));
});

test('authority patch-guard blocks exactly permid and legacyIDs', () => {
  const guard = deriveVariant(sources.authority, 'patch-guard');
  assert.deepEqual(guard.propertyNames.not.enum, ['permid', 'legacyIDs']);
  assert.equal(compile('authority', 'patch-guard')({ reference: 'r-2', year: '1999' }), true);
});

test('authority out requires reference: a link object, or null when the reference was removed', () => {
  const validate = compile('authority', 'out');
  const read = (reference) => ({ ...storedAuthority(), permid: 'a-1', reference });
  assert.equal(validate(read({ permid: 'r-1', title: 'T', href: '/api/v1/references/r-1' })), true, JSON.stringify(validate.errors));
  assert.equal(validate(read({ permid: 'r-1', href: '/api/v1/references/r-1' })), true, 'an untitled reference');
  assert.equal(validate(read(null)), true, 'a removed reference');
  assert.equal(validate(read('r-1')), false, 'the string form is gone');
  assert.equal(validate(read({ permid: 'r-1', authors: [] })), false);
  assert.equal(validate({ ...storedAuthority(), permid: 'a-1' }), false);
});

// ---------- schema ----------

const storedSchema = () => ({
  legacyIDs: { pbotID: '565ba802-d652-4116-a895-56ebe06ed17b' },
  title: 'Fungi Morphology',
  year: '2023',
  purpose: 'Describe fungal remains',
  authors: [{ order: 1, givenName: 'Claire', familyName: 'Cleveland' }],
  partsPreserved: ['leaf'],
  notableFeatures: ['trace fossils (e.g., insect damage)'],
});
const createSchema = () => ({ ...storedSchema(), legacyIDs: undefined, primaryReference: { permid: 'r-1' } });
const withoutUndefined = (o) => JSON.parse(JSON.stringify(o));

test('schema db declares neither permid nor a reference field and requires only title and year', () => {
  const db = deriveVariant(sources.schema, 'db');
  assert.deepEqual(Object.keys(db.properties), ['title', 'year', 'purpose', 'authors', 'acknowledgments', 'partsPreserved', 'notableFeatures', 'legacyIDs']);
  assert.deepEqual(db.required, ['title', 'year']);
  assert.equal('allOf' in db, false, 'x-create not merged into db');
});

test('schema source declares no character/state tree', () => {
  for (const key of ['characters', 'states', 'schemaDefinition']) assert.equal(key in sources.schema.properties, false, key);
  assert.equal('$defs' in sources.schema, false);
});

test('schema db: a stored payload passes; legacy rules still hold', () => {
  const validate = compile('schema', 'db');
  assert.equal(validate(storedSchema()), true, JSON.stringify(validate.errors));
  assert.equal(validate({ legacyIDs: { pbotID: 'p' }, title: 't', year: '2009' }), true, 'minimal payload');
  const { title, ...noTitle } = storedSchema();
  const { year, ...noYear } = storedSchema();
  assert.equal(validate(noTitle), false);
  assert.equal(validate(noYear), false);
  assert.equal(validate({ ...storedSchema(), year: '20230' }), false);
  assert.equal(validate({ ...storedSchema(), year: 'abc' }), true, 'db is loose on year beyond its length');
  assert.equal(validate({ ...storedSchema(), authors: [] }), false);
  assert.equal(validate({ ...storedSchema(), authors: [{ order: 0, givenName: 'a', familyName: 'b' }] }), false);
  assert.equal(validate({ ...storedSchema(), characters: [] }), false);
  assert.equal(validate({ ...storedSchema(), references: [{ permid: 'r-1', order: '1' }] }), false, 'references[] is gone');
  assert.equal(validate({ ...storedSchema(), primaryReference: { permid: 'r-1' } }), false, 'references live in a column and child rows');
});

test('schema db: dictionary values are enforced', () => {
  const validate = compile('schema', 'db');
  assert.equal(validate({ ...storedSchema(), partsPreserved: ['bark'] }), false);
  assert.equal(validate({ ...storedSchema(), notableFeatures: ['pith structure'] }), false);
});

test('schema in-create requires a primary reference and a four-digit year', () => {
  const validate = compile('schema', 'in-create');
  const body = withoutUndefined(createSchema());
  assert.equal('additionalReferences' in body, false);
  assert.equal(validate(body), true, JSON.stringify(validate.errors));
  const { primaryReference, ...noPrimary } = body;
  assert.equal(validate(noPrimary), false);
  assert.ok(validate.errors.some((e) => e.params?.missingProperty === 'primaryReference'));
  assert.equal(validate({ ...noPrimary, references: [{ permid: 'r-1', order: '1' }] }), false, 'references[] is gone');
  assert.equal(validate({ ...body, additionalReferences: [] }), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...body, additionalReferences: [{ permid: 'r-2' }] }), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...body, additionalReferences: [{ permid: 'r-2', order: '2' }] }), false, 'no order');
  assert.ok(validate.errors.some((e) => e.instancePath === '/additionalReferences/0' && e.params?.additionalProperty === 'order'));
  assert.equal(validate({ ...body, primaryReference: { permid: 'r-1', title: 'x' } }), false, 'the label is read-only');
  assert.equal(validate({ ...body, year: '0' }), false);
  assert.equal(validate({ ...body, year: 'abc' }), false);
  assert.equal(validate({ ...body, year: '2023' }), true);
  assert.equal(validate({ ...body, permid: 'x' }), false);
  assert.equal(validate({ ...body, legacyIDs: { pbotID: 'p' } }), false);
});

test('schema references are annotated as on collection', () => {
  const { primaryReference, additionalReferences } = sources.schema.properties;
  assert.deepEqual(primaryReference['x-storage'], { column: 'reference_id', codec: 'referencePermid' });
  assert.deepEqual(primaryReference['x-link'], { target: 'references', label: 'title' });
  assert.deepEqual(additionalReferences['x-storage'], { table: 'additional_schema_refs', codec: 'referenceLinks' });
  assert.deepEqual(additionalReferences.items['x-link'], { target: 'references', label: 'title' });
  for (const node of [primaryReference, additionalReferences, additionalReferences.items]) assert.equal('readOnly' in node, false);
  for (const key of ['minItems', 'uniqueItems']) assert.equal(key in additionalReferences, false, key);
  assert.equal('references' in sources.schema.properties, false);
  assert.deepEqual(sources.schema.required, ['title', 'year']);
});

test('in-create: a reference item keyed by the old name referenceID is rejected for its missing permid', () => {
  const cases = {
    collection: [createCollection({ admin0: 'FR' }), { additionalReferences: [{ referenceID: 'r-1' }] }],
    schema: [withoutUndefined(createSchema()), { additionalReferences: [{ referenceID: 'r-1' }] }],
  };
  for (const [entity, [body, oldKey]] of Object.entries(cases)) {
    const validate = compile(entity, 'in-create');
    assert.equal(validate(body), true, `${entity}: ${JSON.stringify(validate.errors)}`);
    assert.equal(validate({ ...body, ...oldKey }), false, entity);
    assert.ok(validate.errors.some((e) => e.params?.missingProperty === 'permid'), entity);
  }
});

test('schema patch-guard blocks exactly permid and legacyIDs', () => {
  const guard = deriveVariant(sources.schema, 'patch-guard');
  assert.deepEqual(guard.propertyNames.not.enum, ['permid', 'legacyIDs']);
});

test('schema out: additional references, a null primary, an empty set, and no order', () => {
  const validate = compile('schema', 'out');
  const href = (p) => `/api/v1/references/${p}`;
  const read = (primaryReference, additionalReferences) => ({ ...storedSchema(), permid: 's-1', primaryReference, additionalReferences });
  const r1 = { permid: 'r-1', title: 'T', href: href('r-1') };
  const r2 = { permid: 'r-2', href: href('r-2') };
  assert.equal(validate(read(r1, [r2])), true, JSON.stringify(validate.errors));
  assert.equal(validate(read(r1, [])), true, 'no additional references');
  assert.equal(validate(read(null, [r2])), true, 'a removed primary');
  assert.equal(validate(read(r1, [{ ...r2, order: '2' }])), false, 'no order');
  assert.equal(validate({ ...storedSchema(), permid: 's-1', references: [{ permid: 'r-1', order: '1' }] }), false, 'references[] is gone');
});

// ---------- character and state ----------

for (const entity of ['character', 'state']) {
  const stored = { legacyIDs: { pbotID: 'p-1' }, name: 'General Features', definition: 'Position, attachement, organ' };

  test(`${entity} db declares legacyIDs, name and definition and requires only name`, () => {
    const db = deriveVariant(sources[entity], 'db');
    assert.deepEqual(Object.keys(db.properties), ['name', 'definition', 'legacyIDs']);
    assert.deepEqual(db.required, ['name']);
    assert.equal('allOf' in db, false, 'x-create not merged into db');
  });

  test(`${entity} db: definition optional, never null; legacy rules hold`, () => {
    const validate = compile(entity, 'db');
    assert.equal(validate(stored), true, JSON.stringify(validate.errors));
    const { definition, ...noDefinition } = stored;
    assert.equal(validate(noDefinition), true, JSON.stringify(validate.errors));
    assert.equal(validate({ ...stored, definition: null }), false);
    const { name, ...noName } = stored;
    assert.equal(validate(noName), false);
    assert.equal(validate({ ...stored, name: '' }), true, 'db is not stricter than the legacy schema');
    for (const key of ['order', 'parentCharacter', 'quantitative']) assert.equal(validate({ ...stored, [key]: 1 }), false, key);
  });

  test(`${entity} in-create requires a non-empty name`, () => {
    const validate = compile(entity, 'in-create');
    assert.equal(validate({ name: '' }), false);
    assert.equal(validate({ name: 'Leaf shape' }), true, JSON.stringify(validate.errors));
    assert.equal(validate({}), false);
    assert.equal(validate({ name: 'x', permid: 'p' }), false);
    assert.equal(validate({ name: 'x', legacyIDs: { pbotID: 'p' } }), false);
  });

  test(`${entity} patch-guard blocks exactly permid and legacyIDs`, () => {
    assert.deepEqual(deriveVariant(sources[entity], 'patch-guard').propertyNames.not.enum, ['permid', 'legacyIDs']);
  });
}

test('character and state declare no codec, so the schema tree merges them with no codec context', () => {
  for (const entity of ['character', 'state']) {
    assert.deepEqual(collectCodecSources(sources[entity]), [], entity);
    assert.equal(JSON.stringify(sources[entity]).includes('"codec"'), false, entity);
  }
});

test('state in-create: quantitative is settable and optional', () => {
  const validate = compile('state', 'in-create');
  assert.equal(validate({ name: 'length', quantitative: true }), true, JSON.stringify(validate.errors));
  assert.equal(validate({ name: 'ovate' }), true);
  assert.equal(compile('character', 'in-create')({ name: 'x', quantitative: true }), false, 'character has no quantitative');
  assert.equal(compile('state', 'patch-guard')({ quantitative: false }), true);
});

test('state quantitative round-trips through its column, and is absent from split when omitted', () => {
  const merged = merge(sources.state, { jsonb: { name: 'quantity' }, columns: { permid: 's-1', quantitative: true } });
  assert.deepEqual(merged, { name: 'quantity', permid: 's-1', quantitative: true });
  assert.equal(compile('state', 'out')(merged), true);
  const { permid, ...writable } = merged;
  assert.deepEqual(split(sources.state, writable), { jsonb: { name: 'quantity' }, columns: { quantitative: true }, children: {} });
  assert.deepEqual(split(sources.state, { name: 'ovate' }).columns, {});
});

// ---------- taxon ----------

test('taxon is read-only: no write variants, and nothing in jsonb', () => {
  assert.equal(sources.taxon.readOnly, true);
  for (const v of ['in-create', 'patch-guard']) assert.throws(() => deriveVariant(sources.taxon, v), /read-only/);
  assert.deepEqual(deriveVariant(sources.taxon, 'db').properties, {});
  for (const [name, prop] of Object.entries(sources.taxon.properties)) assert.ok(prop['x-storage']?.column, name);
});

test('taxon out validates a taxon read, with null status, authority and accepted links', () => {
  const validate = createAjv().compile(deriveVariant(sources.taxon, 'out'));
  const taxon = {
    permid: 't-1', name: 'Calymene blumenbachii', rank: 'species', nomenclaturalStatus: null,
    authority: { permid: 'aut-1', citation: 'Brongniart 1822', href: '/api/v1/authorities/aut-1' },
    accepted: { permid: 't-1', name: 'Calymene blumenbachii', href: '/api/v1/taxa/t-1' },
  };
  assert.equal(validate(taxon), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...taxon, authority: null, nomenclaturalStatus: 'nomen dubium' }), true, 'no authority');
  assert.equal(validate({ ...taxon, rank: 'not a dictionary rank' }), true, 'dictionary enums are not enforced on out');
  assert.equal(validate({ ...taxon, containingTaxa: null }), false, 'the chain is not part of the source');
  assert.deepEqual(collectEnumSources(sources.taxon), [
    { table: 'taxonomy_ranks', column: 'taxonomy_rank' },
    { table: 'nomenclatural_statuses', column: 'status' },
  ]);
});

// ---------- occurrence ----------

test('occurrence is read-only: no write variants, and nothing in jsonb', () => {
  assert.equal(sources.occurrence.readOnly, true);
  for (const v of ['in-create', 'patch-guard']) assert.throws(() => deriveVariant(sources.occurrence, v), /read-only/);
  assert.deepEqual(deriveVariant(sources.occurrence, 'db').properties, {});
  for (const [name, prop] of Object.entries(sources.occurrence.properties)) assert.ok(prop['x-storage'], name);
});

test('occurrence properties are in response order', () => {
  assert.deepEqual(Object.keys(sources.occurrence.properties), [
    'permid', 'collection', 'reference', 'identification', 'acceptedTaxon', 'plantOrgans', 'abundance', 'legacyIDs',
  ]);
  assert.deepEqual(Object.keys(sources.occurrence.properties.identification.properties), [
    'permid', 'href', 'name', 'genus', 'subgenus', 'species', 'subspecies', 'taxon', 'reference',
  ]);
});

test('occurrence resolutions and organs have one definition, the identification source\'s', () => {
  const own = sources.occurrence.properties.identification.properties;
  const theirs = sources.identification.properties.identification.properties;
  for (const rank of ['genus', 'subgenus', 'species', 'subspecies']) {
    assert.equal(own[rank].properties.resolution.enum, theirs[rank].properties.resolution.enum, rank);
  }
  assert.equal(sources.occurrence.properties.plantOrgans.items, sources.identification.properties.plantOrgans.items);
});

test('occurrence out validates an occurrence read, with an orphan taxon, null links and no abundance', () => {
  const validate = compile('occurrence', 'out');
  const occurrence = {
    permid: 'OCC-1-00',
    collection: { permid: 'COL-1-00', name: 'A quarry', href: 'http://x/collections/COL-1-00' },
    reference: { permid: 'REF-1-00', title: 'First', href: 'http://x/references/REF-1-00' },
    identification: {
      permid: 'OCC-2-00', href: 'http://x/occurrences/OCC-1-00/identifications/OCC-2-00', name: 'Dielasma cf. bovidens',
      genus: { name: 'Dielasma' }, species: { resolution: 'cf.', name: 'bovidens' },
      taxon: { permid: 'TXN-1-00', name: 'Dielasma bovidens', href: 'http://x/taxa/TXN-1-00' },
      reference: { permid: 'REF-2-00', title: 'Second', href: 'http://x/references/REF-2-00' },
    },
    acceptedTaxon: { permid: 'TXN-1-00', name: 'Dielasma bovidens', href: 'http://x/taxa/TXN-1-00' },
    plantOrgans: ['leaf'],
    abundance: { value: '3', unit: 'specimens' },
    legacyIDs: { oldpbdbID: '1' },
  };
  assert.equal(validate(occurrence), true, JSON.stringify(validate.errors));
  const orphan = {
    ...occurrence, acceptedTaxon: null, abundance: null,
    identification: { ...occurrence.identification, name: null, taxon: { permid: 'TXN-9-00' } },
  };
  assert.equal(validate(orphan), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...occurrence, identification: { ...occurrence.identification, identification: {} } }), false,
    'the ranks are lifted, not nested');
  assert.equal(validate({ ...occurrence, winningIdentificationId: '7' }), false, 'no internal columns');
  assert.equal(validate({ ...occurrence, identification: { ...occurrence.identification, genus: { resolution: 'n. sp.' } } }), false,
    'the resolution enums apply');
});
