import test from 'node:test';
import assert from 'node:assert/strict';
import { scheduleTerminalImeFocusReset, type TerminalImeFocusScheduler } from './terminal-ime-focus.js';

test('选词中调整布局不会让 xterm 失焦清空组合文本', () => {
  let draft = 'zhong';
  const terminal = { blur: () => { draft = ''; }, focus: () => {} };
  const scheduler = { request: () => 1, cancel: () => {} };
  scheduleTerminalImeFocusReset(terminal, scheduler, null, () => false);
  assert.equal(draft, 'zhong');
});

test('切走终端后，之前排队的焦点恢复不能抢回输入', () => {
  let active = true;
  let focused = false;
  const terminal = { blur: () => {}, focus: () => { focused = true; } };
  const frames: Array<() => void> = [];
  const scheduler = { request: (callback: () => void) => frames.push(callback), cancel: () => {} };
  scheduleTerminalImeFocusReset(terminal, scheduler, null, () => active);
  active = false;
  frames.forEach(callback => callback());
  assert.equal(focused, false);
});

test('terminal layout changes rebuild the IME focus context on the next frame', () => {
  const events: string[] = [];
  let nextHandle = 1;
  const callbacks = new Map<number, () => void>();
  const scheduler: TerminalImeFocusScheduler = {
    request: callback => {
      const handle = nextHandle;
      nextHandle += 1;
      callbacks.set(handle, callback);
      return handle;
    },
    cancel: handle => {
      events.push(`cancel:${handle}`);
      callbacks.delete(handle);
    },
  };
  const terminal = {
    blur: () => events.push('blur'),
    focus: () => events.push('focus'),
  };

  const first = scheduleTerminalImeFocusReset(terminal, scheduler, null, () => true);
  const second = scheduleTerminalImeFocusReset(terminal, scheduler, first, () => true);
  assert.notEqual(first, null);
  assert.notEqual(second, null);
  callbacks.get(second!)?.();

  assert.deepEqual(events, ['blur', 'cancel:1', 'blur', 'focus']);
  assert.equal(callbacks.has(first!), false);
});
