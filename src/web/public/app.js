// Vega Streams — CSP-compliant front-end controller (zero inline handlers, safe DOM construction)

const MODE_LABELS = Object.freeze({
  fast: 'Fast',
  balanced: 'Balanced',
  deep: 'Deep',
});

const MODE_DESCRIPTIONS = Object.freeze({
  fast: 'A quick sweep across top-ranked healthy sources to get you watching sooner.',
  balanced: 'The default middle path: broad coverage of the strongest sources within a sensible time budget.',
  deep: 'The widest net Vega can cast across every selected source, trading extra time for maximum coverage.',
});

const SORT_LABELS = Object.freeze({
  quality: 'Quality first',
  reliability: 'Reliability first',
  provider: 'Provider order',
});

const SORT_HELP = Object.freeze({
  quality: 'Higher resolutions rise to the top, with healthier sources winning ties.',
  reliability: 'Healthier, faster sources rise to the top, even when a resolution is slightly lower.',
  provider: 'Results keep the alphabetical order of your selected sources.',
});

const QUALITY_VALUES = Object.freeze(['2160p', '1440p', '1080p', '720p', '480p', '360p', '240p', 'auto']);
const MAX_PREFERRED_LANGUAGES = 10;
const STATUS_POLL_MS = 15_000;
const REQUEST_TIMEOUT_MS = 12_000;

const LANGUAGE_NAMES = Object.freeze({
  ar: 'Arabic',
  bn: 'Bengali',
  de: 'German',
  en: 'English',
  es: 'Spanish',
  fr: 'French',
  hi: 'Hindi',
  id: 'Indonesian',
  it: 'Italian',
  ja: 'Japanese',
  ko: 'Korean',
  nl: 'Dutch',
  pl: 'Polish',
  pt: 'Portuguese',
  ru: 'Russian',
  sv: 'Swedish',
  ta: 'Tamil',
  te: 'Telugu',
  th: 'Thai',
  tr: 'Turkish',
  uk: 'Ukrainian',
  vi: 'Vietnamese',
  zh: 'Chinese',
});

const ECOSYSTEM_LABELS = Object.freeze({
  native: 'Native',
  nuvio: 'Nuvio',
  miru: 'Miru',
  mangayomi: 'Mangayomi',
  federation: 'Federation',
});

const HEALTH_LABELS = Object.freeze({
  healthy: 'Healthy',
  degraded: 'Degraded',
  disabled: 'Disabled',
  unknown: 'Awaiting probe',
});

// ---- DOM helpers ----

function qs(selector, root = document) {
  return root.querySelector(selector);
}

function qsa(selector, root = document) {
  return Array.from(root.querySelectorAll(selector));
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') {
      node.className = value;
    } else if (key === 'dataset' && typeof value === 'object') {
      for (const [dk, dv] of Object.entries(value)) {
        if (dv !== undefined && dv !== null) node.dataset[dk] = String(dv);
      }
    } else if (key === 'text') {
      node.textContent = String(value);
    } else if (value === true) {
      node.setAttribute(key, '');
    } else {
      node.setAttribute(key, String(value));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  return node;
}

function setText(node, value) {
  if (node) node.textContent = value;
}

function setHidden(node, hidden) {
  if (node) node.hidden = Boolean(hidden);
}

function announce(message) {
  const region = qs('[data-announcer]');
  if (!region) return;
  region.textContent = '';
  window.setTimeout(() => {
    region.textContent = message;
  }, 20);
}

function languageLabel(code) {
  const lower = String(code || '').toLowerCase();
  if (LANGUAGE_NAMES[lower]) return LANGUAGE_NAMES[lower];
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
      const display = new Intl.DisplayNames(['en'], { type: 'language' }).of(lower);
      if (display) return display;
    }
  } catch {
    // Fallback below
  }
  return lower.toUpperCase();
}

function ecosystemLabel(key) {
  const lower = String(key || '').toLowerCase();
  return ECOSYSTEM_LABELS[lower] || (lower ? lower.charAt(0).toUpperCase() + lower.slice(1) : 'Unknown');
}

function healthLabel(state) {
  return HEALTH_LABELS[state] || HEALTH_LABELS.unknown;
}

function formatNumber(n) {
  return typeof n === 'number' && Number.isFinite(n) ? String(n) : '0';
}

function formatRelativeTime(iso) {
  if (!iso) return 'Not checked yet';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 'Unknown';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  return `${diffDay}d ago`;
}

function formatUptime(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function formatClock(date = new Date()) {
  try {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return date.toISOString().slice(11, 19);
  }
}

function computeCounts(providers, apiCounts) {
  if (apiCounts && typeof apiCounts.total === 'number' && typeof apiCounts.available === 'number') {
    return {
      total: apiCounts.total,
      available: apiCounts.available,
      healthy: typeof apiCounts.healthy === 'number' ? apiCounts.healthy : 0,
      degraded: typeof apiCounts.degraded === 'number' ? apiCounts.degraded : 0,
      disabledByHealth: typeof apiCounts.disabledByHealth === 'number' ? apiCounts.disabledByHealth : 0,
    };
  }
  const list = Array.isArray(providers) ? providers : [];
  const available = list.filter(p => p && p.available);
  return {
    total: list.length,
    available: available.length,
    healthy: available.filter(p => p.health && p.health.state === 'healthy').length,
    degraded: available.filter(p => p.health && p.health.state === 'degraded').length,
    disabledByHealth: available.filter(p => p.health && p.health.state === 'disabled').length,
  };
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        accept: 'application/json',
        ...(options.headers || {}),
      },
      cache: 'no-store',
    });
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    return { ok: response.ok, status: response.status, data };
  } finally {
    window.clearTimeout(timeout);
  }
}

async function copyText(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  const area = el('textarea', { readonly: true, 'aria-hidden': 'true' });
  area.value = text;
  area.style.position = 'fixed';
  area.style.top = '-9999px';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(area);
  return ok;
}

