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
export function consumeNativeResume(): boolean {
  if (!nativeRuntime) return false;
  try {
    const resume = localStorage.getItem('terraform-native-resume') === '1';
    if (resume) localStorage.removeItem('terraform-native-resume');
    return resume;
  } catch {
    return false;
  }
}
