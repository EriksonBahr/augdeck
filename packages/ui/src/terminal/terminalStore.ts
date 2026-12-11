import { create } from 'zustand';

export interface TerminalUiState {
  searchOpen: boolean;
  query: string;
  openSearch: () => void;
  closeSearch: () => void;
  setQuery: (query: string) => void;
}

/** Client-only view state for the terminal chrome; pty traffic never lands here. */
export const useTerminalStore = create<TerminalUiState>((set) => ({
  searchOpen: false,
  query: '',
  openSearch: () => set({ searchOpen: true }),
  closeSearch: () => set({ searchOpen: false }),
  setQuery: (query) => set({ query }),
}));
