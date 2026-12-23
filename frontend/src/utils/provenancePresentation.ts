const STATUS_LABELS: Record<string, string> = {
  unknown_legacy: 'Nội dung cũ chưa xác định được nguồn gốc',
  unverified: 'Thông tin nguồn chưa được xác minh',
  traced: 'Có dấu vết truy xuất nguồn',
  review_required: 'Cần giáo viên xem xét lại',
};

const DISPLAYABLE_METADATA_KEYS = new Set([
  'author',
  'chapter',
  'difficulty',
  'format',
  'grade',
  'language',
  'lesson',
  'points',
  'questioncount',
  'questiontype',
  'sectioncount',
  'sourcetype',
]);

const CHANGE_KIND_LABELS: Record<string, string> = {
  ai_generated: 'AI tạo nội dung ban đầu',
  ai_edited: 'AI hỗ trợ chỉnh sửa',
  copied: 'Sao chép từ nguồn',
  user_edited: 'Giáo viên chỉnh sửa',
  unknown_legacy: 'Bản cũ, chưa rõ lịch sử',
  migration_baseline: 'Bản ghi nhận ban đầu',
  created: 'Tệp được thêm',
  updated: 'Cập nhật tài liệu',
  file_replaced: 'Tệp được thay thế',
  metadata_updated: 'Thông tin tệp được cập nhật',
  system_generated: 'Hệ thống tạo tự động',
};

const SOURCE_KIND_LABELS: Record<string, string> = {
  library_resource: 'Học liệu trong thư viện',
  derived_revision: 'Tài liệu liên quan',
  user_composed_claim: 'Nguồn do giáo viên khai báo',
  external_url_claim: 'Nguồn bên ngoài',
  google_search_grounding: 'Nguồn web',
};

const RESOURCE_SOURCE_TYPE_LABELS: Record<string, string> = {
  unknown: 'Chưa xác định',
  self_authored: 'Giáo viên tự biên soạn',
  open_license: 'Giấy phép mở',
  licensed: 'Được cấp phép sử dụng',
  third_party_basis: 'Tài liệu bên thứ ba có căn cứ sử dụng',
  external_link: 'Liên kết ngoài',
};

export function provenanceSourcesEmptyLabel(manifestHash: string | null | undefined) {
  const hasCompleteInputManifest = typeof manifestHash === 'string'  && /^[a-f0-9]{64}$/.test(manifestHash);
  return hasCompleteInputManifest
    ? 'Không sử dụng tài liệu tham chiếu'
    : 'Chưa ghi nhận thông tin tài liệu đầu vào';
}

export function provenanceSourceKindLabel(sourceKind: string) {
  return SOURCE_KIND_LABELS[sourceKind] ?? 'Nguồn tài liệu';
}

export function provenanceResourceSourceTypeLabel(sourceType: string | null | undefined) {
  if (!sourceType) return null;
  return RESOURCE_SOURCE_TYPE_LABELS[sourceType] ?? 'Loại nguồn khác';
}

export function provenanceStatusLabel(status: string | null | undefined) {
  if (!status) return 'Chưa có dữ liệu trạng thái';
  return STATUS_LABELS[status] ?? 'Trạng thái chưa xác định';
}

export function provenanceChangeKindLabel(changeKind: string | null | undefined) {
  if (!changeKind) return 'Chưa có thông tin thay đổi';
  return CHANGE_KIND_LABELS[changeKind] ?? 'Đã cập nhật nội dung';
}

export function provenanceOriginLabel(hasGeneration: boolean, initialChangeKind: string | null | undefined) {
  if (hasGeneration) return 'AI hỗ trợ tạo';
  if (initialChangeKind === 'user_edited') return 'Giáo viên tự soạn';
  if (initialChangeKind === 'copied') return 'Sao chép từ nguồn';
  return 'Chưa xác định';
}

export function provenanceTimelineLabel(
  changeKind: string,
  revisionNo: number,
  hasGeneration: boolean,
) {
  if (changeKind === 'user_edited') {
    return !hasGeneration  && revisionNo === 1
      ? 'Giáo viên tự soạn nội dung ban đầu'
      : 'Giáo viên chỉnh sửa';
  }
  if (changeKind === 'copied') {
    return hasGeneration ? 'Lưu nội dung AI vào bản nháp' : 'Sao chép nội dung từ nguồn';
  }
  return provenanceChangeKindLabel(changeKind);
}

export function displayableProvenanceMetadata(metadata: Record<string, unknown> | undefined) {
  if (!metadata) return [];
  return Object.entries(metadata).filter(([key, value]) => (
    DISPLAYABLE_METADATA_KEYS.has(key.toLowerCase())
     && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
  ));
}

export function safeProvenanceSourceUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

export function provenanceSourceHost(value: string | null | undefined) {
  const safeUrl = safeProvenanceSourceUrl(value);
  if (!safeUrl) return null;
  return new URL(safeUrl).hostname.replace(/^www\./i, '');
}

export function formatProvenanceDate(value: string | null | undefined) {
  if (!value) return 'Không có thông tin thời gian';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Không có thông tin thời gian'
    : new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}
