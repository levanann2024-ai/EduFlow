import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGradebookSpreadsheet } from '../src/utils/gradebookSpreadsheet.ts';

test('parses Vietnamese grade headers, decimal commas, and skips blank rows', () => {
  const result = parseGradebookSpreadsheet([
    ['Mã học sinh', 'Họ và tên', 'CC 1', 'CC 2', 'Giữa kỳ', 'Cuối kỳ'],
    ['HS001', 'Nguyễn An', 8, '7,5', 9, null],
    [null, null, null, null, null, null],
  ]);

  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.records, [{
    rowNumber: 2,
    studentNumber: 'HS001',
    fullName: 'Nguyễn An',
    scores: [8, 7.5, null, null, 9, null],
  }]);
});

test('accepts the visible student-number label and common score-header aliases', () => {
  const result = parseGradebookSpreadsheet([
    ['Mã HS', 'Họ và tên', 'TX1', 'TX2', 'TX3', 'TX4', 'GK', 'CK'],
    ['910001', 'Lê Văn An', 8, 8.5, 9, 9.5, 8, 9],
  ]);

  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.records[0], {
    rowNumber: 2,
    studentNumber: '910001',
    fullName: 'Lê Văn An',
    scores: [8, 8.5, 9, 9.5, 8, 9],
  });
});

test('reports out-of-range scores and repeated students so the caller can reject the import', () => {
  const result = parseGradebookSpreadsheet([
    ['Họ và tên', 'Điểm thường xuyên 1'],
    ['Nguyễn An', 11],
    ['Nguyễn An', 8],
  ]);

  assert.equal(result.records.length, 1);
  assert.match(result.errors[0], /Dòng 2: điểm CC 1/);
  assert.match(result.errors[1], /Dòng 3: học sinh bị lặp/);
});

test('requires a student identifier and at least one recognized grade column', () => {
  const result = parseGradebookSpreadsheet([
    ['Tên lớp', 'Điểm'],
    ['11A2', 8],
  ]);

  assert.deepEqual(result.records, []);
  assert.match(result.errors[0], /Không tìm thấy hàng tiêu đề/);
});
