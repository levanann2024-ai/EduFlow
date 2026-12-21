export interface LessonGenerationOutput {
  outputId: string;
  outputKey: string;
  itemId: string;
  revisionId: string;
}

export interface LessonGenerationMetadata {
  runId: string;
  attemptId: string;
  manifestHash: string;
  outputs: LessonGenerationOutput[];
}

export interface LessonDraftGeneration {
  runId: string;
  attemptId: string;
  outputId: string;
  revisionId: string;
}

export function getLessonDraftGeneration(
  generation: LessonGenerationMetadata | undefined,
  outputKey: string,
): LessonDraftGeneration {
  const output = generation?.outputs.find((candidate) => candidate.outputKey === outputKey);
  if (!generation?.runId || !generation.attemptId || !output?.outputId || !output.revisionId) {
    throw new Error('Không nhận được thông tin nguồn gốc của giáo án đã tạo.');
  }
  return {
    runId: generation.runId,
    attemptId: generation.attemptId,
    outputId: output.outputId,
    revisionId: output.revisionId,
  };
}

export function buildLessonDraftSaveInput<TDocument>(
  title: string,
  editorDocument: TDocument,
  generation?: LessonDraftGeneration,
) {
  return {
    title,
    editorDocument,
    ...(generation ? { generation } : {}),
  };
}
