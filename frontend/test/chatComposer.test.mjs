import assert from 'node:assert/strict';
import test from 'node:test';
import { serializeComposerParts } from '../src/utils/chatComposer.ts';

test('composer serialization preserves prose around multiple language-specific code blocks', () => {
  const content = serializeComposerParts([
    { id: 'text-1', type: 'text', value: 'Giải thích đoạn này:' },
    { id: 'code-1', type: 'code', language: 'python', value: 'print(1 + 1)' },
    { id: 'text-2', type: 'text', value: 'Và truy vấn sau:' },
    { id: 'code-2', type: 'code', language: 'mysql', value: 'SELECT 1;' },
    { id: 'text-3', type: 'text', value: 'So sánh hai kết quả.' },
  ]);

  assert.equal(
    content,
    'Giải thích đoạn này:\n```python\nprint(1 + 1)\n```\nVà truy vấn sau:\n```mysql\nSELECT 1;\n```\nSo sánh hai kết quả.',
  );
});

test('composer serialization omits empty code blocks but keeps surrounding prose', () => {
  const content = serializeComposerParts([
    { id: 'text-1', type: 'text', value: 'Trước code' },
    { id: 'code-1', type: 'code', language: 'html', value: '' },
    { id: 'text-2', type: 'text', value: 'Sau code' },
  ]);

  assert.equal(content, 'Trước code\nSau code');
});
