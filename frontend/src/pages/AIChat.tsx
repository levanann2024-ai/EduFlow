import { lazy, Suspense, useState, useRef, useEffect, useCallback } from 'react';
import { ArrowLeft, ArrowUpDown, Camera, CircleHelp, Star, Maximize2, Minimize2, Mic, MicOff, PanelLeftClose, PanelLeftOpen, Paperclip, Plus, Send, Sparkles, Trash2, X } from 'lucide-react';
import { CHAT_TOPIC_OPTIONS, KeyboardButton, LatexTypingButton, MathKeyboardPanel, MATH_KEY_LATEX, MATH_KEY_TEMPLATES, toChatTopic, type ChatTopic } from '@/components/SubjectKeyboard';
import type { EditorView } from '@codemirror/view';
import type { MathfieldElement } from 'mathlive';
import type { ChatMessage, Role } from '@/types';
import { getPendingChatRequest, type PendingChatRequest } from './aiChatRequestState';
import { useSavedItems } from '@/pages/student/savedItems';
import { MathText } from '@/components/MathText';
import { authenticatedFetch } from '@/auth/authApi';
import type { AuthUser } from '@/auth/authApi';
import { getTeacherHonorific } from '@/auth/teacherHonorific';
import { recordStudentLearningActivity } from '@/api/studentLearningActivity';
import { readExplanationStyle, readUserSettings, saveUserSettings, type ExplanationStyle } from '@/settings/userSettings';
import { useSpeechInput } from '@/hooks/useSpeechInput';
import { useAppLanguage } from '@/i18n/AppLanguageContext';
import { t } from '@/i18n/i18n';
import { transformMarkdownProseOutsideCodeFences } from '@/utils/markdownCodeFences';
import { serializeComposerParts, type CodeEditorLanguage, type ComposerPart } from '@/utils/chatComposer';
import 'katex/dist/katex.min.css';
import 'mathlive/fonts.css';
import './AIChat.css';

const ChatCodeEditor = lazy(() => import('@/components/ChatCodeEditor').then((module) => ({
  default: module.ChatCodeEditor,
})));

type ActiveComposerPart = { id: string; type: ComposerPart['type'] };

function isPlainTextTopic(topic: ChatTopic | '') {
  return topic === 'Tiếng Anh' || topic === 'Lịch sử' || topic === 'Ngữ văn';
}

let composerPartSequence = 0;

function createTextPart(value = ''): ComposerPart {
  return { id: `composer-text-${++composerPartSequence}`, type: 'text', value };
}

function createCodePart(language: CodeEditorLanguage): ComposerPart {
  return { id: `composer-code-${++composerPartSequence}`, type: 'code', language, value: '' };
}

const CODE_EDITOR_LANGUAGES: { value: CodeEditorLanguage; label: string; iconSrc: string }[] = [
  { value: 'python', label: 'Python', iconSrc: '/icons/code/python.png' },
  { value: 'mysql', label: 'MySQL', iconSrc: '/icons/code/mysql.png' },
  { value: 'html', label: 'HTML', iconSrc: '/icons/code/html5.png' },
  { value: 'css', label: 'CSS', iconSrc: '/icons/code/css3.png' },
];

function ChatTopicSelector({
  value,
  onChange,
  disabled,
}: {
  value: ChatTopic | '';
  onChange: (topic: ChatTopic | '') => void;
  disabled: boolean;
}) {
  return (
    <select
      data-guide-target="shared-ai-chat-topic"
      aria-label="Chủ đề trò chuyện"
      title="Chọn chủ đề trò chuyện"
      value={value}
      onChange={(event) => onChange(toChatTopic(event.target.value))}
      disabled={disabled}
      className="hidden h-10 w-[270px] max-w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100 disabled:opacity-50 md:block"
    >
      <option value="">Tự động nhận diện</option>
      {CHAT_TOPIC_OPTIONS.map((topic) => <option key={topic} value={topic}>{topic}</option>)}
    </select>
  );
}

function SpeechButton({
  speech,
  disabled,
  guideTarget,
}: {
  speech: ReturnType<typeof useSpeechInput>;
  disabled: boolean;
  guideTarget?: string;
}) {
  const language = useAppLanguage();
  const label = speech.listening
    ? t(language, "Dừng nhập giọng nói")
    : t(language, "Nhập bằng giọng nói");
  return (
    <button
      type="button"
      data-guide-target={guideTarget}
      onClick={speech.toggle}
      disabled={disabled || speech.stopping}
      aria-label={label}
      aria-pressed={speech.listening}
      title={label}
      className={`shrink-0 rounded-xl p-2.5 transition-colors disabled:opacity-50 ${speech.listening ? 'bg-blue-100 text-blue-700' : 'text-slate-400 hover:bg-slate-100 hover:text-slate-600'}`}
    >
      {speech.listening ? <MicOff className="h-5 w-5" aria-hidden="true" /> : <Mic className="h-5 w-5" aria-hidden="true" />}
    </button>
  );
}

