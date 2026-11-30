import { type Editor } from '@tiptap/core';
import { useEffect, useId, useState } from 'react';
import { Markdown } from '@tiptap/markdown';
import { EditorContent, useEditor } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { Sigma, Table2 } from 'lucide-react';
import { isLessonEditorDocument, normalizeLessonEditorMath } from '@/types/lessonEditor';
import { BlockMath, InlineMath } from './LessonMathExtensions';
import './LessonEditorContent.css';

const maxAnswerTableColumns = 8;

type FormulaDialogState =
  | {
    mode: 'edit';
    nodeType: 'inlineMath' | 'blockMath';
    display: boolean;
    value: string;
  }
  | {
    mode: 'insert';
    from: number;
    to: number;
    display: false;
    value: string;
  };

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

function formulaSource(latex: string, display: boolean) {
  return display ? `$$\n${latex}\n$$` : `$${latex}$`;
}

function parseFormulaSource(source: string, display: boolean) {
  const value = source.trim();
  if (display && value.startsWith('$$') && value.endsWith('$$')) {
    return value.slice(2, -2).trim();
  }
  if (!display && value.startsWith('$') && value.endsWith('$')) {
    return value.slice(1, -1).trim();
  }
  return value;
}

export function MathAnswerEditor({
  value,
  onChange,
  onBlur,
  editable,
  compact = false,
  allowTables = false,
  allowFormulaInsert = false,
  focusOnCreate = true,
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
  ariaLabel?: string;
}) {
  const formulaFieldId = `math-answer-latex-${useId()}`;
  const [formula, setFormula] = useState<FormulaDialogState | null>(null);
  const [formulaSelectionError, setFormulaSelectionError] = useState('');
  const [activeTable, setActiveTable] = useState<ReturnType<typeof activeTableDimensions>>(null);
  const syncActiveTable = (currentEditor: Editor) => {
    const dimensions = activeTableDimensions(currentEditor);
    setActiveTable((current) => (
      current?.rows === dimensions?.rows && current?.columns === dimensions?.columns
        ? current
        : dimensions
    ));
  };
  const editor = useEditor({
    extensions: [
      StarterKit,
      TableKit.configure({ table: { resizable: true }, tableCell: {}, tableHeader: {}, tableRow: {} }),
      InlineMath,
      BlockMath,
      Markdown,
    ],
    content: value,
    contentType: 'markdown',
    editable,
    onCreate: ({ editor: currentEditor }) => {
      normalizeAnswerMath(currentEditor, value);
      syncActiveTable(currentEditor);
      if (currentEditor.isEditable && focusOnCreate) currentEditor.commands.focus('end');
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
    if (!editor) return undefined;
    const handleSelectionUpdate = () => {
      if (!editor.isEditable) return;
      setFormulaSelectionError('');
      const { selection, doc } = editor.state;
      if (selection.toJSON().type !== 'node') return;
      const node = doc.nodeAt(selection.from);
      if (!node || !['inlineMath', 'blockMath'].includes(node.type.name)) return;
      const display = node.type.name === 'blockMath' || node.attrs.display === true;
      const latex = typeof node.attrs.latex === 'string' ? node.attrs.latex : '';
      setFormula({
        mode: 'edit',
        nodeType: node.type.name === 'blockMath' ? 'blockMath' : 'inlineMath',
        display,
        value: formulaSource(latex, display),
      });
    };
    editor.on('selectionUpdate', handleSelectionUpdate);
    return () => {
      editor.off('selectionUpdate', handleSelectionUpdate);
    };
  }, [editor]);

  const saveFormula = () => {
    if (!editor || !formula) return;
    const latex = parseFormulaSource(formula.value, formula.display);
    if (!latex) return;
    if (formula.mode === 'insert') {
      const inserted = editor.chain().focus().insertContentAt(
        { from: formula.from, to: formula.to },
        { type: 'inlineMath', attrs: { latex, display: false } },
      ).run();
      if (!inserted) return;
    } else {
      editor.chain().focus().updateAttributes(formula.nodeType, { latex }).run();
    }
    setFormula(null);
    setFormulaSelectionError('');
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
          {editable && (allowTables || allowFormulaInsert) && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5 border-b border-slate-100 pb-2">
              {allowFormulaInsert && (
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    const { selection } = editor.state;
                    if (!selection.empty && (
                      !selection.$from.sameParent(selection.$to)
                      || editor.state.doc.textBetween(selection.from, selection.to).includes('\n')
                    )) {
                      setFormulaSelectionError('Hãy bôi đen công thức trong cùng một dòng rồi chọn LaTeX.');
                      return;
                    }
                    const selectedText = editor.state.doc.textBetween(selection.from, selection.to);
                    setFormulaSelectionError('');
                    setFormula({
                      mode: 'insert',
                      from: selection.from,
                      to: selection.to,
                      display: false,
                      value: formulaSource(selectedText, false),
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  aria-label="Chuyển vùng chọn thành công thức LaTeX"
                >
                  <Sigma className="h-3.5 w-3.5" /> LaTeX
                </button>
              )}
              {allowTables && (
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
              {allowTables && activeTable && (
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
              {formulaSelectionError && <p role="alert" className="basis-full text-xs text-rose-700">{formulaSelectionError}</p>}
            </div>
          )}
          <EditorContent editor={editor} />
        </>
      ) : (
        <p role="status" className="text-sm text-slate-500">Đang mở trình chỉnh sửa câu trả lời...</p>
      )}
      {editable && !compact && (
        <p className="mt-2 text-[0.6875rem] text-slate-400">
          Công thức được hiển thị đã định dạng; nhấn vào công thức để sửa LaTeX.
        </p>
      )}
      {formula && (
        <div className="absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-slate-950/30 p-3">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={formula.mode === 'insert' ? 'Chèn công thức LaTeX' : 'Chỉnh sửa công thức LaTeX'}
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-4 shadow-xl"
          >
            <label htmlFor={formulaFieldId} className="mb-2 block text-sm font-semibold text-slate-800">
              Công thức LaTeX
            </label>
            <textarea
              id={formulaFieldId}
              autoFocus
              value={formula.value}
              onChange={(event) => setFormula({ ...formula, value: event.target.value })}
              rows={formula.display ? 5 : 2}
              className="input-field w-full font-mono text-sm"
              spellCheck={false}
            />
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" onClick={() => setFormula(null)} className="btn-outline">
                Hủy
              </button>
              <button type="button" onClick={saveFormula} className="btn-primary">
                {formula.mode === 'insert' ? 'Chèn công thức' : 'Áp dụng'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
