import { TASK_LOG_BYTES, type BackgroundTaskLog } from '../../domain/background-task.js';

export function taskErrorText(failure: unknown): string {
  if (failure instanceof Error) return failure.message;
  if (typeof failure === 'string') return failure;
  return JSON.stringify(failure) ?? String(failure);
}

export interface TaskLogView {
  text: string;
  truncated: boolean;
}

function utf8Length(text: string) {
  let bytes = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes++;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && text.charCodeAt(index + 1) >= 0xdc00 && text.charCodeAt(index + 1) <= 0xdfff) { bytes += 4; index++; }
    else bytes += 3;
  }
  return bytes;
}

function takeTail(text: string, bytes: number) {
  if (bytes <= TASK_LOG_BYTES) return { text, bytes, truncated: false };
  let start = 0;
  while (bytes > TASK_LOG_BYTES) {
    const code = text.charCodeAt(start++);
    if (code < 0x80) bytes--;
    else if (code < 0x800) bytes -= 2;
    else if (code >= 0xd800 && code <= 0xdbff && text.charCodeAt(start) >= 0xdc00 && text.charCodeAt(start) <= 0xdfff) { bytes -= 4; start++; }
    else bytes -= 3;
  }
  // Guarantee: 与 UTF-8 编解码一致，截断后的孤立代理项转换为替换字符。
  let tail = text.slice(start).replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\ufffd');
  if (tail.charCodeAt(0) === 0xfeff) { tail = tail.slice(1); bytes -= 3; }
  return { text: tail, bytes, truncated: true };
}

// Guarantee: 单个可见任务按游标读取，请求不重叠；释放后不调度、不写回迟到响应。
export function createTaskLogView(options: {
  read: (cursor: number) => Promise<BackgroundTaskLog>;
  onView: (view: TaskLogView) => void;
  onError: (error: string | null) => void;
  repeat: boolean;
  schedule?: typeof setTimeout;
  cancel?: typeof clearTimeout;
}) {
  const schedule = options.schedule ?? setTimeout, cancel = options.cancel ?? clearTimeout;
  let disposed = false, paused = false, pending = false, cursor = -1;
  let generation = 0, repeat = options.repeat;
  let view: TaskLogView = { text: '', truncated: false };
  let viewBytes = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const refresh = async () => {
    if (disposed || paused || pending) return;
    if (timer !== null) cancel(timer);
    timer = null;
    pending = true;
    const requestGeneration = generation;
    try {
      const result = await options.read(cursor);
      if (disposed || paused || requestGeneration !== generation) return;
      options.onError(null);
      if (result.text || result.reset || cursor === -1) {
        const prefix = result.reset ? '' : view.text;
        let bytes = (result.reset ? 0 : viewBytes) + utf8Length(result.text);
        // Rule: 分批到达的高低代理项拼接后成为一个码点，UTF-8 从六字节变为四字节。
        const last = prefix.charCodeAt(prefix.length - 1), first = result.text.charCodeAt(0);
        if (last >= 0xd800 && last <= 0xdbff && first >= 0xdc00 && first <= 0xdfff) bytes -= 2;
        const tail = takeTail(prefix + result.text, bytes);
        viewBytes = tail.bytes;
        view = { text: tail.text, truncated: result.truncated || tail.truncated || (!result.reset && view.truncated) };
        options.onView(view);
      }
      cursor = result.cursor;
    } catch (error) {
      if (!disposed && !paused && requestGeneration === generation) options.onError(taskErrorText(error));
    } finally {
      pending = false;
      if (!disposed && !paused && (repeat || requestGeneration !== generation)) {
        timer = schedule(() => void refresh(), requestGeneration === generation ? 250 : 0);
      }
    }
  };
  const pause = () => {
    paused = true;
    generation++;
    if (timer !== null) cancel(timer);
    timer = null;
  };
  return {
    refresh,
    pause,
    resume(nextRepeat: boolean) {
      paused = false;
      repeat = nextRepeat;
      return refresh();
    },
    dispose() {
      pause();
      disposed = true;
      view = { text: '', truncated: false };
      viewBytes = 0;
    },
  };
}