function flashCopyButton(button, success) {
  const label = qs('.copy-label', button);
  const original = label ? label.textContent : '';
  button.classList.toggle('is-copied', success);
  if (label) label.textContent = success ? 'Copied' : 'Copy failed';
  announce(success ? 'Copied to clipboard.' : 'Could not copy automatically.');
  window.setTimeout(() => {
    button.classList.remove('is-copied');
    if (label) label.textContent = original || 'Copy';
  }, 1800);
}

// ---- Shared shell behavior ----

function initShell() {
  const header = qs('[data-header]');
  if (header) {
    const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }
  const yearEl = qs('[data-year]');
  if (yearEl) {
    yearEl.textContent = String(new Date().getFullYear());
  }
}

// ---- Home page ----

function initHomePage() {
  const band = qs('[data-signal-band]');
  if (!band) return;

  const updatedEl = qs('[data-home-updated]');
  const refreshBtn = qs('[data-home-refresh]');
  const retryBtn = qs('[data-home-retry]');
  const errorBox = qs('[data-home-error]');
  const errorText = qs('[data-home-error-text]');
  const pillsList = qs('[data-home-providers]');

  const statEls = {
    total: qs('[data-stat="total"]'),
    available: qs('[data-stat="available"]'),
    healthy: qs('[data-stat="healthy"]'),
    degraded: qs('[data-stat="degraded"]'),
  };

  let loading = false;

  async function loadSummary() {
    if (loading) return;
    loading = true;
    band.dataset.state = 'loading';
    if (refreshBtn) {
      refreshBtn.disabled = true;
      refreshBtn.classList.add('is-spinning');
    }
    setHidden(errorBox, true);

    try {
      const res = await fetchJson('/api/providers');
      if (!res.ok || !res.data) {
        throw new Error(`HTTP ${res.status}`);
      }
      const providers = Array.isArray(res.data.providers) ? res.data.providers : [];
      const counts = computeCounts(providers, res.data.stats);

      setText(statEls.total, formatNumber(counts.total));
      setText(statEls.available, formatNumber(counts.available));
      setText(statEls.healthy, formatNumber(counts.healthy));
      setText(statEls.degraded, formatNumber(counts.degraded));

      const available = providers.filter(p => p && p.available);
      if (pillsList) {
        pillsList.replaceChildren();
        if (available.length === 0) {
          pillsList.appendChild(
            el('li', {
              class: 'source-pill source-pill--quiet',
              text: counts.total === 0 ? 'No providers registered on this instance yet' : 'No providers are currently available',
            }),
          );
        } else {
          const shown = available.slice(0, 12);
          for (const provider of shown) {
            const state = provider.health?.state || 'unknown';
            pillsList.appendChild(
              el(
                'li',
                {
                  class: `source-pill source-pill--${state}`,
                  title: `${provider.name} — ${healthLabel(state)}`,
                },
                el('span', { class: 'pill-dot', 'aria-hidden': 'true' }),
                provider.name || provider.id,
              ),
            );
          }
          if (available.length > shown.length) {
            pillsList.appendChild(
              el('li', {
                class: 'source-pill source-pill--quiet',
                text: `+${available.length - shown.length} more`,
              }),
            );
          }
        }
      }

      setText(updatedEl, `Updated ${formatClock()}`);
      band.dataset.state = 'ready';
    } catch {
      band.dataset.state = 'error';
      setText(errorText, 'Network telemetry is unavailable right now. The rest of the page still works.');
      setHidden(errorBox, false);
      setText(updatedEl, 'Unable to read index');
      if (pillsList && pillsList.children.length === 0) {
        pillsList.appendChild(el('li', { class: 'source-pill source-pill--quiet', text: 'Unavailable' }));
      }
    } finally {
      loading = false;
      if (refreshBtn) {
        refreshBtn.disabled = false;
        refreshBtn.classList.remove('is-spinning');
      }
    }
  }

  refreshBtn?.addEventListener('click', loadSummary);
  retryBtn?.addEventListener('click', loadSummary);
  void loadSummary();
}

// ---- Configure page ----

