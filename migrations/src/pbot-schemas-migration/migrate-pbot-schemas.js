import { pg, closePg } from '../lib/pg-pool.js';
import { mintPermids } from '../lib/permids.js';
import { PBOT_GRAPHQL_URL, pbotHeaders, pbotAccessLabel, includePrivateRequested } from '../lib/pbot.js';
import { schemaSource } from '../../../payloadSchemas/schema.schema.js';
import { characterSource } from '../../../payloadSchemas/character.schema.js';
import { stateSource } from '../../../payloadSchemas/state.schema.js';
import { resolveEnums } from '../../../payloadSchemas/lib/enums.js';
import { deriveVariant } from '../../../payloadSchemas/lib/variants.js';
import { createAjv } from '../../../payloadSchemas/lib/ajv.js';

// --- Constants ---

const AUTHORIZER_PERSON_ID = 1106; // Douglas Meredith

// Lowercase lookup map for case-insensitive matching, built from an enum the
// schema source resolved from its dictionaries table, so the table is the only list.
function enumMap(values) {
  return new Map(values.map((v) => [v.toLowerCase(), v]));
}

// --- GraphQL queries ---

const SCHEMA_QUERY = `{
  Schema {
    pbotID
    title
    year
    purpose
    acknowledgments
    partsPreserved {
      type
    }
    notableFeatures {
      name
    }
    references {
      order
      Reference {
        pbotID
        pbdbid
        title
      }
    }
    authoredBy {
      order
      Person {
        given
        surname
      }
    }
    enteredBy {
      type
      timestamp { formatted }
      Person {
        pbotID
      }
    }
  }
}`;

const CHARACTER_QUERY = `{
  Character {
    pbotID
    name
    definition
    order
    characterOf {
      ... on Schema { pbotID }
      ... on Character { pbotID }
    }
    enteredBy {
      type
      timestamp { formatted }
      Person {
        pbotID
      }
    }
  }
}`;

const STATE_QUERY = `{
  State {
    pbotID
    name
    definition
    order
    stateOf {
      ... on Character { pbotID }
      ... on State { pbotID }
    }
    enteredBy {
      type
      timestamp { formatted }
      Person {
        pbotID
      }
    }
  }
}`;

// --- GraphQL fetch ---

async function fetchPbot(query, entityName) {
  const response = await fetch(PBOT_GRAPHQL_URL, {
    method: 'POST',
    headers: pbotHeaders(includePrivateRequested()),
    body: JSON.stringify({ query }),
  });

  if (!response.ok) {
    throw new Error(`GraphQL request failed: ${response.status} ${response.statusText}`);
  }

  const json = await response.json();
  if (json.errors) {
    throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  }

  return json.data[entityName];
}

// --- Enterer resolution ---

function resolveEnterer(record, label) {
  const entries = record.enteredBy || [];
  if (entries.length === 0) {
    console.warn(`  WARNING: ${label} ${record.pbotID} has no enteredBy entries`);
    return null;
  }

  const createEntry = entries.find((e) => e.type === 'CREATE');
  if (createEntry) return createEntry;

  console.warn(`  WARNING: ${label} ${record.pbotID} has no CREATE enteredBy — using earliest timestamp`);
  const sorted = [...entries].sort((a, b) => {
    const ta = a.timestamp?.formatted || '';
    const tb = b.timestamp?.formatted || '';
    return ta.localeCompare(tb);
  });
  return sorted[0];
}

// --- Lookup helpers ---

async function lookupPersonByPbotID(pbotID) {
  const { rows } = await pg.query(
    `SELECT id FROM persons WHERE person->'legacyIDs'->>'pbotID' = $1`,
    [pbotID]
  );
  return rows.length > 0 ? rows[0].id : null;
}

async function lookupRefByPbotID(pbotID) {
  const { rows } = await pg.query(
    `SELECT id FROM refs WHERE reference->'legacyIDs'->>'pbotID' = $1`,
    [pbotID]
  );
  return rows.length > 0 ? rows[0].id : null;
}

// A PBot reference with a pbdbid is skipped by pbot-refs in favour of the Classic
// ref with that reference_no, so it is found here through legacyIDs.oldpbdbID.
async function lookupRefByPbdbID(pbdbid) {
  const { rows } = await pg.query(
    `SELECT id, reference->>'title' AS title FROM refs WHERE reference->'legacyIDs'->>'oldpbdbID' = $1`,
    [pbdbid]
  );
  return rows.length > 0 ? rows[0] : null;
}

