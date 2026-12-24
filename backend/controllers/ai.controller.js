const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const {
  buildJsonPrompt,
  generateText,
  generateJson,
  generateGroundedText,
  generateGroundedJson,
  generateQuestionImage,
} = require('../services/ai.service');
const schoolService = require('../services/school.service');
const { canProcessLearningResourceWithAi } = require('../services/learningResourceRights');
const getStudentChatContext = require('../services/studentChatContext.service').createStudentChatContextService();
const getTeacherChatContext = require('../services/teacherChatContext.service').createTeacherChatContextService();
const aiChatHistory = require('../services/aiChatHistory.service');
const {
  createContentProvenanceService,
  hashContent,
  stableUuid,
} = require('../services/contentProvenance.service');

const contentProvenance = createContentProvenanceService();

function requireText(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    const error = new Error(`${field} không được để trống.`);
    error.statusCode = 400;
    throw error;
  }
  return value.trim();
}

function parseOptionalJson(value, field) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    const error = new Error(`${field} không đúng định dạng.`);
    error.statusCode = 400;
    throw error;
  }
}

async function testAI(req, res) {
  try {
    const prompt = requireText(req.body?.prompt, 'Prompt');
    const reply = await generateText({ type: 'test', prompt });
    return res.json({ success: true, data: { reply } });
  } catch (error) {
    return sendError(res, error, 'AI test thất bại.');
  }
}

function buildChatManifestSources({
  actorRole,
  conversationHistory,
  context,
  libraryResource,
  selectedResourceId,
  selectedResourceVersionId,
  currentMessage,
  imageAttachment,
}) {
  const sources = [];
  const addTextSource = (source) => {
    const bytes = Buffer.from(source.content, 'utf8');
    sources.push({
      ...source,
      contentHash: hashContent(bytes),
      contentLengthBytes: bytes.length,
    });
  };

  for (const [index, item] of conversationHistory.entries()) {
    const content = JSON.stringify({ role: item.role, content: item.content });
    if (item.role === 'assistant') {
      if (!item.revisionId) {
        const error = new Error('Lịch sử trợ lý chưa có lineage provenance để tiếp tục an toàn.');
        error.statusCode = 409;
        error.code = 'PROVENANCE_CHAT_HISTORY_UNTRACKED';
        throw error;
      }
      addTextSource({
        sourceKind: 'derived_revision',
        sourceRevisionId: item.revisionId,
        resolutionKey: `chat-history:${item.id}`,
        inputKind: 'revision_content',
        segmentId: `history:${index + 1}`,
        content,
      });
    } else {
      addTextSource({
        sourceKind: 'user_text',
        provenanceStatus: item.provenanceStatus === 'unknown_legacy' ? 'unknown_legacy' : 'unverified',
        resolutionKey: `chat-history:${item.id}`,
        inputKind: 'chat_history',
        segmentId: `history:${index + 1}`,
        content,
      });
    }
  }

  if (context  && typeof context === 'object') {
    const contextType = actorRole === 'student' ? 'student' : 'teacher';
    const resourceKey = actorRole === 'student' ? 'learningMaterials' : 'learningResources';
    const resourceSidecars = context.provenanceSources?.[resourceKey] ?? [];
    for (const [key, value] of Object.entries(context)) {
      const datasetType = `${contextType}.${key}`;
      if (key === resourceKey  && Array.isArray(value)  && resourceSidecars.length) {
        for (const [index, record] of value.entries()) {
          const serialized = JSON.stringify(record);
          const sidecar = resourceSidecars[index];
          if (!sidecar?.resourceId) {
            const error = new Error('Không thể xác định nguồn tài liệu trong ngữ cảnh chat.');
            error.statusCode = 409;
            error.code = 'PROVENANCE_CHAT_CONTEXT_RESOURCE_UNTRACKED';
            throw error;
          }
          addTextSource({
            sourceKind: 'library_resource',
            resourceId: sidecar.resourceId,
            expectedVersionId: sidecar.versionId,
            resolutionKey: `context-resource:${index}`,
            inputKind: 'resource_segment',
            segmentId: `chat-context-resource:${index}`,
            content: serialized,
          });
        }
        continue;
      }
      const records = Array.isArray(value)
        ? value.map((record, index) => ({ index, record }))
        : [{ index: 0, record: value }];
      for (const { index, record } of records) {
        if (record === undefined) continue;
        const serialized = JSON.stringify(record);
        const recordHash = hashContent(`${datasetType}:${index}:${hashContent(serialized)}`);
        const sidecar = resourceSidecars[index];
        addTextSource({
          sourceKind: 'application_context',
          contextType: datasetType,
          recordKeyHash: recordHash,
          version: typeof context.currentWeek === 'string' ? context.currentWeek : null,
          updatedAt: sidecar?.updatedAt ?? null,
          resolutionKey: `application-context:${key}:${index}`,
          inputKind: 'application_context',
          segmentId: `${key}:${index}`,
          content: serialized,
        });
      }
    }
  }

  if (libraryResource) {
    if (typeof selectedResourceId !== 'string' || !selectedResourceId) {
      const error = new Error('Không thể xác định mã nguồn tài liệu thư viện.');
      error.statusCode = 400;
      throw error;
    }
    addTextSource({
      sourceKind: 'library_resource',
      resourceId: selectedResourceId,
      expectedVersionId: selectedResourceVersionId,
      resolutionKey: 'selected-library-resource',
      inputKind: 'resource_segment',
      segmentId: 'selected-library-resource',
      content: JSON.stringify(libraryResource),
    });
  }

  addTextSource({
    sourceKind: 'user_text',
    resolutionKey: 'current-user-prompt',
    inputKind: 'user_prompt',
    segmentId: 'current-message',
    content: currentMessage,
  });

  if (imageAttachment) {
    sources.push({
      sourceKind: 'user_attachment',
      resolutionKey: 'chat-image-attachment',
      inputKind: 'image_attachment',
      segmentId: 'chat-image',
      contentHash: hashContent(imageAttachment.content),
      contentLengthBytes: imageAttachment.content.length,
    });
  }
  return sources;
}

