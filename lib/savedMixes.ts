import { MixTrack, Playlist, RecordItem } from '../types';
import { safeGetStorageItem, safeSetStorageItem } from './safeStorage';

const SAVED_MIXES_STORAGE_KEY = 'vinyl_saved_mixes_v1';
const MAX_SAVED_MIXES = 30;

function slimRecordSnapshot(record: RecordItem): RecordItem {
  return {
    id: record.id,
    releaseId: record.releaseId,
    title: typeof record.title === 'string' ? record.title : 'Untitled Release',
    artist: typeof record.artist === 'string' ? record.artist : 'Unknown Artist',
    year: typeof record.year === 'number' ? record.year : 0,
    genre: Array.isArray(record.genre) ? record.genre.slice(0, 3) : [],
    styles: Array.isArray(record.styles) ? record.styles.slice(0, 3) : [],
    format: typeof record.format === 'string' ? record.format : 'Vinyl',
    coverImage: typeof record.coverImage === 'string' ? record.coverImage : '',
    addedDate: typeof record.addedDate === 'string' ? record.addedDate : '',
  };
}

export function loadSavedMixes(): Playlist[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = safeGetStorageItem(SAVED_MIXES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is Playlist =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof item.id === 'string' &&
            typeof item.name === 'string' &&
            Array.isArray(item.tracks)
        )
    );
  } catch {
    return [];
  }
}

export function persistSavedMixes(mixes: Playlist[]): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const capped = mixes.slice(0, MAX_SAVED_MIXES).map((mix) => ({
      ...mix,
      tracks: mix.tracks.map((t) => ({
        ...t,
        record: slimRecordSnapshot(t.record),
      })),
    }));
    return safeSetStorageItem(SAVED_MIXES_STORAGE_KEY, JSON.stringify(capped));
  } catch {
    return false;
  }
}

export function saveMixToLibrary(mix: Playlist): Playlist[] {
  const existing = loadSavedMixes().filter((m) => m.id !== mix.id);
  const next = [mix, ...existing].slice(0, MAX_SAVED_MIXES);
  persistSavedMixes(next);
  return next;
}

export function deleteSavedMix(mixId: string): Playlist[] {
  const next = loadSavedMixes().filter((m) => m.id !== mixId);
  persistSavedMixes(next);
  return next;
}

export function rehydrateSavedMix(mix: Playlist, collection: RecordItem[]): Playlist {
  const byId = new Map<number, RecordItem>();
  const byReleaseId = new Map<number, RecordItem>();
  for (const r of collection) {
    byId.set(r.id, r);
    if (r.releaseId) byReleaseId.set(r.releaseId, r);
  }

  const tracks: MixTrack[] = mix.tracks.map((t) => {
    const liveRecord =
      byId.get(t.record?.id) ||
      (t.record?.releaseId ? byReleaseId.get(t.record.releaseId) : undefined);
    return {
      ...t,
      record: liveRecord || t.record,
    };
  });

  return { ...mix, tracks };
}
