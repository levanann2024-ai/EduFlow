import { useState, useRef, useEffect, useCallback } from 'react';
import { ArrowLeft, Camera, CircleHelp, Keyboard, Star, Maximize2, Minimize2, Mic, MicOff, PanelLeftClose, PanelLeftOpen, Paperclip, Plus, Send, Sparkles, Trash2, X } from 'lucide-react';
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
import 'katex/dist/katex.min.css';
import 'mathlive/fonts.css';
import './AIChat.css';

const CHAT_TOPIC_OPTIONS = [
  'Đại số & số học',
  'Giải tích & lượng giác',
  'Tổ hợp, Xác suất & Thống kê',
  'Hình học',
  'Vật Lý',
  'Hóa học',
] as const;

type ChatTopic = (typeof CHAT_TOPIC_OPTIONS)[number];

function toChatTopic(value: string): ChatTopic | '' {
  return CHAT_TOPIC_OPTIONS.find((topic) => topic === value) ?? '';
}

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

const MATH_KEYBOARD_GROUPS = [
  {
    label: 'f(x)',
    keys: [
      '(', ')', '|', '[', ']', '√', 'nthRoot', '≥', 'π', 'e', 'i', '∞',
      'x', '7', '8', '9', 'fraction', 'superscript', 'subscript', '≤', 'α', 'β', 'μ', 'σ',
      'y', '4', '5', '6', '/', '^', '×', '>', 'θ', '∑', '∫', '!',
      'z', '1', '2', '3', '−', '+', '÷', '<', '≠', '≈', 'x̄', 'σₓ',
      'greek', ',', '0', '.', '%', 'space', '=', '←', '→', '⌫', '↵',
    ],
  },
  {
    label: 'x, y',
    keys: [
      '(', ')', '|', '[', ']', '√', 'nthRoot', '≥', 'a', 'b', 'n', 'm',
      'x', '7', '8', '9', 'fraction', 'superscript', 'subscript', '≤', 'α', 'β', 'γ', '∞',
      'y', '4', '5', '6', '/', '^', '×', '>', 'μ', 'σ', 'π', 'e',
      'z', '1', '2', '3', '−', '+', '÷', '<', 'θ', 'x̄', 'σₓ', '!',
      'greek', ',', '0', '.', '%', 'space', '=', '←', '→', '⌫', '↵',
    ],
  },
  {
    label: 'x²',
    keys: [
      '(', ')', '|', '[', ']', '√', 'nthRoot', '≥', 'x²', 'x³', 'xⁿ', '⁻¹',
      'x', '7', '8', '9', 'fraction', 'superscript', 'subscript', '≤', '^', '²', '³', 'ⁿ',
      'y', '4', '5', '6', '/', '^', '×', '>', 'π', 'e', '∞', 'θ',
      'z', '1', '2', '3', '−', '+', '÷', '<', '≠', '≈', 'x̄', 'σₓ',
      'greek', ',', '0', '.', '%', 'space', '=', '←', '→', '⌫', '↵',
    ],
  },
] as const;

const MATH_KEY_TEMPLATES: Record<string, string> = {
  '√': '\\sqrt{#?}',
  fraction: '\\frac{#?}{#?}',
  nthRoot: '\\sqrt[#?]{#?}',
};

const MATH_KEY_ARIA_LABELS: Record<string, string> = {
  '√': 'Chèn căn bậc hai',
  fraction: 'Chèn phân số',
  nthRoot: 'Chèn căn bậc n',
  superscript: 'Chèn số mũ',
  subscript: 'Chèn chỉ số dưới',
  space: 'Dấu cách',
  '⌫': 'Xóa ký tự',
  '↵': 'Xuống dòng',
  '←': 'Di chuyển con trỏ sang trái',
  '→': 'Di chuyển con trỏ sang phải',
};

const MATH_KEY_LATEX: Record<string, string> = {
  x: '\\mathit{x}',
  y: '\\mathit{y}',
  z: '\\mathit{z}',
  '×': '\\times',
  '÷': '\\div',
  '≥': '\\geq',
  '≤': '\\leq',
  '≠': '\\neq',
  '≈': '\\approx',
  '∞': '\\infty',
  '∑': '\\sum',
  '∫': '\\int',
  'x̄': '\\bar{x}',
  'σₓ': '\\sigma_x',
  'x²': 'x^{2}',
  'x³': 'x^{3}',
  'xⁿ': 'x^{n}',
  '⁻¹': '^{-1}',
  '²': '^{2}',
  '³': '^{3}',
  'ⁿ': '^{n}',
  'α': '\\alpha',
  'β': '\\beta',
  'γ': '\\gamma',
  'δ': '\\delta',
  'ε': '\\epsilon',
  'ζ': '\\zeta',
  'η': '\\eta',
  'θ': '\\theta',
  'ι': '\\iota',
  'κ': '\\kappa',
  'λ': '\\lambda',
  'μ': '\\mu',
  'ν': '\\nu',
  'ξ': '\\xi',
  'ο': 'o',
  'π': '\\pi',
  'ρ': '\\rho',
  'σ': '\\sigma',
  'τ': '\\tau',
  'υ': '\\upsilon',
  'φ': '\\phi',
  'χ': '\\chi',
  'ψ': '\\psi',
  'ω': '\\omega',
  'Α': 'A',
  'Β': 'B',
  'Γ': '\\Gamma',
  'Δ': '\\Delta',
  'Ε': 'E',
  'Ζ': 'Z',
  'Η': 'H',
  'Θ': '\\Theta',
  'Ι': 'I',
  'Κ': 'K',
  'Λ': '\\Lambda',
  'Μ': 'M',
  'Ν': 'N',
  'Ξ': '\\Xi',
  'Ο': 'O',
  'Π': '\\Pi',
  'Ρ': 'P',
  'Σ': '\\Sigma',
  'Τ': 'T',
  'Υ': '\\Upsilon',
  'Φ': '\\Phi',
  'Χ': 'X',
  'Ψ': '\\Psi',
  'Ω': '\\Omega',
};