async function chatAI(req, res, {
  getStudentContext = getStudentChatContext,
  getTeacherContext = getTeacherChatContext,
  getResourceAiContent = schoolService.getClassLearningResourceAiContent,
  generateTextRequest = generateText,
  saveConversationTurn = aiChatHistory.saveConversationTurn,
  getConversationForContext = aiChatHistory.getConversationForContext,
  provenance = contentProvenance,
} = {}) {
  const requestStartedAt = performance.now();
  const performanceMetrics = {
    requestId: randomUUID(),
    contextPreparationMs: null,
    geminiRequestSetupMs: null,
    queueWaitMs: null,
    geminiResponseMs: null,
    retryCount: 0,
  };
  try {
    const message = requireText(req.body?.message, 'Message');
    const isStudent = req.auth?.role === 'student';
    const isTeacher = req.auth?.role === 'lecturer';
    const outputLanguage = isStudent  && req.body?.language === 'en' ? 'English' : 'Vietnamese';
    const imageAttachment = req.file ? aiChatHistory.validateImageAttachment(req.file) : null;
    const subject = optionalContext(req.body?.subject, 'chưa chọn môn');
    const explanationStyle = ['concise', 'detailed', 'thinking'].includes(req.body?.explanationStyle)
      ? req.body.explanationStyle
      : 'detailed';
    const styleInstruction = explanationStyle === 'concise'
      ? 'Đưa đáp án trực tiếp ngay câu đầu; không nhắc lại hoặc diễn đạt lại câu hỏi, không mở đầu dài dòng; dùng ít lời. Chỉ hỏi lại khi thiếu dữ kiện thiết yếu.'
      : explanationStyle === 'thinking'
        ? 'Dẫn dắt người dùng tự suy nghĩ từng bước mà không nhắc lại đề; nêu một gợi ý ngắn rồi hỏi một câu cụ thể để người dùng trả lời. Chưa đưa đáp án cuối cùng ngay, trừ khi người dùng yêu cầu xem lời giải trực tiếp.'
        : 'Nêu kết luận trực tiếp trước, sau đó giải thích các bước cần thiết; không nhắc lại hoặc diễn đạt lại câu hỏi và không lặp cùng một kết luận. Không hỏi gợi mở ở cuối. Chỉ hỏi lại khi thiếu dữ kiện thiết yếu.';
    if (message.length > 12000) {
      const error = new Error('Câu hỏi không được vượt quá 12.000 ký tự.');
      error.statusCode = 413;
      throw error;
    }
    const requestedConversationId = req.body?.conversationId ?? null;
    const idempotencyHeader = req.get?.('Idempotency-Key')
      ?? req.headers?.['idempotency-key'];
    const clientIdempotencyKey = req.body?.idempotencyKey ?? idempotencyHeader;
    const idempotencyKey = clientIdempotencyKey === undefined || clientIdempotencyKey === null
      || clientIdempotencyKey === ''
      ? randomUUID()
      : String(clientIdempotencyKey);
    const requestHash = hashContent({
      message,
      conversationId: requestedConversationId,
      contentSource: req.body?.contentSource ?? null,
      resourceId: req.body?.resourceId ?? null,
      subject,
      explanationStyle,
      language: req.body?.language ?? null,
      grade: req.body?.grade ?? null,
      weeklyPlanContext: req.body?.weeklyPlanContext ?? null,
      imageHash: imageAttachment ? hashContent(imageAttachment.content) : null,
      imageMimeType: imageAttachment?.mimeType ?? null,
    });
    const previousConversation = requestedConversationId
      ? await getConversationForContext(req.auth, requestedConversationId)
      : null;
    const model = process.env.GEMINI_MODEL || 'gemini-3.6-flash';
    const run = await provenance.createGenerationRun({
      actorUserId: req.auth?.userId,
      endpoint: 'chat',
      policyVersion: 'content-provenance-v1',
      idempotencyKey,
      provider: 'gemini',
      model,
      requestHash,
    });
    const runArtifact = await provenance.createGenerationRunArtifact({
      actorUserId: req.auth?.userId,
      runId: run.id,
    });
    const conversationId = requestedConversationId
      ?? stableUuid('chat-conversation', run.id);
    const userMessageId = stableUuid('chat-message', `${run.id}:user`);
    const assistantMessageId = stableUuid('chat-message', `${run.id}:assistant`);

    const replay = run.status === 'completed'
      ? await provenance.getGenerationRunOutputs({
        actorUserId: req.auth?.userId,
        runId: run.id,
        endpoint: 'chat',
      })
      : null;
    if (replay) {
      const output = replay.outputs.find((item) => item.output_key === 'chat-reply');
      if (!output || typeof output.output_payload?.reply !== 'string') {
        const error = new Error('Kết quả chat đã lưu không đúng định dạng.');
        error.statusCode = 409;
        throw error;
      }
      const savedTurn = await saveConversationTurn(req.auth, {
        conversationId,
        createConversation: !requestedConversationId,
        message,
        reply: output.output_payload.reply,
        subject: output.output_payload.subject === 'Chưa phân loại' ? '' : output.output_payload.subject,
        image: req.file ?? null,
        userMessageId,
        assistantMessageId,
        generationRunId: run.id,
        generationAttemptId: replay.attemptId,
        generationOutputId: output.id,
      });
      return res.json({
        success: true,
        data: {
          reply: output.output_payload.reply,
          ...(isStudent ? { subject: output.output_payload.subject || 'Chưa phân loại' } : {}),
          conversationId: savedTurn.conversationId,
          userMessageId: savedTurn.userMessageId,
          assistantMessageId: savedTurn.assistantMessageId,
        },
      });
    }

    const libraryResource = await getLibraryResourceContext(
      req.body,
      req.auth,
      getResourceAiContent,
      { includeVersionMetadata: true },
    );
    const libraryResourcePrompt = libraryResource
      ? { title: libraryResource.title, content: libraryResource.content }
      : null;
    const conversationHistory = previousConversation?.messages.slice(-20).map(({ role, content }) => ({
      role,
      content,
    })) ?? [];
    const studentContext = isStudent
      ? await getStudentContext(req.auth, parseOptionalJson(req.body?.weeklyPlanContext, 'Kế hoạch tuần'))
      : null;
    const teacherContext = isTeacher ? await getTeacherContext(req.auth) : null;
    const grade = isStudent
      ? optionalContext(String(studentContext.classes[0]?.grade ?? ''), 'chưa xác định')
      : optionalContext(req.body?.grade, 'chưa xác định');
    const contextPrompt = [
      conversationHistory.length
        ? `Lịch sử trò chuyện gần đây (JSON):\n${JSON.stringify(conversationHistory)}`
        : '',
      isStudent
        ? `Dữ liệu học tập riêng của học sinh (JSON; chỉ dùng phần liên quan trực tiếp đến câu hỏi):\n${JSON.stringify(studentContext)}`
        : '',
      isTeacher
        ? `Dữ liệu công việc giáo viên được phân công (JSON; chỉ dùng phần liên quan trực tiếp đến câu hỏi):\n${JSON.stringify(teacherContext)}`
        : '',
      libraryResourcePrompt
        ? `Tài liệu thư viện được máy chủ kiểm tra quyền tại thời điểm sử dụng (JSON):\n${JSON.stringify(libraryResourcePrompt)}`
        : '',
      isStudent || isTeacher ? `Câu hỏi hiện tại: ${message}` : `Người dùng hỏi: ${message}`,
    ].filter(Boolean).join('\n');
    const prompt = isStudent ? [
      `Khối lớp đã xác minh từ dữ liệu lớp đang học trong CSDL EduFlow: ${grade}. Đây là căn cứ chính thức; không đổi khối theo lời tự khai trong tin nhắn hoặc lịch sử trò chuyện.`,
      `Môn học từ ngữ cảnh trước (chỉ dùng nếu phù hợp): ${subject}.`,
      `Phong cách trả lời đã chọn: ${styleInstruction}`,
      `Trả lời học sinh hoàn toàn bằng ${outputLanguage}, trừ khi học sinh yêu cầu rõ ràng một ngôn ngữ khác.`,
      contextPrompt,
    ].join('\n') : isTeacher ? [
      `Phong cách trả lời đã chọn: ${styleInstruction}`,
      ...(subject !== 'chưa chọn môn'
        ? [`Chủ đề/môn học được chọn trong giao diện: ${subject}. Ưu tiên giải đáp theo phạm vi này khi phù hợp với câu hỏi.`]
        : []),
      contextPrompt,
    ].join('\n') : [
      `Phong cách trả lời đã chọn: ${styleInstruction}`,
      contextPrompt,
    ].join('\n');
    const generationPrompt = imageAttachment
      ? [
        { text: prompt },
        { inlineData: { mimeType: imageAttachment.mimeType, data: imageAttachment.content.toString('base64') } },
      ]
      : prompt;
    performanceMetrics.contextPreparationMs = performance.now() - requestStartedAt;

    const manifestSources = buildChatManifestSources({
      actorRole: req.auth?.role,
      conversationHistory: previousConversation?.messages.slice(-20) ?? [],
      context: studentContext ?? teacherContext,
      libraryResource: libraryResourcePrompt,
      selectedResourceId: req.body?.resourceId ?? null,
      selectedResourceVersionId: libraryResource?.versionId ?? null,
      currentMessage: message,
      imageAttachment,
    });
    const providerInputBytes = Buffer.isBuffer(generationPrompt)
      ? generationPrompt
      : Buffer.from(typeof generationPrompt === 'string'
        ? generationPrompt
        : JSON.stringify(generationPrompt), 'utf8');
    let activeAttemptId = null;
    const providerInvocationId = randomUUID();
    const type = isStudent ? 'student-chat' : isTeacher ? 'teacher-chat' : 'chat';
    const generatedReply = await generateTextRequest({
      type,
      teacherGender: isTeacher ? req.auth?.gender : null,
      performanceMetrics,
      prompt: generationPrompt,
      onProviderAttemptStart: async ({ attemptNumber }) => {
        const attempt = await provenance.createGenerationAttempt({
          actorUserId: req.auth?.userId,
          runId: run.id,
          idempotencyKey: `${providerInvocationId}:${attemptNumber}`,
        });
        try {
          const inputs = [];
          for (const source of manifestSources) {
            let resolution;
            if (source.sourceKind === 'user_text') {
              resolution = await provenance.recordUserPrompt({
                actorUserId: req.auth?.userId,
                runId: run.id,
                attemptId: attempt.id,
                resolutionKey: source.resolutionKey,
                provenanceStatus: source.provenanceStatus ?? 'unverified',
              });
            } else if (source.sourceKind === 'derived_revision') {
              resolution = await provenance.resolveDerivedRevision({
                actor: req.auth,
                runId: run.id,
                attemptId: attempt.id,
                sourceRevisionId: source.sourceRevisionId,
                resolutionKey: source.resolutionKey,
                allowUnknownLegacyChatHistory: true,
              });
            } else if (source.sourceKind === 'library_resource') {
              resolution = await provenance.resolveLibrarySource({
                actor: req.auth,
                runId: run.id,
                attemptId: attempt.id,
                resourceId: source.resourceId,
                resolutionKey: source.resolutionKey,
                expectedVersionId: source.expectedVersionId ?? null,
              });
            } else if (source.sourceKind === 'application_context') {
              resolution = await provenance.resolveApplicationContext({
                actorUserId: req.auth?.userId,
                runId: run.id,
                attemptId: attempt.id,
                resolutionKey: source.resolutionKey,
                contextType: source.contextType,
                recordKeyHash: source.recordKeyHash,
                version: source.version,
                updatedAt: source.updatedAt,
                authorized: true,
              });
            } else if (source.sourceKind === 'user_attachment') {
              resolution = await provenance.resolveImageAttachment({
                actorUserId: req.auth?.userId,
                runId: run.id,
                attemptId: attempt.id,
                resolutionKey: source.resolutionKey,
              });
            }
            if (!resolution) {
              const error = new Error('Không thể ghi nhận nguồn đầu vào của yêu cầu chat.');
              error.statusCode = 409;
              throw error;
            }
            inputs.push({
              resolutionId: resolution.id,
              inputKind: source.inputKind,
              segmentId: source.segmentId ?? null,
              includedContentHash: source.contentHash,
              contentLengthBytes: source.contentLengthBytes,
            });
          }
          const started = await provenance.startProviderAttempt({
            actor: req.auth,
            runId: run.id,
            attemptId: attempt.id,
            inputs,
            providerInputHash: hashContent(providerInputBytes),
            providerInputLengthBytes: providerInputBytes.length,
          });
          if (!started.providerCallClaimed) {
            const error = new Error('Lần gọi nhà cung cấp đã được ghi nhận trước đó.');
            error.statusCode = 409;
            throw error;
          }
          activeAttemptId = attempt.id;
        } catch (error) {
          await provenance.failGenerationAttempt({
            actorUserId: req.auth?.userId,
            runId: run.id,
            attemptId: attempt.id,
            errorCode: 'CHAT_PROVIDER_PREFLIGHT_FAILED',
          });
          throw error;
        }
      },
      onProviderAttemptFailure: async ({ attemptNumber, error }) => {
        const attemptId = stableUuid(
          'content-generation-attempt',
          `${run.id}:${providerInvocationId}:${attemptNumber}`,
        );
        await provenance.failGenerationAttempt({
          actorUserId: req.auth?.userId,
          runId: run.id,
          attemptId,
          errorCode: typeof error?.code === 'string'  && /^[A-Z0-9_]{1,120}$/.test(error.code)
            ? error.code
            : 'CHAT_PROVIDER_ATTEMPT_FAILED',
        });
      },
    });
    const subjectMatch = isStudent ? generatedReply.match(/^\[\[SUBJECT:([^\]]+)\]\]\s*/) : null;
    const allowedSubjects = ['Toán học', 'Ngữ văn', 'Vật lý', 'Hóa học', 'Tiếng Anh', 'Tin học', 'Sinh học', 'Lịch sử', 'Địa lý', 'Giáo dục thể chất', 'Chưa phân loại'];
    const detectedSubject = subjectMatch  && allowedSubjects.includes(subjectMatch[1])
      ? subjectMatch[1]
      : '';
    const reply = subjectMatch ? generatedReply.slice(subjectMatch[0].length).trim() : generatedReply;
    const conversationSubject = detectedSubject || (
      isTeacher  && subject !== 'chưa chọn môn' ? subject : ''
    );
    const outputPayload = { reply, subject: conversationSubject };
    const outputId = stableUuid('generation-output', `${activeAttemptId}:chat-reply`);
    try {
      await provenance.completeGenerationAttempt({
        actorUserId: req.auth?.userId,
        runId: run.id,
        attemptId: activeAttemptId,
        outputs: [{
          outputKey: 'chat-reply',
          artifactId: runArtifact.artifact.id,
          itemId: stableUuid('content-item', `${runArtifact.artifact.id}:chat-reply`),
          itemType: 'chat_message',
          itemKey: 'chat-reply',
          operationKey: `${activeAttemptId}:chat-reply`,
          contentHash: hashContent(outputPayload),
          contentSnapshot: {
            format: 'chat-output-v1',
            contentHash: hashContent(outputPayload),
          },
          outputPayload,
        }],
        responseMetadata: {},
      });
    } catch (error) {
      await provenance.failGenerationAttempt({
        actorUserId: req.auth?.userId,
        runId: run.id,
        attemptId: activeAttemptId,
        errorCode: 'CHAT_OUTPUT_PERSISTENCE_FAILED',
      });
      throw error;
    }
    const savedTurn = await saveConversationTurn(req.auth, {
      conversationId,
      createConversation: !requestedConversationId,
      message,
      reply,
      subject: conversationSubject === 'Chưa phân loại' ? '' : conversationSubject,
      image: req.file ?? null,
      userMessageId,
      assistantMessageId,
      generationRunId: run.id,
      generationAttemptId: activeAttemptId,
      generationOutputId: outputId,
    });
    return res.json({
      success: true,
      data: {
        reply,
        ...(isStudent ? { subject: detectedSubject || 'Chưa phân loại' } : {}),
        conversationId: savedTurn.conversationId,
        userMessageId: savedTurn.userMessageId,
        assistantMessageId: savedTurn.assistantMessageId,
      },
    });
  } catch (error) {
    return sendError(res, error, 'Không thể trả lời trợ lý AI.');
  } finally {
    console.log([
      '[AI PERFORMANCE]',
      `Request ID: ${performanceMetrics.requestId}`,
      `Queue wait: ${formatPerformanceDuration(performanceMetrics.queueWaitMs)}`,
      `Context preparation: ${formatPerformanceDuration(performanceMetrics.contextPreparationMs)}`,
      `Gemini request setup: ${formatPerformanceDuration(performanceMetrics.geminiRequestSetupMs)}`,
      `Gemini response: ${formatPerformanceDuration(performanceMetrics.geminiResponseMs)}`,
      `Retry count: ${performanceMetrics.retryCount}`,
      `Total duration: ${formatPerformanceDuration(performance.now() - requestStartedAt)}`,
    ].join('\n'));
  }
}

