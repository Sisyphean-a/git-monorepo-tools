import { registerHooks } from 'node:module';

// 保留真实生成的绑定和参数编码，只替换桌面进程提供的调用端。
let methods: Record<string, unknown>;

export function bindService(bindings: Record<string, unknown>) {
  methods = bindings;
}

export const Call = {
  async ByName(name: string, ...args: unknown[]) {
    const method = methods[name.replace(/^main\.App\./, '')];
    if (typeof method !== 'function') throw new Error(`未提供测试方法：${name}`);
    return method(...args);
  },
};

export const Browser = {};
export const Events = {
  On: (_name: string, _handler: (event: { data: unknown }) => void) => () => {},
};

export async function loadClient() {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === '@wailsio/runtime') return { url: import.meta.url, shortCircuit: true };
      return next(specifier, context);
    },
  });
  try {
    const client = await import('./wails-client.js');
    const { wailsRuntime } = await import('./wails-runtime.js');
    return { ...client, wailsRuntime };
  } finally {
    hooks.deregister();
  }
}
