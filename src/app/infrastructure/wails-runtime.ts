import { Browser, Events } from '@wailsio/runtime';
import type { RuntimeBackend } from '../application/ports';
import { readClipboardImagePath, readClipboardText, recordTerminalDiagnostic } from './wails-client';

export function updateWindowTheme(dark: boolean, caption: string, text: string, border: string) {
  void Events.Emit('window-theme', { dark, caption, text, border })
    .catch(error => console.error('同步窗口主题失败', error));
}

export const wailsRuntime: RuntimeBackend = {
  onEvent: (event, handler) => Events.On(event satisfies keyof Events.CustomEvents, message => handler(message.data)),
  recordTerminalDiagnostic,
  readClipboardImagePath,
  readClipboardText,
  openExternalURL: url => Browser.OpenURL(url),
};