function initConfigurePage() {
  const providersLoading = qs('#providers-loading');
  const providersError = qs('#providers-error');
  const providersErrorText = qs('[data-providers-error-text]');
  const providersEmpty = qs('#providers-empty');
  const emptyTitle = qs('[data-empty-title]');
  const emptyText = qs('[data-empty-text]');
  const providersContent = qs('#providers-content');
  const providersInlineError = qs('#providers-inline-error');
  const providersInlineErrorText = qs('[data-providers-inline-error-text]');
  const providerGroups = qs('#provider-groups');
  const emptyFilterState = qs('#empty-filter-state');
  const hiddenNote = qs('[data-hidden-note]');

  const searchInput = qs('#provider-search');
  const clearSearchBtn = qs('[data-clear-search]');
  const ecosystemSelect = qs('#filter-ecosystem');
  const languageSelect = qs('#filter-language');
  const regionSelect = qs('#filter-region');
  const groupSelect = qs('#filter-group');

  const selectedCountEl = qs('[data-selected-count]');
  const availableCountEl = qs('[data-available-count]');
  const visibleNoteEl = qs('[data-visible-note]');
  const selectAllBtn = qs('[data-select-all]');
  const clearSelectionBtn = qs('[data-clear-selection]');
  const resetAllBtn = qs('[data-reset-all]');
  const refreshBtn = qs('[data-providers-refresh]');

  const modeDescriptionEl = qs('#mode-description');
  const maxResultsInput = qs('#max-results');
  const maxResultsValue = qs('#max-results-value');
  const sortSelect = qs('#sort');
  const sortHelpEl = qs('#sort-help');
  const qualityCountEl = qs('[data-quality-count]');
  const qualityErrorEl = qs('#quality-error');
  const languageChipsEl = qs('[data-language-chips]');
  const languageCountEl = qs('[data-language-count]');
  const languageErrorEl = qs('#language-error');
  const subtitlesInput = qs('#subtitles');
  const proxyInput = qs('#proxy');

  const journeySources = qs('[data-journey-sources]');
  const journeyPrefs = qs('[data-journey-prefs]');
  const journeyInstall = qs('[data-journey-install]');

  const summaryBadge = qs('[data-summary-badge]');
  const summarySources = qs('[data-summary-sources]');
  const summaryMode = qs('[data-summary-mode]');
  const summaryResults = qs('[data-summary-results]');
  const summaryQualities = qs('[data-summary-qualities]');
  const summarySort = qs('[data-summary-sort]');
  const summaryLanguages = qs('[data-summary-languages]');
  const summarySubtitles = qs('[data-summary-subtitles]');
  const summaryProxy = qs('[data-summary-proxy]');
  const generateBtn = qs('[data-generate]');
  const generateSpinner = qs('.spinner', generateBtn || undefined);
  const generateLabel = qs('[data-generate-label]');
  const generateHint = qs('[data-generate-hint]');
  const generateError = qs('[data-generate-error]');
  const generateErrorText = qs('[data-generate-error-text]');

  const installStatus = qs('[data-install-status]');
  const installStatusText = qs('[data-install-status-text]');
  const installLead = qs('[data-install-lead]');
  const installEmpty = qs('#install-empty');
  const installResult = qs('#install-result');
  const staleNotice = qs('[data-stale-notice]');
  const resultSummary = qs('[data-result-summary]');
  const stremioLink = qs('[data-stremio-link]');
  const webLink = qs('[data-web-link]');
  const manifestUrlEl = qs('[data-manifest-url]');
  const stremioUrlEl = qs('[data-stremio-url]');
  const webUrlEl = qs('[data-web-url]');
  const quickstartConfigureEl = qs('[data-quickstart-configure]');

  const configureUrl = `${window.location.origin}/configure`;
  setText(quickstartConfigureEl, configureUrl);

  const state = {
    loaded: false,
    loading: false,
    generating: false,
    allProviders: [],
    availableProviders: [],
    defaults: {
      mode: 'balanced',
      maxResults: 40,
      qualities: [...QUALITY_VALUES],
      preferLanguages: ['en'],
      subtitles: true,
      proxy: true,
      sort: 'quality',
    },
    selectedIds: new Set(),
    mode: 'balanced',
    maxResults: 40,
    qualities: new Set(QUALITY_VALUES),
    preferLanguages: new Set(['en']),
    subtitles: true,
    proxy: true,
    sort: 'quality',
    generatedSnapshot: null,
    copyValues: {
      manifestUrl: '',
      stremioUrl: '',
      webUrl: '',
      quickstartCommand: 'npm install && npm run build\nnpm start',
      configureUrl,
    },
  };

  function currentPayload() {
    const selected = state.availableProviders.filter(p => state.selectedIds.has(p.id)).map(p => p.id);
    const qualities = QUALITY_VALUES.filter(q => state.qualities.has(q));
    const preferLanguages = Array.from(state.preferLanguages).slice(0, MAX_PREFERRED_LANGUAGES);
    return {
      providers: selected,
      mode: state.mode,
      maxResults: state.maxResults,
      qualities,
      preferLanguages,
      subtitles: state.subtitles,
      proxy: state.proxy,
      sort: state.sort,
    };
  }

  function snapshotKey() {
    const p = currentPayload();
    return JSON.stringify({
      ...p,
      providers: [...p.providers].sort(),
      preferLanguages: [...p.preferLanguages].sort(),
    });
  }

  function populateSelect(select, values, allLabel, formatter = v => v) {
    if (!select) return;
    const prev = select.value;
    select.replaceChildren(el('option', { value: 'all', text: allLabel }));
    for (const val of values) {
      select.appendChild(el('option', { value: val, text: formatter(val) }));
    }
    select.value = values.includes(prev) ? prev : 'all';
  }

  function populateFilters() {
    const ecosystems = new Set();
    const languages = new Set();
    const regions = new Set();
    for (const p of state.availableProviders) {
      for (const e of p.ecosystems || []) ecosystems.add(e);
      for (const l of p.languages || []) languages.add(String(l).toLowerCase());
      for (const r of p.regions || []) regions.add(r);
    }
    populateSelect(ecosystemSelect, Array.from(ecosystems).sort(), 'All ecosystems', ecosystemLabel);
    populateSelect(languageSelect, Array.from(languages).sort(), 'All languages', languageLabel);
    populateSelect(regionSelect, Array.from(regions).sort(), 'All regions', r => r.toUpperCase());

    if (languageChipsEl) {
      const langList = new Set(['en', ...state.preferLanguages, ...languages]);
      const sorted = Array.from(langList).sort((a, b) => {
        if (a === 'en') return -1;
        if (b === 'en') return 1;
        return languageLabel(a).localeCompare(languageLabel(b));
      });
      languageChipsEl.replaceChildren();
      for (const code of sorted) {
        const input = el('input', {
          class: 'sr-only',
          type: 'checkbox',
          name: 'preferred-language',
          value: code,
          checked: state.preferLanguages.has(code),
        });
        input.addEventListener('change', () => {
          if (input.checked) {
            if (state.preferLanguages.size >= MAX_PREFERRED_LANGUAGES) {
              input.checked = false;
              setHidden(languageErrorEl, false);
              return;
            }
            state.preferLanguages.add(code);
          } else {
            state.preferLanguages.delete(code);
          }
          setHidden(languageErrorEl, true);
          syncUI();
        });
        languageChipsEl.appendChild(
          el('label', { class: 'chip' }, input, el('span', { text: languageLabel(code) })),
        );
      }
    }
  }

  function filteredProviders() {
    const query = (searchInput?.value || '').trim().toLowerCase();
    const eco = ecosystemSelect?.value || 'all';
    const lang = languageSelect?.value || 'all';
    const reg = regionSelect?.value || 'all';
    return state.availableProviders.filter(p => {
      if (eco !== 'all' && !(p.ecosystems || []).includes(eco)) return false;
      if (lang !== 'all' && !(p.languages || []).map(l => String(l).toLowerCase()).includes(lang)) return false;
      if (reg !== 'all' && !(p.regions || []).includes(reg)) return false;
      if (query) {
        const haystack = [
          p.name,
          p.id,
          p.description,
          ...(p.ecosystems || []),
          ...(p.languages || []).map(languageLabel),
          ...(p.regions || []),
          ...(p.capabilities || []),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
  }

  function renderProviderGroups() {
    if (!providerGroups) return;
    const filtered = filteredProviders();
    const totalAvail = state.availableProviders.length;
    setHidden(clearSearchBtn, !(searchInput?.value || '').length);

    if (visibleNoteEl) {
      visibleNoteEl.textContent = filtered.length !== totalAvail ? ` (${filtered.length} shown)` : '';
    }

    if (filtered.length === 0) {
      providerGroups.replaceChildren();
      setHidden(emptyFilterState, false);
      return;
    }
    setHidden(emptyFilterState, true);

    const groupBy = groupSelect?.value || 'ecosystem';
    const groups = new Map();
    for (const p of filtered) {
      let keys;
      if (groupBy === 'language') keys = (p.languages && p.languages.length ? p.languages : ['en']).map(l => languageLabel(l));
      else if (groupBy === 'region') keys = (p.regions && p.regions.length ? p.regions : ['global']).map(r => r.toUpperCase());
      else keys = (p.ecosystems && p.ecosystems.length ? p.ecosystems : ['native']).map(ecosystemLabel);
      for (const k of keys) {
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(p);
      }
    }

    const fragment = document.createDocumentFragment();
    const sortedGroupNames = Array.from(groups.keys()).sort((a, b) => a.localeCompare(b));
    for (const groupName of sortedGroupNames) {
      const items = groups.get(groupName).sort((a, b) => a.name.localeCompare(b.name));
      const cardsGrid = el('div', { class: 'provider-cards' });
      for (const p of items) {
        const healthState = p.health?.state || 'unknown';
        const selected = state.selectedIds.has(p.id);
        const checkbox = el('input', {
          type: 'checkbox',
          checked: selected,
          'aria-label': `Include ${p.name}`,
          dataset: { providerId: p.id },
        });
        const card = el('label', { class: `provider-card${selected ? ' is-selected' : ''}` });
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) state.selectedIds.add(p.id);
          else state.selectedIds.delete(p.id);
          qsa('input[data-provider-id]', providerGroups)
            .filter(cb => cb.dataset.providerId === p.id)
            .forEach(cb => {
              cb.checked = checkbox.checked;
              cb.closest('.provider-card')?.classList.toggle('is-selected', checkbox.checked);
            });
          syncUI();
        });
        const metaTags = [];
        for (const cap of (p.capabilities || []).slice(0, 3)) {
          metaTags.push(el('span', { class: 'meta-tag', text: cap }));
        }
        for (const lang of (p.languages || []).slice(0, 2)) {
          metaTags.push(el('span', { class: 'meta-tag', text: String(lang).toUpperCase() }));
        }
        const badgeText = p.health && typeof p.health.score === 'number' && healthState !== 'unknown'
          ? `${healthLabel(healthState)} · ${p.health.score}`
          : healthLabel(healthState);
        const body = el(
          'span',
          { class: 'provider-card-body' },
          el(
            'span',
            { class: 'provider-card-top' },
            el('span', { class: 'provider-card-name', text: p.name || p.id }),
            el('span', { class: `badge badge--${healthState}`, text: badgeText }),
          ),
          p.description ? el('span', { class: 'provider-card-desc', text: p.description }) : null,
          metaTags.length ? el('span', { class: 'provider-card-meta' }, ...metaTags) : null,
        );
        card.appendChild(checkbox);
        card.appendChild(body);
        cardsGrid.appendChild(card);
      }
      fragment.appendChild(
        el(
          'section',
          { class: 'provider-group' },
          el(
            'div',
            { class: 'provider-group-head' },
            el('h3', { class: 'provider-group-title', text: groupName }),
            el('span', { class: 'provider-group-count', text: `${items.length}` }),
          ),
          cardsGrid,
        ),
      );
    }
    providerGroups.replaceChildren(fragment);
  }

  function syncUI() {
    const availCount = state.availableProviders.length;
    const selectedCount = state.availableProviders.filter(p => state.selectedIds.has(p.id)).length;
    const qualityCount = state.qualities.size;

    setText(selectedCountEl, formatNumber(selectedCount));
    setText(availableCountEl, formatNumber(availCount));
    setText(maxResultsValue, formatNumber(state.maxResults));
    setText(modeDescriptionEl, MODE_DESCRIPTIONS[state.mode] || MODE_DESCRIPTIONS.balanced);
    setText(sortHelpEl, SORT_HELP[state.sort] || SORT_HELP.quality);
    setText(qualityCountEl, `${qualityCount} of ${QUALITY_VALUES.length} selected`);
    setHidden(qualityErrorEl, qualityCount > 0);
    setText(languageCountEl, `${state.preferLanguages.size} of ${MAX_PREFERRED_LANGUAGES} max`);

    // Journey & Summary
    setText(
      journeySources,
      !state.loaded ? 'Loading index…' : availCount === 0 ? 'None available' : `${selectedCount} of ${availCount} selected`,
    );
    setText(journeyPrefs, `${MODE_LABELS[state.mode] || 'Balanced'} · ${state.maxResults} results`);

    setText(summarySources, !state.loaded ? '—' : availCount === 0 ? '0 available' : selectedCount === availCount ? `All ${availCount}` : `${selectedCount} of ${availCount}`);
    setText(summaryMode, MODE_LABELS[state.mode] || 'Balanced');
    setText(summaryResults, formatNumber(state.maxResults));
    setText(summaryQualities, qualityCount === QUALITY_VALUES.length ? `All ${QUALITY_VALUES.length} qualities` : qualityCount === 0 ? 'None selected' : `${qualityCount} selected`);
    setText(summarySort, SORT_LABELS[state.sort] || 'Quality first');
    const langLabels = Array.from(state.preferLanguages).map(languageLabel);
    setText(summaryLanguages, langLabels.length === 0 ? 'None' : langLabels.length <= 2 ? langLabels.join(', ') : `${langLabels.slice(0, 2).join(', ')} +${langLabels.length - 2}`);
    setText(summarySubtitles, state.subtitles ? 'On' : 'Off');
    setText(summaryProxy, state.proxy ? 'On' : 'Off');

    // Validation & Generate button
    let canGenerate = true;
    let hint = 'Ready to generate your signed install link.';
    let badgeText = 'Ready';
    let badgeTone = 'ok';

    if (!state.loaded) {
      canGenerate = false;
      hint = 'Waiting for the provider index…';
      badgeText = 'Loading index';
      badgeTone = 'neutral';
    } else if (availCount === 0) {
      canGenerate = false;
      hint = 'No providers are available on this instance yet.';
      badgeText = 'No sources';
      badgeTone = 'warn';
    } else if (selectedCount === 0) {
      canGenerate = false;
      hint = 'Select at least one available source.';
      badgeText = 'Pick a source';
      badgeTone = 'warn';
    } else if (qualityCount === 0) {
      canGenerate = false;
      hint = 'Select at least one picture quality.';
      badgeText = 'Pick a quality';
      badgeTone = 'warn';
    }

    if (summaryBadge) {
      summaryBadge.textContent = badgeText;
      summaryBadge.dataset.tone = badgeTone;
    }
    if (generateBtn) {
      generateBtn.disabled = !canGenerate || state.generating;
    }
    setText(generateHint, hint);

    // Stale notice if settings changed after generating
    if (state.generatedSnapshot) {
      const stale = snapshotKey() !== state.generatedSnapshot;
      setHidden(staleNotice, !stale);
      if (stale && installStatus && installStatusText) {
        installStatus.dataset.tone = 'warn';
        setText(installStatusText, 'Settings changed — regenerate');
      } else if (!stale && installStatus && installStatusText) {
        installStatus.dataset.tone = 'ok';
        setText(installStatusText, 'Install link ready');
      }
    }
  }

  function applyDefaults(defaults) {
    state.mode = defaults.mode && MODE_LABELS[defaults.mode] ? defaults.mode : 'balanced';
    state.maxResults = typeof defaults.maxResults === 'number' ? Math.max(5, Math.min(100, defaults.maxResults)) : 40;
    state.qualities = new Set(Array.isArray(defaults.qualities) && defaults.qualities.length ? defaults.qualities : QUALITY_VALUES);
    state.preferLanguages = new Set(Array.isArray(defaults.preferLanguages) ? defaults.preferLanguages.map(l => String(l).toLowerCase()) : ['en']);
    state.subtitles = typeof defaults.subtitles === 'boolean' ? defaults.subtitles : true;
    state.proxy = typeof defaults.proxy === 'boolean' ? defaults.proxy : true;
    state.sort = defaults.sort && SORT_LABELS[defaults.sort] ? defaults.sort : 'quality';

    state.selectedIds = new Set(state.availableProviders.map(p => p.id));

    qsa('input[name="mode"]').forEach(input => {
      input.checked = input.value === state.mode;
    });
    if (maxResultsInput) maxResultsInput.value = String(state.maxResults);
    if (sortSelect) sortSelect.value = state.sort;
    qsa('input[name="quality"]').forEach(input => {
      input.checked = state.qualities.has(input.value);
    });
    if (subtitlesInput) subtitlesInput.checked = state.subtitles;
    if (proxyInput) proxyInput.checked = state.proxy;
    setHidden(languageErrorEl, true);
    setHidden(generateError, true);
  }

  async function loadProviders(isRefresh = false) {
    if (state.loading) return;
    state.loading = true;
    if (refreshBtn) refreshBtn.classList.add('is-spinning');

    if (!isRefresh) {
      setHidden(providersLoading, false);
      setHidden(providersError, true);
      setHidden(providersEmpty, true);
      setHidden(providersContent, true);
    } else {
      setHidden(providersInlineError, true);
    }

    try {
      const res = await fetchJson(isRefresh ? '/api/providers' : '/api/config/default');
      if (!res.ok || !res.data) {
        throw new Error(`HTTP ${res.status}`);
      }
      const list = Array.isArray(res.data.providers) ? res.data.providers : [];
      state.allProviders = list;
      state.availableProviders = list.filter(p => p && p.available);

      if (!isRefresh && res.data.config) {
        state.defaults = { ...state.defaults, ...res.data.config };
        applyDefaults(state.defaults);
      } else {
        const validIds = new Set(state.availableProviders.map(p => p.id));
        const nextSelected = new Set(Array.from(state.selectedIds).filter(id => validIds.has(id)));
        state.selectedIds = nextSelected.size > 0 || state.loaded ? nextSelected : validIds;
      }

      state.loaded = true;
      setHidden(providersLoading, true);
      setHidden(providersError, true);

      const hiddenCount = Math.max(0, state.allProviders.length - state.availableProviders.length);
      if (hiddenCount > 0) {
        setText(hiddenNote, `${hiddenCount} reviewed ${hiddenCount === 1 ? 'provider is' : 'providers are'} unavailable on this instance and hidden from selection.`);
        setHidden(hiddenNote, false);
      } else {
        setHidden(hiddenNote, true);
      }

      if (state.availableProviders.length === 0) {
        setText(emptyTitle, state.allProviders.length === 0 ? 'No providers are registered yet.' : 'No sources are available right now.');
        setText(
          emptyText,
          state.allProviders.length === 0
            ? 'This instance has no reviewed providers registered yet. Add providers on the server and refresh the index.'
            : 'All registered providers are currently unavailable on this instance. Check the status page for details.',
        );
        setHidden(providersEmpty, false);
        setHidden(providersContent, true);
      } else {
        setHidden(providersEmpty, true);
        setHidden(providersContent, false);
        populateFilters();
        renderProviderGroups();
      }
      syncUI();
    } catch {
      setHidden(providersLoading, true);
      if (isRefresh && state.loaded) {
        setText(providersInlineErrorText, 'Could not refresh the provider index. Showing the last loaded list.');
        setHidden(providersInlineError, false);
      } else {
        setText(providersErrorText, 'This Vega instance did not answer. Check that the server is running, then try again.');
        setHidden(providersError, false);
        setHidden(providersContent, true);
        setHidden(providersEmpty, true);
        state.loaded = false;
        syncUI();
      }
    } finally {
      state.loading = false;
      if (refreshBtn) refreshBtn.classList.remove('is-spinning');
    }
  }

  async function generateLink() {
    if (state.generating) return;
    const payload = currentPayload();
    if (payload.providers.length === 0 || payload.qualities.length === 0) {
      syncUI();
      return;
    }

    state.generating = true;
    setHidden(generateError, true);
    if (generateBtn) generateBtn.disabled = true;
    setHidden(generateSpinner, false);
    setText(generateLabel, 'Generating…');

    try {
      const res = await fetchJson('/api/config', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok || !res.data || !res.data.manifestUrl) {
        const message = res.status === 429
          ? 'Too many requests right now. Wait a moment and try again.'
          : res.data?.detail || 'The server rejected this configuration. Review your selections and try again.';
        throw new Error(message);
      }

      const { manifestUrl, stremioUrl, webUrl } = res.data;
      state.copyValues.manifestUrl = manifestUrl;
      state.copyValues.stremioUrl = stremioUrl;
      state.copyValues.webUrl = webUrl;
      state.generatedSnapshot = snapshotKey();

      if (stremioLink) stremioLink.setAttribute('href', stremioUrl);
      if (webLink) webLink.setAttribute('href', webUrl);
      setText(manifestUrlEl, manifestUrl);
      setText(stremioUrlEl, String(stremioUrl).replace(/^stremio:\/\//i, ''));
      setText(webUrlEl, webUrl);

      const countText = payload.providers.length === state.availableProviders.length
        ? `All ${payload.providers.length} available sources`
        : `${payload.providers.length} source${payload.providers.length === 1 ? '' : 's'}`;
      setText(resultSummary, `${countText} · ${MODE_LABELS[payload.mode]} mode · up to ${payload.maxResults} results`);

      setHidden(installEmpty, true);
      setHidden(installResult, false);
      setHidden(staleNotice, true);
      if (installStatus) installStatus.dataset.tone = 'ok';
      setText(installStatusText, 'Install link ready');
      setText(installLead, 'Your signed install links are ready below. Open directly in Stremio or copy the manifest URL.');
      setText(journeyInstall, 'Link ready');
      announce('Install link generated.');

      qs('#install-title')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (error) {
      setText(generateErrorText, error instanceof Error ? error.message : 'Failed to generate install link.');
      setHidden(generateError, false);
    } finally {
      state.generating = false;
      setHidden(generateSpinner, true);
      setText(generateLabel, 'Generate install link');
      syncUI();
    }
  }

  // Event bindings
  qsa('[data-providers-retry]').forEach(btn => btn.addEventListener('click', () => loadProviders(state.loaded)));
  refreshBtn?.addEventListener('click', () => loadProviders(true));

  searchInput?.addEventListener('input', renderProviderGroups);
  clearSearchBtn?.addEventListener('click', () => {
    if (searchInput) {
      searchInput.value = '';
      searchInput.focus();
    }
    renderProviderGroups();
  });
  ecosystemSelect?.addEventListener('change', renderProviderGroups);
  languageSelect?.addEventListener('change', renderProviderGroups);
  regionSelect?.addEventListener('change', renderProviderGroups);
  groupSelect?.addEventListener('change', renderProviderGroups);

  qs('[data-clear-filters]')?.addEventListener('click', () => {
    if (searchInput) searchInput.value = '';
    if (ecosystemSelect) ecosystemSelect.value = 'all';
    if (languageSelect) languageSelect.value = 'all';
    if (regionSelect) regionSelect.value = 'all';
    renderProviderGroups();
  });

  selectAllBtn?.addEventListener('click', () => {
    for (const p of state.availableProviders) state.selectedIds.add(p.id);
    renderProviderGroups();
    syncUI();
  });

  clearSelectionBtn?.addEventListener('click', () => {
    state.selectedIds.clear();
    renderProviderGroups();
    syncUI();
  });

  resetAllBtn?.addEventListener('click', () => {
    applyDefaults(state.defaults);
    populateFilters();
    renderProviderGroups();
    syncUI();
    announce('Configuration reset to defaults.');
  });

  qsa('input[name="mode"]').forEach(input => {
    input.addEventListener('change', () => {
      if (input.checked) {
        state.mode = input.value;
        syncUI();
      }
    });
  });

  maxResultsInput?.addEventListener('input', () => {
    state.maxResults = Number(maxResultsInput.value) || 40;
    syncUI();
  });

  sortSelect?.addEventListener('change', () => {
    state.sort = sortSelect.value;
    syncUI();
  });

  qsa('input[name="quality"]').forEach(input => {
    input.addEventListener('change', () => {
      if (input.checked) state.qualities.add(input.value);
      else state.qualities.delete(input.value);
      syncUI();
    });
  });

  subtitlesInput?.addEventListener('change', () => {
    state.subtitles = Boolean(subtitlesInput.checked);
    syncUI();
  });

  proxyInput?.addEventListener('change', () => {
    state.proxy = Boolean(proxyInput.checked);
    syncUI();
  });

  generateBtn?.addEventListener('click', generateLink);

  qsa('[data-copy]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const key = btn.dataset.copy;
      const value = key ? state.copyValues[key] : '';
      if (!value) return;
      const ok = await copyText(value);
      flashCopyButton(btn, ok);
    });
  });

  syncUI();
  void loadProviders(false);
}

// ---- Status page ----

function initStatusPage() {
  const overallPill = qs('[data-overall-pill]');
  const overallPillText = qs('[data-overall-pill-text]');
  const refreshBtn = qs('[data-status-refresh]');
  const refreshMeta = qs('[data-refresh-meta]');
  const errorBanner = qs('#status-error-banner');
  const errorText = qs('[data-status-error-text]');
  const initialLoading = qs('#status-initial-loading');
  const fatalCard = qs('#status-fatal');
  const fatalText = qs('[data-status-fatal-text]');
  const dashboard = qs('#status-dashboard');

  const serviceCard = qs('[data-service-card]');
  const serviceStatus = qs('[data-service-status]');
  const serviceMeta = qs('[data-service-meta]');
  const versionEl = qs('[data-status-version]');
  const uptimeEl = qs('[data-status-uptime]');
  const regionEl = qs('[data-status-region]');

  const countEls = {
    total: qs('[data-count="total"]'),
    available: qs('[data-count="available"]'),
    healthy: qs('[data-count="healthy"]'),
    degraded: qs('[data-count="degraded"]'),
  };

  const distSegHealthy = qs('[data-dist-seg="healthy"]');
  const distSegDegraded = qs('[data-dist-seg="degraded"]');
  const distSegOther = qs('[data-dist-seg="other"]');
  const distEmpty = qs('[data-dist-empty]');
  const distLegendHealthy = qs('[data-dist-legend="healthy"]');
  const distLegendDegraded = qs('[data-dist-legend="degraded"]');
  const distLegendOther = qs('[data-dist-legend="other"]');
  const distNote = qs('[data-dist-note]');

  const toolbar = qs('#status-ledger-toolbar');
  const searchInput = qs('#status-search');
  const clearSearchBtn = qs('[data-status-clear-search]');
  const filtersContainer = qs('#status-filters');
  const countRow = qs('#status-count-row');
  const visibleCountEl = qs('[data-status-visible-count]');
  const tableScroll = qs('#provider-ledger-scroll');
  const tableBody = qs('#status-table-body');
  const filterEmpty = qs('#status-filter-empty');
  const noProviders = qs('#status-no-providers');

  const state = {
    hasData: false,
    loading: false,
    providers: [],
    filter: 'all',
    pollTimer: null,
  };

  const FILTERS = [
    { key: 'all', label: 'All' },
    { key: 'available', label: 'Available' },
    { key: 'healthy', label: 'Healthy' },
    { key: 'degraded', label: 'Degraded' },
    { key: 'disabled', label: 'Disabled' },
    { key: 'unavailable', label: 'Unavailable' },
  ];

  function matchesFilter(p, key) {
    const h = p.health?.state || 'unknown';
    if (key === 'all') return true;
    if (key === 'available') return Boolean(p.available);
    if (key === 'unavailable') return !p.available;
    return h === key;
  }

  function renderFilterChips() {
    if (!filtersContainer) return;
    filtersContainer.replaceChildren();
    for (const f of FILTERS) {
      const count = state.providers.filter(p => matchesFilter(p, f.key)).length;
      const chip = el('button', {
        type: 'button',
        class: `filter-chip${state.filter === f.key ? ' is-active' : ''}`,
        'aria-pressed': state.filter === f.key ? 'true' : 'false',
        text: `${f.label} (${count})`,
      });
      chip.addEventListener('click', () => {
        state.filter = f.key;
        renderFilterChips();
        renderTable();
      });
      filtersContainer.appendChild(chip);
    }
  }

  function renderTable() {
    if (!tableBody) return;
    const total = state.providers.length;
    setHidden(clearSearchBtn, !(searchInput?.value || '').length);

    if (total === 0) {
      setHidden(toolbar, true);
      setHidden(countRow, true);
      setHidden(tableScroll, true);
      setHidden(filterEmpty, true);
      setHidden(noProviders, false);
      return;
    }

    setHidden(noProviders, true);
    setHidden(toolbar, false);
    setHidden(countRow, false);

    const query = (searchInput?.value || '').trim().toLowerCase();
    const filtered = state.providers
      .filter(p => matchesFilter(p, state.filter))
      .filter(p => {
        if (!query) return true;
        const hay = [p.name, p.id, ...(p.ecosystems || []), ...(p.capabilities || [])].join(' ').toLowerCase();
        return hay.includes(query);
      });

    setText(visibleCountEl, `Showing ${filtered.length} of ${total} provider${total === 1 ? '' : 's'}`);

    if (filtered.length === 0) {
      tableBody.replaceChildren();
      setHidden(tableScroll, true);
      setHidden(filterEmpty, false);
      return;
    }

    setHidden(filterEmpty, true);
    setHidden(tableScroll, false);

    const fragment = document.createDocumentFragment();
    for (const p of filtered) {
      const hState = p.health?.state || 'unknown';
      const score = typeof p.health?.score === 'number' ? String(p.health.score) : '—';
      const latency = typeof p.health?.latencyMs === 'number' ? `${Math.round(p.health.latencyMs)} ms` : '—';
      const checked = formatRelativeTime(p.health?.lastCheckedAt);
      const ecosystems = (p.ecosystems || []).map(ecosystemLabel).join(', ') || '—';

      fragment.appendChild(
        el(
          'tr',
          {},
          el(
            'td',
            {},
            el('span', { class: 'provider-cell-name', text: p.name || p.id }),
            el('span', { class: 'provider-cell-id', text: p.id }),
          ),
          el('td', { text: ecosystems }),
          el(
            'td',
            {},
            el('span', {
              class: `badge ${p.available ? 'badge--healthy' : 'badge--unknown'}`,
              text: p.available ? 'Available' : 'Unavailable',
            }),
          ),
          el(
            'td',
            {},
            el('span', {
              class: `badge badge--${hState}`,
              text: healthLabel(hState),
            }),
          ),
          el('td', { text: score }),
          el('td', { text: latency }),
          el('td', { text: checked }),
        ),
      );
    }
    tableBody.replaceChildren(fragment);
  }

  function renderDistribution(counts) {
    const avail = counts.available;
    const healthy = counts.healthy;
    const degraded = counts.degraded;
    const other = Math.max(0, avail - healthy - degraded);

    setText(distLegendHealthy, formatNumber(healthy));
    setText(distLegendDegraded, formatNumber(degraded));
    setText(distLegendOther, formatNumber(other));

    if (avail === 0) {
      if (distSegHealthy) distSegHealthy.style.width = '0%';
      if (distSegDegraded) distSegDegraded.style.width = '0%';
      if (distSegOther) distSegOther.style.width = '0%';
      setHidden(distEmpty, false);
      setText(
        distNote,
        counts.total === 0
          ? 'No providers are registered on this instance yet.'
          : 'No providers are currently available for selection.',
      );
      return;
    }

    setHidden(distEmpty, true);
    if (distSegHealthy) distSegHealthy.style.width = `${((healthy / avail) * 100).toFixed(1)}%`;
    if (distSegDegraded) distSegDegraded.style.width = `${((degraded / avail) * 100).toFixed(1)}%`;
    if (distSegOther) distSegOther.style.width = `${((other / avail) * 100).toFixed(1)}%`;

    if (counts.disabledByHealth > 0) {
      setText(distNote, `${counts.disabledByHealth} available provider${counts.disabledByHealth === 1 ? ' is' : 's are'} currently disabled by health checks.`);
    } else if (other > 0 && healthy === 0 && degraded === 0) {
      setText(distNote, `All ${avail} available provider${avail === 1 ? ' is' : 's are'} awaiting their first health probe.`);
    } else {
      setText(distNote, `${healthy} of ${avail} available provider${avail === 1 ? '' : 's'} currently report healthy.`);
    }
  }

  async function refresh() {
    if (state.loading) return;
    state.loading = true;
    if (refreshBtn) {
      refreshBtn.disabled = true;
      refreshBtn.classList.add('is-spinning');
      const sp = qs('.spinner', refreshBtn);
      setHidden(sp, false);
    }

    try {
      const [statusResult, healthResult, readyResult] = await Promise.allSettled([
        fetchJson('/api/status'),
        fetchJson('/healthz'),
        fetchJson('/readyz'),
      ]);

      if (statusResult.status !== 'fulfilled' || !statusResult.value.ok || !statusResult.value.data) {
        throw new Error('status_unreachable');
      }

      const data = statusResult.value.data;
      const healthData = healthResult.status === 'fulfilled' ? healthResult.value : null;
      const readyData = readyResult.status === 'fulfilled' ? readyResult.value : null;

      const providers = Array.isArray(data.providers) ? data.providers : [];
      const counts = computeCounts(providers, data.providerCounts);
      state.providers = providers;
      state.hasData = true;

      // Overall & service readiness (strictly truthful!)
      const isLive = healthData?.ok && healthData.data?.status === 'ok';
      const isReady = readyData?.ok && readyData.data?.status === 'ready';
      const readyReason = readyData?.data?.reason;

      let svcTone = 'ok';
      let svcLabel = 'Operational';
      let svcMeta = isLive ? 'Health and readiness checks passing' : 'Status endpoint responding';

      if (!isReady) {
        svcTone = 'warn';
        svcLabel = 'Not ready';
        svcMeta = readyReason === 'no_providers_registered'
          ? 'No providers registered'
          : 'Readiness probe did not pass';
      }

      if (serviceCard) serviceCard.dataset.tone = svcTone;
      setText(serviceStatus, svcLabel);
      setText(serviceMeta, svcMeta);

      let pillTone = 'ok';
      let pillLabel = 'Healthy';
      if (counts.total === 0 || readyReason === 'no_providers_registered') {
        pillTone = 'warn';
        pillLabel = 'No providers';
      } else if (!isReady) {
        pillTone = 'warn';
        pillLabel = 'Not ready';
      } else if (counts.available === 0) {
        pillTone = 'warn';
        pillLabel = 'No available sources';
      } else if (counts.disabledByHealth > 0 || counts.degraded > 0) {
        pillTone = 'warn';
        pillLabel = 'Degraded';
      } else if (counts.healthy === 0) {
        pillTone = 'neutral';
        pillLabel = 'Awaiting probes';
      } else if (counts.healthy === counts.available) {
        pillTone = 'ok';
        pillLabel = 'All healthy';
      }

      if (overallPill) overallPill.dataset.tone = pillTone;
      setText(overallPillText, pillLabel);

      setText(versionEl, data.version || healthData?.data?.version || '—');
      setText(uptimeEl, formatUptime(data.uptimeSeconds));
      setText(regionEl, data.region || 'global');

      setText(countEls.total, formatNumber(counts.total));
      setText(countEls.available, formatNumber(counts.available));
      setText(countEls.healthy, formatNumber(counts.healthy));
      setText(countEls.degraded, formatNumber(counts.degraded));

      renderDistribution(counts);
      renderFilterChips();
      renderTable();

      setHidden(initialLoading, true);
      setHidden(fatalCard, true);
      setHidden(errorBanner, true);
      setHidden(dashboard, false);
      setText(refreshMeta, `Updated ${formatClock()} · Auto-refresh every 15s`);
    } catch {
      setHidden(initialLoading, true);
      if (state.hasData) {
        setText(errorText, 'Showing the last known snapshot. Vega will try again automatically.');
        setHidden(errorBanner, false);
        setText(refreshMeta, `Refresh failed at ${formatClock()} · Retrying`);
      } else {
        setHidden(dashboard, true);
        setHidden(fatalCard, false);
        setText(fatalText, 'This Vega instance did not answer. Check that the server is running; this page will keep trying automatically.');
        if (overallPill) overallPill.dataset.tone = 'error';
        setText(overallPillText, 'Unreachable');
        setText(refreshMeta, 'Waiting for server…');
      }
    } finally {
      state.loading = false;
      if (refreshBtn) {
        refreshBtn.disabled = false;
        refreshBtn.classList.remove('is-spinning');
        const sp = qs('.spinner', refreshBtn);
        setHidden(sp, true);
      }
    }
  }

  function schedulePolling() {
    if (state.pollTimer) window.clearInterval(state.pollTimer);
    state.pollTimer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, STATUS_POLL_MS);
  }

  refreshBtn?.addEventListener('click', () => refresh());
  qsa('[data-status-retry]').forEach(btn => btn.addEventListener('click', () => refresh()));

  searchInput?.addEventListener('input', renderTable);
  clearSearchBtn?.addEventListener('click', () => {
    if (searchInput) {
      searchInput.value = '';
      searchInput.focus();
    }
    renderTable();
  });

  qs('[data-status-clear-filters]')?.addEventListener('click', () => {
    state.filter = 'all';
    if (searchInput) searchInput.value = '';
    renderFilterChips();
    renderTable();
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refresh();
  });

  void refresh();
  schedulePolling();
}

// ---- Boot ----

function boot() {
  initShell();
  const page = document.body?.dataset?.page;
  if (page === 'home') initHomePage();
  else if (page === 'configure') initConfigurePage();
  else if (page === 'status') initStatusPage();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
