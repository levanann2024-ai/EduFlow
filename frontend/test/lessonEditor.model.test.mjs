import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { getSchema } from '@tiptap/core';
import { Markdown, MarkdownManager } from '@tiptap/markdown';
import { StarterKit } from '@tiptap/starter-kit';
import { createServer } from 'vite';

let vite;
let schema;
let answerSchema;
let markdownManager;
let answerMarkdownManager;
let normalizeLessonEditorMath;
let normalizeLessonEditorMathContent;
let isLikelyLessonMathText;
let isLikelyLessonTitle;
let clampLessonImageWidth;
let getAnswersToNormalize;
let runLessonDocumentAssistant;
let runLessonDocumentAssistantOnNodes;
let createLessonSelectionAssistantRequest;
let createLessonSelectionAssistantTransaction;
let clearAssistantHoverTargets;
let getAssistantHoverTargets;
let assistantHoverPlugin;
let assistantHoverPluginKey;
let getLessonEditorAutosaveKey;
let readLessonEditorAutosave;
let writeLessonEditorAutosave;
let readIndexedDbLessonEditorAutosave;
let writeIndexedDbLessonEditorAutosave;
let clearIndexedDbLessonEditorAutosave;
let getLessonEditorDataImageSources;
let mapLessonEditorImageSources;

const fontMark = (fontSize) => [{
  type: 'textStyle',
  attrs: { fontSize },
}];

function createMemoryIndexedDb() {
  const records = new Map();
  const stores = new Set();
  const database = {
    objectStoreNames: { contains: (name) => stores.has(name) },
    createObjectStore: (name) => stores.add(name),
    transaction() {
      const transaction = {
        error: null,
        objectStore() {
          return {
            put(record) {
              records.set(record.key, record);
              queueMicrotask(() => transaction.oncomplete?.());
            },
            get(key) {
              const request = {};
              queueMicrotask(() => {
                request.result = records.get(key);
                request.onsuccess?.();
                transaction.oncomplete?.();
              });
              return request;
            },
            delete(key) {
              records.delete(key);
              queueMicrotask(() => transaction.oncomplete?.());
            },
          };
        },
      };
      return transaction;
    },
  };
  const factory = {
    open() {
      const request = {};
      queueMicrotask(() => {
        request.result = database;
        request.onupgradeneeded?.();
        queueMicrotask(() => request.onsuccess?.());
      });
      return request;
    },
  };
  return { factory, records };
}

function documentFixture() {
  return {
    type: 'doc',
    content: [
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: 'Lesson heading' }],
      },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Before formula', marks: fontMark('12px') },
          { type: 'inlineMath', attrs: { latex: 'x^2 + 1', display: false } },
          { type: 'text', text: 'Between formulas', marks: fontMark('24px') },
          { type: 'inlineMath', attrs: { latex: '\\frac{a}{b}', display: false } },
          { type: 'text', text: 'After formula', marks: fontMark('1.25rem') },
        ],
      },
      {
        type: 'blockMath',
        attrs: { latex: '\\sum_{i=1}^{n} i' },
      },
      {
        type: 'bulletList',
        content: [{
          type: 'listItem',
          content: [{
            type: 'paragraph',
            content: [{ type: 'text', text: 'List item', marks: fontMark('14px') }],
          }],
        }],
      },
      {
        type: 'table',
        content: [{
          type: 'tableRow',
          content: [{
            type: 'tableCell',
            content: [{
              type: 'paragraph',
              content: [{ type: 'text', text: 'Cell text', marks: fontMark('32px') }],
            }],
          }],
        }],
      },
    ],
  };
}

function stateFor(document) {
  return EditorState.create({ schema, doc: schema.nodeFromJSON(document) });
}

function findNode(document, type, predicate = () => true) {
  let match;
  document.descendants((node, pos) => {
    if (!match  && node.type.name === type  && predicate(node)) {
      match = { node, pos };
      return false;
    }
    return !match;
  });
  assert.ok(match, `Expected to find ${type}`);
  return match;
}

function findTextNode(document, text) {
  return findNode(document, 'text', (node) => node.text === text);
}

function formulas(document) {
  const result = [];
  document.descendants((node) => {
    if (node.type.name === 'inlineMath' || node.type.name === 'blockMath') {
      result.push({ type: node.type.name, latex: node.attrs.latex, display: node.attrs.display });
    }
  });
  return result;
}

function fontSizes(document) {
  const result = [];
  document.descendants((node) => {
    if (!node.isText) return;
    const textStyle = node.marks.find((mark) => mark.type.name === 'textStyle');
    if (textStyle?.attrs.fontSize) result.push(textStyle.attrs.fontSize);
  });
  return [...new Set(result)].sort();
}