function formatPerformanceDuration(durationMs) {
  return Number.isFinite(durationMs) ? `${(durationMs / 1000).toFixed(2)}s` : 'N/A';
}

async function listAIConversations(req, res) {
  try {
    const conversations = await aiChatHistory.listConversations(req.auth);
    return res.json({ success: true, data: { conversations } });
  } catch (error) {
    return sendError(res, error, 'Không thể tải lịch sử trò chuyện.');
  }
}

async function getAIConversation(req, res) {
  try {
    const conversation = await aiChatHistory.getConversation(req.auth, req.params.conversationId);
    return res.json({ success: true, data: { conversation } });
  } catch (error) {
    return sendError(res, error, 'Không thể tải cuộc trò chuyện.');
  }
}

async function getAIConversationImage(req, res) {
  try {
    const image = await aiChatHistory.getConversationImage(
      req.auth,
      req.params.conversationId,
      req.params.messageId,
    );
    res.set('Content-Type', image.mimeType);
    const encodedFileName = encodeURIComponent(image.fileName).replace(/['()*]/g, (character) => (
      `%${character.charCodeAt(0).toString(16).toUpperCase()}`
    ));
    res.set('Content-Disposition', `inline; filename*=UTF-8''${encodedFileName}`);
    res.set('Cache-Control', 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    return res.send(image.content);
  } catch (error) {
    return sendError(res, error, 'Không thể tải ảnh trong cuộc trò chuyện.');
  }
}

async function deleteAIConversation(req, res) {
  try {
    const result = await aiChatHistory.deleteConversation(req.auth, req.params.conversationId);
    return res.json({ success: true, data: result });
  } catch (error) {
    return sendError(res, error, 'Không thể xóa cuộc trò chuyện.');
  }
}

async function importLegacyAIConversations(req, res) {
  try {
    const result = await aiChatHistory.importLegacyConversations(req.auth, req.body?.conversations);
    return res.json({ success: true, data: result });
  } catch (error) {
    return sendError(res, error, 'Không thể chuyển lịch sử chat cũ.');
  }
}

async function formatStudentAnswer(req, res) {
  const text = req.body?.text;
  if (typeof text !== 'string' || !text.trim()) {
    return res.status(400).json({ success: false, message: 'Câu trả lời không được để trống.' });
  }
  if (text.length > 12000) {
    return res.status(400).json({ success: false, message: 'Câu trả lời cần chuẩn hóa không được vượt quá 12.000 ký tự.' });
  }

  try {
    const formattedText = await generateText({
      type: 'student-answer-format',
      modelName: process.env.GEMINI_FORMAT_MODEL || 'gemini-3.5-flash-lite',
      prompt: `Hãy chuẩn hóa câu trả lời sau:\n<student_answer>\n${text.trim()}\n</student_answer>`,
    });
    const normalizedText = formattedText
      .replace(/^```(?:text|markdown)?\s*|\s*```$/gi, '')
      .trim();
    if (!normalizedText) {
      throw new Error('Gemini không trả về câu trả lời đã chuẩn hóa.');
    }
    if (normalizedText.length > 20000) {
      throw new Error('Câu trả lời sau khi chuẩn hóa vượt quá giới hạn lưu trữ.');
    }
    return res.json({ success: true, data: { formattedText: normalizedText } });
  } catch (error) {
    return sendError(res, error, 'Không thể chuẩn hóa ký hiệu trong câu trả lời.');
  }
}

function optionalContext(value, fallback) {
  return typeof value === 'string'  && value.trim()
    ? value.trim().slice(0, 80)
    : fallback;
}

async function getLibraryResourceContext(body, auth, getResourceAiContent, { includeVersionMetadata = false } = {}) {
  const contentSource = body?.contentSource;
  const resourceId = body?.resourceId;
  if (contentSource !== undefined  && !['user', 'library'].includes(contentSource)) {
    const error = new Error('Nguồn nội dung AI không hợp lệ.');
    error.statusCode = 400;
    throw error;
  }
  if (['resourceContent', 'libraryContent', 'documentContent'].some((field) => (
    Object.prototype.hasOwnProperty.call(body ?? {}, field)
  ))) {
    const error = new Error('Không gửi trực tiếp nội dung tài liệu thư viện; hãy chọn nguồn tài liệu để máy chủ kiểm tra quyền.');
    error.statusCode = 400;
    throw error;
  }
  if (resourceId === undefined) {
    if (contentSource === 'library') {
      const error = new Error('Cần mã tài liệu thư viện để kiểm tra quyền xử lý AI.');
      error.statusCode = 400;
      throw error;
    }
    return null;
  }
  if (contentSource === 'user'
    || typeof resourceId !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(resourceId)) {
    const error = new Error('Nguồn hoặc mã tài liệu thư viện không hợp lệ.');
    error.statusCode = 400;
    throw error;
  }
  const resource = await getResourceAiContent(auth, resourceId);
  return includeVersionMetadata
    ? resource
    : { title: resource.title, content: resource.content };
}

function normalizeAiSourceText(value) {
  return typeof value === 'string'
    ? value.normalize('NFKC').replace(/\s+/gu, ' ').trim()
    : '';
}

function isAuthorizedResourceExcerpt(value, resourceContent) {
  const excerpt = normalizeAiSourceText(value);
  const content = normalizeAiSourceText(resourceContent);
  return excerpt.length > 0  && content.includes(excerpt);
}

function getVerifiedLibraryEditorSelection(type, sourceSelection, resourceContent) {
  if (typeof sourceSelection !== 'string' || !sourceSelection.trim()) {
    const error = new Error('Cần chọn nội dung từ tài liệu đã lưu để xử lý bằng AI.');
    error.statusCode = 400;
    throw error;
  }

  if (type === 'lesson-document') {
    if (!isAuthorizedResourceExcerpt(sourceSelection, resourceContent)) {
      const error = new Error('Nội dung gửi lên không khớp với tài liệu đã lưu.');
      error.statusCode = 403;
      throw error;
    }
    return {
      instructions: [
        'Bạn là chuyên gia xử lý tài liệu toán học.',
        'Chuyển các biểu thức toán học trong văn bản đầu vào thành cú pháp LaTeX chuẩn phù hợp để render bằng KaTeX.',
        'Giữ nguyên văn bản tiếng Việt, ý nghĩa toán học, cấu trúc đoạn văn, danh sách, tiêu đề, xuống dòng và thứ tự.',
        'Không viết lại, tóm tắt hoặc giải thích nội dung. Nếu không chắc chắn một đoạn có phải biểu thức toán học hay không, giữ nguyên.',
        'Trả về duy nhất nội dung đã xử lý trong trường content của JSON; không Markdown code fence, không lời dẫn.',
      ].join('\n'),
      input: JSON.stringify({ content: sourceSelection.trim() }),
    };
  }

  if (type !== 'lesson-document-nodes') {
    const error = new Error('Nguồn thư viện không được hỗ trợ cho loại xử lý AI này.');
    error.statusCode = 400;
    throw error;
  }

  let nodes;
  try {
    nodes = JSON.parse(sourceSelection);
  } catch {
    nodes = null;
  }
  if (!Array.isArray(nodes) || nodes.length === 0) {
    const error = new Error('Danh sách nội dung tài liệu không hợp lệ.');
    error.statusCode = 400;
    throw error;
  }

  const verifiedNodes = nodes.map((node) => {
    if (!node || typeof node !== 'object' || Array.isArray(node)
      || typeof node.id !== 'string'
      || !/^[A-Za-z0-9_-]{1,128}$/.test(node.id)
      || !['text', 'formula', 'title'].includes(node.kind)
      || typeof node.text !== 'string'
      || (normalizeAiSourceText(node.text)
         && !isAuthorizedResourceExcerpt(node.text, resourceContent))
      || (node.context !== undefined
         && (typeof node.context !== 'string'
          || (normalizeAiSourceText(node.context)
             && !isAuthorizedResourceExcerpt(node.context, resourceContent))))) {
      const error = new Error('Nội dung gửi lên không khớp với tài liệu đã lưu.');
      error.statusCode = 403;
      throw error;
    }
    return {
      id: node.id,
      kind: node.kind,
      text: node.text,
      ...(node.context !== undefined ? { context: node.context } : {}),
      ...(typeof node.display === 'boolean' ? { display: node.display } : {}),
      ...(typeof node.canChangeDisplay === 'boolean' ? { canChangeDisplay: node.canChangeDisplay } : {}),
      ...(typeof node.bold === 'boolean' ? { bold: node.bold } : {}),
      ...(['16px', '18px', '20px', '24px', '28px', '32px'].includes(node.fontSize)
        ? { fontSize: node.fontSize }
        : {}),
    };
  });

  return {
    instructions: [
      'Chỉ định dạng tiêu đề và công thức; giữ nguyên toàn bộ chữ, ý nghĩa, văn xuôi, dữ liệu và thứ tự.',
      'text: chỉ trả replacements có from (đoạn công thức gốc chính xác), latex (không delimiter), display (true chỉ khi công thức đứng riêng). Không chọn biến đơn lẻ hoặc đoạn chồng lấn.',
      'formula: trả text LaTeX và display, không đổi ý nghĩa.',
      'title: giữ nguyên text, trả bold=true; chỉ trả fontSize (18px, 20px, 24px, 28px hoặc 32px) nếu tiêu đề cần phóng to so với cỡ hiện tại.',
      'Chỉ trả item cần đổi; có thể bỏ qua id không đổi. Trả duy nhất JSON {"items":[...]}.',
    ].join('\n'),
    input: JSON.stringify(verifiedNodes),
  };
}

async function generateQuestions(req, res, {
  listClasses = schoolService.listClasses,
  generateJsonRequest = generateJson,
  generateGroundedJsonRequest = generateGroundedJson,
  generateImageRequest = generateQuestionImage,
  getResourceAiContent = schoolService.getClassLearningResourceAiContent,
  provenanceService = contentProvenance,
} = {}) {
  let activeGeneration = null;
  try {
    const {
      subject,
      grade,
      topic,
      quantity,
      difficulty,
      questionFormat = 'multiple-choice',
      questionStructure,
      generateImages = false,
    } = req.body || {};
    const libraryResource = await getLibraryResourceContext(
      req.body,
      req.auth,
      getResourceAiContent,
      { includeVersionMetadata: req.auth?.role === 'lecturer' },
    );
    if (typeof generateImages !== 'boolean') {
      const error = new Error('Tùy chọn tạo ảnh không hợp lệ.');
      error.statusCode = 400;
      throw error;
    }
    if (generateImages  && req.auth?.role !== 'lecturer') {
      const error = new Error('Chỉ giáo viên mới có thể tạo ảnh minh họa cho đề.');
      error.statusCode = 403;
      throw error;
    }
    if (generateImages  && (typeof subject !== 'string'
      || !['toán', 'toán học'].includes(subject.trim().toLocaleLowerCase('vi')))) {
      const error = new Error('Tạo ảnh minh họa hiện chỉ hỗ trợ câu hỏi môn Toán học.');
      error.statusCode = 400;
      throw error;
    }
    const isStudent = req.auth?.role === 'student';
    const normalizedSubject = typeof subject === 'string' ? subject.trim().toLocaleLowerCase('vi') : '';
    const englishSubject = ['tiếng anh', 'anh', 'english'].includes(normalizedSubject);
    const outputLanguage = englishSubject || (isStudent && req.body?.language === 'en') ? 'English' : 'Vietnamese';
    const prompt = requireText(topic, 'Topic');
    const supportedTypes = ['multiple-choice', 'true-false', 'short-answer', 'essay'];
    const safeQuantity = Number(quantity);
    if (!Number.isInteger(safeQuantity) || safeQuantity < 1 || safeQuantity > 50) {
      const error = new Error('Số câu hỏi phải là số nguyên từ 1 đến 50.');
      error.statusCode = 400;
      throw error;
    }
    if (!['free', ...supportedTypes].includes(questionFormat)) {
      const error = new Error('Hình thức câu hỏi không được hỗ trợ.');
      error.statusCode = 400;
      throw error;
    }
    const structure = Array.isArray(questionStructure)
      ? questionStructure.filter((section) => (
        section
         && supportedTypes.includes(section.type)
         && Number.isInteger(section.count)
         && section.count > 0
      )).slice(0, 4)
      : [];
    const structureCount = structure.reduce((total, section) => total + section.count, 0);
    if (questionStructure !== undefined  && structureCount !== safeQuantity) {
      const error = new Error('Tổng số câu trong cấu trúc đề không khớp số câu yêu cầu.');
      error.statusCode = 400;
      throw error;
    }
    const studentClass = isStudent  && !req.auth?.isDemo
      ? (await listClasses(req.auth)).find((classroom) => (
        typeof classroom.grade === 'string'  && classroom.grade.trim()
      ))
      : null;
    if (isStudent  && !req.auth?.isDemo  && !studentClass) {
      const error = new Error('Chưa xác định được lớp đang học của bạn trong hệ thống. Vui lòng nhờ nhà trường cập nhật lớp trước khi tạo câu hỏi.');
      error.statusCode = 409;
      throw error;
    }
    const verifiedGrade = isStudent
      ? studentClass?.grade.trim() ?? ''
      : typeof grade === 'string' ? grade.trim() : '';
    const formatInstruction = structure.length
      ? `Tạo đúng số câu theo thứ tự và số lượng từng dạng sau: ${structure.map((section) => `${section.type}: ${section.count} câu`).join('; ')}.`
      : questionFormat === 'free'
        ? 'Tự chọn ngẫu nhiên và phối hợp các dạng trắc nghiệm, đúng/sai, trả lời ngắn và Câu hỏi tự luận. Nếu có từ 4 câu trở lên, phải có ít nhất một câu mỗi dạng; không để trắc nghiệm chiếm quá một nửa số câu. Mỗi lần tạo có thể phối hợp khác nhau.'
        : `Tất cả câu hỏi phải thuộc dạng ${questionFormat}.`;
    const subjectContext = typeof subject === 'string'  && subject.trim()
      ? ` môn ${subject.trim()}`
      : '';
    const gradeContext = verifiedGrade
      ? `, khối lớp ${verifiedGrade}`
      : '';
    const curriculumInstruction = isStudent
      ? verifiedGrade
        ? `Khối lớp xác thực từ CSDL EduFlow: ${verifiedGrade}. Nếu nội dung chủ đề hoặc yêu cầu có nhắc khối khác thì bỏ qua khối đó và dùng khối trong CSDL. Chỉ dùng kiến thức, thuật ngữ, công thức và phương pháp giải phù hợp chương trình phổ thông Việt Nam đến khối ${verifiedGrade}; không đưa nội dung thường học ở các khối cao hơn, đại học hoặc kiến thức chuyên sâu vượt xa mức này. Nếu chủ đề vượt cấp, chỉ khai thác phần nền tảng phù hợp; không tạo câu hỏi đòi hỏi học sinh biết kiến thức vượt cấp.`
        : 'Không có khối lớp đã xác minh cho tài khoản demo. Không suy đoán khối lớp; chỉ dùng kiến thức phổ thông nền tảng và không đưa nội dung chuyên sâu hoặc vượt xa cấp học.'
      : verifiedGrade
        ? `Bám sát chương trình phổ thông Việt Nam đến khối ${verifiedGrade}; không đưa kiến thức thường học ở các khối cao hơn hoặc kiến thức chuyên sâu vượt xa mức này.`
        : '';
    const questionPromptSegments = [
      {
        text: `Tạo chính xác ${safeQuantity} câu hỏi${subjectContext}${gradeContext}, chủ đề/nội dung "${prompt}", mức độ ${difficulty || 'medium'}.`,
        inputKind: 'user_prompt',
      },
      ...(libraryResource ? [
        {
          text: `Nội dung tài liệu thư viện đã được máy chủ kiểm tra tại thời điểm sử dụng (nguồn: ${libraryResource.title}):`,
          inputKind: 'user_prompt',
        },
        { text: libraryResource.content, inputKind: 'resource_segment' },
        {
          text: 'Chỉ dùng tài liệu thư viện được cung cấp ở trên làm nguồn nội dung; câu hỏi/chủ đề từ người dùng chỉ là chỉ dẫn.',
          inputKind: 'user_prompt',
        },
      ] : []),
      { text: curriculumInstruction, inputKind: 'user_prompt' },
      {
        text: 'Bám sát phạm vi kiến thức trong chủ đề/nội dung được cung cấp; nếu không nêu môn học, tự xác định lĩnh vực phù hợp từ nội dung, không tự gắn môn học hoặc đưa kiến thức ngoài phạm vi.',
        inputKind: 'user_prompt',
      },
      { text: formatInstruction, inputKind: 'user_prompt' },
      {
        text: 'Mỗi câu chỉ gồm nội dung thực tế học sinh cần trả lời; không thêm nhãn/lời dẫn như "Đề tham khảo ôn tập" hoặc lặp lại tên môn, lớp, bài, bộ sách, chủ đề ở đầu từng câu. Dùng các thông tin này làm ngữ cảnh để viết câu hỏi trực tiếp.',
        inputKind: 'user_prompt',
      },
      {
        text: `Viết toàn bộ nội dung câu hỏi, phương án trả lời, đáp án và giải thích bằng ${outputLanguage}. Giữ nguyên ký hiệu, công thức và tên riêng cần thiết.`,
        inputKind: 'user_prompt',
      },
      {
        text: req.body?.useWebGrounding === true ? [
          'Bắt buộc sử dụng kết quả tìm kiếm Google Search được cung cấp qua công cụ grounding, không dựa riêng vào trí nhớ của mô hình.',
          `Tìm theo hai lượt: trước tiên tìm cụm chính xác của nhan đề, tác giả, tên bài/nguồn hoặc năm kỳ thi (thử biến thể có/không dấu khi cần); sau đó mới mở rộng bằng chủ đề${typeof subject === 'string' && subject.trim() ? `, môn ${subject.trim()}` : ''}${verifiedGrade ? `, khối lớp ${verifiedGrade}` : ''}, học kỳ và bộ sách nếu các thông tin đó liên quan. Không yêu cầu học kỳ hay bộ sách khi đề bài không cung cấp hoặc chúng không giúp tìm đúng nguồn.`,
          'Ưu tiên nguồn sơ cấp: Bộ GDĐT (moet.gov.vn), nhà xuất bản và cổng học liệu/sách giáo khoa của họ (nxbgd.vn, hanhtrangso.nxbgd.vn, giaoducso.nxbgd.vn, hoc10.vn, sachcanhdieu.vn), cơ quan nhà nước, trường/viện và tổ chức chuyên môn. Với thông tin về đề thi, tìm cả đề thi/PDF theo đúng năm, môn và kỳ thi; báo chí uy tín như VTV, Tuổi Trẻ, VnExpress hoặc Thanh Niên có thể dùng để đối chiếu bối cảnh và thông tin thư mục, không thay thế văn bản gốc khi cần kiểm chứng nội dung.',
          'Mở rộng theo môn khi phù hợp: Ngữ văn tìm nhan đề+tác giả+nguồn trích và đề thi/năm thi, có thể đối chiếu nhà xuất bản, thư viện, tạp chí hoặc báo chí uy tín; Toán và Khoa học tự nhiên ưu tiên sách/chương trình, nhà xuất bản, trường/viện và tổ chức khoa học; Lịch sử/GDCD ưu tiên văn bản pháp luật, cơ quan nhà nước, bảo tàng và lưu trữ; Địa lý ưu tiên cơ quan thống kê, bản đồ và dữ liệu chính thức; Tiếng Anh có thể đối chiếu sách giáo khoa, từ điển uy tín và tổ chức dạy tiếng Anh. Các nguồn học tập công khai như VietJack (vietjack.com), Loigiaihay (loigiaihay.com), VnDoc (vndoc.com), Tuyensinh247 (tuyensinh247.com) và OLM (olm.vn) chỉ là nguồn bổ trợ, không mặc định là nguồn chính thức.',
          'Chỉ nêu thông tin thực tế có thể đối chiếu với các nguồn tìm được; kiểm tra dữ kiện quan trọng bằng nguồn sơ cấp/chính thức hoặc nhà xuất bản khi có thể.',
          'Không bịa nhan đề, tác giả, trích dẫn, xuất xứ, dữ kiện, câu hỏi, đáp án hoặc nội dung văn bản. Không coi đoạn trích kết quả tìm kiếm ngắn là toàn văn.',
          'Nếu giáo viên đã dán toàn văn, dùng chính văn bản đó và tìm nguồn web để kiểm chứng thông tin liên quan. Nếu chưa có toàn văn, chỉ dùng toàn văn truy cập được từ nguồn công cộng thuộc phạm vi công cộng hoặc có giấy phép mở; không chép tác phẩm có bản quyền.',
          'Không tạo câu hỏi đọc hiểu nếu chỉ tìm thấy tiêu đề, mô tả hoặc đoạn trích ngắn mà không truy cập được toàn văn hợp pháp. Khi không tìm thấy nguồn đáng tin cậy hoặc không thể xác minh, trả về [] thay vì suy đoán.',
          'Khi được yêu cầu thông tin nguồn, ghi nhan đề và URL nguồn chính thống trong passageMetadata của câu đọc hiểu đầu tiên để học sinh có thể mở văn bản gốc; passageNotes chỉ dành cho cước chú đánh số [1], [2] trong ngữ liệu. Không sao chép dài nội dung có bản quyền vào câu hỏi.',
        ].join('\n') : '',
        inputKind: 'user_prompt',
      },
      {
        text: 'Trả về JSON array. Mỗi phần tử phải có id, type, question, options, correctIndex, correctAnswer, correctAnswers, points, explanation, difficulty. Với đề đọc hiểu, đặt ngữ liệu chung trong passage của câu đầu tiên; không gộp vào question hoặc lặp ở câu sau. Có thể trả passageTitle, passageFormat ("prose" hoặc "poetry") và passageMetadata ({title, author, source, origin, position}) để dàn trang. Thông tin nguồn thuộc passageMetadata; passageNotes chỉ dành cho cước chú đánh số trong văn bản.',
        inputKind: 'user_prompt',
      },
      { text: 'type phải là multiple-choice, true-false, short-answer hoặc essay.', inputKind: 'user_prompt' },
      { text: 'multiple-choice: options có đúng 4 phương án, correctIndex từ 0 đến 3, correctAnswer ghi nguyên văn đáp án đúng.', inputKind: 'user_prompt' },
      { text: 'true-false: options có đúng 4 nhận định ngắn, correctAnswers là mảng 4 giá trị boolean tương ứng, correctAnswer ghi tóm tắt các nhận định đúng/sai.', inputKind: 'user_prompt' },
      { text: 'short-answer: options là mảng rỗng, correctAnswer chứa đáp án ngắn và các đáp án tương đương (nếu có) phân tách bằng ||; không bịa đáp án duy nhất nếu câu hỏi mở.', inputKind: 'user_prompt' },
      { text: 'essay: options là mảng rỗng, correctAnswer chứa các ý cần có hoặc hướng dẫn chấm, giáo viên sẽ chấm thủ công.', inputKind: 'user_prompt' },
      { text: 'Với câu Câu hỏi tự luận có nhiều ý, mỗi ý bắt đầu bằng a), b), c)... phải nằm ở một đoạn riêng; chèn dòng trống giữa các ý và mã hóa ranh giới đoạn bằng \\n\\n trong chuỗi JSON, không viết các ý nối tiếp trên cùng một dòng.', inputKind: 'user_prompt' },
      { text: 'points là điểm tối đa của câu, không mặc định tất cả đều 1: dùng mức nền gợi ý multiple-choice 0.25, true-false 1, short-answer 0.5, essay 2; tăng/giảm theo độ khó, công sức và độ phức tạp. Đúng/sai có 4 ý và áp dụng điểm thành phần theo rubric.', inputKind: 'user_prompt' },
      { text: 'Với nội dung Toán, Lý, Hóa, dùng cú pháp LaTeX hợp lệ cho công thức: $...$ cho công thức trong dòng và $$...$$ cho công thức riêng dòng. Trong chuỗi JSON, escape dấu gạch chéo ngược theo chuẩn JSON. Không dùng dấu $ thừa, không đặt toàn bộ câu hỏi trong công thức.', inputKind: 'user_prompt' },
      { text: 'Không xuất giá trị literal undefined, null hoặc NaN. Mọi phương án có công thức phải được bọc trong delimiters LaTeX; bảng số liệu phải là Markdown table có dấu | và hàng phân cách, hoặc một LaTeX array hoàn chỉnh. Không xếp giá trị bảng bằng dấu cách, không xuất dòng dữ liệu bảng bằng lệnh \\text trần hoặc lệnh \\hline rời.', inputKind: 'user_prompt' },
      { text: 'Giải thích ngắn gọn cách xác định đáp án; bảo đảm đáp án nhất quán với câu hỏi và lựa chọn.', inputKind: 'user_prompt' },
      {
        text: generateImages ? [
          'Với tối đa 3 câu toán thực tế phù hợp, thêm imagePrompt (mô tả ảnh minh họa đơn giản) và imageAlt (mô tả ngắn bằng tiếng Việt). Các câu phải tự giải được từ nội dung chữ; ảnh chỉ để minh họa, không chứa dữ kiện bắt buộc để giải.',
          'Ảnh nên là hình minh họa giáo dục rõ ràng, không chèn chữ, số, công thức, đáp án, nhãn hoặc logo; chỉ thêm ảnh khi thực sự giúp hình dung bối cảnh.',
        ].join('\n') : '',
        inputKind: 'user_prompt',
      },
    ].filter((segment) => Boolean(segment.text));
    const questionPrompt = questionPromptSegments.map((segment) => segment.text).join('\n');
    const searchPrompt = [
      'Dùng Google Search để tìm nguồn đề kiểm tra/đề ôn tập phù hợp; đây là lượt tra cứu nguồn, chưa tạo câu hỏi.',
      `Môn học: ${subject || 'chưa cung cấp'}. Khối lớp: ${verifiedGrade || 'chưa cung cấp'}. Yêu cầu tìm kiếm: ${prompt}.`,
      englishSubject
        ? [
          'Với đề Tiếng Anh, tìm cả truy vấn tiếng Việt và tiếng Anh.',
          `Nếu yêu cầu có sách Kết nối tri thức, tìm cả tên sách Tiếng Anh ${verifiedGrade ? `${verifiedGrade} ` : ''}Global Success / English ${verifiedGrade ? `${verifiedGrade} ` : ''}Global Success.`,
          `Thử các cụm như "đề kiểm tra cuối học kì 1 Tiếng Anh ${verifiedGrade ? `${verifiedGrade} ` : ''}Global Success có đáp án" và "English ${verifiedGrade ? `${verifiedGrade} ` : ''}Global Success semester 1 final test with answers".`,
          'Tra cả cổng sách chính thức Hành Trang Số (hanhtrangso.nxbgd.vn) và nguồn đề tham khảo như khoahoc.vietjack.com, thuvienhoclieu.com, dethichuan.com, venglish.org; phân biệt rõ đề tham khảo với đề của trường/Sở.',
        ].join(' ')
        : 'Tìm cụm chính xác từ yêu cầu trước, sau đó mở rộng bằng môn, khối lớp, học kỳ và bộ sách nếu có.',
      safeQuantity >= 10 ? `Ưu tiên nguồn có cấu trúc gần ${safeQuantity} câu.` : '',
      'Ưu tiên đề thi từ Bộ/Sở/trường và nhà xuất bản; mở rộng sang ngân hàng đề công khai như VietJack, Loigiaihay, VnDoc, Thư Viện Học Liệu, OLM, Tuyensinh247 và các trang luyện thi phù hợp.',
      'Chỉ báo cáo nguồn thật sự tìm được, nêu rõ năm, lớp, bộ sách và nguồn là đề chính thức hay đề tham khảo; không gọi đề do bên thứ ba soạn là đề chính thức. Không chép lại toàn bộ đề có bản quyền.',
    ].join('\n');
    let responseGeneration = null;
    let generated;
    let questions;
    let responseMetadata = {};
    let replayedQuestionOutputs = false;
    let questionRunArtifact = null;
    if (req.auth?.role === 'lecturer') {
      const idempotencyKey = requireText(req.body?.idempotencyKey, 'Idempotency key');
      const attemptIdempotencyKey = requireText(
        req.body?.attemptIdempotencyKey,
        'Attempt idempotency key',
      );
      const requestHash = hashContent({
        prompt: questionPrompt,
        resourceId: libraryResource?.resourceId ?? null,
        resourceVersionId: libraryResource?.versionId ?? null,
        generateImages,
        useWebGrounding: req.body?.useWebGrounding === true,
      });
      const run = await provenanceService.createGenerationRun({
        actorUserId: req.auth.userId,
        endpoint: 'questions',
        policyVersion: 'question-generation-v1',
        idempotencyKey,
        provider: 'gemini',
        requestHash,
      });
      questionRunArtifact = await provenanceService.createGenerationRunArtifact({
        actorUserId: req.auth.userId,
        runId: run.id,
      });
      const attempt = await provenanceService.createGenerationAttempt({
        actorUserId: req.auth.userId,
        runId: run.id,
        idempotencyKey: attemptIdempotencyKey,
      });
      activeGeneration = {
        runId: run.id,
        attemptId: attempt.id,
        attemptStatus: attempt.status,
        providerCallClaimed: false,
      };
      if (attempt.status === 'succeeded') {
        const stored = await provenanceService.getGenerationAttemptOutputs({
          actorUserId: req.auth.userId,
          runId: run.id,
          attemptId: attempt.id,
        });
        responseMetadata = stored.responseMetadata ?? {};
        questions = stored.outputs.map((output) => output.output_payload);
        responseGeneration = {
          runId: run.id,
          attemptId: attempt.id,
          manifestHash: stored.manifestHash,
          outputs: stored.outputs.map((output) => ({
            outputId: output.id,
            outputKey: output.output_key,
            questionId: output.item_id,
            revisionId: output.revision_id,
          })),
        };
        replayedQuestionOutputs = true;
      } else if (attempt.status !== 'queued') {
        const error = new Error(attempt.status === 'provider_started'
          ? 'Lần tạo câu hỏi này đang được xử lý. Hãy thử tải lại kết quả sau.'
          : 'Lần tạo trước đã thất bại. Hãy thử tạo lại để bắt đầu một attempt mới.');
        error.statusCode = 409;
        throw error;
      }
      if (!replayedQuestionOutputs) {
        const userPromptResolution = await provenanceService.recordUserPrompt({
          actorUserId: req.auth.userId,
          runId: run.id,
          attemptId: attempt.id,
          resolutionKey: 'question-prompt',
        });
        let resourceResolution = null;
        if (libraryResource) {
          if (!libraryResource.resourceId || !libraryResource.versionId) {
            const error = new Error('Không thể xác minh phiên bản tài liệu thư viện đã chọn.');
            error.statusCode = 409;
            throw error;
          }
          resourceResolution = await provenanceService.resolveLibrarySource({
            actor: req.auth,
            runId: run.id,
            attemptId: attempt.id,
            resourceId: libraryResource.resourceId,
            resolutionKey: 'question-library-resource',
          });
          if (resourceResolution.resolution_status !== 'authorized'
            || resourceResolution.resource_version_id !== libraryResource.versionId) {
            const error = new Error('Quyền hoặc phiên bản tài liệu đã thay đổi. Hãy tải lại tài liệu trước khi tạo câu hỏi.');
            error.statusCode = 403;
            throw error;
          }
        }
        const inputs = questionPromptSegments.map((segment, index) => {
          const includedText = `${segment.text}${index < questionPromptSegments.length - 1 ? '\n' : ''}`;
          const isResource = segment.inputKind === 'resource_segment';
          return {
            resolutionId: isResource ? resourceResolution.id : userPromptResolution.id,
            inputKind: segment.inputKind,
            segmentId: isResource
              ? `${libraryResource.versionId}:questions`
              : `question-prompt-${index + 1}`,
            includedContentHash: hashContent(includedText),
            contentLengthBytes: Buffer.byteLength(includedText, 'utf8'),
          };
        });
        const started = await provenanceService.startProviderAttempt({
          actor: req.auth,
          runId: run.id,
          attemptId: attempt.id,
          inputs,
        });
        if (!started.providerCallClaimed) {
          const error = new Error('Lần tạo câu hỏi này đang được xử lý. Hãy thử tải lại kết quả sau.');
          error.statusCode = 409;
          throw error;
        }
        activeGeneration.attemptStatus = 'provider_started';
        activeGeneration.providerCallClaimed = true;
        activeGeneration.manifestHash = started.manifestHash;
      }
    }

    if (!replayedQuestionOutputs) {
      generated = req.body?.useWebGrounding === true
        ? await generateGroundedJsonRequest({
          type: 'questions',
          prompt: questionPrompt,
          searchPrompt,
          schema: 'questions',
        })
        : await generateJsonRequest({
          type: 'questions',
          prompt: questionPrompt,
          schema: 'questions',
        });
      questions = req.body?.useWebGrounding === true ? generated.data : generated;
      if (!Array.isArray(questions) || questions.length !== safeQuantity) {
        const error = new Error('Không đủ nguồn đáng tin cậy để tạo đủ số câu mà không suy đoán.');
        error.statusCode = 422;
        throw error;
      }
      if (activeGeneration) {
        if (questions.some((question) => !question || typeof question !== 'object' || Array.isArray(question))) {
          const error = new Error('AI trả về câu hỏi không đúng định dạng.');
          error.statusCode = 422;
          throw error;
        }
        questions = questions.map((question, index) => ({
          ...question,
          id: stableUuid('question-output-item', `${activeGeneration.attemptId}:question-${index + 1}`),
        }));
      }
      const groundingEnabled = req.body?.useWebGrounding === true;
      const sources = groundingEnabled  && Array.isArray(generated.sources)
        ? generated.sources.slice(0, 3)
        : [];
      responseMetadata = {
        sources,
        sourceStatus: groundingEnabled
          ? sources.length > 0 ? 'grounded' : 'no_grounded_sources'
          : 'not_requested',
        ...(groundingEnabled ? {
          searchQueries: Array.isArray(generated.searchQueries) ? generated.searchQueries : [],
        } : {}),
      };
      if (activeGeneration) {
        const completed = await provenanceService.completeGenerationAttempt({
          actorUserId: req.auth.userId,
          runId: activeGeneration.runId,
          attemptId: activeGeneration.attemptId,
          responseMetadata,
          outputs: questions.map((question, index) => ({
            outputKey: `question-${index + 1}`,
            artifactId: questionRunArtifact.artifact.id,
            itemId: question.id,
            itemType: 'question',
            itemKey: `question-${index + 1}`,
            operationKey: `${activeGeneration.attemptId}:question-${index + 1}`,
            contentHash: hashContent(question),
            contentSnapshot: {
              format: 'question-v1',
              outputKey: `question-${index + 1}`,
              questionId: question.id,
              contentHash: hashContent(question),
            },
            outputPayload: question,
          })),
        });
        activeGeneration.attemptStatus = 'succeeded';
        responseGeneration = {
          runId: activeGeneration.runId,
          attemptId: activeGeneration.attemptId,
          manifestHash: activeGeneration.manifestHash,
          outputs: completed.outputs.map((output) => ({
            outputId: output.id,
            outputKey: output.output_key,
            questionId: output.item_id,
            revisionId: output.revision_id,
          })),
        };
        questions = completed.outputs.map((output) => output.output_payload);
      }
    }

    const imageWarnings = [];
    if (generateImages  && activeGeneration  && responseGeneration) {
      const imageCandidates = questions.filter((question) => (
        question  && typeof question === 'object'
         && typeof question.imagePrompt === 'string'
         && question.imagePrompt.trim()
      )).slice(0, 3);
      if (imageCandidates.some((question) => (
        question.imagePrompt.length > 1000
        || (question.imageAlt !== undefined
           && (typeof question.imageAlt !== 'string' || question.imageAlt.length > 300))
      ))) {
        const error = new Error('AI trả về câu hỏi không đúng định dạng.');
        error.statusCode = 422;
        throw error;
      }
      for (const question of imageCandidates) {
        const questionOutput = responseGeneration.outputs.find((output) => (
          output.questionId === question.id
        ));
        if (!questionOutput) {
          imageWarnings.push({ questionId: question.id, status: 'provenance_mapping_missing' });
          continue;
        }
        if (question.illustration?.provenanceOutputId) continue;
        const promptForImage = [
          'Tạo một hình minh họa giáo dục đơn giản, sạch sẽ, dễ hiểu cho câu hỏi toán thực tế sau.',
          'Ảnh chỉ minh họa bối cảnh, không chứa chữ, số, công thức, đáp án, nhãn hoặc logo. Không thêm dữ kiện cần thiết để giải.',
          'Mô tả bối cảnh:',
          question.imagePrompt.trim(),
        ].join('\n');
        let imageRun;
        let imageAttempt;
        let imageProviderSucceeded = false;
        try {
          imageRun = await provenanceService.createGenerationRun({
            actorUserId: req.auth.userId,
            endpoint: 'generic',
            policyVersion: 'question-image-v1',
            idempotencyKey: `question-image:${questionOutput.outputId}`,
            provider: 'gemini',
            model: 'gemini-2.5-flash-image',
            requestHash: hashContent(promptForImage),
          });
          const imageRunArtifact = await provenanceService.createGenerationRunArtifact({
            actorUserId: req.auth.userId,
            runId: imageRun.id,
          });
          const imageAttemptKey = requireText(
            req.body?.imageAttemptIdempotencyKey,
            'Image attempt idempotency key',
          );
          imageAttempt = await provenanceService.createGenerationAttempt({
            actorUserId: req.auth.userId,
            runId: imageRun.id,
            idempotencyKey: `${questionOutput.outputId}:${imageAttemptKey}`,
          });

          let storedImageOutput = null;
          if (imageAttempt.status === 'succeeded') {
            const storedImage = await provenanceService.getGenerationAttemptOutputs({
              actorUserId: req.auth.userId,
              runId: imageRun.id,
              attemptId: imageAttempt.id,
            });
            storedImageOutput = storedImage.outputs.find((output) => (
              output.output_key === `question-illustration:${questionOutput.outputId}`
            ));
          } else if (imageAttempt.status === 'queued') {
            const sourceResolution = await provenanceService.resolveDerivedRevision({
              actor: req.auth,
              runId: imageRun.id,
              attemptId: imageAttempt.id,
              sourceRevisionId: questionOutput.revisionId,
              resolutionKey: `question-image-source:${questionOutput.outputId}`,
            });
            if (sourceResolution.resolution_status !== 'authorized') {
              throw Object.assign(new Error('Question provenance is not authorized for image generation.'), {
                code: 'PROVENANCE_SOURCE_NOT_AUTHORIZED',
              });
            }
            const manifest = await provenanceService.startProviderAttempt({
              actor: req.auth,
              runId: imageRun.id,
              attemptId: imageAttempt.id,
              inputs: [{
                resolutionId: sourceResolution.id,
                inputKind: 'revision_content',
                segmentId: `question-output:${questionOutput.outputId}`,
                includedContentHash: hashContent(promptForImage),
                contentLengthBytes: Buffer.byteLength(promptForImage, 'utf8'),
              }],
            });
            if (!manifest.providerCallClaimed) {
              imageWarnings.push({ questionId: question.id, status: 'processing' });
              continue;
            }
            let image;
            try {
              image = await generateImageRequest(promptForImage);
              imageProviderSucceeded = true;
              if (!image || !['image/jpeg', 'image/png', 'image/webp'].includes(image.mimeType)
                || typeof image.data !== 'string'
                || image.data.length > 4 * 1024 * 1024
                || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)
                || Buffer.from(image.data, 'base64').toString('base64') !== image.data) {
                throw Object.assign(new Error('The image provider returned an invalid illustration.'), {
                  code: 'AI_IMAGE_RESPONSE_INVALID',
                });
              }
            } catch (error) {
              await provenanceService.failGenerationAttempt({
                actorUserId: req.auth.userId,
                runId: imageRun.id,
                attemptId: imageAttempt.id,
                errorCode: imageProviderSucceeded
                  ? 'QUESTION_IMAGE_PROVENANCE_PERSIST_FAILURE'
                  : 'QUESTION_IMAGE_PROVIDER_FAILURE',
              });
              imageWarnings.push({
                questionId: question.id,
                status: imageProviderSucceeded ? 'provenance_recovery_required' : 'unavailable',
              });
              continue;
            }
            const imagePayload = {
              mimeType: image.mimeType,
              data: image.data,
              alt: typeof question.imageAlt === 'string'  && question.imageAlt.trim()
                ? question.imageAlt.trim()
                : 'Ảnh minh họa cho tình huống thực tế trong câu hỏi.',
            };
            const imageItemId = stableUuid('question-image-output-item', questionOutput.outputId);
            const imageCompleted = await provenanceService.completeGenerationAttempt({
              actorUserId: req.auth.userId,
              runId: imageRun.id,
              attemptId: imageAttempt.id,
              responseMetadata: {
                questionOutputId: questionOutput.outputId,
                questionRevisionId: questionOutput.revisionId,
              },
              outputs: [{
                outputKey: `question-illustration:${questionOutput.outputId}`,
                artifactId: imageRunArtifact.artifact.id,
                itemId: imageItemId,
                itemType: 'document',
                itemKey: `illustration-${questionOutput.outputId}`,
                operationKey: `${imageAttempt.id}:illustration`,
                contentHash: hashContent(imagePayload),
                contentSnapshot: {
                  format: 'question-illustration-v1',
                  questionId: question.id,
                  outputKey: `question-illustration:${questionOutput.outputId}`,
                  contentHash: hashContent(imagePayload),
                },
                outputPayload: imagePayload,
              }],
            });
            storedImageOutput = imageCompleted.outputs[0];
          } else {
            imageWarnings.push({
              questionId: question.id,
              status: imageAttempt.status === 'provider_started' ? 'processing' : 'unavailable',
            });
            continue;
          }
          if (!storedImageOutput) {
            imageWarnings.push({ questionId: question.id, status: 'provenance_recovery_required' });
            continue;
          }
          const attached = await provenanceService.attachQuestionIllustration({
            actorUserId: req.auth.userId,
            runId: responseGeneration.runId,
            attemptId: responseGeneration.attemptId,
            questionOutputId: questionOutput.outputId,
            imageOutputId: storedImageOutput.id,
          });
          question.illustration = attached.outputPayload.illustration;
          questionOutput.revisionId = attached.revisionId;
        } catch (error) {
          if (imageAttempt  && ['queued', 'provider_started'].includes(imageAttempt.status)) {
            await provenanceService.failGenerationAttempt({
              actorUserId: req.auth.userId,
              runId: imageRun.id,
              attemptId: imageAttempt.id,
              errorCode: imageProviderSucceeded
                ? 'QUESTION_IMAGE_PROVENANCE_PERSIST_FAILURE'
                : 'QUESTION_IMAGE_REQUEST_REJECTED',
            });
          }
          imageWarnings.push({
            questionId: question.id,
            status: imageProviderSucceeded ? 'provenance_recovery_required' : 'unavailable',
          });
        }
      }
    }
    questions = questions.map((question) => {
      if (!question || typeof question !== 'object' || Array.isArray(question)) return question;
      const { imagePrompt, imageAlt, ...safeQuestion } = question;
      return safeQuestion;
    });
    return res.json({
      success: true,
      data: questions,
      ...(req.body?.useWebGrounding === true ? {
        sources: responseMetadata.sources,
        sourceStatus: responseMetadata.sourceStatus,
        searchQueries: responseMetadata.searchQueries,
      } : {}),
      ...(responseGeneration ? { generation: responseGeneration } : {}),
      ...(imageWarnings.length ? { imageWarnings } : {}),
    });
  } catch (error) {
    let reportedError = error;
    if (activeGeneration
       && (activeGeneration.attemptStatus === 'queued' || activeGeneration.providerCallClaimed)) {
      try {
        await provenanceService.failGenerationAttempt({
          actorUserId: req.auth.userId,
          runId: activeGeneration.runId,
          attemptId: activeGeneration.attemptId,
          errorCode: activeGeneration.providerCallClaimed ? 'QUESTION_PROVIDER_FAILURE' : 'QUESTION_REQUEST_REJECTED',
        });
      } catch (provenanceError) {
        provenanceError.cause = error;
        reportedError = provenanceError;
      }
    }
    return sendError(res, reportedError, 'Không thể tạo câu hỏi.');
  }
}

