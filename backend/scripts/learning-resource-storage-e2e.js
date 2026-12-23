const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');

const MIGRATION_NAME = '061_shared_learning_resource_blobs_and_snapshots';
const REQUIRED_PREVIOUS_MIGRATION = '060_question_revision_history';
const BATCH_SIZE = 100;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BLOB_TABLES = [
  'class_learning_resource_files',
  'class_learning_resource_assets',
  'teacher_lesson_draft_assets',
];

function assertTarget(connectionString) {
  if (typeof connectionString !== 'string' || !connectionString) {
    throw new Error('DATABASE_URL is required in the process environment; .env files are not loaded.');
  }
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL is invalid.');
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  const user = decodeURIComponent(url.username);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || url.hostname !== '127.0.0.1'
    || url.port !== '5433'
    || database !== 'eduflow_test'
    || user !== 'eduflow_e2e'
    || !url.password) {
    throw new Error('Stopped: only 127.0.0.1:5433/eduflow_test as eduflow_e2e is permitted.');
  }
  return { database, host: url.hostname, port: 5433, user };
}

async function assertConnectedTarget(client, target) {
  const result = await client.query(
    `SELECT current_database() AS database_name, current_user AS user_name,
            inet_server_addr()::text AS server_address, inet_server_port() AS server_port,
            current_schema() AS schema_name`,
  );
  const identity = result.rows[0];
  if (identity.database_name !== target.database
    || identity.user_name !== target.user
    || identity.server_address !== target.host
    || Number(identity.server_port) !== target.port
    || identity.schema_name !== 'public') {
    throw new Error('Stopped: connected PostgreSQL identity does not match the approved E2E target.');
  }
  return identity;
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object' || Buffer.isBuffer(value)) return value;
  return Object.fromEntries(
    Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]),
  );
}

