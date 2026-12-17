// xterm 6 会在组合结束或按键码 229 后异步读取 textarea。一次提交期间，
// keypress、普通 input 和重复的 229 都可能让 xterm 再发送一次。
export function bindTerminalImeInput(textarea: HTMLTextAreaElement) {
  const parent = textarea.parentElement!;
  let composing = false;
  let start = 0;
  let readTimer: ReturnType<typeof setTimeout> | undefined;

  // 监听器注册在 xterm 之后，清理任务排在 xterm 的读取任务之后。
  const awaitRead = () => {
    clearTimeout(readTimer);
    readTimer = setTimeout(() => { readTimer = undefined; }, 0);
  };
  const pending = () => composing || readTimer !== undefined;
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.keyCode !== 229 || pending()) return;
    start = textarea.value.length;
    awaitRead();
  };
  const handleStart = () => {
    composing = true;
    start = textarea.value.length;
  };
  const handleEnd = () => {
    composing = false;
    awaitRead();
  };
  const handleInput = (event: Event) => {
    if (event.target !== textarea || !pending()) return;
    const { inputType, data } = event as InputEvent;
    if (inputType !== 'insertText' || !data) return;
    const value = textarea.value;
    if (value.length - start >= data.length && value.endsWith(data)) {
      // 保留浏览器已经写入的内容，交给 xterm 的组合输入路径统一发送。
      event.stopPropagation();
    }
  };
  textarea.addEventListener('keydown', handleKeyDown);
  textarea.addEventListener('compositionstart', handleStart);
  textarea.addEventListener('compositionend', handleEnd);
  parent.addEventListener('input', handleInput, { capture: true });
  return {
    pending,
    ownsKeyEvent(event: Pick<KeyboardEvent, 'type' | 'keyCode' | 'charCode'>) {
      if (!pending()) return false;
      // 同一轮读取包含期间的所有追加内容，保留浏览器默认写入和每次实际输入。
      if (event.type === 'keydown') return event.keyCode === 229;
      return event.type === 'keypress' && event.charCode >= 0x80;
    },
    dispose() {
      clearTimeout(readTimer);
      textarea.removeEventListener('keydown', handleKeyDown);
      textarea.removeEventListener('compositionstart', handleStart);
      textarea.removeEventListener('compositionend', handleEnd);
      parent.removeEventListener('input', handleInput, { capture: true });
    },
  };
}
