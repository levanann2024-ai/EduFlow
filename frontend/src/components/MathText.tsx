import { Children, isValidElement, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';
import { Light as SyntaxHighlighter } from 'react-syntax-highlighter';
import pythonGrammar from 'react-syntax-highlighter/dist/esm/languages/hljs/python';
import sqlGrammar from 'react-syntax-highlighter/dist/esm/languages/hljs/sql';
import markupGrammar from 'react-syntax-highlighter/dist/esm/languages/hljs/xml';
import cssGrammar from 'react-syntax-highlighter/dist/esm/languages/hljs/css';
import javascriptGrammar from 'react-syntax-highlighter/dist/esm/languages/hljs/javascript';
import cppGrammar from 'react-syntax-highlighter/dist/esm/languages/hljs/cpp';
import { atomOneDark } from 'react-syntax-highlighter/dist/esm/styles/hljs';
import remarkGfm from 'remark-gfm';
import rehypeKatex from 'rehype-katex';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';
import { normalizeLessonMaterialMarkdown } from '@/utils/lessonMaterialMarkdown';
import { rehypeInlineMathLayout } from '@/utils/rehypeInlineMathLayout';
import {
  normalizeClosingCodeFenceLineBreaks,
  transformMarkdownProseOutsideCodeFences,
} from '@/utils/markdownCodeFences';

SyntaxHighlighter.registerLanguage('python', pythonGrammar);
SyntaxHighlighter.registerLanguage('sql', sqlGrammar);
SyntaxHighlighter.registerLanguage('xml', markupGrammar);
SyntaxHighlighter.registerLanguage('css', cssGrammar);
SyntaxHighlighter.registerLanguage('javascript', javascriptGrammar);
SyntaxHighlighter.registerLanguage('cpp', cppGrammar);

const CHAT_CODE_LANGUAGES: Record<string, { language: string; label: string }> = {
  py: { language: 'python', label: 'PYTHON' },
  python: { language: 'python', label: 'PYTHON' },
  sql: { language: 'sql', label: 'SQL' },
  mysql: { language: 'sql', label: 'MYSQL' },
  html: { language: 'xml', label: 'HTML' },
  css: { language: 'css', label: 'CSS' },
  js: { language: 'javascript', label: 'JS' },
  javascript: { language: 'javascript', label: 'JAVASCRIPT' },
  cpp: { language: 'cpp', label: 'C++' },
};

function ChatCodeBlock({ code, language }: { code: string; language?: string }) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const copyTimerRef = useRef<number | null>(null);
  const normalizedLanguage = language?.toLowerCase();
  const languageConfig = normalizedLanguage ? CHAT_CODE_LANGUAGES[normalizedLanguage] : undefined;

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
  }, []);

  const copyCode = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard API is unavailable.');
      await navigator.clipboard.writeText(code);
      setCopyState('copied');
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopyState('idle'), 2000);
    } catch (error) {
      console.error('Unable to copy chat code block.', error);
      setCopyState('error');
    }
  };

  return (
    <div className="my-2 max-w-full overflow-hidden rounded-lg bg-[#2b2d31]">
      <div className="flex items-center justify-between gap-3 rounded-t-lg border-b border-[#1e1f22] bg-[#1e1f22] px-3 py-1.5 text-[11px] text-[#949ba4]">
        <span className="font-semibold uppercase tracking-wide">{languageConfig?.label ?? (normalizedLanguage || 'CODE')}</span>
        <div className="flex items-center gap-2">
          {copyState === 'error'  && <span role="status" className="text-rose-300">Không thể chép</span>}
          <button
            type="button"
            onClick={() => void copyCode()}
            className="rounded px-2 py-1 font-medium text-[#949ba4] transition hover:bg-white/10 hover:text-[#dbdee1]"
          >
            {copyState === 'copied' ? 'Đã chép' : 'Copy'}
          </button>
        </div>
      </div>
      {languageConfig ? (
        <SyntaxHighlighter
          language={languageConfig.language}
          style={atomOneDark}
          customStyle={{
            margin: 0,
            maxWidth: '100%',
            overflowX: 'auto',
            border: '1px solid #1e1f22',
            borderRadius: '8px',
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
        <pre className="m-0 max-w-full overflow-x-auto rounded-lg border border-[#1e1f22] bg-[#2b2d31] px-4 py-3 font-mono text-[13px] leading-relaxed text-[#dbdee1]">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}

function markdownCodeText(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) => typeof child === 'string' || typeof child === 'number' ? String(child) : '')
    .join('');
}

const chatMarkdownComponents: Components = {
  code: ({ children }) => (
    <code className="rounded bg-slate-200 px-1.5 py-0.5 font-mono text-[0.9em] text-slate-900">
      {children}
    </code>
  ),
  pre: ({ children }) => {
    const codeElement = Children.toArray(children)
      .find((child) => isValidElement<{ className?: string; children?: ReactNode }>(child));
    if (!isValidElement<{ className?: string; children?: ReactNode }>(codeElement)) {
      return <pre className="max-w-full overflow-x-auto">{children}</pre>;
    }
    const language = codeElement.props.className?.match(/language-([^\s]+)/)?.[1];
    return <ChatCodeBlock code={markdownCodeText(codeElement.props.children).replace(/\n$/, '')} language={language} />;
  },
};

const compactMarkdownComponents = {
  p: ({ children }: { children?: React.ReactNode }) => (
    <p className="my-1 whitespace-pre-wrap leading-6">{children}</p>
  ),
  h1: ({ children }: { children?: React.ReactNode }) => (
    <h1 className="my-2 text-sm font-bold leading-5">{children}</h1>
  ),
  h2: ({ children }: { children?: React.ReactNode }) => (
    <h2 className="my-2 text-sm font-semibold leading-5">{children}</h2>
  ),
  h3: ({ children }: { children?: React.ReactNode }) => (
    <h3 className="my-2 text-sm font-semibold leading-5">{children}</h3>
  ),
  ul: ({ children }: { children?: React.ReactNode }) => (
    <ul className="my-1 list-disc space-y-0.5 pl-5">{children}</ul>
  ),
  ol: ({ children }: { children?: React.ReactNode }) => (
    <ol className="my-1 list-decimal space-y-0.5 pl-5">{children}</ol>
  ),
  li: ({ children }: { children?: React.ReactNode }) => (
    <li className="leading-6">{children}</li>
  ),
  hr: () => <hr className="my-2 border-violet-200" />,
};

const singleLineMarkdownComponents = {
  p: ({ children }: { children?: React.ReactNode }) => (
    <p className="my-0 truncate whitespace-nowrap leading-5">{children}</p>
  ),
};

const lessonMarkdownComponents = {
  p: ({ children }: { children?: React.ReactNode }) => (
    <p className="my-3 pl-4 whitespace-pre-wrap text-slate-700 leading-7">{children}</p>
  ),
  h1: ({ children }: { children?: React.ReactNode }) => (
    <h1 className="mt-7 border-b border-blue-100 pb-2 text-xl font-extrabold tracking-tight text-blue-950 first:mt-0 sm:text-2xl">{children}</h1>
  ),
  h2: ({ children }: { children?: React.ReactNode }) => (
    <h2 className="mt-7 border-b border-blue-100 pb-2 text-xl font-extrabold tracking-tight text-blue-950 first:mt-0 sm:text-2xl">{children}</h2>
  ),
  h3: ({ children }: { children?: React.ReactNode }) => (
    <h3 className="mt-5 border-l-2 border-blue-300 pl-3 text-base font-bold text-slate-900 sm:text-lg">{children}</h3>
  ),
  h4: ({ children }: { children?: React.ReactNode }) => (
    <h4 className="mt-4 pl-4 text-base font-semibold text-slate-900">{children}</h4>
  ),
  ul: ({ children }: { children?: React.ReactNode }) => (
    <ul className="my-3 list-disc space-y-1 pl-9">{children}</ul>
  ),
  ol: ({ children }: { children?: React.ReactNode }) => (
    <ol className="my-3 list-decimal space-y-1 pl-9">{children}</ol>
  ),
  li: ({ children }: { children?: React.ReactNode }) => (
    <li className="py-0.5 leading-7">{children}</li>
  ),
  table: ({ children }: { children?: React.ReactNode }) => (
    <div className="my-4 overflow-x-auto pl-4">
      <table className="min-w-full border-collapse text-left text-sm">{children}</table>
    </div>
  ),
  th: ({ children }: { children?: React.ReactNode }) => (
    <th className="border border-slate-300 bg-blue-50 px-3 py-2 font-semibold">{children}</th>
  ),
  td: ({ children }: { children?: React.ReactNode }) => (
    <td className="border border-slate-300 px-3 py-2 align-top">{children}</td>
  ),
};

function normalizeMathDelimiters(value: string) {
  return value
    .replace(/\\\$/g, '$')
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, formula: string) => `$${formula}$`)
    .replace(/\\\[([\s\S]*?)\\\]/g, (_, formula: string) => `$$${formula}$$`);
}