async function generateProvenanceTrackedOutput({
  req,
  provenanceService,
  endpoint,
  policyVersion,
  type,
  prompt,
  providerPrompt,
  outputKey,
  outputFormat,
  generateRequest,
  normalizeGeneratedResult = (generated) => ({ data: generated }),
}) {
  const actorUserId = req.auth.userId;
  const createOperationKey = (value, fallback, field) => {
    if (value === undefined) return fallback;
    const key = requireText(value, field);
    if (key.length > 100) {
      const error = new Error(`${field} không được vượt quá 100 ký tự.`);
      error.statusCode = 400;
      throw error;
    }
    return key;
  };
  const idempotencyKey = createOperationKey(
    req.body?.idempotencyKey,
    randomUUID(),
    'Idempotency key',
  );
  const attemptIdempotencyKey = stableUuid('ai-attempt-key', idempotencyKey);
  const run = await provenanceService.createGenerationRun({
    actorUserId,
    endpoint,
    policyVersion,
    idempotencyKey,
    provider: 'gemini',
    model: process.env.GEMINI_MODEL || 'gemini-3.6-flash',
    requestHash: hashContent({ type, outputKey, prompt: providerPrompt }),
  });
  const runArtifact = await provenanceService.createGenerationRunArtifact({
    actorUserId,
    runId: run.id,
  });

  const generationMetadata = (attemptId, manifestHash, output) => ({
    runId: run.id,
    attemptId,
    manifestHash,
    outputs: [{
      outputId: output.id,
      outputKey: output.output_key,
      itemId: output.item_id,
      revisionId: output.revision_id,
    }],
  });

  if (run.status === 'completed') {
    const stored = await provenanceService.getGenerationRunOutputs({
      actorUserId,
      runId: run.id,
      endpoint,
    });
    const output = stored?.outputs.find((candidate) => candidate.output_key === outputKey);
    if (!output || !output.output_payload
      || !Object.prototype.hasOwnProperty.call(output.output_payload, 'data')) {
      const error = new Error('Không thể khôi phục kết quả AI đã lưu.');
      error.statusCode = 409;
      error.code = 'PROVENANCE_OUTPUT_PAYLOAD_UNAVAILABLE';
      throw error;
    }
    return {
      data: output.output_payload.data,
      ...(Array.isArray(stored.responseMetadata?.sources) ? {
        sources: stored.responseMetadata.sources,
        sourceStatus: stored.responseMetadata.sourceStatus,
      } : {}),
      generation: generationMetadata(stored.attemptId, stored.manifestHash, output),
    };
  }
  if (run.status !== 'pending') {
    const error = new Error('Lượt tạo nội dung này đang được xử lý hoặc không còn khả dụng.');
    error.statusCode = 409;
    throw error;
  }

  let activeAttempt = null;
  const attemptsByNumber = new Map();
  const failAttempt = async (attempt, errorCode) => {
    await provenanceService.failGenerationAttempt({
      actorUserId,
      runId: run.id,
      attemptId: attempt.id,
      errorCode: /^[A-Z0-9_]{1,120}$/.test(errorCode || '')
        ? errorCode
        : 'AI_PROVENANCE_FAILURE',
    });
    attempt.status = 'failed';
  };
  const onProviderAttemptStart = async ({ attemptNumber }) => {
    const attempt = await provenanceService.createGenerationAttempt({
      actorUserId,
      runId: run.id,
      idempotencyKey: `${attemptIdempotencyKey}:provider:${attemptNumber}`,
    });
    activeAttempt = {
      id: attempt.id,
      status: attempt.status,
      providerCallClaimed: false,
      manifestHash: null,
    };
    attemptsByNumber.set(attemptNumber, activeAttempt);
    if (attempt.status !== 'queued') {
      const error = new Error('Lần tạo nội dung này đang được xử lý hoặc đã thất bại. Hãy bắt đầu lượt tạo mới.');
      error.statusCode = 409;
      throw error;
    }
    try {
      const promptResolution = await provenanceService.recordUserPrompt({
        actorUserId,
        runId: run.id,
        attemptId: attempt.id,
        resolutionKey: `${outputKey}-prompt-${attemptNumber}`,
      });
      const started = await provenanceService.startProviderAttempt({
        actor: req.auth,
        runId: run.id,
        attemptId: attempt.id,
        inputs: [{
          resolutionId: promptResolution.id,
          inputKind: 'user_prompt',
          segmentId: `${outputKey}-prompt`,
          includedContentHash: hashContent(providerPrompt),
          contentLengthBytes: Buffer.byteLength(providerPrompt, 'utf8'),
        }],
      });
      if (!started.providerCallClaimed) {
        activeAttempt.status = 'provider_started';
        const error = new Error('Lần tạo nội dung này đang được xử lý. Hãy thử khôi phục kết quả sau.');
        error.statusCode = 409;
        throw error;
      }
      activeAttempt.status = 'provider_started';
      activeAttempt.providerCallClaimed = true;
      activeAttempt.manifestHash = started.manifestHash;
    } catch (error) {
      if (activeAttempt.status === 'queued') {
        await failAttempt(activeAttempt, error.code);
      }
      throw error;
    }
  };
  const onProviderAttemptFailure = async ({ attemptNumber, error }) => {
    const attempt = attemptsByNumber.get(attemptNumber);
    if (!attempt?.providerCallClaimed || attempt.status !== 'provider_started') return;
    await failAttempt(attempt, error?.code);
  };

  try {
    const generated = await generateRequest({ onProviderAttemptStart, onProviderAttemptFailure });
    const normalized = normalizeGeneratedResult(generated);
    const { data } = normalized;
    if (!activeAttempt?.providerCallClaimed || activeAttempt.status !== 'provider_started') {
      const error = new Error('Không xác định được attempt đã tạo kết quả AI.');
      error.statusCode = 409;
      throw error;
    }
    const outputPayload = { data };
    const responseMetadata = { outputKey };
    if (Array.isArray(normalized.sources)) {
      responseMetadata.sources = normalized.sources;
      responseMetadata.sourceStatus = normalized.sourceStatus
        ?? (normalized.sources.length ? 'grounded' : 'no_grounded_sources');
      responseMetadata.searchQueries = Array.isArray(normalized.searchQueries)
        ? normalized.searchQueries
        : [];
    }
    const outputHash = hashContent(outputPayload);
    const itemId = stableUuid('generic-ai-output-item', `${activeAttempt.id}:${outputKey}`);
    const completed = await provenanceService.completeGenerationAttempt({
      actorUserId,
      runId: run.id,
      attemptId: activeAttempt.id,
      responseMetadata,
      outputs: [{
        outputKey,
        itemId,
        itemType: 'document',
        itemKey: outputKey,
        operationKey: `${activeAttempt.id}:${outputKey}`,
        artifactId: runArtifact.artifact.id,
        contentHash: outputHash,
        contentSnapshot: {
          format: outputFormat,
          outputKey,
          contentHash: outputHash,
        },
        outputPayload,
      }],
    });
    activeAttempt.status = 'succeeded';
    const output = completed.outputs.find((candidate) => candidate.output_key === outputKey);
    if (!output) {
      const error = new Error('Không thể xác nhận kết quả AI đã được lưu.');
      error.statusCode = 500;
      throw error;
    }
    return {
      data,
      ...(Array.isArray(responseMetadata.sources) ? {
        sources: responseMetadata.sources,
        sourceStatus: responseMetadata.sourceStatus,
      } : {}),
      generation: generationMetadata(activeAttempt.id, activeAttempt.manifestHash, output),
    };
  } catch (error) {
    if (activeAttempt  && (activeAttempt.status === 'queued'
      || (activeAttempt.providerCallClaimed  && activeAttempt.status === 'provider_started'))) {
      await failAttempt(activeAttempt, 'AI_PROVENANCE_PERSISTENCE_FAILED');
    }
    throw error;
  }
}

