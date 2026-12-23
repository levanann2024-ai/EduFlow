import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export type AssistantHoverTarget = {
  pos: number;
  nodeSize: number;
  doc: ProseMirrorNode;
  element?: HTMLElement;
};

export type AssistantHoverTargetRef = AssistantHoverTarget[] | AssistantHoverTarget | HTMLElement | null;

type AssistantHoverRange = {
  from: number;
  nodeSize: number;
};

export const assistantHoverPluginKey = new PluginKey<DecorationSet>('lessonAssistantHover');

export const assistantHoverPlugin = new Plugin<DecorationSet>({
  key: assistantHoverPluginKey,
  state: {
    init: () => DecorationSet.empty,
    apply(transaction, decorations) {
      const ranges = transaction.getMeta(assistantHoverPluginKey) as AssistantHoverRange[] | undefined;
      if (ranges) {
        const validDecorations = ranges.flatMap(({ from, nodeSize }) => {
          const node = transaction.doc.nodeAt(from);
          return node?.isTextblock  && node.nodeSize === nodeSize
            ? [Decoration.node(from, from + nodeSize, { class: 'lesson-assistant-hover-target' })]
            : [];
        });
        return DecorationSet.create(transaction.doc, validDecorations);
      }
      return transaction.docChanged
        ? DecorationSet.empty
        : decorations.map(transaction.mapping, transaction.doc);
    },
  },
  props: {
    decorations(state) {
      return assistantHoverPluginKey.getState(state) ?? DecorationSet.empty;
    },
  },
});

export const assistantHoverExtension = Extension.create({
  name: 'lessonAssistantHover',
  addProseMirrorPlugins: () => [assistantHoverPlugin],
});

export function updateAssistantHoverDecorations(
  view: import('@tiptap/pm/view').EditorView,
  targets: AssistantHoverTarget[],
): void {
  const ranges = targets.map(({ pos, nodeSize }) => ({ from: pos, nodeSize }));
  view.dispatch(view.state.tr
    .setMeta(assistantHoverPluginKey, ranges)
    .setMeta('addToHistory', false));
}

function isElement(value: unknown): value is HTMLElement {
  if (!value || typeof value !== 'object') return false;
  const classList = (value as { classList?: unknown }).classList;
  return Boolean(classList
     && typeof classList === 'object'
     && 'remove' in classList
     && typeof classList.remove === 'function');
}

function targetElement(value: unknown): HTMLElement | null {
  if (isElement(value)) return value;
  if (!value || typeof value !== 'object' || !('element' in value)) return null;
  return isElement(value.element) ? value.element : null;
}

function isAssistantHoverTarget(value: unknown): value is AssistantHoverTarget {
  return Boolean(value
     && typeof value === 'object'
     && 'pos' in value
     && typeof value.pos === 'number'
     && 'nodeSize' in value
     && typeof value.nodeSize === 'number'
     && 'doc' in value
     && value.doc
     && typeof value.doc === 'object'
     && (!('element' in value) || isElement(value.element)));
}

export function getAssistantHoverTargets(
  targetRef: { current: AssistantHoverTargetRef },
): AssistantHoverTarget[] {
  const current: unknown = targetRef.current;
  const candidates = Array.isArray(current) ? current : current ? [current] : [];
  const targets = candidates.filter(isAssistantHoverTarget);
  candidates.forEach((candidate) => {
    if (!isAssistantHoverTarget(candidate)) {
      targetElement(candidate)?.classList.remove('lesson-assistant-hover-target');
    }
  });
  targetRef.current = targets;
  return targets;
}

export function clearAssistantHoverTargets(
  targetRef: { current: AssistantHoverTargetRef },
): void {
  const current: unknown = targetRef.current;
  const candidates = Array.isArray(current) ? current : current ? [current] : [];
  candidates.forEach((candidate) => {
    targetElement(candidate)?.classList.remove('lesson-assistant-hover-target');
  });
  targetRef.current = [];
}
