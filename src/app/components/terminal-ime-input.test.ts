import test from 'node:test';
import assert from 'node:assert/strict';
import { bindTerminalImeInput } from './terminal-ime-input.js';

function createInput() {
  const parentElement = new EventTarget();
  const textarea = Object.assign(new EventTarget(), { value: '', parentElement });
  const ime = bindTerminalImeInput(textarea as HTMLTextAreaElement);
  const reachesPlainInput = (data: string, inputType = 'insertText') => {
    const event = Object.assign(new Event('input'), { data, inputType });
    Object.defineProperty(event, 'target', { value: textarea });
    parentElement.dispatchEvent(event);
    return !event.cancelBubble;
  };
  return { textarea, ime, reachesPlainInput };
}

test('同一次选词只由组合路径交付，允许连续两次选择相同词语', async () => {
  const { textarea, ime, reachesPlainInput } = createInput();
  for (const word of ['测试', '测试']) {
    textarea.dispatchEvent(new Event('compositionstart'));
    assert.equal(ime.pending(), true);
    textarea.value += word;
    assert.equal(reachesPlainInput(word), false);
    textarea.dispatchEvent(new Event('compositionend'));
    assert.equal(ime.pending(), true);
    assert.equal(reachesPlainInput(word), false);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(ime.pending(), false);
    assert.equal(reachesPlainInput(word), true);
  }
  assert.equal(textarea.value, '测试测试');
  ime.dispose();
});

test('一次输入法读取期间，中文标点和选词不再通过 keypress 或第二次 229 重发', async () => {
  const { textarea, ime } = createInput();
  const processKey = { type: 'keydown', keyCode: 229, charCode: 0 };
  const press = (text: string) => ({ type: 'keypress', keyCode: text.charCodeAt(0), charCode: text.charCodeAt(0) });
  assert.equal(ime.ownsKeyEvent(processKey), false);
  textarea.dispatchEvent(Object.assign(new Event('keydown'), { keyCode: 229 }));
  assert.equal(ime.ownsKeyEvent(processKey), true);
  assert.equal(ime.ownsKeyEvent(press('，')), true);
  assert.equal(ime.ownsKeyEvent(press('a')), false);
  assert.equal(ime.ownsKeyEvent({ type: 'keydown', keyCode: 13, charCode: 0 }), false);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(ime.ownsKeyEvent(processKey), false);
  assert.equal(ime.ownsKeyEvent(press('，')), false);
  textarea.dispatchEvent(new Event('compositionstart'));
  assert.equal(ime.ownsKeyEvent(press('现')), true);
  textarea.dispatchEvent(new Event('compositionend'));
  assert.equal(ime.ownsKeyEvent(press('在')), true);
  ime.dispose();
});

test('229 按键后仅拦截已追加且将由 xterm 读取的文本，其他输入仍透传', () => {
  const { textarea, ime, reachesPlainInput } = createInput();
  textarea.value = '，';
  textarea.dispatchEvent(Object.assign(new Event('keydown'), { keyCode: 229 }));
  assert.equal(reachesPlainInput('，'), true);
  textarea.value += '，';
  assert.equal(reachesPlainInput('，'), false);
  assert.equal(reachesPlainInput('。'), true);
  assert.equal(reachesPlainInput('，', 'insertFromPaste'), true);
  ime.dispose();
  assert.equal(reachesPlainInput('，'), true);
});