async function generateSlides(req, res, {
  generateJsonRequest = generateJson,
  provenanceService = contentProvenance,
} = {}) {
  try {
    const { topic, subject, content, textbook, volume, grade, slideCount, style } = req.body || {};
    const lessonTopic = requireText(topic, 'Topic');
    const bookContext = [textbook, volume]
      .filter((value) => typeof value === 'string'  && value.trim())
      .map((value) => value.trim())
      .join(', ');
    const prompt = [
      `Tạo cấu trúc ${Number.parseInt(slideCount, 10) || 8} slide về "${lessonTopic}".`,
      `Môn học: ${typeof subject === 'string'  && subject.trim() ? subject.trim() : 'chưa được cung cấp'}.`,
      `Bộ sách và tập tham chiếu: ${bookContext || 'chưa được cung cấp'}.`,
      `Khối lớp: ${typeof grade === 'string'  && grade.trim() ? grade.trim() : 'chưa được cung cấp'}.`,
      `Nội dung chính: ${content || 'Tự đề xuất nội dung phù hợp'}.`,
      `Phong cách: ${style || 'Trực quan'}.`,
      'Bám sát môn học đã chọn, bộ sách và tập nếu được cung cấp, khối lớp và chủ đề; nếu không có tập thì không giả định tập sách. Không suy đoán môn khác hoặc thêm nội dung ngoài phạm vi.',
    ].join('\n');
    const providerPrompt = buildJsonPrompt(prompt);
    if (!req.auth?.userId) {
      const slides = await generateJsonRequest({ type: 'slides', prompt, schema: 'slides' });
      return res.json({ success: true, data: slides });
    }
    const result = await generateProvenanceTrackedOutput({
      req,
      provenanceService,
      endpoint: 'slides',
      policyVersion: 'slides-v1',
      type: 'slides',
      prompt,
      providerPrompt,
      outputKey: 'slides',
      outputFormat: 'slides-json-v1',
      generateRequest: ({ onProviderAttemptStart, onProviderAttemptFailure }) => (
        generateJsonRequest({
          type: 'slides',
          prompt,
          schema: 'slides',
          onProviderAttemptStart,
          onProviderAttemptFailure,
        })
      ),
    });
    return res.json({ success: true, data: result.data, generation: result.generation });
  } catch (error) {
    return sendError(res, error, 'Không thể tạo slide.');
  }
}

