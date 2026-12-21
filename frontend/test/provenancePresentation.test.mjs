import assert from 'node:assert/strict';
import test from 'node:test';
import {
  displayableProvenanceMetadata,
  formatProvenanceDate,
  provenanceChangeKindLabel,
  provenanceOriginLabel,
  provenanceSourceHost,
  provenanceResourceSourceTypeLabel,
  provenanceSourceKindLabel,
  provenanceSourcesEmptyLabel,
  provenanceStatusLabel,
  safeProvenanceSourceUrl,
  provenanceTimelineLabel,
} from '../src/utils/provenancePresentation.ts';

test('provenance statuses remain distinct and accurately described', () => {
  assert.equal(provenanceStatusLabel('unknown_legacy'), 'Nội dung cũ chưa xác định được nguồn gốc');
  assert.equal(provenanceStatusLabel('unverified'), 'Thông tin nguồn chưa được xác minh');
  assert.equal(provenanceStatusLabel('traced'), 'Có dấu vết truy xuất nguồn');
  assert.equal(provenanceStatusLabel('review_required'), 'Cần giáo viên xem xét lại');
  assert.equal(provenanceStatusLabel(null), 'Chưa có dữ liệu trạng thái');
  assert.equal(provenanceStatusLabel('future_internal_status'), 'Trạng thái chưa xác định');
});

test('revision changes distinguish AI generation from teacher edits', () => {
  assert.equal(provenanceChangeKindLabel('ai_generated'), 'AI tạo nội dung ban đầu');
  assert.equal(provenanceChangeKindLabel('user_edited'), 'Giáo viên chỉnh sửa');
  assert.equal(provenanceChangeKindLabel('migration_baseline'), 'Bản ghi nhận ban đầu');
  assert.equal(provenanceChangeKindLabel('file_replaced'), 'Tệp được thay thế');
  assert.equal(provenanceChangeKindLabel('future_internal_event'), 'Đã cập nhật nội dung');
});

test('origin and timeline labels use only saved generation evidence', () => {
  assert.equal(provenanceOriginLabel(true, 'user_edited'), 'AI hỗ trợ tạo');
  assert.equal(provenanceOriginLabel(false, 'user_edited'), 'Giáo viên tự soạn');
  assert.equal(provenanceOriginLabel(false, 'unknown_legacy'), 'Chưa xác định');
  assert.equal(provenanceTimelineLabel('user_edited', 1, false), 'Giáo viên tự soạn nội dung ban đầu');
  assert.equal(provenanceTimelineLabel('user_edited', 2, true), 'Giáo viên chỉnh sửa');
  assert.equal(provenanceTimelineLabel('copied', 1, true), 'Lưu nội dung AI vào bản nháp');
});

test('metadata display only includes selected scalar fields', () => {
  assert.deepEqual(displayableProvenanceMetadata({
    grade: 'Khối 8',
    sectionCount: 3,
    prompt: 'private prompt',
    outputPayload: { secret: true },
    segments: ['not displayed'],
  }), [
    ['grade', 'Khối 8'],
    ['sectionCount', 3],
  ]);
});

test('source links only allow HTTP and HTTPS URLs', () => {
  assert.equal(safeProvenanceSourceUrl('https://example.edu/resource'), 'https://example.edu/resource');
  assert.equal(safeProvenanceSourceUrl('javascript:alert(1)'), null);
  assert.equal(safeProvenanceSourceUrl('not a URL'), null);
});

test('source links display a short host label', () => {
  assert.equal(provenanceSourceHost('https://www.vietjack.com/bai-tap?ref=1'), 'vietjack.com');
  assert.equal(provenanceSourceHost('javascript:alert(1)'), null);
});

test('empty source state distinguishes a complete generation manifest from missing input history', () => {
  assert.equal(provenanceSourcesEmptyLabel('a'.repeat(64)), 'Không sử dụng tài liệu tham chiếu');
  assert.equal(provenanceSourcesEmptyLabel(''), 'Chưa ghi nhận thông tin tài liệu đầu vào');
  assert.equal(provenanceSourcesEmptyLabel(undefined), 'Chưa ghi nhận thông tin tài liệu đầu vào');
});

test('source labels describe source category and declared learning-resource origin', () => {
  assert.equal(provenanceSourceKindLabel('library_resource'), 'Học liệu trong thư viện');
  assert.equal(provenanceSourceKindLabel('external_url_claim'), 'Nguồn bên ngoài');
  assert.equal(provenanceSourceKindLabel('google_search_grounding'), 'Nguồn web');
  assert.equal(provenanceResourceSourceTypeLabel('open_license'), 'Giấy phép mở');
  assert.equal(provenanceResourceSourceTypeLabel('unknown'), 'Chưa xác định');
  assert.equal(provenanceResourceSourceTypeLabel(null), null);
});

test('invalid timestamps do not leak malformed values into the UI', () => {
  assert.equal(formatProvenanceDate('not-a-date'), 'Không có thông tin thời gian');
});
