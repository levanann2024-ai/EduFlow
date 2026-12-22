import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeClosingCodeFenceLineBreaks,
  transformMarkdownProseOutsideCodeFences,
} from '../src/utils/markdownCodeFences.ts';

test('math normalization leaves escaped delimiters and dollar signs inside fenced code untouched', () => {
  const message = [
    String.raw`Trước \(x^2\)`,
    '```php',
    String.raw`$price = \$cost;`,
    String.raw`$formula = \(x^2\);`,
    '```',
    String.raw`Sau \(y^2\)`,
  ].join('\n');
  const normalizeMath = (text) => text
    .replace(/\\\$/g, '$')
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, formula) => `$${formula}$`);

  assert.equal(
    transformMarkdownProseOutsideCodeFences(message, normalizeMath),
    [
      'Trước $x^2$',
      '```php',
      String.raw`$price = \$cost;`,
      String.raw`$formula = \(x^2\);`,
      '```',
      'Sau $y^2$',
    ].join('\n'),
  );
});

test('equation-like assignments inside Python fences remain plain code', () => {
  const message = '```py\nsum = 1\nprint(sum)\n```';
  const wrapAssignments = (text) => text.replace(
    /([A-Za-z])\s*=\s*(\d+)/g,
    (_, variable, value) => `\\(${variable} = ${value}\\)`,
  );

  assert.equal(
    transformMarkdownProseOutsideCodeFences(message, wrapAssignments),
    message,
  );
});

test('text following a closing fence is moved to a new line and treated as prose', () => {
  const message = '```py\nprint("$x$")\n``` output là gì';

  assert.equal(
    normalizeClosingCodeFenceLineBreaks(message),
    '```py\nprint("$x$")\n```\n output là gì',
  );
  assert.equal(
    transformMarkdownProseOutsideCodeFences(message, (text) => text.replace('output', 'OUTPUT')),
    '```py\nprint("$x$")\n``` OUTPUT là gì',
  );
});

test('an unclosed fence keeps its remaining content out of prose transformations', () => {
  const message = String.raw`Prose \(x^2\)` + '\n```python\n' + String.raw`const cost = \$value`;

  assert.equal(
    transformMarkdownProseOutsideCodeFences(message, (text) => text.replace(/\\\(/g, '$').replace(/\\\)/g, '$')),
    'Prose $x^2$\n```python\n' + String.raw`const cost = \$value`,
  );
});