export function MathText({
  text,
  className = '',
  compact = false,
  singleLine = false,
  variant = 'default',
  enableGfm = false,
  plainCodeBlock = false,
}: {
  text: string;
  className?: string;
  compact?: boolean;
  singleLine?: boolean;
  variant?: 'default' | 'lesson';
  enableGfm?: boolean;
  plainCodeBlock?: boolean;
}) {
  const defaultComponents = singleLine
    ? singleLineMarkdownComponents
    : variant === 'lesson'
      ? lessonMarkdownComponents
      : compact
        ? compactMarkdownComponents
        : { p: ({ children }: { children?: React.ReactNode }) => <p className="my-0 whitespace-pre-wrap">{children}</p> };
  const markdownComponents = enableGfm
    ? { ...defaultComponents, ...chatMarkdownComponents }
    : defaultComponents;
  const markdownText = variant === 'lesson'
    ? normalizeLessonMaterialMarkdown(text)
    : text.replace(/\r\n?/g, '\n');
  const preparedMarkdown = normalizeClosingCodeFenceLineBreaks(markdownText);
  const renderedMarkdown = transformMarkdownProseOutsideCodeFences(preparedMarkdown, normalizeMathDelimiters);

  return (
    <div className={className}>
      {plainCodeBlock  && !text.includes('```') ? (
        <ChatCodeBlock code={text} />
      ) : (
      <ReactMarkdown
        remarkPlugins={variant === 'lesson' || enableGfm ? [remarkGfm, remarkMath] : [remarkMath]}
        rehypePlugins={[rehypeInlineMathLayout, rehypeKatex]}
        components={markdownComponents}
      >
        {renderedMarkdown}
      </ReactMarkdown>
      )}
    </div>
  );
}