function escapeLatexText(value: string) {
  const escapedCharacters: Record<string, string> = {
    '\\': '\\textbackslash{}',
    '{': '\\{',
    '}': '\\}',
    '#': '\\#',
    '$': '\\$',
    '%': '\\%',
    ' &': '\\ &',
    '_': '\\_',
    '~': '\\textasciitilde{}',
    '^': '\\textasciicircum{}',
  };
  return value.replace(/[\\{}#$% &_~^]/g, (character) => escapedCharacters[character]);
}

function toMathFieldValue(value: string) {
  const trimmedValue = value.trim();
  if (!trimmedValue) return '';
  if (trimmedValue.startsWith('\\(')  && trimmedValue.endsWith('\\)')) {
    return trimmedValue.slice(2, -2);
  }
  if (/\\[a-zA-Z]+|[{}_^]/.test(trimmedValue)) return trimmedValue;
  return `\\text{${escapeLatexText(trimmedValue)}}`;
}

function serializeMathFieldValue(value: string) {
  const trimmedValue = value.trim();
  const textModeValue = trimmedValue.match(/^\$\s*(\\text\{[\s\S]*\})\s*\$$/)?.[1] ?? trimmedValue;
  return textModeValue.replace(/\\placeholder\{\}/g, '?');
}

function mathFieldValueToPlainText(value: string) {
  const serializedValue = serializeMathFieldValue(value);
  if (serializedValue.startsWith('\\text{')) {
    const textEnd = findLatexGroupEnd(serializedValue, '\\text{'.length);
    if (textEnd === serializedValue.length - 1) {
      return unescapeLatexText(serializedValue.slice('\\text{'.length, textEnd));
    }
  }
  return unescapeLatexText(serializedValue);
}

function deleteEmptyOxidationStateAtStart(field: MathfieldElement) {
  const value = field.getValue('latex-unstyled').trim();
  const isEmptyOxidationState = /^\\overset\{(?:\\placeholder\{\})?\}\{(?:x|\\mathit\{x\})\}$/.test(value);
  if (
    !field.selectionIsCollapsed
    || field.position < field.lastOffset - 1
    || !isEmptyOxidationState
  ) return false;

  field.select();
  field.executeCommand('deleteBackward');
  return true;
}

function moveToNextIsotopePart(field: MathfieldElement) {
  const isotopeStart = Number(field.dataset.isotopeStart);
  if (!Number.isInteger(isotopeStart)) return false;

  const isotopeValue = field.getValue(isotopeStart, field.lastOffset, 'latex-unstyled');
  const isotopeMatch = isotopeValue.match(/^\{\}_\{(\\placeholder\{\}|\d*)\}\^\{(\\placeholder\{\}|\d*)\}/);
  if (!isotopeMatch) return false;

  const getScriptLength = (value: string) => value === '\\placeholder{}' || !value
    ? 1
    : Array.from(value).length;
  const atomicNumberLength = getScriptLength(isotopeMatch[1]);
  const massNumberLength = getScriptLength(isotopeMatch[2]);
  const position = field.position - isotopeStart;
  const atomicNumberStart = 3;
  const atomicNumberEnd = atomicNumberStart + atomicNumberLength;
  const massNumberStart = atomicNumberEnd + 1;
  const massNumberEnd = massNumberStart + massNumberLength;
  const isInMassNumber = position >= massNumberStart  && position <= massNumberEnd;
  const isInAtomicNumber = position >= atomicNumberStart  && position <= atomicNumberEnd;
  if (isInMassNumber) {
    field.executeCommand('moveToPreviousPlaceholder');
  } else if (isInAtomicNumber) {
    field.executeCommand('moveToNextPlaceholder');
  } else {
    return false;
  }

  const [range] = field.selection.ranges;
  if (range  && range[0] !== range[1]) field.position = range[1];
  return true;
}

function isEmptyMathFieldValue(value: string) {
  const trimmedValue = value.trim();
  return !trimmedValue
    || trimmedValue === '\\text{}'
    || /^\$\s*\\text\{\s*\}\s*\$$/.test(trimmedValue);
}

function stripMathBoundaryDelimiters(value: string) {
  return value
    .trim()
    .replace(/^(?:(?:\\\$|\$)\s*)+/, '')
    .replace(/(?:\s*(?:\\\$|\$))+$/, '')
    .trim();
}

function unescapeLatexText(value: string) {
  return value
    .replace(/\\textbackslash\{\}/g, '\\')
    .replace(/\\textasciitilde\{\}/g, '~')
    .replace(/\\textasciicircum\{\}/g, '^')
    .replace(/\\([{}#$% &_])/g, '$1');
}

function findLatexGroupEnd(value: string, startIndex: number) {
  let depth = 1;
  for (let index = startIndex; index < value.length; index += 1) {
    if (value[index] === '\\') {
      index += 1;
    } else if (value[index] === '{') {
      depth += 1;
    } else if (value[index] === '}'  && --depth === 0) {
      return index;
    }
  }
  return -1;
}

function formatLatexTextGroup(value: string) {
  const normalizedValue = stripMathBoundaryDelimiters(value);
  const segments: string[] = [];
  let textStart = 0;
  let mathStart = -1;
  let hasDelimitedMath = false;
  for (let index = 0; index < normalizedValue.length; index += 1) {
    if (normalizedValue[index] === '\\') {
      index += 1;
    } else if (normalizedValue[index] === '$') {
      if (mathStart < 0) {
        const plainText = unescapeLatexText(normalizedValue.slice(textStart, index));
        if (plainText) segments.push(plainText);
        mathStart = index + 1;
      } else {
        const formula = normalizedValue.slice(mathStart, index).trim();
        if (formula) segments.push(`\\(${formula}\\)`);
        textStart = index + 1;
        mathStart = -1;
        hasDelimitedMath = true;
      }
    }
  }
  if (mathStart < 0) {
    const remainingText = normalizedValue.slice(textStart);
    if (!hasDelimitedMath) {
      const mathCommand = /\\(?:sqrt|[dt]?frac|sum|prod|int|lim|sin|cos|tan|log|ln|cdot|times|div|alpha|beta|gamma|pi|theta|leq|geq|neq|approx|infty|left|right)\b/.exec(remainingText);
      const equation = /[A-Za-z](?:_\{[^}]+\}|\^[^=]+)?\s*(?:=|\\(?:leq|geq|neq)|[<>])\s*[-+]?\d/.exec(remainingText);
      const formulaStart = Math.min(
        mathCommand?.index ?? Number.POSITIVE_INFINITY,
        equation?.index ?? Number.POSITIVE_INFINITY,
      );
      if (Number.isFinite(formulaStart)) {
        const prose = unescapeLatexText(
          remainingText.slice(0, formulaStart).replace(/\\(?:displaystyle|textstyle)\s*$/, ''),
        ).trim();
        const formula = remainingText.slice(formulaStart).trim();
        if (formula  && (!prose || /[\p{L}\p{M}]{2,}/u.test(prose))) {
          if (prose) segments.push(`${prose} `);
          segments.push(`\\(${formula}\\)`);
          return segments.join('');
        }
      }
    }
    const plainText = unescapeLatexText(remainingText);
    if (plainText) segments.push(plainText);
  } else {
    const unmatchedText = unescapeLatexText(`$${normalizedValue.slice(mathStart)}`);
    if (unmatchedText) segments.push(unmatchedText);
  }
  return segments.join('');
}

function formatChatMessageContent(value: string, renderAsMath: boolean) {
  if (!renderAsMath || value.includes('```')) return value;
  return transformMarkdownProseOutsideCodeFences(value, formatChatMessageText);
}

function formatChatMessageText(value: string) {
  const normalizedValue = stripMathBoundaryDelimiters(value);
  if (!normalizedValue) return '';
  const segments: string[] = [];
  let lastIndex = 0;
  let searchIndex = 0;
  while (searchIndex < normalizedValue.length) {
    const textStart = normalizedValue.indexOf('\\text{', searchIndex);
    if (textStart < 0) break;
    const contentStart = textStart + '\\text{'.length;
    const textEnd = findLatexGroupEnd(normalizedValue, contentStart);
    if (textEnd < 0) break;
    const mathBeforeText = normalizedValue.slice(lastIndex, textStart);
    if (mathBeforeText) segments.push(`\\(${mathBeforeText}\\)`);
    const plainText = formatLatexTextGroup(normalizedValue.slice(contentStart, textEnd));
    if (plainText) segments.push(plainText);
    lastIndex = textEnd + 1;
    searchIndex = lastIndex;
  }
  const mathAfterText = normalizedValue.slice(lastIndex);
  if (mathAfterText) segments.push(`\\(${mathAfterText}\\)`);
  if (segments.length) return segments.join('');

  const mathCommand = /\\(?:sqrt|[dt]?frac|sum|prod|int|lim|sin|cos|tan|log|ln|cdot|times|div|alpha|beta|gamma|pi|theta|leq|geq|neq|approx|infty|left|right)\b/.exec(normalizedValue);
  const equation = /[A-Za-z](?:_\{[^}]+\}|\^[^=]+)?\s*(?:=|\\(?:leq|geq|neq)|[<>])\s*[-+]?\d/.exec(normalizedValue);
  const formulaStart = Math.min(
    mathCommand?.index ?? Number.POSITIVE_INFINITY,
    equation?.index ?? Number.POSITIVE_INFINITY,
  );
  const prosePrefix = normalizedValue.slice(0, formulaStart);
  const trimmedProsePrefix = prosePrefix.trim();
  const looksLikeProse = (
    /\s/.test(prosePrefix)  && /[\p{L}\p{M}]{2,}/u.test(trimmedProsePrefix)
  ) || /^[\p{L}\p{M}]{3,}$/u.test(trimmedProsePrefix);
  if (
    Number.isFinite(formulaStart)
     && looksLikeProse
  ) {
    return `${trimmedProsePrefix} \\(${normalizedValue.slice(formulaStart).trim()}\\)`;
  }
  return segments.length ? segments.join('') : `\\(${normalizedValue}\\)`;
}

function splitChatMessageProseAndMath(value: string) {
  let normalizedValue = value.trim()
    .replace(/^\s*\\\(([\s\S]*)\\\)\s*$/, '$1')
    .replace(/^\s*\\\[([\s\S]*)\\\]\s*$/, '$1');
  if (normalizedValue.startsWith('\\text{')) {
    const textEnd = findLatexGroupEnd(normalizedValue, '\\text{'.length);
    if (textEnd >= 0) {
      normalizedValue = `${normalizedValue.slice('\\text{'.length, textEnd)}${normalizedValue.slice(textEnd + 1)}`;
    }
  }
  normalizedValue = stripMathBoundaryDelimiters(normalizedValue);
  const mathCommand = /\\(?:sqrt|[dt]?frac|sum|prod|int|lim|sin|cos|tan|log|ln|cdot|times|div|alpha|beta|gamma|pi|theta|leq|geq|neq|approx|infty|left|right)\b/.exec(normalizedValue);
  const equation = /[A-Za-z](?:_\{[^}]+\}|\^[^=]+)?\s*(?:=|\\(?:leq|geq|neq)|[<>])\s*[-+]?\d/.exec(normalizedValue);
  const formulaStart = Math.min(
    mathCommand?.index ?? Number.POSITIVE_INFINITY,
    equation?.index ?? Number.POSITIVE_INFINITY,
  );
  if (!Number.isFinite(formulaStart)) return null;

  const prose = unescapeLatexText(
    normalizedValue.slice(0, formulaStart).replace(/\\(?:displaystyle|textstyle)\s*$/, ''),
  ).replace(/(?:\\\$|\$)+$/, '').trim();
  const formula = stripMathBoundaryDelimiters(normalizedValue.slice(formulaStart));
  if (!formula || (prose  && !/[\p{L}\p{M}]{2,}/u.test(prose))) return null;
  return { prose, formula };
}

function TinHocComposer({
  parts,
  onPartChange,
  onInsertCodeBlock,
  onRemoveCodeBlock,
  onPaste,
  placeholder,
  guideTarget,
  disabled,
  codeInputRef,
  codeEditorRef,
  textareasRef,
  editorsRef,
  activePartRef,
  autoFocusPartId,
  onAutoFocusHandled,
}: {
  parts: ComposerPart[];
  onPartChange: (partId: string, value: string) => void;
  onInsertCodeBlock: (language: CodeEditorLanguage) => void;
  onRemoveCodeBlock: (partId: string) => void;
  onPaste: (event: ClipboardEvent) => void;
  placeholder: string;
  guideTarget: string;
  disabled: boolean;
  codeInputRef: { current: HTMLTextAreaElement | null };
  codeEditorRef: { current: EditorView | null };
  textareasRef: { current: Map<string, HTMLTextAreaElement> };
  editorsRef: { current: Map<string, EditorView> };
  activePartRef: { current: ActiveComposerPart | null };
  autoFocusPartId: string | null;
  onAutoFocusHandled: (partId: string) => void;
}) {
  const resizeDragRef = useRef<{ pointerId: number; startY: number; startHeight: number; partId: string } | null>(null);
  const manuallyResizedPartsRef = useRef(new Set<string>());

  const focusTextPart = useCallback((partId: string, element: HTMLTextAreaElement) => {
    activePartRef.current = { id: partId, type: 'text' };
    codeInputRef.current = element;
    codeEditorRef.current = null;
  }, [activePartRef, codeEditorRef, codeInputRef]);

  const focusCodePart = useCallback((partId: string) => {
    activePartRef.current = { id: partId, type: 'code' };
    codeInputRef.current = null;
    codeEditorRef.current = editorsRef.current.get(partId) ?? null;
  }, [activePartRef, codeEditorRef, codeInputRef, editorsRef]);

  const getActiveResizableInput = () => {
    const activePart = activePartRef.current;
    if (!activePart) return null;
    return activePart.type === 'text'
      ? textareasRef.current.get(activePart.id) ?? null
      : editorsRef.current.get(activePart.id)?.dom ?? null;
  };

  useEffect(() => {
    const partIds = new Set(parts.map((part) => part.id));
    for (const partId of textareasRef.current.keys()) {
      if (!partIds.has(partId)) textareasRef.current.delete(partId);
    }
    for (const partId of editorsRef.current.keys()) {
      if (!partIds.has(partId)) editorsRef.current.delete(partId);
    }
  }, [editorsRef, parts, textareasRef]);

  useEffect(() => {
    if (!autoFocusPartId) return;
    const textarea = textareasRef.current.get(autoFocusPartId);
    if (textarea) {
      focusTextPart(autoFocusPartId, textarea);
      textarea.focus();
      onAutoFocusHandled(autoFocusPartId);
      return;
    }
    const editor = editorsRef.current.get(autoFocusPartId);
    if (editor) {
      focusCodePart(autoFocusPartId);
      editor.focus();
      onAutoFocusHandled(autoFocusPartId);
    }
  }, [autoFocusPartId, editorsRef, focusCodePart, focusTextPart, onAutoFocusHandled, textareasRef]);

  return (
    <div className="relative min-w-0 max-h-[70vh] flex-1 overflow-y-auto rounded-xl border border-slate-200 bg-white transition focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-100">
      <div className="sticky top-0 z-10 flex min-h-10 items-center gap-1 overflow-x-auto border-b border-slate-100 bg-white px-2 py-1.5 pr-14">
        {CODE_EDITOR_LANGUAGES.map((language) => (
          <button
            key={language.value}
            type="button"
            aria-label={`Chèn khung code ${language.label}`}
            title={`Chèn khung code ${language.label} tại vị trí con trỏ`}
            disabled={disabled}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => onInsertCodeBlock(language.value)}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
          >
            <img src={language.iconSrc} alt="" aria-hidden="true" className="h-5 w-5 shrink-0 object-contain" />
            {language.label}
          </button>
        ))}
        <button
          type="button"
          disabled={disabled}
          aria-label="Kéo lên hoặc xuống để chỉnh chiều cao khung đang nhập"
          title="Kéo lên hoặc xuống để chỉnh chiều cao khung đang nhập"
          onPointerDown={(event) => {
            const activePart = activePartRef.current;
            const field = getActiveResizableInput();
            if (!activePart || !field) return;
            event.preventDefault();
            resizeDragRef.current = {
              pointerId: event.pointerId,
              startY: event.clientY,
              startHeight: field.getBoundingClientRect().height,
              partId: activePart.id,
            };
            manuallyResizedPartsRef.current.add(activePart.id);
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const drag = resizeDragRef.current;
            const field = getActiveResizableInput();
            if (!drag || drag.pointerId !== event.pointerId || !field) return;
            const maxHeight = Math.max(40, window.innerHeight * 0.7);
            const height = Math.max(40, Math.min(maxHeight, drag.startHeight + drag.startY - event.clientY));
            field.style.height = `${height}px`;
          }}
          onPointerUp={(event) => {
            if (resizeDragRef.current?.pointerId !== event.pointerId) return;
            resizeDragRef.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
          }}
          onPointerCancel={() => { resizeDragRef.current = null; }}
          className="absolute right-2 top-2 inline-flex h-6 w-9 touch-none items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 shadow-sm transition hover:border-blue-300 hover:text-blue-600 active:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      <div className="flex flex-col">
        {parts.map((part, index) => {
          if (part.type === 'text') {
            return (
              <textarea
                key={part.id}
                ref={(element) => {
                  if (element) textareasRef.current.set(part.id, element);
                  else {
                    const previousElement = textareasRef.current.get(part.id);
                    textareasRef.current.delete(part.id);
                    if (codeInputRef.current === previousElement) codeInputRef.current = null;
                  }
                }}
                value={part.value}
                onChange={(event) => {
                  const textarea = event.currentTarget;
                  if (!manuallyResizedPartsRef.current.has(part.id)) {
                    textarea.style.height = 'auto';
                    const maxHeight = Math.min(window.innerHeight * 0.7, 7 * 24 + 16);
                    textarea.style.height = `${Math.max(40, Math.min(textarea.scrollHeight, maxHeight))}px`;
                  }
                  onPartChange(part.id, textarea.value);
                }}
                autoFocus={autoFocusPartId === part.id}
                onFocus={(event) => {
                  focusTextPart(part.id, event.currentTarget);
                  if (autoFocusPartId === part.id) onAutoFocusHandled(part.id);
                }}
                onPaste={(event) => onPaste(event.nativeEvent)}
                onKeyDown={(event) => {
                  if (event.key !== 'Tab') return;
                  event.preventDefault();
                  const textarea = event.currentTarget;
                  const start = textarea.selectionStart;
                  const end = textarea.selectionEnd;
                  textarea.setRangeText('    ', start, end, 'end');
                  if (!manuallyResizedPartsRef.current.has(part.id)) {
                    textarea.style.height = 'auto';
                    textarea.style.height = `${Math.max(40, textarea.scrollHeight)}px`;
                  }
                  onPartChange(part.id, textarea.value);
                }}
                aria-label={placeholder}
                placeholder={index === 0 ? placeholder : 'Nhập nội dung bên ngoài khung code...'}
                data-guide-target={index === 0 ? guideTarget : undefined}
                disabled={disabled}
                rows={1}
                spellCheck={false}
                className="block min-h-10 max-h-[70vh] w-full resize-none overflow-y-auto whitespace-pre-wrap break-words bg-transparent px-3 py-2 font-sans text-sm leading-6 text-slate-800 outline-none placeholder:text-slate-400 disabled:opacity-70"
              />
            );
          }

          return (
            <div key={part.id} className="mx-2 my-1 overflow-hidden rounded-lg border border-[#1e1f22] bg-[#2b2d31]">
              <div className="flex h-8 items-center justify-between bg-[#1e1f22] px-3 text-[10px] font-semibold uppercase tracking-wide text-[#949ba4]">
                <span>{CODE_EDITOR_LANGUAGES.find((language) => language.value === part.language)?.label ?? part.language}</span>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={`Xóa khung code ${part.language}`}
                  title="Xóa khung code"
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => onRemoveCodeBlock(part.id)}
                  className="rounded p-0.5 transition hover:bg-white/10 hover:text-[#dbdee1] disabled:opacity-50"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div onFocusCapture={() => focusCodePart(part.id)}>
                <Suspense fallback={<div className="min-h-10 px-3 py-2 text-sm text-[#949ba4]">Đang tải trình soạn thảo...</div>}>
                  <ChatCodeEditor
                    value={part.value}
                    language={part.language}
                    onChange={(value) => onPartChange(part.id, value)}
                    onPaste={onPaste}
                    onCreateEditor={(view) => {
                      editorsRef.current.set(part.id, view);
                      if (autoFocusPartId === part.id) {
                        focusCodePart(part.id);
                        view.focus();
                        onAutoFocusHandled(part.id);
                      }
                    }}
                    placeholder={`Nhập code ${part.language}...`}
                    guideTarget={guideTarget}
                    disabled={disabled}
                    autoFocus={autoFocusPartId === part.id}
                  />
                </Suspense>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ChatMathInput({
  fieldRef,
  codeInputRef,
  codeEditorRef,
  composerParts,
  onComposerPartChange,
  onInsertCodeBlock,
  onRemoveCodeBlock,
  composerTextareasRef,
  composerEditorsRef,
  activeComposerPartRef,
  autoFocusPartId,
  onAutoFocusHandled,
  value,
  onChange,
  onSend,
  onPaste,
  placeholder,
  guideTarget,
  disabled,
  latexTypingEnabled,
  codeMode,
  plainTextMode,
}: {
  fieldRef: { current: MathfieldElement | null };
  codeInputRef: { current: HTMLTextAreaElement | null };
  codeEditorRef: { current: EditorView | null };
  composerParts: ComposerPart[];
  onComposerPartChange: (partId: string, value: string) => void;
  onInsertCodeBlock: (language: CodeEditorLanguage) => void;
  onRemoveCodeBlock: (partId: string) => void;
  composerTextareasRef: { current: Map<string, HTMLTextAreaElement> };
  composerEditorsRef: { current: Map<string, EditorView> };
  activeComposerPartRef: { current: ActiveComposerPart | null };
  autoFocusPartId: string | null;
  onAutoFocusHandled: (partId: string) => void;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onPaste: (event: ClipboardEvent) => void;
  placeholder: string;
  guideTarget: string;
  disabled: boolean;
  latexTypingEnabled: boolean;
  codeMode: boolean;
  plainTextMode: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const callbacksRef = useRef({ onChange, onSend, onPaste });
  callbacksRef.current = { onChange, onSend, onPaste };
  const textInputManuallyResizedRef = useRef(false);
  const resizeTextFieldRef = useRef<(resetExpected?: boolean) => void>(() => {});
  const markTextFieldManuallyResizedRef = useRef<() => void>(() => {});
  const resizeDragRef = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(null);
  const manuallyResizedPlainTextRef = useRef(false);
  const valueRef = useRef(value);
  valueRef.current = value;
  const latexTypingEnabledRef = useRef(latexTypingEnabled);
  latexTypingEnabledRef.current = latexTypingEnabled;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const previousModeRef = useRef(latexTypingEnabled);
  const previousValueRef = useRef(value);
  const restoreFocusRef = useRef(false);
  const [fieldGeneration, setFieldGeneration] = useState(0);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    const modeChanged = previousModeRef.current !== latexTypingEnabled;
    const cleared = isEmptyMathFieldValue(value)  && !isEmptyMathFieldValue(previousValueRef.current);
    previousModeRef.current = latexTypingEnabled;
    previousValueRef.current = value;
    if (isEmptyMathFieldValue(value)  && (modeChanged || cleared)) {
      setFieldGeneration((generation) => generation + 1);
    }
  }, [latexTypingEnabled, value]);

  useEffect(() => {
    if (codeMode || plainTextMode) {
      fieldRef.current = null;
      return;
    }
    const host = hostRef.current;
    if (!host) return;
    let field: MathfieldElement | null = null;
    let placeholderObserver: MutationObserver | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let autoResizeFrame: number | null = null;
    let userResized = false;
    let cancelled = false;

    const mountField = async () => {
      try {
        await import('mathlive');
        if (cancelled || !hostRef.current) return;

        const mathField = document.createElement('math-field') as MathfieldElement;
        const mathFieldShadowRoot = mathField.shadowRoot;
        if (!mathFieldShadowRoot) throw new Error('MathLive shadow root is unavailable.');
        mathField.classList.add('edu-chat-math-input');
        mathField.smartMode = false;
        const initialMode = latexTypingEnabledRef.current ? 'math' : 'text';
        mathField.classList.toggle('edu-chat-text-mode', initialMode === 'text');
        mathField.defaultMode = initialMode;
        mathField.mode = initialMode;
        mathField.placeholderSymbol = '?';
        mathField.mathVirtualKeyboardPolicy = 'manual';
        mathField.setAttribute('aria-label', placeholder);
        mathField.setAttribute('data-guide-target', guideTarget);
        mathField.style.display = 'block';
        mathField.style.width = '100%';
        mathField.style.minHeight = '40px';
        mathField.style.maxHeight = initialMode === 'text' ? '70vh' : '160px';
        mathField.style.overflowY = 'auto';
        mathField.style.resize = 'none';
        mathField.style.boxSizing = 'border-box';
        mathField.style.padding = '8px 12px';
        mathField.style.border = '0';
        mathField.style.background = 'transparent';
        mathField.style.outline = 'none';
        mathField.style.fontSize = '18px';
        mathField.style.lineHeight = initialMode === 'text' ? '0' : '';
        mathField.style.color = '#1e293b';
        mathField.style.setProperty('--primary', '#2563eb');
        mathField.style.setProperty('--caret-color', '#2563eb');
        mathField.style.setProperty('--selection-background-color', '#a5f3fc', 'important');
        mathField.style.setProperty('--selection-color', '#1e293b');
        mathField.style.setProperty('--highlight-text', 'transparent');
        mathField.style.setProperty('--contains-highlight-background-color', '#a5f3fc');
        mathField.value = valueRef.current;

        const scheduleTextResize = (resetExpected = false) => {
          if (resetExpected) expectedAutoHeight = null;
          if (latexTypingEnabledRef.current || userResized || autoResizeFrame !== null) return;
          autoResizeFrame = window.requestAnimationFrame(() => {
            autoResizeFrame = null;
            if (cancelled || userResized || latexTypingEnabledRef.current) return;

            mathField.style.height = 'auto';
            const fontSize = Number.parseFloat(window.getComputedStyle(mathField).fontSize) || 18;
            const textLine = mathFieldShadowRoot.querySelector('.ML__latex') ?? mathField;
            const lineHeight = Number.parseFloat(window.getComputedStyle(textLine).lineHeight) || fontSize * 1.2;
            const maxAutoLines = 7;
            const mathFieldChromeHeight = 16;
            const maxAutoHeight = Math.min(
              window.innerHeight * 0.7,
              Math.ceil(lineHeight * maxAutoLines + mathFieldChromeHeight),
            );
            const content = mathFieldShadowRoot.querySelector<HTMLElement>('.ML__content');
            const contentTopOffset = content
              ? Math.max(0, content.getBoundingClientRect().top - mathField.getBoundingClientRect().top)
              : 0;
            const naturalHeight = content
              ? contentTopOffset + content.scrollHeight + 4
              : mathField.scrollHeight;
            const targetHeight = Math.max(40, Math.min(naturalHeight, maxAutoHeight));
            expectedAutoHeight = targetHeight;
            mathField.style.height = `${targetHeight}px`;
          });
        };
        let expectedAutoHeight: number | null = null;
        let observedWidth: number | null = null;
        textInputManuallyResizedRef.current = false;
        resizeTextFieldRef.current = scheduleTextResize;
        markTextFieldManuallyResizedRef.current = () => {
          userResized = true;
          textInputManuallyResizedRef.current = true;
          expectedAutoHeight = null;
        };
        resizeObserver = new ResizeObserver(([entry]) => {
          if (!entry) return;
          const currentHeight = mathField.getBoundingClientRect().height;
          if (expectedAutoHeight !== null  && Math.abs(currentHeight - expectedAutoHeight) > 2) {
            userResized = true;
            textInputManuallyResizedRef.current = true;
          }
          const width = entry.contentRect.width;
          const widthChanged = observedWidth !== null  && Math.abs(width - observedWidth) > 1;
          observedWidth = width;
          if (widthChanged  && !userResized) scheduleTextResize();
        });
        resizeObserver.observe(mathField);

        const handleInput = () => {
          callbacksRef.current.onChange(
            isEmptyMathFieldValue(mathField.value) ? '' : mathField.value,
          );
          scheduleTextResize();
        };
        const handleKeyDown = (event: Event) => {
          if (!(event instanceof KeyboardEvent)) return;
          if (event.key === 'ArrowRight'  && moveToNextIsotopePart(mathField)) {
            event.preventDefault();
            return;
          }
          if (event.key === 'Backspace'  && deleteEmptyOxidationStateAtStart(mathField)) {
            event.preventDefault();
            callbacksRef.current.onChange(
              isEmptyMathFieldValue(mathField.value) ? '' : mathField.value,
            );
            return;
          }
          if (event.key === 'Enter'  && !event.shiftKey) {
            event.preventDefault();
            callbacksRef.current.onSend();
          }
        };
        const handlePaste = (event: Event) => {
          if (typeof ClipboardEvent !== 'undefined'  && event instanceof ClipboardEvent) {
            callbacksRef.current.onPaste(event);
          }
        };
        const handleCopy = (event: Event) => {
          if (
            typeof ClipboardEvent === 'undefined'
            || !(event instanceof ClipboardEvent)
            || !event.clipboardData
            || mathField.mode !== 'text'
          ) return;

          const selection = mathField.selection;
          const hasSelection = selection.ranges.some(([start, end]) => start !== end);
          event.clipboardData.setData(
            'text/plain',
            hasSelection
              ? mathField.getValue(selection, 'latex-unstyled')
              : mathField.getValue('latex-unstyled'),
          );
        };

        mathField.addEventListener('input', handleInput);
        mathField.addEventListener('keydown', handleKeyDown, true);
        mathField.addEventListener('paste', handlePaste);
        mathField.addEventListener('copy', handleCopy);
        mathField.disabled = disabledRef.current;
        hostRef.current.appendChild(mathField);
        const radicalStyle = document.createElement('style');
        radicalStyle.textContent = [
          '* { box-shadow: none !important; text-shadow: none !important; }',
          '.ML__sqrt-line::before { content: "" !important; display: block !important; height: 2px !important; min-height: 2px !important; margin-top: -1px !important; background: #1e293b !important; border: 0 !important; }',
          '.ML__sqrt-line::after { content: "" !important; display: block !important; height: 0 !important; min-height: 0 !important; margin-top: -0.1em !important; border: 0 !important; border-bottom: 1px solid #1e293b !important; background: transparent !important; }',
          '.ML__sqrt-sign, .ML__sqrt-sign.ML__selected { color: #1e293b !important; }',
          '.ML__frac-line { width: 100% !important; height: 1px !important; min-height: 1px !important; margin: 0 !important; background: #1e293b !important; border: 0 !important; box-shadow: none !important; }',
          '.ML__frac-line::after { content: "" !important; display: block !important; height: 1px !important; min-height: 1px !important; margin: 0 !important; background: #1e293b !important; border: 0 !important; }',
          '.ML__selection, .ML__selected, .ML__highlight, .ML__contains-highlight, :host(:focus) .ML__selection, .ML__focused .ML__contains-highlight { background: #a5f3fc !important; box-shadow: none !important; }',
          '.ML__selected, .ML__selected *, .ML__highlight, .ML__highlight * { text-shadow: none !important; }',
          '.ML__empty-line-anchor.ML__selected::after { background: #a5f3fc !important; box-shadow: none !important; }',
          '::selection, *::selection { background: #a5f3fc !important; color: inherit !important; text-shadow: none !important; }',
          ':host(.edu-chat-text-mode) .ML__container { display: block !important; }',
          ':host(.edu-chat-text-mode) .ML__content { display: block !important; overflow: visible !important; }',
          ':host(.edu-chat-text-mode) .ML__latex { display: block !important; width: 100% !important; white-space: normal !important; overflow-wrap: anywhere !important; }',
          ':host(.edu-chat-text-mode) .ML__latex .ML__text { white-space: pre-wrap !important; overflow-wrap: anywhere !important; }',
          ':host(.edu-chat-text-mode) .ML__base { width: auto !important; }',
          '.ML__cmr.edu-chat-math-placeholder { display: inline-block !important; height: 14px !important; min-height: 14px !important; line-height: 14px !important; padding: 0 2px !important; vertical-align: baseline !important; background: #e2e8f0 !important; border-radius: 2px; box-shadow: none !important; text-shadow: none !important; }',
          '.ML__cmr.edu-chat-oxidation-placeholder { transform: translateY(-1px) !important; }',
        ].join('\n');
        mathFieldShadowRoot.appendChild(radicalStyle);
        const contentRoot = mathFieldShadowRoot.querySelector('.ML__content');
        if (contentRoot) {
          const markPlaceholderSymbols = () => {
            const oxidationPlaceholderPresent = mathField.value.includes('\\overset{');
            let oxidationPlaceholderMarked = false;
            contentRoot.querySelectorAll<HTMLElement>('.ML__cmr').forEach((element) => {
              const isPlaceholder = element.childElementCount === 0  && element.textContent?.trim() === '?';
              element.classList.toggle('edu-chat-math-placeholder', isPlaceholder);
              const isOxidationPlaceholder = isPlaceholder
                 && oxidationPlaceholderPresent
                 && !oxidationPlaceholderMarked;
              element.classList.toggle('edu-chat-oxidation-placeholder', isOxidationPlaceholder);
              if (isOxidationPlaceholder) oxidationPlaceholderMarked = true;
              if (isPlaceholder) {
                element.style.setProperty('background', '#e2e8f0', 'important');
                element.style.setProperty('border-radius', '2px');
                element.style.setProperty('box-shadow', 'none', 'important');
                element.style.setProperty('text-shadow', 'none', 'important');
                element.style.setProperty('height', '14px', 'important');
                element.style.setProperty('min-height', '14px', 'important');
                element.style.setProperty('line-height', '14px', 'important');
                element.style.setProperty('padding', '0 2px', 'important');
                element.style.setProperty('display', 'inline-block', 'important');
              } else {
                element.style.removeProperty('background');
                element.style.removeProperty('border-radius');
                element.style.removeProperty('box-shadow');
                element.style.removeProperty('text-shadow');
                element.style.removeProperty('height');
                element.style.removeProperty('min-height');
                element.style.removeProperty('line-height');
                element.style.removeProperty('padding');
                element.style.removeProperty('display');
              }
            });
          };
          placeholderObserver = new MutationObserver(markPlaceholderSymbols);
          placeholderObserver.observe(contentRoot, { childList: true, characterData: true, subtree: true });
          markPlaceholderSymbols();
        }
        fieldRef.current = mathField;
        mathField.position = mathField.lastOffset;
        scheduleTextResize();
        if (restoreFocusRef.current) {
          restoreFocusRef.current = false;
          mathField.focus();
        }
        field = mathField;
      } catch (error) {
        if (!cancelled) {
          setLoadError(error instanceof Error
            ? `Không thể tải ô nhập công thức: ${error.message}`
            : 'Không thể tải ô nhập công thức.');
        }
      }
    };

    void mountField();

    return () => {
      cancelled = true;
      placeholderObserver?.disconnect();
      resizeObserver?.disconnect();
      if (autoResizeFrame !== null) window.cancelAnimationFrame(autoResizeFrame);
      resizeTextFieldRef.current = () => {};
      markTextFieldManuallyResizedRef.current = () => {};
      if (field) {
        restoreFocusRef.current = field.hasFocus();
        field.remove();
        if (fieldRef.current === field) fieldRef.current = null;
      }
    };
  }, [fieldRef, fieldGeneration, guideTarget, placeholder, codeMode, plainTextMode]);

  useEffect(() => {
    if (codeMode || plainTextMode) return;
    const field = fieldRef.current;
    if (field) {
      const currentSelection = field.selection;
      const selection = {
        ranges: currentSelection.ranges.map(([start, end]) => [start, end] as [number, number]),
        direction: currentSelection.direction,
      };
      const mode = latexTypingEnabled ? 'math' : 'text';
      field.defaultMode = mode;
      field.mode = mode;
      field.classList.toggle('edu-chat-text-mode', mode === 'text');
      field.style.maxHeight = mode === 'text' ? '70vh' : '160px';
      field.style.resize = 'none';
      field.style.lineHeight = mode === 'text' ? '0' : '';
      resizeTextFieldRef.current(true);
      if (mode === 'math'  && !textInputManuallyResizedRef.current) {
        field.style.height = 'auto';
      }
      field.selection = selection;
    }
  }, [fieldRef, latexTypingEnabled, codeMode, plainTextMode]);

  useEffect(() => {
    if (codeMode || plainTextMode) return;
    const field = fieldRef.current;
    if (field  && field.value !== value) {
      field.value = value;
      field.position = field.lastOffset;
      resizeTextFieldRef.current(true);
    }
  }, [fieldRef, resizeTextFieldRef, value, codeMode, plainTextMode]);

  useEffect(() => {
    if (codeMode || plainTextMode) return;
    if (fieldRef.current) fieldRef.current.disabled = disabled;
  }, [disabled, fieldRef, codeMode, plainTextMode]);

  useEffect(() => {
    if (!plainTextMode) {
      manuallyResizedPlainTextRef.current = false;
      return;
    }
    const textarea = codeInputRef.current;
    if (!textarea || manuallyResizedPlainTextRef.current) return;
    textarea.style.height = 'auto';
    const maxHeight = Math.min(window.innerHeight * 0.7, 7 * 24 + 16);
    textarea.style.height = `${Math.max(40, Math.min(textarea.scrollHeight, maxHeight))}px`;
  }, [codeInputRef, plainTextMode, value]);

  useEffect(() => {
    if (!plainTextMode) return;
    const textarea = codeInputRef.current;
    if (textarea) textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  }, [codeInputRef, plainTextMode]);

  if (codeMode) {
    return (
      <TinHocComposer
        parts={composerParts}
        onPartChange={onComposerPartChange}
        onInsertCodeBlock={onInsertCodeBlock}
        onRemoveCodeBlock={onRemoveCodeBlock}
        onPaste={onPaste}
        placeholder={placeholder}
        guideTarget={guideTarget}
        disabled={disabled}
        codeInputRef={codeInputRef}
        codeEditorRef={codeEditorRef}
        textareasRef={composerTextareasRef}
        editorsRef={composerEditorsRef}
        activePartRef={activeComposerPartRef}
        autoFocusPartId={autoFocusPartId}
        onAutoFocusHandled={onAutoFocusHandled}
      />
    );
  }

  const getResizableInput = () => plainTextMode ? codeInputRef.current : fieldRef.current;

  return (
    <div className="relative min-w-0 flex-1 rounded-xl border border-slate-200 bg-white transition focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-100">
      {!plainTextMode  && !value  && <span className="pointer-events-none absolute left-3 top-2.5 z-10 text-sm text-slate-400">{placeholder}</span>}
      {!latexTypingEnabled  && (
        <button
          type="button"
          disabled={disabled}
          aria-label="Kéo lên hoặc xuống để chỉnh chiều cao ô nhập"
          title="Kéo lên hoặc xuống để chỉnh chiều cao"
          onPointerDown={(event) => {
            const field = getResizableInput();
            if (!field) return;
            event.preventDefault();
            resizeDragRef.current = {
              pointerId: event.pointerId,
              startY: event.clientY,
              startHeight: field.getBoundingClientRect().height,
            };
            if (plainTextMode) manuallyResizedPlainTextRef.current = true;
            else markTextFieldManuallyResizedRef.current();
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const drag = resizeDragRef.current;
            const field = getResizableInput();
            if (!drag || drag.pointerId !== event.pointerId || !field) return;
            const maxHeight = Math.max(40, window.innerHeight * 0.7);
            const height = Math.max(40, Math.min(maxHeight, drag.startHeight + drag.startY - event.clientY));
            field.style.height = `${height}px`;
          }}
          onPointerUp={(event) => {
            if (resizeDragRef.current?.pointerId !== event.pointerId) return;
            resizeDragRef.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
          }}
          onPointerCancel={() => { resizeDragRef.current = null; }}
          className="absolute right-4 top-0 z-20 flex h-5 w-10 -translate-y-1/2 touch-none items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 shadow-sm transition hover:border-blue-300 hover:text-blue-600 active:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
      {loadError  && <p role="alert" className="px-3 py-2 text-sm text-rose-700">{loadError}</p>}
      {plainTextMode ? (
        <textarea
          ref={(element) => { codeInputRef.current = element; }}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter'  && !event.shiftKey  && !event.nativeEvent.isComposing) {
              event.preventDefault();
              onSend();
            }
          }}
          onPaste={(event) => onPaste(event.nativeEvent)}
          aria-label={placeholder}
          data-guide-target={guideTarget}
          placeholder={placeholder}
          disabled={disabled}
          rows={1}
          spellCheck={false}
          className="block min-h-10 max-h-[70vh] w-full resize-none overflow-y-auto whitespace-pre-wrap break-words bg-transparent px-3 py-2 text-sm leading-6 text-slate-800 outline-none placeholder:text-slate-400 disabled:opacity-70"
        />
      ) : (
        <div ref={hostRef} className="min-w-0" />
      )}
    </div>
  );
}

function ChatUserMessageText({ text, skipAutoMath = false }: { text: string; skipAutoMath?: boolean }) {
  if (skipAutoMath) {
    return <MathText text={text} compact enableGfm className="max-w-none break-words text-sm" />;
  }

  const hasPrefixedInlineMath = !text.includes('\\text{')
     && /[\p{L}\p{M}][\s\S]*\\\(/u.test(text);
  if (hasPrefixedInlineMath) {
    return (
      <MathText
        text={text}
        compact
        enableGfm
        className="max-w-none break-words text-sm"
      />
    );
  }

  const proseAndMath = splitChatMessageProseAndMath(text);
  if (proseAndMath) {
    return (
      <MathText
        text={`${proseAndMath.prose ? `${proseAndMath.prose} ` : ''}\\(${proseAndMath.formula}\\)`}
        compact
        enableGfm
        className="max-w-none break-words text-sm"
      />
    );
  }

  const normalizedText = text
    .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
    .replace(/\\\[([\s\S]*?)\\\]/g, '$1')
    .trim();
  if (!/\\[a-zA-Z]+|[{}_^]/.test(normalizedText)) {
    return (
      <MathText
        text={text}
        compact
        enableGfm
        className="max-w-none break-words text-sm"
      />
    );
  }

  return (
    <MathText
      text={formatChatMessageContent(normalizedText, true)}
      compact
      enableGfm
      className="max-w-none break-words text-sm"
    />
  );
}

function SpeechStatus({ speech }: { speech: ReturnType<typeof useSpeechInput> }) {
  const language = useAppLanguage();
  return (
    <>
      {speech.error  && <p role="alert" className="mb-2 text-sm text-rose-700">{speech.error}</p>}
      {speech.listening  && (
        <div role="status" className="mb-2 text-sm leading-5 text-blue-700">
          <p>{speech.stopping ? t(language, "Đang kết thúc nhận diện…") : t(language, "Đang nghe… Nhấn micro để dừng trước khi gửi.")}</p>
          {speech.interim  && <p className="mt-1 text-slate-600">{speech.interim}</p>}
        </div>
      )}
    </>
  );
}

function getInitialMessages(role: Role, gender?: AuthUser['gender'], language: 'vi' | 'en' = 'vi'): ChatMessage[] {
  const honorific = getTeacherHonorific(gender);
  const content = role === 'student'
    ? language === 'en'
      ? 'Hi! Ask me anything, and I’ll help you explore it and identify the right subject.'
      : 'Chào bạn! Bạn cứ gửi câu hỏi, tôi sẽ cùng bạn tìm hiểu và tự nhận diện môn học phù hợp.'
    : role === 'lecturer'
      ? language === 'en'
        ? `Hello${honorific ? ` ${honorific}` : ''}! I’m EduFlow AI. I can help prepare lessons, create questions, and answer learning-related questions.`
        : `Xin chào${honorific ? ` ${honorific}` : ''}! Tôi là trợ lý AI EduFlow. Tôi có thể hỗ trợ chuẩn bị bài giảng, tạo câu hỏi và giải đáp các nội dung học tập.`
      : language === 'en'
        ? 'Hello! I’m EduFlow AI. I can help with learning and using the platform.'
        : 'Xin chào! Tôi là trợ lý AI EduFlow. Tôi có thể hỗ trợ các câu hỏi về học tập và sử dụng nền tảng.';
  return [{ id: 'm1', role: 'assistant', content, time: language === 'en' ? 'Now' : 'Bây giờ' }];
}

interface LegacyStudentConversation {
  id: string;
  subject: string;
  title: string;
  messages: ChatMessage[];
  updatedAt: number;
}

interface ChatConversationSummary {
  id: string;
  subject: string;
  title: string;
  lastMessage: string;
  createdAt: string;
  updatedAt: string;
}

interface ApiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  subject: string;
  createdAt: string;
  hasImage: boolean;
  imageMimeType: string | null;
  imageName: string | null;
}

interface ChatConversation extends ChatConversationSummary {
  messages: ApiChatMessage[];
}

interface ApiChatConversation extends Omit<ChatConversationSummary, 'lastMessage'> {
  lastMessage?: string;
  messages: ApiChatMessage[];
}

function isLegacyStudentConversation(value: unknown): value is LegacyStudentConversation {
  if (!value || typeof value !== 'object') return false;
  const conversation = value as Record<string, unknown>;
  return typeof conversation.id === 'string'
     && typeof conversation.subject === 'string'
     && typeof conversation.title === 'string'
     && typeof conversation.updatedAt === 'number'
     && Array.isArray(conversation.messages)
     && conversation.messages.every((message) => (
      !!message
       && typeof message === 'object'
       && typeof (message as Record<string, unknown>).id === 'string'
       && ['assistant', 'user'].includes(String((message as Record<string, unknown>).role))
       && typeof (message as Record<string, unknown>).content === 'string'
       && typeof (message as Record<string, unknown>).time === 'string'
       && ((message as Record<string, unknown>).subject === undefined || typeof (message as Record<string, unknown>).subject === 'string')
    ));
}

function readLegacyStudentConversations(): { conversations: LegacyStudentConversation[]; loadError: string; keyPresent: boolean } {
  try {
    const stored = localStorage.getItem('eduflow-ai-chat-history');
    if (!stored) return { conversations: [], loadError: '', keyPresent: false };
    const parsed: unknown = JSON.parse(stored);
    if (Array.isArray(parsed)  && parsed.every(isLegacyStudentConversation)) {
      return { conversations: parsed, loadError: '', keyPresent: true };
    }
    return { conversations: [], loadError: 'Lịch sử chat bị sai định dạng và chưa được thay đổi. Hãy tạo cuộc trò chuyện mới để lưu lịch sử mới.', keyPresent: true };
  } catch (loadError) {
    const message = loadError instanceof Error ? loadError.message : 'Dữ liệu không đọc được.';
    return { conversations: [], loadError: `Không thể đọc lịch sử chat: ${message}`, keyPresent: false };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null  && typeof value === 'object'  && !Array.isArray(value);
}

function isChatConversationMetadata(value: unknown): value is Omit<ChatConversationSummary, 'lastMessage'>  & { lastMessage?: string } {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.subject === 'string'
     && typeof value.title === 'string'
     && typeof value.createdAt === 'string'
     && typeof value.updatedAt === 'string'
     && (value.lastMessage === undefined || typeof value.lastMessage === 'string');
}

function isChatConversationSummary(value: unknown): value is ChatConversationSummary {
  return isChatConversationMetadata(value)  && typeof value.lastMessage === 'string';
}

function formatChatTimestamp(timestamp: string): string {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '';

  const now = new Date();
  const startOfWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const nextWeekStart = new Date(startOfWeek);
  nextWeekStart.setDate(startOfWeek.getDate() + 7);
  const conversationDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const time = formatChatTime(timestamp);

  if (conversationDate.getTime() === today.getTime()) {
    return `Hôm nay ${time}`;
  }

  if (conversationDate >= startOfWeek  && conversationDate < nextWeekStart) {
    const weekdays = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
    return `${weekdays[date.getDay()]} ${time}`;
  }

  const shortWeekdays = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const dayAndMonth = date.toLocaleDateString('vi-VN', { day: 'numeric', month: 'short' });
  return `${shortWeekdays[date.getDay()]}, ${dayAndMonth} lúc ${time}`;
}

function getChatDateKey(timestamp: string): string {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function formatChatTime(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime())
    ? date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
    : '';
}

function isApiChatConversation(value: unknown): value is ApiChatConversation {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.subject === 'string'
     && typeof value.title === 'string'
     && typeof value.createdAt === 'string'
     && typeof value.updatedAt === 'string'
     && (value.lastMessage === undefined || typeof value.lastMessage === 'string')
     && Array.isArray(value.messages)
     && value.messages.every(isApiChatMessage);
}

function isApiChatMessage(value: unknown): value is ApiChatMessage {
  return isRecord(value)
     && typeof value.id === 'string'
     && (value.role === 'user' || value.role === 'assistant')
     && typeof value.content === 'string'
     && typeof value.subject === 'string'
     && typeof value.createdAt === 'string'
     && typeof value.hasImage === 'boolean'
     && (value.imageMimeType === null || typeof value.imageMimeType === 'string')
     && (value.imageName === null || typeof value.imageName === 'string');
}

async function requestConversationList(): Promise<ChatConversationSummary[]> {
  const response = await authenticatedFetch('/api/ai/conversations');
  const result: unknown = await response.json();
  if (!response.ok || !isRecord(result) || result.success !== true
    || !isRecord(result.data) || !Array.isArray(result.data.conversations)
    || !result.data.conversations.every(isChatConversationSummary)) {
    throw new Error(isRecord(result)  && typeof result.message === 'string'
      ? result.message
      : 'Lịch sử chat từ máy chủ không đúng định dạng.');
  }
  return result.data.conversations;
}

async function requestConversation(conversationId: string): Promise<ChatConversation> {
  const response = await authenticatedFetch(`/api/ai/conversations/${encodeURIComponent(conversationId)}`);
  const result: unknown = await response.json();
  const conversation = isRecord(result)  && isRecord(result.data) ? result.data.conversation : null;
  if (!response.ok || !isRecord(result) || result.success !== true || !isRecord(conversation)
    || !isApiChatConversation(conversation)) {
    throw new Error(isRecord(result)  && typeof result.message === 'string'
      ? result.message
      : 'Cuộc trò chuyện từ máy chủ không đúng định dạng.');
  }
  return {
    id: conversation.id,
    title: conversation.title,
    subject: conversation.subject,
    lastMessage: typeof conversation.lastMessage === 'string' ? conversation.lastMessage : '',
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    messages: conversation.messages,
  };
}

function toChatMessage(message: ApiChatMessage, conversationId: string): ChatMessage {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    subject: message.subject,
    time: new Date(message.createdAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
    timestamp: message.createdAt,
    ...(message.hasImage ? {
      imagePath: `/api/ai/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(message.id)}/image`,
      imageName: message.imageName ?? undefined,
    } : {}),
  };
}

async function deleteConversationRequest(conversationId: string) {
  const response = await authenticatedFetch(`/api/ai/conversations/${encodeURIComponent(conversationId)}`, {
    method: 'DELETE',
  });
  const result: unknown = await response.json();
  if (!response.ok || !isRecord(result) || result.success !== true) {
    throw new Error(isRecord(result)  && typeof result.message === 'string'
      ? result.message
      : 'Không thể xóa cuộc trò chuyện.');
  }
}

async function sendLegacyConversationBatch(conversations: LegacyStudentConversation[]) {
  const body = JSON.stringify({ conversations });
  if (new TextEncoder().encode(body).length > 900 * 1024) {
    throw new Error('Một cuộc trò chuyện cũ quá lớn để chuyển trong một lần. Lịch sử vẫn được giữ nguyên trên thiết bị.');
  }
  const response = await authenticatedFetch('/api/ai/conversations/import-legacy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  const result: unknown = await response.json();
  if (!response.ok || !isRecord(result) || result.success !== true) {
    throw new Error(isRecord(result)  && typeof result.message === 'string'
      ? result.message
      : 'Không thể chuyển lịch sử chat cũ sang cơ sở dữ liệu.');
  }
}

async function importLegacyConversationsRequest(conversations: LegacyStudentConversation[]) {
  let batch: LegacyStudentConversation[] = [];
  let batchMessageCount = 0;
  for (const conversation of conversations) {
    const candidate = [...batch, conversation];
    const candidateMessageCount = batchMessageCount + conversation.messages.length;
    const candidateSize = new TextEncoder().encode(JSON.stringify({ conversations: candidate })).length;
    if (batch.length > 0  && (
      candidate.length > 100
      || candidateMessageCount > 2500
      || candidateSize > 800 * 1024
    )) {
      await sendLegacyConversationBatch(batch);
      batch = [conversation];
      batchMessageCount = conversation.messages.length;
    } else {
      batch = candidate;
      batchMessageCount = candidateMessageCount;
    }
  }
  if (batch.length > 0) await sendLegacyConversationBatch(batch);
}
function getStudentWeeklyPlanContext(studentId?: string) {
  if (!studentId) return undefined;
  const date = new Date();
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  const weekStart = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
  let stored: string | null;
  try {
    stored = localStorage.getItem(`eduflow-student-week-plan:${studentId}:${weekStart}`);
  } catch {
    throw new Error('Không thể đọc kế hoạch tuần đã lưu trên thiết bị.');
  }
  if (!stored) return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    throw new Error('Kế hoạch tuần đã lưu bị sai định dạng. Hãy mở lại trang Kế hoạch tuần để kiểm tra.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Kế hoạch tuần đã lưu bị sai định dạng. Hãy mở lại trang Kế hoạch tuần để kiểm tra.');
  }
  const plan = parsed as Record<string, unknown>;
  const textFields = ['freeTime', 'busyTime', 'availability', 'suggestion'];
  if (textFields.some((field) => plan[field] !== undefined  && typeof plan[field] !== 'string')
    || (plan.completedPriorities !== undefined  && !Array.isArray(plan.completedPriorities))) {
    throw new Error('Kế hoạch tuần đã lưu bị sai định dạng. Hãy mở lại trang Kế hoạch tuần để kiểm tra.');
  }
  const context = {
    freeTime: typeof plan.freeTime === 'string' ? plan.freeTime : '',
    busyTime: typeof plan.busyTime === 'string' ? plan.busyTime : '',
    legacyAvailability: typeof plan.availability === 'string' ? plan.availability : '',
    suggestion: typeof plan.suggestion === 'string' ? plan.suggestion : '',
    completedPriorities: Array.isArray(plan.completedPriorities)
      ? plan.completedPriorities.filter((index): index is number => (
        typeof index === 'number'  && Number.isInteger(index)  && index >= 0  && index < 3
      ))
      : [],
  };
  return Object.values(context).some((value) => (
    typeof value === 'string' ? Boolean(value.trim()) : value.length > 0
  )) ? context : undefined;
}

function ChatImageAttachment({ imagePath, previewUrl, imageName }: {
  imagePath?: string;
  previewUrl?: string;
  imageName?: string;
}) {
  const [imageUrl, setImageUrl] = useState(previewUrl ?? '');
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    if (!imagePath) {
      setImageUrl(previewUrl ?? '');
      return undefined;
    }

    let cancelled = false;
    let objectUrl = '';
    setLoadError('');
    const loadImage = async () => {
      try {
        const response = await authenticatedFetch(imagePath);
        if (!response.ok) throw new Error('Không thể tải ảnh đã lưu.');
        objectUrl = URL.createObjectURL(await response.blob());
        if (cancelled) {
          URL.revokeObjectURL(objectUrl);
        } else {
          setImageUrl(objectUrl);
        }
      } catch (error) {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : 'Không thể tải ảnh đã lưu.');
        }
      }
    };
    void loadImage();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [imagePath, previewUrl]);

  return (
    <div className="mt-2">
      {imageUrl ? <img src={imageUrl} alt={imageName || 'Ảnh đính kèm'} className="max-h-72 max-w-full rounded-xl object-contain" /> : (
        <p className="text-xs text-slate-400">{loadError || 'Đang tải ảnh...'}</p>
      )}
      {loadError  && imageUrl  && <p className="mt-1 text-xs text-rose-500">{loadError}</p>}
    </div>
  );
}

function ChatMessageList({
  messages,
  role,
  userAvatar,
  userInitials,
  thinking,
  savedAnswerIds,
  bookmarkDisabled,
  onBookmark,
  endRef,
  skipAutoMath,
}: {
  messages: ChatMessage[];
  role: Role;
  userAvatar: string;
  userInitials: string;
  thinking: boolean;
  savedAnswerIds: Set<string>;
  bookmarkDisabled: boolean;
  onBookmark: (message: ChatMessage, messageIndex: number) => void;
  endRef: React.RefObject<HTMLDivElement>;
  skipAutoMath: boolean;
}) {
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 pb-48 sm:px-6 sm:pt-6 md:pb-6">
      {messages.map((message, messageIndex) => {
        const dateKey = message.timestamp ? getChatDateKey(message.timestamp) : '';
        const previousTimestamp = messages[messageIndex - 1]?.timestamp;
        const isFirstMessageOfDay = Boolean(dateKey)
           && (!previousTimestamp || getChatDateKey(previousTimestamp) !== dateKey);
        return (
        <div key={message.id} className="space-y-1">
        {isFirstMessageOfDay  && message.timestamp  && (
          <p className="py-2 text-center text-xs font-medium text-slate-500">
            {formatChatTimestamp(message.timestamp)}
          </p>
        )}
        <div className={`flex gap-3 ${message.role === 'user' ? 'flex-row-reverse' : ''}`}>
          <ChatAvatar role={message.role} userAvatar={userAvatar} userInitials={userInitials} />
          <div className={`relative min-w-0 max-w-[90%] sm:max-w-[88%] lg:max-w-[75%] ${message.role === 'user' ? 'text-right' : ''}`}>
            <div className={`inline-block rounded-2xl px-4 py-3 text-left text-sm leading-relaxed ${message.role === 'user' ? 'bg-blue-600 text-white chat-user-markdown' : 'border border-slate-200 bg-slate-50 text-slate-700 markdown-body'}`}>
              {role === 'student'  && message.role === 'assistant'  && messageIndex > 0  && (
                <button type="button" disabled={bookmarkDisabled} onClick={() => onBookmark(message, messageIndex)}
                  aria-label={savedAnswerIds.has(`answer-${message.id}`) ? 'Bỏ lưu câu trả lời' : 'Lưu câu trả lời'}
                  aria-pressed={savedAnswerIds.has(`answer-${message.id}`)}
                  className="float-right ml-3 rounded-md p-1 text-slate-400 hover:bg-white hover:text-amber-500">
                  <Star className={`h-4 w-4 ${savedAnswerIds.has(`answer-${message.id}`) ? 'fill-amber-400 text-amber-500' : ''}`} />
                </button>
              )}
              {message.imagePath || message.imagePreviewUrl ? (
                <ChatImageAttachment
                  imagePath={message.imagePath}
                  previewUrl={message.imagePreviewUrl}
                  imageName={message.imageName}
                />
              ) : null}
              {message.role === 'user' ? <ChatUserMessageText text={message.content} skipAutoMath={skipAutoMath} /> : (
                <MathText text={message.content} compact enableGfm className="max-w-none break-words text-sm" />
              )}
            </div>
            <div className={`mt-1 flex items-center gap-2 px-1 ${message.role === 'user' ? 'justify-end' : ''}`}>
              {!isFirstMessageOfDay  && (
                <p className="text-xs text-slate-400">
                  {message.timestamp ? formatChatTime(message.timestamp) : message.time}
                </p>
              )}
              {role === 'student'  && message.role === 'assistant'  && message.subject  && (
                <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">
                  {message.subject}
                </span>
              )}
            </div>
          </div>
        </div>
        </div>
        );
      })}
      {thinking  && (
        <div className="flex gap-3">
          <ChatAvatar role="assistant" userAvatar={userAvatar} userInitials={userInitials} animate />
          <div className="flex items-center gap-1 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3" aria-label="EduBot đang trả lời">
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400" />
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:150ms]" />
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:300ms]" />
          </div>
        </div>
      )}
      <div ref={endRef} />
    </div>
  );
}

