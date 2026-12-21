import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildLessonDraftSaveInput,
  getLessonDraftGeneration,
} from '../src/pages/teacher/lessonGenerationProvenance.ts';

test('lesson-material generation metadata is retained in the draft save input', () => {
  const generated = {
    runId: 'run-material',
    attemptId: 'attempt-material',
    manifestHash: 'manifest-material',
    outputs: [
      {
        outputId: 'output-plan',
        outputKey: 'lesson-plan',
        itemId: 'item-plan',
        revisionId: 'revision-plan',
      },
      {
        outputId: 'output-material',
        outputKey: 'lesson-material',
        itemId: 'item-material',
        revisionId: 'revision-material',
      },
    ],
  };
  const generation = getLessonDraftGeneration(generated, 'lesson-material');
  const editorDocument = { type: 'doc', content: [] };

  assert.deepEqual(buildLessonDraftSaveInput('Lesson material', editorDocument, generation), {
    title: 'Lesson material',
    editorDocument,
    generation: {
      runId: 'run-material',
      attemptId: 'attempt-material',
      outputId: 'output-material',
      revisionId: 'revision-material',
    },
  });
});

test('manual draft save inputs do not invent generation metadata', () => {
  const editorDocument = { type: 'doc', content: [] };
  assert.deepEqual(buildLessonDraftSaveInput('Manual lesson', editorDocument), {
    title: 'Manual lesson',
    editorDocument,
  });
});
