import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveReference, splitRepeats } from '../pbot-schemas-migration/migrate-pbot-schemas.js';

// Fake lookups standing in for the refs queries: one PBot-written row tagged by
// pbotID, one Classic row tagged by oldpbdbID. Each records what it was asked.
function fakes() {
  const calls = { byPbotID: [], byPbdbID: [] };
  return {
    calls,
    byPbotID: async (pbotID) => {
      calls.byPbotID.push(pbotID);
      return pbotID === 'ref-pbot' ? 11 : null;
    },
    byPbdbID: async (pbdbid) => {
      calls.byPbdbID.push(pbdbid);
      return pbdbid === '68934' ? { id: 22, title: 'Classic title' } : null;
    },
  };
}

test('resolves by pbotID', async () => {
  const f = fakes();
  const r = await resolveReference({ pbotID: 'ref-pbot', pbdbid: null }, f);
  assert.deepEqual(r, { id: 11, via: 'pbotID', classicTitle: null });
});

test('falls back to the trimmed pbdbid', async () => {
  const f = fakes();
  const r = await resolveReference({ pbotID: 'ref-classic', pbdbid: ' 68934 ' }, f);
  assert.deepEqual(r, { id: 22, via: 'pbdbid', classicTitle: 'Classic title' });
  assert.deepEqual(f.calls.byPbdbID, ['68934']);
});

test('pbotID takes precedence over pbdbid', async () => {
  const f = fakes();
  const r = await resolveReference({ pbotID: 'ref-pbot', pbdbid: '68934' }, f);
  assert.equal(r.via, 'pbotID');
  assert.equal(r.id, 11);
  assert.deepEqual(f.calls.byPbdbID, []);
});

test('a blank or null pbdbid is not looked up', async () => {
  for (const pbdbid of [null, undefined, '', '   ']) {
    const f = fakes();
    const r = await resolveReference({ pbotID: 'ref-missing', pbdbid }, f);
    assert.deepEqual(r, { id: null, via: null, classicTitle: null });
    assert.deepEqual(f.calls.byPbdbID, []);
  }
});

test('a dangling pbdbid returns no id', async () => {
  const f = fakes();
  const r = await resolveReference({ pbotID: 'ref-missing', pbdbid: '99999' }, f);
  assert.deepEqual(r, { id: null, via: null, classicTitle: null });
  assert.deepEqual(f.calls.byPbdbID, ['99999']);
});

// splitRepeats: which resolved additional citations are inserted
// (drop-primary-from-additional-refs). Ids arrive from pg as strings.
const ids = (citations) => citations.map((c) => c.id);

test('no repeats: every additional citation is inserted, in order', () => {
  const { insert, repeats } = splitRepeats('42', [{ id: '7' }, { id: '9' }]);
  assert.deepEqual(ids(insert), ['7', '9']);
  assert.deepEqual(repeats, []);
});

test('the primary listed again is a repeat', () => {
  // PBot Schema 04304e5a links its one Reference twice, both with order "".
  const { insert, repeats } = splitRepeats('42', [{ id: '42', reference: { pbotID: 'ref-aaa' } }]);
  assert.deepEqual(insert, []);
  assert.deepEqual(repeats, [{ id: '42', reference: { pbotID: 'ref-aaa' } }]);
});

test('two PBot references resolving to one Classic ref count once', () => {
  // ref-bbb resolved through pbdbid to the primary's refs.id.
  const { insert, repeats } = splitRepeats('42', [{ id: '42', reference: { pbotID: 'ref-bbb' } }, { id: '9' }]);
  assert.deepEqual(ids(insert), ['9']);
  assert.deepEqual(ids(repeats), ['42']);
});

test('an additional reference listed twice is inserted once', () => {
  const { insert, repeats } = splitRepeats('42', [{ id: '9' }, { id: '7' }, { id: '9' }]);
  assert.deepEqual(ids(insert), ['9', '7']);
  assert.deepEqual(ids(repeats), ['9']);
});

test('ids compare by value whatever their type', () => {
  const { insert, repeats } = splitRepeats(42, [{ id: '42' }, { id: 9 }, { id: '9' }]);
  assert.deepEqual(ids(insert), [9]);
  assert.deepEqual(ids(repeats), ['42', '9']);
});
