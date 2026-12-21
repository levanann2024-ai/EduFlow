export interface PendingChatRequest {
  signature: string;
  idempotencyKey: string;
  optimisticMessageId: string;
}

export function getPendingChatRequest(
  current: PendingChatRequest | null,
  signature: string,
): PendingChatRequest {
  if (current?.signature === signature) return current;
  return {
    signature,
    idempotencyKey: crypto.randomUUID(),
    optimisticMessageId: `u${crypto.randomUUID()}`,
  };
}
