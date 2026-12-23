import { useMemo, useRef } from 'react';
import CodeMirror, { EditorView } from '@uiw/react-codemirror';
import { python } from '@codemirror/lang-python';
import { sql } from '@codemirror/lang-sql';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { indentUnit } from '@codemirror/language';
import { oneDark } from '@codemirror/theme-one-dark';

const chatCodeTheme = EditorView.theme({
  ' &': {
    backgroundColor: '#2b2d31',
    color: '#dbdee1',
    fontSize: '14px',
  },
  '.cm-content': {
    padding: '8px 12px',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    caretColor: '#dbdee1',
  },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#dbdee1' },
  '.cm-gutters': { backgroundColor: '#1e1f22', color: '#949ba4', border: 'none' },
}, { dark: true });

type CodeEditorLanguage = 'python' | 'mysql' | 'html' | 'css';

export function ChatCodeEditor({
  value,
  language,
  onChange,
  onPaste,
  onCreateEditor,
  placeholder,
  guideTarget,
  disabled,
  autoFocus,
}: {
  value: string;
  language: CodeEditorLanguage;
  onChange: (value: string) => void;
  onPaste: (event: ClipboardEvent) => void;
  onCreateEditor: (view: EditorView) => void;
  placeholder: string;
  guideTarget: string;
  disabled: boolean;
  autoFocus: boolean;
}) {
  const onPasteRef = useRef(onPaste);
  onPasteRef.current = onPaste;
  const extensions = useMemo(() => {
    const languageExtension = language === 'python'
      ? python()
      : language === 'mysql'
        ? sql()
        : language === 'html'
          ? html()
          : css();
    return [
      languageExtension,
      indentUnit.of('    '),
      oneDark,
      chatCodeTheme,
      EditorView.contentAttributes.of({ spellcheck: 'false', 'aria-label': placeholder }),
      EditorView.domEventHandlers({
        paste: (event) => {
          onPasteRef.current(event);
          return event.defaultPrevented;
        },
      }),
    ];
  }, [language, placeholder]);

  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      onCreateEditor={onCreateEditor}
      extensions={extensions}
      basicSetup={{
        lineNumbers: false,
        foldGutter: false,
        highlightActiveLine: false,
        highlightActiveLineGutter: false,
        autocompletion: false,
      }}
      theme="none"
      placeholder={placeholder}
      minHeight="40px"
      maxHeight="70vh"
      indentWithTab
      editable={!disabled}
      aria-label={placeholder}
      data-guide-target={guideTarget}
      className="w-full overflow-y-auto rounded-b-xl text-sm"
      autoFocus={autoFocus}
    />
  );
}