before(async () => {
  vite = await createServer({
    configFile: './vite.config.ts',
    server: { middlewareMode: true },
    appType: 'custom',
  });
  const [extensions, mathExtensions, editorTypes, imageUtils, assignmentQuestions, lessonDocumentAssistant, lessonEditorAutosave, lessonSelectionAssistant, lessonEditorHover, lessonEditorImages] = await Promise.all([
    vite.ssrLoadModule('/src/components/LessonEditorExtensions.tsx'),
    vite.ssrLoadModule('/src/components/LessonMathExtensions.ts'),
    vite.ssrLoadModule('/src/types/lessonEditor.ts'),
    vite.ssrLoadModule('/src/utils/lessonImage.ts'),
    vite.ssrLoadModule('/src/pages/student/assignmentQuestions.ts'),
    vite.ssrLoadModule('/src/utils/lessonDocumentAssistant.ts'),
    vite.ssrLoadModule('/src/pages/teacher/lessonEditorAutosave.ts'),
    vite.ssrLoadModule('/src/utils/lessonSelectionAssistant.ts'),
    vite.ssrLoadModule('/src/utils/lessonEditorHover.ts'),
    vite.ssrLoadModule('/src/utils/lessonEditorImages.ts'),
  ]);
  schema = getSchema(extensions.lessonEditorExtensions);
  markdownManager = new MarkdownManager({ extensions: extensions.lessonEditorExtensions });
  const answerExtensions = [StarterKit, mathExtensions.InlineMath, mathExtensions.BlockMath, Markdown];
  answerSchema = getSchema(answerExtensions);
  answerMarkdownManager = new MarkdownManager({ extensions: answerExtensions });
  normalizeLessonEditorMath = editorTypes.normalizeLessonEditorMath;
  normalizeLessonEditorMathContent = editorTypes.normalizeLessonEditorMathContent;
  isLikelyLessonMathText = editorTypes.isLikelyLessonMathText;
  isLikelyLessonTitle = editorTypes.isLikelyLessonTitle;
  clampLessonImageWidth = imageUtils.clampLessonImageWidth;
  getAnswersToNormalize = assignmentQuestions.getAnswersToNormalize;
  runLessonDocumentAssistant = lessonDocumentAssistant.runLessonDocumentAssistant;
  runLessonDocumentAssistantOnNodes = lessonDocumentAssistant.runLessonDocumentAssistantOnNodes;
  createLessonSelectionAssistantRequest = lessonSelectionAssistant.createLessonSelectionAssistantRequest;
  createLessonSelectionAssistantTransaction = lessonSelectionAssistant.createLessonSelectionAssistantTransaction;
  clearAssistantHoverTargets = lessonEditorHover.clearAssistantHoverTargets;
  getAssistantHoverTargets = lessonEditorHover.getAssistantHoverTargets;
  assistantHoverPlugin = lessonEditorHover.assistantHoverPlugin;
  assistantHoverPluginKey = lessonEditorHover.assistantHoverPluginKey;
  getLessonEditorAutosaveKey = lessonEditorAutosave.getLessonEditorAutosaveKey;
  readLessonEditorAutosave = lessonEditorAutosave.readLessonEditorAutosave;
  writeLessonEditorAutosave = lessonEditorAutosave.writeLessonEditorAutosave;
  readIndexedDbLessonEditorAutosave = lessonEditorAutosave.readIndexedDbLessonEditorAutosave;
  writeIndexedDbLessonEditorAutosave = lessonEditorAutosave.writeIndexedDbLessonEditorAutosave;
  clearIndexedDbLessonEditorAutosave = lessonEditorAutosave.clearIndexedDbLessonEditorAutosave;
  getLessonEditorDataImageSources = lessonEditorImages.getLessonEditorDataImageSources;
  mapLessonEditorImageSources = lessonEditorImages.mapLessonEditorImageSources;
});

after(async () => {
  await vite?.close();
});

const testSourceRights = {
  sourceType: 'self_authored',
  copyrightStatus: 'teacher_declared',
  accessScope: 'personal',
  aiProcessingAllowed: true,
};

