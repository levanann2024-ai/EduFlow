/* eslint-disable react-refresh/only-export-components */
import { useEffect, useState } from 'react';
import { Keyboard, Volume2, X } from 'lucide-react';
import type { Editor } from '@tiptap/core';

export const CHAT_TOPIC_OPTIONS = [
  'Toán',
  'Vật Lý',
  'Hóa học',
  'Sinh học',
  'Tin học',
  'Tiếng Anh',
  'Lịch sử',
  'Ngữ văn',
] as const;

export type ChatTopic = (typeof CHAT_TOPIC_OPTIONS)[number];

export const CODE_LANGUAGE_OPTIONS = [
  { value: 'python', label: 'Python', iconSrc: '/icons/code/python.png' },
  { value: 'mysql', label: 'MySQL', iconSrc: '/icons/code/mysql.png' },
  { value: 'html', label: 'HTML', iconSrc: '/icons/code/html5.png' },
  { value: 'css', label: 'CSS', iconSrc: '/icons/code/css3.png' },
] as const;

export function CodeLanguageToolbar({
  onInsert,
  compact = false,
}: {
  onInsert: (language: 'python' | 'mysql' | 'html' | 'css') => void;
  compact?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1" aria-label="Chèn khung code">
      {CODE_LANGUAGE_OPTIONS.map((language) => (
        <button
          key={language.value}
          type="button"
          aria-label={`Chèn khung code ${language.label}`}
          title={`Chèn khung code ${language.label}`}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => onInsert(language.value)}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-md font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 ${compact ? 'h-7 px-1.5 text-[10px]' : 'h-8 px-2 text-xs'}`}
        >
          <img src={language.iconSrc} alt="" aria-hidden="true" className="h-5 w-5 shrink-0 object-contain" />
          {language.label}
        </button>
      ))}
    </div>
  );
}

export function toChatTopic(value: string): ChatTopic | '' {
  const normalized = value.trim().toLocaleLowerCase('vi');
  if (normalized === 'toán học') return 'Toán';
  if (normalized === 'vật lý' || normalized === 'vật lí') return 'Vật Lý';
  if (
    normalized === 'đại số  & số học'
    || normalized === 'giải tích  & lượng giác'
    || normalized === 'tổ hợp, xác suất  & thống kê'
    || normalized === 'hình học'
  ) {
    return 'Toán';
  }
  return CHAT_TOPIC_OPTIONS.find((topic) => topic.toLocaleLowerCase('vi') === normalized) ?? '';
}
const COMMON_MATH_KEY_ROWS = [
  ['(', ')', '|', '[', ']', '√', 'nthRoot', '≥'],
  ['x', '7', '8', '9', 'fraction', 'superscript', 'subscript', '≤'],
  ['y', '4', '5', '6', '/', '^', '×', '>'],
  ['z', '1', '2', '3', '−', '+', '÷', '<'],
] as const;

const COMMON_MATH_BOTTOM_ROW = ['greek', ',', '0', '.', '%', 'space', '=', '←', '→', '⌫', '↵'];

function createMathKeyboardGroup(label: string, lastFourColumns: readonly (readonly string[])[]) {
  return {
    label,
    keys: [
      ...COMMON_MATH_KEY_ROWS.flatMap((row, index) => [...row, ...lastFourColumns[index]]),
      ...COMMON_MATH_BOTTOM_ROW,
    ],
  };
}

function createBiologyKeyboardGroup() {
  const rows = [
    ['(', ')', '|', '[', ']', '√', 'reactionCondition', ':', 'biologyBiochemistry', 'strand3to5', 'strand5to3', '⇌'],
    ['biologyNucleotidePopup', '7', '8', '9', 'fraction', 'superscript', 'subscript', '≈', 'geneLinkage', 'sexLinkage', '×', 'reactionArrow'],
    ['biologyInheritancePopup', '4', '5', '6', '/', '^', '·', '>', '♀', '♂', '≡', 'Δ'],
    ['N', '1', '2', '3', '−', '+', '÷', '<', '∑', 'L', 'f', 'H'],
  ];
  return {
    label: 'Sinh học',
    keys: [...rows.flatMap((row) => row), ...COMMON_MATH_BOTTOM_ROW],
  };
}

function createComputerScienceKeyboardGroup() {
  const rows = [
    ['(', ')', ']', '}', '"', '<', '>', '@', 'pythonPopup', 'sqlPopup', 'htmlCssPopup', 'codeTab'],
    ['[', '7', '8', '9', '/', '*', '+=', '-=', '==', '!=', '<=', '>='],
    ['{', '4', '5', '6', '-', '+', 'and', 'or', '//', '^', '**', '_'],
    ["'", '1', '2', '3', ' &', '|', 'not', '!', ':', ';', '#', '\\'],
  ];
  return {
    label: 'Tin học',
    keys: [
      ...rows.flatMap((row) => row),
      'codeAbc', 'greek', ',', '0', '.', '%', 'space', '=', '<', '>', '⌫', '↵',
    ],
  };
}

const ENGLISH_IPA_SYMBOL_ROWS = [
  ['ɪ', 'iː', 'e', 'æ', 'ə', 'ɜː', 'ʌ', 'ɑː', 'ɒ', 'ɔː', 'ʊ', 'uː'],
  ['eɪ', 'aɪ', 'ɔɪ', 'aʊ', 'əʊ', 'ɪə', 'eə', 'ʊə', 'θ', 'ð', 'ʃ', 'ʒ'],
  ['tʃ', 'dʒ', 'ŋ', 'j', 'w'],
];

const ENGLISH_IPA_EXAMPLES: Record<string, { phonetic: string; examples: [string, string] }> = {
  ɪ: { phonetic: 'ih', examples: ['sit', 'big'] },
  'iː': { phonetic: 'eee', examples: ['see', 'green'] },
  e: { phonetic: 'eh', examples: ['bed', 'red'] },
  æ: { phonetic: 'aah', examples: ['cat', 'apple'] },
  ə: { phonetic: 'uh', examples: ['about', 'banana'] },
  'ɜː': { phonetic: 'err', examples: ['bird', 'word'] },
  ʌ: { phonetic: 'uh', examples: ['cup', 'sun'] },
  'ɑː': { phonetic: 'ahh', examples: ['car', 'father'] },
  ɒ: { phonetic: 'aw', examples: ['hot', 'clock'] },
  'ɔː': { phonetic: 'aw', examples: ['saw', 'door'] },
  ʊ: { phonetic: 'u', examples: ['book', 'good'] },
  'uː': { phonetic: 'ooo', examples: ['food', 'blue'] },
  eɪ: { phonetic: 'ay', examples: ['day', 'rain'] },
  aɪ: { phonetic: 'eye', examples: ['my', 'time'] },
  ɔɪ: { phonetic: 'oy', examples: ['boy', 'coin'] },
  aʊ: { phonetic: 'ow', examples: ['now', 'house'] },
  əʊ: { phonetic: 'oh', examples: ['go', 'home'] },
  ɪə: { phonetic: 'ear', examples: ['near', 'here'] },
  eə: { phonetic: 'air', examples: ['hair', 'care'] },
  ʊə: { phonetic: 'oor', examples: ['pure', 'tourist'] },
  θ: { phonetic: 'thhh', examples: ['think', 'thank'] },
  ð: { phonetic: 'thuh', examples: ['this', 'that'] },
  ʃ: { phonetic: 'shhh', examples: ['she', 'ship'] },
  ʒ: { phonetic: 'zhuh', examples: ['vision', 'measure'] },
  tʃ: { phonetic: 'chuh', examples: ['chair', 'cheese'] },
  dʒ: { phonetic: 'juh', examples: ['job', 'jump'] },
  ŋ: { phonetic: 'nggg', examples: ['sing', 'ring'] },
  j: { phonetic: 'yuh', examples: ['yes', 'yellow'] },
  w: { phonetic: 'wuh', examples: ['we', 'water'] },
};

let englishSpeechSequence = 0;

function speakEnglishExample({ phonetic, examples }: { phonetic: string; examples: [string, string] }) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const speechSequence = ++englishSpeechSequence;
  const synthesis = window.speechSynthesis;
  const voices = synthesis.getVoices();
  const voice = voices.find((item) => item.lang.toLowerCase() === 'en-gb')
    ?? voices.find((item) => item.lang.toLowerCase() === 'en-us');
  synthesis.cancel();

  const soundUtterance = new SpeechSynthesisUtterance(phonetic);
  soundUtterance.lang = voice?.lang ?? 'en-GB';
  soundUtterance.rate = 0.85;
  if (voice) soundUtterance.voice = voice;

  const examplesUtterance = new SpeechSynthesisUtterance(examples.join(', '));
  examplesUtterance.lang = soundUtterance.lang;
  examplesUtterance.rate = 0.95;
  if (voice) examplesUtterance.voice = voice;

  soundUtterance.onend = () => {
    window.setTimeout(() => {
      if (speechSequence === englishSpeechSequence) synthesis.speak(examplesUtterance);
    }, 300);
  };
  synthesis.speak(soundUtterance);
}

export function insertSubjectKeyboardKey(editor: Editor, topic: ChatTopic | '', key: string) {
  if (key.startsWith('insertCode:')) {
    const language = key.slice('insertCode:'.length);
    if (!['python', 'mysql', 'html', 'css'].includes(language)) return;
    editor.chain().focus().insertContent({
      type: 'codeBlock',
      attrs: { language },
    }).run();
    return;
  }
  if (key === 'codeAbc') {
    editor.commands.focus();
    return;
  }
  if (key === '⌫') {
    editor.chain().focus().keyboardShortcut('Backspace').run();
    return;
  }
  const isPlainText = topic === 'Tin học' || topic === 'Tiếng Anh' || topic === 'Lịch sử' || topic === 'Ngữ văn';
  const isCaretNavigation = isPlainText
    ? (topic === 'Tiếng Anh' || topic === 'Lịch sử' || topic === 'Ngữ văn')  && (key === '<' || key === '>')
    : key === '←' || key === '→';
  if (isCaretNavigation) {
    const direction = key === '←' || key === '<' ? 'ArrowLeft' : 'ArrowRight';
    editor.chain().focus().keyboardShortcut(direction).run();
    return;
  }
  if (key === '↵') {
    editor.chain().focus().splitBlock().run();
    return;
  }

  const insertedText = key === 'space'
    ? ' '
    : key === 'codeTab'
      ? '    '
      : key;
  if (isPlainText) {
    editor.chain().focus().insertContent(insertedText).run();
    return;
  }

  const template = MATH_KEY_TEMPLATES[key];
  if (template) {
    editor.chain().focus().insertContent({
      type: 'inlineMath',
      attrs: { latex: template.replace(/#\?/g, '\\square'), display: false },
    }).run();
    return;
  }

  const latex = MATH_KEY_LATEX[key] ?? (key.includes('\\') ? key : undefined);
  if (latex) {
    editor.chain().focus().insertContent({
      type: 'inlineMath',
      attrs: { latex, display: false },
    }).run();
    return;
  }

  editor.chain().focus().insertContent(insertedText).run();
}

const ENGLISH_PROMPT_INSERTIONS: Record<string, string> = {
  englishPromptGrammar: 'Kiểm tra và sửa lỗi ngữ pháp câu sau:\n',
  englishPromptVocabulary: 'Giải thích nghĩa, từ loại và cách dùng của từ:\n',
  englishPromptDifference: 'Phân biệt cách dùng giữa hai từ:\n',
  englishPromptRewrite: 'Viết lại câu sau sao cho nghĩa không đổi:\n',
};

const HISTORY_PROMPT_INSERTIONS: Record<string, string> = {
  historyPromptContext: 'Trình bày hoàn cảnh lịch sử và nguyên nhân của sự kiện:\n',
  historyPromptEvents: 'Tóm tắt diễn biến chính theo các mốc thời gian:\n',
  historyPromptSignificance: 'Phân tích kết quả và ý nghĩa lịch sử của:\n',
  historyPromptLessons: 'Rút ra bài học kinh nghiệm từ sự kiện:\n',
  historyPromptCompare: 'Lập bảng so sánh điểm giống và khác nhau giữa:\n',
  historyPromptTimeline: 'Lập bảng niên biểu các mốc thời gian quan trọng của:\n',
  historyPromptKeywords: 'Liệt kê các từ khóa lịch sử quan trọng nhất về:\n',
  historyPromptTerm: 'Giải thích ngắn gọn khái niệm/thuật ngữ lịch sử:\n',
  historyPromptFigure: 'Phân tích vai trò và đóng góp của nhân vật lịch sử:\n',
  historyPromptCharacteristics: 'Xác định tính chất và đặc điểm nổi bật của:\n',
  historyPromptVietnam: 'Phân tích tác động của sự kiện này đến cách mạng Việt Nam:\n',
  historyPromptApplication: 'Giải thích và phân tích câu hỏi vận dụng lịch sử sau:\n',
};

const LITERATURE_PROMPT_INSERTIONS: Record<string, string> = {
  literaturePromptForm: 'Xác định thể thơ và phương thức biểu đạt chính của đoạn trích:\n',
  literaturePromptRhetoric: 'Chỉ ra và phân tích tác dụng của biện pháp tu từ trong:\n',
  literaturePromptTheme: 'Nêu nội dung chính và chủ đề của đoạn văn/thơ:\n',
  literaturePromptMessage: 'Rút ra thông điệp và ý nghĩa sâu sắc từ văn bản:\n',
  literaturePromptOutline: 'Lập dàn ý chi tiết (Mở bài - Thân bài - Kết bài) cho đề bài:\n',
  literaturePromptCharacter: 'Phân tích đặc điểm, diễn biến tâm lý nhân vật:\n',
  literaturePromptEvidence: 'Gợi ý các dẫn chứng thực tế tiêu biểu, thuyết phục cho vấn đề:\n',
  literaturePromptIntroduction: 'Viết mẫu mở bài và kết bài ấn tượng cho đề văn:\n',
  literaturePromptRevision: 'Nhận xét, chấm điểm và sửa lỗi diễn đạt đoạn văn dưới đây:\n',
  literaturePromptValue: 'Tổng kết giá trị nội dung và đặc sắc nghệ thuật của:\n',
  literaturePromptCompare: 'So sánh điểm tương đồng và khác biệt giữa hai tác phẩm/đoạn trích:\n',
  literaturePromptInterpret: 'Giải thích và bàn luận về nhận định văn học sau:\n',
};

const KEYBOARD_PROMPT_INSERTIONS = {
  ...ENGLISH_PROMPT_INSERTIONS,
  ...HISTORY_PROMPT_INSERTIONS,
  ...LITERATURE_PROMPT_INSERTIONS,
};

const ENGLISH_KEY_LABELS: Record<string, string> = {
  englishPromptGrammar: 'Sửa ngữ pháp',
  englishPromptVocabulary: 'Giải thích từ vựng',
  englishPromptDifference: 'Phân biệt từ',
  englishPromptRewrite: 'Viết lại câu',
  englishPopupTenses: '12 Thì ▾',
  englishPopupPartsOfSpeech: 'Từ loại',
  englishPopupPassive: 'Bị động',
  englishPopupConditionals: 'Câu ĐK',
  englishPopupRelativeClauses: 'Mệnh đề QH',
};

const HISTORY_KEY_LABELS: Record<string, string> = {
  historyPopupPeriods: 'Giai đoạn ▾',
  historyCentury: 'Thế kỷ',
  historyYear: 'Năm',
  historyPromptContext: 'Hoàn cảnh  & Nguyên nhân',
  historyPromptEvents: 'Diễn biến chính',
  historyPromptSignificance: 'Kết quả  & Ý nghĩa',
  historyPromptLessons: 'Bài học kinh nghiệm',
  historyPromptCompare: 'So sánh 2 sự kiện',
  historyPromptTimeline: 'Tạo bảng niên biểu',
  historyPromptKeywords: 'Từ khóa ăn điểm',
  historyPromptTerm: 'Giải thích thuật ngữ',
  historyPromptFigure: 'Đánh giá nhân vật',
  historyPromptCharacteristics: 'Tính chất  & Đặc điểm',
  historyPromptVietnam: 'Tác động đến VN',
  historyPromptApplication: 'Câu hỏi vận dụng',
};

const LITERATURE_KEY_LABELS: Record<string, string> = {
  literaturePopupFigures: 'BPTT▾',
  literatureNarrative: 'Tự sự',
  literatureEmotive: 'Biểu cảm',
  literatureArgument: 'Nghị luận',
  literatureDescription: 'Miêu tả',
  literaturePromptForm: 'Thể thơ  & PTBĐ',
  literaturePromptRhetoric: 'Biện pháp tu từ',
  literaturePromptTheme: 'Nội dung chính',
  literaturePromptMessage: 'Thông điệp  & Ý nghĩa',
  literaturePromptOutline: 'Lập dàn ý chi tiết',
  literaturePromptCharacter: 'Phân tích nhân vật',
  literaturePromptEvidence: 'Tìm dẫn chứng NLXH',
  literaturePromptIntroduction: 'Mở bài  & Kết bài mẫu',
  literaturePromptRevision: 'Chấm  & sửa diễn đạt',
  literaturePromptValue: 'Giá trị nội dung  & NT',
  literaturePromptCompare: 'So sánh 2 tác phẩm',
  literaturePromptInterpret: 'Giải thích nhận định',
};

const KEYBOARD_KEY_LABELS = {
  ...ENGLISH_KEY_LABELS,
  ...HISTORY_KEY_LABELS,
  ...LITERATURE_KEY_LABELS,
};

const HUMANITIES_KEY_INSERTIONS: Record<string, string> = {
  historyCentury: 'Thế kỷ',
  historyYear: 'Năm',
  literatureNarrative: 'Tự sự',
  literatureEmotive: 'Biểu cảm',
  literatureArgument: 'Nghị luận',
  literatureDescription: 'Miêu tả',
};

const ENGLISH_POPUPS = {
  englishTenses: {
    title: '12 thì tiếng Anh',
    items: [
      ['Hiện tại đơn', 'S + V(s/es) · S + am/is/are + N/Adj'],
      ['Hiện tại tiếp diễn', 'S + am/is/are + V-ing'],
      ['Hiện tại hoàn thành', 'S + have/has + V3'],
      ['Hiện tại hoàn thành tiếp diễn', 'S + have/has + been + V-ing'],
      ['Quá khứ đơn', 'S + V2/ed · S + was/were + N/Adj'],
      ['Quá khứ tiếp diễn', 'S + was/were + V-ing'],
      ['Quá khứ hoàn thành', 'S + had + V3'],
      ['Quá khứ hoàn thành tiếp diễn', 'S + had + been + V-ing'],
      ['Tương lai đơn', 'S + will + V1'],
      ['Tương lai tiếp diễn', 'S + will be + V-ing'],
      ['Tương lai hoàn thành', 'S + will have + V3'],
      ['Tương lai hoàn thành tiếp diễn', 'S + will have been + V-ing'],
    ],
  },
  englishPartsOfSpeech: {
    title: 'Từ loại · Công thức nhận biết',
    items: [
      ['Danh từ (N)', 'a/an/the + (Adj) + N · giới từ + N/V-ing'],
      ['Động từ (V)', 'modal + V1 · to + V1 · have/has/had + V3'],
      ['Tính từ (Adj)', 'be/seem/look/feel + Adj · Adj + N'],
      ['Trạng từ (Adv)', 'V + Adv · Adv + Adj · very + Adv'],
    ],
  },
  englishPassive: {
    title: 'Câu bị động',
    items: [
      ['Hiện tại đơn', 'S + am/is/are + V3 (+ by O)'],
      ['Hiện tại tiếp diễn', 'S + am/is/are + being + V3'],
      ['Hiện tại hoàn thành', 'S + have/has + been + V3'],
      ['Quá khứ đơn', 'S + was/were + V3'],
      ['Quá khứ tiếp diễn', 'S + was/were + being + V3'],
      ['Quá khứ hoàn thành', 'S + had + been + V3'],
      ['Tương lai đơn', 'S + will + be + V3'],
      ['Tương lai hoàn thành', 'S + will + have been + V3'],
      ['Động từ khuyết thiếu', 'S + modal + be + V3'],
    ],
  },
  englishConditionals: {
    title: 'Câu điều kiện  & đảo ngữ',
    items: [
      ['Loại 1', 'If + S + V(s/es), S + will + V1'],
      ['Loại 2', 'If + S + V2/ed (were), S + would + V1'],
      ['Loại 3', 'If + S + had + V3, S + would have + V3'],
      ['Đảo ngữ loại 1', 'Should + S + V1, S + will + V1'],
      ['Đảo ngữ loại 2', 'Were + S + (not) ..., S + would + V1'],
      ['Đảo ngữ loại 3', 'Had + S + V3, S + would have + V3'],
    ],
  },
  englishRelativeClauses: {
    title: 'Mệnh đề quan hệ',
    items: [
      ['who', 'Người · làm chủ ngữ — The girl who lives here...'],
      ['whom', 'Người · làm tân ngữ — The man whom I met...'],
      ['which', 'Vật/động vật — The book which I bought...'],
      ['that', 'Người/vật trong mệnh đề xác định'],
      ['whose', 'Sở hữu — The student whose bag is blue...'],
      ['where', 'Nơi chốn — The house where I grew up...'],
      ['when', 'Thời gian — The day when we met...'],
    ],
  },
} as const;

function createEnglishKeyboardGroup() {
  const ipaKeys = ENGLISH_IPA_SYMBOL_ROWS.map((row) => row.map((symbol) => `ipa:${symbol}`));
  return {
    label: 'Tiếng Anh',
    keys: [
      ...ipaKeys[0],
      ...ipaKeys[1],
      ...ipaKeys[2],
      'ˈ', 'ˌ', '/', "'", '-', '?', '!',
      ...Object.keys(ENGLISH_PROMPT_INSERTIONS),
      'englishPopupTenses', 'englishPopupPartsOfSpeech', 'englishPopupPassive',
      'englishPopupConditionals', 'englishPopupRelativeClauses',
      'space', '<', '>', '⌫', '↵',
    ],
  };
}

function createHistoryKeyboardGroup() {
  const rows = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '–', '→'],
    ['historyPromptContext', 'historyPromptEvents', 'historyPromptSignificance', 'historyPromptLessons'],
    ['historyPromptCompare', 'historyPromptTimeline', 'historyPromptKeywords', 'historyPromptTerm'],
    ['historyPromptFigure', 'historyPromptCharacteristics', 'historyPromptVietnam', 'historyPromptApplication'],
  ];
  return {
    label: 'Lịch sử',
    keys: [
      ...rows[0],
      ...rows[1],
      ...rows[2],
      ...rows[3],
      'historyPopupPeriods', 'historyCentury', 'historyYear', '↔', '≠', 'space', '<', '>', '⌫', '↵',
    ],
  };
}

function createLiteratureKeyboardGroup() {
  const rows = [
    ['«', '»', '—', '…', '[...]', '/', '//', '“', '”', '(', ')', ':'],
    ['literaturePromptForm', 'literaturePromptRhetoric', 'literaturePromptTheme', 'literaturePromptMessage'],
    ['literaturePromptOutline', 'literaturePromptCharacter', 'literaturePromptEvidence', 'literaturePromptIntroduction'],
    ['literaturePromptRevision', 'literaturePromptValue', 'literaturePromptCompare', 'literaturePromptInterpret'],
  ];
  return {
    label: 'Ngữ văn',
    keys: [
      ...rows[0],
      ...rows[1],
      ...rows[2],
      ...rows[3],
      'literaturePopupFigures', 'literatureNarrative', 'literatureEmotive',
      'literatureArgument', 'literatureDescription', 'space', '<', '>', '⌫', '↵',
    ],
  };
}

const MATH_KEYBOARD_GROUPS = [
  createMathKeyboardGroup('Đại số', [
    ['equationSystem2', 'equationSystem3', 'functionFx', 'e'],
    ['ln', 'log', 'logBase', 'i'],
    ['intersection', 'union', 'elementOf', 'infinity'],
    ['xSubscript', 'pi', 'scientificNotation', 'factorial'],
  ]),
  createMathKeyboardGroup('Giải tích và lượng giác', [
    ['summation', 'integral', 'definiteIntegral', 'derivative'],
    ['trigFunctions', 'degrees', 'theta', 'delta'],
    ['limit', 'pi', 'e', 'infinity'],
    ['functionFx', 'xSubscript', 'log', 'ln'],
  ]),
  createMathKeyboardGroup('Xác suất  & Thống kê', [
    ['arrangement', 'combination', 'permutation', 'factorial'],
    ['probability', 'complement', 'intersection', 'union'],
    ['mean', 'median', 'mode', 'sigma'],
    ['variance', 'summation', 'sequenceDelimiter', 'ellipsis'],
  ]),
  createMathKeyboardGroup('Hình học', [
    ['vectorTwoPoints', 'vectorOnePoint', 'coordinates3d', 'coordinateSeparator'],
    ['perpendicular', 'parallel', 'elementOf', 'subset'],
    ['angle', 'degrees', 'triangle', 'pi'],
    ['intersection', 'similar', 'congruent', 'arcSegment'],
  ]),
  createMathKeyboardGroup('Hóa học', [
    ['hydrogenSubscript', 'isotope', 'oxidationState', 'periodicTable'],
    ['reactionArrow', 'reactionCondition', 'reversibleReaction', 'vaporization'],
    ['precipitate', 'degrees', 'enthalpy', 'electron'],
    ['ln', 'log', 'scientificNotation', 'molarConcentration'],
  ]),
  createMathKeyboardGroup('Vật lý', [
    ['physicsFormulas', 'physicsVector', 'physicsSummation', 'integral'],
    ['trigFunctions', 'degrees', 'pi', 'scientificNotation'],
    ['delta', 'lambda', 'omega', 'Omega'],
    ['mu', 'Phi', 'varepsilon', 'angstrom'],
  ]),
  createBiologyKeyboardGroup(),
  createComputerScienceKeyboardGroup(),
  createEnglishKeyboardGroup(),
  createHistoryKeyboardGroup(),
  createLiteratureKeyboardGroup(),
] as const;

function getMathKeyboardGroupForTopic(topic: ChatTopic | '') {
  if (topic === 'Hóa học') return 4;
  if (topic === 'Vật Lý') return 5;
  if (topic === 'Sinh học') return 6;
  if (topic === 'Tin học') return 7;
  if (topic === 'Tiếng Anh') return 8;
  if (topic === 'Lịch sử') return 9;
  if (topic === 'Ngữ văn') return 10;
  return 0;
}

const CHEMICAL_ELEMENTS = [
  { symbol: 'H', atomicNumber: 1, atomicMass: '1.008' },
  { symbol: 'C', atomicNumber: 6, atomicMass: '12.011' },
  { symbol: 'N', atomicNumber: 7, atomicMass: '14.007' },
  { symbol: 'O', atomicNumber: 8, atomicMass: '15.999' },
  { symbol: 'F', atomicNumber: 9, atomicMass: '18.998' },
  { symbol: 'Na', atomicNumber: 11, atomicMass: '22.990' },
  { symbol: 'Mg', atomicNumber: 12, atomicMass: '24.305' },
  { symbol: 'Al', atomicNumber: 13, atomicMass: '26.982' },
  { symbol: 'Si', atomicNumber: 14, atomicMass: '28.085' },
  { symbol: 'P', atomicNumber: 15, atomicMass: '30.974' },
  { symbol: 'S', atomicNumber: 16, atomicMass: '32.06' },
  { symbol: 'Cl', atomicNumber: 17, atomicMass: '35.45' },
  { symbol: 'K', atomicNumber: 19, atomicMass: '39.098' },
  { symbol: 'Ca', atomicNumber: 20, atomicMass: '40.078' },
  { symbol: 'Cr', atomicNumber: 24, atomicMass: '51.996' },
  { symbol: 'Mn', atomicNumber: 25, atomicMass: '54.938' },
  { symbol: 'Fe', atomicNumber: 26, atomicMass: '55.845' },
  { symbol: 'Cu', atomicNumber: 29, atomicMass: '63.546' },
  { symbol: 'Zn', atomicNumber: 30, atomicMass: '65.38' },
  { symbol: 'Br', atomicNumber: 35, atomicMass: '79.904' },
  { symbol: 'Ag', atomicNumber: 47, atomicMass: '107.868' },
  { symbol: 'I', atomicNumber: 53, atomicMass: '126.904' },
  { symbol: 'Ba', atomicNumber: 56, atomicMass: '137.327' },
  { symbol: 'Pb', atomicNumber: 82, atomicMass: '207.2' },
] as const;

const PHYSICS_FORMULA_GROUPS = [
  {
    label: 'Lớp 10',
    formulas: [
      { name: 'Định luật II Newton', latex: 'F = m \\cdot a', display: 'F = m · a' },
      { name: 'Tốc độ', latex: 'v = \\frac{s}{t}', display: 'v = s / t' },
      { name: 'Gia tốc', latex: 'a = \\frac{\\Delta v}{\\Delta t}', display: 'a = Δv / Δt' },
      { name: 'Công cơ học', latex: 'A = F \\cdot s', display: 'A = F · s' },
      { name: 'Động năng', latex: 'W_{\\text{đ}} = \\frac{1}{2}mv^2', display: 'Wđ = ½mv²' },
      { name: 'Thế năng trọng trường', latex: 'W_{\\text{t}} = mgh', display: 'Wt = mgh' },
    ],
  },
  {
    label: 'Lớp 11',
    formulas: [
      { name: 'Định luật Ôm', latex: 'U = I \\cdot R', display: 'U = I · R' },
      { name: 'Bước sóng', latex: '\\lambda = \\frac{v}{f}', display: 'λ = v / f' },
      { name: 'Công suất điện', latex: 'P = U \\cdot I', display: 'P = U · I' },
      { name: 'Định luật Jun–Len-xơ', latex: 'Q = I^2Rt', display: 'Q = I²Rt' },
      { name: 'Lực điện', latex: 'F = qE', display: 'F = qE' },
      { name: 'Chu kỳ', latex: 'T = \\frac{1}{f}', display: 'T = 1 / f' },
    ],
  },
  {
    label: 'Lớp 12',
    formulas: [
      { name: 'Dao động điều hòa', latex: 'x = A\\cos(\\omega t + \\varphi)', display: 'x = A cos(ωt + φ)' },
      { name: 'Phương trình trạng thái khí', latex: 'pV = nRT', display: 'pV = nRT' },
      { name: 'Tương đương khối lượng–năng lượng', latex: 'E = mc^2', display: 'E = mc²' },
      { name: 'Từ thông', latex: '\\Phi = BS\\cos\\alpha', display: 'Φ = BS cos α' },
      { name: 'Năng lượng photon', latex: 'E = hf', display: 'E = hf' },
      { name: 'Cảm ứng điện từ', latex: '\\mathcal{E} = -\\frac{\\Delta\\Phi}{\\Delta t}', display: 'ℰ = −ΔΦ / Δt' },
    ],
  },
] as const;

const BIOCHEMISTRY_POPUP_GROUPS = [
  {
    label: 'Năng lượng  & Chuyển hóa (Lớp 10–11)',
    items: [
      { label: 'ATP', key: 'biologyATP' },
      { label: 'ADP', key: 'biologyADP' },
      { label: 'NADPH', key: 'biologyNADPH' },
      { label: 'NADH', key: 'biologyNADH' },
      { label: 'FADH₂', key: 'biologyFADH2' },
      { label: 'CO₂', key: 'biologyCO2' },
      { label: 'O₂', key: 'biologyO2' },
      { label: 'H₂O', key: 'biologyH2O' },
      { label: 'C₆H₁₂O₆', key: 'biologyGlucose' },
      { label: 'NADP⁺', key: 'biologyNADPPlus' },
      { label: 'H⁺', key: 'biologyHydrogenIon' },
      { label: 'NO₃⁻', key: 'biologyNitrate' },
      { label: 'NH₄⁺', key: 'biologyAmmonium' },
    ],
  },
  {
    label: 'Phân tử di truyền (Lớp 10  & 12)',
    items: [
      { label: 'ADN', key: 'biologyDNA' },
      { label: 'mARN', key: 'biologyMRNA' },
      { label: 'tARN', key: 'biologyTRNA' },
      { label: 'rARN', key: 'biologyRRNA' },
      { label: 'Axit amin', key: 'biologyAminoAcid' },
      { label: 'Polipeptit', key: 'biologyPolypeptide' },
    ],
  },
] as const;

const BIOLOGY_NUCLEOTIDE_GROUPS = [
  {
    label: 'Nuclêôtit đơn',
    items: ['A', 'T', 'G', 'X', 'U'].map((nucleotide) => ({
      label: nucleotide,
      key: `biologyNucleotide${nucleotide}`,
    })),
  },
  {
    label: 'Mạch 1 ADN',
    items: [
      { label: 'A₁', key: 'biologyStrandA1' },
      { label: 'T₁', key: 'biologyStrandT1' },
      { label: 'G₁', key: 'biologyStrandG1' },
      { label: 'X₁', key: 'biologyStrandX1' },
    ],
  },
  {
    label: 'Mạch 2 ADN',
    items: [
      { label: 'A₂', key: 'biologyStrandA2' },
      { label: 'T₂', key: 'biologyStrandT2' },
      { label: 'G₂', key: 'biologyStrandG2' },
      { label: 'X₂', key: 'biologyStrandX2' },
    ],
  },
  {
    label: 'Ribônuclêôtit mARN',
    items: [
      { label: 'rA', key: 'biologyMRNAA' },
      { label: 'rU', key: 'biologyMRNAU' },
      { label: 'rG', key: 'biologyMRNG' },
      { label: 'rX', key: 'biologyMRNX' },
    ],
  },
] as const;

const BIOLOGY_INHERITANCE_ITEMS = [
  { label: 'P', key: 'biologyParent' },
  { label: 'F₁', key: 'biologyF1' },
  { label: 'F₂', key: 'biologyF2' },
  { label: 'G (giao tử)', key: 'biologyGamete' },
  { label: '2n', key: 'biologyDiploid' },
  { label: 'n', key: 'biologyHaploid' },
  { label: '2n + 1', key: 'biologyTrisomy' },
  { label: '2n − 1', key: 'biologyMonosomy' },
  { label: '2n − 2', key: 'biologyNullisomy' },
  { label: '3n', key: 'biologyTriploid' },
  { label: '4n', key: 'biologyTetraploid' },
  { label: 'p + q = 1', key: 'biologyAlleleFrequency' },
] as const;

const COMPUTER_SCIENCE_POPUPS = {
  python: {
    title: 'Python · Lớp 10',
    items: ['def ', 'if :', 'elif :', 'else:', 'for  in range():', 'while :', 'print()', 'input()', 'return ', 'len()', 'append()', 'import math', 'math.sqrt()', 'math.gcd()', 'math.pi'],
  },
  sql: {
    title: 'SQL · Lớp 11',
    items: ['SELECT ', 'FROM ', 'WHERE ', 'INSERT INTO ', 'VALUES ()', 'UPDATE ', 'SET ', 'DELETE FROM ', 'ORDER BY ', 'INNER JOIN ', 'CREATE TABLE '],
  },
  htmlCss: {
    title: 'HTML/CSS · Lớp 12',
    items: ['<div></div>', '<p></p>', '<a href=""></a>', '<img src="">', '<table></table>', '<form></form>', '<style></style>', 'class=""', 'id=""', 'display: flex;', 'color: ;'],
  },
} as const;

const HISTORY_POPUPS = {
  historyPeriods: {
    title: 'Giai đoạn lịch sử',
    items: ['1919–1930', '1930–1945', '1945–1954', '1954–1975', '1975–1986', '1986–nay', '1945–1991 (Chiến tranh lạnh)', '1991–nay'],
  },
} as const;

const LITERATURE_POPUPS = {
  literatureRhetoric: {
    title: 'Biện pháp tu từ',
    items: ['So sánh', 'Nhân hóa', 'Ẩn dụ', 'Hoán dụ', 'Điệp ngữ', 'Liệt kê', 'Nói quá', 'Nói giảm nói tránh', 'Tương phản', 'Câu hỏi tu từ'],
  },
} as const;

type BiologyPopupType = 'biochemistry' | 'nucleotides' | 'inheritance';
type ComputerSciencePopupType = keyof typeof COMPUTER_SCIENCE_POPUPS;
type EnglishPopupType = keyof typeof ENGLISH_POPUPS;
type HumanitiesPopupType = keyof typeof HISTORY_POPUPS | keyof typeof LITERATURE_POPUPS;
type MathKeyboardPopup = 'greek' | 'trig' | 'periodicTable' | 'physicsFormulas' | BiologyPopupType | ComputerSciencePopupType | EnglishPopupType | HumanitiesPopupType;

const KEYBOARD_POPUPS_BY_KEY: Record<string, MathKeyboardPopup> = {
  greek: 'greek',
  trigFunctions: 'trig',
  periodicTable: 'periodicTable',
  physicsFormulas: 'physicsFormulas',
  biologyBiochemistry: 'biochemistry',
  biologyNucleotidePopup: 'nucleotides',
  biologyInheritancePopup: 'inheritance',
  pythonPopup: 'python',
  sqlPopup: 'sql',
  htmlCssPopup: 'htmlCss',
  englishPopupTenses: 'englishTenses',
  englishPopupPartsOfSpeech: 'englishPartsOfSpeech',
  englishPopupPassive: 'englishPassive',
  englishPopupConditionals: 'englishConditionals',
  englishPopupRelativeClauses: 'englishRelativeClauses',
  historyPopupPeriods: 'historyPeriods',
  literaturePopupFigures: 'literatureRhetoric',
};

function getKeyboardPopupForKey(key: string) {
  return KEYBOARD_POPUPS_BY_KEY[key] ?? null;
}

function isBiologyPopup(popup: MathKeyboardPopup | null): popup is BiologyPopupType {
  return popup === 'biochemistry'
    || popup === 'nucleotides'
    || popup === 'inheritance';
}

function isComputerSciencePopup(popup: MathKeyboardPopup | null): popup is ComputerSciencePopupType {
  return popup === 'python' || popup === 'sql' || popup === 'htmlCss';
}

function isEnglishPopup(popup: MathKeyboardPopup | null): popup is EnglishPopupType {
  return popup !== null  && Object.prototype.hasOwnProperty.call(ENGLISH_POPUPS, popup);
}

function isHumanitiesPopup(popup: MathKeyboardPopup | null): popup is HumanitiesPopupType {
  return popup !== null
     && (Object.prototype.hasOwnProperty.call(HISTORY_POPUPS, popup)
      || Object.prototype.hasOwnProperty.call(LITERATURE_POPUPS, popup));
}

const HUMANITIES_POPUPS = { ...HISTORY_POPUPS, ...LITERATURE_POPUPS };

export const MATH_KEY_TEMPLATES: Record<string, string> = {
  '√': '\\sqrt{#?}',
  fraction: '\\frac{#?}{#?}',
  nthRoot: '\\sqrt[#?]{#?}',
  equationSystem2: '\\begin{cases}#?\\\\#?\\end{cases}',
  equationSystem3: '\\begin{cases}#?\\\\#?\\\\#?\\end{cases}',
  summation: '\\sum_{#?}^{#?}',
  oxidationState: '\\overset{#?}{x}',
  isotope: '{}^{#?}_{#?}{#?}',
  reactionCondition: '\\xrightarrow{#?}',
  geneLinkage: '\\frac{\\underline{#?}}{#?}',
  sexLinkage: '\\mathrm{X}^{#?}\\mathrm{Y}',
  molarConcentration: '\\left[#?\\right]',
  physicsVector: '\\vec{#?}',
  logBase: '\\log_{#?}',
  xSubscript: 'x_{#?}',
  scientificNotation: '\\times 10^{#?}',
  derivative: "y^{\\prime}",
  definiteIntegral: '\\int_{#?}^{#?}#?',
  limit: '\\lim_{x\\to #?}#?',
  arrangement: 'A_{#?}^{#?}',
  combination: 'C_{#?}^{#?}',
  permutation: 'P_{#?}',
  complement: '\\overline{A}',
  mean: '\\bar{x}',
  median: 'M_e',
  mode: 'M_o',
  variance: '\\sigma^2',
  vectorTwoPoints: '\\overrightarrow{#? #?}',
  vectorOnePoint: '\\vec{#?}',
  coordinates3d: '(#?;#?;#?)',
  angle: '\\angle #?',
  arcSegment: '\\widehat{#?}',
  sin: '\\sin(#?)',
  cos: '\\cos(#?)',
  tan: '\\tan(#?)',
  cot: '\\operatorname{cot}(#?)',
  arcsin: '\\arcsin(#?)',
  arccos: '\\arccos(#?)',
  arctan: '\\arctan(#?)',
  arccot: '\\operatorname{arccot}(#?)',
  sinPower: '\\sin^{#?}(#?)',
  cosPower: '\\cos^{#?}(#?)',
  tanPower: '\\tan^{#?}(#?)',
  cotPower: '\\operatorname{cot}^{#?}(#?)',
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
  equationSystem2: 'Chèn hệ phương trình hai ẩn',
  equationSystem3: 'Chèn hệ phương trình ba ẩn',
  functionFx: 'Chèn hàm f(x)',
  logBase: 'Chèn logarit có cơ số',
  intersection: 'Chèn giao',
  union: 'Chèn hợp',
  elementOf: 'Chèn thuộc',
  xSubscript: 'Chèn x có chỉ số dưới',
  hydrogenSubscript: 'Chèn chỉ số dưới cho ký hiệu hiện tại',
  isotope: 'Chèn ký hiệu đồng vị có ô số khối, số hiệu nguyên tử và nguyên tố',
  scientificNotation: 'Chèn lũy thừa của 10',
  summation: 'Chèn ký hiệu tổng',
  integral: 'Chèn ký hiệu tích phân',
  definiteIntegral: 'Chèn tích phân có cận',
  oxidationState: 'Chèn số oxi hóa trên ký hiệu',
  periodicTable: 'Mở bảng tuần hoàn',
  reactionArrow: 'Chèn mũi tên phản ứng',
  reactionCondition: 'Chèn mũi tên phản ứng có điều kiện',
  reversibleReaction: 'Chèn mũi tên phản ứng thuận nghịch',
  vaporization: 'Chèn mũi tên bay hơi',
  precipitate: 'Chèn mũi tên kết tủa',
  enthalpy: 'Chèn biến thiên enthalpy',
  electron: 'Chèn electron',
  molarConcentration: 'Chèn nồng độ mol',
  physicsFormulas: 'Mở bảng công thức vật lý',
  physicsVector: 'Chèn vectơ',
  physicsSummation: 'Chèn ký hiệu tổng',
  biologyBiochemistry: 'Mở bảng hóa sinh',
  biologyNucleotidePopup: 'Mở bảng Nuclêôtit  & ARN',
  biologyInheritancePopup: 'Mở bảng chọn ký hiệu lai và nhiễm sắc thể',
  pythonPopup: 'Mở bảng từ khóa Python',
  sqlPopup: 'Mở bảng từ khóa SQL',
  htmlCssPopup: 'Mở bảng thẻ HTML và thuộc tính CSS',
  codeTab: 'Chèn bốn dấu cách thụt đầu dòng',
  codeAbc: 'Chuyển về ký tự chữ',
  geneLinkage: 'Chèn phân số liên kết gen',
  sexLinkage: 'Chèn nhiễm sắc thể giới tính có ô alen',
  strand3to5: 'Chèn chiều mạch 3 phẩy đến 5 phẩy',
  strand5to3: 'Chèn chiều mạch 5 phẩy đến 3 phẩy',
  lambda: 'Chèn lambda',
  omega: 'Chèn omega',
  Omega: 'Chèn omega hoa',
  mu: 'Chèn mu',
  Phi: 'Chèn phi hoa',
  varepsilon: 'Chèn epsilon',
  angstrom: 'Chèn angstrom',
  derivative: 'Chèn đạo hàm y phẩy',
  trigFunctions: 'Mở bảng hàm lượng giác',
  degrees: 'Chèn độ',
  theta: 'Chèn theta',
  delta: 'Chèn delta',
  limit: 'Chèn giới hạn',
  arrangement: 'Chèn chỉnh hợp',
  combination: 'Chèn tổ hợp',
  permutation: 'Chèn hoán vị',
  probability: 'Chèn xác suất P(A)',
  complement: 'Chèn biến cố đối',
  mean: 'Chèn giá trị trung bình',
  median: 'Chèn trung vị',
  mode: 'Chèn mốt',
  sigma: 'Chèn độ lệch chuẩn',
  variance: 'Chèn phương sai',
  sequenceDelimiter: 'Chèn dấu chấm phẩy',
  ellipsis: 'Chèn dấu ba chấm',
  vectorTwoPoints: 'Chèn vectơ hai điểm',
  vectorOnePoint: 'Chèn vectơ một chữ',
  coordinates3d: 'Chèn tọa độ Oxyz',
  coordinateSeparator: 'Chèn dấu phân tách tọa độ',
  perpendicular: 'Chèn vuông góc',
  parallel: 'Chèn song song',
  subset: 'Chèn tập con',
  angle: 'Chèn ký hiệu góc',
  triangle: 'Chèn tam giác',
  similar: 'Chèn đồng dạng',
  congruent: 'Chèn ký hiệu tương đương',
  arcSegment: 'Chèn ký hiệu cung hoặc đoạn',
};

export const MATH_KEY_LATEX: Record<string, string> = {
  ...Object.fromEntries(CHEMICAL_ELEMENTS.map(({ symbol }) => [`element:${symbol}`, `\\mathrm{${symbol}}`])),
  biologyATP: '\\mathrm{ATP}',
  biologyADP: '\\mathrm{ADP}',
  biologyNADPH: '\\mathrm{NADPH}',
  biologyNADH: '\\mathrm{NADH}',
  biologyNADPPlus: '\\mathrm{NADP}^{+}',
  biologyHydrogenIon: '\\mathrm{H}^{+}',
  biologyNitrate: '\\mathrm{NO}_{3}^{-}',
  biologyAmmonium: '\\mathrm{NH}_{4}^{+}',
  biologyFADH2: '\\mathrm{FADH}_{2}',
  biologyCO2: '\\mathrm{CO}_{2}',
  biologyO2: '\\mathrm{O}_{2}',
  biologyH2O: '\\mathrm{H}_{2}\\mathrm{O}',
  biologyGlucose: '\\mathrm{C}_{6}\\mathrm{H}_{12}\\mathrm{O}_{6}',
  biologyDNA: '\\mathrm{ADN}',
  biologyMRNA: '\\mathrm{mARN}',
  biologyTRNA: '\\mathrm{tARN}',
  biologyRRNA: '\\mathrm{rARN}',
  biologyAminoAcid: '\\text{Axit amin}',
  biologyPolypeptide: '\\text{Polipeptit}',
  biologyNucleotideA: '\\mathrm{A}',
  biologyNucleotideT: '\\mathrm{T}',
  biologyNucleotideG: '\\mathrm{G}',
  biologyNucleotideX: '\\mathrm{X}',
  biologyNucleotideU: '\\mathrm{U}',
  biologyMRNAA: '\\mathrm{rA}',
  biologyMRNAU: '\\mathrm{rU}',
  biologyMRNG: '\\mathrm{rG}',
  biologyMRNX: '\\mathrm{rX}',
  biologyParent: '\\mathrm{P}',
  biologyF1: '\\mathrm{F}_{1}',
  biologyF2: '\\mathrm{F}_{2}',
  biologyGamete: '\\mathrm{G}',
  biologyDiploid: '2n',
  biologyHaploid: 'n',
  biologyTrisomy: '2n+1',
  biologyMonosomy: '2n-1',
  biologyNullisomy: '2n-2',
  biologyTriploid: '3n',
  biologyTetraploid: '4n',
  biologyAlleleFrequency: 'p+q=1',
  biologyStrandA1: '\\mathrm{A}_{1}',
  biologyStrandT1: '\\mathrm{T}_{1}',
  biologyStrandG1: '\\mathrm{G}_{1}',
  biologyStrandX1: '\\mathrm{X}_{1}',
  biologyStrandA2: '\\mathrm{A}_{2}',
  biologyStrandT2: '\\mathrm{T}_{2}',
  biologyStrandG2: '\\mathrm{G}_{2}',
  biologyStrandX2: '\\mathrm{X}_{2}',
  strand3to5: '3^{\\prime}\\rightarrow5^{\\prime}',
  strand5to3: '5^{\\prime}\\rightarrow3^{\\prime}',
  '⇌': '\\rightleftharpoons',
  '♀': '\\text{♀}',
  '♂': '\\text{♂}',
  setNatural: '\\mathbb{N}',
  setNaturalNonzero: '\\mathbb{N}^{*}',
  setInteger: '\\mathbb{Z}',
  setPositiveInteger: '\\mathbb{Z}^{+}',
  setNegativeInteger: '\\mathbb{Z}^{-}',
  setRational: '\\mathbb{Q}',
  setIrrational: '\\mathbb{I}',
  setReal: '\\mathbb{R}',
  setPositiveReal: '\\mathbb{R}^{+}',
  setNonzeroReal: '\\mathbb{R}^{*}',
  setComplex: '\\mathbb{C}',
  logicForAll: '\\forall',
  logicExists: '\\exists',
  logicUniqueExists: '\\exists!',
  logicNotExists: '\\nexists',
  logicImplies: '\\Rightarrow',
  logicEquivalent: '\\Leftrightarrow',
  logicNot: '\\neg',
  logicAnd: '\\land',
  logicOr: '\\lor',
  setEmpty: '\\emptyset',
  setElementOf: '\\in',
  setNotElementOf: '\\notin',
  setSubset: '\\subset',
  setNotSubset: '\\not\\subset',
  setSubsetEqual: '\\subseteq',
  setUnion: '\\cup',
  setIntersection: '\\cap',
  setDifference: '\\setminus',
  setComplementInE: 'C_{E}A',
  x: '\\mathit{x}',
  y: '\\mathit{y}',
  z: '\\mathit{z}',
  '×': '\\times',
  '÷': '\\div',
  e: 'e',
  i: 'i',
  ln: '\\ln',
  log: '\\log',
  functionFx: 'f(x)',
  intersection: '\\cap',
  union: '\\cup',
  elementOf: '\\in',
  infinity: '\\infty',
  pi: '\\pi',
  factorial: '!',
  integral: '\\int',
  reactionArrow: '\\rightarrow',
  reversibleReaction: '\\rightleftharpoons',
  vaporization: '\\uparrow',
  precipitate: '\\downarrow',
  enthalpy: '\\Delta H',
  electron: '\\text{e}^-',
  physicsSummation: '\\sum',
  degrees: '^\\circ',
  theta: '\\theta',
  delta: '\\Delta',
  lambda: '\\lambda',
  omega: '\\omega',
  Omega: '\\Omega',
  mu: '\\mu',
  Phi: '\\Phi',
  varepsilon: '\\varepsilon',
  angstrom: '\\text{Å}',
  probability: 'P(A)',
  sigma: '\\sigma',
  sequenceDelimiter: ';',
  ellipsis: '\\ldots',
  coordinateSeparator: ';',
  perpendicular: '\\perp',
  parallel: '\\parallel',
  subset: '\\subset',
  triangle: '\\triangle',
  similar: '\\sim',
  congruent: '\\equiv',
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

export function KeyboardButton({ onClick, open }: { onClick: () => void; open: boolean }) {
  return (
    <button
      type="button"
      onPointerDown={(event) => event.preventDefault()}
      onClick={onClick}
      aria-label={open ? 'Đóng bàn phím môn học' : 'Mở bàn phím môn học'}
      aria-pressed={open}
      title={open ? 'Đóng bàn phím môn học' : 'Mở bàn phím môn học'}
      className={`shrink-0 rounded-xl p-2.5 transition ${open ? 'bg-blue-100 text-blue-700' : 'text-slate-400 hover:bg-slate-100 hover:text-slate-600'}`}
    >
      <Keyboard className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}

export function LatexTypingButton({ enabled, onClick, compact = false, disabled = false }: { enabled: boolean; onClick: () => void; compact?: boolean; disabled?: boolean }) {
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

const MATH_SET_SYMBOL_SECTIONS = [
  {
    title: 'Tập hợp số',
    items: [
      { symbol: 'ℕ', meaning: 'Số tự nhiên: 0, 1, 2, 3…', key: 'setNatural' },
      { symbol: 'ℕ*', meaning: 'Số tự nhiên khác 0', key: 'setNaturalNonzero' },
      { symbol: 'ℤ', meaning: 'Số nguyên', key: 'setInteger' },
      { symbol: 'ℤ⁺', meaning: 'Số nguyên dương', key: 'setPositiveInteger' },
      { symbol: 'ℤ⁻', meaning: 'Số nguyên âm', key: 'setNegativeInteger' },
      { symbol: 'ℚ', meaning: 'Số hữu tỉ', key: 'setRational' },
      { symbol: '𝕀', meaning: 'Số vô tỉ', key: 'setIrrational' },
      { symbol: 'ℝ', meaning: 'Số thực', key: 'setReal' },
      { symbol: 'ℝ⁺', meaning: 'Số thực dương', key: 'setPositiveReal' },
      { symbol: 'ℝ*', meaning: 'Số thực khác 0', key: 'setNonzeroReal' },
      { symbol: 'ℂ', meaning: 'Số phức: a + bi', key: 'setComplex' },
    ],
  },
  {
    title: 'Logic  & phép toán tập hợp',
    items: [
      { symbol: '∀', meaning: 'Với mọi', key: 'logicForAll' },
      { symbol: '∃', meaning: 'Tồn tại', key: 'logicExists' },
      { symbol: '∃!', meaning: 'Tồn tại duy nhất', key: 'logicUniqueExists' },
      { symbol: '∄', meaning: 'Không tồn tại', key: 'logicNotExists' },
      { symbol: '⇒', meaning: 'Suy ra', key: 'logicImplies' },
      { symbol: '⇔', meaning: 'Tương đương', key: 'logicEquivalent' },
      { symbol: '¬', meaning: 'Phủ định', key: 'logicNot' },
      { symbol: '∧', meaning: 'Và (hội)', key: 'logicAnd' },
      { symbol: '∨', meaning: 'Hoặc (tuyển)', key: 'logicOr' },
      { symbol: '∅', meaning: 'Tập hợp rỗng', key: 'setEmpty' },
      { symbol: '∈', meaning: 'Thuộc', key: 'setElementOf' },
      { symbol: '∉', meaning: 'Không thuộc', key: 'setNotElementOf' },
      { symbol: '⊂', meaning: 'Tập con thực sự', key: 'setSubset' },
      { symbol: '⊄', meaning: 'Không là tập con', key: 'setNotSubset' },
      { symbol: '⊆', meaning: 'Tập con (có thể bằng nhau)', key: 'setSubsetEqual' },
      { symbol: '∪', meaning: 'Phép hợp', key: 'setUnion' },
      { symbol: '∩', meaning: 'Phép giao', key: 'setIntersection' },
      { symbol: '∖', meaning: 'Hiệu hai tập hợp', key: 'setDifference' },
      { symbol: 'CₑA', meaning: 'Phần bù của A trong E', key: 'setComplementInE' },
    ],
  },
] as const;

function MathKeyboardKeyLabel({ name }: { name: string }) {
  if (name.startsWith('ipa:')) return <span className="font-serif text-base">/{name.slice(4)}/</span>;
  if (KEYBOARD_KEY_LABELS[name]) {
    const isPrompt = Object.prototype.hasOwnProperty.call(KEYBOARD_PROMPT_INSERTIONS, name);
    return (
      <span className={isPrompt ? 'whitespace-normal text-xs leading-tight sm:text-sm' : 'whitespace-nowrap text-xs'}>
        {KEYBOARD_KEY_LABELS[name]}
      </span>
    );
  }
  if (name === 'equationSystem2' || name === 'equationSystem3') {
    const rowCount = name === 'equationSystem2' ? 2 : 3;
    return (
        <svg viewBox="0 0 52 32" className="h-8 w-12" aria-hidden="true">
          <path
            d={rowCount === 2
              ? 'M18 1 C12 1 13 5 13 10 V12 C13 14 10 16 6 16 C10 16 13 18 13 20 V22 C13 27 12 31 18 31'
              : 'M18 1 C12 1 13 5 13 10 V12 C13 14 10 16 6 16 C10 16 13 18 13 20 V22 C13 27 12 31 18 31'}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          {rowCount === 2 ? (
            <>
              <rect x="25" y="3" width="17" height="10" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
              <rect x="25" y="19" width="17" height="10" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
              <text x="33.5" y="11" textAnchor="middle" fontSize="9" fill="currentColor">?</text>
              <text x="33.5" y="27" textAnchor="middle" fontSize="9" fill="currentColor">?</text>
            </>
          ) : (
            <>
              <rect x="25" y="1" width="17" height="8" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
              <rect x="25" y="12" width="17" height="8" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
              <rect x="25" y="23" width="17" height="8" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
              <text x="33.5" y="8" textAnchor="middle" fontSize="8" fill="currentColor">?</text>
              <text x="33.5" y="19" textAnchor="middle" fontSize="8" fill="currentColor">?</text>
              <text x="33.5" y="30" textAnchor="middle" fontSize="8" fill="currentColor">?</text>
            </>
          )}
        </svg>
      );
  }
  if (name === 'intersection') return <span>∩</span>;
  if (name === 'union') return <span>∪</span>;
  if (name === 'elementOf') return <span>∈</span>;
  if (name === 'infinity') return <span>∞</span>;
  if (name === 'factorial') return <span>!</span>;
  if (name === 'hydrogenSubscript') {
    return (
      <span className="relative inline-flex h-7 w-7 items-end justify-center font-serif">
        <span className="mb-0.5">H</span>
        <span className="absolute bottom-0 right-0 text-[8px] leading-none">□</span>
      </span>
    );
  }
  if (name === 'isotope') {
    return (
      <svg viewBox="0 0 32 32" className="h-6 w-6" aria-hidden="true">
        <rect x="3" y="2" width="6" height="6" rx="1" fill="currentColor" />
        <rect x="3" y="23" width="6" height="6" rx="1" fill="currentColor" />
        <rect x="15" y="11" width="13" height="13" rx="1" fill="currentColor" />
      </svg>
    );
  }
  if (name === 'oxidationState') {
    return (
      <span className="relative inline-flex h-7 w-6 items-end justify-center font-serif italic">
        <span className="mb-0.5">x</span>
        <span className="absolute left-1/2 top-0 -translate-x-1/2 text-[8px] not-italic leading-none">□</span>
      </span>
    );
  }
  if (name === 'periodicTable') {
    return (
      <span className="grid grid-cols-2 gap-0.5 text-[8px] font-bold leading-none">
        <span>H</span><span>C</span><span>O</span><span>Na</span>
      </span>
    );
  }
  if (name === 'physicsFormulas') return <span className="text-[9px] leading-tight">Công thức<br />Lý</span>;
  if (name === 'reactionArrow') return <span>→</span>;
  if (name === 'biologyBiochemistry') return <span className="whitespace-nowrap text-xs font-semibold">Hóa sinh</span>;
  if (name === 'biologyNucleotidePopup') return <span className="whitespace-nowrap text-xs font-semibold">Nuclêôtit  & ARN</span>;
  if (name === 'biologyInheritancePopup') return <span className="whitespace-nowrap text-xs font-semibold">Lai / NST</span>;
  if (name === 'pythonPopup') return <span className="text-[9px] font-semibold">Python</span>;
  if (name === 'sqlPopup') return <span className="text-[9px] font-semibold">SQL</span>;
  if (name === 'htmlCssPopup') return <span className="text-[8px] font-semibold">HTML/CSS</span>;
  if (name === 'codeTab') return <span className="text-xs font-semibold">Tab</span>;
  if (name === 'codeAbc') return <span className="text-xs font-semibold">abc</span>;
  if (name === 'geneLinkage') {
    return (
      <span className="inline-flex h-8 w-8 flex-col items-center justify-center font-serif text-[10px] italic leading-none">
        <span className="underline decoration-1 underline-offset-1">AB</span>
        <span className="my-0.5 h-px w-full bg-current" />
        <span>ab</span>
      </span>
    );
  }
  if (name === 'sexLinkage') return <span className="font-serif italic">X<sup>□</sup>Y</span>;
  if (name === 'strand3to5') return <span className="whitespace-nowrap text-xs">3′ → 5′</span>;
  if (name === 'strand5to3') return <span className="whitespace-nowrap text-xs">5′ → 3′</span>;
  if (name === 'reactionCondition') {
    return (
      <span className="relative inline-flex h-7 w-7 items-end justify-center">
        <span className="absolute left-1/2 top-0 -translate-x-1/2 text-[8px] leading-none">□</span>
        <span className="text-xl leading-none">→</span>
      </span>
    );
  }
  if (name === 'reversibleReaction') return <span>⇌</span>;
  if (name === 'vaporization') return <span>↑</span>;
  if (name === 'precipitate') return <span>↓</span>;
  if (name === 'enthalpy') return <span className="font-serif italic">ΔH</span>;
  if (name === 'electron') return <span className="font-serif italic">e<sup>−</sup></span>;
  if (name === 'molarConcentration') return <span className="font-serif">[□]</span>;
  if (name === 'physicsVector') {
    return (
      <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden="true">
        <path d="M5 8h21M21 4l5 4-5 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <text x="15" y="27" textAnchor="middle" fontSize="11" fill="currentColor">?</text>
      </svg>
    );
  }
  if (name === 'physicsSummation') return <span>∑</span>;
  if (name === 'lambda') return <span className="font-serif italic">λ</span>;
  if (name === 'omega') return <span className="font-serif italic">ω</span>;
  if (name === 'Omega') return <span className="font-serif">Ω</span>;
  if (name === 'mu') return <span className="font-serif italic">μ</span>;
  if (name === 'Phi') return <span className="font-serif">Φ</span>;
  if (name === 'varepsilon') return <span className="font-serif italic">ε</span>;
  if (name === 'angstrom') return <span className="font-serif">Å</span>;
  if (name === 'summation') {
    return (
      <svg viewBox="0 0 40 40" className="h-9 w-9" aria-hidden="true">
        <rect x="14" y="0.5" width="12" height="8" rx="1" fill="none" stroke="currentColor" strokeWidth="1" />
        <text x="20" y="7" textAnchor="middle" fontSize="8" fill="currentColor">?</text>
        <text x="20" y="30" textAnchor="middle" fontSize="27" fill="currentColor">∑</text>
        <rect x="14" y="31.5" width="12" height="8" rx="1" fill="none" stroke="currentColor" strokeWidth="1" />
        <text x="20" y="38" textAnchor="middle" fontSize="8" fill="currentColor">?</text>
      </svg>
    );
  }
  if (name === 'integral') return <span>∫</span>;
  if (name === 'definiteIntegral') {
    return (
      <span className="relative inline-flex h-6 w-6 items-center justify-center">
        <span className="text-base leading-none">∫</span>
        <span className="absolute right-0 top-0 text-[9px] leading-none">?</span>
        <span className="absolute right-0 bottom-0 text-[9px] leading-none">?</span>
      </span>
    );
  }
  if (name === 'degrees') return <span>°</span>;
  if (name === 'theta') return <span>θ</span>;
  if (name === 'delta') return <span>Δ</span>;
  if (name === 'pi') return <span>π</span>;
  if (name === 'functionFx') return <span className="font-serif italic">f(x)</span>;
  if (name === 'logBase') return <span>log<sub>□</sub></span>;
  if (name === 'xSubscript') return <span className="font-serif italic">x<sub>□</sub></span>;
  if (name === 'scientificNotation') return <span>×10<sup>□</sup></span>;
  if (name === 'derivative') return <span className="font-serif italic">y′</span>;
  if (name === 'trigFunctions') return <span className="text-[10px] font-semibold">sin/cos…</span>;
  if (name === 'limit') {
    return (
      <span className="inline-flex font-serif italic">
        <span className="relative inline-block h-6 w-6">
          <span className="absolute left-0 top-0 text-xs leading-4">lim</span>
          <span className="absolute bottom-0.5 left-0.5 whitespace-nowrap text-[7px] not-italic leading-none">x→?</span>
        </span>
      </span>
    );
  }
  if (name === 'arrangement') return <span className="font-serif italic">A<sub>n</sub><sup>k</sup></span>;
  if (name === 'combination') return <span className="font-serif italic">C<sub>n</sub><sup>k</sup></span>;
  if (name === 'permutation') return <span className="font-serif italic">P<sub>n</sub></span>;
  if (name === 'probability') return <span className="font-serif italic">P(A)</span>;
  if (name === 'complement') return <span className="font-serif italic">A̅</span>;
  if (name === 'mean') return <span className="font-serif italic">x̄</span>;
  if (name === 'median') return <span className="font-serif italic">M<sub>e</sub></span>;
  if (name === 'mode') return <span className="font-serif italic">M<sub>o</sub></span>;
  if (name === 'variance') return <span className="font-serif italic">σ²</span>;
  if (name === 'sigma') return <span className="font-serif italic">σ</span>;
  if (name === 'sequenceDelimiter') return <span className="font-serif">;</span>;
  if (name === 'ellipsis') return <span>…</span>;
  if (name === 'vectorTwoPoints' || name === 'vectorOnePoint') {
    const text = name === 'vectorTwoPoints' ? 'AB' : 'a';
    const x1 = name === 'vectorTwoPoints' ? 5 : 12;
    const x2 = name === 'vectorTwoPoints' ? 35 : 28;
    return (
      <svg viewBox="0 0 40 32" className="h-7 w-10" aria-hidden="true">
        <path d={`M${x1} 7 H${x2 - 4} M${x2 - 8} 3 L${x2 - 4} 7 L${x2 - 8} 11`} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <text x="20" y="27" textAnchor="middle" fontFamily="Georgia, serif" fontSize="15" fontStyle="italic" fill="currentColor">{text}</text>
      </svg>
    );
  }
  if (name === 'coordinates3d') return <span className="text-xs">(...;...;...)</span>;
  if (name === 'coordinateSeparator') return <span className="font-serif">;</span>;
  if (name === 'perpendicular') return <span>⟂</span>;
  if (name === 'parallel') return <span>∥</span>;
  if (name === 'subset') return <span>⊂</span>;
  if (name === 'angle') return <span className="font-serif italic">∠ABC</span>;
  if (name === 'triangle') return <span>△</span>;
  if (name === 'similar') return <span>∼</span>;
  if (name === 'congruent') return <span>≡</span>;
  if (name === 'arcSegment') {
    return (
      <svg viewBox="0 0 40 32" className="h-7 w-10" aria-hidden="true">
        <path d="M7 12 Q20 1 33 12" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        <text x="20" y="27" textAnchor="middle" fontFamily="Georgia, serif" fontSize="15" fontStyle="italic" fill="currentColor">AB</text>
      </svg>
    );
  }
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

function BiologyKeyboardPopup({
  popup,
  onInsert,
  onClose,
}: {
  popup: BiologyPopupType;
  onInsert: (key: string) => void;
  onClose: () => void;
}) {
  const headings: Record<BiologyPopupType, string> = {
    biochemistry: 'Bảng chọn hóa sinh',
    nucleotides: 'Nuclêôtit  & ARN',
    inheritance: 'Ký hiệu di truyền và tế bào',
  };
  const renderChoices = (
    items: readonly { label: string; key: string }[],
    columns = 'grid-cols-4',
  ) => (
    <div className={`grid ${columns} gap-1.5`}>
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => onInsert(item.key)}
          className="min-h-10 rounded-lg border border-blue-200 bg-white px-2 py-1 text-sm font-medium text-slate-800 transition hover:border-blue-400 hover:bg-blue-50"
        >
          {item.label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="fixed left-3 right-3 top-1/2 z-50 h-fit max-h-[min(24rem,calc(100dvh-2rem))] -translate-y-1/2 overflow-y-auto rounded-2xl border border-blue-200 bg-blue-100 p-2.5 shadow-xl shadow-slate-900/10 sm:left-1/2 sm:right-auto sm:w-[56rem] sm:max-w-[calc(100vw-2rem)] sm:-translate-x-1/2 sm:p-3">
      <div className="mb-2 flex shrink-0 items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-800">{headings[popup]}</h3>
        <button
          type="button"
          onPointerDown={(event) => event.preventDefault()}
          onClick={onClose}
          aria-label="Đóng bảng chọn sinh học"
          className="rounded-lg p-1.5 text-slate-600 transition hover:bg-white hover:text-slate-900"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {popup === 'biochemistry'  && (
        <div className="space-y-3">
          {BIOCHEMISTRY_POPUP_GROUPS.map((group) => (
            <section key={group.label}>
              <h4 className="mb-1.5 text-xs font-semibold text-slate-600">{group.label}</h4>
              {renderChoices(group.items)}
            </section>
          ))}
        </div>
      )}
      {popup === 'nucleotides'  && (
        <div className="space-y-2">
          {BIOLOGY_NUCLEOTIDE_GROUPS.map((group) => (
            <section key={group.label}>
              <h4 className="mb-1 text-xs font-semibold text-slate-600">{group.label}</h4>
              {renderChoices(group.items, group.label === 'Nuclêôtit đơn' ? 'grid-cols-5' : 'grid-cols-4')}
            </section>
          ))}
        </div>
      )}
      {popup === 'inheritance'  && renderChoices(BIOLOGY_INHERITANCE_ITEMS, 'grid-cols-4')}
    </div>
  );
}

function ComputerScienceKeyboardPopup({
  popup,
  onInsert,
  onClose,
}: {
  popup: ComputerSciencePopupType;
  onInsert: (text: string) => void;
  onClose: () => void;
}) {
  const content = COMPUTER_SCIENCE_POPUPS[popup];

  return (
    <div className="fixed left-3 right-3 top-1/2 z-50 h-fit max-h-[min(24rem,calc(100dvh-2rem))] -translate-y-1/2 overflow-y-auto rounded-2xl border border-blue-200 bg-blue-100 p-2.5 shadow-xl shadow-slate-900/10 sm:left-1/2 sm:right-auto sm:w-[min(56rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:p-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-800">{content.title}</h3>
        <button
          type="button"
          onPointerDown={(event) => event.preventDefault()}
          onClick={onClose}
          aria-label="Đóng bảng từ khóa Tin học"
          className="rounded-lg p-1.5 text-slate-600 transition hover:bg-white hover:text-slate-900"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 sm:gap-2">
        {content.items.map((item) => (
          <button
            key={item}
            type="button"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => onInsert(item)}
            className="min-h-10 rounded-lg border border-blue-200 bg-white px-2 py-1 text-left font-mono text-sm text-slate-800 transition hover:border-blue-400 hover:bg-blue-50"
          >
            <code className="whitespace-pre-wrap break-all">{item}</code>
          </button>
        ))}
      </div>
    </div>
  );
}

function EnglishKeyboardPopup({
  popup,
  onInsert,
  onClose,
}: {
  popup: EnglishPopupType;
  onInsert: (formula: string) => void;
  onClose: () => void;
}) {
  const content = ENGLISH_POPUPS[popup];

  return (
    <div role="dialog" aria-label={content.title} className="fixed left-3 right-3 top-1/2 z-50 h-fit max-h-[min(28rem,calc(100dvh-2rem))] -translate-y-1/2 overflow-y-auto rounded-2xl border border-blue-200 bg-blue-100 p-2.5 shadow-xl shadow-slate-900/10 sm:left-1/2 sm:right-auto sm:w-[min(48rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:p-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-800">{content.title}</h3>
        <button
          type="button"
          onPointerDown={(event) => event.preventDefault()}
          onClick={onClose}
          aria-label={`Đóng bảng ${content.title}`}
          className="rounded-lg p-1.5 text-slate-600 transition hover:bg-white hover:text-slate-900"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {content.items.map(([label, formula]) => (
          <button
            key={label}
            type="button"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => onInsert(formula)}
            aria-label={`Chèn ${label}: ${formula}`}
            className="flex min-h-11 min-w-0 flex-col items-start justify-center rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-left transition hover:border-blue-400 hover:bg-blue-50"
          >
            <span className="text-[10px] font-semibold text-slate-500">{label}</span>
            <code className="max-w-full whitespace-pre-wrap break-words text-xs text-slate-800">{formula}</code>
          </button>
        ))}
      </div>
    </div>
  );
}

function HumanitiesKeyboardPopup({
  popup,
  onInsert,
  onClose,
}: {
  popup: HumanitiesPopupType;
  onInsert: (text: string) => void;
  onClose: () => void;
}) {
  const content = HUMANITIES_POPUPS[popup];

  return (
    <div role="dialog" aria-label={content.title} className="fixed left-3 right-3 top-1/2 z-50 h-fit max-h-[min(24rem,calc(100dvh-2rem))] -translate-y-1/2 overflow-y-auto rounded-2xl border border-blue-200 bg-blue-100 p-2.5 shadow-xl shadow-slate-900/10 sm:left-1/2 sm:right-auto sm:w-[min(42rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:p-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-800">{content.title}</h3>
        <button
          type="button"
          onPointerDown={(event) => event.preventDefault()}
          onClick={onClose}
          aria-label={`Đóng bảng ${content.title}`}
          className="rounded-lg p-1.5 text-slate-600 transition hover:bg-white hover:text-slate-900"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {content.items.map((item) => (
          <button
            key={item}
            type="button"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => onInsert(item)}
            className="min-h-10 rounded-lg border border-blue-200 bg-white px-2 py-1 text-sm font-medium text-slate-800 transition hover:border-blue-400 hover:bg-blue-50"
          >
            {item}
          </button>
        ))}
      </div>
    </div>
  );
}

export function MathKeyboardPanel({
  onKeyPress,
  chatTopic,
  allowTopicChange = false,
  onTopicChange,
}: {
  onKeyPress: (key: string) => void;
  chatTopic: ChatTopic | '';
  allowTopicChange?: boolean;
  onTopicChange?: (topic: ChatTopic | '') => void;
}) {
  const [activeGroup, setActiveGroup] = useState(() => getMathKeyboardGroupForTopic(chatTopic));
  const [openPopup, setOpenPopup] = useState<MathKeyboardPopup | null>(null);
  const [activePhysicsGrade, setActivePhysicsGrade] = useState(0);
  const [hoveredIpa, setHoveredIpa] = useState<string | null>(null);
  const [activeSymbolTab, setActiveSymbolTab] = useState<'greek' | 'setsLogic'>('greek');
  const group = MATH_KEYBOARD_GROUPS[activeGroup];
  const physicsFormulaGroup = PHYSICS_FORMULA_GROUPS[activePhysicsGrade];
  const isEnglishKeyboard = chatTopic === 'Tiếng Anh';
  const isHistoryKeyboard = chatTopic === 'Lịch sử';
  const isLiteratureKeyboard = chatTopic === 'Ngữ văn';
  const isHumanitiesKeyboard = isHistoryKeyboard || isLiteratureKeyboard;

  useEffect(() => {
    setActiveGroup(getMathKeyboardGroupForTopic(chatTopic));
    setOpenPopup(null);
    setHoveredIpa(null);
  }, [chatTopic]);

  const togglePopup = (popup: Exclude<typeof openPopup, null>) => {
    if (popup === 'greek') setActiveSymbolTab('greek');
    setOpenPopup((current) => current === popup ? null : popup);
  };

  return (
    <section aria-label="Bàn phím môn học" className="relative mt-3 w-full min-w-0 max-w-full rounded-2xl border border-blue-100 bg-blue-50/70 p-2.5 sm:p-3">
      {allowTopicChange  && onTopicChange  && (
        <label className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-600">
          Môn học
          <select
            aria-label="Chọn môn cho bàn phím"
            value={chatTopic}
            onChange={(event) => onTopicChange(toChatTopic(event.target.value))}
            className="h-8 min-w-32 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-700"
          >
            <option value="">Chọn môn</option>
            {CHAT_TOPIC_OPTIONS.map((topic) => <option key={topic} value={topic}>{topic}</option>)}
          </select>
        </label>
      )}
      {chatTopic === 'Tin học'  && (
        <div className="mb-2 rounded-lg border-b border-slate-100 pb-2">
          <CodeLanguageToolbar onInsert={(language) => onKeyPress(`insertCode:${language}`)} />
        </div>
      )}
      <div className={`max-h-[50dvh] overflow-auto ${isEnglishKeyboard ? 'pt-8' : ''}`}>
        {chatTopic === 'Toán'  && (
          <div role="tablist" aria-label="Nhóm môn học" className="mb-2 grid grid-cols-2 border-b border-blue-100 sm:grid-cols-4">
            {MATH_KEYBOARD_GROUPS.slice(0, 4).map((item, index) => (
              <button
                key={item.label}
                type="button"
                role="tab"
                aria-selected={activeGroup === index}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => {
                  setActiveGroup(index);
                  setOpenPopup(null);
                }}
                className={`min-h-10 border-b-2 px-3 text-sm font-semibold transition ${activeGroup === index ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:bg-blue-50 hover:text-blue-700'}`}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      <div
        role="tabpanel"
        className={`grid w-full gap-1 ${chatTopic === 'Tin học' || isEnglishKeyboard || isHumanitiesKeyboard ? 'min-w-[720px] grid-cols-12' : 'min-w-0 grid-cols-6 sm:grid-cols-8 lg:grid-cols-12'}`}
      >
        {group.keys.map((key, index) => {
          const isIpaKey = isEnglishKeyboard  && key.startsWith('ipa:');
          const ipaSymbol = isIpaKey ? key.slice(4) : '';
          const ipaExample = ENGLISH_IPA_EXAMPLES[ipaSymbol];
          const popup = getKeyboardPopupForKey(key);
          const isPromptKey = Object.prototype.hasOwnProperty.call(KEYBOARD_PROMPT_INSERTIONS, key);
          const keySpan = isEnglishKeyboard || isHumanitiesKeyboard
            ? isPromptKey || key === 'space' ? 'col-span-3' : ''
            : key === 'space'  && chatTopic !== 'Tin học' ? 'col-span-2' : '';
          const isEnglishPrimaryKey = isEnglishKeyboard
             && ['englishPopupTenses', '<', '>', '⌫', '↵'].includes(key);
          const isHumanitiesPrimaryKey = isHumanitiesKeyboard
             && [
              'historyPopupPeriods', 'literaturePopupFigures', '<', '>', '⌫', '↵',
            ].includes(key);
          const isBlueKey = ['⌫', '↵', 'greek', 'codeAbc'].includes(key)
            || (!isHistoryKeyboard  && ['←', '→'].includes(key))
            || isEnglishPrimaryKey
            || isHumanitiesPrimaryKey;

          return (
            <div
              key={`${group.label}-${key}-${index}`}
              className={`relative min-w-0 ${keySpan}`}
              onMouseEnter={() => { if (ipaExample) setHoveredIpa(ipaSymbol); }}
              onMouseLeave={() => { if (ipaExample) setHoveredIpa(null); }}
            >
              <button
                type="button"
                onPointerDown={(event) => event.preventDefault()}
                onContextMenu={(event) => {
                  if (!ipaExample) return;
                  event.preventDefault();
                  speakEnglishExample(ipaExample);
                }}
                onClick={() => {
                  if (popup) {
                    togglePopup(popup);
                    return;
                  }
                  const prompt = KEYBOARD_PROMPT_INSERTIONS[key];
                  if (prompt) {
                    onKeyPress(prompt);
                    return;
                  }
                  onKeyPress(HUMANITIES_KEY_INSERTIONS[key] ?? (isIpaKey ? ipaSymbol : key));
                }}
                aria-label={isIpaKey
                  ? `Chèn âm /${ipaSymbol}/, ví dụ ${ipaExample?.examples.join(', ')}`
                  : key === 'greek'
                    ? 'Bảng ký hiệu'
                    : KEYBOARD_KEY_LABELS[key] ?? MATH_KEY_ARIA_LABELS[key] ?? key}
                aria-haspopup={popup ? 'dialog' : undefined}
                aria-expanded={popup ? openPopup === popup : undefined}
                className={`inline-flex h-10 w-full min-w-0 items-center justify-center rounded-md border border-slate-200 border-b-[3px] px-1 text-base font-semibold text-slate-800 transition hover:border-blue-300 hover:text-blue-800 active:translate-y-px active:border-b-2 sm:h-11 sm:px-2 ${isBlueKey ? 'border-blue-600 border-b-blue-800 bg-blue-600 text-white hover:border-blue-700 hover:bg-blue-700 hover:text-white' : `border-slate-200 border-b-blue-600 bg-white ${key === 'N' ? 'hover:bg-white' : 'hover:bg-blue-50'}`}`}
              >
                <MathKeyboardKeyLabel name={key} />
              </button>
              {ipaExample  && hoveredIpa === ipaSymbol  && (
                <div
                  role="tooltip"
                  className="absolute bottom-full left-1/2 z-50 mb-1 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-lg bg-slate-900 px-2 py-1 text-xs font-medium text-white shadow-lg"
                >
                  <span>{ipaExample.examples.join(', ')}</span>
                  <button
                    type="button"
                    aria-label={`Phát âm ${ipaExample.examples.join(', ')}`}
                    title={`Phát âm ${ipaExample.examples.join(', ')}`}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => speakEnglishExample(ipaExample)}
                    className="rounded p-0.5 text-blue-200 transition hover:bg-white/10 hover:text-white"
                  >
                    <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <span
                    aria-hidden="true"
                    className="absolute left-1/2 top-full -translate-x-1/2 border-x-[5px] border-t-[5px] border-x-transparent border-t-slate-900"
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
      </div>
      {openPopup === 'greek'  && (
        <div role="dialog" aria-label="Bảng ký hiệu toán học" className="fixed left-3 right-3 top-1/2 z-50 h-fit max-h-[min(80dvh,calc(100dvh-2rem))] -translate-y-1/2 overflow-hidden rounded-2xl border border-blue-200 bg-blue-100 p-2.5 shadow-xl shadow-slate-900/10 sm:left-1/2 sm:right-auto sm:w-[min(56rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:p-3">
          <div className="mb-2 flex shrink-0 items-center justify-between">
            <h3 className="text-base font-semibold text-slate-800">Bảng ký hiệu</h3>
            <button type="button" onPointerDown={(event) => event.preventDefault()} onClick={() => setOpenPopup(null)} aria-label="Đóng bảng ký hiệu" className="rounded-lg p-1.5 text-slate-600 transition hover:bg-white hover:text-slate-900">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          {chatTopic === 'Toán'  && (
            <div role="tablist" aria-label="Nhóm ký hiệu" className="mb-2 flex border-b border-blue-200">
              <button
                type="button"
                role="tab"
                aria-selected={activeSymbolTab === 'greek'}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => setActiveSymbolTab('greek')}
                className={`min-h-9 border-b-2 px-3 text-sm font-semibold ${activeSymbolTab === 'greek' ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-blue-700'}`}
              >
                Hy Lạp
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeSymbolTab === 'setsLogic'}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => setActiveSymbolTab('setsLogic')}
                className={`min-h-9 border-b-2 px-3 text-sm font-semibold ${activeSymbolTab === 'setsLogic' ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-blue-700'}`}
              >
                Tập hợp số  & Logic
              </button>
            </div>
          )}
          {activeSymbolTab === 'greek'  && (
            <div className="grid max-h-[min(22rem,calc(80dvh-5rem))] grid-cols-6 content-start gap-1.5 overflow-y-auto">
              {GREEK_LETTERS.map((letter) => (
                <button
                  key={letter}
                  type="button"
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onKeyPress(letter);
                    setOpenPopup(null);
                  }}
                  aria-label={letter}
                  className="flex h-10 items-center justify-center rounded-lg border-b-2 border-blue-600 bg-slate-100 text-lg font-semibold text-slate-800 transition hover:bg-white"
                >
                  {letter}
                </button>
              ))}
            </div>
          )}
          {activeSymbolTab === 'setsLogic'  && chatTopic === 'Toán'  && (
            <div className="max-h-[min(60dvh,calc(100dvh-8rem))] space-y-3 overflow-y-auto">
              {MATH_SET_SYMBOL_SECTIONS.map((section) => (
                <section key={section.title}>
                  <h4 className="mb-1.5 text-sm font-semibold text-slate-700">{section.title}</h4>
                  <div className="grid grid-cols-[3.25rem_minmax(0,1fr)] gap-x-2">
                    <span className="px-1 py-1 text-[10px] font-semibold uppercase text-slate-500">Ký hiệu</span>
                    <span className="px-1 py-1 text-[10px] font-semibold uppercase text-slate-500">Ý nghĩa</span>
                    {section.items.map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        onPointerDown={(event) => event.preventDefault()}
                        onClick={() => {
                          onKeyPress(item.key);
                          setOpenPopup(null);
                        }}
                        aria-label={`Chèn ${item.symbol}: ${item.meaning}`}
                        className="col-span-2 grid min-h-11 grid-cols-[3.25rem_minmax(0,1fr)] items-center gap-x-2 rounded-lg border-b border-blue-200 px-1 text-left transition hover:bg-white"
                      >
                        <span className="font-serif text-lg font-semibold text-slate-800">{item.symbol}</span>
                        <span className="min-w-0 text-xs text-slate-600">{item.meaning}</span>
                      </button>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}
      {openPopup === 'trig'  && (
        <div className="fixed left-3 right-3 top-1/2 z-50 h-fit max-h-[min(22rem,calc(100dvh-2rem))] -translate-y-1/2 overflow-y-auto rounded-2xl border border-blue-200 bg-blue-100 p-2.5 shadow-xl shadow-slate-900/10 sm:left-auto sm:right-6 sm:w-[min(30rem,calc(100vw-3rem))] sm:p-3">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-800">Hàm lượng giác</h3>
            <button type="button" onPointerDown={(event) => event.preventDefault()} onClick={() => setOpenPopup(null)} aria-label="Đóng bảng hàm lượng giác" className="rounded-lg p-1.5 text-slate-600 transition hover:bg-white hover:text-slate-900">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-x-2">
            {['Hàm cơ bản', 'Hàm ngược', 'Hàm lũy thừa'].map((heading) => (
              <div key={heading} className="border-b border-blue-200 px-2 py-2 text-xs font-semibold text-slate-600">{heading}</div>
            ))}
            {([
              ['sin', 'arcsin', 'sinPower'],
              ['cos', 'arccos', 'cosPower'],
              ['tan', 'arctan', 'tanPower'],
              ['cot', 'arccot', 'cotPower'],
            ] as const).flatMap((row) => row.map((key) => (
              <button
                key={key}
                type="button"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => {
                  onKeyPress(key);
                  setOpenPopup(null);
                }}
                aria-label={`Chèn ${key.replace('Power', ' lũy thừa')}`}
                className="min-h-10 border-b border-blue-100 px-2 py-2 text-left font-serif text-sm text-slate-800 transition hover:bg-white"
              >
                {key === 'sinPower' ? <>sin<sup>n</sup></>
                  : key === 'cosPower' ? <>cos<sup>n</sup></>
                    : key === 'tanPower' ? <>tan<sup>n</sup></>
                      : key === 'cotPower' ? <>cot<sup>n</sup></>
                        : key}
              </button>
            )))}
          </div>
        </div>
      )}
      {openPopup === 'periodicTable'  && (
        <div className="fixed left-3 right-3 top-1/2 z-50 h-fit max-h-[min(24rem,calc(100dvh-2rem))] -translate-y-1/2 overflow-y-auto rounded-2xl border border-blue-200 bg-blue-100 p-2.5 shadow-xl shadow-slate-900/10 sm:left-auto sm:right-6 sm:w-[min(42rem,calc(100vw-3rem))] sm:p-3">
          <div className="mb-2 flex shrink-0 items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-800">Bảng tuần hoàn</h3>
            <button type="button" onPointerDown={(event) => event.preventDefault()} onClick={() => setOpenPopup(null)} aria-label="Đóng bảng tuần hoàn" className="rounded-lg p-1.5 text-slate-600 transition hover:bg-white hover:text-slate-900">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="grid grid-cols-4 content-start gap-1.5 sm:grid-cols-6">
            {CHEMICAL_ELEMENTS.map((element) => (
              <button
                key={element.symbol}
                type="button"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => {
                  onKeyPress(`element:${element.symbol}`);
                  setOpenPopup(null);
                }}
                aria-label={`${element.symbol}, số hiệu nguyên tử ${element.atomicNumber}, nguyên tử khối ${element.atomicMass}`}
                title={`${element.symbol}: ${element.atomicNumber}; ${element.atomicMass}`}
                className="flex h-[54px] min-w-0 flex-col items-center justify-center rounded-lg border border-blue-200 bg-white px-1 text-slate-800 transition hover:border-blue-400 hover:bg-blue-50"
              >
                <span className="w-full text-left text-[8px] leading-none text-slate-500">{element.atomicNumber}</span>
                <span className="text-sm font-bold leading-tight">{element.symbol}</span>
                <span className="text-[8px] leading-none text-slate-500">{element.atomicMass}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {openPopup === 'physicsFormulas'  && (
        <div className="fixed left-3 right-3 top-1/2 z-50 h-fit max-h-[min(25rem,calc(100dvh-2rem))] -translate-y-1/2 overflow-y-auto rounded-2xl border border-blue-200 bg-blue-100 p-2.5 shadow-xl shadow-slate-900/10 sm:left-auto sm:right-6 sm:w-[min(42rem,calc(100vw-3rem))] sm:p-3">
          <div className="mb-2 flex shrink-0 items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-800">Công thức Vật lý</h3>
            <button type="button" onPointerDown={(event) => event.preventDefault()} onClick={() => setOpenPopup(null)} aria-label="Đóng bảng công thức vật lý" className="rounded-lg p-1.5 text-slate-600 transition hover:bg-white hover:text-slate-900">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div role="tablist" aria-label="Lớp công thức vật lý" className="mb-2 grid shrink-0 grid-cols-3 border-b border-blue-200">
            {PHYSICS_FORMULA_GROUPS.map((item, index) => (
              <button
                key={item.label}
                type="button"
                role="tab"
                aria-selected={activePhysicsGrade === index}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => setActivePhysicsGrade(index)}
                className={`min-h-9 border-b-2 px-2 text-xs font-semibold transition ${activePhysicsGrade === index ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:bg-blue-50 hover:text-blue-700'}`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div role="tabpanel" className="grid grid-cols-1 content-start gap-1.5 sm:grid-cols-2">
            {physicsFormulaGroup.formulas.map((formula) => (
              <button
                key={`${formula.name}-${formula.latex}`}
                type="button"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => {
                  onKeyPress(formula.latex);
                  setOpenPopup(null);
                }}
                aria-label={`Chèn công thức: ${formula.name}`}
                className="flex min-h-12 min-w-0 flex-col items-start justify-center rounded-lg border border-blue-200 bg-white px-2 py-1 text-left transition hover:border-blue-400 hover:bg-blue-50"
              >
                <span className="text-[10px] leading-tight text-slate-500">{formula.name}</span>
                <span className="max-w-full truncate font-serif text-sm text-slate-800">{formula.display}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {isBiologyPopup(openPopup)  && (
        <BiologyKeyboardPopup
          popup={openPopup}
          onInsert={(key) => {
            onKeyPress(key);
            setOpenPopup(null);
          }}
          onClose={() => setOpenPopup(null)}
        />
      )}
      {isComputerSciencePopup(openPopup)  && (
        <ComputerScienceKeyboardPopup
          popup={openPopup}
          onInsert={(text) => {
            onKeyPress(text);
            setOpenPopup(null);
          }}
          onClose={() => setOpenPopup(null)}
        />
      )}
      {isEnglishPopup(openPopup)  && (
        <EnglishKeyboardPopup
          popup={openPopup}
          onInsert={(formula) => {
            onKeyPress(formula);
            setOpenPopup(null);
          }}
          onClose={() => setOpenPopup(null)}
        />
      )}
      {isHumanitiesPopup(openPopup)  && (
        <HumanitiesKeyboardPopup
          popup={openPopup}
          onInsert={(text) => {
            onKeyPress(text);
            setOpenPopup(null);
          }}
          onClose={() => setOpenPopup(null)}
        />
      )}
    </section>
  );
}

