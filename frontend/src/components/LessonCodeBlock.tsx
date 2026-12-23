import { CodeBlock } from '@tiptap/extension-code-block';
import { NodeViewContent, ReactNodeViewRenderer, NodeViewWrapper } from '@tiptap/react';
import type { NodeViewProps } from '@tiptap/react';
import CodeMirror, { EditorView } from '@uiw/react-codemirror';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { python } from '@codemirror/lang-python';
import { sql } from '@codemirror/lang-sql';
import { indentUnit } from '@codemirror/language';
import { oneDark } from '@codemirror/theme-one-dark';
import { X } from 'lucide-react';
import { useMemo } from 'react';
import { Light as SyntaxHighlighter } from 'react-syntax-highlighter';
import pythonGrammar from 'react-syntax-highlighter/dist/esm/languages/hljs/python';
import sqlGrammar from 'react-syntax-highlighter/dist/esm/languages/hljs/sql';
import markupGrammar from 'react-syntax-highlighter/dist/esm/languages/hljs/xml';
import cssGrammar from 'react-syntax-highlighter/dist/esm/languages/hljs/css';
import { atomOneDark } from 'react-syntax-highlighter/dist/esm/styles/hljs';

SyntaxHighlighter.registerLanguage('python', pythonGrammar);
SyntaxHighlighter.registerLanguage('sql', sqlGrammar);
SyntaxHighlighter.registerLanguage('html', markupGrammar);
SyntaxHighlighter.registerLanguage('css', cssGrammar);

const CODE_LANGUAGES = {
  python: { label: 'PYTHON', syntax: python, highlight: 'python' },
  mysql: { label: 'MYSQL', syntax: sql, highlight: 'sql' },
  html: { label: 'HTML', syntax: html, highlight: 'html' },
  css: { label: 'CSS', syntax: css, highlight: 'css' },
} as const;

const codeMirrorTheme = EditorView.theme({
  ' &': {
    backgroundColor: '#2b2d31',
    color: '#dbdee1',
    fontSize: '14px',
  },
  '.cm-content': {
    minHeight: '40px',
    padding: '8px 12px',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    caretColor: '#dbdee1',
  },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#dbdee1' },
  '.cm-gutters': { backgroundColor: '#1e1f22', color: '#949ba4', border: 'none' },
  '.cm-scroller': { overflow: 'auto' },
}, { dark: true });

function LessonCodeBlockView({ node, editor, getPos, deleteNode }: NodeViewProps) {
  const language = typeof node.attrs.language === 'string' ? node.attrs.language : '';
  const config = CODE_LANGUAGES[language as keyof typeof CODE_LANGUAGES];
  const code = node.textContent;
  const extensions = useMemo(() => [
    ...(config ? [config.syntax()] : []),
    indentUnit.of('    '),
    oneDark,
    codeMirrorTheme,
    EditorView.contentAttributes.of({ spellcheck: 'false' }),
  ], [config]);

  const updateCode = (value: string) => {
    const position = getPos();
    if (typeof position !== 'number') return;
    const currentNode = editor.state.doc.nodeAt(position);
    if (!currentNode || currentNode.type !== node.type || value === currentNode.textContent) return;
    const contentStart = position + 1;
    const contentEnd = position + currentNode.nodeSize - 1;
    const transaction = editor.state.tr.replaceWith(
      contentStart,
      contentEnd,
      value ? editor.schema.text(value) : [],
    );
    editor.view.dispatch(transaction);
  };

  return (
    <NodeViewWrapper
      as="div"
      contentEditable={false}
      className="my-2 max-w-full overflow-hidden rounded-lg border border-[#1e1f22] bg-[#2b2d31]"
      data-language={language || 'code'}
    >
      <div className="flex h-8 items-center justify-between rounded-t-lg border-b border-[#1e1f22] bg-[#1e1f22] px-3 text-[11px] font-semibold tracking-wide text-[#949ba4]">
        <span>{config?.label ?? (language ? language.toUpperCase() : 'CODE')}</span>
        {editor.isEditable  && (
          <button
            type="button"
            aria-label="Xóa khung code"
            title="Xóa khung code"
            data-code-block-delete
            onPointerDown={(event) => event.preventDefault()}
            onClick={deleteNode}
            className="rounded p-0.5 transition hover:bg-white/10 hover:text-[#dbdee1]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {editor.isEditable ? (
        <CodeMirror
          value={code}
          onChange={updateCode}
          extensions={extensions}
          basicSetup={{
            lineNumbers: false,
            foldGutter: false,
            highlightActiveLine: false,
            highlightActiveLineGutter: false,
            autocompletion: false,
          }}
          theme="none"
          minHeight="40px"
          maxHeight="70vh"
          indentWithTab
          editable={editor.isEditable}
          className="w-full overflow-y-auto rounded-b-lg text-sm"
        />
      ) : config ? (
        <SyntaxHighlighter
          language={config.highlight}
          style={atomOneDark}
          customStyle={{
            margin: 0,
            maxWidth: '100%',
            overflowX: 'auto',
            border: 'none',
            borderRadius: '0 0 8px 8px',
            padding: '0.875rem 1rem',
            background: '#2b2d31',
            color: '#dbdee1',
            fontSize: '0.8125rem',
            lineHeight: 1.6,
          }}
        >
          {code}
        </SyntaxHighlighter>
      ) : (
        <pre className="m-0 max-w-full overflow-x-auto px-4 py-3 font-mono text-[13px] leading-relaxed text-[#dbdee1]">
          <code>{code}</code>
        </pre>
      )}
      <NodeViewContent className="hidden" />
    </NodeViewWrapper>
  );
}

export const LessonCodeBlock = CodeBlock.extend({
  addNodeView() {
    return ReactNodeViewRenderer(LessonCodeBlockView, {
      stopEvent: ({ event }) => event.target instanceof Element
         && (event.target.closest('.cm-editor, [data-code-block-delete]') !== null),
    });
  },
}).configure({
  enableTabIndentation: true,
  tabSize: 4,
});