function KeyboardButton({ onClick, open }: { onClick: () => void; open: boolean }) {
  return (
    <button
      type="button"
      onPointerDown={(event) => event.preventDefault()}
      onClick={onClick}
      aria-label={open ? 'Đóng bàn phím toán học' : 'Mở bàn phím toán học'}
      aria-pressed={open}
      title={open ? 'Đóng bàn phím toán học' : 'Mở bàn phím toán học'}
      className={`shrink-0 rounded-xl p-2.5 transition ${open ? 'bg-blue-100 text-blue-700' : 'text-slate-400 hover:bg-slate-100 hover:text-slate-600'}`}
    >
      <Keyboard className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}

function LatexTypingButton({ enabled, onClick, compact = false, disabled = false }: { enabled: boolean; onClick: () => void; compact?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      onPointerDown={(event) => event.preventDefault()}
      onClick={onClick}
      aria-label={enabled ? 'Tắt chế độ nhập công thức LaTeX' : 'Bật chế độ nhập công thức LaTeX'}
      aria-pressed={enabled}
      title={enabled ? 'Tắt chế độ nhập công thức LaTeX' : 'Bật chế độ nhập công thức LaTeX'}
      disabled={disabled}
      className={`shrink-0 rounded-xl transition disabled:cursor-not-allowed disabled:opacity-50 ${enabled ? 'bg-blue-100 text-blue-700' : 'text-slate-400 hover:bg-slate-100 hover:text-slate-600'} ${compact ? 'p-2' : 'p-2.5'}`}
    >
      <span className="font-serif text-lg font-semibold italic leading-none" aria-hidden="true">x</span>
    </button>
  );
}

const GREEK_LETTERS = [
  'α', 'β', 'γ', 'δ', 'ε', 'ζ', 'η', 'θ', 'ι', 'κ', 'λ', 'μ',
  'ν', 'ξ', 'ο', 'π', 'ρ', 'σ', 'τ', 'υ', 'φ', 'χ', 'ψ', 'ω',
  'Α', 'Β', 'Γ', 'Δ', 'Ε', 'Ζ', 'Η', 'Θ', 'Ι', 'Κ', 'Λ', 'Μ',
  'Ν', 'Ξ', 'Ο', 'Π', 'Ρ', 'Σ', 'Τ', 'Υ', 'Φ', 'Χ', 'Ψ', 'Ω',
];

function MathKeyboardKeyLabel({ name }: { name: string }) {
  if (name === 'fraction') {
    return (
      <svg viewBox="0 0 32 32" className="h-6 w-6" aria-hidden="true">
        <path d="M5 16h22" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        <rect x="11" y="5" width="10" height="4" rx="1" fill="currentColor" />
        <rect x="11" y="23" width="10" height="4" rx="1" fill="currentColor" />
      </svg>
    );
  }
  if (name === '√') {
    return (
      <svg viewBox="0 0 32 32" className="h-6 w-6" aria-hidden="true">
        <path d="M3 17h5l4 9 7-20h10" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (name === 'nthRoot') {
    return (
      <svg viewBox="0 0 36 32" className="h-6 w-7" aria-hidden="true">
        <text x="2" y="9" fontSize="8" fontWeight="700" fill="currentColor">?</text>
        <path d="M8 17h4l4 9 6-21h12" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        <text x="24" y="19" fontSize="9" fontWeight="700" fill="currentColor">?</text>
      </svg>
    );
  }
  if (name === 'superscript') {
    return (
      <svg viewBox="0 0 32 32" className="h-6 w-6" aria-hidden="true">
        <rect x="4" y="14" width="15" height="13" rx="1" fill="currentColor" />
        <rect x="22" y="4" width="7" height="7" rx="1" fill="currentColor" />
      </svg>
    );
  }
  if (name === 'subscript') {
    return (
      <svg viewBox="0 0 32 32" className="h-6 w-6" aria-hidden="true">
        <rect x="4" y="4" width="15" height="13" rx="1" fill="currentColor" />
        <rect x="22" y="21" width="7" height="7" rx="1" fill="currentColor" />
      </svg>
    );
  }
  if (name === 'space') return <span className="whitespace-nowrap text-xs font-medium text-slate-500">Dấu cách</span>;
  if (name === 'greek') return <span className="whitespace-nowrap text-xs font-semibold text-white">αβγ</span>;
  if (name === 'x' || name === 'y' || name === 'z') return <span className="font-serif italic">{name}</span>;
  return name;
}

function MathKeyboardPanel({ onKeyPress }: { onKeyPress: (key: string) => void }) {
  const [activeGroup, setActiveGroup] = useState(0);
  const [greekSymbolsOpen, setGreekSymbolsOpen] = useState(false);
  const group = MATH_KEYBOARD_GROUPS[activeGroup];

  return (
    <section aria-label="Bàn phím toán học" className="relative mt-3 w-full min-w-0 max-w-full rounded-2xl border border-blue-100 bg-blue-50/70 p-2.5 sm:p-3">
      <div className="max-h-[50dvh] overflow-y-auto">
      <div role="tablist" aria-label="Nhóm ký hiệu" className="mb-2 grid grid-cols-3 border-b border-blue-100">
        {MATH_KEYBOARD_GROUPS.map((item, index) => (
          <button
            key={item.label}
            type="button"
            role="tab"
            aria-selected={activeGroup === index}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => setActiveGroup(index)}
            className={`min-h-10 border-b-2 px-3 text-sm font-semibold transition ${activeGroup === index ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:bg-blue-50 hover:text-blue-700'}`}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="grid w-full min-w-0 grid-cols-6 gap-1 sm:grid-cols-8 lg:grid-cols-12">
        {group.keys.map((key, index) => (
          <button
            key={`${group.label}-${key}-${index}`}
            type="button"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              if (key === 'greek') {
                setGreekSymbolsOpen((open) => !open);
                return;
              }
              onKeyPress(key);
            }}
            aria-label={key === 'greek' ? 'Bảng ký hiệu' : MATH_KEY_ARIA_LABELS[key] ?? key}
            aria-expanded={key === 'greek' ? greekSymbolsOpen : undefined}
            className={`inline-flex h-10 min-w-0 items-center justify-center rounded-md border border-slate-200 border-b-[3px] px-1 text-base font-semibold text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.06)] transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800 active:translate-y-px active:border-b-2 sm:h-11 sm:px-2 ${key === 'space' ? 'col-span-2' : ''} ${['⌫', '↵', '←', '→', 'greek'].includes(key) ? 'border-blue-600 border-b-blue-800 bg-blue-600 text-white hover:border-blue-700 hover:bg-blue-700 hover:text-white' : 'border-slate-200 border-b-blue-600 bg-white'}`}
          >
            <MathKeyboardKeyLabel name={key} />
          </button>
        ))}
      </div>
      </div>
      {greekSymbolsOpen && (
        <div className="absolute bottom-3 left-3 right-3 z-20 flex h-[min(22rem,45dvh)] flex-col rounded-2xl border border-blue-200 bg-blue-100 p-3 shadow-xl sm:left-auto sm:w-80">
          <div className="mb-3 flex shrink-0 items-center justify-between">
            <h3 className="text-base font-semibold text-slate-800">Bảng ký hiệu</h3>
            <button type="button" onPointerDown={(event) => event.preventDefault()} onClick={() => setGreekSymbolsOpen(false)} aria-label="Đóng bảng ký hiệu" className="rounded-lg p-1.5 text-slate-600 transition hover:bg-white hover:text-slate-900">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <div className="grid min-h-0 flex-1 grid-cols-6 content-start gap-1.5 overflow-y-auto">
            {GREEK_LETTERS.map((letter) => (
              <button
                key={letter}
                type="button"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => {
                  onKeyPress(letter);
                  setGreekSymbolsOpen(false);
                }}
                aria-label={letter}
                className="flex h-10 items-center justify-center rounded-lg border-b-2 border-orange-500 bg-slate-100 text-lg font-semibold text-slate-800 transition hover:bg-white"
              >
                {letter}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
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
    '&': '\\&',
    '_': '\\_',
    '~': '\\textasciitilde{}',
    '^': '\\textasciicircum{}',
  };
  return value.replace(/[\\{}#$%&_~^]/g, (character) => escapedCharacters[character]);
}

function toMathFieldValue(value: string) {
  const trimmedValue = value.trim();
  if (!trimmedValue) return '';
  if (trimmedValue.startsWith('\\(') && trimmedValue.endsWith('\\)')) {
    return trimmedValue.slice(2, -2);
  }
  if (/\\[a-zA-Z]+|[{}_^]/.test(trimmedValue)) return trimmedValue;
  return `\\text{${escapeLatexText(trimmedValue)}}`;
}

function serializeMathFieldValue(value: string) {
  return value.replace(/\\placeholder\{\}/g, '?');
}

function ChatMathInput({
  fieldRef,
  value,
  onChange,
  onSend,
  onPaste,
  placeholder,
  guideTarget,
  disabled,
  latexTypingEnabled,
}: {
  fieldRef: { current: MathfieldElement | null };
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onPaste: (event: ClipboardEvent) => void;
  placeholder: string;
  guideTarget: string;
  disabled: boolean;
  latexTypingEnabled: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const callbacksRef = useRef({ onChange, onSend, onPaste });
  callbacksRef.current = { onChange, onSend, onPaste };
  const valueRef = useRef(value);
  valueRef.current = value;
  const latexTypingEnabledRef = useRef(latexTypingEnabled);
  latexTypingEnabledRef.current = latexTypingEnabled;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let field: MathfieldElement | null = null;
    let placeholderObserver: MutationObserver | null = null;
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
        mathField.defaultMode = initialMode;
        mathField.mode = initialMode;
        mathField.placeholderSymbol = '?';
        mathField.mathVirtualKeyboardPolicy = 'manual';
        mathField.setAttribute('aria-label', placeholder);
        mathField.setAttribute('data-guide-target', guideTarget);
        mathField.style.display = 'block';
        mathField.style.width = '100%';
        mathField.style.minHeight = '40px';
        mathField.style.maxHeight = '160px';
        mathField.style.overflowY = 'auto';
        mathField.style.padding = '8px 12px';
        mathField.style.border = '0';
        mathField.style.background = 'transparent';
        mathField.style.outline = 'none';
        mathField.style.fontSize = '18px';
        mathField.style.color = '#1e293b';
        mathField.style.setProperty('--primary', '#2563eb');
        mathField.style.setProperty('--caret-color', '#2563eb');
        mathField.style.setProperty('--selection-background-color', 'transparent', 'important');
        mathField.style.setProperty('--selection-color', '#1e293b');
        mathField.style.setProperty('--contains-highlight-background-color', 'transparent');
        mathField.value = valueRef.current;

        const handleInput = () => callbacksRef.current.onChange(mathField.value);
        const handleKeyDown = (event: Event) => {
          if (!(event instanceof KeyboardEvent) || event.key !== 'Enter' || event.shiftKey) return;
          event.preventDefault();
          callbacksRef.current.onSend();
        };
        const handlePaste = (event: Event) => {
          if (typeof ClipboardEvent !== 'undefined' && event instanceof ClipboardEvent) {
            callbacksRef.current.onPaste(event);
          }
        };

        mathField.addEventListener('input', handleInput);
        mathField.addEventListener('keydown', handleKeyDown);
        mathField.addEventListener('paste', handlePaste);
        mathField.disabled = disabledRef.current;
        hostRef.current.appendChild(mathField);
        const radicalStyle = document.createElement('style');
        radicalStyle.textContent = [
          '.ML__sqrt-line::before { height: 2px !important; min-height: 2px !important; border-bottom-width: 2px !important; }',
          '.ML__selection, .ML__selected, .ML__placeholder-selected, .ML__contains-highlight, :host(:focus) .ML__selection, .ML__focused .ML__contains-highlight { background: transparent !important; box-shadow: none !important; }',
          '::selection { background: transparent !important; color: inherit !important; }',
          '.ML__cmr.edu-chat-math-placeholder, .ML__cmr.edu-chat-math-placeholder.ML__placeholder-selected { position: relative; isolation: isolate; background: transparent !important; box-shadow: none !important; }',
          '.ML__cmr.edu-chat-math-placeholder::before { content: ""; position: absolute; z-index: -1; top: 50%; left: -0.1em; right: -0.1em; height: 1em; transform: translateY(-50%); background: #e2e8f0 !important; border-radius: 2px; pointer-events: none; }',
        ].join('\n');
        mathFieldShadowRoot.appendChild(radicalStyle);
        const contentRoot = mathFieldShadowRoot.querySelector('.ML__content');
        if (contentRoot) {
          // MathLive renders placeholder symbols as ordinary glyph spans.
          const markPlaceholderSymbols = () => {
            contentRoot.querySelectorAll<HTMLElement>('.ML__cmr').forEach((element) => {
              const isPlaceholder = element.childElementCount === 0 && element.textContent?.trim() === '?';
              element.classList.toggle('edu-chat-math-placeholder', isPlaceholder);
            });
          };
          placeholderObserver = new MutationObserver(markPlaceholderSymbols);
          placeholderObserver.observe(contentRoot, { childList: true, characterData: true, subtree: true });
          markPlaceholderSymbols();
        }
        fieldRef.current = mathField;
        mathField.position = mathField.lastOffset;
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
      if (field) {
        field.remove();
        if (fieldRef.current === field) fieldRef.current = null;
      }
    };
  }, [fieldRef, guideTarget, placeholder]);

  useEffect(() => {
    const field = fieldRef.current;
    if (field) {
      const mode = latexTypingEnabled ? 'math' : 'text';
      const currentSelection = field.selection;
      const selection = {
        ranges: currentSelection.ranges.map(([start, end]) => [start, end] as [number, number]),
        direction: currentSelection.direction,
      };
      field.defaultMode = mode;
      field.mode = mode;
      field.selection = selection;
    }
  }, [fieldRef, latexTypingEnabled]);

  useEffect(() => {
    const field = fieldRef.current;
    if (field && field.value !== value) {
      field.value = value;
      field.position = field.lastOffset;
    }
  }, [fieldRef, value]);

  useEffect(() => {
    if (fieldRef.current) fieldRef.current.disabled = disabled;
  }, [disabled, fieldRef]);

  return (
    <div className="relative min-w-0 flex-1 rounded-xl border border-slate-200 bg-white transition focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-100">
      {!value && <span className="pointer-events-none absolute left-3 top-2.5 z-10 text-sm text-slate-400">{placeholder}</span>}
      {loadError && <p role="alert" className="px-3 py-2 text-sm text-rose-700">{loadError}</p>}
      <div ref={hostRef} className="min-w-0" />
    </div>
  );
}

function ChatUserMessageText({ text }: { text: string }) {
  if (!text.includes('\\(') && !text.includes('\\[')) return text;

  return <MathText text={text} compact className="max-w-none break-words text-sm" />;
}

function SpeechStatus({ speech }: { speech: ReturnType<typeof useSpeechInput> }) {
  const language = useAppLanguage();
  return (
    <>
      {speech.error && <p role="alert" className="mb-2 text-sm text-rose-700">{speech.error}</p>}
      {speech.listening && (
        <div role="status" className="mb-2 text-sm leading-5 text-blue-700">
          <p>{speech.stopping ? t(language, "Đang kết thúc nhận diện…") : t(language, "Đang nghe… Nhấn micro để dừng trước khi gửi.")}</p>
          {speech.interim && <p className="mt-1 text-slate-600">{speech.interim}</p>}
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
    if (Array.isArray(parsed) && parsed.every(isLegacyStudentConversation)) {
      return { conversations: parsed, loadError: '', keyPresent: true };
    }
    return { conversations: [], loadError: 'Lịch sử chat bị sai định dạng và chưa được thay đổi. Hãy tạo cuộc trò chuyện mới để lưu lịch sử mới.', keyPresent: true };
  } catch (loadError) {
    const message = loadError instanceof Error ? loadError.message : 'Dữ liệu không đọc được.';
    return { conversations: [], loadError: `Không thể đọc lịch sử chat: ${message}`, keyPresent: false };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isChatConversationMetadata(value: unknown): value is Omit<ChatConversationSummary, 'lastMessage'> & { lastMessage?: string } {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.subject === 'string'
    && typeof value.title === 'string'
    && typeof value.createdAt === 'string'
    && typeof value.updatedAt === 'string'
    && (value.lastMessage === undefined || typeof value.lastMessage === 'string');
}

function isChatConversationSummary(value: unknown): value is ChatConversationSummary {
  return isChatConversationMetadata(value) && typeof value.lastMessage === 'string';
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

  if (conversationDate >= startOfWeek && conversationDate < nextWeekStart) {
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
    throw new Error(isRecord(result) && typeof result.message === 'string'
      ? result.message
      : 'Lịch sử chat từ máy chủ không đúng định dạng.');
  }
  return result.data.conversations;
}

async function requestConversation(conversationId: string): Promise<ChatConversation> {
  const response = await authenticatedFetch(`/api/ai/conversations/${encodeURIComponent(conversationId)}`);
  const result: unknown = await response.json();
  const conversation = isRecord(result) && isRecord(result.data) ? result.data.conversation : null;
  if (!response.ok || !isRecord(result) || result.success !== true || !isRecord(conversation)
    || !isApiChatConversation(conversation)) {
    throw new Error(isRecord(result) && typeof result.message === 'string'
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
    throw new Error(isRecord(result) && typeof result.message === 'string'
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
    throw new Error(isRecord(result) && typeof result.message === 'string'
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
    if (batch.length > 0 && (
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
  if (textFields.some((field) => plan[field] !== undefined && typeof plan[field] !== 'string')
    || (plan.completedPriorities !== undefined && !Array.isArray(plan.completedPriorities))) {
    throw new Error('Kế hoạch tuần đã lưu bị sai định dạng. Hãy mở lại trang Kế hoạch tuần để kiểm tra.');
  }
  const context = {
    freeTime: typeof plan.freeTime === 'string' ? plan.freeTime : '',
    busyTime: typeof plan.busyTime === 'string' ? plan.busyTime : '',
    legacyAvailability: typeof plan.availability === 'string' ? plan.availability : '',
    suggestion: typeof plan.suggestion === 'string' ? plan.suggestion : '',
    completedPriorities: Array.isArray(plan.completedPriorities)
      ? plan.completedPriorities.filter((index): index is number => (
        typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < 3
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
      {loadError && imageUrl && <p className="mt-1 text-xs text-rose-500">{loadError}</p>}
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
        {isFirstMessageOfDay && message.timestamp && (
          <p className="py-2 text-center text-xs font-medium text-slate-500">
            {formatChatTimestamp(message.timestamp)}
          </p>
        )}
        <div className={`flex gap-3 ${message.role === 'user' ? 'flex-row-reverse' : ''}`}>
          <ChatAvatar role={message.role} userAvatar={userAvatar} userInitials={userInitials} />
          <div className={`relative min-w-0 max-w-[90%] sm:max-w-[88%] lg:max-w-[75%] ${message.role === 'user' ? 'text-right' : ''}`}>
            <div className={`inline-block rounded-2xl px-4 py-3 text-left text-sm leading-relaxed ${message.role === 'user' ? 'bg-blue-600 text-white chat-user-markdown' : 'border border-slate-200 bg-slate-50 text-slate-700 markdown-body'}`}>
              {role === 'student' && message.role === 'assistant' && messageIndex > 0 && (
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
              {message.role === 'user' ? <ChatUserMessageText text={message.content} /> : (
                <MathText text={message.content} compact className="max-w-none break-words text-sm" />
              )}
            </div>
            <div className={`mt-1 flex items-center gap-2 px-1 ${message.role === 'user' ? 'justify-end' : ''}`}>
              {!isFirstMessageOfDay && (
                <p className="text-xs text-slate-400">
                  {message.timestamp ? formatChatTime(message.timestamp) : message.time}
                </p>
              )}
              {role === 'student' && message.role === 'assistant' && message.subject && (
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
      {thinking && (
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
      {imageUrl && failedImageUrl !== imageUrl ? (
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
  const [input, setInput] = useState(() => toMathFieldValue(initialPrompt ?? ''));
  const speech = useSpeechInput((text) => {
    setInput((current) => {
      const spokenText = `\\text{${escapeLatexText(text)}}`;
      return current ? `${current}\\text{ }${spokenText}` : spokenText;
    });
  });
  const cancelSpeech = speech.cancel;
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState('');
  const [explanationStyle, setExplanationStyle] = useState<ExplanationStyle>('concise');
  const [subject, setSubject] = useState(initialSubject ?? '');
  const [chatTopic, setChatTopic] = useState<ChatTopic | ''>(() => toChatTopic(initialSubject ?? ''));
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
  const [latexTypingEnabled, setLatexTypingEnabled] = useState(false);
  const latexTypingEnabledRef = useRef(latexTypingEnabled);
  latexTypingEnabledRef.current = latexTypingEnabled;
  const [selectedImage, setSelectedImage] = useState<{ file: File; previewUrl: string } | null>(null);
  const saved = useSavedItems();
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const savedAnswerIds = new Set(saved.items.filter((item) => item.type === 'answer').map((item) => item.id));
  const endRef = useRef<HTMLDivElement>(null);
  const mathFieldRef = useRef<MathfieldElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const { composerStyle: mobileComposerStyle } = useMobileKeyboardInset();
  const isMobileChat = useIsMobileChat();
  const toggleMathKeyboard = () => {
    if (!mathKeyboardOpen && isMobileChat) mathFieldRef.current?.blur();
    setMathKeyboardOpen((open) => !open);
  };
  const toggleLatexTyping = () => {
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
    if (range && range[0] !== range[1]) {
      field.position = range[1];
      field.focus();
    }
  };
  const handleMathKeyPress = (key: string) => {
    const field = mathFieldRef.current;
    if (!field) return;

    if (key === 'superscript' || key === 'subscript' || key === '^') {
      const position = field.position;
      const previousAtom = field.selectionIsCollapsed && position > 0
        ? field.getValue(position - 1, position, 'latex-unstyled')
        : '';
      const hasPreviousBase = /(?:[\p{L}\p{N}]|\\text\{[^{}]*[\p{L}\p{N}]\})$/u.test(previousAtom);
      const script = key === 'subscript' ? '_' : '^';
      const template = hasPreviousBase ? `${script}{#?}` : `#?${script}{#?}`;
      insertMathTemplate(field, template);
      return;
    }

    if (key === '←' || key === '→') {
      field.executeCommand(key === '←' ? 'moveToPreviousChar' : 'moveToNextChar');
      return;
    }

    if (key === '⌫') {
      field.executeCommand('deleteBackward');
      return;
    }

    if (key === 'space') {
      field.insert(' ', { mode: 'text', selectionMode: 'after', focus: false });
      return;
    }
    if (key === '↵') {
      field.insert('\\\\', { mode: 'math', selectionMode: 'after', focus: false });
      return;
    }

    const template = MATH_KEY_TEMPLATES[key];
    if (template) {
      insertMathTemplate(field, template);
    } else {
      field.insert(MATH_KEY_LATEX[key] ?? key, {
        mode: 'math',
        selectionMode: 'after',
        focus: false,
      });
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
      } else if (document.fullscreenEnabled && document.documentElement.requestFullscreen) {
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
      .find((item) => item.kind === 'file' && item.type.startsWith('image/'));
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
    setInput('');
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
      setInput('');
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
    const rawContent = serializeMathFieldValue((text !== undefined ? toMathFieldValue(text) : input).trim());
    const content = rawContent
      ? `\\(${rawContent}\\)`
      : selectedImage ? 'Hãy mô tả và phân tích ảnh đính kèm.' : '';
    if (!content || thinking) return;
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
    setInput('');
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
      const data = isRecord(result) && isRecord(result.data) ? result.data : null;
      const reply = data && typeof data.reply === 'string' ? data.reply : '';
      const conversationId = data && typeof data.conversationId === 'string' ? data.conversationId : null;
      const userMessageId = data && typeof data.userMessageId === 'string' ? data.userMessageId : null;
      const assistantMessageId = data && typeof data.assistantMessageId === 'string'
        ? data.assistantMessageId
        : null;
      if (!response.ok || !isRecord(result) || result.success !== true || !reply
        || !conversationId || !userMessageId || !assistantMessageId) {
        throw new Error(isRecord(result) && typeof result.message === 'string'
          ? result.message
          : 'Không thể kết nối tới AI server.');
      }
      const detectedSubject = role === 'student' && data && typeof data.subject === 'string'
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
      if (role === 'student' && !isDemo) {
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
        className="relative flex h-[calc(100dvh-4rem-env(safe-area-inset-bottom))] min-h-0 flex-none overflow-hidden bg-white md:h-auto md:min-h-0 md:flex-1 md:rounded-2xl md:border md:border-slate-200 md:shadow-sm"
      >
        {historyOpen && <button type="button" aria-label={t(language, "Đóng lịch sử chat")} onClick={() => setHistoryOpen(false)} className="absolute inset-0 z-10 bg-slate-950/40 md:hidden" />}
        {historyOpen && (
          <aside data-guide-target="shared-ai-chat-history-sidebar" data-guide-large-target className="absolute inset-y-0 left-0 z-20 flex w-[min(50vw,20rem)] flex-col border-r border-slate-200 bg-white shadow-xl md:relative md:w-56 md:shrink-0 md:bg-slate-50 md:shadow-none xl:w-72">
            <div className="p-1 md:p-3">
              <button type="button" aria-label={t(language, "Cuộc trò chuyện mới")} disabled={thinking} onClick={startNewConversation} className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-2 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 md:px-3">
                <Plus className="h-4 w-4 shrink-0" /> <span className="md:hidden">{t(language, "Chat mới")}</span><span className="hidden md:inline">{t(language, "Cuộc trò chuyện mới")}</span>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-0 pb-3 md:px-2">
              <h2 className="px-1 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500 md:px-3">{t(language, "Lịch sử chat")}</h2>
              {historyError && <p role="alert" className="mx-2 mb-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{historyError}</p>}
              {historyLoading && <p className="px-3 py-2 text-sm text-slate-400">{t(language, "Đang tải lịch sử...")}</p>}
              {!historyLoading && conversations.length ? (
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
              ) : !historyLoading && (
                <p className="px-3 py-2 text-sm text-slate-400">{t(language, "Lịch sử cuộc trò chuyện sẽ hiển thị tại đây.")}</p>
              )}
            </div>
          </aside>
        )}

        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex min-h-12 items-center justify-between border-b border-slate-100 px-3 py-1.5 md:flex-wrap md:gap-3 md:px-4 md:py-3 lg:px-5">
            <div className="flex min-w-0 items-center gap-3">
              {onExit && (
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
              {onShowGuide && (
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
              <ChatTopicSelector value={chatTopic} onChange={setChatTopic} disabled={thinking} />
            </div>
          </header>

          <ChatMessageList messages={messages} role={role} userAvatar={avatarUrl} userInitials={userInitials} thinking={thinking} savedAnswerIds={savedAnswerIds} bookmarkDisabled={bookmarkBusy || saved.loading || Boolean(saved.error)} onBookmark={handleToggleBookmark} endRef={endRef} />

          {error && <p role="alert" className="mx-4 mb-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:mx-6">{error}</p>}
          {saved.error && <p role="alert" className="mx-4 mb-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:mx-6">{saved.error}</p>}
          <form onSubmit={(event) => { event.preventDefault(); void handleSend(); }} data-guide-target="shared-ai-chat-composer" style={mobileComposerStyle} className="fixed inset-x-0 z-[60] mx-auto w-auto max-w-[1480px] border-t border-slate-100 bg-white p-2 shadow-[0_-8px_24px_rgba(15,23,42,0.08)] sm:p-3 md:static md:z-auto md:w-full md:max-w-none md:self-stretch md:shadow-none">
            <SpeechStatus speech={speech} />
            {selectedImage && (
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
                  {mobileToolsOpen && (
                    <div className="absolute bottom-full left-0 z-50 mb-2 w-56 space-y-1 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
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
                  <LatexTypingButton enabled={latexTypingEnabled} onClick={toggleLatexTyping} disabled={thinking} />
                  <button type="button" disabled={thinking} onClick={() => cameraInputRef.current?.click()} aria-label={t(language, "Chụp ảnh")} title={t(language, "Chụp ảnh bằng camera")} className="chat-camera-control shrink-0 rounded-xl p-2.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50">
                    <Camera className="h-5 w-5" />
                  </button>
                </div>
                <div className="xl:hidden">
                  <LatexTypingButton enabled={latexTypingEnabled} onClick={toggleLatexTyping} compact disabled={thinking} />
                </div>
                <ChatMathInput
                  fieldRef={mathFieldRef}
                  value={input}
                  onChange={setInput}
                  onSend={() => { void handleSend(); }}
                  onPaste={handlePasteImage}
                  placeholder={isMobileChat ? t(language, "Nhập câu hỏi...") : t(language, "Nhập câu hỏi hoặc dán ảnh...")}
                  guideTarget="student-ai-chat-input"
                  disabled={thinking}
                  latexTypingEnabled={latexTypingEnabled}
                />
                <div className="flex shrink-0 items-center gap-0.5 xl:hidden">
                  <SpeechButton speech={speech} disabled={thinking} guideTarget="student-ai-chat-microphone" />
                  <KeyboardButton onClick={toggleMathKeyboard} open={mathKeyboardOpen} />
                  <button type="button" disabled={thinking} onClick={() => cameraInputRef.current?.click()} aria-label={t(language, "Chụp ảnh")} title={t(language, "Chụp ảnh bằng camera")} className="chat-camera-control shrink-0 rounded-xl p-2.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50">
                    <Camera className="h-5 w-5" />
                  </button>
                </div>
                <button type="submit" data-guide-target="student-ai-chat-send" onPointerDown={(event) => { if (event.pointerType === 'touch') event.preventDefault(); }} disabled={(!input.trim() && !selectedImage) || thinking || speech.listening} className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 xl:hidden" aria-label={t(language, "Gửi tin nhắn")}>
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
                  <KeyboardButton onClick={toggleMathKeyboard} open={mathKeyboardOpen} />
                </div>
                <button type="submit" data-guide-target="student-ai-chat-send" disabled={(!input.trim() && !selectedImage) || thinking || speech.listening} className="hidden h-11 shrink-0 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 xl:inline-flex">
                  {t(language, "Gửi")} <Send className="h-4 w-4" />
                </button>
              </div>
            </div>
            {mathKeyboardOpen && <MathKeyboardPanel onKeyPress={handleMathKeyPress} />}
          </form>
        </section>
      </div>
    );
  }

  return (
    <div
      className="relative flex h-[calc(100dvh-4rem-env(safe-area-inset-bottom))] min-h-0 flex-none overflow-hidden bg-white animate-fadeIn md:h-auto md:min-h-0 md:flex-1 md:rounded-2xl md:border md:border-slate-200 md:shadow-sm"
    >
      {historyOpen && <button type="button" aria-label="Đóng lịch sử chat" onClick={() => setHistoryOpen(false)} className="absolute inset-0 z-10 bg-slate-950/40 md:hidden" />}
      {historyOpen && (
        <aside data-guide-target="shared-ai-chat-history-sidebar" data-guide-large-target className="absolute inset-y-0 left-0 z-20 flex w-[min(50vw,20rem)] flex-col border-r border-slate-200 bg-white shadow-xl md:relative md:w-56 md:shrink-0 md:bg-slate-50 md:shadow-none xl:w-72">
          <div className="p-1 md:p-3">
            <button type="button" aria-label="Cuộc trò chuyện mới" disabled={thinking} onClick={startNewConversation} className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-2 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 md:px-3">
              <Plus className="h-4 w-4 shrink-0" /> <span className="md:hidden">Chat mới</span><span className="hidden md:inline">Cuộc trò chuyện mới</span>
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-0 pb-3 md:px-2">
            <h2 className="px-1 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500 md:px-3">Lịch sử chat</h2>
            {historyError && <p role="alert" className="mx-2 mb-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{historyError}</p>}
            {historyLoading && <p className="px-3 py-2 text-sm text-slate-400">Đang tải lịch sử...</p>}
            {!historyLoading && conversations.length > 0 && (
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
            {!historyLoading && conversations.length === 0 && (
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
            {onShowGuide && (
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
            <ChatTopicSelector value={chatTopic} onChange={setChatTopic} disabled={thinking} />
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
            {isFirstMessageOfDay && msg.timestamp && (
              <p className="py-2 text-center text-xs font-medium text-slate-500">{formatChatTimestamp(msg.timestamp)}</p>
            )}
            <div className={`flex gap-3 ${msg.role === 'user' ? 'flex-row-reverse' : ''}`}>
              <ChatAvatar role={msg.role} userAvatar={avatarUrl} userInitials={userInitials} />
              <div className={`min-w-0 max-w-[90%] sm:max-w-[88%] lg:max-w-[75%] ${msg.role === 'user' ? 'text-right' : ''}`}>
                <div className={`inline-block rounded-2xl px-4 py-3 text-left text-sm leading-relaxed ${msg.role === 'user' ? 'bg-blue-600 text-white chat-user-markdown' : 'border border-slate-200 bg-slate-50 text-slate-700 markdown-body'}`}>
                  {msg.imagePath || msg.imagePreviewUrl ? (
                    <ChatImageAttachment imagePath={msg.imagePath} previewUrl={msg.imagePreviewUrl} imageName={msg.imageName} />
                  ) : null}
                  {msg.role === 'user' ? <ChatUserMessageText text={msg.content} /> : (
                    <MathText text={msg.content} compact className="max-w-none break-words text-sm" />
                  )}
                </div>
                <div className={`mt-1 flex items-center gap-2 px-1 ${msg.role === 'user' ? 'justify-end' : ''}`}>
                  {!isFirstMessageOfDay && (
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
          {thinking && (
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
        {error && <p role="alert" className="mt-2 text-sm text-rose-600">{error}</p>}
        <form onSubmit={(event) => { event.preventDefault(); void handleSend(); }} data-guide-target="shared-ai-chat-composer" style={mobileComposerStyle} className="card fixed inset-x-0 z-[60] mx-auto w-auto max-w-[1480px] p-2 shadow-[0_-8px_24px_rgba(15,23,42,0.08)] sm:p-3 md:static md:z-auto md:mt-3 md:w-full md:max-w-none md:self-stretch md:shadow-none">
          {role === 'lecturer' && <SpeechStatus speech={speech} />}
          {selectedImage && (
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
              {mobileToolsOpen && (
                <div className="absolute bottom-full left-0 z-50 mb-2 w-56 space-y-1 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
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
              <LatexTypingButton enabled={latexTypingEnabled} onClick={toggleLatexTyping} compact disabled={thinking} />
              <button type="button" disabled={thinking} onClick={() => cameraInputRef.current?.click()} aria-label="Chụp ảnh" title="Chụp ảnh bằng camera" className="chat-camera-control shrink-0 rounded-xl p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50">
                <Camera className="h-4 w-4" />
              </button>
            </div>
            <div className="xl:hidden">
              <LatexTypingButton enabled={latexTypingEnabled} onClick={toggleLatexTyping} compact disabled={thinking} />
            </div>
            <ChatMathInput
              fieldRef={mathFieldRef}
              value={input}
              onChange={setInput}
              onSend={() => { void handleSend(); }}
              onPaste={handlePasteImage}
              placeholder={isMobileChat ? 'Nhập câu hỏi...' : 'Nhập câu hỏi hoặc dán ảnh...'}
              guideTarget="shared-ai-chat-input"
              disabled={thinking}
              latexTypingEnabled={latexTypingEnabled}
            />
            <div className="flex shrink-0 items-center gap-0.5 xl:hidden">
              <SpeechButton speech={speech} disabled={thinking} />
              <KeyboardButton onClick={toggleMathKeyboard} open={mathKeyboardOpen} />
              <button type="button" disabled={thinking} onClick={() => cameraInputRef.current?.click()} aria-label="Chụp ảnh" title="Chụp ảnh bằng camera" className="chat-camera-control shrink-0 rounded-xl p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50">
                <Camera className="h-4 w-4" />
              </button>
            </div>
            <div className="hidden items-center gap-0.5 xl:flex">
              <SpeechButton speech={speech} disabled={thinking} />
              <KeyboardButton onClick={toggleMathKeyboard} open={mathKeyboardOpen} />
            </div>
            <button type="submit" onPointerDown={(event) => { if (event.pointerType === 'touch') event.preventDefault(); }} disabled={(!input.trim() && !selectedImage) || thinking || speech.listening} className="btn-primary h-9 shrink-0 disabled:cursor-not-allowed disabled:opacity-50">
              <Send className="h-3.5 w-3.5" />
            </button>
          </div>
          {mathKeyboardOpen && <MathKeyboardPanel onKeyPress={handleMathKeyPress} />}
        </form>
      </section>
    </div>
  );
}
