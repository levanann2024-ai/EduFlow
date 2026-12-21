const { createHash, randomUUID } = require('node:crypto');

const HASH_PATTERN = /^[0-9a-f]{64}$/;

function hashResourceBytes(content) {
  if (!Buffer.isBuffer(content) || content.length === 0) {
    throw new TypeError('Resource blob content must be a non-empty Buffer.');
  }
  return createHash('sha256').update(content).digest('hex');
}

async function storeLearningResourceBlob(client, content) {
  if (!client || typeof client.query !== 'function') {
    throw new TypeError('A PostgreSQL transaction client is required.');
  }
  const contentSha256 = hashResourceBytes(content);
  if (!HASH_PATTERN.test(contentSha256)) {
    throw new Error('Resource blob SHA-256 generation returned an invalid digest.');
  }

  const result = await client.query(
    `INSERT INTO learning_resource_blobs
       (id, content_sha256, size_bytes, content)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (content_sha256)
     DO UPDATE SET content_sha256 = EXCLUDED.content_sha256
       WHERE learning_resource_blobs.size_bytes = EXCLUDED.size_bytes
         AND learning_resource_blobs.content = EXCLUDED.content
     RETURNING id, content_sha256, size_bytes`,
    [randomUUID(), contentSha256, content.length, content],
  );
  if (result.rowCount !== 1 || !result.rows[0]) {
    const error = new Error('A SHA-256 collision or inconsistent resource blob was detected.');
    error.code = 'LEARNING_RESOURCE_BLOB_HASH_CONFLICT';
    throw error;
  }
  if (result.rows[0].content_sha256 !== contentSha256
    || Number(result.rows[0].size_bytes) !== content.length) {
    throw new Error('Stored resource blob metadata does not match the uploaded bytes.');
  }
  return {
    id: result.rows[0].id,
    contentSha256,
    sizeBytes: content.length,
  };
}

module.exports = {
  hashResourceBytes,
  storeLearningResourceBlob,
};