// Resolves a cited PBot Reference to a refs.id: by its pbotID first, then by its
// trimmed non-blank pbdbid (the blank test pbot-refs uses to skip it).
// byPbotID(pbotID) → id | null; byPbdbID(pbdbid) → { id, title } | null.
export async function resolveReference(reference, { byPbotID, byPbdbID }) {
  const id = await byPbotID(reference.pbotID);
  if (id) return { id, via: 'pbotID', classicTitle: null };

  const pbdbid = reference.pbdbid?.trim();
  if (pbdbid) {
    const classic = await byPbdbID(pbdbid);
    if (classic) return { id: classic.id, via: 'pbdbid', classicTitle: classic.title };
  }
  return { id: null, via: null, classicTitle: null };
}

const refLookups = { byPbotID: lookupRefByPbotID, byPbdbID: lookupRefByPbdbID };

// Splits a schema's resolved additional citations ({ id, ... }, in order) into
// those to insert and the repeats: one whose refs.id is the primary's or one
// already kept. pbdb2 never repeats the primary (additional-refs-integrity), and
// PBot can link a Schema to one Reference twice, or two PBot references can
// resolve to one Classic ref through pbdbid. Compared on the resolved refs.id.
export function splitRepeats(primaryId, citations) {
  const seen = new Set([String(primaryId)]);
  const insert = [];
  const repeats = [];
  for (const citation of citations) {
    const key = String(citation.id);
    if (seen.has(key)) {
      repeats.push(citation);
    } else {
      seen.add(key);
      insert.push(citation);
    }
  }
  return { insert, repeats };
}

// Names the pbdbid in an unresolved-reference warning, when there is one.
function pbdbidNote(reference) {
  const pbdbid = reference.pbdbid?.trim();
  return pbdbid ? ` (pbdbid ${pbdbid}, no Classic ref)` : '';
}

// Logs a resolution through pbdbid with both titles, so a stub or mistaken pbdbid
// shows on the line itself.
function logPbdbidResolution(schema, reference, resolution, role) {
  console.log(`  Schema ${schema.pbotID} — ${role} reference ${reference.pbotID} resolved via pbdbid ${reference.pbdbid.trim()}: PBot title ${JSON.stringify(reference.title)} → Classic title ${JSON.stringify(resolution.classicTitle)}`);
}

async function resolveEntererPgId(record, label) {
  const enteredByEntry = resolveEnterer(record, label);
  if (!enteredByEntry || !enteredByEntry.Person) return null;

  const pgId = await lookupPersonByPbotID(enteredByEntry.Person.pbotID);
  if (!pgId) {
    console.warn(`  WARNING: ${label} ${record.pbotID} — enterer pbotID ${enteredByEntry.Person.pbotID} not found in persons table`);
  }
  return pgId;
}

// --- Enum mapping ---

function mapEnumValues(values, enumMap, fieldName, recordPbotID) {
  if (!values || values.length === 0) return undefined;

  const mapped = [];
  for (const v of values) {
    // Handle both string values and relationship objects (e.g., { type: "leaf" })
    const raw = typeof v === 'string' ? v : v?.type || v?.name || '';
    if (!raw) continue;

    // Normalize: lowercase and collapse spaces around slashes for matching
    const normalized = raw.toLowerCase().replace(/\s*\/\s*/g, '/');
    const match = enumMap.get(normalized);
    if (match) {
      mapped.push(match);
    } else {
      console.warn(`  WARNING: Schema ${recordPbotID} — unrecognized ${fieldName} value: '${raw}'`);
    }
  }
  return mapped.length > 0 ? mapped : undefined;
}

// --- Schema JSONB builder ---

