const { randomUUID } = require('node:crypto');
const { getPool } = require('../db/pool');
const {
  createContentProvenanceService,
  hashContent,
} = require('./contentProvenance.service');

const contentProvenance = createContentProvenanceService();

const ROLES = new Set(['student', 'lecturer', 'admin']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function historyError(statusCode, code, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

function assertRole(auth) {
  if (!auth || !ROLES.has(auth.role) || typeof auth.userId !== 'string') {
    throw historyError(403, 'AI_CHAT_ROLE_FORBIDDEN', 'Tài khoản không được phép lưu lịch sử trò chuyện.');
  }
}

function validateConversationId(value) {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw historyError(400, 'AI_CHAT_INVALID_CONVERSATION', 'Cuộc trò chuyện không hợp lệ.');
  }
  return value;
}

function validateContent(value, maximum = 40000) {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) {
    throw historyError(400, 'AI_CHAT_INVALID_MESSAGE', `Tin nhắn phải có nội dung và không vượt quá ${maximum} ký tự.`);
  }
  return value.trim();
}

function validateImageAttachment(file) {
  const content = Buffer.isBuffer(file?.buffer) ? file.buffer : file?.content;
  const mimeType = file?.mimetype ?? file?.mimeType;
  const fileName = file?.originalname ?? file?.fileName;
  if (!Buffer.isBuffer(content) || content.length === 0 || content.length > MAX_IMAGE_BYTES
    || !IMAGE_TYPES.has(mimeType)
    || typeof fileName !== 'string' || !fileName.trim() || fileName.length > 255
    || /[\\/\u0000-\u001f\u007f]/.test(fileName)) {
    throw historyError(400, 'AI_CHAT_INVALID_IMAGE', 'Ảnh phải là JPEG, PNG hoặc WebP và không vượt quá 5 MB.');
  }
  const validSignature = mimeType === 'image/jpeg'
    ? content[0] === 0xff  && content[1] === 0xd8  && content[2] === 0xff
    : mimeType === 'image/png'
      ? content.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      : content.subarray(0, 4).toString('ascii') === 'RIFF'
         && content.subarray(8, 12).toString('ascii') === 'WEBP';
  if (!validSignature) {
    throw historyError(400, 'AI_CHAT_INVALID_IMAGE', 'Nội dung ảnh không khớp với định dạng tệp.');
  }
  return { content, mimeType, fileName: fileName.trim() };
}

function mapMessage(row) {
  return {
    id: row.id,
    role: row.sender_role,
    content: row.content,
    subject: row.subject,
    createdAt: row.created_at.toISOString(),
    hasImage: Boolean(row.has_image),
    imageMimeType: row.image_mime_type,
    imageName: row.image_name,
  };
}

async function listConversations(auth) {
  assertRole(auth);
  const result = await getPool().query(
    `SELECT c.id, c.title, c.subject, c.created_at, c.updated_at,
            latest.content AS last_message
       FROM ai_chat_conversations c
       LEFT JOIN LATERAL (
         SELECT content
           FROM ai_chat_messages
          WHERE conversation_id = c.id
          ORDER BY created_at DESC, id DESC
          LIMIT 1
       ) latest ON true
      WHERE c.user_id = $1 AND c.user_role = $2 AND c.deleted_at IS NULL
      ORDER BY c.updated_at DESC, c.id DESC`,
    [auth.userId, auth.role],
  );
  return result.rows.map((row) => ({
    id: row.id,
    title: row.title,
    subject: row.subject,
    lastMessage: row.last_message ?? '',
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }));
}

async function getConversation(auth, conversationId) {
  assertRole(auth);
  const id = validateConversationId(conversationId);
  const conversationResult = await getPool().query(
    `SELECT id, title, subject, created_at, updated_at
       FROM ai_chat_conversations
      WHERE id = $1 AND user_id = $2 AND user_role = $3 AND deleted_at IS NULL`,
    [id, auth.userId, auth.role],
  );
  const conversation = conversationResult.rows[0];
  if (!conversation) {
    throw historyError(404, 'AI_CHAT_CONVERSATION_NOT_FOUND', 'Không tìm thấy cuộc trò chuyện trong tài khoản này.');
  }
  const messagesResult = await getPool().query(
    `SELECT id, sender_role, content, subject, created_at,
            image_content IS NOT NULL AS has_image, image_mime_type, image_name
       FROM ai_chat_messages
      WHERE conversation_id = $1
      ORDER BY created_at, id`,
    [id],
  );
  return {
    id: conversation.id,
    title: conversation.title,
    subject: conversation.subject,
    createdAt: conversation.created_at.toISOString(),
    updatedAt: conversation.updated_at.toISOString(),
    messages: messagesResult.rows.map(mapMessage),
  };
}

