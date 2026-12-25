/** 可替换地图主题管理器：从 /themes/manifest.json 加载，主题配置 + 素材均可替换。 */
const STORAGE_KEY = 'cm_theme_v1';

let manifest = null;
let themes = new Map();
let currentId = null;
const listeners = new Set();

export async function loadThemes() {
  if (manifest) return manifest;
  const resp = await fetch('/themes/manifest.json', { cache: 'no-cache' });
  if (!resp.ok) throw new Error('主题清单加载失败');
  manifest = await resp.json();
  const entries = await Promise.all(
    manifest.themes.map(async (item) => {
      try {
        const r = await fetch(item.file, { cache: 'no-cache' });
        if (!r.ok) throw new Error('theme fetch failed');
        const data = await r.json();
        data._meta = item;
        return [item.id, data];
      } catch (err) {
        console.warn('主题加载失败:', item.id, err);
        return null;
      }
    }),
  );
  for (const entry of entries) if (entry) themes.set(entry[0], entry[1]);
  const params = new URLSearchParams(location.search);
  const fromUrl = params.get('theme');
  const saved = localStorage.getItem(STORAGE_KEY);
  const preferred = fromUrl || saved || manifest.default;
  currentId = themes.has(preferred) ? preferred : themes.has(manifest.default) ? manifest.default : themes.keys().next().value;
  return manifest;
}

export function themeList() {
  return [...themes.values()].map((t) => ({
    id: t.id,
    name: t.name,
    subtitle: t.subtitle,
    swatch: t._meta?.swatch || [],
  }));
}

export function getTheme(id) {
  return themes.get(id) || themes.get(currentId) || null;
}

export function currentTheme() {
  return getTheme(currentId);
}

export function setTheme(id, { persist = true } = {}) {
  if (!themes.has(id)) return currentTheme();
  currentId = id;
  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch {
      /* ignore */
    }
  }
  for (const fn of listeners) {
    try {
      fn(currentTheme());
    } catch (err) {
      console.warn(err);
    }
  }
  return currentTheme();
}

export function cycleTheme() {
  const ids = [...themes.keys()];
  if (!ids.length) return currentTheme();
  const idx = ids.indexOf(currentId);
  return setTheme(ids[(idx + 1) % ids.length]);
}

export function onThemeChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function themeForGame() {
  return currentTheme();
}