function hashContent(value) {
  const bytes = Buffer.isBuffer(value)
    ? value
    : Buffer.from(typeof value === 'string' ? value : JSON.stringify(canonicalize(value)), 'utf8');
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

async function applyMigration(client) {
  const ledger = await client.query(
    `SELECT name, checksum FROM public.eduflow_schema_migrations ORDER BY name`,
  );
  const latest = ledger.rows[ledger.rows.length - 1]?.name;
  const existing = ledger.rows.find((row) => row.name === MIGRATION_NAME);
  const migrationPath = path.join(__dirname, '..', 'db', 'migrations', `${MIGRATION_NAME}.sql`);
  const sql = fs.readFileSync(migrationPath, 'utf8');
  const checksum = hashContent(sql.replace(/\r\n/g, '\n'));

  if (existing) {
    if (existing.checksum  && existing.checksum !== checksum
       && existing.checksum !== hashContent(sql.replace(/\r\n|\n/g, '\r\n'))) {
      throw new Error(`Stopped: checksum mismatch for ${MIGRATION_NAME}.`);
    }
    return { applied: false, migration: MIGRATION_NAME };
  }
  if (latest !== REQUIRED_PREVIOUS_MIGRATION || ledger.rowCount !== 60) {
    throw new Error(`Stopped: expected ${REQUIRED_PREVIOUS_MIGRATION} immediately before ${MIGRATION_NAME}.`);
  }

  await client.query('BEGIN');
  try {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('eduflow-schema-migrations'))");
    await client.query("SET LOCAL search_path TO public");
    const alreadyApplied = await client.query(
      'SELECT checksum FROM public.eduflow_schema_migrations WHERE name = $1 FOR UPDATE',
      [MIGRATION_NAME],
    );
    if (alreadyApplied.rowCount) {
      if (alreadyApplied.rows[0].checksum  && alreadyApplied.rows[0].checksum !== checksum) {
        throw new Error(`Stopped: checksum mismatch for ${MIGRATION_NAME}.`);
      }
      await client.query('COMMIT');
      return { applied: false, migration: MIGRATION_NAME };
    }
    await client.query(sql);
    await client.query(
      'INSERT INTO public.eduflow_schema_migrations (name, checksum) VALUES ($1, $2)',
      [MIGRATION_NAME, checksum],
    );
    await client.query('COMMIT');
    return { applied: true, migration: MIGRATION_NAME };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function findOrCreateBlob(client, content) {
  if (!Buffer.isBuffer(content) || content.length === 0) {
    throw new Error('Backfill stopped: a legacy resource has no readable bytes.');
  }
  const digest = hashContent(content);
  const inserted = await client.query(
    `INSERT INTO learning_resource_blobs (id, content_sha256, size_bytes, content)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (content_sha256) DO NOTHING
     RETURNING id, content_sha256, size_bytes, content`,
    [crypto.randomUUID(), digest, content.length, content],
  );
  const blob = inserted.rows[0] ?? (await client.query(
    `SELECT id, content_sha256, size_bytes, content
       FROM learning_resource_blobs
      WHERE content_sha256 = $1`,
    [digest],
  )).rows[0];
  if (!blob
    || blob.content_sha256 !== digest
    || Number(blob.size_bytes) !== content.length
    || !Buffer.from(blob.content).equals(content)) {
    throw new Error('Backfill stopped: an existing blob does not match its SHA-256 content.');
  }
  return { id: blob.id, digest };
}

async function backfillBlobTable(client, tableName) {
  if (!BLOB_TABLES.includes(tableName)) throw new Error('Unapproved blob table.');
  let lastId = '00000000-0000-0000-0000-000000000000';
  let rowCount = 0;
  let sourceBytes = 0;
  let uniqueHashes = new Set();
  for (;;) {
    const result = await client.query(
      `SELECT id, content, blob_id, content_sha256
         FROM ${tableName}
        WHERE id > $1
        ORDER BY id
        LIMIT $2`,
      [lastId, BATCH_SIZE],
    );
    if (!result.rows.length) break;
    for (const row of result.rows) {
      lastId = row.id;
      let blobId = row.blob_id;
      let digest;
      if (blobId) {
        const existing = await client.query(
          'SELECT content_sha256, size_bytes, content FROM learning_resource_blobs WHERE id = $1',
          [blobId],
        );
        if (!existing.rows[0]) throw new Error(`Backfill stopped: missing blob ${blobId}.`);
        digest = existing.rows[0].content_sha256;
        const blobBytes = Buffer.from(existing.rows[0].content);
        if (hashContent(blobBytes) !== digest
          || Number(existing.rows[0].size_bytes) !== blobBytes.length
          || (row.content  && !Buffer.from(row.content).equals(blobBytes))) {
          throw new Error(`Backfill stopped: content mismatch for ${tableName}.${row.id}.`);
        }
      } else {
        if (!Buffer.isBuffer(row.content) || row.content.length === 0) {
          throw new Error(`Backfill stopped: ${tableName}.${row.id} has no blob and no legacy bytes.`);
        }
        const stored = await findOrCreateBlob(client, row.content);
        blobId = stored.id;
        digest = stored.digest;
      }
      if (row.content_sha256  && row.content_sha256 !== digest) {
        throw new Error(`Backfill stopped: SHA-256 mismatch for ${tableName}.${row.id}.`);
      }
      if (row.content) sourceBytes += row.content.length;
      uniqueHashes.add(digest);
      if (!row.blob_id || !row.content_sha256) {
        const updated = await client.query(
          `UPDATE ${tableName}
              SET blob_id = $2, content_sha256 = $3
            WHERE id = $1 AND (blob_id IS NULL OR blob_id = $2)
              AND (content_sha256 IS NULL OR content_sha256 = $3)`,
          [row.id, blobId, digest],
        );
        if (updated.rowCount !== 1) {
          const current = await client.query(
            `SELECT blob_id, content_sha256 FROM ${tableName} WHERE id = $1`,
            [row.id],
          );
          if (current.rows[0]?.blob_id !== blobId || current.rows[0]?.content_sha256 !== digest) {
            throw new Error(`Backfill stopped: concurrent blob reference conflict for ${tableName}.${row.id}.`);
          }
        }
      }
      rowCount += 1;
    }
  }
  return { table: tableName, rowsVerified: rowCount, legacyBytesRetained: sourceBytes, uniqueHashes: uniqueHashes.size };
}

function lessonAssetIds(document, prefix) {
  const ids = new Set();
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'image'  && typeof node.attrs?.src === 'string'
       && node.attrs.src.startsWith(prefix)) {
      const id = node.attrs.src.slice(prefix.length);
      if (!UUID_PATTERN.test(id)) throw new Error('Snapshot backfill stopped: invalid lesson image ID.');
      ids.add(id);
    }
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };
  visit(document);
  return [...ids];
}

