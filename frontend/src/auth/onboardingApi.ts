import { authenticatedFetch } from './authApi';

interface OnboardingResponse {
  success: boolean;
  message?: string;
  completedPageKeys?: unknown;
}

async function readResponse(response: Response): Promise<OnboardingResponse> {
  let body: OnboardingResponse;
  try {
    body = await response.json() as OnboardingResponse;
  } catch {
    throw new Error('Máy chủ trả về trạng thái hướng dẫn không hợp lệ.');
  }
  if (!response.ok || !body.success) {
    throw new Error(body.message || 'Không thể đồng bộ trạng thái hướng dẫn.');
  }
  return body;
}

export async function fetchOnboardingProgress(): Promise<string[]> {
  const response = await authenticatedFetch('/api/auth/onboarding-progress');
  const body = await readResponse(response);
  if (!Array.isArray(body.completedPageKeys)
    || !body.completedPageKeys.every((pageKey) => (
      typeof pageKey === 'string'
       && pageKey.length <= 80
       && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(pageKey)
    ))) {
    throw new Error('Máy chủ trả về danh sách hướng dẫn không hợp lệ.');
  }
  return [...new Set(body.completedPageKeys)];
}

export async function completeOnboardingPage(pageKey: string): Promise<void> {
  const response = await authenticatedFetch(`/api/auth/onboarding-progress/${encodeURIComponent(pageKey)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  await readResponse(response);
}
