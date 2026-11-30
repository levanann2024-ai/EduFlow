import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withIsolatedMediaPipeGlobals } from '../src/pages/student/exams/mediapipeModuleIsolation.ts';

test('isolates stale MediaPipe globals while the Tasks Vision loader runs', async () => {
  const originalModule = Object.getOwnPropertyDescriptor(globalThis, 'Module');
  const originalFactory = Object.getOwnPropertyDescriptor(globalThis, 'ModuleFactory');
  const faceMeshModule = { faceMeshRuntime: true };
  const previousFactory = () => 'previous';
  Object.defineProperty(globalThis, 'Module', {
    configurable: true,
    enumerable: false,
    writable: true,
    value: faceMeshModule,
  });
  Object.defineProperty(globalThis, 'ModuleFactory', {
    configurable: true,
    enumerable: false,
    writable: true,
    value: previousFactory,
  });

  try {
    await withIsolatedMediaPipeGlobals(async () => {
      assert.equal(globalThis.Module, undefined);
      assert.equal(globalThis.ModuleFactory, undefined);
      globalThis.ModuleFactory = () => 'tasks vision';
      assert.equal(globalThis.ModuleFactory(), 'tasks vision');
    });

    assert.equal(globalThis.Module, faceMeshModule);
    assert.equal(globalThis.ModuleFactory, previousFactory);
  } finally {
    if (originalModule) Object.defineProperty(globalThis, 'Module', originalModule);
    else Reflect.deleteProperty(globalThis, 'Module');
    if (originalFactory) Object.defineProperty(globalThis, 'ModuleFactory', originalFactory);
    else Reflect.deleteProperty(globalThis, 'ModuleFactory');
  }
});

test('restores isolated globals when model loading rejects', async () => {
  const originalModule = Object.getOwnPropertyDescriptor(globalThis, 'Module');
  const originalFactory = Object.getOwnPropertyDescriptor(globalThis, 'ModuleFactory');
  const faceMeshModule = { faceMeshRuntime: true };
  Object.defineProperty(globalThis, 'Module', {
    configurable: true,
    enumerable: false,
    writable: true,
    value: faceMeshModule,
  });

  try {
    await assert.rejects(
      withIsolatedMediaPipeGlobals(async () => {
        globalThis.ModuleFactory = () => undefined;
        throw new Error('model load failed');
      }),
      /model load failed/,
    );

    assert.equal(globalThis.Module, faceMeshModule);
    assert.equal(Object.hasOwn(globalThis, 'ModuleFactory'), Boolean(originalFactory));
  } finally {
    if (originalModule) Object.defineProperty(globalThis, 'Module', originalModule);
    else Reflect.deleteProperty(globalThis, 'Module');
    if (originalFactory) Object.defineProperty(globalThis, 'ModuleFactory', originalFactory);
    else Reflect.deleteProperty(globalThis, 'ModuleFactory');
  }
});

test('hides a frozen Face Mesh Module while Tasks Vision initializes', async () => {
  const originalModule = Object.getOwnPropertyDescriptor(globalThis, 'Module');
  const faceMeshModule = Object.freeze({ filter: () => 'face mesh runtime' });
  Object.defineProperty(globalThis, 'Module', {
    configurable: true,
    enumerable: false,
    writable: false,
    value: faceMeshModule,
  });

  try {
    await withIsolatedMediaPipeGlobals(async () => {
      assert.equal(globalThis.Module, undefined);
      globalThis.Module = { filter: () => 'tasks vision runtime' };
      assert.equal(globalThis.Module.filter(), 'tasks vision runtime');
    });

    assert.equal(globalThis.Module, faceMeshModule);
    assert.equal(Object.getOwnPropertyDescriptor(globalThis, 'Module').writable, false);
    assert.equal(globalThis.Module.filter(), 'face mesh runtime');
  } finally {
    if (originalModule) Object.defineProperty(globalThis, 'Module', originalModule);
    else Reflect.deleteProperty(globalThis, 'Module');
  }
});