async function getConversationForContext(auth, conversationId) {
  assertRole(auth);
  const id = validateConversationId(conversationId);
  const conversationResult = await getPool().query(
    `SELECT id, title, subject
       FROM ai_chat_conversations
      WHERE id = $1 AND user_id = $2 AND user_role = $3 AND deleted_at IS NULL`,
    [id, auth.userId, auth.role],
  );
  if (!conversationResult.rows[0]) {
    throw historyError(404, 'AI_CHAT_CONVERSATION_NOT_FOUND', 'Không tìm thấy cuộc trò chuyện trong tài khoản này.');
  }
  const messagesResult = await getPool().query(
    `SELECT message.id, message.sender_role, message.content,
            message.generation_run_id, message.generation_output_id,
            latest.id AS revision_id, latest.provenance_status,
            artifact.status AS artifact_status
       FROM ai_chat_messages message
       LEFT JOIN content_provenance_artifacts artifact
         ON artifact.id = message.provenance_artifact_id
       LEFT JOIN LATERAL (
         SELECT revision.id, revision.provenance_status
           FROM content_items item
           JOIN content_revisions revision ON revision.item_id = item.id
          WHERE item.artifact_id = artifact.id AND item.item_type = 'chat_message'
          ORDER BY revision.revision_no DESC
          LIMIT 1
       ) latest ON true
      WHERE message.conversation_id = $1
      ORDER BY message.created_at, message.id`,
    [id],
  );
  return {
    id,
    title: conversationResult.rows[0].title,
    subject: conversationResult.rows[0].subject,
    messages: messagesResult.rows.map((row) => ({
      id: row.id,
      role: row.sender_role,
      content: row.content,
      revisionId: row.revision_id,
      provenanceStatus: row.provenance_status ?? 'unknown_legacy',
      artifactStatus: row.artifact_status ?? 'active',
      generationRunId: row.generation_run_id,
      generationOutputId: row.generation_output_id,
    })),
  };
}

async function getConversationImage(auth, conversationId, messageId) {
  assertRole(auth);
  const id = validateConversationId(conversationId);
  const message = validateConversationId(messageId);
  const result = await getPool().query(
    `SELECT m.image_content, m.image_mime_type, m.image_name
       FROM ai_chat_messages m
       JOIN ai_chat_conversations c ON c.id = m.conversation_id
      WHERE c.id = $1 AND c.user_id = $2 AND c.user_role = $3
        AND c.deleted_at IS NULL
        AND m.id = $4 AND m.sender_role = 'user' AND m.image_content IS NOT NULL`,
    [id, auth.userId, auth.role, message],
  );
  const row = result.rows[0];
  if (!row) {
    throw historyError(404, 'AI_CHAT_IMAGE_NOT_FOUND', 'Không tìm thấy ảnh trong cuộc trò chuyện này.');
  }
  return {
    content: row.image_content,
    mimeType: row.image_mime_type,
    fileName: row.image_name,
  };
}

