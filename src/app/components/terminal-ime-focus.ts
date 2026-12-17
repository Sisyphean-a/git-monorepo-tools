export interface TerminalImeFocusTarget {
  blur(): void;
  focus(): void;
}

export interface TerminalImeFocusScheduler {
  request(callback: () => void): number;
  cancel(handle: number): void;
}

// xterm 失焦时会清空输入框，组合输入期间不能重建 WebView2 的输入法焦点。
export function scheduleTerminalImeFocusReset(
  terminal: TerminalImeFocusTarget,
  scheduler: TerminalImeFocusScheduler,
  pendingHandle: number | null,
  canReset: () => boolean,
): number | null {
  if (pendingHandle !== null) {
    scheduler.cancel(pendingHandle);
  }
  if (!canReset()) return null;
  terminal.blur();
  return scheduler.request(() => {
    if (canReset()) terminal.focus();
  });
}
