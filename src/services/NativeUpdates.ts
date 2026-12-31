import { updateRecord } from './GameRecords';
import { invoke, isTauri } from '@tauri-apps/api/core';

export interface NativeUpdate {
  version: string;
  installed: boolean;
}
export const nativeRuntime = isTauri();
export async function nativeUpdateEnabled(): Promise<boolean> {
  return nativeRuntime && (await invoke<boolean>('native_update_channel'));
}
export const checkNativeUpdate = () => invoke<NativeUpdate | null>('native_update_check');
export const installNativeUpdate = (version: string) =>
  invoke<void>('native_update_install', { version });
export const restartNativeUpdate = () => invoke<void>('native_update_restart');
export async function consumeNativeResume() {
  if (!nativeRuntime) return false;
  let resume = false;
  await updateRecord<string>('terraform-native-resume', (value) => {
    resume = value === '1';
    return undefined;
  });
  return resume;
}
