import { invoke } from '@tauri-apps/api/core';

let _deviceId: string | null = null;

/** Stable per-machine id. Safe to call repeatedly — cached after first call. */
export async function getDeviceId(): Promise<string> {
  if (!_deviceId) {
    _deviceId = await invoke<string>('device_id');
  }
  return _deviceId;
}