test('lesson document AI does not submit content without permission', async () => {
  const originalFetch = globalThis.fetch;
  let submitted = false;
  globalThis.fetch = async () => {
    submitted = true;
    throw new Error('A request should not be made.');
  };
  try {
    await assert.rejects(
      runLessonDocumentAssistant('Private lesson content'),
      /chưa được cho phép xử lý AI/,
    );
    assert.equal(submitted, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('selected multi-line content is sent in one AI request and only that slice is replaced', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const responseMarkdown = [
    '## Giới hạn',
    '',
    'Hãy tính $\\lim_{x\\to x_0^+} f(x)$ khi x tiến tới x0.',
    '',
    '- Phân số: $\\frac{a}{b}$.',
    '- Căn thức: $\\sqrt{x^2}$.',
    '',
    'Tổng: $\\sum_{k=1}^{n} k$.',
  ].join('\n');
  globalThis.fetch = async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return new Response(JSON.stringify({
      success: true,
      data: JSON.stringify({ content: responseMarkdown }),
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const document = schema.nodeFromJSON({
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Outside before.' }] },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Giới hạn' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Hãy tính lim(x -> x0+) khi x tiến tới x0.' }] },
      {
        type: 'bulletList',
        content: ['Phân số: a/b.', 'Căn thức: sqrt(x^2).'].map((text) => ({
          type: 'listItem',
          content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
        })),
      },
      { type: 'paragraph', content: [{ type: 'text', text: 'Tổng: sum(k=1..n) k.' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Outside after.' }] },
    ],
  });
  const limit = findTextNode(document, 'Giới hạn');
  const sum = findTextNode(document, 'Tổng: sum(k=1..n) k.');
  const state = EditorState.create({
    schema,
    doc: document,
    selection: TextSelection.create(document, limit.pos, sum.pos + sum.node.nodeSize),
  });

  try {
    const request = createLessonSelectionAssistantRequest(state, markdownManager);
    assert.match(request.markdown, /lim\(x - &gt; x0\+\)/);
    assert.match(request.markdown, /Phân số: a\/b/);
    assert.match(request.markdown, /sqrt\(x\^2\)/);
    assert.match(request.markdown, /sum\(k=1\.\.n\) k/);

    const result = await runLessonDocumentAssistant(request.markdown, 45_000, testSourceRights);
    const transaction = createLessonSelectionAssistantTransaction(
      state,
      request,
      result.content,
      markdownManager,
    );
    const updated = state.apply(transaction).doc;

    assert.equal(requests.length, 1);
    assert.equal(requests[0].type, 'lesson-document');
    assert.equal(updated.firstChild.textContent, 'Outside before.');
    assert.equal(updated.lastChild.textContent, 'Outside after.');
    assert.equal(formulas(updated).length, 4);
    assert.equal(updated.child(1).type.name, 'heading');
    assert.equal(updated.child(3).type.name, 'bulletList');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('selected text inside a paragraph replaces only the selected characters', () => {
  const document = schema.nodeFromJSON({
    type: 'doc',
    content: [{
      type: 'paragraph',
      content: [{ type: 'text', text: 'Keep before lim(x -> x0+) and after.' }],
    }],
  });
  const text = findTextNode(document, 'Keep before lim(x -> x0+) and after.');
  const from = text.pos + 'Keep before '.length;
  const to = from + 'lim(x -> x0+)'.length;
  const state = EditorState.create({
    schema,
    doc: document,
    selection: TextSelection.create(document, from, to),
  });

  const request = createLessonSelectionAssistantRequest(state, markdownManager);
  const transaction = createLessonSelectionAssistantTransaction(
    state,
    request,
    '$\\lim_{x\\to x_0^+}$',
    markdownManager,
  );
  const updated = state.apply(transaction).doc;

  assert.equal(updated.childCount, 1);
  assert.equal(updated.firstChild.textContent, 'Keep before  and after.');
  assert.deepEqual(formulas(updated).map(({ latex }) => latex), ['\\lim_{x\\to x_0^+}']);
});

test('selected text inside a list item keeps AI formulas within its paragraph', () => {
  const document = schema.nodeFromJSON({
    type: 'doc',
    content: [{
      type: 'bulletList',
      content: [{
        type: 'listItem',
        content: [{
          type: 'paragraph',
          content: [{ type: 'text', text: 'Giới hạn lim(n -> +oo) của dãy số.' }],
        }],
      }],
    }],
  });
  const text = findTextNode(document, 'Giới hạn lim(n -> +oo) của dãy số.');
  const state = EditorState.create({
    schema,
    doc: document,
    selection: TextSelection.create(document, text.pos, text.pos + text.node.nodeSize),
  });
  const request = createLessonSelectionAssistantRequest(state, markdownManager);
  const transaction = createLessonSelectionAssistantTransaction(
    state,
    request,
    'Giới hạn $\\lim_{n\\to\\infty} a_n$ của dãy số.',
    markdownManager,
  );
  const updated = state.apply(transaction).doc;
  const listItem = updated.firstChild.firstChild;

  assert.equal(updated.childCount, 1);
  assert.equal(listItem.childCount, 1);
  assert.equal(listItem.firstChild.type.name, 'paragraph');
  assert.deepEqual(formulas(updated).map(({ latex }) => latex), ['\\lim_{n\\to\\infty} a_n']);
});

test('block math and trailing punctuation from AI remain valid inside a selected list item', () => {
  const document = schema.nodeFromJSON({
    type: 'doc',
    content: [{
      type: 'bulletList',
      content: [{
        type: 'listItem',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'lim(n -> +oo) = 0.' }] }],
      }],
    }],
  });
  const originalListItem = findNode(document, 'listItem');
  const state = EditorState.create({
    schema,
    doc: document,
    selection: NodeSelection.create(document, originalListItem.pos),
  });
  const request = createLessonSelectionAssistantRequest(state, markdownManager);
  const response = '- $\\lim_{n\\to\\infty} a_n$.\n  $$\\sum_{n=1}^{\\infty} a_n$$.';
  const transaction = createLessonSelectionAssistantTransaction(state, request, response, markdownManager);
  const updated = state.apply(transaction).doc;
  let repairedListItem;
  updated.descendants((node) => {
    if (node.type.name === 'listItem'  && node.childCount === 3) repairedListItem = node;
  });

  assert.ok(repairedListItem);
  assert.equal(repairedListItem.child(0).type.name, 'paragraph');
  assert.equal(repairedListItem.child(1).type.name, 'blockMath');
  assert.equal(repairedListItem.child(2).type.name, 'paragraph');
  assert.equal(repairedListItem.child(2).textContent, '.');
  assert.deepEqual(formulas(updated).map(({ latex }) => latex), [
    '\\lim_{n\\to\\infty} a_n',
    '\\sum_{n=1}^{\\infty} a_n',
  ]);
});

test('editing paragraph, heading, list, and table text preserves formulas and unrelated font sizes', () => {
  let state = stateFor(documentFixture());
  const originalFormulas = formulas(state.doc);
  const originalFontSizes = fontSizes(state.doc);

  for (const text of ['Before formula', 'List item', 'Cell text']) {
    const { node, pos } = findTextNode(state.doc, text);
    state = state.apply(state.tr.insertText(' edited', pos + Math.min(3, node.nodeSize - 1)));
  }

  const heading = findNode(state.doc, 'heading');
  const headingText = heading.node.firstChild;
  state = state.apply(state.tr.insertText(
    'Updated heading',
    heading.pos + 1,
    heading.pos + 1 + headingText.nodeSize,
  ));

  assert.deepEqual(formulas(state.doc), originalFormulas);
  assert.deepEqual(fontSizes(state.doc), originalFontSizes);
});

test('editing one selected formula changes only its LaTeX source', () => {
  const state = stateFor(documentFixture());
  const target = findNode(state.doc, 'inlineMath', (node) => node.attrs.latex === '\\frac{a}{b}');
  const updatedState = state.apply(state.tr.setNodeMarkup(
    target.pos,
    undefined,
    { ...target.node.attrs, latex: '\\frac{c}{d}' },
    target.node.marks,
  ));

  assert.deepEqual(formulas(updatedState.doc).map(({ latex }) => latex), [
    'x^2 + 1',
    '\\frac{c}{d}',
    '\\sum_{i=1}^{n} i',
  ]);
  assert.deepEqual(fontSizes(updatedState.doc), fontSizes(state.doc));
});

test('JSON save and reload preserves formula nodes and independently sized text runs', () => {
  const original = stateFor(documentFixture()).doc;
  const savedDocument = JSON.parse(JSON.stringify(original.toJSON()));
  const reloaded = schema.nodeFromJSON(savedDocument);

  assert.deepEqual(reloaded.toJSON(), original.toJSON());
  assert.deepEqual(formulas(reloaded), formulas(original));
  assert.deepEqual(fontSizes(reloaded), ['1.25rem', '12px', '14px', '24px', '32px']);
});

test('lesson editor autosaves are isolated by user and recover a validated snapshot', () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const firstUserKey = getLessonEditorAutosaveKey('teacher-1');
  const secondUserKey = getLessonEditorAutosaveKey('teacher-2');
  const editorDocument = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Unsaved lesson' }] }],
  };

  assert.notEqual(firstUserKey, secondUserKey);
  assert.notEqual(firstUserKey, getLessonEditorAutosaveKey('teacher-1', 'draft-1'));
  writeLessonEditorAutosave(storage, firstUserKey, {
    title: 'Lesson draft',
    editorDocument,
    draftId: 'draft-1',
  });

  const recovered = readLessonEditorAutosave(storage, firstUserKey);
  assert.ok(recovered);
  assert.deepEqual(recovered, {
    version: 1,
    title: 'Lesson draft',
    editorDocument,
    draftId: 'draft-1',
    savedAt: recovered.savedAt,
  });
  assert.ok(Number.isFinite(recovered.savedAt));
  assert.equal(readLessonEditorAutosave(storage, secondUserKey), null);
});

test('hover target cleanup tolerates stale non-array refs left by HMR', () => {
  let removed = 0;
  const element = {
    classList: {
      remove: (className) => {
        assert.equal(className, 'lesson-assistant-hover-target');
        removed += 1;
      },
    },
  };
  const targetRef = { current: { element } };

  clearAssistantHoverTargets(targetRef);

  assert.equal(removed, 1);
  assert.deepEqual(targetRef.current, []);
  assert.deepEqual(getAssistantHoverTargets(targetRef), []);
});

test('hover highlights survive selection-only editor transactions and clear on document edits', () => {
  const document = schema.nodeFromJSON(documentFixture());
  const paragraph = findNode(document, 'paragraph');
  let state = EditorState.create({
    schema,
    doc: document,
    plugins: [assistantHoverPlugin],
  });
  state = state.apply(state.tr
    .setMeta(assistantHoverPluginKey, [{ from: paragraph.pos, nodeSize: paragraph.node.nodeSize }])
    .setMeta('addToHistory', false));

  const initialDecorations = assistantHoverPluginKey.getState(state).find();
  assert.equal(initialDecorations.length, 1);
  assert.equal(initialDecorations[0].type.attrs.class, 'lesson-assistant-hover-target');

  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, paragraph.pos + 1)));
  assert.equal(assistantHoverPluginKey.getState(state).find().length, 1);

  state = state.apply(state.tr.insertText('x', paragraph.pos + 1));
  assert.equal(assistantHoverPluginKey.getState(state).find().length, 0);
});

test('lesson drafts persist in IndexedDB across module-level reloads and clear only by explicit request', async () => {
  const { factory, records } = createMemoryIndexedDb();
  const key = getLessonEditorAutosaveKey('teacher-idb', 'draft-4');
  const editorDocument = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Recovered title' }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Recovered list' }] }] }] },
      { type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex: '\\frac{a}{b}', display: false } }] },
      { type: 'image', attrs: { src: 'https://example.invalid/lesson.png', alt: 'Lesson image' } },
    ],
  };
  await writeIndexedDbLessonEditorAutosave(key, {
    title: 'Recovered lesson',
    editorDocument,
    draftId: 'draft-4',
  }, factory);

  const recovered = await readIndexedDbLessonEditorAutosave(key, factory);

  assert.equal(records.size, 1);
  assert.deepEqual(recovered?.editorDocument, editorDocument);
  assert.equal(recovered?.title, 'Recovered lesson');
  assert.equal(recovered?.draftId, 'draft-4');
  await clearIndexedDbLessonEditorAutosave(key, factory);
  assert.equal(await readIndexedDbLessonEditorAutosave(key, factory), null);
});