function buildSchemaJsonb(schema, enumMaps) {
  const jsonb = {
    legacyIDs: { pbotID: schema.pbotID },
    title: schema.title,
    year: schema.year,
  };

  if (schema.purpose && schema.purpose.trim()) {
    jsonb.purpose = schema.purpose.trim();
  }

  if (schema.acknowledgments && schema.acknowledgments.trim()) {
    jsonb.acknowledgments = schema.acknowledgments.trim();
  }

  // partsPreserved — case-insensitive enum mapping
  const parts = mapEnumValues(schema.partsPreserved, enumMaps.partsPreserved, 'partsPreserved', schema.pbotID);
  if (parts) jsonb.partsPreserved = parts;

  // notableFeatures — case-insensitive enum mapping
  const features = mapEnumValues(schema.notableFeatures, enumMaps.notableFeatures, 'notableFeatures', schema.pbotID);
  if (features) jsonb.notableFeatures = features;

  // authors from authoredBy, sorted by order, preserving order value
  const authoredBy = schema.authoredBy || [];
  if (authoredBy.length > 0) {
    const sorted = [...authoredBy].sort((a, b) => {
      const oa = parseInt(a.order || '0', 10);
      const ob = parseInt(b.order || '0', 10);
      return oa - ob;
    });
    jsonb.authors = sorted.map((a) => ({
      familyName: a.Person?.surname || '',
      givenName: a.Person?.given || '',
      order: parseInt(a.order || '0', 10),
    }));
  }

  return jsonb;
}

// --- Character JSONB builder ---

// A definition PBot does not have is omitted, not stored as null.
function buildCharacterJsonb(character) {
  const jsonb = {
    legacyIDs: { pbotID: character.pbotID },
    name: character.name,
  };
  if (character.definition != null) jsonb.definition = character.definition;

  return jsonb;
}

// --- State JSONB builder ---

// As for characters, a missing definition is omitted, not stored as null.
function buildStateJsonb(state) {
  const jsonb = {
    legacyIDs: { pbotID: state.pbotID },
    name: state.name,
  };
  if (state.definition != null) jsonb.definition = state.definition;

  return jsonb;
}

// --- Main ---