async function insertSnapshotAssets(client, {
  table,
  ownerColumn,
  ownerId,
  snapshotId,
  assetIds,
}) {
  if (!assetIds.length) return 0;
  const query = `SELECT id FROM ${table} WHERE ${ownerColumn} = $1 AND id = ANY($2::uuid[])`;
  const assets = await client.query(query, [ownerId, assetIds]);
  if (assets.rowCount !== assetIds.length) {
    throw new Error(`Snapshot backfill stopped: an image referenced by ${table} is missing.`);
  }
  const linkTable = table === 'teacher_lesson_draft_assets'
    ? 'teacher_lesson_draft_snapshot_assets'
    : 'class_learning_resource_snapshot_assets';
  const linkOwner = table === 'teacher_lesson_draft_assets' ? 'draft_id' : 'resource_id';
  for (const assetId of assetIds) {
    await client.query(
      `INSERT INTO ${linkTable} (${linkOwner}, snapshot_id, asset_id)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [ownerId, snapshotId, assetId],
    );
  }
  return assetIds.length;
}

async function backfillResourceSnapshots(client) {
  let lastId = '00000000-0000-0000-0000-000000000000';
  let count = 0;
  let linkedAssets = 0;
  for (;;) {
    const result = await client.query(
      `SELECT id, resource_id, version_no, content, editor_document, file_id, content_sha256
         FROM class_learning_resource_versions
        WHERE id > $1
        ORDER BY id
        LIMIT $2`,
      [lastId, BATCH_SIZE],
    );
    if (!result.rows.length) break;
    for (const version of result.rows) {
      lastId = version.id;
      let snapshot = null;
      if (version.content === null || version.content === undefined) {
        snapshot = (await client.query(
          `SELECT id, content, editor_document, file_id, content_sha256
             FROM class_learning_resource_content_snapshots
            WHERE version_id = $1`,
          [version.id],
        )).rows[0] ?? null;
        if (!snapshot) {
          throw new Error(`Snapshot backfill stopped: resource version ${version.id} has no legacy content or saved snapshot.`);
        }
      } else {
        const contentSha256 = hashContent({
          content: version.content,
          editorDocument: version.editor_document,
        });
        if (version.content_sha256  && version.content_sha256 !== contentSha256) {
          throw new Error(`Snapshot backfill stopped: resource version ${version.id} has a different content hash.`);
        }
        await client.query(
          'UPDATE class_learning_resource_versions SET content_sha256 = $2 WHERE id = $1 AND content_sha256 IS NULL',
          [version.id, contentSha256],
        );
        await client.query(
          `INSERT INTO class_learning_resource_content_snapshots
             (id, resource_id, version_id, version_no, content, editor_document,
              file_id, content_sha256, is_restorable)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)
           ON CONFLICT (resource_id, version_no) DO NOTHING`,
          [
            crypto.randomUUID(), version.resource_id, version.id, version.version_no,
            version.content, version.editor_document, version.file_id, contentSha256,
          ],
        );
        snapshot = (await client.query(
          `SELECT id, content, editor_document, file_id, content_sha256
             FROM class_learning_resource_content_snapshots
            WHERE version_id = $1`,
          [version.id],
        )).rows[0] ?? null;
      }
      const contentSha256 = hashContent({
        content: snapshot?.content,
        editorDocument: snapshot?.editor_document,
      });
      if (!snapshot
        || snapshot.content_sha256 !== contentSha256
        || (version.content_sha256  && version.content_sha256 !== contentSha256)
        || (version.content !== null  && version.content !== undefined
           && (version.content !== snapshot.content
            || hashContent(version.editor_document) !== hashContent(snapshot.editor_document)))
        || snapshot.file_id !== version.file_id) {
        throw new Error(`Snapshot backfill stopped: resource version ${version.id} did not verify.`);
      }
      const assetIds = lessonAssetIds(
        snapshot.editor_document,
        `/api/resources/${version.resource_id}/assets/`,
      );
      linkedAssets += await insertSnapshotAssets(client, {
        table: 'class_learning_resource_assets',
        ownerColumn: 'resource_id',
        ownerId: version.resource_id,
        snapshotId: snapshot.rows[0].id,
        assetIds,
      });
      count += 1;
    }
  }
  return { resourceVersionsBackfilled: count, resourceImageReferencesVerified: linkedAssets };
}

async function backfillDraftSnapshots(client) {
  const drafts = await client.query(
    `SELECT draft.id, draft.title, draft.editor_document,
            item.id AS item_id, revision.id AS revision_id,
            revision.revision_no, revision.content_hash
       FROM teacher_lesson_drafts draft
       JOIN LATERAL (
         SELECT id FROM content_items
          WHERE artifact_id = draft.provenance_artifact_id AND item_type = 'document'
          ORDER BY id LIMIT 1
       ) item ON true
       JOIN LATERAL (
         SELECT id, revision_no, content_hash FROM content_revisions
          WHERE item_id = item.id
          ORDER BY revision_no DESC LIMIT 1
       ) revision ON true
      ORDER BY draft.id`,
  );
  const count = await client.query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE provenance_artifact_id IS NULL)::int AS missing_artifact
       FROM teacher_lesson_drafts`,
  );
  if (count.rows[0].missing_artifact > 0 || drafts.rowCount !== count.rows[0].total) {
    throw new Error('Snapshot backfill stopped: one or more drafts have no provenance revision to anchor.');
  }
  let assetsLinked = 0;
  for (const draft of drafts.rows) {
    const digest = hashContent(draft.editor_document);
    if (digest !== draft.content_hash) {
      throw new Error(`Snapshot backfill stopped: draft ${draft.id} does not match its latest provenance revision.`);
    }
    await client.query(
      `INSERT INTO teacher_lesson_draft_content_snapshots
         (id, draft_id, artifact_id, item_id, item_type, revision_id, revision_no,
          title, editor_document, is_restorable)
       VALUES ($1, $2, (
         SELECT provenance_artifact_id FROM teacher_lesson_drafts WHERE id = $2
       ), $3, 'document', $4, $5, $6, $7::jsonb, true)
       ON CONFLICT (draft_id, revision_id) DO NOTHING`,
      [
        crypto.randomUUID(), draft.id, draft.item_id, draft.revision_id,
        draft.revision_no, draft.title, JSON.stringify(draft.editor_document),
      ],
    );
    const snapshot = await client.query(
      `SELECT id, title, editor_document FROM teacher_lesson_draft_content_snapshots
        WHERE draft_id = $1 AND revision_id = $2`,
      [draft.id, draft.revision_id],
    );
    if (!snapshot.rows[0]
      || snapshot.rows[0].title !== draft.title
      || hashContent(snapshot.rows[0].editor_document) !== digest) {
      throw new Error(`Snapshot backfill stopped: draft ${draft.id} did not verify.`);
    }
    assetsLinked += await insertSnapshotAssets(client, {
      table: 'teacher_lesson_draft_assets',
      ownerColumn: 'draft_id',
      ownerId: draft.id,
      snapshotId: snapshot.rows[0].id,
      assetIds: lessonAssetIds(
        draft.editor_document,
        `/api/teacher/lesson-drafts/${draft.id}/assets/`,
      ),
    });
  }
  return { draftsBackfilled: drafts.rowCount, draftImageReferencesVerified: assetsLinked };
}