test('lesson editor autosave recovery rejects malformed snapshots', () => {
  const storage = { getItem: () => '{"version":1,"title":"Missing document"}' };
  assert.throws(
    () => readLessonEditorAutosave(storage, getLessonEditorAutosaveKey('teacher-1')),
    /không hợp lệ/,
  );
});

test('normalizing legacy formula text retains its text style marks and is idempotent', () => {
  const marks = [{
    type: 'textStyle',
    attrs: { color: '#1d4ed8', fontSize: '28px' },
  }];
  const legacyDocument = {
    type: 'doc',
    content: [{
      type: 'paragraph',
      content: [{ type: 'text', text: 'Before \\(x^2\\), then $y+1$, after.', marks }],
    }],
  };
  const normalized = normalizeLessonEditorMath(legacyDocument);
  const normalizedState = stateFor(normalized);
  const mathNodes = [];
  normalizedState.doc.descendants((node) => {
    if (node.type.name === 'inlineMath') mathNodes.push(node);
  });

  assert.deepEqual(mathNodes.map((node) => node.attrs.latex), ['x^2', 'y+1']);
  assert.deepEqual(mathNodes.map((node) => node.marks[0].attrs.fontSize), ['28px', '28px']);
  assert.deepEqual(normalizeLessonEditorMath(normalized), normalized);
});

