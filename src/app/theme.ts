const ocean = {
  appBg: '#0b1220',
  panel1: '#101824',
  panel2: '#141f2d',
  panel3: '#1a2537',
  border: '#253244',
  borderLight: '#2e3d52',
  textPrimary: '#ddebff',
  textSecondary: '#8fa6bf',
  textWeak: '#5f7084',
  btnPrimary: '#3b82f6',
  btnPrimaryHover: '#2563eb',
  aiAccent: '#8b5cf6',
  aiAccentBg: 'rgba(139,92,246,0.12)',
  modified: '#f59e0b',
  added: '#10b981',
  deleted: '#ef4444',
  needPull: '#38bdf8',
  needPush: '#a78bfa',
  conflict: '#f87171',
  clean: '#64748b',
  selectedBg: 'rgba(59,130,246,0.12)',
  hoverBg: 'rgba(221,235,255,0.04)',
  diffAdd: '#102b2c',
  diffDelete: '#311e2c',
  syntaxKeyword: '#a1b8d3',
  syntaxString: '#a9bea0',
  syntaxNumber: '#c6b08a',
  syntaxType: '#b9c9d6',
  syntaxName: '#c3c8d0',
  syntaxError: '#d39797',
};

const paper: typeof ocean = {
  appBg: '#fdf6e3', panel1: '#eee8d5', panel2: '#fdf6e3', panel3: '#fffbef',
  border: '#ddd6c1', borderLight: '#bcb69f',
  textPrimary: '#304c53', textSecondary: '#50656a', textWeak: '#586b70',
  btnPrimary: '#17688d', btnPrimaryHover: '#115474',
  aiAccent: '#684899', aiAccentBg: '#68489917',
  modified: '#835608', added: '#15634e', deleted: '#a43232',
  needPull: '#166683', needPush: '#754783', conflict: '#aa2929', clean: '#52656a',
  selectedBg: '#deebeb', hoverBg: '#304c5310', diffAdd: '#e3efd9', diffDelete: '#f9e2d7',
  syntaxKeyword: '#165e8e', syntaxString: '#196859', syntaxNumber: '#905021',
  syntaxType: '#715194', syntaxName: '#385763', syntaxError: '#a43232',
};

const mist: typeof ocean = {
  ...paper,
  appBg: '#ffffff', panel1: '#f2f5f8', panel2: '#ffffff', panel3: '#f7f9fc',
  border: '#d9dfe6', borderLight: '#adb9c7',
  textPrimary: '#203144', textSecondary: '#516276', textWeak: '#5c6b7e',
  btnPrimary: '#205fb1', btnPrimaryHover: '#194987',
  modified: '#825209', added: '#126445', deleted: '#a43139',
  selectedBg: '#e2edfc', hoverBg: '#205fb110', diffAdd: '#e4f5ea', diffDelete: '#fce6e8',
};

export const themes = {
  ocean: { label: '深海', scheme: 'dark', colors: ocean },
  paper: { label: '暖纸', scheme: 'light', colors: paper },
  mist: { label: '雾白', scheme: 'light', colors: mist },
} as const;
export type ThemeId = keyof typeof themes;
export const themeIds = Object.keys(themes) as ThemeId[];
export const C = Object.fromEntries(Object.keys(ocean).map(key => [key, `var(--vg-${key})`])) as typeof ocean;

const darkTerminal = {
  background: '#0b1220',
  foreground: '#dbe7f5',
  cursor: '#7dd3fc',
  selectionBackground: '#1d4ed866',
  black: '#0f172a',
  blue: '#60a5fa',
  brightBlack: '#64748b',
  brightBlue: '#93c5fd',
  brightCyan: '#67e8f9',
  brightGreen: '#86efac',
  brightMagenta: '#f9a8d4',
  brightRed: '#fda4af',
  brightWhite: '#f8fafc',
  brightYellow: '#fde68a',
  cyan: '#22d3ee',
  green: '#4ade80',
  magenta: '#f472b6',
  red: '#f87171',
  white: '#e2e8f0',
  yellow: '#facc15',
};

export function terminalTheme() {
  const { colors, scheme } = themes[currentTheme()];
  if (scheme === 'dark') return darkTerminal;
  return {
    background: colors.appBg, foreground: colors.textPrimary, cursor: colors.btnPrimary,
    selectionBackground: colors.btnPrimary + '40',
    black: '#203144', red: colors.deleted, green: colors.added, yellow: colors.modified,
    blue: colors.btnPrimary, magenta: colors.needPush, cyan: '#11686e', white: '#728084',
    brightBlack: '#566970', brightRed: '#bc3535', brightGreen: '#187451', brightYellow: '#905a00',
    brightBlue: '#1969ad', brightMagenta: '#89449b', brightCyan: '#00767a', brightWhite: '#606d76',
  };
}

export interface Appearance {
  manual: ThemeId;
  follow: boolean;
  light: ThemeId;
  dark: ThemeId;
}

const key = 'vibegit.appearance';
let preference: Appearance = { manual: 'ocean', follow: false, light: 'paper', dark: 'ocean' };
let system: MediaQueryList;
const subscribers = new Set<() => void>();
export const appearance = () => preference;
export const currentTheme = () => preference.follow ? preference[system.matches ? 'dark' : 'light'] : preference.manual;

export function subscribeTheme(listener: () => void) {
  subscribers.add(listener);
  return () => { subscribers.delete(listener); };
}

function applyTheme() {
  const root = document.documentElement;
  const id = currentTheme();
  const { scheme, colors } = themes[id];
  root.dataset.theme = id;
  root.style.colorScheme = scheme;
  for (const [name, value] of Object.entries(colors)) root.style.setProperty('--vg-' + name, value);
  subscribers.forEach(notify => notify());
}

export function initializeTheme() {
  system = window.matchMedia('(prefers-color-scheme: dark)');
  try {
    const stored = localStorage.getItem(key);
    if (stored) {
      const value: Appearance = JSON.parse(stored);
      if (!themeIds.includes(value.manual) || typeof value.follow !== 'boolean' ||
          themes[value.light]?.scheme !== 'light' || themes[value.dark]?.scheme !== 'dark') {
        throw new Error('外观设置无效');
      }
      preference = value;
    }
  } catch (error) {
    console.error('读取外观设置失败', error);
  }
  applyTheme();
  system.addEventListener('change', () => { if (preference.follow) applyTheme(); });
}

export function saveAppearance(next: Appearance) {
  localStorage.setItem(key, JSON.stringify(next));
  preference = next;
  applyTheme();
}
