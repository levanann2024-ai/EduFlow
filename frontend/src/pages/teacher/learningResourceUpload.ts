import type {
  TextbookMetadataConfirmation,
  TextbookMetadataEvidence,
  TextbookMetadataField,
  TextbookMetadataFields,
  TextbookMetadataPreview,
  TextbookMetadataStatus,
  TextbookMetadataSubmission,
} from '@/types/textbookMetadata';

export const supportedLearningResourceFileExtensions = [
  'pdf',
  'ppt',
  'pptx',
  'doc',
  'docx',
  'xlsx',
  'xls',
  'mp4',
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
] as const;

export const learningResourceFileAccept = supportedLearningResourceFileExtensions
  .map((extension) => `.${extension}`)
  .join(',');

export type UploadLearningResourceType = 'lesson' | 'document' | 'video' | 'image' | 'custom';

export const learningMaterialCategories = [
  { value: 'textbook', label: 'Sách giáo khoa' },
  { value: 'lesson', label: 'Bài giảng / Tài liệu ôn tập' },
] as const;

export type LearningMaterialCategory = typeof learningMaterialCategories[number]['value'];

export type TextbookMetadataDraft = TextbookMetadataSubmission  & {
  evidence: TextbookMetadataFields;
  pdfInfo: TextbookMetadataPreview['pdfInfo'] | null;
  pageCount: number | null;
  ocrPages: number[];
  extractorVersion: string | null;
};

const emptyEvidence = (): TextbookMetadataEvidence => ({
  extractedValue: null,
  finalValue: '',
  source: 'none',
  method: 'not_found',
  page: null,
  status: 'unverified',
  extractedAt: null,
  extractorVersion: '',
  finalSource: null,
  confirmed: false,
});

function emptyTextbookConfirmation(): TextbookMetadataConfirmation {
  return {
    series: false,
    subject: false,
    grade: false,
    volume: false,
    title: false,
    author: false,
    publisher: false,
  };
}

export function createEmptyTextbookMetadataDraft(): TextbookMetadataDraft {
  return {
    series: '',
    subject: '',
    grade: '',
    volume: '',
    title: '',
    author: '',
    publisher: '',
    confirmedFields: emptyTextbookConfirmation(),
    evidence: {
      series: emptyEvidence(),
      subject: emptyEvidence(),
      grade: emptyEvidence(),
      volume: emptyEvidence(),
      title: emptyEvidence(),
      author: emptyEvidence(),
      publisher: emptyEvidence(),
    },
    pdfInfo: null,
    pageCount: null,
    ocrPages: [],
    extractorVersion: null,
  };
}

export function createTextbookMetadataDraftFromPreview(preview: TextbookMetadataPreview): TextbookMetadataDraft {
  return {
    series: preview.fields.series.finalValue,
    subject: preview.fields.subject.finalValue,
    grade: preview.fields.grade.finalValue,
    volume: preview.fields.volume.finalValue,
    title: preview.fields.title.finalValue,
    author: preview.fields.author.finalValue,
    publisher: preview.fields.publisher.finalValue,
    confirmedFields: emptyTextbookConfirmation(),
    evidence: preview.fields,
    pdfInfo: preview.pdfInfo,
    pageCount: preview.pageCount,
    ocrPages: preview.ocrPages,
    extractorVersion: preview.extractorVersion,
  };
}

export function updateTextbookMetadataField<K extends TextbookMetadataField>(
  draft: TextbookMetadataDraft,
  field: K,
  value: string,
): TextbookMetadataDraft {
  const previousEvidence = draft.evidence[field];
  const edited = value.trim() !== (previousEvidence.extractedValue ?? '');
  const status: TextbookMetadataStatus = edited
    ? 'teacher_edited'
    : previousEvidence.source === 'none' ? 'unverified' : 'system_found';
  return {
    ...draft,
    [field]: value,
    confirmedFields: { ...draft.confirmedFields, [field]: false },
    evidence: {
      ...draft.evidence,
      [field]: {
        ...previousEvidence,
        finalValue: value,
        status,
        finalSource: edited ? 'teacher' : previousEvidence.source === 'none' ? null : 'system',
        confirmed: false,
      },
    },
  };
}

export function setTextbookMetadataFieldConfirmed(
  draft: TextbookMetadataDraft,
  field: TextbookMetadataField,
  confirmed: boolean,
): TextbookMetadataDraft {
  const evidence = draft.evidence[field];
  const value = draft[field].trim();
  const edited = value !== (evidence.extractedValue ?? '');
  const status: TextbookMetadataStatus = confirmed
    ? edited ? 'teacher_edited' : 'teacher_confirmed'
    : edited ? 'teacher_edited' : evidence.source === 'none' ? 'unverified' : 'system_found';
  return {
    ...draft,
    confirmedFields: { ...draft.confirmedFields, [field]: confirmed },
    evidence: {
      ...draft.evidence,
      [field]: {
        ...evidence,
        finalValue: draft[field],
        status,
        finalSource: edited ? 'teacher' : confirmed ? 'teacher_confirmation' : evidence.source === 'none' ? null : 'system',
        confirmed,
      },
    },
  };
}

export function isTextbookMetadataFieldVerified(
  draft: Pick<TextbookMetadataDraft, 'confirmedFields' | 'evidence'>,
  field: TextbookMetadataField,
) {
  return draft.confirmedFields[field] || draft.evidence[field].confirmed;
}

