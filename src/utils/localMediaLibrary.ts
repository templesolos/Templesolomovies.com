export type LocalMediaKind = 'video' | 'audio';

export interface LocalMediaItem {
  id: string;
  name: string;
  title: string;
  kind: LocalMediaKind;
  mimeType: string;
  sizeBytes: number;
  lastModified: number;
  folderId?: string;
  folderName?: string;
  file?: File;
  handle?: FileSystemFileHandle;
}

export interface LinkedFolderState {
  id: string;
  name: string;
  needsPermission: boolean;
  fileCount: number;
  handle?: FileSystemDirectoryHandle;
}

interface StoredFolderRecord {
  id: string;
  name: string;
  addedAt: number;
  handle: FileSystemDirectoryHandle;
}

interface FileSystemPermissionHandle {
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

const DB_NAME = 'tsm_phone_media_db_v1';
const DB_VERSION = 1;
const STORE_FOLDERS = 'folders';

const VIDEO_EXT_RE = /\.(mp4|webm|mkv|mov|m4v|3gp|avi|mpeg|mpg|ts|ogv)$/i;
const AUDIO_EXT_RE = /\.(mp3|m4a|aac|wav|ogg|flac|opus|wma|amr)$/i;

const MAX_SCAN_DEPTH = 3;
const MAX_FILES_PER_FOLDER = 400;

export function formatMediaTitle(fileName: string): string {
  const withoutExt = fileName.replace(/\.[^/.]+$/, '');
  const cleaned = withoutExt.replace(/[._-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || fileName;
}

export function classifyMediaFile(file: { name: string; type?: string }): LocalMediaKind | null {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (VIDEO_EXT_RE.test(file.name)) return 'video';
  if (AUDIO_EXT_RE.test(file.name)) return 'audio';
  return null;
}

export function isDirectoryPickerSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'
  );
}

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_FOLDERS)) {
          db.createObjectStore(STORE_FOLDERS, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function getAllStoredFolders(): Promise<StoredFolderRecord[]> {
  const db = await openMediaDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_FOLDERS, 'readonly');
      const store = tx.objectStore(STORE_FOLDERS);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as StoredFolderRecord[]) : [];
        resolve(rows);
      };
      req.onerror = () => resolve([]);
      tx.oncomplete = () => db.close();
    } catch {
      resolve([]);
    }
  });
}

async function putStoredFolder(record: StoredFolderRecord): Promise<void> {
  const db = await openMediaDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_FOLDERS, 'readwrite');
      tx.objectStore(STORE_FOLDERS).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      resolve();
    }
  });
}

export async function removeStoredPhoneFolder(folderId: string): Promise<void> {
  const db = await openMediaDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_FOLDERS, 'readwrite');
      tx.objectStore(STORE_FOLDERS).delete(folderId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      resolve();
    }
  });
}

export async function scanDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle,
  folderId: string,
  folderName: string
): Promise<LocalMediaItem[]> {
  const items: LocalMediaItem[] = [];

  const walk = async (handle: FileSystemDirectoryHandle, depth: number, prefix: string) => {
    if (depth > MAX_SCAN_DEPTH || items.length >= MAX_FILES_PER_FOLDER) return;
    const entriesIterable = (
      handle as FileSystemDirectoryHandle & {
        values?: () => AsyncIterable<FileSystemHandle>;
      }
    ).values;
    if (typeof entriesIterable !== 'function') return;

    for await (const entry of entriesIterable.call(handle)) {
      if (items.length >= MAX_FILES_PER_FOLDER) break;
      if (entry.kind === 'file') {
        const fileHandle = entry as FileSystemFileHandle;
        const kind = classifyMediaFile({ name: fileHandle.name });
        if (!kind) continue;
        try {
          const file = await fileHandle.getFile();
          const verifiedKind = classifyMediaFile(file) || kind;
          items.push({
            id: `dir-${folderId}-${prefix}${file.name}-${file.size}-${file.lastModified}`,
            name: file.name,
            title: formatMediaTitle(file.name),
            kind: verifiedKind,
            mimeType: file.type || (verifiedKind === 'video' ? 'video/mp4' : 'audio/mpeg'),
            sizeBytes: file.size,
            lastModified: file.lastModified,
            folderId,
            folderName: prefix ? `${folderName}/${prefix.replace(/\/$/, '')}` : folderName,
            file,
            handle: fileHandle,
          });
        } catch {
          // Skip unreadable files cleanly
        }
      } else if (entry.kind === 'directory' && depth < MAX_SCAN_DEPTH) {
        if (entry.name.startsWith('.')) continue;
        await walk(
          entry as FileSystemDirectoryHandle,
          depth + 1,
          `${prefix}${entry.name}/`
        );
      }
    }
  };

  await walk(dirHandle, 0, '');
  return items;
}

