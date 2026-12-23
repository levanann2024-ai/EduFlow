import { isLessonEditorDocument, type LessonEditorDocument } from '@/types/lessonEditor';

export type LessonEditorAutosaveSnapshot = {
  version: 1;
  title: string;
  editorDocument: LessonEditorDocument;
  draftId?: string;
  savedAt: number;
};

type StoredLessonEditorAutosave = {
  key: string;
  snapshot: LessonEditorAutosaveSnapshot;
};

const databaseName = 'eduflow-local-drafts';
const databaseVersion = 1;
const storeName = 'lesson-editor-drafts';
let databasePromise: Promise<IDBDatabase> | null = null;

export function getLessonEditorAutosaveKey(userId: string, draftId?: string): string {
  return `eduflow.lesson-editor-autosave.v1:${userId}:${draftId ?? 'new'}`;
}

function validateLessonEditorAutosave(value: unknown): LessonEditorAutosaveSnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Bản tự lưu bài giảng không hợp lệ.');
  }
  const snapshot = value as Record<string, unknown>;
  if (snapshot.version !== 1
    || typeof snapshot.title !== 'string'
    || !isLessonEditorDocument(snapshot.editorDocument)
    || (snapshot.draftId !== undefined  && typeof snapshot.draftId !== 'string')
    || typeof snapshot.savedAt !== 'number'
    || !Number.isFinite(snapshot.savedAt)) {
    throw new Error('Bản tự lưu bài giảng không hợp lệ.');
  }

  return {
    version: 1,
    title: snapshot.title,
    editorDocument: snapshot.editorDocument,
    ...(typeof snapshot.draftId === 'string' ? { draftId: snapshot.draftId } : {}),
    savedAt: snapshot.savedAt,
  };
}

function openDatabase(factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  if (!databasePromise) {
    databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(databaseName, databaseVersion);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(storeName)) {
          request.result.createObjectStore(storeName, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => reject(request.error ?? new Error('Không thể mở kho tự lưu bài giảng.'));
      request.onblocked = () => reject(new Error('Kho tự lưu bài giảng đang bị khóa bởi tab khác.'));
    }).catch((error: unknown) => {
      databasePromise = null;
      throw error;
    });
  }
  const pendingDatabase = databasePromise;
  if (!pendingDatabase) throw new Error('Không thể khởi tạo kho tự lưu bài giảng.');
  return pendingDatabase;
}

export function readLessonEditorAutosave(
  storage: Pick<Storage, 'getItem'>,
  key: string,
): LessonEditorAutosaveSnapshot | null {
  const raw = storage.getItem(key);
  if (!raw) return null;

  try {
    return validateLessonEditorAutosave(JSON.parse(raw));
  } catch {
    throw new Error('Bản tự lưu bài giảng bị lỗi định dạng hoặc không hợp lệ.');
  }
}

export function writeLessonEditorAutosave(
  storage: Pick<Storage, 'setItem'>,
  key: string,
  snapshot: Omit<LessonEditorAutosaveSnapshot, 'version' | 'savedAt'>,
): void {
  storage.setItem(key, JSON.stringify({
    version: 1,
    ...snapshot,
    savedAt: Date.now(),
  } satisfies LessonEditorAutosaveSnapshot));
}

export function clearLessonEditorAutosave(
  storage: Pick<Storage, 'removeItem'>,
  key: string,
): void {
  storage.removeItem(key);
}

export async function readIndexedDbLessonEditorAutosave(
  key: string,
  factory?: IDBFactory,
): Promise<LessonEditorAutosaveSnapshot | null> {
  if (!factory  && typeof indexedDB === 'undefined') {
    throw new Error('Trình duyệt này không hỗ trợ IndexedDB.');
  }
  const database = await openDatabase(factory);
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readonly');
    const request = transaction.objectStore(storeName).get(key) as IDBRequest<StoredLessonEditorAutosave | undefined>;
    let result: LessonEditorAutosaveSnapshot | null = null;
    request.onsuccess = () => {
      if (!request.result) return;
      if (request.result.key !== key) {
        reject(new Error('Khóa bản tự lưu IndexedDB không khớp.'));
        return;
      }
      try {
        result = validateLessonEditorAutosave(request.result.snapshot);
      } catch (error) {
        reject(error);
      }
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error ?? new Error('Không thể đọc bản tự lưu IndexedDB.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Đọc bản tự lưu IndexedDB đã bị hủy.'));
  });
}

export async function writeIndexedDbLessonEditorAutosave(
  key: string,
  snapshot: Omit<LessonEditorAutosaveSnapshot, 'version' | 'savedAt'>,
  factory?: IDBFactory,
): Promise<void> {
  if (!factory  && typeof indexedDB === 'undefined') {
    throw new Error('Trình duyệt này không hỗ trợ IndexedDB.');
  }
  const database = await openDatabase(factory);
  const stored: StoredLessonEditorAutosave = {
    key,
    snapshot: {
      version: 1,
      ...snapshot,
      savedAt: Date.now(),
    },
  };
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readwrite');
    transaction.objectStore(storeName).put(stored);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Không thể tự lưu bài giảng vào IndexedDB.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Tự lưu bài giảng vào IndexedDB đã bị hủy.'));
  });
}

export async function clearIndexedDbLessonEditorAutosave(
  key: string,
  factory?: IDBFactory,
): Promise<void> {
  if (!factory  && typeof indexedDB === 'undefined') {
    throw new Error('Trình duyệt này không hỗ trợ IndexedDB.');
  }
  const database = await openDatabase(factory);
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readwrite');
    transaction.objectStore(storeName).delete(key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Không thể xóa bản tự lưu IndexedDB.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Xóa bản tự lưu IndexedDB đã bị hủy.'));
  });
}
