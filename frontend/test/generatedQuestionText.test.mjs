import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  containsUndefinedPlaceholder,
  normalizeGeneratedQuestionText,
} from '../src/utils/generatedQuestionText.ts';

test('wraps bare LaTeX formulas in delimiters for KaTeX rendering', () => {
  const formula = String.raw`D = \mathbb{R} \setminus \left\{\frac{\pi}{3}+k\pi, k \in \mathbb{Z}\right\}`;
  assert.equal(normalizeGeneratedQuestionText(formula), `$${formula}$`);
  assert.equal(normalizeGeneratedQuestionText('$x^2 + 1$'), '$x^2 + 1$');
});

test('renders incomplete LaTeX array rows as a Markdown table', () => {
  const source = String.raw`Mẫu số liệu như sau:
\hline [0; 1)  & [1; 2)  & [2; 3) \\
\hline 5  & 12  & 15 \\
\hline \end{array}$$ Nhóm chứa mốt là:`;
  const result = normalizeGeneratedQuestionText(source);

  assert.match(result, /Mẫu số liệu như sau:/);
  assert.match(result, /\| \[0; 1\) \| \[1; 2\) \| \[2; 3\) \|/);
  assert.match(result, /\| 5 \| 12 \| 15 \|/);
  assert.match(result, /Nhóm chứa mốt là:/);
  assert.doesNotMatch(result, /\\hline|\\end\{array\}|\$\$/);
});

test('renders bare text-labeled data rows as a Markdown table', () => {
  const source = String.raw`\text{Thời gian (giờ)} [0; 5) [5; 10) [10; 15) [15; 20)
\text{Số học sinh} 8 16 12 4`;
  const result = normalizeGeneratedQuestionText(source);

  assert.match(result, /\| Thời gian \(giờ\) \| \[0; 5\) \| \[5; 10\) \| \[10; 15\) \| \[15; 20\) \|/);
  assert.match(result, /\| Số học sinh \| 8 \| 16 \| 12 \| 4 \|/);
});

test('renders space-separated interval data as a Markdown table', () => {
  const source = `**Khoảng chiều cao (cm)** [10; 20) [20; 30) [30; 40)
Số cây 4 10 6`;
  const result = normalizeGeneratedQuestionText(source);

  assert.match(result, /\| \*\*Khoảng chiều cao \(cm\)\*\* \| \[10; 20\) \| \[20; 30\) \| \[30; 40\) \|/);
  assert.match(result, /\| Số cây \| 4 \| 10 \| 6 \|/);
});

test('wraps bare not-equal relations without disturbing existing inline math', () => {
  const result = normalizeGeneratedQuestionText(String.raw`Cho hàm số, khi x \ne 2 thì f(x) liên tục.
Trung vị là $M_e$; trung bình là \bar{x}.`);

  assert.match(result, /khi \$x \\ne 2\$ thì/);
  assert.match(result, /Trung vị là \$M_e\$; trung bình là \$\\bar\{x\}\$\./);
});

test('detects an undefined placeholder in generated text', () => {
  assert.equal(containsUndefinedPlaceholder('Cho mẫu số liệu:\nundefined'), true);
  assert.equal(containsUndefinedPlaceholder('Giải phương trình lượng giác.'), false);
});
