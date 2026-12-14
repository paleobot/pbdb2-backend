## Why

A collection's or schema's primary reference is listed again among its `additionalReferences`. This
is true of 277,995 of the 278,150 current collections that have child rows on localhost, and of the
one `additional_schema_refs` row. The repeat comes from the sources, and the migrations copy it
unchanged:
- Classic's `secondary_refs` lists the collection's own primary for 277,996 of the 278,151
  collections that have rows.
- PBot links schema `04304e5a…` ("Dicots Quantitative Schema: Summary") to the same Reference
  twice, both times with a blank `order`.

The API adds nothing; it returns the stored rows. On 2026-12-10 we decided that pbdb2 must not
repeat the primary. That holds in the database and in the API, whatever the committee decides about
reference order. The migrations write the repeat today, and nothing stops a future writer from
doing the same.

## What Changes

- **Collections migration:** `migrate-collections.js` stops inserting a `secondary_refs` row when its
  resolved `refs.id` is the collection's primary. It counts the skipped rows and reports the total.
- **PBot schemas migration:** `migrate-pbot-schemas.js` stops inserting an additional reference when
  its resolved `refs.id` is the schema's primary, or has already been inserted for that schema. It
  counts the skipped rows and reports the total.
- **DDL (`db/02-core.sql`), three guarantees:**
  - `UNIQUE (collection_id, reference_id)` on `additional_collection_refs` and
    `UNIQUE (schema_id, reference_id)` on `additional_schema_refs`. The new unique index replaces the
    plain `additional_collection_refs_collection_idx`.
  - Deferred constraint triggers that refuse any committed state in which a child row cites its
    parent's `reference_id`. They fire on child INSERT, on child UPDATE (the version swing moves
    child rows onto a new version) and on parent UPDATE of `reference_id`. The check runs at COMMIT,
    so a writer can swap a primary with an additional reference in one transaction, in any order.
- **Payload sources and docs:** `collection.schema.js` and `schema.schema.js` no longer describe a
  repeat. That covers the field descriptions, which feed the OpenAPI document, and the comments,
  whose counts are out of date. `api/docs/response-contracts.md` and `docs/api-design-backlog.md`
  ("Collection reference model") record the fix. The backlog also records the rule for the future
  write path: a write whose merged result cites the primary among `additionalReferences` is a
  **400**. The server does not swap them for the client; a client that wants to swap them sends both
  fields.
- **Tests:** fixtures that repeat the primary, in unit and integration tests, stop doing so. New
  integration tests cover the constraint and the triggers.
- **Data:** this is **BREAKING** for API output. After a rebuild of localhost and Aurora, 87,601
  current collections keep `additionalReferences`. About 190,000 others now return `[]` where they
  returned their primary. `additional_collection_refs` drops from 441,514 rows to 163,519.

## Capabilities

### New Capabilities
- `additional-refs-integrity`: the database guarantees that a collection's or schema's additional
  references contain neither its primary reference nor a duplicate. This covers the UNIQUE
  constraints and the deferred constraint triggers, and how they interact with the version swing.

### Modified Capabilities
- `collection-migration`: a secondary ref that resolves to the collection's primary is skipped and
  counted.
- `pbot-schema-migration`: an additional reference that resolves to the primary, or to one already
  inserted, is skipped and counted.
- `payload-schema-variants`: the collection and schema sources stop saying that `additionalReferences`
  may or usually does include the primary. The "primary may repeat" scenarios go.
- `reference-enrichment`: reads no longer say the primary usually appears in both fields. The "primary
  repeats as stored" scenario goes.
- `data-access`: the merge scenarios stop using a child row that cites the primary.
- `migration-runner`: `additional_schema_refs` is no longer a table `pbot-schemas` must grow. Its only PBot
  row is the repeat, so it is legitimately empty, like `cycle_cuts` (found in the first localhost rebuild).

## Impact

- **Source to target:** MariaDB `secondary_refs` (`collection_no`, `reference_no`) →
  `additional_collection_refs`, and PBot `Schema.references[].Reference` →
  `additional_schema_refs`. Type mappings are unchanged. The relevant anomaly-report entries are the
  `secondary_refs` orphans (42 by `reference_no`, 11 by `collection_no`), which are already skipped
  as orphans. The primary repeat is not in the anomaly report: it is Classic's convention, not an
  integrity fault.
- **Data integrity:** only redundant rows are dropped. Each skipped row cites the reference that the
  parent's `reference_id` already holds, so no citation is lost. The 155 collections whose child rows
  do not list their primary keep all their rows. The deferred triggers add a check per child row at
  COMMIT. The collections step runs about 163,519 of those checks, each two primary-key lookups. If
  one fails, the step's whole transaction rolls back rather than half-loading.
- **Code:** `migrations/src/collections-migration/migrate-collections.js`,
  `migrations/src/pbot-schemas-migration/migrate-pbot-schemas.js`, `db/02-core.sql`,
  `payloadSchemas/collection.schema.js`, `payloadSchemas/schema.schema.js`, tests under
  `payloadSchemas/tests`, `api/test` and `api/test/integration`, `api/docs/response-contracts.md` and
  `docs/api-design-backlog.md`.
- **Databases:** localhost `pbdb` and Aurora `pbdb2_migration_test` are rebuilt as part of this
  change. Localhost keeps its old database as a backup until the checks pass.
- **API:** read code is unchanged. Responses change only because the stored rows change.