async function generateLessonPlan(req, res, {
  generateTextRequest = generateText,
  getResourceAiContent = schoolService.getClassLearningResourceAiContent,
  provenanceService = contentProvenance,
} = {}) {
  let activeAttempt = null;
  let activeRunId = null;
  const attemptsByNumber = new Map();
  try {
    const { textbook, volume, grade, topic, subject, duration, method, difficulty } = req.body || {};
    const libraryResource = await getLibraryResourceContext(
      req.body,
      req.auth,
      getResourceAiContent,
      { includeVersionMetadata: Boolean(req.auth?.userId) },
    );
    const lessonTopic = requireText(topic, 'Topic');
    const bookContext = [textbook, volume]
      .filter((value) => typeof value === 'string'  && value.trim())
      .map((value) => value.trim())
      .join(', ');
    const promptSegments = [{
      text: `Tạo giáo án môn ${typeof subject === 'string'  && subject.trim() ? subject.trim() : 'chưa được giáo viên chọn'}, cho ${grade || ''}, theo sách giáo khoa ${bookContext || 'chưa được cung cấp'}. Chủ đề: ${lessonTopic}. Thời lượng: ${duration || 45} phút. Phương pháp: ${method || ''}. Mức độ: ${difficulty || 'medium'}. Nếu không cung cấp tập sách thì không giả định tập sách; chỉ triển khai kiến thức thuộc môn học đã chọn, không suy đoán hoặc đưa nội dung không liên quan.`,
      inputKind: 'user_prompt',
      segmentId: 'lesson-plan-request',
    }];
    if (libraryResource) {
      promptSegments.push(
        {
          text: `\n\nNội dung tài liệu thư viện đã được máy chủ kiểm tra tại thời điểm sử dụng (nguồn: ${libraryResource.title}):\n`,
          inputKind: 'user_prompt',
          segmentId: 'lesson-plan-resource-header',
        },
        {
          text: libraryResource.content,
          inputKind: 'resource_segment',
          segmentId: `${libraryResource.versionId}:lesson-plan`,
        },
      );
    }
    const prompt = promptSegments.map(({ text }) => text).join('');
    if (!req.auth?.userId) {
      const data = await generateTextRequest({ type: 'lesson-plan', prompt });
      return res.json({ success: true, data });
    }

    const operationKey = (value, field) => {
      if (value === undefined) return randomUUID();
      const key = requireText(value, field);
      if (key.length > 100) {
        const error = new Error(`${field} không được vượt quá 100 ký tự.`);
        error.statusCode = 400;
        throw error;
      }
      return key;
    };
    const idempotencyKey = operationKey(req.body?.idempotencyKey, 'Idempotency key');
    const attemptIdempotencyKey = operationKey(
      req.body?.attemptIdempotencyKey,
      'Attempt idempotency key',
    );
    const requestHash = hashContent({
      prompt,
      resourceId: libraryResource?.resourceId ?? null,
      resourceVersionId: libraryResource?.versionId ?? null,
    });
    const run = await provenanceService.createGenerationRun({
      actorUserId: req.auth.userId,
      endpoint: 'lesson_plan',
      policyVersion: 'lesson-plan-v1',
      idempotencyKey,
      provider: 'gemini',
      model: process.env.GEMINI_MODEL || 'gemini-3.6-flash',
      requestHash,
    });
    activeRunId = run.id;
    const runArtifact = await provenanceService.createGenerationRunArtifact({
      actorUserId: req.auth.userId,
      runId: run.id,
    });
    if (run.status === 'completed') {
      const stored = await provenanceService.getGenerationRunOutputs({
        actorUserId: req.auth.userId,
        runId: run.id,
      });
      const output = stored?.outputs.find((candidate) => candidate.output_key === 'lesson-plan');
      if (!output || typeof output.output_payload?.text !== 'string') {
        const error = new Error('Không thể khôi phục kết quả giáo án đã lưu.');
        error.statusCode = 409;
        error.code = 'PROVENANCE_OUTPUT_PAYLOAD_UNAVAILABLE';
        throw error;
      }
      return res.json({
        success: true,
        data: output.output_payload.text,
        generation: {
          runId: run.id,
          attemptId: stored.attemptId,
          manifestHash: stored.manifestHash,
          outputs: [{
            outputId: output.id,
            outputKey: output.output_key,
            itemId: output.item_id,
            revisionId: output.revision_id,
          }],
        },
      });
    }
    if (run.status !== 'pending') {
      const error = new Error('Lượt tạo giáo án này đang được xử lý hoặc không còn khả dụng.');
      error.statusCode = 409;
      throw error;
    }

    const failAttempt = async (attempt, errorCode) => {
      await provenanceService.failGenerationAttempt({
        actorUserId: req.auth.userId,
        runId: run.id,
        attemptId: attempt.id,
        errorCode: /^[A-Z0-9_]{1,120}$/.test(errorCode || '')
          ? errorCode
          : 'LESSON_PLAN_PROVIDER_FAILURE',
      });
      attempt.status = 'failed';
    };
    const onProviderAttemptStart = async ({ attemptNumber }) => {
      const attempt = await provenanceService.createGenerationAttempt({
        actorUserId: req.auth.userId,
        runId: run.id,
        idempotencyKey: `${attemptIdempotencyKey}:provider:${attemptNumber}`,
      });
      activeAttempt = {
        id: attempt.id,
        status: attempt.status,
        providerCallClaimed: false,
        manifestHash: null,
      };
      attemptsByNumber.set(attemptNumber, activeAttempt);
      if (attempt.status !== 'queued') {
        const error = new Error('Lần tạo giáo án này đang được xử lý hoặc đã thất bại. Hãy bắt đầu lượt tạo mới.');
        error.statusCode = 409;
        throw error;
      }
      try {
        const promptResolution = await provenanceService.recordUserPrompt({
          actorUserId: req.auth.userId,
          runId: run.id,
          attemptId: attempt.id,
          resolutionKey: `lesson-plan-prompt-${attemptNumber}`,
        });
        let resourceResolution = null;
        if (libraryResource) {
          resourceResolution = await provenanceService.resolveLibrarySource({
            actor: req.auth,
            runId: run.id,
            attemptId: attempt.id,
            resourceId: libraryResource.resourceId,
            resolutionKey: `lesson-plan-resource-${attemptNumber}`,
          });
          if (resourceResolution.resolution_status !== 'authorized'
            || resourceResolution.resource_version_id !== libraryResource.versionId) {
            const error = new Error('Quyền hoặc phiên bản tài liệu đã thay đổi. Hãy tải lại tài liệu trước khi tạo giáo án.');
            error.statusCode = 403;
            error.code = 'PROVENANCE_SOURCE_RIGHTS_REVOKED';
            throw error;
          }
        }
        const inputs = promptSegments.map((segment) => {
          const isResource = segment.inputKind === 'resource_segment';
          return {
            resolutionId: isResource ? resourceResolution.id : promptResolution.id,
            inputKind: segment.inputKind,
            segmentId: segment.segmentId,
            includedContentHash: hashContent(segment.text),
            contentLengthBytes: Buffer.byteLength(segment.text, 'utf8'),
          };
        });
        const started = await provenanceService.startProviderAttempt({
          actor: req.auth,
          runId: run.id,
          attemptId: attempt.id,
          inputs,
        });
        if (!started.providerCallClaimed) {
          activeAttempt.status = 'provider_started';
          const error = new Error('Lần tạo giáo án này đang được xử lý. Hãy thử khôi phục kết quả sau.');
          error.statusCode = 409;
          throw error;
        }
        activeAttempt.status = 'provider_started';
        activeAttempt.providerCallClaimed = true;
        activeAttempt.manifestHash = started.manifestHash;
      } catch (error) {
        if (activeAttempt.status === 'queued') {
          await failAttempt(activeAttempt, error.code);
        }
        throw error;
      }
    };
    const onProviderAttemptFailure = async ({ attemptNumber, error }) => {
      const attempt = attemptsByNumber.get(attemptNumber);
      if (!attempt?.providerCallClaimed || attempt.status !== 'provider_started') return;
      await failAttempt(attempt, error?.code);
    };

    const data = await generateTextRequest({
      type: 'lesson-plan',
      prompt,
      onProviderAttemptStart,
      onProviderAttemptFailure,
    });
    if (typeof data !== 'string') {
      const error = new Error('AI trả về giáo án không đúng định dạng.');
      error.statusCode = 502;
      throw error;
    }
    if (!activeAttempt?.providerCallClaimed || activeAttempt.status !== 'provider_started') {
      const error = new Error('Không xác định được attempt đã tạo kết quả giáo án.');
      error.statusCode = 409;
      throw error;
    }
    const outputPayload = { text: data };
    const outputHash = hashContent(outputPayload);
    const itemId = stableUuid('lesson-plan-output-item', `${activeAttempt.id}:lesson-plan`);
    const completed = await provenanceService.completeGenerationAttempt({
      actorUserId: req.auth.userId,
      runId: run.id,
      attemptId: activeAttempt.id,
      responseMetadata: {},
      outputs: [{
        outputKey: 'lesson-plan',
        itemId,
        itemType: 'document',
        itemKey: 'lesson-plan',
        operationKey: `${activeAttempt.id}:lesson-plan`,
        artifactId: runArtifact.artifact.id,
        contentHash: outputHash,
        contentSnapshot: {
          format: 'lesson-plan-text-v1',
          outputKey: 'lesson-plan',
          contentHash: outputHash,
          resourceId: libraryResource?.resourceId ?? null,
          resourceVersionId: libraryResource?.versionId ?? null,
        },
        outputPayload,
      }],
    });
    activeAttempt.status = 'succeeded';
    const output = completed.outputs.find((candidate) => candidate.output_key === 'lesson-plan');
    if (!output) {
      const error = new Error('Không thể xác nhận kết quả giáo án đã được lưu.');
      error.statusCode = 500;
      throw error;
    }
    return res.json({
      success: true,
      data,
      generation: {
        runId: run.id,
        attemptId: activeAttempt.id,
        manifestHash: activeAttempt.manifestHash,
        outputs: [{
          outputId: output.id,
          outputKey: output.output_key,
          itemId: output.item_id,
          revisionId: output.revision_id,
        }],
      },
    });
  } catch (error) {
    if (activeAttempt?.providerCallClaimed
       && ['provider_started', 'queued'].includes(activeAttempt.status)) {
      await provenanceService.failGenerationAttempt({
        actorUserId: req.auth?.userId,
        runId: activeRunId,
        attemptId: activeAttempt.id,
        errorCode: 'LESSON_PLAN_PROVENANCE_PERSISTENCE_FAILED',
      });
      activeAttempt.status = 'failed';
    }
    return sendError(res, error, 'Không thể tạo giáo án.');
  }
}