export async function pickAndPersistPhoneFolder(): Promise<{
  folder: LinkedFolderState;
  items: LocalMediaItem[];
} | null> {
  if (!isDirectoryPickerSupported()) return null;
  const picker = (
    window as Window & {
      showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
    }
  ).showDirectoryPicker;
  if (!picker) return null;

  const dirHandle = await picker({ mode: 'read' });
  const folderId = `folder-${dirHandle.name}-${Date.now().toString(36)}`;
  const items = await scanDirectoryHandle(dirHandle, folderId, dirHandle.name);

  await putStoredFolder({
    id: folderId,
    name: dirHandle.name,
    addedAt: Date.now(),
    handle: dirHandle,
  });

  return {
    folder: {
      id: folderId,
      name: dirHandle.name,
      needsPermission: false,
      fileCount: items.length,
      handle: dirHandle,
    },
    items,
  };
}

export async function loadPersistedPhoneFolders(): Promise<{
  folders: LinkedFolderState[];
  items: LocalMediaItem[];
}> {
  const stored = await getAllStoredFolders();
  if (stored.length === 0) {
    return { folders: [], items: [] };
  }

  const folders: LinkedFolderState[] = [];
  const items: LocalMediaItem[] = [];

  for (const record of stored) {
    const permHandle = record.handle as unknown as FileSystemPermissionHandle;
    let granted = false;
    try {
      const status = permHandle.queryPermission
        ? await permHandle.queryPermission({ mode: 'read' })
        : 'prompt';
      granted = status === 'granted';
    } catch {
      granted = false;
    }

    if (granted) {
      try {
        const scanned = await scanDirectoryHandle(record.handle, record.id, record.name);
        items.push(...scanned);
        folders.push({
          id: record.id,
          name: record.name,
          needsPermission: false,
          fileCount: scanned.length,
          handle: record.handle,
        });
      } catch {
        folders.push({
          id: record.id,
          name: record.name,
          needsPermission: true,
          fileCount: 0,
          handle: record.handle,
        });
      }
    } else {
      folders.push({
        id: record.id,
        name: record.name,
        needsPermission: true,
        fileCount: 0,
        handle: record.handle,
      });
    }
  }

  return { folders, items };
}

export async function reconnectLinkedPhoneFolder(
  folder: LinkedFolderState
): Promise<{ granted: boolean; items: LocalMediaItem[] }> {
  if (!folder.handle) return { granted: false, items: [] };
  const permHandle = folder.handle as unknown as FileSystemPermissionHandle;
  try {
    const res = permHandle.requestPermission
      ? await permHandle.requestPermission({ mode: 'read' })
      : 'granted';
    if (res !== 'granted') {
      return { granted: false, items: [] };
    }
    const items = await scanDirectoryHandle(folder.handle, folder.id, folder.name);
    return { granted: true, items };
  } catch {
    return { granted: false, items: [] };
  }
}

export function extractMediaItemsFromFileList(
  fileList: FileList | File[],
  folderNameFallback?: string
): LocalMediaItem[] {
  const list = Array.from(fileList);
  const results: LocalMediaItem[] = [];

  for (const file of list) {
    if (results.length >= MAX_FILES_PER_FOLDER) break;
    const kind = classifyMediaFile(file);
    if (!kind) continue;
    const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    const derivedFolder =
      relPath && relPath.includes('/')
        ? relPath.split('/').slice(0, -1).join('/')
        : folderNameFallback;
    results.push({
      id: `picked-${file.name}-${file.size}-${file.lastModified}`,
      name: file.name,
      title: formatMediaTitle(file.name),
      kind,
      mimeType: file.type || (kind === 'video' ? 'video/mp4' : 'audio/mpeg'),
      sizeBytes: file.size,
      lastModified: file.lastModified,
      folderName: derivedFolder,
      file,
    });
  }

  return results;
}

export async function resolveItemFile(item: LocalMediaItem): Promise<File | null> {
  if (item.file) return item.file;
  if (item.handle) {
    try {
      return await item.handle.getFile();
    } catch {
      return null;
    }
  }
  return null;
}
