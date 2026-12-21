import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyLearningResourceFile,
  describeTextbookMetadataEvidence,
  createTextbookMetadataDraftFromPreview,
  createEmptyTextbookMetadataDraft,
  createTextbookMetadataSubmission,
  defaultLearningResourceTitle,
  getUnconfirmedTextbookMetadataFields,
  hasLearningResourceRecipients,
  isTextbookMetadataFieldVerified,
  isSupportedLearningResourceFile,
  learningMaterialCategories,
  shouldShowLearningResourceChapterSection,
  setTextbookMetadataFieldConfirmed,
  textbookVolumeSelection,
  toggleLearningResourceRecipient,
  updateTextbookMetadataField,
} from '../src/pages/teacher/learningResourceUpload.ts';
import { getTextbookSubjectOptions, textbookSeries } from '../src/pages/teacher/textbookOptions.ts';
import { isTextbookClassResource } from '../src/utils/classLearningResourceDisplay.ts';

const file = (name, type = '') => ({ name, type });

test('classifies supported learning resource files with MIME and extension checks', () => {
  assert.equal(classifyLearningResourceFile(file('text.pdf', 'application/pdf')), 'document');
  assert.equal(classifyLearningResourceFile(file('slides.PPTX')), 'document');
  assert.equal(classifyLearningResourceFile(file('movie.mp4', 'video/mp4')), 'video');
  assert.equal(classifyLearningResourceFile(file('photo.webp', 'image/webp')), 'image');
  assert.equal(classifyLearningResourceFile(file('photo.jpg', 'application/pdf')), 'custom');
  assert.equal(classifyLearningResourceFile(file('spreadsheet.xlsx')), 'custom');
});

test('keeps unsupported formats out of the accepted upload set', () => {
  assert.equal(isSupportedLearningResourceFile('document.pdf'), true);
  assert.equal(isSupportedLearningResourceFile('clip.mp4'), true);
  assert.equal(isSupportedLearningResourceFile('clip.mov'), false);
  assert.equal(isSupportedLearningResourceFile('audio.mp3'), false);
  assert.equal(classifyLearningResourceFile(file('unknown.bin')), 'custom');
});

test('uses child-resource names rather than the parent lesson title', () => {
  assert.equal(defaultLearningResourceTitle('lesson'), 'Bài giảng');
  assert.equal(defaultLearningResourceTitle('document'), 'Tài liệu');
  assert.equal(defaultLearningResourceTitle('video'), 'Video');
  assert.equal(defaultLearningResourceTitle('image'), 'Ảnh');
  assert.equal(defaultLearningResourceTitle('custom'), 'Tài liệu');
});

test('exposes textbook and combined lesson/review categories and hides textbook chapter details', () => {
  assert.deepEqual(learningMaterialCategories.map(({ label }) => label), [
    'Sách giáo khoa',
    'Bài giảng / Tài liệu ôn tập',
  ]);
  assert.equal(shouldShowLearningResourceChapterSection('textbook'), false);
  assert.equal(shouldShowLearningResourceChapterSection('lesson'), true);
});

test('includes assigned class subjects in the textbook metadata choices', () => {
  const subjects = getTextbookSubjectOptions(['Science', 'Toán', '  ']);
  assert.ok(subjects.includes('Science'));
  assert.equal(subjects.filter((subject) => subject === 'Toán').length, 1);
  assert.ok(subjects.includes('Khoa học'));
});

test('describes textbook field evidence and never invents a source', () => {
  const editedEvidence = {
    extractedValue: 'Khoa học',
    finalValue: 'Science',
    source: 'pdf_text',
    method: 'text_layer',
    page: 1,
    status: 'teacher_edited',
    extractedAt: null,
    extractorVersion: 'test',
    finalSource: 'teacher',
    confirmed: true,
  };
  const description = describeTextbookMetadataEvidence(editedEvidence);
  assert.match(description, /Nguồn: Văn bản trong PDF/u);
  assert.match(description, /Trang 1/u);
  assert.match(description, /Giá trị trích xuất: Khoa học/u);
  assert.match(description, /Giáo viên đã chỉnh sửa và xác minh/u);

  const noEvidence = describeTextbookMetadataEvidence({
    ...editedEvidence,
    extractedValue: null,
    source: 'none',
    method: 'not_found',
    page: null,
    status: 'unverified',
    finalSource: null,
    confirmed: false,
  });
  assert.doesNotMatch(noEvidence, /Nguồn:/u);
  assert.match(noEvidence, /Chưa có bằng chứng trích xuất/u);
  assert.match(noEvidence, /Chưa xác minh/u);
});

