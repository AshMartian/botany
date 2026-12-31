// src/stores/appStore.ts
import { defineStore } from 'pinia';

export type PageType = 'MainPage' | 'LevelPage' | 'PlayWithFiendsPage' | 'SettingsPage';

// Add 'export' here:
export interface AppState {
  currentPage: PageType;
  pendingLevelId: string | null;
  isFirstLoad: boolean;
  cinematicActive: boolean;
  isWorldLoading: boolean;
  isPlayerSpawned: boolean;
  loadingStatus: string;
  isMobile: boolean;
  touchControls: boolean;
  keyboardDetected: boolean;
  menuOpen: boolean;
  mapOpen: boolean;
  touchNavigationOpen: boolean;
  miniMapExpanded: boolean;
}

export const useAppStore = defineStore('app', {
  state: (): AppState => ({
    currentPage: 'MainPage',
    pendingLevelId: null,
    isFirstLoad: true,
    cinematicActive: false,
    isWorldLoading: false,
    isPlayerSpawned: false,
    loadingStatus: 'Loading terrain',
    touchControls: true,
    keyboardDetected: false,
    isMobile: (() => {
      const userAgent = navigator.userAgent || navigator.vendor;
      return (
        /android|iphone|ipad|ipod|iemobile|blackberry|mini|windows ce|palm/i.test(userAgent) ||
        navigator.maxTouchPoints > 1 ||
        window.matchMedia?.('(pointer: coarse)').matches === true
      );
    })(),
    menuOpen: false,
    mapOpen: false,
    touchNavigationOpen: false,
    miniMapExpanded: Math.min(window.innerWidth, window.innerHeight) >= 600,
  }),

  actions: {
    setPage(page: PageType) {
      this.currentPage = page;
    },

    setLevelId(levelId: string) {
      this.pendingLevelId = levelId;
    },

    goToMainPage() {
      this.currentPage = 'MainPage';
    },

    goToLevelPage(levelId: string) {
      this.pendingLevelId = levelId;
      this.setWorldLoading(true, '');
      this.currentPage = 'LevelPage';
    },

    goToPlayWithFriendsPage() {
      this.currentPage = 'PlayWithFiendsPage';
    },

    goToSettingsPage() {
      this.currentPage = 'SettingsPage';
    },

    setFirstLoadComplete() {
      this.isFirstLoad = false;
    },
    setWorldLoading(isLoading: boolean, status?: string) {
      this.isWorldLoading = isLoading;
      if (status !== undefined) {
        this.loadingStatus = status;
      }
    },
    setPlayerSpawned(spawned: boolean) {
      this.isPlayerSpawned = spawned;
    },
    setMenuOpen(isOpen: boolean) {
      this.menuOpen = isOpen;
    },
    toggleMenu() {
      this.menuOpen = !this.menuOpen;
    },
    setMapOpen(isOpen: boolean) {
      this.mapOpen = isOpen;
    },
  },
});
