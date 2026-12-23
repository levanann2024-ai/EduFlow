const SOURCE_TYPES = new Set([
  'unknown',
  'self_authored',
  'open_license',
  'licensed',
  'third_party_basis',
  'external_link',
]);
const COPYRIGHT_STATUSES = new Set(['unknown', 'teacher_declared']);
const ACCESS_SCOPES = new Set(['personal', 'class']);
const AI_ELIGIBLE_SOURCE_TYPES = new Set([
  'self_authored',
  'open_license',
  'licensed',
  'third_party_basis',
]);

function rightsError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  error.status = 400;
  error.code = 'SCHOOL_INVALID_RESOURCE_RIGHTS';
  return error;
}

function normalizeLearningResourceRights(input = {}) {
  const aiProcessingAllowed = input.aiProcessingAllowed === 'true'
    ? true
    : input.aiProcessingAllowed === 'false'
      ? false
      : input.aiProcessingAllowed;
  const rights = {
    source_type: input.sourceType ?? 'unknown',
    author: input.author ?? '',
    source_url: input.sourceUrl ?? '',
    license_type: input.licenseType ?? '',
    copyright_status: input.copyrightStatus ?? 'unknown',
    access_scope: input.accessScope === undefined ? 'class' : input.accessScope,
    ai_processing_allowed: aiProcessingAllowed ?? false,
    rights_notes: input.rightsNotes ?? '',
  };

  if (!SOURCE_TYPES.has(rights.source_type)
    || !COPYRIGHT_STATUSES.has(rights.copyright_status)
    || !ACCESS_SCOPES.has(rights.access_scope)
    || typeof rights.ai_processing_allowed !== 'boolean'
    || ['author', 'source_url', 'license_type', 'rights_notes'].some((field) => (
      typeof rights[field] !== 'string'
    ))
    || rights.author.length > 200
    || rights.source_url.length > 2048
    || rights.license_type.length > 160
    || rights.rights_notes.length > 1000) {
    throw rightsError('Thông tin nguồn gốc hoặc quyền sử dụng tài liệu không hợp lệ.');
  }

  if (rights.source_url.trim()) {
    let sourceUrl;
    try {
      sourceUrl = new URL(rights.source_url.trim());
    } catch {
      throw rightsError('Đường dẫn nguồn phải là URL http:// hoặc https:// hợp lệ.');
    }
    if (!['http:', 'https:'].includes(sourceUrl.protocol)) {
      throw rightsError('Đường dẫn nguồn phải là URL http:// hoặc https:// hợp lệ.');
    }
    rights.source_url = sourceUrl.toString();
  }

  if (rights.ai_processing_allowed
     && (rights.copyright_status !== 'teacher_declared'
      || !AI_ELIGIBLE_SOURCE_TYPES.has(rights.source_type)
      || (rights.source_type !== 'self_authored'
         && (!rights.license_type.trim() || (!rights.source_url.trim()  && !rights.rights_notes.trim()))))) {
    throw rightsError('Chỉ bật xử lý AI khi đã khai báo căn cứ quyền sử dụng phù hợp.');
  }

  return {
    ...rights,
    author: rights.author.trim(),
    license_type: rights.license_type.trim(),
    rights_notes: rights.rights_notes.trim(),
  };
}

function canProcessLearningResourceWithAi(resource) {
  if (!resource) return false;
  try {
    const rights = normalizeLearningResourceRights({
      sourceType: resource.source_type ?? resource.sourceType,
      author: resource.author,
      sourceUrl: resource.source_url ?? resource.sourceUrl,
      licenseType: resource.license_type ?? resource.licenseType,
      copyrightStatus: resource.copyright_status ?? resource.copyrightStatus,
      accessScope: resource.access_scope ?? resource.accessScope,
      aiProcessingAllowed: resource.ai_processing_allowed ?? resource.aiProcessingAllowed,
      rightsNotes: resource.rights_notes ?? resource.rightsNotes,
    });
    return rights.ai_processing_allowed;
  } catch {
    return false;
  }
}

module.exports = {
  canProcessLearningResourceWithAi,
  normalizeLearningResourceRights,
};
