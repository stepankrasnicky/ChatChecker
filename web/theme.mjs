const storageKey = 'chatchecker.theme';
export const normalizeTheme = value => ['system', 'light', 'dark'].includes(value) ? value : 'system';

function browserStorage() {
  // Private browsing or a browser policy may deny access to localStorage itself.
  try { return window.localStorage; } catch { return null; }
}

export function initializeTheme({
  root = document.documentElement,
  storage = browserStorage(),
  system = window.matchMedia('(prefers-color-scheme: dark)'),
  onChange = () => {}
} = {}) {
  let preference = 'system';
  try { preference = normalizeTheme(storage?.getItem(storageKey)); } catch {}
  function apply() {
    root.dataset.theme = preference === 'system' ? (system.matches ? 'dark' : 'light') : preference;
    onChange(preference);
  }
  system.addEventListener('change', () => { if (preference === 'system') apply(); });
  apply();
  return {
    getPreference: () => preference,
    setPreference(value) {
      preference = normalizeTheme(value);
      apply();
      try {
        if (!storage) return false;
        // Save appearance only: answers, reports, keys and model choices never enter storage.
        storage.setItem(storageKey, preference);
        return true;
      } catch { return false; }
    }
  };
}
