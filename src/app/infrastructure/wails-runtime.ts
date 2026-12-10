import { BrowserOpenURL, EventsOn } from '../../../frontend/wailsjs/runtime/runtime.js';
import type { RuntimeBackend } from '../application/ports';
import { readClipboardImagePath, readClipboardText, recordTerminalDiagnostic } from './wails-client';

export const wailsRuntime: RuntimeBackend = {
  onEvent: (event, handler) => EventsOn(event, handler),
  recordTerminalDiagnostic,
  readClipboardImagePath,
  readClipboardText,
  openExternalURL: url => BrowserOpenURL(url),
};