async function deleteConversation(auth, conversationId) {
  assertRole(auth);
  const id = validateConversationId(conversationId);
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const conversation = await client.query(
      `SELECT id
         FROM ai_chat_conversations
        WHERE id = $1 AND user_id = $2 AND user_role = $3 AND deleted_at IS NULL
        FOR UPDATE`,
      [id, auth.userId, auth.role],
    );
    if (!conversation.rows[0]) {
      throw historyError(404, 'AI_CHAT_CONVERSATION_NOT_FOUND', 'Không tìm thấy cuộc trò chuyện trong tài khoản này.');
    }
    const runs = await client.query(
      `SELECT id, provenance_artifact_id
         FROM content_generation_runs
        WHERE chat_conversation_id = $1 AND actor_user_id = $2
        FOR UPDATE`,
      [id, auth.userId],
    );
    const runIds = runs.rows.map((row) => row.id);
    if (runIds.length) {
      await client.query(
        `UPDATE content_generation_outputs
            SET output_payload = NULL
          WHERE run_id = ANY($1::uuid[]) AND actor_user_id = $2`,
        [runIds, auth.userId],
      );
      await client.query(
        `UPDATE content_provenance_artifacts
            SET status = 'tombstoned', updated_at = now()
          WHERE target_kind = 'content_generation_runs'
            AND target_id = ANY($1::uuid[]) AND owner_user_id = $2`,
        [runIds, auth.userId],
      );
    }
    await client.query(
      `UPDATE content_provenance_artifacts artifact
          SET status = 'tombstoned', updated_at = now()
         FROM ai_chat_messages message
        WHERE message.conversation_id = $1
          AND artifact.id = message.provenance_artifact_id
          AND artifact.owner_user_id = $2`,
      [id, auth.userId],
    );
    await client.query(
      `UPDATE ai_chat_messages
          SET content = '[redacted]', subject = '', image_content = NULL,
              image_mime_type = NULL, image_name = NULL
        WHERE conversation_id = $1`,
      [id],
    );
    await client.query(
      `UPDATE ai_chat_conversations
          SET deleted_at = now(), title = '[redacted]', subject = '[redacted]', updated_at = now()
        WHERE id = $1 AND user_id = $2 AND user_role = $3`,
      [id, auth.userId, auth.role],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return { deleted: true };
}

async function saveConversationTurn(auth, {
  conversationId,
  createConversation = false,
  message,
  reply,
  subject = '',
  image = null,
  userMessageId: requestedUserMessageId,
  assistantMessageId: requestedAssistantMessageId,
  generationRunId = null,
  generationAttemptId = null,
  generationOutputId = null,
}) {
  assertRole(auth);
  const userMessage = validateContent(message, 12000);
  const assistantMessage = validateContent(reply);
  const conversationSubject = typeof subject === 'string' ? subject.trim().slice(0, 120) : '';
  const imageAttachment = image ? validateImageAttachment(image) : null;
  const id = conversationId === null || conversationId === undefined
    ? randomUUID()
    : validateConversationId(conversationId);
  const userMessageId = requestedUserMessageId
    ? validateConversationId(requestedUserMessageId)
    : randomUUID();
  const assistantMessageId = requestedAssistantMessageId
    ? validateConversationId(requestedAssistantMessageId)
    : randomUUID();
  if (Boolean(generationRunId) !== Boolean(generationOutputId)) {
    throw historyError(400, 'AI_CHAT_INVALID_PROVENANCE', 'Generation run and output must be provided together.');
  }
  if (generationRunId) {
    validateConversationId(generationRunId);
    validateConversationId(generationAttemptId);
    validateConversationId(generationOutputId);
  }
  if (typeof createConversation !== 'boolean'
    || (createConversation  && !generationRunId)) {
    throw historyError(400, 'AI_CHAT_INVALID_CONVERSATION', 'Chỉ có thể khởi tạo cuộc trò chuyện cùng một generation run.');
  }
  const client = await getPool().connect();

  try {
    await client.query('BEGIN');
    let existing;
    if (conversationId) {
      const result = await client.query(
        `SELECT id, title
           FROM ai_chat_conversations
          WHERE id = $1 AND user_id = $2 AND user_role = $3 AND deleted_at IS NULL
          FOR UPDATE`,
        [id, auth.userId, auth.role],
      );
      existing = result.rows[0];
      if (!existing) {
        if (!createConversation) {
          throw historyError(404, 'AI_CHAT_CONVERSATION_NOT_FOUND', 'Không tìm thấy cuộc trò chuyện trong tài khoản này.');
        }
        const run = await client.query(
          `SELECT id
             FROM content_generation_runs
            WHERE id = $1 AND actor_user_id = $2 AND endpoint = 'chat'
              AND status = 'completed'
              AND (chat_conversation_id IS NULL OR chat_conversation_id = $3)
            FOR UPDATE`,
          [generationRunId, auth.userId, id],
        );
        if (!run.rows[0]) {
          throw historyError(409, 'AI_CHAT_GENERATION_MISMATCH', 'Không thể tạo cuộc trò chuyện cho generation run này.');
        }
        const title = userMessage.replace(/\s+/g, ' ').slice(0, 120) || 'Cuộc trò chuyện mới';
        await client.query(
          `INSERT INTO ai_chat_conversations (id, user_id, user_role, title, subject)
           VALUES ($1, $2, $3, $4, $5)`,
          [id, auth.userId, auth.role, title, conversationSubject],
        );
        existing = { id, title };
      }
    } else {
      const title = userMessage.replace(/\s+/g, ' ').slice(0, 120) || 'Cuộc trò chuyện mới';
      const created = await client.query(
        `INSERT INTO ai_chat_conversations (id, user_id, user_role, title, subject)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, auth.userId, auth.role, title, conversationSubject],
      );
      existing = created.rows[0] ?? { id, title };
      if (!created.rowCount) {
        const found = await client.query(
          `SELECT id, title FROM ai_chat_conversations
            WHERE id = $1 AND user_id = $2 AND user_role = $3 AND deleted_at IS NULL
            FOR UPDATE`,
          [id, auth.userId, auth.role],
        );
        existing = found.rows[0];
        if (!existing) {
          throw historyError(404, 'AI_CHAT_CONVERSATION_NOT_FOUND', 'Không tìm thấy cuộc trò chuyện trong tài khoản này.');
        }
      }
    }

    const existingMessages = await client.query(
      `SELECT id, conversation_id, sender_role, content, subject, image_content,
              image_mime_type, image_name, generation_run_id, generation_output_id
         FROM ai_chat_messages
        WHERE id = ANY($1::uuid[])
        FOR UPDATE`,
      [[userMessageId, assistantMessageId]],
    );
    if (existingMessages.rowCount) {
      const rows = new Map(existingMessages.rows.map((row) => [row.id, row]));
      const savedUser = rows.get(userMessageId);
      const savedAssistant = rows.get(assistantMessageId);
      if (rows.size !== 2 || !savedUser || !savedAssistant
        || savedUser.conversation_id !== id || savedAssistant.conversation_id !== id
        || savedUser.sender_role !== 'user' || savedAssistant.sender_role !== 'assistant'
        || savedUser.content !== userMessage || savedAssistant.content !== assistantMessage
        || savedAssistant.subject !== conversationSubject
        || (imageAttachment
          ? !Buffer.isBuffer(savedUser.image_content)
            || !savedUser.image_content.equals(imageAttachment.content)
            || savedUser.image_mime_type !== imageAttachment.mimeType
            || savedUser.image_name !== imageAttachment.fileName
          : savedUser.image_content !== null)
        || (generationRunId  && (savedUser.generation_run_id !== generationRunId
          || savedAssistant.generation_run_id !== generationRunId
          || savedAssistant.generation_output_id !== generationOutputId))) {
        throw historyError(409, 'AI_CHAT_IDEMPOTENCY_CONFLICT', 'The message IDs already belong to different conversation content.');
      }
    } else {
      await client.query(
        `INSERT INTO ai_chat_messages
           (id, conversation_id, sender_role, content, subject, image_content, image_mime_type,
            image_name, generation_run_id)
         VALUES ($1, $2, 'user', $3, '', $4, $5, $6, $7)`,
        [
          userMessageId,
          id,
          userMessage,
          imageAttachment?.content ?? null,
          imageAttachment?.mimeType ?? null,
          imageAttachment?.fileName ?? null,
          generationRunId,
        ],
      );
      await client.query(
        `INSERT INTO ai_chat_messages
           (id, conversation_id, sender_role, content, subject, generation_run_id, generation_output_id)
         VALUES ($1, $2, 'assistant', $3, $4, $5, $6)`,
        [assistantMessageId, id, assistantMessage, conversationSubject, generationRunId, generationOutputId],
      );
    }
    await client.query(
      `UPDATE ai_chat_conversations
          SET subject = CASE WHEN $2 = '' THEN subject ELSE $2 END,
              updated_at = now()
        WHERE id = $1`,
      [id, conversationSubject],
    );
    if (generationRunId) {
      await contentProvenance.persistChatTurnLineage({
        actor: auth,
        conversationId: id,
        runId: generationRunId,
        attemptId: generationAttemptId,
        outputId: generationOutputId,
        userMessageId,
        assistantMessageId,
        client,
      });
    }
    await client.query('COMMIT');
    return { conversationId: id, userMessageId, assistantMessageId };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function validateLegacyConversation(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || typeof value.id !== 'string' || !value.id || value.id.length > 160
    || typeof value.subject !== 'string' || typeof value.title !== 'string'
    || value.title.trim().length === 0
    || !Array.isArray(value.messages) || value.messages.length > 500) {
    throw historyError(400, 'AI_CHAT_INVALID_LEGACY_HISTORY', 'Lịch sử chat cũ không đúng định dạng.');
  }
  return {
    legacyId: value.id,
    title: value.title.trim().slice(0, 120),
    subject: value.subject.trim().slice(0, 120),
    messages: value.messages.map((message) => {
      if (!message || typeof message !== 'object'
        || !['user', 'assistant'].includes(message.role)) {
        throw historyError(400, 'AI_CHAT_INVALID_LEGACY_HISTORY', 'Tin nhắn trong lịch sử chat cũ không đúng định dạng.');
      }
      return {
        role: message.role,
        content: validateContent(message.content),
        subject: typeof message.subject === 'string' ? message.subject.trim().slice(0, 120) : '',
      };
    }),
  };
}

async function importLegacyConversations(auth, input) {
  assertRole(auth);
  if (auth.role !== 'student') {
    throw historyError(403, 'AI_CHAT_ROLE_FORBIDDEN', 'Chỉ có thể chuyển lịch sử chat cũ của học sinh.');
  }
  if (!Array.isArray(input) || input.length > 200) {
    throw historyError(400, 'AI_CHAT_INVALID_LEGACY_HISTORY', 'Danh sách lịch sử chat cũ không đúng định dạng.');
  }
  const conversations = input.map(validateLegacyConversation);
  const messageCount = conversations.reduce((total, item) => total + item.messages.length, 0);
  if (messageCount > 5000) {
    throw historyError(413, 'AI_CHAT_LEGACY_HISTORY_TOO_LARGE', 'Lịch sử chat cũ vượt quá giới hạn chuyển đổi.');
  }

  const client = await getPool().connect();
  let imported = 0;
  try {
    await client.query('BEGIN');
    for (const conversation of conversations) {
      const id = randomUUID();
      const created = await client.query(
        `INSERT INTO ai_chat_conversations
           (id, user_id, user_role, legacy_id, title, subject)
         VALUES ($1, $2, 'student', $3, $4, $5)
         ON CONFLICT (user_id, user_role, legacy_id) WHERE legacy_id IS NOT NULL DO NOTHING
         RETURNING id`,
        [id, auth.userId, conversation.legacyId, conversation.title, conversation.subject],
      );
      if (!created.rows[0]) continue;
      imported += 1;
      for (const message of conversation.messages) {
        const messageId = randomUUID();
        await client.query(
          `INSERT INTO ai_chat_messages (id, conversation_id, sender_role, content, subject)
           VALUES ($1, $2, $3, $4, $5)`,
          [messageId, id, message.role, message.content, message.subject],
        );
        await contentProvenance.createArtifactForTarget({
          ownerUserId: auth.userId,
          targetKind: 'ai_chat_messages',
          targetId: messageId,
          contentHash: hashContent(message.content),
          contentSnapshot: {
            format: 'chat-message-v1',
            senderRole: message.role,
            contentHash: hashContent(message.content),
          },
          initialChangeKind: 'copied',
          initialProvenanceStatus: 'unknown_legacy',
          client,
        });
      }
    }
    await client.query('COMMIT');
    return { imported };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  deleteConversation,
  getConversation,
  getConversationForContext,
  getConversationImage,
  importLegacyConversations,
  listConversations,
  saveConversationTurn,
  validateImageAttachment,
};
