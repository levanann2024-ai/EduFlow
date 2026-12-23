import type { Role } from '@/types';

const ONBOARDING_VERSION = 'v2';
const LEGACY_ONBOARDING_VERSION = 'v1';

function onboardingKey(userId: string, role: Role) {
  return `eduflow-onboarding-${ONBOARDING_VERSION}:${role}:${userId}`;
}

function legacyOnboardingKey(userId: string, role: Role) {
  return `eduflow-onboarding-${LEGACY_ONBOARDING_VERSION}:${role}:${userId}`;
}

function isPageKey(value: unknown): value is string {
  return typeof value === 'string'
     && value.length <= 80
     && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

export function readLocalOnboardingProgress(userId: string, role: Role) {
  try {
    const stored = localStorage.getItem(onboardingKey(userId, role));
    if (!stored) {
      const legacyCompleted = localStorage.getItem(legacyOnboardingKey(userId, role)) === 'completed';
      return { completedPageKeys: legacyCompleted ? ['dashboard'] : [], error: '' };
    }
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed) || !parsed.every(isPageKey)) {
      throw new Error('Dữ liệu hướng dẫn đã lưu không đúng định dạng.');
    }
    return { completedPageKeys: [...new Set(parsed)], error: '' };
  } catch (error) {
    return {
      completedPageKeys: [] as string[],
      error: error instanceof Error ? error.message : 'Không thể đọc trạng thái hướng dẫn trên thiết bị này.',
    };
  }
}

export function saveLocalOnboardingCompletion(userId: string, role: Role, pageKey: string) {
  if (!isPageKey(pageKey)) return 'Trang hướng dẫn không hợp lệ.';
  try {
    const current = readLocalOnboardingProgress(userId, role);
    if (current.error) return current.error;
    const completedPageKeys = new Set(current.completedPageKeys);
    completedPageKeys.add(pageKey);
    localStorage.setItem(onboardingKey(userId, role), JSON.stringify([...completedPageKeys]));
    return '';
  } catch (error) {
    return error instanceof Error ? error.message : 'Không thể lưu trạng thái hướng dẫn trên thiết bị này.';
  }
}
