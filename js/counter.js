/**
 * counter.js
 * Real-time global generation counter connected to the persistent SQLite backend.
 * Uses Server-Sent Events (/api/events) with automatic reconnect and animated number rollups.
 */

const currentValues = {
  total: 0,
  today: 0,
  lastHour: 0,
  dark: 0,
  lightPaper: 0,
  dissolve: 0,
};

const recordedIds = new Set();
let eventSource = null;
let fallbackTimer = null;

function setLiveState(online) {
  const dot = document.getElementById('liveCounterDot');
  const label = document.getElementById('liveCounterLabel');
  if (dot) {
    dot.classList.toggle('is-online', online);
    dot.classList.toggle('is-offline', !online);
  }
  if (label) {
    label.textContent = online ? 'Live' : 'Offline';
  }
}

function animateNumber(el, from, to, duration = 420) {
  if (!el) return;
  if (from === to) {
    el.textContent = to.toLocaleString();
    return;
  }
  const start = performance.now();
  el.classList.add('is-bumping');
  setTimeout(() => el.classList.remove('is-bumping'), 350);

  function step(now) {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const val = Math.round(from + (to - from) * eased);
    el.textContent = val.toLocaleString();
    if (t < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

function applyStats(stats) {
  if (!stats || typeof stats.total !== 'number') return;
  setLiveState(true);

  const updates = [
    ['statTotal', 'total', stats.total],
    ['statToday', 'today', stats.today],
    ['statHour', 'lastHour', stats.lastHour],
    ['statDark', 'dark', stats.byMode?.dark ?? 0],
    ['statLight', 'lightPaper', stats.byMode?.lightPaper ?? 0],
    ['statDissolve', 'dissolve', stats.byMode?.dissolve ?? 0],
  ];

  for (const [id, key, nextVal] of updates) {
    const el = document.getElementById(id);
    if (el) {
      animateNumber(el, currentValues[key], nextVal);
    }
    currentValues[key] = nextVal;
  }
}

async function fetchStatsOnce() {
  try {
    const res = await fetch('/api/stats', { cache: 'no-store' });
    if (!res.ok) throw new Error('Stats HTTP error');
    const data = await res.json();
    applyStats(data);
  } catch {
    setLiveState(false);
  }
}

export function initLiveCounter() {
  // Initial fetch
  fetchStatsOnce();

  // Real-time SSE stream
  if (typeof EventSource !== 'undefined') {
    try {
      eventSource = new EventSource('/api/events');
      eventSource.onmessage = (evt) => {
        try {
          const data = JSON.parse(evt.data);
          applyStats(data);
        } catch {
          // ignore malformed heartbeat
        }
      };
      eventSource.onerror = () => {
        setLiveState(false);
      };
    } catch {
      setLiveState(false);
    }
  }

  // Periodic 30s refresh so sliding 60-minute window stays accurate even without new events
  fallbackTimer = setInterval(fetchStatsOnce, 30000);
}

/**
 * Records a single completed portrait generation on the server.
 * Idempotent per generationId so retries never double-count.
 * @param {string} generationId
 * @param {'dark'|'lightPaper'|'dissolve'} mode
 */
export async function recordSuccessfulGeneration(generationId, mode) {
  if (!generationId || recordedIds.has(generationId)) return;
  recordedIds.add(generationId);

  try {
    const res = await fetch('/api/generations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ generationId, mode }),
    });
    if (!res.ok) return;
    const payload = await res.json();
    if (payload && payload.stats) {
      applyStats(payload.stats);
    }
  } catch {
    // Graceful offline handling: do not interrupt portrait workflow
    setLiveState(false);
  }
}
