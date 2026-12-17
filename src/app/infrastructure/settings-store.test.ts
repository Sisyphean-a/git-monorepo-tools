import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, loadSettings, sanitizeSettings, saveSettings } from './settings-store.js';

test('Git proxy keeps existing modes and persists explicit direct connections', () => {
  const proxy = (value: object) => sanitizeSettings({ gitBehavior: { proxy: value } }).gitBehavior.proxy;
  assert.equal(proxy({ enabled: false }).direct, undefined);
  assert.equal(proxy({ enabled: true }).enabled, true);
  assert.equal(proxy({ enabled: false, direct: true }).direct, true);
});

test('terminal right-click action is opt-in and survives settings reload', () => {
  assert.equal(sanitizeSettings({}).terminalOperations.rightClickCopyPaste, false);
  assert.equal(sanitizeSettings({ terminalOperations: { rightClickCopyPaste: 'true' } }).terminalOperations.rightClickCopyPaste, false);
  assert.equal(sanitizeSettings({ terminalOperations: { rightClickCopyPaste: true } }).terminalOperations.rightClickCopyPaste, true);

  const originalWindow = globalThis.window;
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => { storage.set(key, value); },
      },
    },
  });
  try {
    saveSettings({ ...DEFAULT_SETTINGS, terminalOperations: { rightClickCopyPaste: true } });
    assert.equal(loadSettings().terminalOperations.rightClickCopyPaste, true);
  } finally {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow });
  }
});

test('default settings include manual git proxy defaults', () => {
  assert.deepEqual(DEFAULT_SETTINGS.gitBehavior.proxy, {
    enabled: false,
    host: '127.0.0.1',
    port: 7897,
  });
});

test('sanitizeSettings keeps proxy host and normalizes invalid port', () => {
  const settings = sanitizeSettings({
    gitBehavior: {
      proxy: {
        enabled: true,
        host: ' 10.0.0.2 ',
        port: 99999,
      },
    },
  });

  assert.deepEqual(settings.gitBehavior.proxy, {
    enabled: true,
    host: '10.0.0.2',
    port: 7897,
  });
});

test('AI proxy is opt-in and independent of Git proxy for old and saved settings', () => {
  const old = sanitizeSettings({ gitBehavior: { proxy: { enabled: true, host: 'git-proxy', port: 8080 } } });
  assert.deepEqual(old.aiCommit.proxy, { enabled: false, host: '127.0.0.1', port: 7897 });
  const settings = sanitizeSettings({
    aiCommit: { proxy: { enabled: true, host: ' ai-proxy ', port: 8888 } },
    gitBehavior: { proxy: { enabled: false, host: 'git-proxy', port: 8080 } },
  });
  assert.deepEqual(settings.aiCommit.proxy, { enabled: true, host: 'ai-proxy', port: 8888 });
  assert.deepEqual(settings.gitBehavior.proxy, { enabled: false, host: 'git-proxy', port: 8080 });
  assert.deepEqual(sanitizeSettings({ aiCommit: { proxy: { enabled: 'true', host: ' ', port: 99999 } } }).aiCommit.proxy,
    { enabled: false, host: '127.0.0.1', port: 7897 });

  const originalWindow = globalThis.window;
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value); },
    } },
  });
  try {
    saveSettings(settings);
    const loaded = loadSettings();
    assert.deepEqual(loaded.aiCommit.proxy, settings.aiCommit.proxy);
    assert.deepEqual(loaded.gitBehavior.proxy, settings.gitBehavior.proxy);
  } finally {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow });
  }
});

test('sanitizeSettings trims and deduplicates custom categories', () => {
  const settings = sanitizeSettings({
    customCategories: [' 团队 ', '团队', '', '个人'],
  });

  assert.deepEqual(settings.customCategories, ['团队', '个人']);
});

test('sanitizeSettings trims and deduplicates favorite repository IDs', () => {
  const settings = sanitizeSettings({
    favoriteRepoIds: [' repo-a ', 'repo-a', '', 'repo-b'],
  });

  assert.deepEqual(settings.favoriteRepoIds, ['repo-a', 'repo-b']);
});

test('sanitizeSettings trims and deduplicates ignored repository paths', () => {
  const settings = sanitizeSettings({
    ignoredRepoPaths: [' E:/repos/skip ', 'e:/repos/skip', '', 'E:/repos/keep'],
  });

  assert.deepEqual(settings.ignoredRepoPaths, ['E:/repos/skip', 'E:/repos/keep']);
});

test('sanitizeSettings keeps commands scoped to their repository IDs', () => {
  const settings = sanitizeSettings({
    commandCenter: {
      projectCommands: {
        ' repo-a ': [
          { id: ' build ', label: ' 构建 ', command: ' npm run build ' },
          { id: 'invalid', label: '', command: 'npm test' },
        ],
        ' ': [{ id: 'ignored', label: '忽略', command: 'echo ignored' }],
        'repo-b': [],
      },
    },
  });

  assert.deepEqual(settings.commandCenter.projectCommands, {
    'repo-a': [{ id: 'build', label: '构建', command: 'npm run build' }],
  });
});

test('sanitizeSettings accepts settings saved before project commands existed', () => {
  const settings = sanitizeSettings({
    commandCenter: {
      customCommands: [{ id: 'global', label: '全局', command: 'npm test' }],
    },
  });

  assert.deepEqual(settings.commandCenter.projectCommands, {});
  assert.deepEqual(settings.commandCenter.customCommands, [{ id: 'global', label: '全局', command: 'npm test' }]);
});

test('sanitizeSettings keeps per-repository file tree widths within the readable range', () => {
  const settings = sanitizeSettings({
    fileTreeWidths: {
      ' repo-a ': 420,
      'repo-b': 10,
      'repo-c': Number.NaN,
      'repo-d': '520',
      ' ': 360,
    },
  });

  assert.deepEqual(settings.fileTreeWidths, { 'repo-a': 420, 'repo-b': 220 });
});

test('sanitizeSettings accepts settings saved before file tree widths existed', () => {
  const settings = sanitizeSettings({ favoriteRepoIds: ['repo-a'] });

  assert.deepEqual(settings.fileTreeWidths, {});
});

test('saveSettings persists per-repository file tree widths for the next load', () => {
  const originalWindow = globalThis.window;
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => { storage.set(key, value); },
      },
    },
  });

  try {
    saveSettings({ ...DEFAULT_SETTINGS, fileTreeWidths: { 'repo-a': 420, 'repo-b': 220 } });

    assert.deepEqual(loadSettings().fileTreeWidths, { 'repo-a': 420, 'repo-b': 220 });
  } finally {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: originalWindow,
    });
  }
});