async function backfillAssessmentSnapshots(client) {
  const assessments = await client.query(
    `SELECT assessment.id, assessment.title, assessment.payload, assessment.sections,
            item.id AS item_id, revision.id AS revision_id,
            revision.revision_no, revision.content_hash
       FROM teacher_assessments assessment
       JOIN LATERAL (
         SELECT id FROM content_items
          WHERE artifact_id = assessment.provenance_artifact_id AND item_type = 'assessment'
          ORDER BY id LIMIT 1
       ) item ON true
       JOIN LATERAL (
         SELECT id, revision_no, content_hash FROM content_revisions
          WHERE item_id = item.id
          ORDER BY revision_no DESC LIMIT 1
       ) revision ON true
      ORDER BY assessment.id`,
  );
  const count = await client.query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE provenance_artifact_id IS NULL)::int AS missing_artifact
       FROM teacher_assessments`,
  );
  if (count.rows[0].missing_artifact > 0 || assessments.rowCount !== count.rows[0].total) {
    throw new Error('Snapshot backfill stopped: one or more assessments have no provenance revision to anchor.');
  }
  for (const assessment of assessments.rows) {
    const digest = hashContent(assessment.payload);
    if (digest !== assessment.content_hash) {
      throw new Error(`Snapshot backfill stopped: assessment ${assessment.id} does not match its latest provenance revision.`);
    }
    await client.query(
      `INSERT INTO teacher_assessment_content_snapshots
         (id, assessment_id, artifact_id, item_id, item_type, revision_id,
          revision_no, title, payload, sections, is_restorable)
       VALUES ($1, $2, (
         SELECT provenance_artifact_id FROM teacher_assessments WHERE id = $2
       ), $3, 'assessment', $4, $5, $6, $7::jsonb, $8::jsonb, true)
       ON CONFLICT (assessment_id, revision_id) DO NOTHING`,
      [
        crypto.randomUUID(), assessment.id, assessment.item_id, assessment.revision_id,
        assessment.revision_no, assessment.title, JSON.stringify(assessment.payload),
        JSON.stringify(assessment.sections),
      ],
    );
    const snapshot = await client.query(
      `SELECT title, payload, sections FROM teacher_assessment_content_snapshots
        WHERE assessment_id = $1 AND revision_id = $2`,
      [assessment.id, assessment.revision_id],
    );
    if (!snapshot.rows[0]
      || snapshot.rows[0].title !== assessment.title
      || hashContent(snapshot.rows[0].payload) !== digest
      || hashContent(snapshot.rows[0].sections) !== hashContent(assessment.sections)) {
      throw new Error(`Snapshot backfill stopped: assessment ${assessment.id} did not verify.`);
    }
  }
  return { assessmentsBackfilled: assessments.rowCount };
}

async function verifyBlobTables(client) {
  const tableResults = [];
  let contentBytes = 0;
  const uniqueHashes = new Set();
  for (const tableName of BLOB_TABLES) {
    let lastId = '00000000-0000-0000-0000-000000000000';
    let rowsVerified = 0;
    for (;;) {
      const result = await client.query(
        `SELECT id, content, blob_id, content_sha256
           FROM ${tableName}
          WHERE id > $1
          ORDER BY id
          LIMIT $2`,
        [lastId, BATCH_SIZE],
      );
      if (!result.rows.length) break;
      for (const row of result.rows) {
        lastId = row.id;
        if (!row.blob_id) throw new Error(`Verification failed: ${tableName}.${row.id} has no blob.`);
        const blob = await client.query(
          'SELECT content_sha256, size_bytes, content FROM learning_resource_blobs WHERE id = $1',
          [row.blob_id],
        );
        if (!blob.rows[0]) throw new Error(`Verification failed: blob for ${tableName}.${row.id} is missing.`);
        const bytes = Buffer.from(blob.rows[0].content);
        const digest = hashContent(bytes);
        if (digest !== blob.rows[0].content_sha256
          || digest !== row.content_sha256
          || Number(blob.rows[0].size_bytes) !== bytes.length
          || (row.content  && !Buffer.from(row.content).equals(bytes))) {
          throw new Error(`Verification failed: hash/bytes mismatch for ${tableName}.${row.id}.`);
        }
        contentBytes += row.content ? row.content.length : 0;
        uniqueHashes.add(digest);
        rowsVerified += 1;
      }
    }
    tableResults.push({ table: tableName, rowsVerified });
  }
  const blobStats = await client.query(
    `SELECT count(*)::int AS blob_count, COALESCE(sum(size_bytes), 0)::bigint AS blob_bytes
       FROM learning_resource_blobs`,
  );
  let lastBlobId = '00000000-0000-0000-0000-000000000000';
  for (;;) {
    const blobs = await client.query(
      `SELECT id, content_sha256, size_bytes, content
         FROM learning_resource_blobs
        WHERE id > $1
        ORDER BY id
        LIMIT $2`,
      [lastBlobId, BATCH_SIZE],
    );
    if (!blobs.rows.length) break;
    for (const blob of blobs.rows) {
      lastBlobId = blob.id;
      const bytes = Buffer.from(blob.content);
      if (hashContent(bytes) !== blob.content_sha256 || Number(blob.size_bytes) !== bytes.length) {
        throw new Error(`Verification failed: blob ${blob.id} has invalid hash or size metadata.`);
      }
    }
  }
  const missingResourceSnapshots = await client.query(
    `SELECT count(*)::int AS count
       FROM class_learning_resource_versions version
      WHERE version.content IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM class_learning_resource_content_snapshots snapshot
           WHERE snapshot.version_id = version.id
        )`,
  );
  const currentDraftsMissing = await client.query(
    `SELECT count(*)::int AS count
       FROM teacher_lesson_drafts draft
       JOIN LATERAL (
         SELECT revision.id
           FROM content_items item
           JOIN content_revisions revision ON revision.item_id = item.id
          WHERE item.artifact_id = draft.provenance_artifact_id AND item.item_type = 'document'
          ORDER BY revision.revision_no DESC LIMIT 1
       ) latest ON true
      WHERE NOT EXISTS (
        SELECT 1 FROM teacher_lesson_draft_content_snapshots snapshot
         WHERE snapshot.draft_id = draft.id AND snapshot.revision_id = latest.id
      )`,
  );
  const currentAssessmentsMissing = await client.query(
    `SELECT count(*)::int AS count
       FROM teacher_assessments assessment
       JOIN LATERAL (
         SELECT revision.id
           FROM content_items item
           JOIN content_revisions revision ON revision.item_id = item.id
          WHERE item.artifact_id = assessment.provenance_artifact_id AND item.item_type = 'assessment'
          ORDER BY revision.revision_no DESC LIMIT 1
       ) latest ON true
      WHERE NOT EXISTS (
        SELECT 1 FROM teacher_assessment_content_snapshots snapshot
         WHERE snapshot.assessment_id = assessment.id AND snapshot.revision_id = latest.id
      )`,
  );
  const missing = [
    missingResourceSnapshots.rows[0].count,
    currentDraftsMissing.rows[0].count,
    currentAssessmentsMissing.rows[0].count,
  ].reduce((sum, value) => sum + value, 0);
  if (missing > 0) throw new Error('Verification failed: some current or legacy content snapshots are missing.');
  const snapshotTables = [
    ['teacher_lesson_draft_content_snapshots', 'draft_id'],
    ['teacher_assessment_content_snapshots', 'assessment_id'],
    ['class_learning_resource_content_snapshots', 'resource_id'],
    ['content_question_revision_snapshots', 'item_id'],
  ];
  for (const [table, ownerColumn] of snapshotTables) {
    const overLimit = await client.query(
      `SELECT count(*)::int AS count
         FROM (
           SELECT ${ownerColumn}
             FROM ${table}
            WHERE is_restorable
            GROUP BY ${ownerColumn}
           HAVING count(*) > 3
         ) too_many`,
    );
    if (overLimit.rows[0].count > 0) {
      throw new Error(`Verification failed: ${table} contains more than three restorable snapshots.`);
    }
  }
  const resourcePayloads = await client.query(
    `SELECT snapshot.content AS snapshot_content,
            snapshot.editor_document AS snapshot_editor_document,
            snapshot.content_sha256,
            version.content AS version_content,
            version.editor_document AS version_editor_document,
            version.content_sha256 AS version_content_sha256
       FROM class_learning_resource_content_snapshots snapshot
       JOIN class_learning_resource_versions version ON version.id = snapshot.version_id`,
  );
  for (const row of resourcePayloads.rows) {
    const digest = hashContent({
      content: row.snapshot_content,
      editorDocument: row.snapshot_editor_document,
    });
    if (digest !== row.content_sha256
      || (row.version_content_sha256  && row.version_content_sha256 !== digest)) {
      throw new Error('Verification failed: a lesson-resource content snapshot hash does not match.');
    }
    if (row.version_content !== null  && hashContent({
      content: row.version_content,
      editorDocument: row.version_editor_document,
    }) !== digest) {
      throw new Error('Verification failed: a lesson-resource version payload differs from its snapshot.');
    }
  }
  const draftPayloads = await client.query(
    `SELECT snapshot.editor_document, revision.content_hash
       FROM teacher_lesson_draft_content_snapshots snapshot
       JOIN content_revisions revision ON revision.id = snapshot.revision_id`,
  );
  for (const row of draftPayloads.rows) {
    if (hashContent(row.editor_document) !== row.content_hash) {
      throw new Error('Verification failed: a lesson-draft snapshot differs from its provenance revision.');
    }
  }
  const assessmentPayloads = await client.query(
    `SELECT snapshot.payload, revision.content_hash
       FROM teacher_assessment_content_snapshots snapshot
       JOIN content_revisions revision ON revision.id = snapshot.revision_id`,
  );
  for (const row of assessmentPayloads.rows) {
    if (hashContent(row.payload) !== row.content_hash) {
      throw new Error('Verification failed: an assessment snapshot differs from its provenance revision.');
    }
  }
  return {
    blobRows: tableResults,
    blobCount: blobStats.rows[0].blob_count,
    uniqueReferencedHashes: uniqueHashes.size,
    blobBytes: Number(blobStats.rows[0].blob_bytes),
    legacyBinaryBytesStillRetained: contentBytes,
    snapshotGaps: 0,
  };
}

async function backfill(client) {
  const blobTables = [];
  for (const table of BLOB_TABLES) blobTables.push(await backfillBlobTable(client, table));
  const resourceSnapshots = await backfillResourceSnapshots(client);
  const draftSnapshots = await backfillDraftSnapshots(client);
  const assessmentSnapshots = await backfillAssessmentSnapshots(client);
  const verification = await verifyBlobTables(client);
  return { blobTables, resourceSnapshots, draftSnapshots, assessmentSnapshots, verification };
}

async function compact(client) {
  const verification = await verifyBlobTables(client);
  const legacyBytes = await client.query(
    `SELECT
       COALESCE((SELECT sum(octet_length(content)) FROM class_learning_resource_files WHERE content IS NOT NULL), 0)
       + COALESCE((SELECT sum(octet_length(content)) FROM class_learning_resource_assets WHERE content IS NOT NULL), 0)
       + COALESCE((SELECT sum(octet_length(content)) FROM teacher_lesson_draft_assets WHERE content IS NOT NULL), 0)
       AS bytes`,
  );
  let orphanBlobs = { rowCount: 0 };
  await client.query('BEGIN');
  try {
    for (const [table, owner] of [
      ['teacher_lesson_draft_content_snapshots', 'draft_id'],
      ['teacher_assessment_content_snapshots', 'assessment_id'],
      ['class_learning_resource_content_snapshots', 'resource_id'],
    ]) {
      const revisionColumn = table === 'class_learning_resource_content_snapshots'
        ? 'version_no'
        : 'revision_no';
      await client.query(
        `WITH ranked AS (
           SELECT id, row_number() OVER (
             PARTITION BY ${owner} ORDER BY ${revisionColumn} DESC, created_at DESC, id DESC
           ) AS version_rank
             FROM ${table}
         )
         UPDATE ${table} snapshot
            SET is_restorable = ranked.version_rank <= 3
           FROM ranked WHERE snapshot.id = ranked.id`,
      );
      const protectedColumn = table === 'class_learning_resource_content_snapshots'
        ? 'resource_version_id'
        : 'source_revision_id';
      const protectedKey = table === 'class_learning_resource_content_snapshots'
        ? 'version_id'
        : 'revision_id';
      await client.query(
        `DELETE FROM ${table} snapshot
          WHERE NOT snapshot.is_restorable
            AND NOT EXISTS (
              SELECT 1 FROM generation_source_resolutions resolution
               WHERE resolution.${protectedColumn} = snapshot.${protectedKey}
            )`,
      );
    }
    await client.query(
      `WITH ranked AS (
         SELECT revision_id, row_number() OVER (
           PARTITION BY item_id ORDER BY ready_version_no DESC
         ) AS version_rank
           FROM content_question_revision_snapshots
       )
       UPDATE content_question_revision_snapshots snapshot
          SET is_restorable = ranked.version_rank <= 3
         FROM ranked WHERE snapshot.revision_id = ranked.revision_id`,
    );
    await client.query(
      `DELETE FROM content_question_revision_snapshots snapshot
        WHERE NOT snapshot.is_restorable
          AND NOT EXISTS (
            SELECT 1 FROM generation_source_resolutions resolution
             WHERE resolution.source_revision_id = snapshot.revision_id
          )`,
    );
    await client.query(
      `UPDATE class_learning_resource_versions version
          SET content = NULL, editor_document = NULL
        WHERE NOT EXISTS (
          SELECT 1 FROM class_learning_resource_content_snapshots snapshot
           WHERE snapshot.version_id = version.id
        )`,
    );
    for (const table of BLOB_TABLES) {
      await client.query(
        `UPDATE ${table} SET content = NULL WHERE blob_id IS NOT NULL AND content IS NOT NULL`,
      );
    }
    orphanBlobs = await client.query(
      `DELETE FROM learning_resource_blobs blob
        WHERE NOT EXISTS (
          SELECT 1 FROM class_learning_resource_files file WHERE file.blob_id = blob.id
        )
          AND NOT EXISTS (
          SELECT 1 FROM class_learning_resource_assets asset WHERE asset.blob_id = blob.id
        )
          AND NOT EXISTS (
          SELECT 1 FROM teacher_lesson_draft_assets asset WHERE asset.blob_id = blob.id
        )
       RETURNING id`,
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
  const after = await verifyBlobTables(client);
  return {
    verificationBefore: verification,
    legacyBytesClearedFromColumns: Number(legacyBytes.rows[0].bytes),
    orphanBlobsDeleted: orphanBlobs.rowCount,
    verificationAfter: after,
    note: 'Byte counts are logical column bytes; PostgreSQL physical space reclamation was not measured.',
  };
}

async function prepareRollback(client) {
  const verification = await verifyBlobTables(client);
  let restoredLegacyBytes = 0;
  await client.query('BEGIN');
  try {
    for (const table of BLOB_TABLES) {
      const restored = await client.query(
        `UPDATE ${table} asset_row
            SET content = blob.content
           FROM learning_resource_blobs blob
          WHERE asset_row.blob_id = blob.id AND asset_row.content IS NULL
          RETURNING octet_length(asset_row.content) AS size_bytes`,
      );
      restoredLegacyBytes += restored.rows.reduce((sum, row) => sum + Number(row.size_bytes), 0);
    }
    await client.query(
      `UPDATE class_learning_resource_versions version
          SET content = snapshot.content, editor_document = snapshot.editor_document
         FROM class_learning_resource_content_snapshots snapshot
        WHERE snapshot.version_id = version.id
          AND (version.content IS NULL OR version.editor_document IS NULL)`,
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
  return {
    verification,
    restoredLegacyBytes,
    note: 'Schema remains additive; no rows, blobs, or provenance lineage were deleted.',
  };
}

async function run(action) {
  if (!['--migrate', '--backfill', '--verify', '--compact', '--rollback-prepare'].includes(action)) {
    throw new Error('Usage: node scripts/learning-resource-storage-e2e.js --migrate|--backfill|--verify|--compact|--rollback-prepare');
  }
  const target = assertTarget(process.env.DATABASE_URL);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  let client;
  try {
    client = await pool.connect();
    const identity = await assertConnectedTarget(client, target);
    let result;
    if (action === '--migrate') {
      result = await applyMigration(client);
    } else {
      const migration = await client.query(
        'SELECT checksum FROM public.eduflow_schema_migrations WHERE name = $1',
        [MIGRATION_NAME],
      );
      if (!migration.rowCount) throw new Error(`Stopped: ${MIGRATION_NAME} must be applied first.`);
      result = action === '--backfill'
        ? await backfill(client)
        : action === '--verify'
          ? await verifyBlobTables(client)
          : action === '--compact'
            ? await compact(client)
            : await prepareRollback(client);
    }
    console.log(JSON.stringify({ action, target, identity, result }, null, 2));
  } finally {
    if (client) client.release();
    await pool.end();
  }
}

if (require.main === module) {
  run(process.argv[2]).catch((error) => {
    console.error(error instanceof Error ? error.message : 'Storage E2E operation failed.');
    process.exitCode = 1;
  });
}

module.exports = {
  assertTarget,
  canonicalize,
  hashContent,
  lessonAssetIds,
};
