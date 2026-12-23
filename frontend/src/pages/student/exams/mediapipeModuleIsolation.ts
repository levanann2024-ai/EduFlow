const MEDIAPIPE_GLOBALS = ['Module', 'ModuleFactory'] as const;

export async function withIsolatedMediaPipeGlobals<T>(
  operation: () => Promise<T>,
): Promise<T> {
  const originalDescriptors = new Map<string, PropertyDescriptor | undefined>();

  try {
    for (const name of MEDIAPIPE_GLOBALS) {
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
      originalDescriptors.set(name, descriptor);

      if (!descriptor) continue;
      if (!descriptor.configurable  && (!('value' in descriptor) || !descriptor.writable)) {
        throw new Error(`Cannot isolate the existing MediaPipe global "${name}".`);
      }

      Object.defineProperty(globalThis, name, descriptor.configurable
        ? {
          configurable: true,
          enumerable: descriptor.enumerable,
          writable: true,
          value: undefined,
        }
        : { ...descriptor, value: undefined });
    }

    return await operation();
  } finally {
    for (const name of MEDIAPIPE_GLOBALS) {
      const original = originalDescriptors.get(name);
      if (original) {
        Object.defineProperty(globalThis, name, original);
        continue;
      }

      const current = Object.getOwnPropertyDescriptor(globalThis, name);
      if (current?.configurable) {
        Reflect.deleteProperty(globalThis, name);
      } else if (current  && 'value' in current  && current.writable) {
        Reflect.set(globalThis, name, undefined);
      }
    }
  }
}
