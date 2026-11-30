import type { JSONContent } from '@tiptap/core';
import type { MarkdownManager } from '@tiptap/markdown';
import type { EditorState, Selection, Transaction } from '@tiptap/pm/state';
import { Slice } from '@tiptap/pm/model';
import {
  isLessonEditorDocument,
  normalizeLessonEditorMath,
  type LessonEditorDocument,
} from '@/types/lessonEditor';

export type LessonSelectionAssistantRequest = {
  from: number;
  to: number;
  originalDocument: EditorState['doc'];
  originalSlice: Slice;
  markdown: string;
};

function normalizeListItemInlineChildren(
  document: LessonEditorDocument,
  schema: EditorState['schema'],
): LessonEditorDocument {
  const normalizeNode = (node: JSONContent): JSONContent => {
    if (!Array.isArray(node.content)) return node;
    const children = node.content.map(normalizeNode);
    if (node.type !== 'listItem') return { ...node, content: children };

    const content: JSONContent[] = [];
    let inlineContent: JSONContent[] = [];
    const flushInlineContent = () => {
      if (inlineContent.length === 0) return;
      content.push({ type: 'paragraph', content: inlineContent });
      inlineContent = [];
    };
    children.forEach((child) => {
      const childType = typeof child.type === 'string' ? schema.nodes[child.type] : undefined;
      if (childType?.isInline) {
        inlineContent.push(child);
      } else {
        flushInlineContent();
        content.push(child);
      }
    });
    flushInlineContent();
    return { ...node, content };
  };

  return {
    ...document,
    content: document.content.map(normalizeNode),
  };
}

export function createLessonSelectionAssistantRequest(
  state: EditorState,
  markdownManager: MarkdownManager,
  selection: Pick<Selection, 'from' | 'to' | 'empty'> = state.selection,
): LessonSelectionAssistantRequest {
  if (selection.empty || selection.from >= selection.to) {
    throw new Error('Hãy bôi đen nội dung cần chuyển sang LaTeX.');
  }
  const originalSlice = state.doc.slice(selection.from, selection.to);
  const selectedDocument: JSONContent = {
    type: 'doc',
    content: originalSlice.content.toJSON(),
  };
  const markdown = markdownManager.serialize(selectedDocument);
  if (!markdown.trim()) throw new Error('Vùng chọn không có nội dung để xử lý.');
  return {
    from: selection.from,
    to: selection.to,
    originalDocument: state.doc,
    originalSlice,
    markdown,
  };
}

export function createLessonSelectionAssistantTransaction(
  state: EditorState,
  request: LessonSelectionAssistantRequest,
  responseMarkdown: string,
  markdownManager: MarkdownManager,
): Transaction {
  if (!state.doc.eq(request.originalDocument)) {
    throw new Error('Tài liệu đã thay đổi trong lúc AI xử lý. Nội dung hiện tại được giữ nguyên; hãy thử lại.');
  }
  const currentSlice = state.doc.slice(request.from, request.to);
  if (currentSlice.openStart !== request.originalSlice.openStart
    || currentSlice.openEnd !== request.originalSlice.openEnd
    || !currentSlice.content.eq(request.originalSlice.content)) {
    throw new Error('Vùng chọn đã thay đổi trong lúc AI xử lý. Nội dung hiện tại được giữ nguyên; hãy thử lại.');
  }

  const parsed = markdownManager.parse(responseMarkdown);
  if (!isLessonEditorDocument(parsed)) {
    throw new Error('AI trả về nội dung không hợp lệ; tài liệu chưa được thay đổi.');
  }
  const normalized = normalizeLessonEditorMath(
    normalizeListItemInlineChildren(parsed, state.schema),
  );
  const replacementDocument = state.schema.nodeFromJSON(normalized);
  const isInlineSelection = request.originalSlice.content.firstChild?.isInline ?? false;
  let replacement: Slice;
  if (isInlineSelection) {
    const paragraph = replacementDocument.firstChild;
    if (!paragraph
      || replacementDocument.childCount !== 1
      || paragraph.type.name !== 'paragraph'
      || paragraph.content.content.some((node) => !node.isInline)) {
      throw new Error('AI đã thay đổi cấu trúc của vùng chọn nội dòng; tài liệu chưa được thay đổi.');
    }
    replacement = new Slice(paragraph.content, 0, 0);
  } else {
    replacement = new Slice(
      replacementDocument.content,
      request.originalSlice.openStart,
      request.originalSlice.openEnd,
    );
  }
  const transaction = state.tr.replace(request.from, request.to, replacement);
  transaction.doc.check();
  return transaction;
}
