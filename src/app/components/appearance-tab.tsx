import { useState, useSyncExternalStore } from 'react';
import { appearance, C, currentTheme, saveAppearance, subscribeTheme, themeIds, themes, type Appearance, type ThemeId } from '../theme';

export function AppearanceTab() {
  const prefs = useSyncExternalStore(subscribeTheme, appearance, appearance);
  const active = useSyncExternalStore(subscribeTheme, currentTheme, currentTheme);
  const [error, setError] = useState('');

  function update(change: Partial<Appearance>) {
    try {
      saveAppearance({ ...prefs, ...change });
      setError('');
    } catch (reason) {
      setError('无法保存外观设置：' + String(reason));
    }
  }

  return (
    <section style={{ color: C.textPrimary, fontSize: 13, display: 'grid', gap: 16 }}>
      <div>颜色主题 <span style={{ color: C.textSecondary, fontSize: 12 }}> · 选择后立即应用并自动保存</span></div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 10 }}>
        {themeIds.map(id => {
          const { colors, label } = themes[id];
          return (
            <button key={id} type="button" aria-pressed={active === id} onClick={() => update({ manual: id, follow: false })}
              style={{ cursor: 'pointer', padding: 5, borderRadius: 8, border: '2px solid ' + (active === id ? C.btnPrimary : C.border), background: C.panel2, color: C.textPrimary }}>
              <span aria-hidden="true" style={{ display: 'flex', background: colors.appBg, borderRadius: 4, overflow: 'hidden', marginBottom: 6 }}>
                <span style={{ width: '26%', background: colors.panel1, paddingTop: 12 }}>
                  <span style={{ display: 'block', height: 12, background: colors.selectedBg, borderLeft: '3px solid ' + colors.btnPrimary }} />
                </span>
                <span style={{ textAlign: 'left', padding: '10px 6px', color: colors.textPrimary, font: '12px/1.7 Consolas, monospace' }}>
                  main<br /><span style={{ color: colors.added }}>+ 12</span> <span style={{ color: colors.deleted }}>− 3</span>
                </span>
              </span>
              {active === id && '✓ '}{label}
            </button>
          );
        })}
      </div>
      <label><input type="checkbox" checked={prefs.follow} onChange={event => update({ follow: event.target.checked, manual: active })} /> 跟随系统外观</label>
      {prefs.follow && (['light', 'dark'] as const).map(mode => (
        <label key={mode} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          {mode === 'light' ? '浅色' : '深色'}模式主题
          <select value={prefs[mode]} onChange={event => update({ [mode]: event.target.value as ThemeId })}
            style={{ padding: '6px 12px', minWidth: 120, background: C.panel2, color: C.textPrimary, border: '1px solid ' + C.borderLight, borderRadius: 5 }}>
            {themeIds.filter(id => themes[id].scheme === mode).map(id => <option key={id} value={id}>{themes[id].label}</option>)}
          </select>
        </label>
      ))}
      {error && <div role="alert" style={{ color: C.conflict }}>{error}</div>}
    </section>
  );
}