test('AI-formatted formulas in text become editable math nodes while retaining text styles', () => {
  const marks = fontMark('18px');
  const normalizedContent = normalizeLessonEditorMathContent([{
    type: 'text',
    text: String.raw`Công thức: $TR = P \cdot Q$.`,
    marks,
  }]);
  const state = stateFor({
    type: 'doc',
    content: [{ type: 'paragraph', content: normalizedContent }],
  });
  const formula = findNode(state.doc, 'inlineMath').node;

  assert.equal(formula.attrs.latex, String.raw`TR = P \cdot Q`);
  assert.equal(formula.attrs.display, false);
  assert.deepEqual(formula.marks[0].attrs.fontSize, '18px');
  assert.deepEqual(fontSizes(state.doc), ['18px']);
});

test('lesson formatter selects math and standalone titles but skips ordinary prose', () => {
  assert.equal(isLikelyLessonMathText('P = a - b * Q'), true);
  assert.equal(isLikelyLessonMathText(String.raw`\frac{a}{b}`), true);
  assert.equal(isLikelyLessonMathText('N₂ + 3H₂ ⇌ 2NH₃'), true);
  assert.equal(isLikelyLessonMathText('Hàm tổng doanh thu là số tiền thu được từ việc bán Q sản phẩm.'), false);
  assert.equal(isLikelyLessonTitle('1. Các hàm số kinh tế cơ bản', {
    isHeading: false,
    isStandalone: true,
    isBold: true,
  }), true);
  assert.equal(isLikelyLessonTitle('Một đoạn văn bình thường.', {
    isHeading: false,
    isStandalone: true,
    isBold: false,
  }), false);
  assert.equal(isLikelyLessonTitle('Tiêu đề trong đoạn văn xuôi.', {
    isHeading: false,
    isStandalone: false,
    isBold: true,
  }), false);
});

