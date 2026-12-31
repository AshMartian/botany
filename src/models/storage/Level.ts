import { savedRecord, saveRecord, updateRecord } from '@/services/GameRecords';
export const Level = {
  async saveCompletedLevel(levelId: number | string) {
    await updateRecord<string>('completedLevelsIds', (current) =>
      [...new Set([...(current?.split(',') ?? []), String(levelId)])].join(',')
    );
    await this.setLastCompletedLevelId(String(levelId));
  },
  getCompletedLevelsIds() {
    const completedLevels = savedRecord<string>('completedLevelsIds');
    return completedLevels ? completedLevels.split(',') : [];
  },
  getLastCompletedLevelId() {
    return Number(savedRecord<string>('lastCompletedLevelsId') ?? 0);
  },
  setLastCompletedLevelId(levelId: string) {
    return saveRecord('lastCompletedLevelsId', levelId);
  },
  checkCompletedLevelId(levelId: number | string) {
    const ids = this.getCompletedLevelsIds();
    return ids.find((id) => id == levelId);
  },
};
