import assert from 'node:assert/strict';
import test from 'node:test';
import { printPdfContent } from '../src/pages/teacher/lessonPlanPrint.ts';

function createPrintEnvironment({ print = () => {} } = {}) {
  const classes = new Set();
  const contentClasses = new Set();
  const listeners = new Map();
  const content = {
    classList: {
      add: (value) => contentClasses.add(value),
      remove: (value) => contentClasses.delete(value),
    },
  };
  const document = {
    title: 'EduFlow',
    body: {
      classList: {
        add: (value) => classes.add(value),
        remove: (value) => classes.delete(value),
      },
    },
    getElementById: (id) => id === 'lesson-plan-pdf' || id === 'ai-quiz-pdf' ? content : null,
  };
  const window = {
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type, listener) => {
      if (listeners.get(type) === listener) listeners.delete(type);
    },
    print,
  };

  return { document, window, classes, contentClasses, listeners };
}

test('PDF printing isolates the selected content and restores the page after printing', () => {
  const environment = createPrintEnvironment();
  let printCalls = 0;
  environment.window.print = () => { printCalls += 1; };

  printPdfContent('Hàm số / đạo hàm', 'lesson-plan-pdf', environment.window, environment.document);

  assert.equal(printCalls, 1);
  assert.equal(environment.document.title, 'Hàm số đạo hàm');
  assert.deepEqual([...environment.classes], ['pdf-content-print']);
  assert.deepEqual([...environment.contentClasses], ['pdf-print-content']);
  environment.listeners.get('afterprint')();
  assert.equal(environment.document.title, 'EduFlow');
  assert.deepEqual([...environment.classes], []);
  assert.deepEqual([...environment.contentClasses], []);
  assert.equal(environment.listeners.size, 0);
});

test('lesson PDF printing restores the page when the print dialog cannot open', () => {
  const environment = createPrintEnvironment({
    print: () => { throw new Error('Print unavailable'); },
  });

  assert.throws(
    () => printPdfContent('', 'lesson-plan-pdf', environment.window, environment.document),
    /Print unavailable/u,
  );
  assert.equal(environment.document.title, 'EduFlow');
  assert.deepEqual([...environment.classes], []);
  assert.deepEqual([...environment.contentClasses], []);
  assert.equal(environment.listeners.size, 0);
});

test('PDF printing fails clearly when the requested content is missing', () => {
  const environment = createPrintEnvironment();

  assert.throws(
    () => printPdfContent('Missing content', 'missing', environment.window, environment.document),
    /Không tìm thấy nội dung cần xuất PDF/u,
  );
  assert.deepEqual([...environment.classes], []);
  assert.deepEqual([...environment.contentClasses], []);
});
