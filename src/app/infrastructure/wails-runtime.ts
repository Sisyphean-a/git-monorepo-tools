import { Browser, Events } from '@wailsio/runtime';
import type { RuntimeBackend } from '../application/ports';
import { readClipboardImagePath, readClipboardText, recordTerminalDiagnostic } from './wails-client';

export const wailsRuntime: RuntimeBackend = {
  onEvent: (event, handler) => Events.On(event satisfies keyof Events.CustomEvents, message => handler(message.data)),
  recordTerminalDiagnostic,
  readClipboardImagePath,
  readClipboardText,
  openExternalURL: url => Browser.OpenURL(url),
};
