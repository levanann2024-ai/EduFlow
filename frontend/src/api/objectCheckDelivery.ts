export async function lookupAmbiguousObjectCheck<T extends { eventId: string }>(
  expectedEventId: string,
  lookup: () => Promise<T>,
): Promise<T> {
  const event = await lookup();
  if (event.eventId !== expectedEventId) {
    throw new Error('Status lookup did not return the matching object-check event.');
  }
  return event;
}