async function generateAI(req, res, {
  generateTextRequest = generateText,
  generateGroundedTextRequest = generateGroundedText,
  getResourceAiContent = schoolService.getClassLearningResourceAiContent,
  provenanceService = contentProvenance,
} = {}) {
  const { type, prompt } = req.body || {};

  if (typeof prompt !== 'string' || !prompt.trim()) {
    return res.status(400).json({ success: false, message: 'Prompt không được để trống.' });
  }

  try {
    const libraryResource = await getLibraryResourceContext(
      req.body,
      req.auth,
      getResourceAiContent,
    );
    if (libraryResource  && type !== 'lesson-document'  && type !== 'lesson-document-nodes') {
      const error = new Error('Nguồn thư viện không được hỗ trợ cho loại xử lý AI này.');
      error.statusCode = 400;
      throw error;
    }
    if (type === 'lesson-document' || type === 'lesson-document-nodes') {
      if (req.auth?.role !== 'lecturer') {
        const error = new Error('Chỉ giáo viên được xử lý tài liệu bài giảng bằng AI.');
        error.statusCode = 403;
        throw error;
      }
      if (libraryResource) {
        const verifiedSelection = getVerifiedLibraryEditorSelection(
          type,
          req.body.sourceSelection,
          libraryResource.content,
        );
        const data = await generateTextRequest({
          type,
          prompt: `${verifiedSelection.instructions}\n\n${verifiedSelection.input}`,
        });
        return res.json({ success: true, data });
      }
      if (req.body.sourceRights
         && !canProcessLearningResourceWithAi(req.body.sourceRights)) {
        const error = new Error('Hãy khai báo căn cứ quyền sử dụng và bật xử lý AI trước khi gửi nội dung.');
        error.statusCode = 403;
        throw error;
      }
    }
    const normalizedPrompt = prompt.trim();
    if (type === 'lesson-material'  && req.auth?.userId) {
      const result = await generateProvenanceTrackedOutput({
        req,
        provenanceService,
        endpoint: 'generic',
        policyVersion: 'lesson-material-v1',
        type,
        prompt: normalizedPrompt,
        providerPrompt: normalizedPrompt,
        outputKey: 'lesson-material',
        outputFormat: 'lesson-material-text-v1',
        generateRequest: ({ onProviderAttemptStart, onProviderAttemptFailure }) => (
          generateGroundedTextRequest({
            type,
            prompt: normalizedPrompt,
            onProviderAttemptStart,
            onProviderAttemptFailure,
          })
        ),
        normalizeGeneratedResult: (result) => {
          const sources = Array.isArray(result?.sources)
            ? result.sources.map((source) => ({
              title: source.title,
              url: source.url,
              sourceType: 'web',
              ...(typeof source.citation === 'string' ? { citation: source.citation } : {}),
            }))
            : [];
          return {
            data: result?.text,
            sources,
            sourceStatus: sources.length ? 'grounded' : 'no_grounded_sources',
            searchQueries: Array.isArray(result?.searchQueries) ? result.searchQueries : [],
          };
        },
      });
      return res.json({
        success: true,
        data: result.data,
        sources: result.sources,
        sourceStatus: result.sourceStatus,
        generation: result.generation,
      });
    }
    const data = await generateTextRequest({ type, prompt: normalizedPrompt });
    return res.json({ success: true, data });
  } catch (error) {
    console.error('AI generation failed:', error);
    return sendError(res, error, 'Không thể tạo nội dung AI.');
  }
}

function sendError(res, error, fallback) {
  console.error('AI request failed:', error);
  return res.status(error.statusCode || error.status || 500).json({
    success: false,
    message: error.message || fallback,
    ...(typeof error.code === 'string' ? { code: error.code } : {}),
  });
}

module.exports = {
  testAI,
  chatAI,
  listAIConversations,
  getAIConversation,
  getAIConversationImage,
  deleteAIConversation,
  importLegacyAIConversations,
  formatStudentAnswer,
  generateQuestions,
  generateSlides,
  generateLessonPlan,
  generateAI,
};