test('lesson formatter chunks requests and accepts sparse unchanged results', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (_input, init) => {
    requests.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ success: true, data: '{"items":[]}' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    const nodes = Array.from({ length: 17 }, (_, index) => ({
      id: `text-${index}`,
      kind: 'text',
      text: `P${index} = a - b * Q`,
    }));
    const result = await runLessonDocumentAssistantOnNodes(nodes, testSourceRights);

    assert.deepEqual(result, { items: [], skippedCount: 0 });
    assert.deepEqual(requests.map(({ type }) => type), Array(3).fill('lesson-document-nodes'));
    assert.deepEqual(requests.map(({ prompt }) => {
      const serializedNodes = prompt.slice(prompt.lastIndexOf('\n\n') + 2);
      return JSON.parse(serializedNodes).length;
    }), [8, 8, 1]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('lesson formatter extracts valid JSON wrapped in prose and a code fence', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: true,
    data: 'Kết quả:\n```json\n{"items":[]}\n```\n',
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  try {
    const result = await runLessonDocumentAssistantOnNodes([{
      id: 'text-1',
      kind: 'text',
      text: 'P = a - b * Q',
    }], testSourceRights);

    assert.deepEqual(result, { items: [], skippedCount: 0 });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('lesson formatter rejects truncated JSON without returning partial results', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: true,
    data: '{"items":[{"id":"text-1","replacements":[',
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  try {
    await assert.rejects(runLessonDocumentAssistantOnNodes([{
      id: 'text-1',
      kind: 'text',
      text: 'P = a - b * Q',
    }], testSourceRights), /kết quả không đúng định dạng/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('lesson formatter validates AI title styles without changing title text', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: true,
    data: '{"items":[{"id":"title-1","bold":true,"fontSize":"24px"}]}',
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  try {
    const result = await runLessonDocumentAssistantOnNodes([{
      id: 'title-1',
      kind: 'title',
      text: '1. Các hàm số kinh tế cơ bản',
      bold: false,
      fontSize: '16px',
    }], testSourceRights);

    assert.deepEqual(result, {
      items: [{ id: 'title-1', bold: true, fontSize: '24px' }],
      skippedCount: 0,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('lesson formatter ignores invalid title edits without failing the batch', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: true,
    data: '{"items":[{"id":"title-1","text":"rewritten title","bold":false,"fontSize":"40px"}]}',
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  try {
    const result = await runLessonDocumentAssistantOnNodes([{
      id: 'title-1',
      kind: 'title',
      text: '1. Các hàm số kinh tế cơ bản',
      bold: false,
      fontSize: '16px',
    }], testSourceRights);

    assert.deepEqual(result, { items: [], skippedCount: 1 });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('lesson formatter accepts two-character formula operators as replacements', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: true,
    data: '{"items":[{"id":"text-1","replacements":[{"from":"=>","latex":"\\\\Rightarrow","display":false}]}]}',
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  try {
    const result = await runLessonDocumentAssistantOnNodes([{
      id: 'text-1',
      kind: 'text',
      text: 'Nếu a => b thì ...',
    }], testSourceRights);

    assert.deepEqual(result, {
      items: [{
        id: 'text-1',
        replacements: [{ from: '=>', latex: '\\Rightarrow', display: false }],
      }],
      skippedCount: 0,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('lesson formatter sends all hovered formula nodes in one AI request and applies every returned replacement', async () => {
  const originalFetch = globalThis.fetch;
  let requestCount = 0;
  let requestedNodes = [];
  const formulas = [
    ['lim (1 / n) = 0 khi n tiến ra dương vô cực (+oo).', 'lim (1 / n) = 0', String.raw`\lim_{n\to+\infty}\frac{1}{n}=0`],
    ['lim (1 / n^k) = 0 (với k nguyên dương).', 'lim (1 / n^k) = 0', String.raw`\lim_{n\to+\infty}\frac{1}{n^k}=0`],
    ['lim (q^n) = 0 nếu giá trị tuyệt đối của q nhỏ hơn 1 (|q| < 1).', 'lim (q^n) = 0', String.raw`\lim_{n\to+\infty}q^n=0`],
    ['lim (c) = c (với c là hằng số).', 'lim (c) = c', String.raw`\lim_{n\to+\infty}c=c`],
    ['lim (n^k) = +oo (với k nguyên dương).', 'lim (n^k) = +oo', String.raw`\lim_{n\to+\infty}n^k=+\infty`],
    ['lim (q^n) = +oo nếu q > 1.', 'lim (q^n) = +oo', String.raw`\lim_{n\to+\infty}q^n=+\infty`],
  ];
  globalThis.fetch = async (_url, options) => {
    requestCount += 1;
    const body = JSON.parse(options.body);
    requestedNodes = JSON.parse(body.prompt.slice(body.prompt.lastIndexOf('\n\n') + 2));
    return new Response(JSON.stringify({
      success: true,
      data: JSON.stringify({
        items: requestedNodes.map((node, index) => ({
          id: node.id,
          replacements: [{
            from: formulas[index][1],
            latex: formulas[index][2],
            display: false,
          }],
        })),
      }),
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    const result = await runLessonDocumentAssistantOnNodes(formulas.map(([text], index) => ({
      id: `text-${index}`,
      kind: 'text',
      text,
    })), testSourceRights);

    assert.equal(requestCount, 1);
    assert.equal(requestedNodes.length, 6);
    assert.deepEqual(result.items, formulas.map(([, from, latex], index) => ({
      id: `text-${index}`,
      replacements: [{ from, latex, display: false }],
    })));
    assert.equal(result.skippedCount, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('lesson formatter skips incorrect source matches instead of failing the whole run', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: true,
    data: '{"items":[{"id":"text-1","replacements":[{"from":"x -> x0 setup","latex":"x \\\\to x_0^+","display":false},{"from":"x -> x0+","latex":"x \\\\to x_0^+","display":false}]}]}',
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  try {
    const result = await runLessonDocumentAssistantOnNodes([{
      id: 'text-1',
      kind: 'text',
      text: 'Giới hạn bên phải (x -> x0+)',
    }], testSourceRights);

    assert.deepEqual(result, {
      items: [{
        id: 'text-1',
        replacements: [{ from: 'x -> x0+', latex: 'x \\to x_0^+', display: false }],
      }],
      skippedCount: 1,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('lesson document prompt preserves Vietnamese prose and asks AI to convert plain-text math', async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (_input, init) => {
    request = JSON.parse(init.body);
    return new Response(JSON.stringify({
      success: true,
      data: '{"content":"## **1. Tiêu đề**\\n\\nCông thức $x^2$"}',
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    const result = await runLessonDocumentAssistant(
      'Giới hạn lim(x -> x0+) và phân số 1/2.\nCăn sqrt(x^2), tổng sum(k=1..n) k.',
      45_000,
      testSourceRights,
    );

    assert.deepEqual(result, { content: '## **1. Tiêu đề**\n\nCông thức $x^2$' });
    assert.match(request.prompt, /chuyên gia xử lý tài liệu toán học/);
    assert.match(request.prompt, /Giữ nguyên văn bản tiếng Việt/);
    assert.match(request.prompt, /lim\(x -> x0\+\)/);
    assert.match(request.prompt, /sqrt\(x\^2\)/);
    assert.match(request.prompt, /Trả về duy nhất nội dung đã xử lý/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('lesson document AI timeout returns an explicit error and does not produce partial content', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      reject(error);
    }, { once: true });
  });
  try {
    await assert.rejects(
      runLessonDocumentAssistant('lim(x -> x0+) = 1', 5, testSourceRights),
      /quá thời gian chờ/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('normalizing styled inline HTML after Markdown parsing creates editable formula nodes', () => {
  const markdown = '<p><span style="font-family:  &quot;Google Sans Text &quot;, sans-serif !important">$(\\omega t + \\varphi)$ : phase</span></p>'
    + '<p>Inline $x^2 + 1$ and display $$x = 2\\cos(4\\pi t)$$</p>';
  const parsed = markdownManager.parse(markdown);
  const normalized = normalizeLessonEditorMath(parsed);
  const state = stateFor(normalized);

  assert.deepEqual(formulas(state.doc), [
    { type: 'inlineMath', latex: '(\\omega t + \\varphi)', display: false },
    { type: 'inlineMath', latex: 'x^2 + 1', display: false },
    { type: 'inlineMath', latex: 'x = 2\\cos(4\\pi t)', display: true },
  ]);
  assert.ok(JSON.stringify(normalized).includes('Google Sans Text'));
  assert.equal(JSON.stringify(normalized).includes('$(\\omega t + \\varphi)$'), false);
});

test('answer editor parses inline LaTeX into clickable math nodes before displaying the answer', () => {
  const source = String.raw`Giả sử ban đầu có $1\text{ mol } \text{N}_2$ và $3\text{ mol } \text{H}_2$.
$\text{N}_2 + 3\text{H}_2 \rightarrow 2\text{NH}_3$`;
  const parsed = answerMarkdownManager.parse(source);
  const normalized = normalizeLessonEditorMath(parsed);
  const document = answerSchema.nodeFromJSON(normalized);

  assert.deepEqual(formulas(document).map(({ latex }) => latex), [
    '1\\text{ mol } \\text{N}_2',
    '3\\text{ mol } \\text{H}_2',
    '\\text{N}_2 + 3\\text{H}_2 \\rightarrow 2\\text{NH}_3',
  ]);
});

test('normalizing assignment answers skips empty, already-normalized, and unchanged formatted answers', () => {
  const answers = [
    'Câu trả lời chưa chuẩn hóa: N2 + 3H2 -> 2NH3',
    String.raw`$N_2 + 3H_2 \rightarrow 2NH_3$`,
    'Phương trình đã định dạng: N₂ + 3H₂ → 2NH₃',
    '',
  ];

  assert.deepEqual(getAnswersToNormalize(answers, new Set([0])), []);
  assert.deepEqual(getAnswersToNormalize(answers, new Set()), [
    { index: 0, answer: answers[0] },
  ]);
});

test('pasting LaTeX in parsed paragraphs and lists creates formula nodes without changing surrounding text', () => {
  const pastedMarkdown = '- Trước $x^2 + 1$ sau\n- Pha $(\\omega t + \\varphi)$\n\n$$y = 2\\cos(t)$$';
  const parsedPaste = markdownManager.parse(pastedMarkdown);
  const normalizedContent = normalizeLessonEditorMathContent(parsedPaste.content);
  const pastedDocument = stateFor({ type: 'doc', content: normalizedContent }).doc;

  assert.deepEqual(formulas(pastedDocument).map(({ type, latex }) => ({ type, latex })), [
    { type: 'inlineMath', latex: 'x^2 + 1' },
    { type: 'inlineMath', latex: '(\\omega t + \\varphi)' },
    { type: 'blockMath', latex: 'y = 2\\cos(t)' },
  ]);
  assert.match(pastedDocument.textBetween(0, pastedDocument.content.size, '\n'), /Trước  sau/);
  assert.match(pastedDocument.textBetween(0, pastedDocument.content.size, '\n'), /Pha /);
});

test('lesson images stay fixed and cannot resize beyond the content width', () => {
  assert.equal(schema.nodes.image.spec.draggable, false);
  assert.equal(clampLessonImageWidth(500, 300, 600), 600);
  assert.equal(clampLessonImageWidth(500, -1000, 600), 80);
  assert.equal(clampLessonImageWidth(50, 200, 40), 40);
});

test('lesson images can stay local until save and then replace only their image sources', () => {
  const document = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Intro ' },
          { type: 'image', attrs: { src: 'data:image/png;base64,QQ==', alt: 'first' } },
          { type: 'text', text: ' outro' },
        ],
      },
      { type: 'image', attrs: { src: 'https://cdn.example/image.jpg', alt: 'existing' } },
    ],
  };
  const sources = getLessonEditorDataImageSources(document);
  assert.deepEqual([...sources], [['data:image/png;base64,QQ==', 'first']]);

  const savedDocument = mapLessonEditorImageSources(document, (source) => (
    source.startsWith('data:image/') ? 'https://cdn.example/uploaded.png' : source
  ));
  assert.equal(savedDocument.content[0].content[0].text, 'Intro ');
  assert.equal(savedDocument.content[0].content[1].attrs.src, 'https://cdn.example/uploaded.png');
  assert.equal(savedDocument.content[0].content[2].text, ' outro');
  assert.equal(savedDocument.content[1].attrs.src, 'https://cdn.example/image.jpg');
});
