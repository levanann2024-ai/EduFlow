import { createPortal } from 'react-dom';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  X,
} from 'lucide-react';
import type { Role } from '@/types';
import { getPageTour, type GuideAnnotation, type GuidePageKey, type GuideStep } from './pageTourContent';

type TargetBounds = { top: number; left: number; width: number; height: number };
type LocatedCallout = { annotation: GuideAnnotation; bounds: TargetBounds; element: HTMLElement };
type PanelPlacement = 'top' | 'bottom' | 'left' | 'right';
type PanelPosition = { top: number; left: number; placement: PanelPlacement };
type AnnotationPosition = { top: number; left: number };
type PanelObstacle = { left: number; right: number; top: number; bottom: number };
type ArrowLine = {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
};

const EMPTY_GUIDE_STEPS: GuideStep[] = [];

function isVisible(element: HTMLElement) {
  const style = window.getComputedStyle(element);
  return element.isConnected
     && element.getClientRects().length > 0
     && style.display !== 'none'
     && style.visibility !== 'hidden';
}

function findTarget(targetName: string) {
  return [...document.querySelectorAll<HTMLElement>(`[data-guide-target="${targetName}"]`)]
    .find(isVisible) ?? null;
}

function getContextualStepIndex(steps: GuideStep[]) {
  const { width, height } = getViewportSize();
  const viewportCenterX = width / 2;
  const viewportCenterY = height * 0.48;
  let bestIndex = 0;
  let bestScore = -1;

  steps.forEach((step, index) => {
    const targetNames = new Set([
      step.target,
      ...(step.annotations?.flatMap((annotation) => [
        annotation.target,
        ...(annotation.spotlightTargets ?? []),
      ]) ?? []),
    ]);
    let stepScore = -1;

    targetNames.forEach((targetName) => {
      const target = findTarget(targetName);
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const visibleWidth = Math.max(0, Math.min(rect.right, width) - Math.max(rect.left, 0));
      const visibleHeight = Math.max(0, Math.min(rect.bottom, height) - Math.max(rect.top, 0));
      const visibleArea = visibleWidth * visibleHeight;
      if (visibleArea === 0) return;

      const visibleRatio = Math.min(1, visibleArea / Math.max(rect.width * rect.height, 1));
      const centerX = Math.max(0, Math.min(width, rect.left + rect.width / 2));
      const centerY = Math.max(0, Math.min(height, rect.top + rect.height / 2));
      const distance = Math.hypot(
        (centerX - viewportCenterX) / Math.max(width, 1),
        (centerY - viewportCenterY) / Math.max(height, 1),
      );
      const score = (1 - Math.min(distance, 1)) * 0.72 + visibleRatio * 0.28;
      stepScore = Math.max(stepScore, score);
    });

    if (stepScore > bestScore + 0.06
      || (Math.abs(stepScore - bestScore) <= 0.06  && index < bestIndex)) {
      bestIndex = index;
      bestScore = stepScore;
    }
  });

  return bestScore >= 0 ? bestIndex : 0;
}

function getViewportSize() {
  const viewport = window.visualViewport;
  return {
    width: Math.min(window.innerWidth, viewport?.width ?? window.innerWidth),
    height: Math.min(window.innerHeight, viewport?.height ?? window.innerHeight),
  };
}

function getTargetBounds(element: HTMLElement, maxHeightRatio = 0.45): TargetBounds | null {
  const { width: viewportWidth, height: viewportHeight } = getViewportSize();
  const rect = element.getBoundingClientRect();
  const isLargeTarget = element.hasAttribute('data-guide-large-target');
  const padding = 6;
  const left = Math.max(0, rect.left - padding);
  const top = Math.max(0, rect.top - padding);
  const right = Math.min(viewportWidth, rect.right + padding);
  const bottom = Math.min(viewportHeight, rect.bottom + padding);
  const width = right - left;
  const height = bottom - top;
  const maxWidth = isLargeTarget || viewportWidth <= 640 ? viewportWidth : viewportWidth * 0.85;
  const maxHeight = isLargeTarget ? viewportHeight : viewportHeight * maxHeightRatio;

  if (
    width <= 0
    || height <= 0
    || width > maxWidth
    || height > maxHeight
  ) {
    return null;
  }
  return { top, left, width, height };
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
}