function ChatAvatar({
  role,
  userAvatar,
  userInitials,
  animate = false,
}: {
  role: ChatMessage['role'];
  userAvatar: string;
  userInitials: string;
  animate?: boolean;
}) {
  const imageUrl = role === 'user' ? userAvatar : '/eduflow-mark.png';
  const [failedImageUrl, setFailedImageUrl] = useState('');
  const isUser = role === 'user';

  return (
    <div
      role="img"
      aria-label={isUser ? 'Ảnh đại diện người dùng' : 'EduBot'}
      className={`flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl ${
        isUser ? 'bg-blue-100 text-blue-700' : 'border border-blue-100 bg-white'
      }`}
    >
      {imageUrl  && failedImageUrl !== imageUrl ? (
        <img
          src={imageUrl}
          alt=""
          onError={() => setFailedImageUrl(imageUrl)}
          className="h-full w-full object-cover"
        />
      ) : isUser ? (
        <span className="text-xs font-bold">{userInitials}</span>
      ) : (
        <Sparkles className={`h-4 w-4 text-blue-600 ${animate ? 'animate-pulse' : ''}`} aria-hidden="true" />
      )}
    </div>
  );
}

function useMobileKeyboardInset() {
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    let inputFocused = false;
    const mobileViewport = window.matchMedia('(max-width: 767px)');
    let baselineHeight = Math.max(window.innerHeight, document.documentElement.clientHeight, viewport?.height ?? 0);
    const updateKeyboardState = () => {
      if (!mobileViewport.matches) {
        setKeyboardOpen(false);
        return;
      }
      if (!inputFocused) {
        if (viewport) {
          baselineHeight = Math.max(window.innerHeight, document.documentElement.clientHeight, viewport.height);
        }
        setKeyboardOpen(false);
        return;
      }
      const viewportInset = viewport
        ? baselineHeight - viewport.offsetTop - viewport.height
        : 0;
      setKeyboardOpen(viewportInset > 120 || !viewport);
    };
    const handleFocusIn = (event: FocusEvent) => {
      if (!(event.target instanceof HTMLTextAreaElement)) return;
      inputFocused = true;
      setKeyboardOpen(mobileViewport.matches);
      window.requestAnimationFrame(updateKeyboardState);
    };
    const handleFocusOut = (event: FocusEvent) => {
      if (!(event.target instanceof HTMLTextAreaElement)) return;
      inputFocused = false;
      setKeyboardOpen(false);
    };

    updateKeyboardState();
    window.addEventListener('resize', updateKeyboardState);
    viewport?.addEventListener('resize', updateKeyboardState);
    viewport?.addEventListener('scroll', updateKeyboardState);
    mobileViewport.addEventListener('change', updateKeyboardState);
    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);
    return () => {
      window.removeEventListener('resize', updateKeyboardState);
      viewport?.removeEventListener('resize', updateKeyboardState);
      viewport?.removeEventListener('scroll', updateKeyboardState);
      mobileViewport.removeEventListener('change', updateKeyboardState);
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
    };
  }, []);

  return {
    keyboardOpen,
    composerStyle: {
      bottom: keyboardOpen ? '0px' : 'calc(4rem + env(safe-area-inset-bottom))',
    },
  };
}

