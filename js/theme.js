/**
 * theme.js
 * Manages Dark (primary) and Light (secondary) studio UI themes.
 */

const STORAGE_KEY = 'humanMeshTheme';

const SUN_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
  <circle cx="12" cy="12" r="4" />
  <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
</svg>`;

const MOON_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
</svg>`;

export function initThemeToggle() {
  const btn = document.getElementById('themeToggleBtn');
  let theme = 'dark';

  try {
    const urlTheme = new URLSearchParams(window.location.search).get('theme');
    const saved = urlTheme || localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') {
      theme = saved;
    }
  } catch {
    theme = 'dark';
  }

  function applyTheme(t) {
    theme = t;
    if (t === 'light') {
      document.documentElement.setAttribute('data-theme', 'light');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }

    if (btn) {
      btn.innerHTML = t === 'dark' ? `${SUN_ICON}<span>Light</span>` : `${MOON_ICON}<span>Dark</span>`;
      btn.setAttribute('aria-label', t === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
    }

    try {
      localStorage.setItem(STORAGE_KEY, t);
    } catch {
      // ignore storage errors
    }
  }

  applyTheme(theme);

  if (btn) {
    btn.addEventListener('click', () => {
      applyTheme(theme === 'dark' ? 'light' : 'dark');
    });
  }
}

// Auto-initialize on pages that load theme.js directly
initThemeToggle();