function panelPositionForTarget(
  target: TargetBounds,
  panelWidth: number,
  panelHeight: number,
  occupiedPanels: PanelObstacle[] = [],
  gap = 12,
): PanelPosition | null {
  const { width: viewportWidth, height: viewportHeight } = getViewportSize();
  const margin = 12;
  const centerX = target.left + target.width / 2;
  const centerY = target.top + target.height / 2;
  const candidates: PanelPosition[] = [
    { placement: 'right', left: target.left + target.width + gap, top: centerY - panelHeight / 2 },
    { placement: 'left', left: target.left - panelWidth - gap, top: centerY - panelHeight / 2 },
    { placement: 'bottom', left: centerX - panelWidth / 2, top: target.top + target.height + gap },
    { placement: 'top', left: centerX - panelWidth / 2, top: target.top - panelHeight - gap },
  ];

  const validCandidates = candidates.flatMap((candidate) => {
    const left = clamp(candidate.left, margin, viewportWidth - panelWidth - margin);
    const top = clamp(candidate.top, margin, viewportHeight - panelHeight - margin);
    const overlapWidth = Math.max(
      0,
      Math.min(left + panelWidth, target.left + target.width) - Math.max(left, target.left),
    );
    const overlapHeight = Math.max(
      0,
      Math.min(top + panelHeight, target.top + target.height) - Math.max(top, target.top),
    );
    if (overlapWidth > 0  && overlapHeight > 0) return [];

    const overlapsPanel = occupiedPanels.some((panel) => (
      left < panel.right
       && left + panelWidth > panel.left
       && top < panel.bottom
       && top + panelHeight > panel.top
    ));
    if (overlapsPanel) return [];

    const overflow = Math.abs(left - candidate.left) + Math.abs(top - candidate.top);
    return [{ ...candidate, left, top, overflow }];
  });

  validCandidates.sort((first, second) => first.overflow - second.overflow);
  const best = validCandidates[0] ?? candidates
    .map((candidate) => ({
      ...candidate,
      left: clamp(candidate.left, margin, viewportWidth - panelWidth - margin),
      top: clamp(candidate.top, margin, viewportHeight - panelHeight - margin),
      overflow: Math.abs(candidate.left - clamp(candidate.left, margin, viewportWidth - panelWidth - margin))
        + Math.abs(candidate.top - clamp(candidate.top, margin, viewportHeight - panelHeight - margin)),
    }))
    .sort((first, second) => first.overflow - second.overflow)[0];
  return best
    ? { left: best.left, top: best.top, placement: best.placement }
    : null;
}

function centersPanel(panel: HTMLElement): PanelPosition {
  const { width, height } = getViewportSize();
  const rect = panel.getBoundingClientRect();
  return {
    left: clamp((width - rect.width) / 2, 12, width - rect.width - 12),
    top: clamp((height - rect.height) / 2, 12, height - rect.height - 12),
    placement: 'bottom',
  };
}

function edgePanelPosition(panel: HTMLElement, obstacles: PanelObstacle[]): PanelPosition {
  const { width: viewportWidth } = getViewportSize();
  const margin = 12;
  const top = 12;
  const { width: panelWidth, height: panelHeight } = panel.getBoundingClientRect();
  const candidates: PanelPosition[] = [
    { top, left: margin, placement: 'left' },
    { top, left: Math.max(margin, viewportWidth - panelWidth - margin), placement: 'right' },
  ];
  const overlapArea = (position: PanelPosition) => {
    const right = position.left + panelWidth;
    return obstacles.reduce((total, obstacle) => {
      const horizontalOverlap = Math.max(
        0,
        Math.min(right, obstacle.right) - Math.max(position.left, obstacle.left),
      );
      const verticalOverlap = Math.max(
        0,
        Math.min(top + panelHeight, obstacle.bottom)
          - Math.max(top, obstacle.top),
      );
      return total + horizontalOverlap * verticalOverlap;
    }, 0);
  };
  const [leftPosition, rightPosition] = candidates;
  return overlapArea(leftPosition) < overlapArea(rightPosition) ? leftPosition : rightPosition;
}

function getArrowLine(
  target: TargetBounds,
  panel: DOMRect,
  offset = 0,
): ArrowLine {
  const targetCenterX = target.left + target.width / 2;
  const panelCenterX = panel.left + panel.width / 2;
  const panelCenterY = panel.top + panel.height / 2;
  const panelIsLeft = panelCenterX < targetCenterX;
  const startY = clamp(panelCenterY + offset, panel.top + 4, panel.bottom - 4);
  const horizontalInset = Math.min(target.width / 2, Math.max(16, target.width * 0.25));
  const verticalInset = Math.min(target.height / 2, 24);
  return {
    startX: panelIsLeft ? panel.right : panel.left,
    startY,
    endX: panelIsLeft ? target.left + horizontalInset : target.left + target.width - horizontalInset,
    endY: clamp(startY, target.top + verticalInset, target.top + target.height - verticalInset),
  };
}

function getDownArrowLine(target: TargetBounds, panel: DOMRect): ArrowLine {
  const anchorX = clamp(panel.left, target.left + 4, target.left + target.width - 4);
  const panelAboveTarget = panel.bottom <= target.top;
  const targetAbovePanel = target.top + target.height <= panel.top;
  const startY = panelAboveTarget ? panel.bottom : targetAbovePanel ? panel.top : panel.bottom;
  const endY = panelAboveTarget ? target.top : targetAbovePanel ? target.top + target.height : target.top;
  return { startX: anchorX, startY, endX: anchorX, endY };
}

function equalCallouts(first: LocatedCallout[], second: LocatedCallout[]) {
  return first.length === second.length  && first.every((callout, index) => {
    const next = second[index];
    return callout.element === next.element
       && callout.annotation.target === next.annotation.target
       && callout.annotation.text === next.annotation.text
       && callout.bounds.top === next.bounds.top
       && callout.bounds.left === next.bounds.left
       && callout.bounds.width === next.bounds.width
       && callout.bounds.height === next.bounds.height;
  });
}