function useIsMobileChat() {
  const [isMobile, setIsMobile] = useState(() => window.matchMedia('(max-width: 1279px)').matches);
  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 1279px)');
    const update = () => setIsMobile(mediaQuery.matches);
    mediaQuery.addEventListener('change', update);
    return () => mediaQuery.removeEventListener('change', update);
  }, []);
  return isMobile;
}

export function AIChat({ role, userName, userId, avatarUrl = '', studentId, gender, initialSubject, initialPrompt, autoSendInitialPrompt = false, onInitialPromptConsumed, initialImage, onInitialImageConsumed, initialConversationId, onExit, onShowGuide, isDemo = false }: { role: Role; userName: string; userId?: string; avatarUrl?: string; studentId?: string; gender?: AuthUser['gender']; initialSubject?: string; initialPrompt?: string; autoSendInitialPrompt?: boolean; onInitialPromptConsumed?: () => void; initialImage?: File | null; onInitialImageConsumed?: () => void; initialConversationId?: string; onExit?: () => void; onShowGuide?: () => void; isDemo?: boolean }) {
  const language = useAppLanguage();
  const userInitials = userName.trim().split(/\s+/).slice(-2).map((part) => part[0]).join('').toLocaleUpperCase('vi');
  const [messages, setMessages] = useState<ChatMessage[]>(() => getInitialMessages(role, gender, language));
  const initialChatTopic = toChatTopic(initialSubject ?? '');
  const isInitialCodeTopic = initialChatTopic === 'Tin học';
  const isInitialPlainTextTopic = isInitialCodeTopic || isPlainTextTopic(initialChatTopic);
  const [input, setInput] = useState(() => {
    const prompt = initialPrompt ?? '';
    return isInitialPlainTextTopic ? prompt : toMathFieldValue(prompt);
  });
  const [composerParts, setComposerParts] = useState<ComposerPart[]>(() => [
    createTextPart(isInitialCodeTopic ? initialPrompt ?? '' : ''),
  ]);
  const composerPartsRef = useRef(composerParts);
  const updateComposerParts = (update: ComposerPart[] | ((current: ComposerPart[]) => ComposerPart[])) => {
    const nextParts = typeof update === 'function' ? update(composerPartsRef.current) : update;
    composerPartsRef.current = nextParts;
    setComposerParts(nextParts);
    setInput(serializeComposerParts(nextParts));
  };
  const [autoFocusPartId, setAutoFocusPartId] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState('');
  const [explanationStyle, setExplanationStyle] = useState<ExplanationStyle>('concise');
  const [subject, setSubject] = useState(initialSubject ?? '');
  const [chatTopic, setChatTopic] = useState<ChatTopic | ''>(() => toChatTopic(initialSubject ?? ''));
  const speech = useSpeechInput((text) => {
    if (chatTopic === 'Tin học') {
      updateComposerParts((current) => {
        let lastTextIndex = -1;
        current.forEach((part, index) => {
          if (part.type === 'text') lastTextIndex = index;
        });
        if (lastTextIndex < 0) return [...current, createTextPart(text)];
        return current.map((part, index) => index === lastTextIndex  && part.type === 'text'
          ? { ...part, value: part.value ? `${part.value} ${text}` : text }
          : part);
      });
      return;
    }
    if (isPlainTextTopic(chatTopic)) {
      setInput((current) => {
        const plainText = mathFieldValueToPlainText(current);
        return plainText ? `${plainText} ${text}` : text;
      });
      return;
    }
    setInput((current) => {
      const spokenText = `\\text{${escapeLatexText(text)}}`;
      return current ? `${current}\\text{ }${spokenText}` : spokenText;
    });
  });
  const cancelSpeech = speech.cancel;
  const [conversations, setConversations] = useState<ChatConversationSummary[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [historyLoading, setHistoryLoading] = useState(true);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(
    () => window.matchMedia('(min-width: 1280px)').matches,
  );
  const [isFullscreen, setIsFullscreen] = useState(Boolean(document.fullscreenElement));
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [mathKeyboardOpen, setMathKeyboardOpen] = useState(false);
  const supportsMathKeyboard = Boolean(chatTopic);
  const [latexTypingEnabled, setLatexTypingEnabled] = useState(false);
  const latexTypingEnabledRef = useRef(latexTypingEnabled);
  latexTypingEnabledRef.current = latexTypingEnabled;
  useEffect(() => {
    if (!chatTopic) setMathKeyboardOpen(false);
    if ((chatTopic === 'Tin học' || isPlainTextTopic(chatTopic))  && latexTypingEnabled) {
      latexTypingEnabledRef.current = false;
      setLatexTypingEnabled(false);
    }
  }, [chatTopic, latexTypingEnabled]);
  const [selectedImage, setSelectedImage] = useState<{ file: File; previewUrl: string } | null>(null);
  const saved = useSavedItems();
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const savedAnswerIds = new Set(saved.items.filter((item) => item.type === 'answer').map((item) => item.id));
  const endRef = useRef<HTMLDivElement>(null);
  const mathFieldRef = useRef<MathfieldElement | null>(null);
  const codeInputRef = useRef<HTMLTextAreaElement | null>(null);
  const codeEditorRef = useRef<EditorView | null>(null);
  const composerTextareasRef = useRef(new Map<string, HTMLTextAreaElement>());
  const composerEditorsRef = useRef(new Map<string, EditorView>());
  const activeComposerPartRef = useRef<ActiveComposerPart | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const { composerStyle: mobileComposerStyle } = useMobileKeyboardInset();
  const isMobileChat = useIsMobileChat();
  const toggleMathKeyboard = () => {
    if (!mathKeyboardOpen  && isMobileChat) {
      mathFieldRef.current?.blur();
      codeInputRef.current?.blur();
      codeEditorRef.current?.contentDOM.blur();
    }
    setMathKeyboardOpen((open) => !open);
  };
  const handleChatTopicChange = (nextTopic: ChatTopic | '') => {
    if (nextTopic === chatTopic) return;
    if (nextTopic === 'Tin học' || isPlainTextTopic(nextTopic)) {
      const currentText = mathFieldValueToPlainText(input);
      if (nextTopic === 'Tin học') updateComposerParts([createTextPart(currentText)]);
      else setInput(currentText);
      latexTypingEnabledRef.current = false;
      setLatexTypingEnabled(false);
    } else if (chatTopic === 'Tin học') {
      const codeComposerText = serializeComposerParts(composerPartsRef.current);
      setInput(codeComposerText ? `\\text{${escapeLatexText(codeComposerText)}}` : '');
      composerTextareasRef.current.clear();
      composerEditorsRef.current.clear();
      activeComposerPartRef.current = null;
      setAutoFocusPartId(null);
    } else if (isPlainTextTopic(chatTopic)) {
      setInput(toMathFieldValue(mathFieldValueToPlainText(input)));
    }
    setChatTopic(nextTopic);
  };
  const handleComposerPartChange = (partId: string, value: string) => {
    updateComposerParts((current) => current.map((part) => (
      part.id === partId ? { ...part, value } : part
    )));
  };
  const handleInsertCodeBlock = (language: CodeEditorLanguage) => {
    const current = composerPartsRef.current;
    const activePart = activeComposerPartRef.current;
    const codePart = createCodePart(language);
    let nextParts: ComposerPart[];

    if (activePart?.type === 'text') {
      const activeIndex = current.findIndex((part) => part.id === activePart.id  && part.type === 'text');
      const activeTextPart = current[activeIndex];
      if (activeIndex >= 0  && activeTextPart?.type === 'text') {
        const textarea = composerTextareasRef.current.get(activePart.id);
        const hasFocus = textarea  && document.activeElement === textarea;
        const start = hasFocus ? textarea.selectionStart : activeTextPart.value.length;
        const end = hasFocus ? textarea.selectionEnd : start;
        const beforePart = { ...activeTextPart, value: activeTextPart.value.slice(0, start) };
        const afterPart = createTextPart(activeTextPart.value.slice(end));
        nextParts = [
          ...current.slice(0, activeIndex),
          beforePart,
          codePart,
          afterPart,
          ...current.slice(activeIndex + 1),
        ];
      } else {
        nextParts = [...current, codePart, createTextPart()];
      }
    } else if (activePart?.type === 'code') {
      const activeIndex = current.findIndex((part) => part.id === activePart.id  && part.type === 'code');
      nextParts = activeIndex >= 0
        ? [
          ...current.slice(0, activeIndex + 1),
          createTextPart(),
          codePart,
          ...current.slice(activeIndex + 1),
        ]
        : [...current, createTextPart(), codePart, createTextPart()];
    } else {
      const lastTextIndex = current.map((part) => part.type).lastIndexOf('text');
      if (lastTextIndex >= 0  && current[lastTextIndex]?.type === 'text') {
        nextParts = [
          ...current.slice(0, lastTextIndex + 1),
          codePart,
          ...current.slice(lastTextIndex + 1),
        ];
      } else {
        nextParts = [...current, codePart, createTextPart()];
      }
    }

    updateComposerParts(nextParts);
    activeComposerPartRef.current = { id: codePart.id, type: 'code' };
    setAutoFocusPartId(codePart.id);
  };
  const handleRemoveCodeBlock = (partId: string) => {
    const current = composerPartsRef.current;
    const codeIndex = current.findIndex((part) => part.id === partId  && part.type === 'code');
    if (codeIndex < 0) return;
    let nextParts = current.filter((part) => part.id !== partId);
    const previousPart = nextParts[codeIndex - 1];
    const nextPart = nextParts[codeIndex];
    let focusPart: ComposerPart | undefined;
    if (previousPart?.type === 'text'  && nextPart?.type === 'text') {
      focusPart = { ...previousPart, value: `${previousPart.value}${previousPart.value  && nextPart.value ? '\n' : ''}${nextPart.value}` };
      nextParts = [
        ...nextParts.slice(0, codeIndex - 1),
        focusPart,
        ...nextParts.slice(codeIndex + 1),
      ];
    } else if (previousPart?.type === 'text') {
      focusPart = previousPart;
    } else if (nextPart?.type === 'text') {
      focusPart = nextPart;
    } else {
      focusPart = createTextPart();
      nextParts = [...nextParts.slice(0, codeIndex), focusPart, ...nextParts.slice(codeIndex)];
    }
    updateComposerParts(nextParts.length ? nextParts : [createTextPart()]);
    activeComposerPartRef.current = focusPart ? { id: focusPart.id, type: 'text' } : null;
    setAutoFocusPartId(focusPart?.id ?? null);
  };
  const toggleLatexTyping = () => {
    if (chatTopic === 'Tin học' || isPlainTextTopic(chatTopic)) return;
    const enabled = !latexTypingEnabledRef.current;
    latexTypingEnabledRef.current = enabled;
    setLatexTypingEnabled(enabled);
  };
  const insertMathTemplate = (field: MathfieldElement, template: string) => {
    field.insert(template, {
      mode: 'math',
      selectionMode: 'placeholder',
      focus: false,
    });
    const [range] = field.selection.ranges;
    if (range  && range[0] !== range[1]) {
      field.position = range[1];
      field.focus();
    }
    notifyMathFieldInput(field);
  };
  const notifyMathFieldInput = (field: MathfieldElement) => {
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  };
  const handleMathKeyPress = (key: string) => {
    if (key.startsWith('insertCode:')) {
      const language = key.slice('insertCode:'.length);
      if (language === 'python' || language === 'mysql' || language === 'html' || language === 'css') {
        handleInsertCodeBlock(language);
      }
      return;
    }
    if (chatTopic === 'Tin học') {
      const activePart = activeComposerPartRef.current;
      const editorView = activePart?.type === 'code'
        ? composerEditorsRef.current.get(activePart.id)
        : undefined;
      const textarea = activePart?.type === 'text'
        ? composerTextareasRef.current.get(activePart.id)
        : undefined;
      if (key === 'codeAbc') {
        if (editorView) editorView.focus();
        else textarea?.focus();
        return;
      }

      let insertedText = key;
      if (key === 'codeTab') insertedText = '    ';
      else if (key === 'space') insertedText = ' ';
      else if (key === '↵') insertedText = '\n';
      else if (key === '⌫') {
        if (editorView) {
          const { from, to } = editorView.state.selection.main;
          let start = from;
          if (start === to  && start > 0) {
            const previousCharacter = Array.from(editorView.state.sliceDoc(Math.max(0, start - 2), start)).pop();
            start -= previousCharacter?.length ?? 1;
          }
          editorView.dispatch({ changes: { from: start, to, insert: '' }, selection: { anchor: start } });
          if (activePart) handleComposerPartChange(activePart.id, editorView.state.doc.toString());
          editorView.focus();
          return;
        }
        if (!textarea) return;
        let start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        if (start === end  && start > 0) {
          const previousCharacter = Array.from(textarea.value.slice(0, start)).pop();
          start -= previousCharacter?.length ?? 1;
        }
        textarea.setRangeText('', start, end, 'end');
        if (activePart) handleComposerPartChange(activePart.id, textarea.value);
        return;
      }

      if (editorView) {
        const { from, to } = editorView.state.selection.main;
        editorView.dispatch({
          changes: { from, to, insert: insertedText },
          selection: { anchor: from + insertedText.length },
        });
        if (activePart) handleComposerPartChange(activePart.id, editorView.state.doc.toString());
        editorView.focus();
        return;
      }
      if (!textarea) return;
      textarea.setRangeText(insertedText, textarea.selectionStart, textarea.selectionEnd, 'end');
      if (activePart) handleComposerPartChange(activePart.id, textarea.value);
      return;
    }

    if (isPlainTextTopic(chatTopic)) {
      const textarea = codeInputRef.current;
      if (!textarea) return;
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      if (key === '⌫') {
        const previousCharacter = Array.from(textarea.value.slice(0, start)).pop();
        const deleteStart = start === end  && start > 0
          ? start - (previousCharacter?.length ?? 1)
          : start;
        textarea.setRangeText('', deleteStart, end, 'end');
        setInput(textarea.value);
        return;
      }
      if (key === '<' || key === '>') {
        const caret = start === end
          ? key === '<'
            ? Math.max(0, start - (Array.from(textarea.value.slice(0, start)).pop()?.length ?? 1))
            : Math.min(textarea.value.length, end + (Array.from(textarea.value.slice(end))[0]?.length ?? 1))
          : key === '<' ? start : end;
        textarea.setSelectionRange(caret, caret);
        return;
      }
      const insertedText = key === 'space' ? ' ' : key === '↵' ? '\n' : key;
      textarea.setRangeText(insertedText, start, end, 'end');
      setInput(textarea.value);
      return;
    }

    const field = mathFieldRef.current;
    if (!field) return;

    if (key === 'superscript' || key === 'subscript' || key === 'hydrogenSubscript' || key === '^') {
      const position = field.position;
      const previousAtom = field.selectionIsCollapsed  && position > 0
        ? field.getValue(position - 1, position, 'latex-unstyled')
        : '';
      const hasPreviousBase = /(?:[\p{L}\p{N}]|\\(?:text|mathrm)\{[^{}]*[\p{L}\p{N}]\})$/u.test(previousAtom);
      const script = key === 'subscript' || key === 'hydrogenSubscript' ? '_' : '^';
      const template = hasPreviousBase ? `${script}{#?}` : `#?${script}{#?}`;
      insertMathTemplate(field, template);
      return;
    }

    if (key === '←' || key === '→') {
      if (key === '→'  && moveToNextIsotopePart(field)) return;
      field.executeCommand(key === '←' ? 'moveToPreviousChar' : 'moveToNextChar');
      return;
    }

    if (key === '⌫') {
      if (deleteEmptyOxidationStateAtStart(field)) {
        setInput(isEmptyMathFieldValue(field.value) ? '' : field.value);
        return;
      }
      field.executeCommand('deleteBackward');
      notifyMathFieldInput(field);
      return;
    }

    if (key === 'space') {
      field.insert(' ', { mode: 'text', selectionMode: 'after', focus: false });
      notifyMathFieldInput(field);
      return;
    }
    if (key === '↵') {
      field.insert('\\\\', { mode: 'math', selectionMode: 'after', focus: false });
      notifyMathFieldInput(field);
      return;
    }

    const template = MATH_KEY_TEMPLATES[key];
    if (template) {
      if (key === 'isotope') {
        const [selection] = field.selection.ranges;
        field.dataset.isotopeStart = String(selection?.[0] ?? field.position);
        field.insert(template, {
          mode: 'math',
          selectionMode: 'placeholder',
          focus: false,
        });
        field.executeCommand('moveToNextPlaceholder');
        const [range] = field.selection.ranges;
        if (range  && range[0] !== range[1]) {
          field.position = range[1];
          field.focus();
        }
        notifyMathFieldInput(field);
      } else {
        insertMathTemplate(field, template);
      }
    } else {
      field.insert(MATH_KEY_LATEX[key] ?? key, {
        mode: 'math',
        selectionMode: 'after',
        focus: false,
      });
      notifyMathFieldInput(field);
    }
  };
  const autoSendStartedRef = useRef(false);
  const handleSendRef = useRef<((text?: string) => Promise<void>) | null>(null);
  const pendingRequestRef = useRef<PendingChatRequest | null>(null);

  useEffect(() => {
    const updateFullscreen = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', updateFullscreen);
    return () => document.removeEventListener('fullscreenchange', updateFullscreen);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (document.fullscreenEnabled  && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      } else {
        setError('Trình duyệt này không hỗ trợ chế độ toàn màn hình.');
      }
    } catch (fullscreenError) {
      setError(fullscreenError instanceof Error
        ? `Không thể bật toàn màn hình: ${fullscreenError.message}`
        : 'Không thể bật chế độ toàn màn hình.');
    }
  };

  useEffect(() => {
    cancelSpeech();
  }, [role, cancelSpeech]);

  useEffect(() => {
    if (role !== 'student' || !userId) return;
    const result = readExplanationStyle(userId, role);
    if (result.error) {
      setError(result.error);
      return;
    }
    setExplanationStyle(result.style);
  }, [role, userId]);

  useEffect(() => {
    const desktopViewport = window.matchMedia('(min-width: 1280px)');
    const syncHistoryVisibility = () => setHistoryOpen(desktopViewport.matches);
    desktopViewport.addEventListener('change', syncHistoryVisibility);
    return () => desktopViewport.removeEventListener('change', syncHistoryVisibility);
  }, []);

  const handleImageSelection = useCallback((file?: File) => {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Chỉ hỗ trợ ảnh JPEG, PNG hoặc WebP.');
      return;
    }
    if (file.size === 0 || file.size > 5 * 1024 * 1024) {
      setError('Ảnh đính kèm phải có dung lượng tối đa 5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        setError('Không thể đọc ảnh đã chọn.');
        return;
      }
      setSelectedImage({ file, previewUrl: reader.result });
      setError('');
    };
    reader.onerror = () => setError('Không thể đọc ảnh đã chọn.');
    reader.readAsDataURL(file);
  }, []);

  useEffect(() => {
    if (!initialImage) return;
    handleImageSelection(initialImage);
    onInitialImageConsumed?.();
  }, [handleImageSelection, initialImage, onInitialImageConsumed]);

  const handlePasteImage = (event: ClipboardEvent) => {
    const clipboardData = event.clipboardData;
    if (!clipboardData) return;
    const imageItem = Array.from(clipboardData.items)
      .find((item) => item.kind === 'file'  && item.type.startsWith('image/'));
    const pastedImage = imageItem?.getAsFile()
      ?? Array.from(clipboardData.files).find((file) => file.type.startsWith('image/'));
    if (!pastedImage) return;
    event.preventDefault();
    if (pastedImage.name) {
      handleImageSelection(pastedImage);
      return;
    }
    const extension = pastedImage.type === 'image/png' ? 'png'
      : pastedImage.type === 'image/webp' ? 'webp' : 'jpg';
    handleImageSelection(new File([pastedImage], `clipboard-image-${Date.now()}.${extension}`, {
      type: pastedImage.type,
      lastModified: Date.now(),
    }));
  };

  const removeSelectedImage = () => {
    setSelectedImage(null);
    if (imageInputRef.current) imageInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  };

  const startNewConversation = () => {
    speech.cancel();
    pendingRequestRef.current = null;
    setMathKeyboardOpen(false);
    setSubject(role === 'student' ? (initialSubject ?? '') : '');
    setChatTopic(role === 'student' ? toChatTopic(initialSubject ?? '') : '');
    setActiveConversationId(null);
    setMessages(getInitialMessages(role, gender, language));
    updateComposerParts([createTextPart()]);
    setAutoFocusPartId(null);
    composerTextareasRef.current.clear();
    composerEditorsRef.current.clear();
    activeComposerPartRef.current = null;
    setSelectedImage(null);
    if (!window.matchMedia('(min-width: 1280px)').matches) setHistoryOpen(false);
    if (imageInputRef.current) imageInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    setError('');
  };

  const refreshConversationList = async () => {
    const updatedConversations = await requestConversationList();
    setConversations(updatedConversations);
  };

  const openConversation = async (conversationId: string) => {
    if (thinking) return;
    speech.cancel();
    setHistoryLoading(true);
    setError('');
    try {
      const conversation = await requestConversation(conversationId);
      speech.cancel();
      pendingRequestRef.current = null;
      setMathKeyboardOpen(false);
      setActiveConversationId(conversation.id);
      setSubject(conversation.subject === 'Tổng hợp' ? '' : conversation.subject);
      setChatTopic(toChatTopic(conversation.subject));
      setMessages(conversation.messages.map((message) => toChatMessage(message, conversation.id)));
      updateComposerParts([createTextPart()]);
      setAutoFocusPartId(null);
      composerTextareasRef.current.clear();
      composerEditorsRef.current.clear();
      activeComposerPartRef.current = null;
      removeSelectedImage();
      if (!window.matchMedia('(min-width: 1280px)').matches) setHistoryOpen(false);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Không thể mở cuộc trò chuyện.');
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (initialConversationId) void openConversation(initialConversationId);
    // The initial ID is only consumed when this chat instance mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialConversationId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, thinking]);

  useEffect(() => {
    let cancelled = false;
    const loadConversations = async () => {
      setHistoryLoading(true);
      setHistoryError('');
      try {
        let serverConversations = await requestConversationList();
        if (role === 'student') {
          const legacy = readLegacyStudentConversations();
          if (legacy.loadError) throw new Error(legacy.loadError);
          if (legacy.keyPresent) {
            if (legacy.conversations.length > 0) {
              await importLegacyConversationsRequest(legacy.conversations);
            }
            localStorage.removeItem('eduflow-ai-chat-history');
            serverConversations = await requestConversationList();
          }
        }
        if (!cancelled) setConversations(serverConversations);
      } catch (loadError) {
        if (!cancelled) {
          setHistoryError(loadError instanceof Error ? loadError.message : 'Không thể tải lịch sử chat.');
        }
      } finally {
        if (!cancelled) setHistoryLoading(false);
      }
    };
    void loadConversations();
    return () => { cancelled = true; };
  }, [role]);

  const handleSend = async (text?: string) => {
    if (speech.listening) {
      setError('Hãy dừng nhập giọng nói trước khi gửi.');
      return;
    }
    const isCodeTopic = chatTopic === 'Tin học';
    const isPlainTextChat = isCodeTopic || isPlainTextTopic(chatTopic);
    const rawContent = isPlainTextChat
      ? text !== undefined
        ? mathFieldValueToPlainText(text)
        : isCodeTopic
          ? serializeComposerParts(composerPartsRef.current)
          : mathFieldValueToPlainText(input)
      : serializeMathFieldValue((text !== undefined ? toMathFieldValue(text) : input).trim());
    const renderAsMath = !isPlainTextChat
       && (latexTypingEnabledRef.current || /\\[a-zA-Z]+|[{}_^]/.test(rawContent));
    const content = isPlainTextChat
      ? (rawContent.trim() ? rawContent : (selectedImage ? 'Hãy mô tả và phân tích ảnh đính kèm.' : ''))
      : rawContent
        ? formatChatMessageContent(rawContent, renderAsMath)
        : selectedImage ? 'Hãy mô tả và phân tích ảnh đính kèm.' : '';
    if ((!content.trim()  && !selectedImage) || thinking) return;
    const imageToSend = selectedImage;
    let explanationStyle: ExplanationStyle = 'detailed';
    let weeklyPlanContext: ReturnType<typeof getStudentWeeklyPlanContext>;
    if (role === 'student' || role === 'lecturer') {
      if (!userId) {
        setError('Không thể xác định tài khoản để tải thiết lập AI.');
        return;
      }
      const { style, error: settingsError } = readExplanationStyle(userId, role);
      if (settingsError) {
        setError(settingsError);
        return;
      }
      explanationStyle = style;
      if (role === 'student') {
        try {
          weeklyPlanContext = getStudentWeeklyPlanContext(studentId);
        } catch (contextError) {
          setError(contextError instanceof Error ? contextError.message : 'Không thể đọc kế hoạch tuần đã lưu.');
          return;
        }
      }
    }
    const requestSignature = JSON.stringify({
      content,
      conversationId: activeConversationId,
      subject,
      chatTopic,
      language,
      explanationStyle,
      weeklyPlanContext: role === 'student' ? weeklyPlanContext : null,
      image: imageToSend
        ? [imageToSend.file.name, imageToSend.file.size, imageToSend.file.lastModified]
        : null,
    });
    const pendingRequest = getPendingChatRequest(pendingRequestRef.current, requestSignature);
    const isRetry = pendingRequest === pendingRequestRef.current;
    const userMsg: ChatMessage = isRetry
      ? messages.find((messageItem) => messageItem.id === pendingRequest.optimisticMessageId) ?? {
        id: pendingRequest.optimisticMessageId,
        role: 'user',
        content,
        time: 'Bây giờ',
        timestamp: new Date().toISOString(),
      }
      : {
        id: pendingRequest.optimisticMessageId,
        role: 'user',
        content,
        time: 'Bây giờ',
        timestamp: new Date().toISOString(),
        ...(imageToSend ? { imagePreviewUrl: imageToSend.previewUrl, imageName: imageToSend.file.name } : {}),
      };
    const idempotencyKey = pendingRequest.idempotencyKey;
    if (!isRetry) {
      pendingRequestRef.current = pendingRequest;
      setMessages((m) => [...m, userMsg]);
    }
    if (isCodeTopic) {
      updateComposerParts([createTextPart()]);
      setAutoFocusPartId(null);
      composerTextareasRef.current.clear();
      composerEditorsRef.current.clear();
      activeComposerPartRef.current = null;
    } else {
      setInput('');
    }
    setMathKeyboardOpen(false);
    setThinking(true);
    setError('');
    try {
      const requestBody = new FormData();
      requestBody.append('message', content);
      requestBody.append('contentSource', 'user');
      requestBody.append('idempotencyKey', idempotencyKey);
      if (activeConversationId) requestBody.append('conversationId', activeConversationId);
      requestBody.append('explanationStyle', explanationStyle);
      const requestSubject = chatTopic || subject;
      if (role === 'student') {
        requestBody.append('subject', requestSubject);
        requestBody.append('language', language);
        if (weeklyPlanContext) requestBody.append('weeklyPlanContext', JSON.stringify(weeklyPlanContext));
      } else if (requestSubject) {
        requestBody.append('subject', requestSubject);
      }
      if (imageToSend) requestBody.append('image', imageToSend.file);
      const response = await authenticatedFetch('/api/ai/chat', {
        method: 'POST',
        body: requestBody,
      });
      const result: unknown = await response.json();
      const data = isRecord(result)  && isRecord(result.data) ? result.data : null;
      const reply = data  && typeof data.reply === 'string' ? data.reply : '';
      const conversationId = data  && typeof data.conversationId === 'string' ? data.conversationId : null;
      const userMessageId = data  && typeof data.userMessageId === 'string' ? data.userMessageId : null;
      const assistantMessageId = data  && typeof data.assistantMessageId === 'string'
        ? data.assistantMessageId
        : null;
      if (!response.ok || !isRecord(result) || result.success !== true || !reply
        || !conversationId || !userMessageId || !assistantMessageId) {
        throw new Error(isRecord(result)  && typeof result.message === 'string'
          ? result.message
          : 'Không thể kết nối tới AI server.');
      }
      const detectedSubject = role === 'student'  && data  && typeof data.subject === 'string'
        ? data.subject
        : undefined;
      setActiveConversationId(conversationId);
      if (detectedSubject) setSubject(detectedSubject === 'Chưa phân loại' ? '' : detectedSubject);
      const imagePath = imageToSend
        ? `/api/ai/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(userMessageId)}/image`
        : undefined;
      pendingRequestRef.current = null;
      setMessages((currentMessages) => [
        ...currentMessages.map((messageItem) => (
          messageItem.id === userMsg.id
            ? {
              ...messageItem,
              id: userMessageId,
              ...(imagePath ? { imagePath, imagePreviewUrl: undefined } : {}),
            }
            : messageItem
        )),
        ...(currentMessages.some((messageItem) => messageItem.id === assistantMessageId) ? [] : [{
        id: assistantMessageId,
        role: 'assistant',
        content: reply,
        time: 'Bây giờ',
        timestamp: new Date().toISOString(),
        ...(detectedSubject ? { subject: detectedSubject } : {}),
        } as const]),
      ]);
      if (role === 'student'  && !isDemo) {
        void recordStudentLearningActivity('ai_chat').catch((activityError: unknown) => {
          console.error('Could not record student AI-study activity.', activityError);
        });
      }
      setSelectedImage(null);
      if (imageInputRef.current) imageInputRef.current.value = '';
      await refreshConversationList();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Không thể kết nối tới AI server.');
    } finally {
      setThinking(false);
    }
  };

  useEffect(() => {
    handleSendRef.current = handleSend;
  });

  useEffect(() => {
    const prompt = initialPrompt?.trim();
    if (!autoSendInitialPrompt || !prompt || autoSendStartedRef.current) return;
    autoSendStartedRef.current = true;
    onInitialPromptConsumed?.();
    if (handleSendRef.current) void handleSendRef.current(toMathFieldValue(prompt));
  }, [autoSendInitialPrompt, initialPrompt, onInitialPromptConsumed]);

  const updateExplanationStyle = (style: ExplanationStyle) => {
    if (!userId) {
      setError('Không thể xác định tài khoản để lưu thiết lập AI.');
      return;
    }
    const result = readUserSettings(userId, role);
    if (result.error) {
      setError(result.error);
      return;
    }
    try {
      saveUserSettings(userId, { ...result.settings, explanationStyle: style }, role);
      setExplanationStyle(style);
      setError('');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Không thể lưu thiết lập AI trên thiết bị này.');
    }
  };

  const handleToggleBookmark = async (message: ChatMessage, messageIndex: number) => {
    const id = `answer-${message.id}`;
    setBookmarkBusy(true);
    try {
      if (savedAnswerIds.has(id)) {
        await saved.removeSavedItem('answer', id);
        setError('');
        return;
      }

      const question = messages.slice(0, messageIndex).reverse().find((item) => item.role === 'user')?.content
        ?? 'Lời giải EduBot';
      const cleanTitle = question.replace(/\s+/g, ' ').trim() || 'Lời giải EduBot';
      const title = cleanTitle.length > 72 ? `${cleanTitle.slice(0, 69)}...` : cleanTitle;
      await saved.saveItem({
        id,
        type: 'answer',
        title,
        subject: message.subject ?? (subject || 'Tổng hợp'),
        question,
        answer: message.content,
        ...(activeConversationId ? { conversationId: activeConversationId } : {}),
        savedAt: new Date().toISOString(),
      });
      setError('');
    } catch (storageError) {
      setError(storageError instanceof Error ? storageError.message : 'Không thể cập nhật kho lưu trữ.');
    } finally {
      setBookmarkBusy(false);
    }
  };

  const deleteChatConversation = async (conversationId: string) => {
    try {
      await deleteConversationRequest(conversationId);
      setConversations((current) => current.filter((conversation) => conversation.id !== conversationId));
      if (activeConversationId === conversationId) startNewConversation();
      setError('');
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Không thể xóa cuộc trò chuyện.');
    }
  };

  if (role === 'student') {
    return (
      <div
        className="edu-ai-chat-scope relative flex h-[calc(100dvh-4rem-env(safe-area-inset-bottom))] min-h-0 flex-none overflow-hidden bg-white md:h-auto md:min-h-0 md:flex-1 md:rounded-2xl md:border md:border-slate-200"
      >
        {historyOpen  && <button type="button" aria-label={t(language, "Đóng lịch sử chat")} onClick={() => setHistoryOpen(false)} className="absolute inset-0 z-10 bg-slate-950/40 md:hidden" />}
        {historyOpen  && (
          <aside data-guide-target="shared-ai-chat-history-sidebar" data-guide-large-target className="absolute inset-y-0 left-0 z-20 flex w-[min(50vw,20rem)] flex-col border-r border-slate-200 bg-white md:relative md:w-56 md:shrink-0 md:bg-slate-50 xl:w-72">
            <div className="p-1 md:p-3">
              <button type="button" aria-label={t(language, "Cuộc trò chuyện mới")} disabled={thinking} onClick={startNewConversation} className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-2 py-3 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 md:px-3">
                <Plus className="h-4 w-4 shrink-0" /> <span className="md:hidden">{t(language, "Chat mới")}</span><span className="hidden md:inline">{t(language, "Cuộc trò chuyện mới")}</span>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-0 pb-3 md:px-2">
              <h2 className="px-1 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500 md:px-3">{t(language, "Lịch sử chat")}</h2>
              {historyError  && <p role="alert" className="mx-2 mb-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{historyError}</p>}
              {historyLoading  && <p className="px-3 py-2 text-sm text-slate-400">{t(language, "Đang tải lịch sử...")}</p>}
              {!historyLoading  && conversations.length ? (
                <div className="space-y-1">
                  {conversations.map((conversation) => (
                    <div key={conversation.id} className={`group flex items-center gap-0 rounded-xl ${conversation.id === activeConversationId ? 'bg-blue-100 text-blue-900' : 'text-slate-700 hover:bg-white'}`}>
                      <button type="button" title={conversation.title} disabled={thinking || historyLoading} onClick={() => void openConversation(conversation.id)} className="min-w-0 flex-1 px-1 py-2.5 text-left disabled:opacity-50 md:px-3">
                        <MathText text={conversation.title} singleLine className="min-w-0 overflow-hidden text-sm font-medium" />
                        <span className="mt-0.5 block text-xs text-slate-500">{conversation.subject || t(language, "Tổng hợp")}</span>
                      </button>
                      <button type="button" disabled={thinking} onClick={() => void deleteChatConversation(conversation.id)} aria-label={t(language, 'chat.conversation.delete', { title: conversation.title })} className="mr-0 rounded-lg p-1 text-slate-400 opacity-0 transition hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100 focus:opacity-100 disabled:cursor-not-allowed disabled:opacity-50 md:mr-1 md:p-2">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : !historyLoading  && (
                <p className="px-3 py-2 text-sm text-slate-400">{t(language, "Lịch sử cuộc trò chuyện sẽ hiển thị tại đây.")}</p>
              )}
            </div>
          </aside>
        )}

        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex min-h-12 items-center justify-between border-b border-slate-100 px-3 py-1.5 md:flex-wrap md:gap-3 md:px-4 md:py-3 lg:px-5">
            <div className="flex min-w-0 items-center gap-3">
              {onExit  && (
                <button type="button" onClick={onExit} className="hidden shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 px-2.5 py-2 text-sm font-semibold text-slate-600 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700 md:inline-flex">
                  <ArrowLeft className="h-4 w-4" /> {t(language, "Thoát")}
                </button>
              )}
              <button type="button" data-guide-target="shared-ai-chat-history" onClick={() => setHistoryOpen((open) => !open)} aria-label={t(language, historyOpen ? 'chat.history.collapse' : 'chat.history.expand')} className="rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-slate-50">
                {historyOpen ? <PanelLeftClose className="h-5 w-5" /> : <PanelLeftOpen className="h-5 w-5" />}
              </button>
              <div className="hidden min-w-0 md:block">
                <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">{t(language, "Trợ lý học tập")}</p>
                <h2 className="truncate font-semibold text-slate-900">{subject ? `${t(language, "Trò chuyện môn")} ${subject}` : t(language, "Hỏi EduBot bất kỳ môn nào")}</h2>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {onShowGuide  && (
                <button
                  type="button"
                  onClick={onShowGuide}
                  data-guide-target="help-button"
                  aria-label={t(language, 'Mở hướng dẫn sử dụng')}
                  title={t(language, 'Mở hướng dẫn sử dụng')}
                  className="rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 md:hidden"
                >
                  <CircleHelp className="h-5 w-5" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                aria-label={t(language, isFullscreen ? 'chat.fullscreen.exit' : 'chat.fullscreen.enter')}
                title={t(language, isFullscreen ? 'chat.fullscreen.exit' : 'chat.fullscreen.enter')}
                className="rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 md:hidden"
              >
                {isFullscreen ? <Minimize2 className="h-5 w-5" /> : <Maximize2 className="h-5 w-5" />}
              </button>
              <ChatTopicSelector value={chatTopic} onChange={handleChatTopicChange} disabled={thinking} />
            </div>
          </header>

          <ChatMessageList messages={messages} role={role} userAvatar={avatarUrl} userInitials={userInitials} thinking={thinking} savedAnswerIds={savedAnswerIds} bookmarkDisabled={bookmarkBusy || saved.loading || Boolean(saved.error)} onBookmark={handleToggleBookmark} endRef={endRef} skipAutoMath={chatTopic === 'Tin học' || isPlainTextTopic(chatTopic)} />

          {error  && <p role="alert" className="mx-4 mb-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:mx-6">{error}</p>}
          {saved.error  && <p role="alert" className="mx-4 mb-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:mx-6">{saved.error}</p>}
          <form onSubmit={(event) => { event.preventDefault(); void handleSend(); }} data-guide-target="shared-ai-chat-composer" style={mobileComposerStyle} className="fixed inset-x-0 z-[60] mx-auto w-auto max-w-[1480px] border-t border-slate-100 bg-white p-2 sm:p-3 md:static md:z-auto md:w-full md:max-w-none md:self-stretch">
            <SpeechStatus speech={speech} />
            {selectedImage  && (
              <div className="mb-3 flex items-center gap-3 rounded-xl border border-blue-100 bg-blue-50 p-2">
                <img src={selectedImage.previewUrl} alt={t(language, "Ảnh sẽ gửi")} className="h-16 w-16 rounded-lg object-cover" />
                <span className="min-w-0 flex-1 truncate text-sm text-slate-600">{selectedImage.file.name}</span>
                <button type="button" disabled={thinking} onClick={removeSelectedImage} aria-label={t(language, "Bỏ ảnh đính kèm")} className="rounded-lg p-2 text-slate-500 hover:bg-white hover:text-rose-600 disabled:opacity-50">
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
            <div className="flex flex-col gap-2 xl:flex-row xl:items-end">
              <div className="flex min-w-0 items-end gap-1.5 xl:flex-1 xl:gap-2">
                <input ref={imageInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => { handleImageSelection(event.target.files?.[0]); event.target.value = ''; }} />
                <input ref={cameraInputRef} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="hidden" onChange={(event) => { handleImageSelection(event.target.files?.[0]); event.target.value = ''; }} />
                <div data-guide-target="student-ai-chat-attachment" className="relative shrink-0 xl:hidden">
                  <button type="button" data-guide-target="student-ai-chat-options" disabled={thinking} onClick={() => setMobileToolsOpen((open) => !open)} aria-label={t(language, "Thêm tùy chọn")} aria-expanded={mobileToolsOpen} className="rounded-xl p-2.5 text-slate-500 transition hover:bg-slate-100 disabled:opacity-50">
                    <Plus className="h-5 w-5" />
                  </button>
                  {mobileToolsOpen  && (
                    <div className="absolute bottom-full left-0 z-50 mb-2 w-56 space-y-1 rounded-xl border border-slate-200 bg-white p-2">
                      <button type="button" disabled={thinking} onClick={() => { setMobileToolsOpen(false); imageInputRef.current?.click(); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                        <Paperclip className="h-4 w-4" /> {t(language, "Chọn ảnh")}
                      </button>
                      <label className="block px-3 pt-2 text-xs font-medium text-slate-500" htmlFor="student-mobile-chat-style">{t(language, "Phong cách trả lời")}</label>
                      <select id="student-mobile-chat-style" data-guide-target="student-ai-chat-options" aria-label={t(language, "Chế độ trả lời của EduBot")} value={explanationStyle} onChange={(event) => { updateExplanationStyle(event.target.value as ExplanationStyle); setMobileToolsOpen(false); }} disabled={thinking} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-700 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 disabled:opacity-50">
                        <option value="concise">{t(language, "Ngắn gọn — giải luôn")}</option>
                        <option value="detailed">{t(language, "Chi tiết — giải đầy đủ")}</option>
                        <option value="thinking">{t(language, "Tư duy — hỏi gợi mở")}</option>
                      </select>
                    </div>
                  )}
                </div>
                <div className="hidden shrink-0 items-end gap-1 xl:flex">
                  <button type="button" data-guide-target="student-ai-chat-attachment" disabled={thinking} onClick={() => imageInputRef.current?.click()} aria-label={t(language, "Đính kèm ảnh")} title={t(language, "Chọn ảnh hoặc dán ảnh")} className="shrink-0 rounded-xl p-2.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50">
                    <Paperclip className="h-5 w-5" />
                  </button>
                  <LatexTypingButton enabled={latexTypingEnabled} onClick={toggleLatexTyping} disabled={thinking || chatTopic === 'Tin học' || isPlainTextTopic(chatTopic)} />
                  <button type="button" disabled={thinking} onClick={() => cameraInputRef.current?.click()} aria-label={t(language, "Chụp ảnh")} title={t(language, "Chụp ảnh bằng camera")} className="chat-camera-control shrink-0 rounded-xl p-2.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50">
                    <Camera className="h-5 w-5" />
                  </button>
                </div>
                <div className="xl:hidden">
                  <LatexTypingButton enabled={latexTypingEnabled} onClick={toggleLatexTyping} compact disabled={thinking || chatTopic === 'Tin học' || isPlainTextTopic(chatTopic)} />
                </div>
                <ChatMathInput
                  fieldRef={mathFieldRef}
                  codeInputRef={codeInputRef}
                  codeEditorRef={codeEditorRef}
                  composerParts={composerParts}
                  onComposerPartChange={handleComposerPartChange}
                  onInsertCodeBlock={handleInsertCodeBlock}
                  onRemoveCodeBlock={handleRemoveCodeBlock}
                  composerTextareasRef={composerTextareasRef}
                  composerEditorsRef={composerEditorsRef}
                  activeComposerPartRef={activeComposerPartRef}
                  autoFocusPartId={autoFocusPartId}
                  onAutoFocusHandled={(partId) => setAutoFocusPartId((current) => current === partId ? null : current)}
                  value={input}
                  onChange={setInput}
                  onSend={() => { void handleSend(); }}
                  onPaste={handlePasteImage}
                  placeholder={isMobileChat ? t(language, "Nhập câu hỏi...") : t(language, "Nhập câu hỏi hoặc dán ảnh...")}
                  guideTarget="student-ai-chat-input"
                  disabled={thinking}
                  latexTypingEnabled={latexTypingEnabled}
                  codeMode={chatTopic === 'Tin học'}
                  plainTextMode={isPlainTextTopic(chatTopic)}
                />
                <div className="flex shrink-0 items-center gap-0.5 xl:hidden">
                  <SpeechButton speech={speech} disabled={thinking} guideTarget="student-ai-chat-microphone" />
                  {supportsMathKeyboard  && <KeyboardButton onClick={toggleMathKeyboard} open={mathKeyboardOpen} />}
                  <button type="button" disabled={thinking} onClick={() => cameraInputRef.current?.click()} aria-label={t(language, "Chụp ảnh")} title={t(language, "Chụp ảnh bằng camera")} className="chat-camera-control shrink-0 rounded-xl p-2.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50">
                    <Camera className="h-5 w-5" />
                  </button>
                </div>
                <button type="submit" data-guide-target="student-ai-chat-send" onPointerDown={(event) => { if (event.pointerType === 'touch') event.preventDefault(); }} disabled={(!input.trim()  && !selectedImage) || thinking || speech.listening} className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 xl:hidden" aria-label={t(language, "Gửi tin nhắn")}>
                  <Send className="h-4 w-4" />
                </button>
              </div>
              <div className="flex shrink-0 items-center justify-end gap-2">
                <select
                  data-guide-target="student-ai-chat-options"
                  aria-label={t(language, "Chế độ trả lời của EduBot")}
                  title={t(language, "Chọn phong cách trả lời")}
                  value={explanationStyle}
                  onChange={(event) => updateExplanationStyle(event.target.value as ExplanationStyle)}
                  disabled={thinking}
                  className="hidden h-11 w-[184px] shrink-0 rounded-xl border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 disabled:opacity-50 xl:block xl:px-3 xl:text-sm"
                >
                  <option value="concise">{t(language, "Ngắn gọn — giải luôn")}</option>
                  <option value="detailed">{t(language, "Chi tiết — giải đầy đủ")}</option>
                  <option value="thinking">{t(language, "Tư duy — hỏi gợi mở")}</option>
                </select>
                <div className="hidden items-center gap-0.5 xl:flex">
                  <SpeechButton speech={speech} disabled={thinking} guideTarget="student-ai-chat-microphone" />
                  {supportsMathKeyboard  && <KeyboardButton onClick={toggleMathKeyboard} open={mathKeyboardOpen} />}
                </div>
                <button type="submit" data-guide-target="student-ai-chat-send" disabled={(!input.trim()  && !selectedImage) || thinking || speech.listening} className="hidden h-11 shrink-0 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 xl:inline-flex">
                  {t(language, "Gửi")} <Send className="h-4 w-4" />
                </button>
              </div>
            </div>
            {mathKeyboardOpen  && supportsMathKeyboard  && <MathKeyboardPanel onKeyPress={handleMathKeyPress} chatTopic={chatTopic} />}
          </form>
        </section>
      </div>
    );
  }

  return (
    <div
      className="edu-ai-chat-scope relative flex h-[calc(100dvh-4rem-env(safe-area-inset-bottom))] min-h-0 flex-none overflow-hidden bg-white animate-fadeIn md:h-auto md:min-h-0 md:flex-1 md:rounded-2xl md:border md:border-slate-200"
    >
      {historyOpen  && <button type="button" aria-label="Đóng lịch sử chat" onClick={() => setHistoryOpen(false)} className="absolute inset-0 z-10 bg-slate-950/40 md:hidden" />}
      {historyOpen  && (
        <aside data-guide-target="shared-ai-chat-history-sidebar" data-guide-large-target className="absolute inset-y-0 left-0 z-20 flex w-[min(50vw,20rem)] flex-col border-r border-slate-200 bg-white md:relative md:w-56 md:shrink-0 md:bg-slate-50 xl:w-72">
          <div className="p-1 md:p-3">
            <button type="button" aria-label="Cuộc trò chuyện mới" disabled={thinking} onClick={startNewConversation} className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-2 py-3 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 md:px-3">
              <Plus className="h-4 w-4 shrink-0" /> <span className="md:hidden">Chat mới</span><span className="hidden md:inline">Cuộc trò chuyện mới</span>
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-0 pb-3 md:px-2">
            <h2 className="px-1 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500 md:px-3">Lịch sử chat</h2>
            {historyError  && <p role="alert" className="mx-2 mb-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{historyError}</p>}
            {historyLoading  && <p className="px-3 py-2 text-sm text-slate-400">Đang tải lịch sử...</p>}
            {!historyLoading  && conversations.length > 0  && (
              <div className="space-y-1">
                {conversations.map((conversation) => (
                  <div key={conversation.id} className={`group flex items-center gap-0 rounded-xl ${conversation.id === activeConversationId ? 'bg-blue-100 text-blue-900' : 'text-slate-700 hover:bg-white'}`}>
                    <button type="button" title={conversation.title} disabled={thinking || historyLoading} onClick={() => void openConversation(conversation.id)} className="min-w-0 flex-1 px-1 py-2.5 text-left disabled:opacity-50 md:px-3">
                      <MathText text={conversation.title} singleLine className="min-w-0 overflow-hidden text-sm font-medium" />
                    </button>
                    <button type="button" disabled={thinking} onClick={() => void deleteChatConversation(conversation.id)} aria-label={`Xóa cuộc trò chuyện ${conversation.title}`} className="mr-0 rounded-lg p-1 text-slate-400 opacity-0 transition hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100 focus:opacity-100 disabled:opacity-50 md:mr-1 md:p-2">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {!historyLoading  && conversations.length === 0  && (
              <p className="px-3 py-2 text-sm text-slate-400">Các cuộc trò chuyện sẽ hiện ở đây.</p>
            )}
          </div>
        </aside>
      )}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col md:p-3 lg:p-4">
        <header className="flex min-h-12 items-center justify-between border-b border-slate-100 px-3 py-1.5 md:card md:mb-3 md:px-4 md:py-3">
          <div className="flex items-center gap-2.5">
            <button type="button" data-guide-target="shared-ai-chat-history" onClick={() => setHistoryOpen((open) => !open)} aria-label={historyOpen ? 'Thu gọn lịch sử chat' : 'Mở lịch sử chat'} className="rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-slate-50">
              {historyOpen ? <PanelLeftClose className="h-5 w-5" /> : <PanelLeftOpen className="h-5 w-5" />}
            </button>
            <img src="/eduflow-mark.png" alt="" className="hidden h-8 w-8 rounded-xl object-cover md:block" />
            <div className="hidden md:block">
              <h2 className="text-sm font-semibold text-slate-900">Trợ lý AI EduFlow</h2>
              <p className="text-xs text-slate-500">{activeConversationId ? 'Cuộc trò chuyện đã lưu' : 'Bắt đầu một cuộc trò chuyện mới'}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {onShowGuide  && (
              <button
                type="button"
                onClick={onShowGuide}
                data-guide-target="help-button"
                aria-label="Mở hướng dẫn sử dụng"
                title="Mở hướng dẫn sử dụng"
                className="rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 md:hidden"
              >
                <CircleHelp className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-label={isFullscreen ? 'Thoát toàn màn hình' : 'Bật toàn màn hình'}
              title={isFullscreen ? 'Thoát toàn màn hình' : 'Bật toàn màn hình'}
              className="rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 md:hidden"
            >
              {isFullscreen ? <Minimize2 className="h-5 w-5" /> : <Maximize2 className="h-5 w-5" />}
            </button>
            <ChatTopicSelector value={chatTopic} onChange={handleChatTopicChange} disabled={thinking} />
          </div>
        </header>

        <div className="card min-h-0 flex-1 space-y-3 overflow-y-auto p-4 pb-48 md:pb-4">
          {messages.map((msg, messageIndex) => {
            const dateKey = msg.timestamp ? getChatDateKey(msg.timestamp) : '';
            const previousTimestamp = messages[messageIndex - 1]?.timestamp;
            const isFirstMessageOfDay = Boolean(dateKey)
               && (!previousTimestamp || getChatDateKey(previousTimestamp) !== dateKey);
            return (
            <div key={msg.id} className="space-y-1">
            {isFirstMessageOfDay  && msg.timestamp  && (
              <p className="py-2 text-center text-xs font-medium text-slate-500">{formatChatTimestamp(msg.timestamp)}</p>
            )}
            <div className={`flex gap-3 ${msg.role === 'user' ? 'flex-row-reverse' : ''}`}>
              <ChatAvatar role={msg.role} userAvatar={avatarUrl} userInitials={userInitials} />
              <div className={`min-w-0 max-w-[90%] sm:max-w-[88%] lg:max-w-[75%] ${msg.role === 'user' ? 'text-right' : ''}`}>
                <div className={`inline-block rounded-2xl px-4 py-3 text-left text-sm leading-relaxed ${msg.role === 'user' ? 'bg-blue-600 text-white chat-user-markdown' : 'border border-slate-200 bg-slate-50 text-slate-700 markdown-body'}`}>
                  {msg.imagePath || msg.imagePreviewUrl ? (
                    <ChatImageAttachment imagePath={msg.imagePath} previewUrl={msg.imagePreviewUrl} imageName={msg.imageName} />
                  ) : null}
                  {msg.role === 'user' ? <ChatUserMessageText text={msg.content} skipAutoMath={chatTopic === 'Tin học' || isPlainTextTopic(chatTopic)} /> : (
                    <MathText text={msg.content} compact enableGfm className="max-w-none break-words text-sm" />
                  )}
                </div>
                <div className={`mt-1 flex items-center gap-2 px-1 ${msg.role === 'user' ? 'justify-end' : ''}`}>
                  {!isFirstMessageOfDay  && (
                    <p className="text-xs text-slate-400">
                      {msg.timestamp ? formatChatTime(msg.timestamp) : msg.time}
                    </p>
                  )}
                </div>
              </div>
            </div>
            </div>
            );
          })}
          {thinking  && (
            <div className="flex gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-600">
                <Sparkles className="h-4 w-4 animate-pulse text-white" />
              </div>
              <div className="flex items-center gap-1 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3" aria-label="EduBot đang trả lời">
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400" />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:150ms]" />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:300ms]" />
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>
        {error  && <p role="alert" className="mt-2 text-sm text-rose-600">{error}</p>}
        <form onSubmit={(event) => { event.preventDefault(); void handleSend(); }} data-guide-target="shared-ai-chat-composer" style={mobileComposerStyle} className="card fixed inset-x-0 z-[60] mx-auto w-auto max-w-[1480px] p-2 sm:p-3 md:static md:z-auto md:mt-3 md:w-full md:max-w-none md:self-stretch">
          {role === 'lecturer'  && <SpeechStatus speech={speech} />}
          {selectedImage  && (
            <div className="mb-3 flex items-center gap-3 rounded-xl border border-blue-100 bg-blue-50 p-2">
              <img src={selectedImage.previewUrl} alt="Ảnh sẽ gửi" className="h-16 w-16 rounded-lg object-cover" />
              <span className="min-w-0 flex-1 truncate text-sm text-slate-600">{selectedImage.file.name}</span>
              <button type="button" disabled={thinking} onClick={removeSelectedImage} aria-label="Bỏ ảnh đính kèm" className="rounded-lg p-2 text-slate-500 hover:bg-white hover:text-rose-600 disabled:opacity-50">
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
          <div className="flex items-end gap-2">
            <input ref={imageInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => { handleImageSelection(event.target.files?.[0]); event.target.value = ''; }} />
            <input ref={cameraInputRef} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="hidden" onChange={(event) => { handleImageSelection(event.target.files?.[0]); event.target.value = ''; }} />
            <div className="relative shrink-0 xl:hidden">
              <button type="button" data-guide-target="shared-ai-chat-options" disabled={thinking} onClick={() => setMobileToolsOpen((open) => !open)} aria-label="Thêm tùy chọn" aria-expanded={mobileToolsOpen} className="rounded-xl p-2.5 text-slate-500 transition hover:bg-slate-100 disabled:opacity-50">
                <Plus className="h-5 w-5" />
              </button>
              {mobileToolsOpen  && (
                <div className="absolute bottom-full left-0 z-50 mb-2 w-56 space-y-1 rounded-xl border border-slate-200 bg-white p-2">
                  <button type="button" disabled={thinking} onClick={() => { setMobileToolsOpen(false); imageInputRef.current?.click(); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                    <Paperclip className="h-4 w-4" /> Chọn ảnh
                  </button>
                  <label className="block px-3 pt-2 text-xs font-medium text-slate-500" htmlFor="teacher-mobile-chat-style">Phong cách trả lời</label>
                  <select id="teacher-mobile-chat-style" data-guide-target="shared-ai-chat-options" aria-label="Chế độ trả lời của EduBot" value={explanationStyle} onChange={(event) => { updateExplanationStyle(event.target.value as ExplanationStyle); setMobileToolsOpen(false); }} disabled={thinking} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-700 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 disabled:opacity-50">
                    <option value="concise">Ngắn gọn — giải luôn</option>
                    <option value="detailed">Chi tiết — giải đầy đủ</option>
                    <option value="thinking">Tư duy — hỏi gợi mở</option>
                  </select>
                </div>
              )}
            </div>
            <div className="hidden shrink-0 items-center gap-1 xl:flex">
              <button type="button" disabled={thinking} onClick={() => imageInputRef.current?.click()} aria-label="Đính kèm ảnh" title="Chọn ảnh hoặc dán ảnh" className="shrink-0 rounded-xl p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50">
                <Paperclip className="h-4 w-4" />
              </button>
              <LatexTypingButton enabled={latexTypingEnabled} onClick={toggleLatexTyping} compact disabled={thinking || chatTopic === 'Tin học' || isPlainTextTopic(chatTopic)} />
              <button type="button" disabled={thinking} onClick={() => cameraInputRef.current?.click()} aria-label="Chụp ảnh" title="Chụp ảnh bằng camera" className="chat-camera-control shrink-0 rounded-xl p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50">
                <Camera className="h-4 w-4" />
              </button>
            </div>
            <div className="xl:hidden">
              <LatexTypingButton enabled={latexTypingEnabled} onClick={toggleLatexTyping} compact disabled={thinking || chatTopic === 'Tin học' || isPlainTextTopic(chatTopic)} />
            </div>
            <ChatMathInput
              fieldRef={mathFieldRef}
              codeInputRef={codeInputRef}
              codeEditorRef={codeEditorRef}
              composerParts={composerParts}
              onComposerPartChange={handleComposerPartChange}
              onInsertCodeBlock={handleInsertCodeBlock}
              onRemoveCodeBlock={handleRemoveCodeBlock}
              composerTextareasRef={composerTextareasRef}
              composerEditorsRef={composerEditorsRef}
              activeComposerPartRef={activeComposerPartRef}
              autoFocusPartId={autoFocusPartId}
              onAutoFocusHandled={(partId) => setAutoFocusPartId((current) => current === partId ? null : current)}
              value={input}
              onChange={setInput}
              onSend={() => { void handleSend(); }}
              onPaste={handlePasteImage}
              placeholder={isMobileChat ? 'Nhập câu hỏi...' : 'Nhập câu hỏi hoặc dán ảnh...'}
              guideTarget="shared-ai-chat-input"
              disabled={thinking}
              latexTypingEnabled={latexTypingEnabled}
              codeMode={chatTopic === 'Tin học'}
              plainTextMode={isPlainTextTopic(chatTopic)}
            />
            <div className="flex shrink-0 items-center gap-0.5 xl:hidden">
              <SpeechButton speech={speech} disabled={thinking} />
              {supportsMathKeyboard  && <KeyboardButton onClick={toggleMathKeyboard} open={mathKeyboardOpen} />}
              <button type="button" disabled={thinking} onClick={() => cameraInputRef.current?.click()} aria-label="Chụp ảnh" title="Chụp ảnh bằng camera" className="chat-camera-control shrink-0 rounded-xl p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50">
                <Camera className="h-4 w-4" />
              </button>
            </div>
            <div className="hidden items-center gap-0.5 xl:flex">
              <SpeechButton speech={speech} disabled={thinking} />
              {supportsMathKeyboard  && <KeyboardButton onClick={toggleMathKeyboard} open={mathKeyboardOpen} />}
            </div>
            <button type="submit" onPointerDown={(event) => { if (event.pointerType === 'touch') event.preventDefault(); }} disabled={(!input.trim()  && !selectedImage) || thinking || speech.listening} className="btn-primary h-9 shrink-0 disabled:cursor-not-allowed disabled:opacity-50">
              <Send className="h-3.5 w-3.5" />
            </button>
          </div>
          {mathKeyboardOpen  && supportsMathKeyboard  && <MathKeyboardPanel onKeyPress={handleMathKeyPress} chatTopic={chatTopic} />}
        </form>
      </section>
    </div>
  );
}