test('uses the two textbook volume choices and verifies only populated author/publisher fields', () => {
  assert.equal(textbookVolumeSelection('1'), '1');
  assert.equal(textbookVolumeSelection('Tập 2'), '2');
  assert.equal(textbookVolumeSelection('Tập Một'), '1');
  assert.equal(textbookVolumeSelection(''), '');
  assert.equal(textbookVolumeSelection('3'), '');

  let draft = createEmptyTextbookMetadataDraft();
  draft = updateTextbookMetadataField(draft, 'author', 'Tác giả');
  draft = updateTextbookMetadataField(draft, 'publisher', 'Nhà xuất bản');
  assert.deepEqual(getUnconfirmedTextbookMetadataFields(draft), ['author', 'publisher']);
  draft = setTextbookMetadataFieldConfirmed(draft, 'author', true);
  draft = setTextbookMetadataFieldConfirmed(draft, 'publisher', true);
  assert.deepEqual(getUnconfirmedTextbookMetadataFields(draft), []);
});

test('identifies textbook PDFs for standalone class-lesson navigation', () => {
  assert.equal(isTextbookClassResource({
    chapter: 'Sách giáo khoa',
    files: [{ mediaType: 'application/pdf' }],
  }), true);
  assert.equal(isTextbookClassResource({
    chapter: 'Chương 1',
    files: [{ mediaType: 'application/pdf' }],
  }), false);
  assert.equal(isTextbookClassResource({
    chapter: 'Sách giáo khoa',
    files: [{ mediaType: 'image/png' }],
  }), false);
});

test('keeps editable textbook metadata in an unverified state until the teacher changes extractable fields', () => {
  const initial = createEmptyTextbookMetadataDraft();
  assert.deepEqual(textbookSeries, [
    'Kết nối tri thức với cuộc sống',
    'Chân trời sáng tạo',
    'Cánh Diều',
  ]);
  assert.equal(initial.series, '');
  assert.equal(initial.subject, '');
  assert.equal(initial.grade, '');
  assert.equal(initial.volume, '');
  assert.equal(initial.evidence.title.status, 'unverified');
  assert.equal(isTextbookMetadataFieldVerified(initial, 'author'), false);

  const edited = updateTextbookMetadataField(initial, 'author', 'Giáo viên nhập');
  assert.equal(edited.author, 'Giáo viên nhập');
  assert.equal(edited.evidence.author.status, 'teacher_edited');
  assert.equal(initial.author, '');
  const verified = setTextbookMetadataFieldConfirmed(edited, 'author', true);
  assert.equal(isTextbookMetadataFieldVerified(verified, 'author'), true);
  assert.equal(isTextbookMetadataFieldVerified(edited, 'publisher'), false);
});

test('builds confirmed metadata submissions while preserving per-field extraction evidence', () => {
  const field = (value, page) => ({
    extractedValue: value,
    finalValue: value,
    source: 'pdf_text',
    method: 'label_match',
    page,
    status: 'system_found',
    extractedAt: '2026-01-01T00:00:00.000Z',
    extractorVersion: 'test',
    finalSource: 'system',
    confirmed: false,
  });
  const preview = {
    fields: {
      series: field('Kết nối tri thức với cuộc sống', 1),
      subject: field('Toán', 1),
      grade: field('6', 1),
      volume: field('', null),
      title: field('Toán 6', 1),
      author: field('Tác giả', 2),
      publisher: field('NXB', 2),
    },
    pdfInfo: {
      Title: null, Author: null, Creator: null, Producer: null,
      CreationDate: null, ModDate: null, Subject: null, Keywords: null,
    },
    pageCount: 12,
    ocrPages: [1],
    extractorVersion: 'test',
  };
  let draft = createTextbookMetadataDraftFromPreview(preview);
  assert.equal(draft.author, 'Tác giả');
  assert.equal(draft.evidence.author.page, 2);
  assert.equal(draft.confirmedFields.author, false);

  draft = updateTextbookMetadataField(draft, 'author', 'Giáo viên chỉnh sửa');
  assert.equal(draft.evidence.author.extractedValue, 'Tác giả');
  assert.equal(draft.evidence.author.status, 'teacher_edited');
  draft = setTextbookMetadataFieldConfirmed(draft, 'author', true);
  assert.equal(draft.confirmedFields.author, true);
  assert.equal(draft.evidence.author.finalSource, 'teacher');
  assert.equal(createTextbookMetadataSubmission(draft).author, 'Giáo viên chỉnh sửa');
});

test('allows toggling one or multiple recipient classes without requiring a personal scope', () => {
  assert.equal(hasLearningResourceRecipients([]), false);
  assert.equal(hasLearningResourceRecipients(['class-a']), true);
  assert.equal(hasLearningResourceRecipients(['class-a', '']), false);
  const firstClass = toggleLearningResourceRecipient([], 'class-a');
  assert.deepEqual(firstClass, ['class-a']);
  assert.deepEqual(toggleLearningResourceRecipient(firstClass, 'class-b'), ['class-a', 'class-b']);
  assert.deepEqual(toggleLearningResourceRecipient(['class-a', 'class-b'], 'class-a'), ['class-b']);
});