async function main() {
  const startTime = new Date();
  console.log(`[${startTime.toISOString()}] Starting PBot schema/character/state migration...`);

  const stats = {
    schemasFetched: 0, schemasInserted: 0, schemasSkipped: 0,
    additionalRefsInserted: 0, additionalRefRepeats: 0,
    primaryRefsViaPbdbid: 0, additionalRefsViaPbdbid: 0,
    charactersFetched: 0, charactersInserted: 0, characterOrphans: 0, charactersSkipped: 0,
    statesFetched: 0, statesInserted: 0, stateOrphans: 0, statesSkipped: 0,
  };

  // Resolve each source once: its db variant validates every payload, and the
  // schema source's dictionary enums drive the case-insensitive mapping.
  const ajv = createAjv();
  const resolved = await resolveEnums(pg, schemaSource);
  const validators = {
    Schema: ajv.compile(deriveVariant(resolved, 'db')),
    Character: ajv.compile(deriveVariant(await resolveEnums(pg, characterSource), 'db')),
    State: ajv.compile(deriveVariant(await resolveEnums(pg, stateSource), 'db')),
  };
  const enumMaps = {
    partsPreserved: enumMap(resolved.properties.partsPreserved.items.enum),
    notableFeatures: enumMap(resolved.properties.notableFeatures.items.enum),
  };

  // =====================================================================
  // PHASE 0: Fetch and validate everything
  // =====================================================================

  console.log(`\n  PBot access: ${pbotAccessLabel(includePrivateRequested())}`);
  console.log(`\n  Fetching schemas from ${PBOT_GRAPHQL_URL}...`);
  const allSchemas = await fetchPbot(SCHEMA_QUERY, 'Schema');
  stats.schemasFetched = allSchemas.length;
  console.log(`  Fetched ${allSchemas.length} schemas from PBot`);

  console.log(`\n  Fetching characters from ${PBOT_GRAPHQL_URL}...`);
  const allCharacters = await fetchPbot(CHARACTER_QUERY, 'Character');
  stats.charactersFetched = allCharacters.length;
  console.log(`  Fetched ${allCharacters.length} characters from PBot`);

  console.log(`\n  Fetching states from ${PBOT_GRAPHQL_URL}...`);
  const allStates = await fetchPbot(STATE_QUERY, 'State');
  stats.statesFetched = allStates.length;
  console.log(`  Fetched ${allStates.length} states from PBot`);

  // Build and validate every payload before inserting any row. The script has no
  // transaction, so a failure found mid-insert would leave the step half written.
  // Records the insert phases skip, or leave as orphans, are validated too: a
  // malformed payload is a defect either way.
  let invalid = 0;
  const buildAll = (kind, records, build) => {
    const built = new Map(); // pbotID → validated jsonb
    const validate = validators[kind];
    for (const record of records) {
      const jsonb = build(record);
      if (!validate(jsonb)) {
        invalid++;
        console.error(`  INVALID: ${kind} ${record.pbotID} fails its db variant`);
        console.error('  payload:', JSON.stringify(jsonb));
        console.error('  errors:', JSON.stringify(validate.errors, null, 2));
      }
      built.set(record.pbotID, jsonb);
    }
    return built;
  };
  const schemaJsonb = buildAll('Schema', allSchemas, (schema) => buildSchemaJsonb(schema, enumMaps));
  const characterJsonb = buildAll('Character', allCharacters, buildCharacterJsonb);
  const stateJsonb = buildAll('State', allStates, buildStateJsonb);
  if (invalid > 0) {
    throw new Error(`${invalid} payload(s) failed validation; nothing was inserted`);
  }
  console.log(`\n  Validated ${allSchemas.length} schema, ${allCharacters.length} character and ${allStates.length} state payloads`);

  // =====================================================================
  // PHASE 1: Schemas
  // =====================================================================

  const schemaPbotIdToId = new Map(); // pbotID → PG id

  for (const schema of allSchemas) {
    // Resolve enterer
    const entererPgId = await resolveEntererPgId(schema, 'Schema');
    if (!entererPgId) {
      console.warn(`  WARNING: Skipping schema ${schema.pbotID} — no enterer resolved`);
      stats.schemasSkipped++;
      continue;
    }

    // Resolve references — sort by order, lowest = primary
    const refs = schema.references || [];
    if (refs.length === 0) {
      console.warn(`  WARNING: Skipping schema ${schema.pbotID} — no references`);
      stats.schemasSkipped++;
      continue;
    }

    const sortedRefs = [...refs].sort((a, b) => {
      const oa = parseInt(a.order || '0', 10);
      const ob = parseInt(b.order || '0', 10);
      return oa - ob;
    });

    // Primary reference (lowest order)
    const primaryRef = sortedRefs[0].Reference;
    if (!primaryRef?.pbotID) {
      console.warn(`  WARNING: Skipping schema ${schema.pbotID} — primary reference has no pbotID`);
      stats.schemasSkipped++;
      continue;
    }

    const primary = await resolveReference(primaryRef, refLookups);
    if (!primary.id) {
      console.warn(`  WARNING: Skipping schema ${schema.pbotID} — primary reference pbotID ${primaryRef.pbotID}${pbdbidNote(primaryRef)} not found in refs table`);
      stats.schemasSkipped++;
      continue;
    }
    if (primary.via === 'pbdbid') {
      logPbdbidResolution(schema, primaryRef, primary, 'primary');
      stats.primaryRefsViaPbdbid++;
    }
    const primaryRefPgId = primary.id;

    const jsonb = schemaJsonb.get(schema.pbotID);

    // Insert schema. Schemas, characters and states each mint their permid at
    // insert, one at a time: which rows insert is only known as the level-by-level
    // parent resolution goes, and these tables are small (~1,700 rows a run).
    const { rows } = await pg.query(
      `INSERT INTO schemas (permid, authorizer_person_id, enterer_person_id, schema, reference_id, preceded_by_id, succeeded_by_id, removed)
       VALUES ($1, $2, $3, $4, $5, NULL, NULL, false)
       RETURNING id`,
      [
        (await mintPermids(pg, 'SCH', 1))[0], // never the pbotID, which stays in schema.legacyIDs.pbotID
        AUTHORIZER_PERSON_ID,
        entererPgId,
        JSON.stringify(jsonb),
        primaryRefPgId,
      ]
    );
    const schemaId = rows[0].id;
    schemaPbotIdToId.set(schema.pbotID, schemaId);
    stats.schemasInserted++;

    // Resolve the additional references, then insert all but the repeats
    const citations = [];
    for (let i = 1; i < sortedRefs.length; i++) {
      const addlRef = sortedRefs[i].Reference;
      if (!addlRef?.pbotID) {
        console.warn(`  WARNING: Schema ${schema.pbotID} — additional reference at order ${sortedRefs[i].order} has no pbotID, skipping`);
        continue;
      }

      const addl = await resolveReference(addlRef, refLookups);
      if (!addl.id) {
        console.warn(`  WARNING: Schema ${schema.pbotID} — additional reference pbotID ${addlRef.pbotID}${pbdbidNote(addlRef)} not found in refs table, skipping`);
        continue;
      }
      if (addl.via === 'pbdbid') {
        logPbdbidResolution(schema, addlRef, addl, 'additional');
        stats.additionalRefsViaPbdbid++;
      }
      citations.push({ id: addl.id, reference: addlRef });
    }

    const { insert, repeats } = splitRepeats(primaryRefPgId, citations);
    for (const { id, reference } of repeats) {
      const what = String(id) === String(primaryRefPgId) ? 'the primary' : 'a reference already listed';
      console.log(`  Schema ${schema.pbotID} — additional reference ${reference.pbotID} repeats ${what} (refs.id ${id}), skipping`);
      stats.additionalRefRepeats++;
    }
    for (const { id } of insert) {
      await pg.query(
        `INSERT INTO additional_schema_refs (authorizer_person_id, enterer_person_id, schema_id, reference_id)
         VALUES ($1, $2, $3, $4)`,
        [AUTHORIZER_PERSON_ID, entererPgId, schemaId, id]
      );
      stats.additionalRefsInserted++;
    }
  }

  console.log(`  Inserted ${stats.schemasInserted} schemas (skipped ${stats.schemasSkipped})`);
  console.log(`  Inserted ${stats.additionalRefsInserted} additional schema refs (skipped ${stats.additionalRefRepeats} repeats)`);

  // =====================================================================
  // PHASE 2: Characters (level-by-level)
  // =====================================================================

  const charPbotIdToId = new Map(); // pbotID → PG id
  let remaining = [...allCharacters];
  let level = 0;

  while (remaining.length > 0) {
    const nextRemaining = [];
    let insertedThisLevel = 0;

    for (const char of remaining) {
      // Determine parent — characterOf is a union (Schema | Character),
      // returns { pbotID } — disambiguate by checking known schema pbotIDs
      let parentSchemaId = null;
      let parentCharacterId = null;

      const parentPbotID = char.characterOf?.pbotID;

      if (!parentPbotID) {
        nextRemaining.push(char);
        continue;
      }

      if (schemaPbotIdToId.has(parentPbotID)) {
        // Parent is a schema
        parentSchemaId = schemaPbotIdToId.get(parentPbotID);
      } else if (charPbotIdToId.has(parentPbotID)) {
        // Parent is a character already inserted
        parentCharacterId = charPbotIdToId.get(parentPbotID);
      } else {
        // Parent not yet inserted — defer to next level
        nextRemaining.push(char);
        continue;
      }

      // Resolve enterer
      const entererPgId = await resolveEntererPgId(char, 'Character');
      if (!entererPgId) {
        console.warn(`  WARNING: Skipping character ${char.pbotID} — no enterer resolved`);
        stats.charactersSkipped++;
        continue;
      }

      const jsonb = characterJsonb.get(char.pbotID);

      const sortOrder = char.order != null ? parseInt(char.order, 10) : null;

      const { rows } = await pg.query(
        `INSERT INTO characters (permid, authorizer_person_id, enterer_person_id, parent_schema_id, parent_character_id, sort_order, character, preceded_by_id, succeeded_by_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, NULL)
         RETURNING id`,
        [
          (await mintPermids(pg, 'CHR', 1))[0], // never the pbotID, which stays in character.legacyIDs.pbotID
          AUTHORIZER_PERSON_ID,
          entererPgId,
          parentSchemaId,
          parentCharacterId,
          isNaN(sortOrder) ? null : sortOrder,
          JSON.stringify(jsonb),
        ]
      );
      charPbotIdToId.set(char.pbotID, rows[0].id);
      insertedThisLevel++;
      stats.charactersInserted++;
    }

    console.log(`  Characters level ${level}: inserted ${insertedThisLevel}`);

    if (insertedThisLevel === 0) {
      // No progress — everything remaining is an orphan
      for (const orphan of nextRemaining) {
        const orphanParent = orphan.characterOf?.pbotID || 'unknown';
        console.warn(`  ORPHAN: Character ${orphan.pbotID} — unresolved parent ${orphanParent}`);
      }
      stats.characterOrphans = nextRemaining.length;
      break;
    }

    remaining = nextRemaining;
    level++;
  }

  console.log(`  Inserted ${stats.charactersInserted} characters total (${stats.characterOrphans} orphans, ${stats.charactersSkipped} skipped)`);

  // =====================================================================
  // PHASE 3: States (level-by-level)
  // =====================================================================

  const statePbotIdToId = new Map(); // pbotID → PG id
  remaining = [...allStates];
  level = 0;

  while (remaining.length > 0) {
    const nextRemaining = [];
    let insertedThisLevel = 0;

    for (const state of remaining) {
      // Determine parent — stateOf is a union (Character | State),
      // returns { pbotID } — disambiguate by checking known character pbotIDs
      let parentCharacterId = null;
      let parentStateId = null;

      const parentPbotID = state.stateOf?.pbotID;

      if (!parentPbotID) {
        nextRemaining.push(state);
        continue;
      }

      if (charPbotIdToId.has(parentPbotID)) {
        // Parent is a character
        parentCharacterId = charPbotIdToId.get(parentPbotID);
      } else if (statePbotIdToId.has(parentPbotID)) {
        // Parent is a state already inserted
        parentStateId = statePbotIdToId.get(parentPbotID);
      } else {
        // Parent not yet inserted — defer to next level
        nextRemaining.push(state);
        continue;
      }

      // Resolve enterer
      const entererPgId = await resolveEntererPgId(state, 'State');
      if (!entererPgId) {
        console.warn(`  WARNING: Skipping state ${state.pbotID} — no enterer resolved`);
        stats.statesSkipped++;
        continue;
      }

      const jsonb = stateJsonb.get(state.pbotID);

      // Quantitative flag
      const quantitative = (state.name || '').toLowerCase() === 'quantity';

      const sortOrder = state.order != null ? parseInt(state.order, 10) : null;

      const { rows } = await pg.query(
        `INSERT INTO states (permid, authorizer_person_id, enterer_person_id, parent_character_id, parent_state_id, sort_order, state, quantitative, preceded_by_id, succeeded_by_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, NULL)
         RETURNING id`,
        [
          (await mintPermids(pg, 'STA', 1))[0], // never the pbotID, which stays in state.legacyIDs.pbotID
          AUTHORIZER_PERSON_ID,
          entererPgId,
          parentCharacterId,
          parentStateId,
          isNaN(sortOrder) ? null : sortOrder,
          JSON.stringify(jsonb),
          quantitative,
        ]
      );
      statePbotIdToId.set(state.pbotID, rows[0].id);
      insertedThisLevel++;
      stats.statesInserted++;
    }

    console.log(`  States level ${level}: inserted ${insertedThisLevel}`);

    if (insertedThisLevel === 0) {
      for (const orphan of nextRemaining) {
        const orphanParent = orphan.stateOf?.pbotID || 'unknown';
        console.warn(`  ORPHAN: State ${orphan.pbotID} — unresolved parent ${orphanParent}`);
      }
      stats.stateOrphans = nextRemaining.length;
      break;
    }

    remaining = nextRemaining;
    level++;
  }

  console.log(`  Inserted ${stats.statesInserted} states total (${stats.stateOrphans} orphans, ${stats.statesSkipped} skipped)`);

  // =====================================================================
  // PHASE 4: Finalization
  // =====================================================================

  // Reset identity sequences
  for (const table of ['schemas', 'characters', 'states']) {
    await pg.query(
      `SELECT setval(pg_get_serial_sequence('${table}', 'id'), (SELECT COALESCE(MAX(id), 1) FROM ${table}))`
    );
  }
  console.log('\n  Identity sequences reset for schemas, characters, states');

  // Summary
  const endTime = new Date();
  const elapsed = ((endTime - startTime) / 1000).toFixed(1);

  console.log('\n  === Migration Summary ===');
  console.log(`  Schemas:    fetched=${stats.schemasFetched}, inserted=${stats.schemasInserted}, skipped=${stats.schemasSkipped}`);
  console.log(`  Additional refs: inserted=${stats.additionalRefsInserted}, repeats=${stats.additionalRefRepeats}`);
  console.log(`  Refs via pbdbid: primary=${stats.primaryRefsViaPbdbid}, additional=${stats.additionalRefsViaPbdbid}`);
  console.log(`  Characters: fetched=${stats.charactersFetched}, inserted=${stats.charactersInserted}, orphans=${stats.characterOrphans}, skipped=${stats.charactersSkipped}`);
  console.log(`  States:     fetched=${stats.statesFetched}, inserted=${stats.statesInserted}, orphans=${stats.stateOrphans}, skipped=${stats.statesSkipped}`);
  console.log(`[${endTime.toISOString()}] Migration complete in ${elapsed}s`);
}

// Only run main() when invoked directly, so resolveReference can be imported for unit tests.
const invokedDirectly = import.meta.url === `file://${process.argv[1]}`;
if (invokedDirectly) {
  main().catch((err) => {
    console.error('Migration failed:', err);
    process.exitCode = 1;
  }).finally(() => closePg());
}