export function OnboardingGuide({
  role,
  page,
  initialStorageError = '',
  onDismiss,
  onCloseWithoutSaving,
}: {
  role: Extract<Role, 'student' | 'lecturer'>;
  page: GuidePageKey;
  initialStorageError?: string;
  onDismiss: () => string | null | Promise<string | null>;
  onCloseWithoutSaving: () => void;
}) {
  const [storageError, setStorageError] = useState(initialStorageError);
  const [locatedCallouts, setLocatedCallouts] = useState<LocatedCallout[]>([]);
  const [additionalSpotlights, setAdditionalSpotlights] = useState<TargetBounds[]>([]);
  const [targetUnavailable, setTargetUnavailable] = useState(false);
  const [calloutPositions, setCalloutPositions] = useState<PanelPosition[]>([]);
  const [annotationPositions, setAnnotationPositions] = useState<Array<AnnotationPosition | null>>([]);
  const [arrowLines, setArrowLines] = useState<ArrowLine[]>([]);
  const [viewportHeight, setViewportHeight] = useState(() => getViewportSize().height);
  const panelRef = useRef<HTMLElement>(null);
  const calloutMessageRefs = useRef<Array<HTMLElement | null>>([]);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const pinnedPanelPositionRef = useRef<{
    stepIndex: number;
    viewportWidth: number;
    viewportHeight: number;
    panelWidth: number;
    panelHeight: number;
  } | null>(null);
  const pageAtOpenRef = useRef(page);
  const routeTransitionAllowedRef = useRef(false);
  const roomTourPreviewActiveRef = useRef(false);
  const routeTransitionTimerRef = useRef<number | null>(null);
  const storageErrorRef = useRef(storageError);
  const dismissRef = useRef<() => Promise<void>>(async () => undefined);
  const onCloseWithoutSavingRef = useRef(onCloseWithoutSaving);
  const [monitorTourPage] = useState<GuidePageKey | null>(() => {
    if (role !== 'lecturer' || page !== 'exam-monitor' || !findTarget('teacher-exam-monitor-room')) {
      return null;
    }
    const activeTab = document.querySelector<HTMLElement>(
      '[data-guide-target="teacher-exam-monitor-tabs"]',
    )?.dataset.guideActiveTab;
    return activeTab === 'overview' ? 'exam-monitor-room' : 'exam-monitor-journal';
  });
  const tourPage = page === 'exam-monitor' ? monitorTourPage ?? page : page;
  const tour = getPageTour(role, tourPage);
  const steps = tour?.steps ?? EMPTY_GUIDE_STEPS;
  const [stepIndex, setStepIndex] = useState(() => getContextualStepIndex(steps));
  const currentStep = useMemo<GuideStep>(() => steps[stepIndex] ?? ({
    title: 'Hướng dẫn chưa sẵn sàng',
    purpose: 'Chưa có nội dung hướng dẫn cho trang này.',
    location: 'Trang hiện tại.',
    when: 'Hãy đóng hướng dẫn và tiếp tục sử dụng trang.',
    target: 'unconfigured-tour-target',
    icon: ArrowRight,
  }), [steps, stepIndex]);
  const annotations = useMemo(
    () => currentStep.annotations ?? [{ target: currentStep.target, text: currentStep.purpose }],
    [currentStep],
  );
  const pinPanelOnScroll = role === 'lecturer'  && page === 'exam-monitor';
  const compactConfirmationPanel = currentStep.target === 'teacher-exam-wizard-summary-info';
  const compactEvidencePanel = currentStep.target === 'teacher-exam-monitor-phone-demo-image';
  const compactWizardPanel = role === 'lecturer'
     && page === 'exam-monitor'
     && currentStep.target.startsWith('teacher-exam-wizard-');
  const compactMonitorPanel = pinPanelOnScroll;
  const compactTourPanel = compactConfirmationPanel || compactEvidencePanel || compactWizardPanel || compactMonitorPanel;
  const floatingCalloutMode = role === 'student'  && page === 'ai-chat'
     && getViewportSize().width > 900
     && annotations.some((annotation) => annotation.arrowDirection === 'down');
  const previousActionTarget = currentStep.previousActionTarget
    ? findTarget(currentStep.previousActionTarget)
    : null;
  const interactiveTargets = useMemo(() => [
    ...locatedCallouts.filter((callout) => callout.annotation.interactive).map((callout) => callout.element),
    ...(previousActionTarget ? [previousActionTarget] : []),
  ], [locatedCallouts, previousActionTarget]);
  const allowPageInteraction = interactiveTargets.length > 0;
  const targetBounds = locatedCallouts[0]?.bounds ?? null;
  const showPanel = locatedCallouts.length > 0 || targetUnavailable;

  useEffect(() => {
    const updateViewportHeight = () => {
      const { height } = getViewportSize();
      setViewportHeight((previous) => previous === height ? previous : height);
    };

    window.addEventListener('resize', updateViewportHeight);
    window.visualViewport?.addEventListener('resize', updateViewportHeight);
    return () => {
      window.removeEventListener('resize', updateViewportHeight);
      window.visualViewport?.removeEventListener('resize', updateViewportHeight);
    };
  }, []);

  storageErrorRef.current = storageError;
  onCloseWithoutSavingRef.current = onCloseWithoutSaving;

  useLayoutEffect(() => {
    if (page === pageAtOpenRef.current) return;
    if (routeTransitionAllowedRef.current) {
      pageAtOpenRef.current = page;
      setStepIndex(0);
      return;
    }
    onCloseWithoutSavingRef.current();
  }, [page, role]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const previousTarget = root.dataset.guideCurrentTarget;
    root.dataset.guideCurrentTarget = currentStep.target;
    return () => {
      if (root.dataset.guideCurrentTarget !== currentStep.target) return;
      if (previousTarget === undefined) delete root.dataset.guideCurrentTarget;
      else root.dataset.guideCurrentTarget = previousTarget;
    };
  }, [currentStep.target]);

  useEffect(() => {
    if (currentStep.target !== 'teacher-exam-wizard-summary-info') return undefined;
    const handleRoomCreated = () => {
      setStepIndex((index) => Math.min(index + 1, steps.length - 1));
    };
    window.addEventListener('teacher-exam-room-created', handleRoomCreated);
    return () => window.removeEventListener('teacher-exam-room-created', handleRoomCreated);
  }, [currentStep.target, steps.length]);

  useEffect(() => () => {
    if (roomTourPreviewActiveRef.current) {
      roomTourPreviewActiveRef.current = false;
      window.dispatchEvent(new Event('teacher-exam-room-tour-preview-end'));
    }
    if (routeTransitionTimerRef.current !== null) {
      window.clearTimeout(routeTransitionTimerRef.current);
    }
  }, []);

  const dismiss = async () => {
    try {
      const error = await onDismiss();
      if (error) {
        setStorageError(error);
        return;
      }
      if (roomTourPreviewActiveRef.current) {
        roomTourPreviewActiveRef.current = false;
        window.dispatchEvent(new Event('teacher-exam-room-tour-preview-end'));
      }
      setStorageError('');
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Không thể lưu trạng thái hướng dẫn.');
    }
  };
  dismissRef.current = dismiss;

  const close = () => {
    if (storageError) {
      if (roomTourPreviewActiveRef.current) {
        roomTourPreviewActiveRef.current = false;
        window.dispatchEvent(new Event('teacher-exam-room-tour-preview-end'));
      }
      onCloseWithoutSaving();
    }
    else void dismiss();
  };

  const advance = () => {
    if (stepIndex === steps.length - 1) {
      dismiss();
      return;
    }

    const advanceCallout = locatedCallouts.find(({ annotation }) => annotation.advanceOnNext);
    const actionTarget = advanceCallout
      ? (advanceCallout.annotation.nextActionTarget
        ? findTarget(advanceCallout.annotation.nextActionTarget)
        : advanceCallout.element)
      : null;
    if (advanceCallout  && actionTarget) {
      if (!actionTarget.matches(':disabled, [aria-disabled="true"]')) actionTarget.click();
      return;
    }

    if (role === 'lecturer'
       && page === 'exam-monitor'
       && currentStep.target === 'teacher-exam-wizard-summary-info') {
      roomTourPreviewActiveRef.current = true;
      window.dispatchEvent(new Event('teacher-exam-room-tour-preview'));
    }
    setStepIndex((index) => Math.min(index + 1, steps.length - 1));
  };

  const retreat = useCallback(() => {
    if (stepIndex === 0) return;

    if (
      role === 'lecturer'
       && page === 'exam-monitor'
       && currentStep.target === 'teacher-exam-monitor-room'
       && roomTourPreviewActiveRef.current
    ) {
      roomTourPreviewActiveRef.current = false;
      window.dispatchEvent(new Event('teacher-exam-room-tour-preview-back'));
    } else if (currentStep.previousActionTarget) {
      const actionTarget = findTarget(currentStep.previousActionTarget);
      if (actionTarget  && !actionTarget.matches(':disabled, [aria-disabled="true"]')) {
        actionTarget.click();
      }
    }

    setStepIndex((index) => Math.max(index - 1, 0));
  }, [currentStep, page, role, stepIndex]);

  useLayoutEffect(() => {
    setLocatedCallouts([]);
    setAdditionalSpotlights([]);
    setTargetUnavailable(false);
    setCalloutPositions([]);
    setAnnotationPositions([]);
    setArrowLines([]);
    pinnedPanelPositionRef.current = null;
  }, [currentStep]);

  useLayoutEffect(() => {
    let frameId = 0;
    let lastPrimaryTarget: HTMLElement | null = null;
    const updateTargets = () => {
      const foundTargets = annotations.map((annotation) => ({
        annotation,
        element: findTarget(annotation.target),
      })).filter((item): item is { annotation: GuideAnnotation; element: HTMLElement } => Boolean(item.element));
      const spotlightElements = [...new Set(
        annotations.flatMap((annotation) => annotation.spotlightTargets ?? [])
          .map(findTarget)
          .filter((element): element is HTMLElement => Boolean(element)),
      )];
      const primaryTarget = foundTargets[0]?.element ?? null;

      if (primaryTarget  && primaryTarget !== lastPrimaryTarget) {
        lastPrimaryTarget = primaryTarget;
        primaryTarget.scrollIntoView({
          block: getViewportSize().width <= 640 ? 'start' : 'nearest',
          inline: 'nearest',
        });
        scheduleUpdate();
        return;
      }

      const nextCallouts = foundTargets.flatMap(({ annotation, element }) => {
        const bounds = getTargetBounds(element, role === 'student' ? 0.72 : 0.45);
        return bounds ? [{ annotation, bounds, element }] : [];
      });
      const nextSpotlights = spotlightElements.flatMap((element) => {
        const bounds = getTargetBounds(element, role === 'student' ? 0.72 : 0.45);
        return bounds ? [bounds] : [];
      });
      setLocatedCallouts((previous) => equalCallouts(previous, nextCallouts) ? previous : nextCallouts);
      setAdditionalSpotlights((previous) => (
        previous.length === nextSpotlights.length
         && previous.every((bounds, index) => (
          bounds.top === nextSpotlights[index].top
           && bounds.left === nextSpotlights[index].left
           && bounds.width === nextSpotlights[index].width
           && bounds.height === nextSpotlights[index].height
        ))
          ? previous
          : nextSpotlights
      ));
      const requiredAnnotations = annotations.filter((annotation) => !annotation.optional);
      const locatedRequired = nextCallouts.filter((callout) => !callout.annotation.optional);
      setTargetUnavailable(locatedRequired.length < requiredAnnotations.length);
      resizeObserver?.disconnect();
      [document.documentElement, sidebar, navigation, ...nextCallouts.map((item) => item.element)]
        .concat(spotlightElements)
        .forEach((element) => {
          if (element) resizeObserver?.observe(element);
        });
    };
    const scheduleUpdate = () => {
      window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(updateTargets);
    };
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleUpdate);
    const mutationObserver = typeof MutationObserver === 'undefined' ? null : new MutationObserver(scheduleUpdate);
    const sidebar = document.querySelector<HTMLElement>('.app-sidebar');
    const navigation = document.querySelector<HTMLElement>('[data-guide-target="navigation"]');
    const pageContent = document.querySelector<HTMLElement>('.app-page-content');
    [sidebar, navigation].forEach((element) => {
      if (element) mutationObserver?.observe(element, { attributes: true, childList: true, subtree: true });
    });
    if (pageContent) mutationObserver?.observe(pageContent, { attributes: true, childList: true, subtree: true });
    scheduleUpdate();
    window.addEventListener('resize', scheduleUpdate);
    document.addEventListener('scroll', scheduleUpdate, true);
    window.visualViewport?.addEventListener('resize', scheduleUpdate);
    window.visualViewport?.addEventListener('scroll', scheduleUpdate);

    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener('resize', scheduleUpdate);
      document.removeEventListener('scroll', scheduleUpdate, true);
      window.visualViewport?.removeEventListener('resize', scheduleUpdate);
      window.visualViewport?.removeEventListener('scroll', scheduleUpdate);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [annotations, currentStep, role]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!showPanel || !panel) return;

    const updatePanelPositions = () => {
      const { width: viewportWidth, height: currentViewportHeight } = getViewportSize();
      const { width: panelWidth, height: panelHeight } = panel.getBoundingClientRect();
      const pinnedPosition = pinnedPanelPositionRef.current;
      if (
        pinPanelOnScroll
         && pinnedPosition?.stepIndex === stepIndex
         && pinnedPosition.viewportWidth === viewportWidth
         && pinnedPosition.viewportHeight === currentViewportHeight
         && pinnedPosition.panelWidth === panelWidth
         && pinnedPosition.panelHeight === panelHeight
      ) {
        return;
      }
      if (pinPanelOnScroll) {
        const obstacles = [
          ...locatedCallouts.map(({ bounds }) => bounds),
          ...additionalSpotlights,
        ].map((bounds) => ({
          left: bounds.left,
          right: bounds.left + bounds.width,
          top: bounds.top,
          bottom: bounds.top + bounds.height,
        }));
        const position = edgePanelPosition(panel, obstacles);
        setCalloutPositions([position]);
        if (locatedCallouts.length > 0) {
          pinnedPanelPositionRef.current = {
            stepIndex,
            viewportWidth,
            viewportHeight: currentViewportHeight,
            panelWidth,
            panelHeight,
          };
        }
        return;
      }
      if (floatingCalloutMode) {
        setCalloutPositions([{ top: 12, left: 12, placement: 'bottom' }]);
        return;
      }
      if (locatedCallouts.length === 0) {
        setCalloutPositions([centersPanel(panel)]);
        return;
      }

      const rect = panel.getBoundingClientRect();
      const targetObstacles = locatedCallouts.slice(1).map(({ bounds }) => ({
        left: bounds.left,
        right: bounds.left + bounds.width,
        top: bounds.top,
        bottom: bounds.top + bounds.height,
      }));
      const spotlightObstacles = additionalSpotlights.map((bounds) => ({
        left: bounds.left,
        right: bounds.left + bounds.width,
        top: bounds.top,
        bottom: bounds.top + bounds.height,
      }));
      const panelGap = compactConfirmationPanel ? 12 : locatedCallouts.length > 1 ? 36 : 12;
      const position = panelPositionForTarget(
        locatedCallouts[0].bounds,
        rect.width,
        rect.height,
        [...targetObstacles, ...spotlightObstacles],
        panelGap,
      )
        ?? centersPanel(panel);
      setCalloutPositions([position]);
    };

    updatePanelPositions();
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updatePanelPositions);
    resizeObserver?.observe(panel);
    window.addEventListener('resize', updatePanelPositions);
    window.visualViewport?.addEventListener('resize', updatePanelPositions);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', updatePanelPositions);
      window.visualViewport?.removeEventListener('resize', updatePanelPositions);
    };
  }, [additionalSpotlights, compactConfirmationPanel, floatingCalloutMode, locatedCallouts, pinPanelOnScroll, showPanel, stepIndex]);

  useLayoutEffect(() => {
    if (!floatingCalloutMode) {
      setAnnotationPositions([]);
      return;
    }

    const { width: viewportWidth, height: currentViewportHeight } = getViewportSize();
    const nextPositions = locatedCallouts.map((callout, index) => {
      const message = calloutMessageRefs.current[index];
      if (!message) return null;
      const rect = message.getBoundingClientRect();
      const left = clamp(
        callout.bounds.left + (callout.annotation.calloutOffsetX ?? 0),
        8,
        viewportWidth - rect.width - 8,
      );
      const top = clamp(
        callout.bounds.top - rect.height - 12,
        12,
        currentViewportHeight - rect.height - 12,
      );
      return { top, left };
    });
    setAnnotationPositions((previous) => (
      previous.length === nextPositions.length
       && previous.every((position, index) => (
        position?.top === nextPositions[index]?.top
         && position?.left === nextPositions[index]?.left
      ))
        ? previous
        : nextPositions
    ));
  }, [floatingCalloutMode, locatedCallouts, stepIndex, viewportHeight]);

  useLayoutEffect(() => {
    const nextLines = locatedCallouts.flatMap((callout, index) => {
      const messagePanel = calloutMessageRefs.current[index];
      if (!messagePanel || callout.annotation.visualOnly) return [];
      const panelRect = messagePanel.getBoundingClientRect();
      if (callout.annotation.arrowDirection === 'down'  && floatingCalloutMode) {
        return [getDownArrowLine(callout.bounds, panelRect)];
      }
      const separation = index - (locatedCallouts.length - 1) / 2;
      return [getArrowLine(callout.bounds, panelRect, separation * 8)];
    });
    setArrowLines(nextLines);
  }, [annotationPositions, calloutPositions, floatingCalloutMode, locatedCallouts]);

  useEffect(() => {
    const root = document.getElementById('root');
    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

    const markAllowedInteraction = () => {
      routeTransitionAllowedRef.current = true;
      if (routeTransitionTimerRef.current !== null) {
        window.clearTimeout(routeTransitionTimerRef.current);
      }
      routeTransitionTimerRef.current = window.setTimeout(() => {
        routeTransitionAllowedRef.current = false;
        routeTransitionTimerRef.current = null;
      }, 700);
    };
    const isAllowedInteraction = (target: EventTarget | null) => (
      target instanceof Node
       && interactiveTargets.some((element) => element === target || element.contains(target))
    );
    const onPointerDown = (event: PointerEvent) => {
      if (panelRef.current?.contains(event.target as Node)) return;
      if (isAllowedInteraction(event.target)) {
        markAllowedInteraction();
        return;
      }
      if (root?.contains(event.target as Node)) {
        event.stopImmediatePropagation();
      }
    };
    const onClick = (event: MouseEvent) => {
      if (panelRef.current?.contains(event.target as Node)) return;
      if (isAllowedInteraction(event.target)) {
        markAllowedInteraction();
        const callout = locatedCallouts.find(({ element, annotation }) => (
          annotation.interactive
           && annotation.advanceOnInteraction
           && (element === event.target || element.contains(event.target as Node))
        ));
        if (callout) {
          const interactionPage = pageAtOpenRef.current;
          window.setTimeout(() => {
            if (pageAtOpenRef.current === interactionPage) {
              setStepIndex((index) => callout.annotation.advanceToStep
                ? Math.max(0, Math.min(callout.annotation.advanceToStep - 1, steps.length - 1))
                : Math.min(index + 1, steps.length - 1));
            }
          }, 0);
        }
        return;
      }
      if (root?.contains(event.target as Node)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      if (panelRef.current?.contains(event.target as Node) || isAllowedInteraction(event.target)) return;
      if (root?.contains(event.target as Node)  && event.target instanceof HTMLElement) {
        event.stopImmediatePropagation();
        event.target.blur();
        closeButtonRef.current?.focus();
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (storageErrorRef.current) onCloseWithoutSavingRef.current();
        else {
          void dismissRef.current();
        }
        return;
      }

      const panel = panelRef.current;
      if (!panel) return;

      if (event.key === 'Tab') {
        const focusableSelector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
        const panelFocusable = [...panel.querySelectorAll<HTMLElement>(
          focusableSelector,
        )].filter((element) => isVisible(element));
        const targetFocusable = interactiveTargets.flatMap((target) => [
          ...(target.matches(focusableSelector) ? [target] : []),
          ...target.querySelectorAll<HTMLElement>(focusableSelector),
        ]).filter((element) => isVisible(element));
        const focusable = [...new Set([...panelFocusable, ...targetFocusable])];
        if (focusable.length === 0) {
          event.preventDefault();
          panel.focus();
          return;
        }
        const activeIndex = focusable.indexOf(document.activeElement as HTMLElement);
        if (event.shiftKey  && activeIndex <= 0) {
          event.preventDefault();
          focusable[focusable.length - 1].focus();
        } else if (!event.shiftKey  && activeIndex === focusable.length - 1) {
          event.preventDefault();
          focusable[0].focus();
        } else if (activeIndex === -1) {
          event.preventDefault();
          (event.shiftKey ? focusable[focusable.length - 1] : focusable[0]).focus();
        }
        return;
      }

      if (!panel.contains(document.activeElement)) return;
      if (event.key === 'ArrowRight'  && stepIndex < steps.length - 1) {
        setStepIndex((index) => index + 1);
      } else if (event.key === 'ArrowLeft'  && stepIndex > 0) {
        retreat();
      }
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('keydown', onKeyDown, true);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [allowPageInteraction, interactiveTargets, locatedCallouts, retreat, stepIndex, steps.length]);

  useEffect(() => {
    if (showPanel) window.requestAnimationFrame(() => closeButtonRef.current?.focus());
  }, [showPanel]);

  const mobileViewport = getViewportSize().width <= 640;
  const mobilePanelSpace = pinPanelOnScroll
    ? viewportHeight - 24
    : targetBounds
    ? Math.max(
      targetBounds.top - 24,
      viewportHeight - targetBounds.top - targetBounds.height - 36,
    )
    : viewportHeight - 24;
  const maxPanelHeight = mobileViewport
    ? Math.min(viewportHeight - 24, viewportHeight * 0.55, mobilePanelSpace)
    : viewportHeight - 24;
  const primaryPanelPosition = calloutPositions[0] ?? { top: 12, left: 12, placement: 'bottom' as const };
  const viewportSize = getViewportSize();

  const guide = (
    <>
      <svg
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[130] h-full w-full"
        viewBox={`0 0 ${viewportSize.width} ${viewportSize.height}`}
        preserveAspectRatio="none"
      >
          <defs>
            <mask id="onboarding-spotlight-mask" maskUnits="userSpaceOnUse" x="0" y="0" width={viewportSize.width} height={viewportSize.height}>
              <rect width={viewportSize.width} height={viewportSize.height} fill="white" />
              {locatedCallouts.map((callout, index) => (
                <rect
                  key={`${callout.annotation.target}-${index}`}
                  x={callout.bounds.left}
                  y={callout.bounds.top}
                  width={callout.bounds.width}
                  height={callout.bounds.height}
                  rx="12"
                  fill="black"
                />
              ))}
              {additionalSpotlights.map((bounds, index) => (
                <rect
                  key={`extra-${index}`}
                  x={bounds.left}
                  y={bounds.top}
                  width={bounds.width}
                  height={bounds.height}
                  rx="12"
                  fill="black"
                />
              ))}
            </mask>
          </defs>
          <rect width="100%" height="100%" fill="#020617" opacity="0.75" mask="url(#onboarding-spotlight-mask)" />
      </svg>
      {locatedCallouts.map((callout, index) => (
        <div
          key={`spotlight-${callout.annotation.target}-${index}`}
          aria-hidden="true"
          className="pointer-events-none fixed z-[131] rounded-xl border-2 border-blue-400 bg-blue-300/10 shadow-[0_0_0_4px_rgba(59,130,246,0.28)]"
          style={{
            top: callout.bounds.top,
            left: callout.bounds.left,
            width: callout.bounds.width,
            height: callout.bounds.height,
          }}
        />
      ))}
      {additionalSpotlights.map((bounds, index) => (
        <div
          key={`extra-spotlight-${index}`}
          aria-hidden="true"
          className="pointer-events-none fixed z-[131] rounded-xl border-2 border-blue-400 bg-blue-300/10 shadow-[0_0_0_4px_rgba(59,130,246,0.28)]"
          style={{
            top: bounds.top,
            left: bounds.left,
            width: bounds.width,
            height: bounds.height,
          }}
        />
      ))}
      {arrowLines.length > 0  && (
        <svg aria-hidden="true" className="pointer-events-none fixed inset-0 z-[132] h-full w-full overflow-visible">
          <defs>
            <marker id="onboarding-arrowhead" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
              <path d="M 0 0 L 6 3 L 0 6 z" fill="#2563eb" />
            </marker>
          </defs>
          {arrowLines.map((arrowLine, index) => (
            <path
              key={`arrow-${index}`}
              d={`M ${arrowLine.startX} ${arrowLine.startY} L ${arrowLine.endX} ${arrowLine.endY}`}
              fill="none"
              stroke="#2563eb"
              strokeWidth="2"
              strokeLinecap="round"
              markerEnd="url(#onboarding-arrowhead)"
            />
          ))}
        </svg>
      )}
      {showPanel  && <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-title"
        tabIndex={-1}
        className={`fixed z-[133] flex ${pinPanelOnScroll ? 'w-[min(15rem,calc(100vw-1.5rem))]' : compactEvidencePanel ? 'w-[min(14rem,calc(100vw-1.5rem))]' : 'w-[min(25rem,calc(100vw-1.5rem))]'} flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-slate-950/30`}
        style={{
          top: primaryPanelPosition.top,
          left: primaryPanelPosition.left,
          maxHeight: `${maxPanelHeight}px`,
        }}
      >
        <header className={`flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-blue-50 via-white to-violet-50 ${compactTourPanel ? 'px-3 py-2' : 'items-start gap-4 px-4 py-3.5'}`}>
          {compactTourPanel
            ? (
              <div className="flex min-w-0 items-center gap-2">
                <p className="shrink-0 text-[0.625rem] font-bold uppercase tracking-[0.08em] text-blue-600">
                  Bước {stepIndex + 1}/{steps.length}
                </p>
                <h2 id="onboarding-title" className={`min-w-0 font-bold leading-tight text-slate-900 ${compactEvidencePanel ? 'text-sm' : 'text-base'}`}>
                  {currentStep.title}
                </h2>
              </div>
            )
            : (
              <div>
                <p className="text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-blue-600">
                  Bước {stepIndex + 1}/{steps.length}
                </p>
                <h2 id="onboarding-title" className="mt-0.5 text-xl font-bold leading-tight text-slate-900">
                  {currentStep.title}
                </h2>
              </div>
            )}
          <button
            ref={closeButtonRef}
            type="button"
            onClick={close}
            aria-label="Đóng hướng dẫn"
            className="shrink-0 rounded-md p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>
        <div className={`overflow-y-auto bg-slate-50/70 ${compactTourPanel ? 'px-3 py-2' : 'px-4 py-4'}`}>
          {!floatingCalloutMode  && (
            <div aria-live="polite" className={compactWizardPanel ? 'space-y-2' : compactTourPanel ? 'space-y-0.5' : 'space-y-2'}>
              {(locatedCallouts.length
                ? locatedCallouts
                : [{ annotation: annotations[0] ?? { target: currentStep.target, text: currentStep.purpose }, bounds: null, element: null }]
              ).map((callout, index) => (
                <p
                  key={`${callout.annotation.target}-${index}`}
                  ref={callout.bounds ? (element) => { calloutMessageRefs.current[index] = element; } : undefined}
                  className={compactWizardPanel
                    ? 'rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm leading-5 text-slate-600 shadow-sm'
                    : compactMonitorPanel
                    ? 'text-sm leading-5 text-slate-600'
                    : compactTourPanel
                      ? 'text-xs leading-4 text-slate-600'
                      : 'rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm leading-5 text-slate-600'}
                >
                  {callout.annotation.text}
                </p>
              ))}
            </div>
          )}
          {targetUnavailable  && (
            <p role="status" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm leading-5 text-amber-900">
              {locatedCallouts.length
                ? 'Một số mục chưa hiển thị; có thể tiếp tục với các mục đang được làm nổi bật.'
                : 'Mục này chưa hiển thị hoặc không đủ chỗ để làm nổi bật. Bạn vẫn có thể xem tiếp hướng dẫn.'}
            </p>
          )}
          {storageError  && <p role="status" className="mt-3 text-sm leading-5 text-amber-800">{storageError}</p>}
        </div>
        <footer className={`flex shrink-0 items-center justify-between border-t border-slate-100 bg-white ${compactMonitorPanel ? 'gap-1 px-2 py-2' : compactTourPanel ? 'gap-3 px-3 py-2' : 'gap-3 px-4 py-3'}`}>
          {!compactEvidencePanel  && (
            <button type="button" onClick={dismiss} className={`${compactMonitorPanel ? 'text-xs' : 'text-sm'} font-medium text-slate-500 underline underline-offset-2`}>
              Bỏ qua
            </button>
          )}
          <div className={`flex items-center ${compactMonitorPanel ? 'gap-1' : 'gap-2'}`}>
            <button
              type="button"
              onClick={retreat}
              disabled={stepIndex === 0}
              className={`inline-flex items-center rounded-lg border border-slate-200 font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 ${compactMonitorPanel ? 'gap-0.5 px-2 py-1.5 text-xs' : 'gap-1 px-3 py-2 text-sm'}`}
            >
              <ArrowLeft className={compactMonitorPanel ? 'h-3 w-3' : 'h-4 w-4'} aria-hidden="true" /> Trước
            </button>
            <button
              type="button"
              onClick={advance}
              className={`inline-flex items-center rounded-lg bg-blue-600 font-semibold text-white transition hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 ${compactMonitorPanel ? 'gap-0.5 px-2 py-1.5 text-xs' : 'gap-1 px-3 py-2 text-sm'}`}
            >
              {stepIndex === steps.length - 1
                ? <><Check className={compactMonitorPanel ? 'h-3 w-3' : 'h-4 w-4'} aria-hidden="true" /> Hoàn tất</>
                : <>Tiếp <ArrowRight className={compactMonitorPanel ? 'h-3 w-3' : 'h-4 w-4'} aria-hidden="true" /></>}
            </button>
          </div>
        </footer>
        {storageError  && (
          <button type="button" onClick={onCloseWithoutSaving} className="border-t border-amber-100 px-4 py-2 text-sm font-medium text-slate-600 underline underline-offset-2">
            Đóng, không lưu
          </button>
        )}
      </aside>}
      {floatingCalloutMode  && locatedCallouts.map((callout, index) => {
        const position = annotationPositions[index];
        const width = callout.annotation.calloutWidth ?? 200;
        const fallbackLeft = clamp(
          callout.bounds.left + (callout.annotation.calloutOffsetX ?? 0),
          8,
          viewportSize.width - width - 8,
        );
        return (
          <p
            key={`annotation-${callout.annotation.target}`}
            ref={(element) => { calloutMessageRefs.current[index] = element; }}
            className="fixed z-[134] rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm leading-5 text-slate-600 shadow-lg shadow-slate-950/15"
            style={{
              top: position?.top ?? Math.max(12, callout.bounds.top - 100),
              left: position?.left ?? fallbackLeft,
              width,
            }}
          >
            {callout.annotation.text}
          </p>
        );
      })}
    </>
  );

  return createPortal(guide, document.body);
}