export function getUnconfirmedTextbookMetadataFields(draft: TextbookMetadataDraft) {
  return (['author', 'publisher'] as const).filter((field) => (
    draft[field].trim()  && !isTextbookMetadataFieldVerified(draft, field)
  ));
}

export function describeTextbookMetadataEvidence(evidence: TextbookMetadataEvidence) {
  const sourceLabels: Record<TextbookMetadataEvidence['source'], string> = {
    pdf_metadata: 'Siêu dữ liệu PDF',
    pdf_text: 'Văn bản trong PDF',
    ocr: 'OCR chọn lọc',
    teacher: 'Giáo viên nhập',
    none: '',
  };
  const methodLabels: Record<string, string> = {
    document_info_title: 'Siêu dữ liệu tiêu đề',
    document_info_author_hint: 'Gợi ý tác giả từ siêu dữ liệu',
    label_match: 'Khớp nhãn trường',
    selective_page_ocr: 'OCR trang được chọn',
    text_layer: 'Lớp văn bản PDF',
  };
  const statusLabels: Record<TextbookMetadataEvidence['status'], string> = {
    system_found: evidence.confirmed
      ? 'Hệ thống đã trích xuất; giáo viên đã xác minh'
      : 'Hệ thống đã trích xuất; chưa xác minh',
    teacher_edited: evidence.confirmed
      ? 'Giáo viên đã chỉnh sửa và xác minh'
      : 'Giáo viên đã chỉnh sửa',
    teacher_confirmed: 'Giáo viên đã xác minh',
    unverified: 'Chưa xác minh',
  };
  const details = [
    evidence.source !== 'none' ? `Nguồn: ${sourceLabels[evidence.source]}` : 'Chưa có bằng chứng trích xuất',
    evidence.method !== 'not_found'
      ? `Phương pháp: ${methodLabels[evidence.method] ?? evidence.method}`
      : null,
    evidence.page !== null ? `Trang ${evidence.page}` : null,
    evidence.extractedValue !== null
      ? `Giá trị trích xuất: ${evidence.extractedValue}`
      : 'Chưa tìm thấy giá trị trích xuất',
    evidence.finalSource === 'teacher' ? 'Giá trị cuối do giáo viên nhập hoặc chỉnh sửa' : null,
    evidence.finalSource === 'teacher_confirmation' ? 'Giáo viên xác nhận giá trị trích xuất' : null,
    `Trạng thái: ${statusLabels[evidence.status]}`,
  ];
  return details.filter(Boolean).join(' · ');
}

export function textbookVolumeSelection(value: string): '' | '1' | '2' {
  const normalized = value.trim().toLocaleLowerCase('vi').replace(/^tập\s*/u, '');
  if (normalized === '1' || normalized === 'một' || normalized === 'mot') return '1';
  if (normalized === '2' || normalized === 'hai') return '2';
  return '';
}

export function createTextbookMetadataSubmission(draft: TextbookMetadataDraft): TextbookMetadataSubmission {
  return {
    series: draft.series,
    subject: draft.subject,
    grade: draft.grade,
    volume: draft.volume,
    title: draft.title,
    author: draft.author,
    publisher: draft.publisher,
    confirmedFields: { ...draft.confirmedFields },
  };
}

export function shouldShowLearningResourceChapterSection(category: LearningMaterialCategory) {
  return category !== 'textbook';
}

export function toggleLearningResourceRecipient(selectedIds: string[], classId: string) {
  return selectedIds.includes(classId)
    ? selectedIds.filter((id) => id !== classId)
    : [...selectedIds, classId];
}

export function hasLearningResourceRecipients(selectedIds: string[]) {
  return selectedIds.length > 0  && selectedIds.every((id) => Boolean(id.trim()));
}

const extensionTypes: Record<typeof supportedLearningResourceFileExtensions[number], UploadLearningResourceType> = {
  pdf: 'document',
  ppt: 'document',
  pptx: 'document',
  doc: 'document',
  docx: 'document',
  xlsx: 'custom',
  xls: 'custom',
  mp4: 'video',
  jpg: 'image',
  jpeg: 'image',
  png: 'image',
  gif: 'image',
  webp: 'image',
};

const mimeTypes: Record<string, UploadLearningResourceType> = {
  'application/pdf': 'document',
  'application/msword': 'document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
  'application/vnd.ms-powerpoint': 'document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'document',
  'application/vnd.ms-excel': 'custom',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'custom',
  'video/mp4': 'video',
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/gif': 'image',
  'image/webp': 'image',
};

export function isSupportedLearningResourceFile(fileName: string) {
  const extension = fileName.split('.').pop()?.toLowerCase() ?? '';
  return Object.prototype.hasOwnProperty.call(extensionTypes, extension);
}

export function classifyLearningResourceFile(file: Pick<File, 'name' | 'type'>): UploadLearningResourceType {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  const extensionType = extensionTypes[extension as keyof typeof extensionTypes];
  if (!extensionType) return 'custom';

  const mimeType = file.type.split(';', 1)[0].trim().toLowerCase();
  const mimeTypeClass = mimeTypes[mimeType];
  if (mimeTypeClass  && mimeTypeClass !== extensionType) return 'custom';
  return extensionType;
}

export function defaultLearningResourceTitle(resourceType: UploadLearningResourceType) {
  if (resourceType === 'lesson') return 'Bài giảng';
  if (resourceType === 'video') return 'Video';
  if (resourceType === 'image') return 'Ảnh';
  return 'Tài liệu';
}
