import { create } from 'zustand';

export type UsernamePlatform = 'chesscom' | 'lichess';

export interface SavedUsername {
  platform: UsernamePlatform;
  username: string;
  savedAt: number;
}

const STORAGE_KEY = 'chesslens_saved_usernames_v1';

function loadSaved(): SavedUsername[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedUsername[]) : [];
  } catch {
    return [];
  }
}

function persistSaved(items: SavedUsername[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

interface SavedUsernamesState {
  savedUsernames: SavedUsername[];
  saveUsername: (platform: UsernamePlatform, username: string) => void;
  removeUsername: (platform: UsernamePlatform, username: string) => void;
  isSaved: (platform: UsernamePlatform, username: string) => boolean;
}

export const useSavedUsernamesStore = create<SavedUsernamesState>((set, get) => ({
  savedUsernames: loadSaved(),

  saveUsername: (platform, username) => {
    const clean = username.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    const filtered = get().savedUsernames.filter(
      (item) => !(item.platform === platform && item.username.toLowerCase() === key)
    );
    const next: SavedUsername[] = [{ platform, username: clean, savedAt: Date.now() }, ...filtered];
    persistSaved(next);
    set({ savedUsernames: next });
  },

  removeUsername: (platform, username) => {
    const key = username.trim().toLowerCase();
    const next = get().savedUsernames.filter(
      (item) => !(item.platform === platform && item.username.toLowerCase() === key)
    );
    persistSaved(next);
    set({ savedUsernames: next });
  },

  isSaved: (platform, username) => {
    const key = username.trim().toLowerCase();
    if (!key) return false;
    return get().savedUsernames.some(
      (item) => item.platform === platform && item.username.toLowerCase() === key
    );
  },
}));
