import { type Editor } from '@tiptap/core';
import { useEffect, useState } from 'react';
import { Markdown } from '@tiptap/markdown';
import { EditorContent, useEditor } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { Table2 } from 'lucide-react';
import { isLessonEditorDocument, normalizeLessonEditorMath } from '@/types/lessonEditor';
import { BlockMath, InlineMath } from './LessonMathExtensions';
import { LessonCodeBlock } from './LessonCodeBlock';
import { KeyboardButton, LatexTypingButton, MathKeyboardPanel, insertSubjectKeyboardKey, toChatTopic, type ChatTopic } from './SubjectKeyboard';
import './LessonEditorContent.css';

const maxAnswerTableColumns = 8;

function activeTableDimensions(editor: Editor) {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === 'table') {
      return {
        rows: node.childCount,
        columns: node.firstChild?.childCount ?? 0,
      };
    }
  }
  return null;
}

function normalizeAnswerMath(editor: NonNullable<ReturnType<typeof useEditor>>, source: string) {
  if (!editor.markdown) throw new Error('Trình chỉnh sửa câu trả lời chưa được bật bộ phân tích Markdown.');
  const document = editor.markdown.parse(source);
  if (!isLessonEditorDocument(document)) return;
  const normalized = normalizeLessonEditorMath(document);
  if (JSON.stringify(normalized) !== JSON.stringify(editor.getJSON())) {
    editor.commands.setContent(normalized, { emitUpdate: false });
  }
}

export function MathAnswerEditor({
  value,
  onChange,
  onBlur,
  editable,
  compact = false,
  allowTables = false,
  focusOnCreate = true,
  keyboardSubject,
  ariaLabel = 'Chỉnh sửa câu trả lời',
}: {
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  editable: boolean;
  compact?: boolean;
  allowTables?: boolean;
  allowFormulaInsert?: boolean;
  focusOnCreate?: boolean;
  keyboardSubject?: string;
  ariaLabel?: string;
}) {
  const [activeTable, setActiveTable] = useState<ReturnType<typeof activeTableDimensions>>(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [keyboardTopic, setKeyboardTopic] = useState<ChatTopic | ''>(() => toChatTopic(keyboardSubject ?? ''));
  const [latexTypingEnabled, setLatexTypingEnabled] = useState(false);
  const syncActiveTable = (currentEditor: Editor) => {
    const dimensions = activeTableDimensions(currentEditor);
    setActiveTable((current) => (
      current?.rows === dimensions?.rows  && current?.columns === dimensions?.columns
        ? current
        : dimensions
    ));
  };
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ codeBlock: false }),
      TableKit.configure({ table: { resizable: true }, tableCell: {}, tableHeader: {}, tableRow: {} }),
      InlineMath,
      BlockMath,
      LessonCodeBlock,
      Markdown,
    ],
    content: value,
    contentType: 'markdown',
    editable,
    onCreate: ({ editor: currentEditor }) => {
      normalizeAnswerMath(currentEditor, value);
      syncActiveTable(currentEditor);
      if (currentEditor.isEditable  && focusOnCreate) currentEditor.commands.focus('end');
    },
    onUpdate: ({ editor: currentEditor }) => {
      onChange(currentEditor.getMarkdown());
      syncActiveTable(currentEditor);
    },
    onSelectionUpdate: ({ editor: currentEditor }) => syncActiveTable(currentEditor),
    editorProps: {
      attributes: {
        class: `lesson-rich-document whitespace-pre-wrap text-slate-800 outline-none ${compact ? 'min-h-10 text-sm leading-6' : 'min-h-32 text-base leading-7'}`,
        'aria-label': ariaLabel,
      },
    },
  });

  useEffect(() => {
    if (!editor || editor.getMarkdown() === value) return;
    editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false });
    normalizeAnswerMath(editor, value);
  }, [editor, value]);

  useEffect(() => {
    const nextTopic = toChatTopic(keyboardSubject ?? '');
    setKeyboardTopic(nextTopic);
    if (nextTopic === 'Tin học'
      || nextTopic === 'Tiếng Anh'
      || nextTopic === 'Lịch sử'
      || nextTopic === 'Ngữ văn') {
      setLatexTypingEnabled(false);
    }
  }, [keyboardSubject]);

  const toggleLatexTyping = () => {
    if (keyboardTopic === 'Tin học'
      || keyboardTopic === 'Tiếng Anh'
      || keyboardTopic === 'Lịch sử'
      || keyboardTopic === 'Ngữ văn') return;
    const enabled = !latexTypingEnabled;
    setLatexTypingEnabled(enabled);
    setKeyboardOpen(enabled);
  };

  return (
    <div
      className={`relative mt-2 rounded-xl border border-blue-500 bg-white shadow-sm focus-within:ring-2 focus-within:ring-blue-100 ${compact ? 'min-h-14 p-2' : 'min-h-32 p-3 sm:p-4'}`}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onBlur();
      }}
    >
      {editor ? (
        <>
          {editable  && (allowTables || keyboardSubject !== undefined)  && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5 border-b border-slate-100 pb-2">
              {allowTables  && (
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => editor.chain().focus().insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run()}
                  className="inline-flex items-center gap-1 rounded-md bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  aria-label="Chèn bảng 2 hàng, 2 cột"
                >
                  <Table2 className="h-3.5 w-3.5" /> Bảng
                </button>
              )}
              {keyboardSubject !== undefined  && (
                <KeyboardButton
                  open={keyboardOpen}
                  onClick={() => setKeyboardOpen((open) => !open)}
                />
              )}
              {keyboardSubject !== undefined  && (
                <LatexTypingButton
                  enabled={latexTypingEnabled}
                  onClick={toggleLatexTyping}
                  compact
                  disabled={keyboardTopic === 'Tin học'
                    || keyboardTopic === 'Tiếng Anh'
                    || keyboardTopic === 'Lịch sử'
                    || keyboardTopic === 'Ngữ văn'}
                />
              )}
              {allowTables  && activeTable  && (
                <>
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => editor.chain().focus().addRowAfter().run()}
                    className="rounded-md bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    aria-label="Thêm hàng"
                  >
                    + Hàng
                  </button>
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => editor.chain().focus().addColumnAfter().run()}
                    disabled={activeTable.columns >= maxAnswerTableColumns}
                    className="rounded-md bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label={`Thêm cột, tối đa ${maxAnswerTableColumns} cột`}
                  >
                    + Cột
                  </button>
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => editor.chain().focus().deleteRow().run()}
                    disabled={activeTable.rows <= 1}
                    className="rounded-md bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label="Xóa hàng"
                  >
                    − Hàng
                  </button>
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => editor.chain().focus().deleteColumn().run()}
                    disabled={activeTable.columns <= 1}
                    className="rounded-md bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label="Xóa cột"
                  >
                    − Cột
                  </button>
                  <span className="text-[0.6875rem] text-slate-400">{activeTable.columns}/{maxAnswerTableColumns} cột</span>
                </>
              )}
            </div>
          )}
          <EditorContent editor={editor} />
          {keyboardOpen  && keyboardSubject !== undefined  && (
            <MathKeyboardPanel
              chatTopic={keyboardTopic}
              allowTopicChange
              onTopicChange={setKeyboardTopic}
              onKeyPress={(key) => insertSubjectKeyboardKey(editor, keyboardTopic, key)}
            />
          )}
        </>
      ) : (
        <p role="status" className="text-sm text-slate-500">Đang mở trình chỉnh sửa câu trả lời...</p>
      )}
    </div>
  );
}
