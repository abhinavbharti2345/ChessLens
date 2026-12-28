import { beforeEach, describe, expect, it } from 'vitest';
import { useSavedUsernamesStore } from '../src/stores/useSavedUsernamesStore';

describe('useSavedUsernamesStore', () => {
  beforeEach(() => {
    localStorage.clear();
    useSavedUsernamesStore.setState({ savedUsernames: [] });
  });

  it('saves, deduplicates case-insensitively per platform, and removes usernames', () => {
    const store = useSavedUsernamesStore.getState();
    store.saveUsername('chesscom', 'Zer1x_04');
    store.saveUsername('chesscom', 'zer1x_04');
    store.saveUsername('lichess', 'Zer1x_04');

    const items = useSavedUsernamesStore.getState().savedUsernames;
    expect(items).toHaveLength(2);
    expect(useSavedUsernamesStore.getState().isSaved('chesscom', 'ZER1X_04')).toBe(true);

    store.removeUsername('chesscom', 'Zer1x_04');
    expect(useSavedUsernamesStore.getState().savedUsernames).toHaveLength(1);
    expect(useSavedUsernamesStore.getState().isSaved('lichess', 'Zer1x_04')).toBe(true);
  });
});
