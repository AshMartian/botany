import { defineStore } from 'pinia';

export type NotificationKind = 'quest' | 'level' | 'achievement' | 'unlock' | 'info';
export interface Notice {
  id: number;
  kind: NotificationKind;
  title: string;
  detail: string;
  questId?: string;
}

// Session-only. A new event never resets a previous event's lifetime.
export const useNotificationStore = defineStore('notifications', {
  state: () => ({ sequence: 0, queue: [] as Notice[] }),
  actions: {
    notify(kind: NotificationKind, title: string, detail: string, questId?: string) {
      const id = ++this.sequence;
      this.queue.push({ id, kind, title, detail, questId });
      return id;
    },
    dismiss(id: number) {
      this.queue = this.queue.filter((n) => n.id !== id);
    },
  },
});
