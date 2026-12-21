import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  Highlighter,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  LoaderCircle,
  Redo2,
  Save,
  Sigma,
  Strikethrough,
  Table2,
  Underline as UnderlineIcon,
  Undo2,
  WandSparkles,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import type { Editor } from '@tiptap/react';
import { MarkdownManager } from '@tiptap/markdown';
import { Slice } from '@tiptap/pm/model';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import {
  runLessonDocumentAssistant,
  runLessonDocumentAssistantOnNodes,
} from '@/utils/lessonDocumentAssistant';
import {
  createLessonSelectionAssistantRequest,
  createLessonSelectionAssistantTransaction,
} from '@/utils/lessonSelectionAssistant';
import {
  assistantHoverExtension,
  clearAssistantHoverTargets,
  getAssistantHoverTargets,
  type AssistantHoverTargetRef,
  updateAssistantHoverDecorations,
} from '@/utils/lessonEditorHover';
import {
  isLessonEditorDocument,
  isLikelyLessonMathText,
  isLikelyLessonTitle,
  normalizeLessonEditorMath,
  normalizeLessonEditorMathContent,
  type LessonEditorDocument,
} from '@/types/lessonEditor';
import type { LearningResourceRightsInput } from '@/api/schoolApi';
import { ProvenancePanel } from '@/components/ProvenancePanel';
import type { TeacherLessonDraftContentVersion } from '@/api/schoolApi';
import { lessonEditorExtensions } from './LessonEditorExtensions';
import './LessonEditorContent.css';

const lessonMarkdownManager = new MarkdownManager({ extensions: lessonEditorExtensions });

type SaveState = 'idle' | 'unsaved' | 'saving' | 'saved' | 'local' | 'error';
type EditorDialog = 'link' | 'formula' | null;
type LocalSaveState = 'idle' | 'saving' | 'saved' | 'error';

function ToolbarButton({
  label,
  active = false,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={`lesson-editor-tool ${active ? 'is-active' : ''}`}
    >
      {children}
    </button>
  );
}

function toolGroupClass() {
  return 'flex shrink-0 items-center gap-1 border-r border-slate-200 pr-2 last:border-r-0 last:pr-0';
}

function currentBlock(editor: Editor) {
  if (editor.isActive('heading')) return 'heading';
  return 'paragraph';
}

function compactMathContext(context: string, targetText: string) {
  const normalized = context.replace(/\s+/g, ' ').trim();
  const target = targetText.trim();
  if (!normalized || normalized === target) return undefined;
  const targetIndex = normalized.indexOf(target);
  const start = targetIndex < 0 ? 0 : Math.max(0, targetIndex - 48);
  const end = Math.min(normalized.length, start + 120);
  return `${start > 0 ? '…' : ''}${normalized.slice(start, end)}${end < normalized.length ? '…' : ''}`;
}

function assistantBlockElementAtTarget(editorRoot: HTMLElement, target: EventTarget | null) {
  if (!(target instanceof Element)) return null;
  const blockElement = target.closest('p, h1, h2, h3');
  return blockElement instanceof HTMLElement && editorRoot.contains(blockElement)
    ? blockElement
    : null;
}

function assistantBlockAtPosition(view: EditorView, position: number) {
  const resolvedPosition = view.state.doc.resolve(position);
  for (let depth = resolvedPosition.depth; depth > 0; depth -= 1) {
    const node = resolvedPosition.node(depth);
    if (node.isTextblock) {
      return {
        pos: resolvedPosition.before(depth),
        nodeSize: node.nodeSize,
      };
    }
  }
  const node = view.state.doc.nodeAt(position);
  return node?.isTextblock ? { pos: position, nodeSize: node.nodeSize } : null;
}

function assistantBlockAtElement(
  view: EditorView,
  blockElement: HTMLElement,
  coordinates?: { left: number; top: number },
) {
  if (coordinates) {
    const position = view.posAtCoords(coordinates)?.pos;
    if (position !== undefined) {
      const block = assistantBlockAtPosition(view, position);
      if (block) return block;
    }
  }
  const position = view.posAtDOM(blockElement, 0);
  return assistantBlockAtPosition(view, position)
    ?? assistantBlockAtPosition(view, view.posAtDOM(blockElement, blockElement.childNodes.length));
}

function rememberAssistantHoverTarget(
  viewOrEditor: EditorView | Editor,
  target: EventTarget | null,
  hoveredTargetRef: { current: AssistantHoverTargetRef },
  coordinates?: { left: number; top: number },
) {
  const view = 'view' in viewOrEditor ? viewOrEditor.view : viewOrEditor;
  const blockElement = assistantBlockElementAtTarget(view.dom, target);
  if (!blockElement) return;
  const block = assistantBlockAtElement(view, blockElement, coordinates);
  if (!block) return;
  let hoveredTargets = getAssistantHoverTargets(hoveredTargetRef);
  let changed = false;
  if (hoveredTargets.some((hoveredBlock) => hoveredBlock.doc !== view.state.doc)) {
    clearAssistantHoverTargets(hoveredTargetRef);
    hoveredTargets = getAssistantHoverTargets(hoveredTargetRef);
    changed = true;
  }
  if (!hoveredTargets.some((hoveredBlock) =>
    hoveredBlock.pos === block.pos && hoveredBlock.nodeSize === block.nodeSize)) {
    hoveredTargets.push({
      ...block,
      doc: view.state.doc,
    });
    changed = true;
  }
  if (changed) updateAssistantHoverDecorations(view, hoveredTargets);
}

function clearAssistantHoverHighlights(
  view: EditorView,
  hoveredTargetRef: { current: AssistantHoverTargetRef },
) {
  clearAssistantHoverTargets(hoveredTargetRef);
  updateAssistantHoverDecorations(view, []);
}

