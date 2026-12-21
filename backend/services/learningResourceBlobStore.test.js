const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  hashResourceBytes,
  storeLearningResourceBlob,
} = require('./learningResourceBlobStore');

test('resource blob hashes identify bytes rather than filenames or metadata', () => {
  const firstUpload = Buffer.from('same file bytes');
  const renamedUpload = Buffer.from('same file bytes');
  assert.equal(hashResourceBytes(firstUpload), hashResourceBytes(renamedUpload));
  assert.notEqual(hashResourceBytes(firstUpload), hashResourceBytes(Buffer.from('changed bytes')));
});

test('resource blob store reuses the row returned by the hash-unique insert', async () => {
  const content = Buffer.from('shared content');
  const queries = [];
  const client = {
    async query(sql, values) {
      queries.push({ sql, values });
      return {
        rowCount: 1,
        rows: [{
          id: 'existing-blob-id',
          content_sha256: hashResourceBytes(content),
          size_bytes: content.length,
        }],
      };
    },
  };

  const blob = await storeLearningResourceBlob(client, content);

  assert.deepEqual(blob, {
    id: 'existing-blob-id',
    contentSha256: hashResourceBytes(content),
    sizeBytes: content.length,
  });
  assert.match(queries[0].sql, /ON CONFLICT \(content_sha256\)/);
  assert.match(queries[0].sql, /learning_resource_blobs\.content = EXCLUDED\.content/);
  assert.deepEqual(queries[0].values.slice(1), [
    hashResourceBytes(content),
    content.length,
    content,
  ]);
});

test('resource blob store fails explicitly when equal hashes do not match bytes', async () => {
  const client = {
    async query() {
      return { rowCount: 0, rows: [] };
    },
  };

  await assert.rejects(
    storeLearningResourceBlob(client, Buffer.from('content')),
    { code: 'LEARNING_RESOURCE_BLOB_HASH_CONFLICT' },
  );
});

test('resource blob store rejects invalid content and clients', async () => {
  await assert.rejects(
    storeLearningResourceBlob({ query: async () => ({ rowCount: 1, rows: [{}] }) }, Buffer.alloc(0)),
    TypeError,
  );
  await assert.rejects(storeLearningResourceBlob(null, Buffer.from('content')), TypeError);
});
