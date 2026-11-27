import { ReadingHistoryItem } from '../types';

const DB_NAME = 'LeitorProDB_v1';
const DB_VERSION = 2;
const FILES_STORE = 'reading_history';
const META_STORE = 'reading_meta';
const LAST_ACTIVE_KEY = 'leitor_pro_last_active_book_id';

interface StoredBookRecord {
  id: string;
  fileName: string;
  fileType: 'pdf' | 'epub';
  fileSize: number;
  fileBlob: Blob;
  currentPage: number;
  totalPages: number;
  charOffset?: number;
  lastReadAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      dbPromise = null;
      reject(new Error('IndexedDB não é suportado neste navegador.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
      const db = (event.target as IDBOpenDBRequest).result;
      const tx = (event.target as IDBOpenDBRequest).transaction;

      if (!db.objectStoreNames.contains(FILES_STORE)) {
        const fileStore = db.createObjectStore(FILES_STORE, { keyPath: 'id' });
        fileStore.createIndex('lastReadAt', 'lastReadAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(META_STORE)) {
        const metaStore = db.createObjectStore(META_STORE, { keyPath: 'id' });
        metaStore.createIndex('lastReadAt', 'lastReadAt', { unique: false });

        // Migrate existing v1 metadata without loading all blobs into memory at once
        if (tx && db.objectStoreNames.contains(FILES_STORE)) {
          const fileStore = tx.objectStore(FILES_STORE);
          const cursorReq = fileStore.openCursor();
          cursorReq.onsuccess = (e: Event) => {
            const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
            if (cursor) {
              const rec = cursor.value as StoredBookRecord;
              const meta: ReadingHistoryItem = {
                id: rec.id,
                fileName: rec.fileName,
                fileType: rec.fileType,
                fileSize: rec.fileSize,
                currentPage: rec.currentPage || 1,
                totalPages: rec.totalPages || 0,
                charOffset: rec.charOffset || 0,
                lastReadAt: rec.lastReadAt || Date.now(),
              };
              metaStore.put(meta);
              cursor.continue();
            }
          };
        }
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });

  return dbPromise;
}

/**
 * Saves or updates a book in IndexedDB (binary blob + lightweight metadata)
 * and marks it as the last active book.
 */
export async function saveBookToHistory(
  file: File,
  currentPage: number,
  totalPages: number,
  charOffset = 0
): Promise<void> {
  try {
    const db = await openDB();
    const id = file.name;
    const fileType = file.name.split('.').pop()?.toLowerCase() === 'epub' ? 'epub' : 'pdf';
    const now = Date.now();

    const record: StoredBookRecord = {
      id,
      fileName: file.name,
      fileType,
      fileSize: file.size,
      fileBlob: file,
      currentPage: Math.max(1, currentPage),
      totalPages: Math.max(0, totalPages),
      charOffset: Math.max(0, charOffset),
      lastReadAt: now,
    };

    const meta: ReadingHistoryItem = {
      id,
      fileName: file.name,
      fileType,
      fileSize: file.size,
      currentPage: record.currentPage,
      totalPages: record.totalPages,
      charOffset: record.charOffset,
      lastReadAt: now,
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([FILES_STORE, META_STORE], 'readwrite');
      tx.objectStore(FILES_STORE).put(record);
      tx.objectStore(META_STORE).put(meta);

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    try {
      localStorage.setItem(LAST_ACTIVE_KEY, id);
    } catch {}
  } catch (err) {
    console.warn('Erro ao salvar livro no IndexedDB:', err);
  }
}

/**
 * Updates ONLY the lightweight metadata record (page, totalPages, charOffset, timestamp)
 * without touching or rewriting the multi-megabyte fileBlob!
 */
export async function updateReadingProgress(
  fileName: string,
  currentPage: number,
  totalPages?: number,
  charOffset?: number
): Promise<void> {
  if (!fileName) return;
  try {
    const db = await openDB();
    const id = fileName;

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readwrite');
      const store = tx.objectStore(META_STORE);
      const getReq = store.get(id);

      getReq.onsuccess = () => {
        const existing = getReq.result as ReadingHistoryItem | undefined;
        if (existing) {
          existing.currentPage = Math.max(1, currentPage);
          if (totalPages && totalPages > 0) {
            existing.totalPages = totalPages;
          }
          if (charOffset !== undefined) {
            existing.charOffset = Math.max(0, charOffset);
          }
          existing.lastReadAt = Date.now();
          const putReq = store.put(existing);
          putReq.onsuccess = () => resolve();
          putReq.onerror = () => reject(putReq.error);
        } else {
          resolve();
        }
      };

      getReq.onerror = () => reject(getReq.error);
    });

    try {
      localStorage.setItem(LAST_ACTIVE_KEY, id);
    } catch {}
  } catch (err) {
    console.warn('Erro ao atualizar progresso de leitura:', err);
  }
}

/**
 * Fast O(1) count of saved books without loading any file blobs into RAM.
 */
export async function getHistoryCount(): Promise<number> {
  try {
    const db = await openDB();
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readonly');
      const req = tx.objectStore(META_STORE).count();
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('Erro ao contar histórico:', err);
    return 0;
  }
}

/**
 * Retrieves all reading history metadata sorted by most recent (zero fileBlob memory overhead).
 */
export async function getAllHistory(): Promise<ReadingHistoryItem[]> {
  try {
    const db = await openDB();
    const allMeta = await new Promise<ReadingHistoryItem[]>((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readonly');
      const req = tx.objectStore(META_STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });

    return allMeta.sort((a, b) => b.lastReadAt - a.lastReadAt);
  } catch (err) {
    console.warn('Erro ao listar histórico:', err);
    return [];
  }
}

/**
 * Loads a specific book by its ID (merges latest metadata with stored fileBlob).
 */
export async function loadBookFromHistory(
  id: string
): Promise<{ file: File; meta: ReadingHistoryItem } | null> {
  try {
    const db = await openDB();
    const [record, metaRecord] = await new Promise<[StoredBookRecord | null, ReadingHistoryItem | null]>(
      (resolve, reject) => {
        const tx = db.transaction([FILES_STORE, META_STORE], 'readonly');
        const fileReq = tx.objectStore(FILES_STORE).get(id);
        const metaReq = tx.objectStore(META_STORE).get(id);
        let fileRes: StoredBookRecord | null = null;
        let metaRes: ReadingHistoryItem | null = null;

        fileReq.onsuccess = () => {
          fileRes = fileReq.result || null;
        };
        metaReq.onsuccess = () => {
          metaRes = metaReq.result || null;
        };
        tx.oncomplete = () => resolve([fileRes, metaRes]);
        tx.onerror = () => reject(tx.error);
      }
    );

    if (!record || !record.fileBlob) return null;

    const mergedMeta: ReadingHistoryItem = {
      id: record.id,
      fileName: record.fileName,
      fileType: record.fileType,
      fileSize: record.fileSize,
      currentPage: metaRecord?.currentPage ?? record.currentPage ?? 1,
      totalPages: metaRecord?.totalPages ?? record.totalPages ?? 0,
      charOffset: metaRecord?.charOffset ?? record.charOffset ?? 0,
      lastReadAt: metaRecord?.lastReadAt ?? record.lastReadAt ?? Date.now(),
    };

    const file = new File([record.fileBlob], record.fileName, {
      type: record.fileType === 'pdf' ? 'application/pdf' : 'application/epub+zip',
      lastModified: mergedMeta.lastReadAt,
    });

    try {
      localStorage.setItem(LAST_ACTIVE_KEY, id);
    } catch {}

    return { file, meta: mergedMeta };
  } catch (err) {
    console.warn('Erro ao carregar livro do histórico:', err);
    return null;
  }
}

/**
 * Retrieves the last active book or the most recently read book without scanning all blobs.
 */
export async function getLastReadBook(): Promise<{ file: File; meta: ReadingHistoryItem } | null> {
  try {
    let targetId = '';
    try {
      targetId = localStorage.getItem(LAST_ACTIVE_KEY) || '';
    } catch {}

    if (targetId) {
      const direct = await loadBookFromHistory(targetId);
      if (direct) return direct;
    }

    const allMeta = await getAllHistory();
    if (allMeta.length === 0) return null;

    return await loadBookFromHistory(allMeta[0].id);
  } catch (err) {
    console.warn('Erro ao recuperar último livro do IndexedDB:', err);
    return null;
  }
}

/**
 * Deletes a book record from both metadata and binary stores.
 */
export async function deleteBookFromHistory(id: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([FILES_STORE, META_STORE], 'readwrite');
      tx.objectStore(FILES_STORE).delete(id);
      tx.objectStore(META_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    try {
      const active = localStorage.getItem(LAST_ACTIVE_KEY);
      if (active === id) {
        localStorage.removeItem(LAST_ACTIVE_KEY);
      }
    } catch {}
  } catch (err) {
    console.warn('Erro ao deletar livro do histórico:', err);
  }
}

/**
 * Clears the entire reading history.
 */
export async function clearAllHistory(): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([FILES_STORE, META_STORE], 'readwrite');
      tx.objectStore(FILES_STORE).clear();
      tx.objectStore(META_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    try {
      localStorage.removeItem(LAST_ACTIVE_KEY);
    } catch {}
  } catch (err) {
    console.warn('Erro ao limpar histórico:', err);
  }
}