export function LessonEditor({
  title,
  initialMarkdown,
  document,
  saveState,
  localSaveState,
  saveError,
  onTitleChange,
  onDocumentReady,
  onDocumentChange,
  onSave,
  onClose,
  onUploadImage,
  sourceRights,
  resourceId,
  provenanceDraftId,
  onRestoreDraft,
}: {
  title: string;
  initialMarkdown: string;
  document: LessonEditorDocument | null;
  saveState: SaveState;
  localSaveState?: LocalSaveState;
  saveError: string;
  onTitleChange: (title: string) => void;
  onDocumentReady: (document: LessonEditorDocument) => void;
  onDocumentChange: (document: LessonEditorDocument) => void;
  onSave: (document: LessonEditorDocument) => Promise<Record<string, string> | void>;
  onClose: () => void;
  onUploadImage: (file: File, document: LessonEditorDocument) => Promise<string>;
  sourceRights?: LearningResourceRightsInput;
  resourceId?: string;
  provenanceDraftId?: string;
  onRestoreDraft?: (version: TeacherLessonDraftContentVersion) => Promise<void>;
}) {
  const onDocumentReadyRef = useRef(onDocumentReady);
  onDocumentReadyRef.current = onDocumentReady;
  const onDocumentChangeRef = useRef(onDocumentChange);
  onDocumentChangeRef.current = onDocumentChange;
  const onUploadImageRef = useRef(onUploadImage);
  onUploadImageRef.current = onUploadImage;
  const editorRef = useRef<Editor | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [dialog, setDialog] = useState<EditorDialog>(null);
  const [dialogValue, setDialogValue] = useState('');
  const [dialogLabel, setDialogLabel] = useState('');
  const [formulaBlock, setFormulaBlock] = useState(false);
  const [editingFormula, setEditingFormula] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [pendingImageUploads, setPendingImageUploads] = useState(0);
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [assistantFeedback, setAssistantFeedback] = useState<{ message: string; isError: boolean } | null>(null);
  const [hasTextSelection, setHasTextSelection] = useState(false);
  const normalizedDocument = document ? normalizeLessonEditorMath(document) : null;
  const pendingImageUploadsRef = useRef(0);
  const temporaryImageUrlsRef = useRef(new Set<string>());
  const hoveredAssistantBlockRef = useRef<AssistantHoverTargetRef>([]);
  const selectedLatexRangeRef = useRef<{
    from: number;
    to: number;
    doc: ProseMirrorNode;
  } | null>(null);
  const assistantHoverRootRef = useRef<HTMLDivElement | null>(null);
  const assistantHoverListenerRef = useRef<((event: PointerEvent) => void) | null>(null);
  const componentActiveRef = useRef(true);
  const isApplyingSavedImageSourcesRef = useRef(false);

  useEffect(() => {
    const temporaryImageUrls = temporaryImageUrlsRef.current;
    componentActiveRef.current = true;
    return () => {
      componentActiveRef.current = false;
      clearAssistantHoverTargets(hoveredAssistantBlockRef);
      temporaryImageUrls.forEach((url) => URL.revokeObjectURL(url));
      temporaryImageUrls.clear();
    };
  }, []);

  const updateTemporaryImage = (temporarySrc: string, uploadedSrc?: string) => {
    const currentEditor = editorRef.current;
    if (!currentEditor) return;
    const positions: number[] = [];
    currentEditor.state.doc.descendants((node, position) => {
      if (node.type.name === 'image' && node.attrs.src === temporarySrc) positions.push(position);
    });
    if (positions.length === 0) return;

    let transaction = currentEditor.state.tr;
    for (const position of positions.reverse()) {
      const node = transaction.doc.nodeAt(position);
      if (!node || node.type.name !== 'image' || node.attrs.src !== temporarySrc) continue;
      transaction = uploadedSrc
        ? transaction.setNodeMarkup(position, undefined, { ...node.attrs, src: uploadedSrc }, node.marks)
        : transaction.delete(position, position + node.nodeSize);
    }
    if (transaction.docChanged) currentEditor.view.dispatch(transaction);
  };

  const uploadImageWithPreview = (
    file: File,
    insertPreview: (src: string) => boolean,
    pendingUploadStarted = false,
  ) => {
    let pending = pendingUploadStarted;
    const finishPendingUpload = () => {
      if (!pending) return;
      pending = false;
      pendingImageUploadsRef.current = Math.max(0, pendingImageUploadsRef.current - 1);
      if (componentActiveRef.current) setPendingImageUploads(pendingImageUploadsRef.current);
    };
    const currentEditor = editorRef.current;
    if (!currentEditor) {
      finishPendingUpload();
      return;
    }
    const documentBeforePreview = currentEditor.getJSON();
    if (!isLessonEditorDocument(documentBeforePreview)) {
      setUploadError('Nội dung bài giảng chưa sẵn sàng. Vui lòng thử lại.');
      finishPendingUpload();
      return;
    }

    let temporarySrc: string;
    try {
      temporarySrc = URL.createObjectURL(file);
    } catch (error) {
      console.error('Không thể tạo bản xem trước ảnh bài giảng.', error);
      setUploadError('Không thể tạo bản xem trước ảnh trên thiết bị này.');
      finishPendingUpload();
      return;
    }

    try {
      if (!insertPreview(temporarySrc)) {
        URL.revokeObjectURL(temporarySrc);
        finishPendingUpload();
        return;
      }
    } catch (error) {
      URL.revokeObjectURL(temporarySrc);
      console.error('Không thể hiển thị bản xem trước ảnh bài giảng.', error);
      setUploadError('Không thể hiển thị bản xem trước ảnh.');
      finishPendingUpload();
      return;
    }

    temporaryImageUrlsRef.current.add(temporarySrc);
    if (!pending) {
      pending = true;
      pendingImageUploadsRef.current += 1;
      setPendingImageUploads(pendingImageUploadsRef.current);
    }
    setUploadError('');

    void Promise.resolve()
      .then(() => onUploadImageRef.current(file, documentBeforePreview))
      .then((uploadedSrc) => {
        if (componentActiveRef.current) updateTemporaryImage(temporarySrc, uploadedSrc);
      })
      .catch((error: unknown) => {
        if (!componentActiveRef.current) return;
        updateTemporaryImage(temporarySrc);
        console.error('Không thể tải ảnh lên bài giảng.', error);
        setUploadError(error instanceof Error ? error.message : 'Không thể tải ảnh lên.');
      })
      .finally(() => {
        temporaryImageUrlsRef.current.delete(temporarySrc);
        URL.revokeObjectURL(temporarySrc);
        finishPendingUpload();
        if (componentActiveRef.current) {
          if (imageInputRef.current) imageInputRef.current.value = '';
        }
      });
  };

  const editor = useEditor({
    extensions: [...lessonEditorExtensions, assistantHoverExtension],
    content: normalizedDocument ?? initialMarkdown,
    contentType: normalizedDocument ? 'json' : 'markdown',
    onCreate: ({ editor: currentEditor }) => {
      editorRef.current = currentEditor;
      const currentDocument = currentEditor.getJSON();
      if (!isLessonEditorDocument(currentDocument)) return;
      const normalized = normalizeLessonEditorMath(currentDocument);
      if (JSON.stringify(normalized) !== JSON.stringify(currentDocument)) {
        currentEditor.commands.setContent(normalized, { emitUpdate: false });
      }
      const initializedDocument = currentEditor.getJSON();
      if (isLessonEditorDocument(initializedDocument)) {
        onDocumentReadyRef.current(initializedDocument);
      }
    },
    onUpdate: ({ editor: currentEditor }) => {
      if (isApplyingSavedImageSourcesRef.current) return;
      const currentDocument = currentEditor.getJSON();
      if (isLessonEditorDocument(currentDocument)) onDocumentChangeRef.current(currentDocument);
    },
    editorProps: {
      attributes: { class: 'lesson-editor-page-content' },
      handlePaste: (view, event, slice) => {
        if (!view.editable) return true;
        const clipboardImageItem = Array.from(event.clipboardData?.items ?? [])
          .find((item) => item.type.startsWith('image/'));
        if (clipboardImageItem) {
          event.preventDefault();
          setUploadError('');
          pendingImageUploadsRef.current += 1;
          setPendingImageUploads(pendingImageUploadsRef.current);
          let clipboardImage: File | null;
          try {
            clipboardImage = clipboardImageItem.getAsFile();
          } catch (error) {
            pendingImageUploadsRef.current = Math.max(0, pendingImageUploadsRef.current - 1);
            setPendingImageUploads(pendingImageUploadsRef.current);
            console.error('Không thể đọc ảnh từ clipboard.', error);
            setUploadError('Không thể đọc ảnh từ clipboard. Vui lòng thử lại.');
            return true;
          }
          if (!clipboardImage) {
            pendingImageUploadsRef.current = Math.max(0, pendingImageUploadsRef.current - 1);
            setPendingImageUploads(pendingImageUploadsRef.current);
            setUploadError('Không thể đọc ảnh từ clipboard. Vui lòng thử lại.');
            return true;
          }
          const selectionPosition = view.state.selection.from;
          window.setTimeout(() => {
            if (!componentActiveRef.current) {
              pendingImageUploadsRef.current = Math.max(0, pendingImageUploadsRef.current - 1);
              return;
            }
            const extensionByType: Record<string, string> = {
              'image/jpeg': 'jpg',
              'image/png': 'png',
              'image/gif': 'gif',
              'image/webp': 'webp',
            };
            const pastedImage = clipboardImage.name
              ? clipboardImage
              : new File([clipboardImage], `clipboard-image.${extensionByType[clipboardImage.type] ?? 'png'}`, {
                type: clipboardImage.type,
              });
            uploadImageWithPreview(pastedImage, (src) => {
              const currentEditor = editorRef.current;
              return Boolean(currentEditor?.commands.insertContentAt(selectionPosition, {
                type: 'image',
                attrs: {
                  src,
                  alt: pastedImage.name.replace(/\.[^.]+$/, '') || 'Ảnh được dán',
                  width: null,
                  align: 'center',
                  caption: '',
                },
              }));
            }, true);
          }, 0);
          return true;
        }
        const pastedContent = slice.content.toJSON();
        const normalizedContent = normalizeLessonEditorMathContent(pastedContent);
        if (JSON.stringify(normalizedContent) === JSON.stringify(pastedContent)) return false;
        const parsedSlice = new Slice(
          view.state.schema.nodeFromJSON({ type: 'doc', content: normalizedContent }).content,
          slice.openStart,
          slice.openEnd,
        );
        view.dispatch(view.state.tr.replaceSelection(parsedSlice).scrollIntoView());
        return true;
      },
    },
  });

  useEffect(() => {
    if (editor) editor.setEditable(saveState !== 'saving');
  }, [editor, saveState]);

  const bindAssistantHoverRoot = useCallback((root: HTMLDivElement | null) => {
    const previousRoot = assistantHoverRootRef.current;
    const previousListener = assistantHoverListenerRef.current;
    if (previousRoot && previousListener) {
      previousRoot.removeEventListener('pointermove', previousListener);
    }
    assistantHoverRootRef.current = root;
    assistantHoverListenerRef.current = null;
    if (!root) return;

    const rememberHoveredBlock = (event: PointerEvent) => {
      const currentEditor = editorRef.current;
      if (!currentEditor) return;
      rememberAssistantHoverTarget(currentEditor.view, event.target, hoveredAssistantBlockRef, {
        left: event.clientX,
        top: event.clientY,
      });
    };
    assistantHoverListenerRef.current = rememberHoveredBlock;
    root.addEventListener('pointermove', rememberHoveredBlock);
  }, []);

  const openLinkDialog = () => {
    if (!editor) return;
    setDialog('link');
    setDialogValue(editor.getAttributes('link').href ?? '');
    setDialogLabel(editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to));
  };
  const openFormulaDialog = () => {
    if (!editor) return;
    const inline = editor.isActive('inlineMath');
    const block = editor.isActive('blockMath');
    setEditingFormula(inline || block);
    setFormulaBlock(block);
    setDialog('formula');
    setDialogValue(
      inline ? editor.getAttributes('inlineMath').latex ?? ''
        : block ? editor.getAttributes('blockMath').latex ?? '' : '',
    );
  };

  useEffect(() => {
    if (!editor) return undefined;
    const handleSelectionUpdate = () => {
      const { selection } = editor.state;
      setHasTextSelection(selection instanceof TextSelection && !selection.empty);
      if (!(selection instanceof NodeSelection)) return;
      const selectedNode = editor.state.doc.nodeAt(editor.state.selection.from);
      if (!selectedNode || !['inlineMath', 'blockMath'].includes(selectedNode.type.name)) return;
      setEditingFormula(true);
      setFormulaBlock(selectedNode.type.name === 'blockMath' || selectedNode.attrs.display === true);
      setDialogValue(typeof selectedNode.attrs.latex === 'string' ? selectedNode.attrs.latex : '');
      setUploadError('');
      setDialog('formula');
    };
    editor.on('selectionUpdate', handleSelectionUpdate);
    return () => { editor.off('selectionUpdate', handleSelectionUpdate); };
  }, [editor]);

  const submitDialog = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editor) return;
    if (dialog === 'link') {
      const href = dialogValue.trim();
      if (!/^(https:\/\/|mailto:|tel:)/i.test(href)) {
        setUploadError('Liên kết phải bắt đầu bằng https://, mailto: hoặc tel:.');
        return;
      }
      const selectedText = editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to);
      if (selectedText || editor.isActive('link')) {
        editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
      } else {
        editor.chain().focus().insertContent({
          type: 'text',
          text: dialogLabel.trim() || href,
          marks: [{ type: 'link', attrs: { href } }],
        }).run();
      }
    } else if (dialog === 'formula' && dialogValue.trim()) {
      const latex = dialogValue.trim();
      if (editor.isActive('inlineMath')) {
        editor.chain().focus().updateAttributes('inlineMath', { latex }).run();
      } else if (editor.isActive('blockMath')) {
        editor.chain().focus().updateAttributes('blockMath', { latex }).run();
      } else {
        editor.chain().focus().insertContent({
          type: formulaBlock ? 'blockMath' : 'inlineMath',
          attrs: { latex },
        }).run();
      }
    }
    setDialog(null);
    setUploadError('');
  };

  const handleImageFile = (file?: File) => {
    if (!editor || !file) return;
    setUploadError('');
    uploadImageWithPreview(file, (src) => {
      const currentEditor = editorRef.current;
      return Boolean(currentEditor?.chain().focus().insertContent({
        type: 'image',
        attrs: { src, alt: file.name.replace(/\.[^.]+$/, ''), width: null, align: 'center', caption: '' },
      }).run());
    });
    if (imageInputRef.current) imageInputRef.current.value = '';
  };

  const handleSave = async () => {
    if (!editor || saveState === 'saving') return;
    if (pendingImageUploadsRef.current > 0) {
      setUploadError('Vui lòng đợi ảnh tải xong trước khi lưu bài giảng.');
      return;
    }
    setUploadError('');
    editor.setEditable(false);
    try {
      const documentAtSave = editor.getJSON();
      if (!isLessonEditorDocument(documentAtSave)) {
        throw new Error('Nội dung bài giảng chưa sẵn sàng. Vui lòng thử lại.');
      }
      const uploadedSources = await onSave(documentAtSave);
      if (uploadedSources && Object.keys(uploadedSources).length > 0) {
        const sourceEntries = Object.entries(uploadedSources);
        let transaction = editor.state.tr;
        const positions: number[] = [];
        transaction.doc.descendants((node, position) => {
          if (node.type.name === 'image' && sourceEntries.some(([source]) => source === node.attrs.src)) {
            positions.push(position);
          }
        });
        for (const position of positions.reverse()) {
          const node = transaction.doc.nodeAt(position);
          if (!node || node.type.name !== 'image') continue;
          const uploadedSrc = uploadedSources[String(node.attrs.src)];
          if (uploadedSrc) transaction = transaction.setNodeMarkup(position, undefined, { ...node.attrs, src: uploadedSrc }, node.marks);
        }
        if (transaction.docChanged) {
          isApplyingSavedImageSourcesRef.current = true;
          try {
            editor.view.dispatch(transaction);
          } finally {
            isApplyingSavedImageSourcesRef.current = false;
          }
        }
      }
    } catch (error) {
      console.error('Không thể lưu bài giảng từ trình soạn thảo.', error);
      setUploadError(error instanceof Error ? error.message : 'Không thể lưu bài giảng.');
    }
  };

  const handleClose = () => {
    if (pendingImageUploadsRef.current > 0
      && !window.confirm('Ảnh vẫn đang tải lên. Đóng trình soạn thảo lúc này sẽ không thêm ảnh vào bài giảng. Thầy/cô có muốn đóng không?')) {
      return;
    }
    if ((saveState === 'unsaved' || saveState === 'error')
      && pendingImageUploadsRef.current === 0
      && !window.confirm(saveState === 'error' && localSaveState === 'saved'
        ? 'Chưa lưu được bài giảng lên máy chủ. Bản sao cục bộ đã được giữ trên thiết bị. Vẫn đóng trình soạn thảo?'
        : 'Có thay đổi chưa lưu. Nếu đóng trình soạn thảo, những thay đổi này sẽ bị mất. Vẫn đóng?')) {
      return;
    }
    onClose();
  };

  const runEditorAssistant = async (selectedBlocks?: Array<{ pos: number; nodeSize: number }>) => {
    if (!editor) return;
    const documentAtRequest = editor.state.doc;
    setAssistantBusy(true);
    setAssistantFeedback(null);
    try {
      const targets: Array<{
        id: string;
        pos: number;
        node: ProseMirrorNode;
        kind: 'text' | 'formula' | 'title';
        text: string;
        context?: string;
        display?: boolean;
        canChangeDisplay?: boolean;
        bold?: boolean;
        fontSize?: string;
      }> = [];
      documentAtRequest.descendants((node, pos, parent) => {
        if (selectedBlocks
          && !selectedBlocks.some((selectedBlock) =>
            pos < selectedBlock.pos + selectedBlock.nodeSize
            && pos + node.nodeSize > selectedBlock.pos)) {
          return false;
        }
        if ((node.type.name === 'inlineMath' || node.type.name === 'blockMath')
          && typeof node.attrs.latex === 'string'
          && node.attrs.latex.trim()) {
          const canChangeDisplay = node.type.name === 'inlineMath';
          targets.push({
            id: `formula-${targets.length}`,
            pos,
            node,
            kind: 'formula',
            text: node.attrs.latex,
            context: compactMathContext(parent?.textContent ?? '', node.attrs.latex),
            display: canChangeDisplay ? node.attrs.display === true : true,
            canChangeDisplay,
          });
          return;
        }
        const isHeadingBlock = node.type.name === 'heading';
        const hasStandaloneTitle = (node.type.name === 'heading'
          || node.type.name === 'paragraph')
          && isLikelyLessonTitle(node.textContent, {
            isHeading: isHeadingBlock,
            isStandalone: parent?.type.name !== 'listItem',
            isBold: node.firstChild?.marks.some((mark) => mark.type.name === 'bold') === true,
          });
        if (hasStandaloneTitle) {
          let bold = true;
          let hasText = false;
          let fontSize: string | undefined;
          node.descendants((child) => {
            if (!child.isText) return;
            hasText = true;
            if (!child.marks.some((mark) => mark.type.name === 'bold')) bold = false;
            const textStyle = child.marks.find((mark) => mark.type.name === 'textStyle');
            if (typeof textStyle?.attrs.fontSize === 'string') fontSize = textStyle.attrs.fontSize;
          });
          if (!hasText) return false;
          const defaultHeadingSizes: Record<number, string> = { 1: '32px', 2: '24px', 3: '20px' };
          targets.push({
            id: `title-${targets.length}`,
            pos,
            node,
            kind: 'title',
            text: node.textContent.trim(),
            bold,
            fontSize: fontSize
              ?? (isHeadingBlock ? defaultHeadingSizes[node.attrs.level] ?? '16px' : '16px'),
          });
          return false;
        }
        const insideCode = parent?.type.name === 'codeBlock' || node.marks.some((mark) => mark.type.name === 'code');
        if (node.isText && node.text?.trim() && !insideCode && isLikelyLessonMathText(node.text)) {
          targets.push({
            id: `text-${targets.length}`,
            pos,
            node,
            kind: 'text',
            text: node.text,
          });
        }
      });
      if (targets.length === 0) {
        setAssistantFeedback({ message: 'Không tìm thấy tiêu đề hoặc công thức cần trình bày.', isError: false });
        return;
      }

      const result = await runLessonDocumentAssistantOnNodes(targets.map(({
        id, kind, text, context, display, canChangeDisplay, bold, fontSize,
      }) => ({
        id,
        kind,
        text,
        context,
        ...(kind === 'formula' ? { display, canChangeDisplay } : {}),
        ...(kind === 'title' ? { bold, fontSize } : {}),
      })), sourceRights, resourceId);
      if (!editor.state.doc.eq(documentAtRequest)) {
        throw new Error('Bài giảng đã thay đổi trong lúc trợ lý xử lý. Hãy chạy lại thao tác.');
      }
      const resultById = new Map(result.items.map((item) => [item.id, item]));
      let transaction = editor.state.tr;
      for (const target of [...targets].sort((a, b) => b.pos - a.pos)) {
        const revised = resultById.get(target.id);
        if (target.kind === 'title') {
          const from = target.pos + 1;
          const to = target.pos + target.node.nodeSize - 1;
          if (from >= to) continue;
          if (!target.bold) {
            transaction = transaction.addMark(from, to, editor.schema.marks.bold.create());
          }
          if (revised?.fontSize && revised.fontSize !== target.fontSize) {
            transaction = transaction.addMark(
              from,
              to,
              editor.schema.marks.textStyle.create({ fontSize: revised.fontSize }),
            );
          }
          continue;
        }
        if (!revised) continue;
        if (target.kind === 'formula') {
          if (typeof revised.text !== 'string' || typeof revised.display !== 'boolean') {
            throw new Error('Trợ lý AI trả về công thức không hợp lệ.');
          }
          const attrs = {
            ...target.node.attrs,
            latex: revised.text.trim(),
            ...(target.node.type.name === 'inlineMath' ? { display: revised.display } : {}),
          };
          transaction = transaction.setNodeMarkup(target.pos, undefined, attrs, target.node.marks);
          continue;
        }
        const originalText = target.node.text ?? '';
        let normalizedText = originalText;
        const replacements = [...(revised.replacements ?? [])].sort((left, right) => right.from.length - left.from.length);
        for (const replacement of replacements) {
          const delimiter = replacement.display ? '$$' : '$';
          const formattedFormula = `${delimiter}${replacement.latex}${delimiter}`;
          normalizedText = normalizedText.split(replacement.from).join(formattedFormula);
        }
        if (normalizedText !== originalText) {
          const normalizedContent = normalizeLessonEditorMathContent([{
            type: 'text',
            text: normalizedText,
            marks: target.node.marks.map((mark) => mark.toJSON()),
          }]);
          transaction = transaction.replaceWith(
            target.pos,
            target.pos + target.node.nodeSize,
            normalizedContent.map((node) => editor.schema.nodeFromJSON(node)),
          );
        }
      }
      if (transaction.docChanged) {
        transaction.doc.check();
        editor.view.dispatch(transaction);
      }
      const skippedMessage = result.skippedCount > 0
        ? ` Đã bỏ qua ${result.skippedCount} mục AI trả về không khớp.`
        : '';
      setAssistantFeedback({
        message: transaction.docChanged
          ? `Đã tối ưu cách trình bày tiêu đề và công thức. Hãy kiểm tra lại trước khi lưu.${skippedMessage}`
          : result.skippedCount > 0
            ? `AI trả dữ liệu không khớp ở ${result.skippedCount} mục; không có nội dung nào thay đổi.`
            : 'AI không đề xuất thay đổi cho đoạn này; nội dung vẫn được giữ nguyên.',
        isError: result.skippedCount > 0 && !transaction.docChanged,
      });
    } catch (error) {
      setAssistantFeedback({
        message: error instanceof Error ? error.message : 'Không thể xử lý nội dung bằng trợ lý AI.',
        isError: true,
      });
    } finally {
      setAssistantBusy(false);
    }
  };

  const runSelectedLatexAssistant = async (selectionRange: {
    from: number;
    to: number;
    doc: ProseMirrorNode;
  }) => {
    if (!editor) return;
    setAssistantBusy(true);
    setAssistantFeedback(null);
    try {
      if (editor.state.doc !== selectionRange.doc) {
        throw new Error('Tài liệu đã thay đổi trước khi gửi AI. Vùng chọn hiện tại được giữ nguyên; hãy chọn lại.');
      }
      const request = createLessonSelectionAssistantRequest(
        editor.state,
        lessonMarkdownManager,
        { from: selectionRange.from, to: selectionRange.to, empty: false },
      );
      const result = await runLessonDocumentAssistant(request.markdown, 45_000, sourceRights, resourceId);
      const transaction = createLessonSelectionAssistantTransaction(
        editor.state,
        request,
        result.content,
        lessonMarkdownManager,
      );
      if (transaction.docChanged) {
        editor.view.dispatch(transaction);
        setAssistantFeedback({
          message: 'AI đã chuyển đổi nội dung trong vùng chọn. Nội dung ngoài vùng chọn được giữ nguyên; hãy kiểm tra trước khi lưu.',
          isError: false,
        });
      } else {
        setAssistantFeedback({
          message: 'AI không tìm thấy công thức cần chuyển đổi; tài liệu được giữ nguyên.',
          isError: false,
        });
      }
    } catch (error) {
      setAssistantFeedback({
        message: error instanceof Error ? error.message : 'Không thể chuyển LaTeX bằng AI.',
        isError: true,
      });
    } finally {
      setAssistantBusy(false);
    }
  };

  const runHoveredAssistant = () => {
    if (!editor) return;
    const savedRange = selectedLatexRangeRef.current;
    selectedLatexRangeRef.current = null;
    const liveSelection = editor.state.selection;
    const selection = savedRange?.doc === editor.state.doc
      ? { from: savedRange.from, to: savedRange.to, empty: false }
      : liveSelection;
    if (selection.from < selection.to && !selection.empty) {
      clearAssistantHoverHighlights(editor.view, hoveredAssistantBlockRef);
      void runSelectedLatexAssistant({
        from: selection.from,
        to: selection.to,
        doc: editor.state.doc,
      });
      return;
    }

    const selectedBlocks = getAssistantHoverTargets(hoveredAssistantBlockRef)
      .filter(({ doc, pos, nodeSize }) => {
        const node = editor.state.doc.nodeAt(pos);
        return doc === editor.state.doc && node?.isTextblock && node.nodeSize === nodeSize;
      })
      .map(({ pos, nodeSize }) => ({ pos, nodeSize }));
    const selectionBlock = !selectedBlocks.length && !editor.state.selection.empty
      ? assistantBlockAtPosition(editor.view, editor.state.selection.head)
      : null;
    clearAssistantHoverHighlights(editor.view, hoveredAssistantBlockRef);
    if (!selectedBlocks.length && !selectionBlock) {
      setAssistantFeedback({
        message: 'Di chuột lần lượt qua các đoạn muốn trình bày, sau đó bấm Trình bày nâng cao.',
        isError: false,
      });
      return;
    }

    const blocksToFormat = selectedBlocks.length
      ? selectedBlocks
      : selectionBlock ? [selectionBlock] : [];
    if (blocksToFormat.length > 0) void runEditorAssistant(blocksToFormat);
  };

  const saveLabel = {
    idle: 'Chưa đồng bộ máy chủ',
    unsaved: 'Có thay đổi chưa lưu',
    saving: 'Đang đồng bộ máy chủ',
    saved: 'Đã đồng bộ máy chủ',
    local: 'Chưa đồng bộ máy chủ',
    error: 'Lỗi đồng bộ máy chủ',
  }[saveState];
  const localSaveLabel = localSaveState ? {
    idle: 'Chưa lưu cục bộ',
    saving: 'Đang lưu cục bộ...',
    saved: 'Đã lưu cục bộ',
    error: 'Lỗi lưu cục bộ',
  }[localSaveState] : null;

  if (!editor) {
    return (
      <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-100" role="status">
        <LoaderCircle className="mr-2 h-5 w-5 animate-spin text-blue-600" /> Đang mở trình soạn thảo...
      </div>
    );
  }

  return (
    <div className="lesson-editor-shell fixed inset-0 z-[80] flex flex-col bg-slate-100" role="dialog" aria-modal="true" aria-label="Trình soạn thảo bài giảng">
      <header className="flex min-h-16 items-center gap-3 border-b border-slate-200 bg-white px-4 sm:px-6">
        <div className="min-w-0 flex-1">
          <label className="sr-only" htmlFor="lesson-editor-title">Tên bài giảng</label>
          <input
            id="lesson-editor-title"
            value={title}
            onChange={(event) => onTitleChange(event.target.value)}
            disabled={saveState === 'saving'}
            className="w-full truncate border-0 bg-transparent p-0 text-base font-semibold text-slate-900 outline-none focus:ring-0 sm:text-lg"
            placeholder="Tên bài giảng"
          />
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500" role="status" aria-live="polite">
            {saveState === 'saving' || localSaveState === 'saving'
              ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
              : saveState === 'saved' ? <Check className="h-3.5 w-3.5 text-emerald-600" />
                : <Save className="h-3.5 w-3.5" />}
            {localSaveLabel ? `${localSaveLabel} · ${saveLabel}` : saveLabel}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <div className="relative">
            <button
              type="button"
              onMouseDown={(event) => {
                event.preventDefault();
                const { selection } = editor.state;
                selectedLatexRangeRef.current = !selection.empty
                  ? { from: selection.from, to: selection.to, doc: editor.state.doc }
                  : null;
              }}
              onClick={runHoveredAssistant}
              disabled={assistantBusy || saveState === 'saving' || !sourceRights?.aiProcessingAllowed}
              aria-label={hasTextSelection
                ? 'Chuyển LaTeX trong vùng chọn sang KaTeX'
                : 'Trình bày nâng cao các đoạn đã trỏ tới bằng AI'}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-blue-100 bg-blue-50/70 px-2.5 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 disabled:cursor-wait disabled:opacity-60 sm:text-sm"
              title={hasTextSelection
                ? 'Gửi toàn bộ vùng đang chọn cho AI chuyển công thức sang LaTeX; chỉ thay nội dung trong vùng chọn.'
                : sourceRights?.aiProcessingAllowed
                  ? 'Di chuột lần lượt qua các đoạn cần sửa rồi bấm để AI chỉ trình bày các đoạn đó'
                  : 'Chỉ bật sau khi đã khai báo căn cứ quyền sử dụng và cho phép xử lý AI'}
            >
              {assistantBusy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <WandSparkles className="h-4 w-4" />}
              <span className="hidden sm:inline">
                {assistantBusy ? 'Đang xử lý...' : hasTextSelection ? 'Chuyển LaTeX' : 'Trình bày nâng cao'}
              </span>
            </button>
          </div>
          <ToolbarButton label="Hoàn tác" disabled={!editor.can().undo()} onClick={() => editor.chain().focus().undo().run()}>
            <Undo2 className="h-4 w-4" />
          </ToolbarButton>
          <ToolbarButton label="Làm lại" disabled={!editor.can().redo()} onClick={() => editor.chain().focus().redo().run()}>
            <Redo2 className="h-4 w-4" />
          </ToolbarButton>
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void handleSave()}
            disabled={saveState === 'saving' || saveState === 'saved' || saveState === 'idle' || pendingImageUploads > 0}
            data-guide-target="teacher-lessons-editor-save"
            className="ml-1 inline-flex h-9 items-center gap-2 rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            aria-label="Lưu bài giảng"
          >
            {saveState === 'saving' ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            <span>Lưu</span>
          </button>
          <button type="button" onClick={handleClose} disabled={saveState === 'saving'} data-guide-target="teacher-lessons-editor-close" className="ml-1 inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50" aria-label="Đóng trình soạn thảo">
            <X className="h-4 w-4" /><span className="hidden sm:inline">Đóng</span>
          </button>
        </div>
      </header>

      <div data-guide-target="teacher-lessons-editor-toolbar" className={`lesson-editor-toolbar flex gap-2 overflow-x-auto border-b border-slate-200 bg-white px-4 py-2.5 sm:px-6 ${saveState === 'saving' ? 'pointer-events-none opacity-60' : ''}`} role="toolbar" aria-label="Công cụ định dạng">
        <div className={toolGroupClass()}>
          <select
            aria-label="Phông chữ"
            title="Phông chữ"
            className="lesson-editor-select w-32"
            value={editor.getAttributes('textStyle').fontFamily ?? ''}
            onChange={(event) => {
              const chain = editor.chain().focus();
              if (event.target.value) chain.setFontFamily(event.target.value).run();
              else chain.unsetFontFamily().run();
            }}
          >
            <option value="">Phông mặc định</option>
            <option value="Arial, sans-serif">Arial</option>
            <option value="Georgia, serif">Georgia</option>
            <option value="Inter, sans-serif">Inter</option>
            <option value="Times New Roman, serif">Times New Roman</option>
          </select>
          <select
            aria-label="Cỡ chữ"
            title="Cỡ chữ"
            className="lesson-editor-select w-20"
            value={editor.getAttributes('textStyle').fontSize ?? ''}
            onChange={(event) => {
              const chain = editor.chain().focus();
              if (event.target.value) chain.setFontSize(event.target.value).run();
              else chain.unsetFontSize().run();
            }}
          >
            <option value="">Cỡ chữ</option>
            {['12px', '14px', '16px', '18px', '24px', '32px'].map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </div>
        <div className={toolGroupClass()}>
          <select
            aria-label="Kiểu đoạn"
            title="Kiểu đoạn"
            className="lesson-editor-select w-32"
            value={editor.isActive('heading') ? String(editor.getAttributes('heading').level) : 'paragraph'}
            onChange={(event) => event.target.value === 'paragraph'
              ? editor.chain().focus().setParagraph().run()
              : editor.chain().focus().toggleHeading({ level: Number(event.target.value) as 1 | 2 | 3 }).run()}
          >
            <option value="paragraph">Đoạn văn</option>
            <option value="1">Tiêu đề 1</option>
            <option value="2">Tiêu đề 2</option>
            <option value="3">Tiêu đề 3</option>
          </select>
          <ToolbarButton label="In đậm" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}><Bold className="h-4 w-4" /></ToolbarButton>
          <ToolbarButton label="In nghiêng" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic className="h-4 w-4" /></ToolbarButton>
          <ToolbarButton label="Gạch chân" active={editor.isActive('underline')} onClick={() => editor.chain().focus().toggleUnderline().run()}><UnderlineIcon className="h-4 w-4" /></ToolbarButton>
          <ToolbarButton label="Gạch ngang" active={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough className="h-4 w-4" /></ToolbarButton>
          <label className="lesson-editor-color" title="Màu chữ">
            <span className="sr-only">Màu chữ</span>
            <input type="color" onChange={(event) => editor.chain().focus().setColor(event.target.value).run()} />
            <span className="text-sm font-bold text-slate-700">A</span>
          </label>
          <label className="lesson-editor-color" title="Tô sáng văn bản">
            <span className="sr-only">Tô sáng văn bản</span>
            <input type="color" defaultValue="#fff59d" onChange={(event) => editor.chain().focus().setHighlight({ color: event.target.value }).run()} />
            <Highlighter className="h-4 w-4 text-slate-700" />
          </label>
          <ToolbarButton label="Xóa định dạng" onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}><X className="h-4 w-4" /></ToolbarButton>
        </div>
        <div className={toolGroupClass()}>
          <ToolbarButton label="Danh sách gạch đầu dòng" active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}><List className="h-4 w-4" /></ToolbarButton>
          <ToolbarButton label="Danh sách đánh số" active={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered className="h-4 w-4" /></ToolbarButton>
          <ToolbarButton label="Căn trái" active={editor.isActive({ textAlign: 'left' })} onClick={() => editor.chain().focus().setTextAlign('left').run()}><AlignLeft className="h-4 w-4" /></ToolbarButton>
          <ToolbarButton label="Căn giữa" active={editor.isActive({ textAlign: 'center' })} onClick={() => editor.chain().focus().setTextAlign('center').run()}><AlignCenter className="h-4 w-4" /></ToolbarButton>
          <ToolbarButton label="Căn phải" active={editor.isActive({ textAlign: 'right' })} onClick={() => editor.chain().focus().setTextAlign('right').run()}><AlignRight className="h-4 w-4" /></ToolbarButton>
          <ToolbarButton label="Căn đều" active={editor.isActive({ textAlign: 'justify' })} onClick={() => editor.chain().focus().setTextAlign('justify').run()}><AlignJustify className="h-4 w-4" /></ToolbarButton>
          <ToolbarButton label="Giảm thụt lề" onClick={() => {
            const target = currentBlock(editor);
            const level = Number(editor.getAttributes(target).indentLevel) || 0;
            editor.chain().focus().updateAttributes(target, { indentLevel: Math.max(0, level - 1) }).run();
          }}><IndentDecrease className="h-4 w-4" /></ToolbarButton>
          <ToolbarButton label="Tăng thụt lề" onClick={() => {
            const target = currentBlock(editor);
            const level = Number(editor.getAttributes(target).indentLevel) || 0;
            editor.chain().focus().updateAttributes(target, { indentLevel: Math.min(4, level + 1) }).run();
          }}><IndentIncrease className="h-4 w-4" /></ToolbarButton>
          <select
            aria-label="Giãn dòng"
            title="Giãn dòng"
            className="lesson-editor-select w-24"
            value={editor.getAttributes(currentBlock(editor)).lineHeight ?? ''}
            onChange={(event) => editor.chain().focus().updateAttributes(currentBlock(editor), { lineHeight: event.target.value || null }).run()}
          >
            <option value="">Giãn dòng</option>
            {['1.4', '1.6', '1.8', '2'].map((height) => <option key={height} value={height}>{height}</option>)}
          </select>
          <select
            aria-label="Khoảng cách đoạn"
            title="Khoảng cách đoạn"
            className="lesson-editor-select w-28"
            value={String(editor.getAttributes(currentBlock(editor)).spaceAfter ?? '')}
            onChange={(event) => editor.chain().focus().updateAttributes(currentBlock(editor), { spaceAfter: event.target.value ? Number(event.target.value) : null }).run()}
          >
            <option value="">Cách đoạn</option>
            <option value="4">4 px</option>
            <option value="8">8 px</option>
            <option value="16">16 px</option>
            <option value="24">24 px</option>
          </select>
          <select
            aria-label="Khoảng cách trước đoạn"
            title="Khoảng cách trước đoạn"
            className="lesson-editor-select w-28"
            value={String(editor.getAttributes(currentBlock(editor)).spaceBefore ?? '')}
            onChange={(event) => editor.chain().focus().updateAttributes(currentBlock(editor), { spaceBefore: event.target.value ? Number(event.target.value) : null }).run()}
          >
            <option value="">Trước đoạn</option>
            <option value="4">4 px</option>
            <option value="8">8 px</option>
            <option value="16">16 px</option>
            <option value="24">24 px</option>
          </select>
        </div>
        <div className={toolGroupClass()}>
          <ToolbarButton label="Chèn bảng 3 x 3" onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><Table2 className="h-4 w-4" /></ToolbarButton>
          {editor.isActive('table') && (
            <>
              <ToolbarButton label="Thêm hàng" onClick={() => editor.chain().focus().addRowAfter().run()}><span className="text-xs font-bold">+H</span></ToolbarButton>
              <ToolbarButton label="Thêm cột" onClick={() => editor.chain().focus().addColumnAfter().run()}><span className="text-xs font-bold">+C</span></ToolbarButton>
              <ToolbarButton label="Xóa hàng" onClick={() => editor.chain().focus().deleteRow().run()}><span className="text-xs font-bold">−H</span></ToolbarButton>
              <ToolbarButton label="Xóa cột" onClick={() => editor.chain().focus().deleteColumn().run()}><span className="text-xs font-bold">−C</span></ToolbarButton>
            </>
          )}
          <ToolbarButton label="Chèn liên kết" active={editor.isActive('link')} onClick={openLinkDialog}><LinkIcon className="h-4 w-4" /></ToolbarButton>
          <ToolbarButton label="Chèn công thức LaTeX" active={editor.isActive('inlineMath') || editor.isActive('blockMath')} onClick={openFormulaDialog}><Sigma className="h-4 w-4" /></ToolbarButton>
          <ToolbarButton label="Chèn ảnh từ thiết bị hoặc dán bằng Ctrl+V" onClick={() => imageInputRef.current?.click()}><ImagePlus className="h-4 w-4" /></ToolbarButton>
          {editor.isActive('image') && (
            <select
              aria-label="Căn ảnh"
              title="Căn ảnh"
              className="lesson-editor-select w-24"
              value={editor.getAttributes('image').align ?? 'center'}
              onChange={(event) => editor.chain().focus().updateAttributes('image', { align: event.target.value }).run()}
            >
              <option value="left">Ảnh trái</option>
              <option value="center">Ảnh giữa</option>
              <option value="right">Ảnh phải</option>
            </select>
          )}
        </div>
      </div>

      <main data-guide-target="teacher-lessons-editor-content" data-guide-large-target className="lesson-editor-workspace flex-1 overflow-y-auto px-3 py-6 sm:px-8 sm:py-10">
        {pendingImageUploads > 0 && (
          <div role="status" aria-live="polite" className="sticky top-0 z-10 mx-auto mb-4 flex max-w-5xl items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800 shadow-sm">
            <LoaderCircle className="h-4 w-4 shrink-0 animate-spin" />
            {pendingImageUploads === 1 ? 'Đang tải ảnh lên...' : `Đang tải ${pendingImageUploads} ảnh lên...`}
            {' '}Bản xem trước đã hiển thị; có thể tiếp tục soạn trong lúc chờ.
          </div>
        )}
        {provenanceDraftId && (
          <div className="mx-auto mb-4 max-w-5xl">
            <ProvenancePanel
              target={{ type: 'draft', draftId: provenanceDraftId }}
              onRestoreDraft={onRestoreDraft}
            />
          </div>
        )}
        <div
          className="lesson-editor-page mx-auto"
          ref={bindAssistantHoverRoot}
        >
          <EditorContent editor={editor} />
        </div>
      </main>

      <input
        ref={imageInputRef}
        type="file"
        accept="image/jpeg,image/png,image/gif,image/webp"
        className="sr-only"
        onChange={(event) => { void handleImageFile(event.target.files?.[0]); }}
      />
      {(uploadError || saveError) && (
        <p role="alert" className="lesson-editor-alert">{uploadError || saveError}</p>
      )}
      {assistantFeedback && (
        <div
          role={assistantFeedback.isError ? 'alert' : 'status'}
          className={`mx-3 mb-3 flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-sm sm:mx-8 ${
            assistantFeedback.isError
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-blue-200 bg-blue-50 text-blue-900'
          }`}
        >
          <p className="whitespace-pre-wrap">{assistantFeedback.message}</p>
          <button type="button" onClick={() => setAssistantFeedback(null)} className="shrink-0 rounded p-0.5 hover:bg-black/5" aria-label="Đóng thông báo">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {dialog && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/30 p-4" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setDialog(null);
        }}>
          <form onSubmit={submitDialog} className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold text-slate-900">
                {dialog === 'link' ? 'Chèn liên kết' : editingFormula ? 'Chỉnh sửa công thức' : 'Chèn công thức'}
              </h2>
              <button type="button" onClick={() => setDialog(null)} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Đóng"><X className="h-4 w-4" /></button>
            </div>
            {dialog === 'link' ? (
              <>
                <label className="mb-3 block text-sm font-medium text-slate-700">Địa chỉ liên kết
                  <input autoFocus value={dialogValue} onChange={(event) => setDialogValue(event.target.value)} className="input-field mt-1.5" placeholder="https://..." />
                </label>
                {!editor.state.selection.empty && <p className="mb-3 text-xs text-slate-500">Liên kết sẽ áp dụng cho phần văn bản đang chọn.</p>}
                {editor.state.selection.empty && (
                  <label className="mb-3 block text-sm font-medium text-slate-700">Nội dung hiển thị
                    <input value={dialogLabel} onChange={(event) => setDialogLabel(event.target.value)} className="input-field mt-1.5" placeholder="Văn bản liên kết" />
                  </label>
                )}
              </>
            ) : (
              <>
                <label className="mb-3 block text-sm font-medium text-slate-700">Biểu thức LaTeX
                  <textarea autoFocus value={dialogValue} onChange={(event) => setDialogValue(event.target.value)} className="input-field mt-1.5 min-h-24 font-mono" placeholder="Ví dụ: \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}" />
                </label>
                <label className="mb-3 flex items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" checked={formulaBlock} onChange={(event) => setFormulaBlock(event.target.checked)} />
                  Công thức nằm riêng một dòng
                </label>
              </>
            )}
            {uploadError && <p role="alert" className="mb-3 text-sm text-rose-700">{uploadError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDialog(null)} className="btn-outline">Hủy</button>
              <button type="submit" className="btn-primary">
                <Check className="h-4 w-4" /> {dialog === 'formula' && editingFormula ? 'Lưu công thức' : 'Chèn'}
              </button>
            </div>
          </form>
        </div>
      )}
      <div className="sr-only" aria-live="polite">{saveLabel}</div>
    </div>
  );
}
