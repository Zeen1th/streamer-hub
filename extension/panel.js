// First Chatter panel. Reads the published board from the Worker and follows live updates over Twitch PubSub.
// Static files only: no inline script, no external fonts, no dependency on the app being open.

import { initials, viewState } from './panel-state.js';

// Must match the Worker the host publishes to (see extension/worker and Settings > Connections).
const WORKER_URL = 'https://streamerhub-panel.pages.dev';
const POLL_MS = 15 * 60 * 1000;
const VISIBLE_REFRESH_MS = 5 * 60 * 1000;
const TOP_ROWS = 8;

const STRINGS = {
  en: {
    title: 'FIRST CHATTER',
    subtitle: 'ALL TIME',
    unlinkedTitle: 'Not connected',
    unlinkedHint: 'This channel has not linked Streamer Hub to this panel yet.',
    emptyTitle: 'Nobody yet',
    emptyHint: 'The first person to chat after the stream goes live appears here.',
    unavailableTitle: 'Board unavailable',
    unavailableHint: 'Streamer Hub could not be reached. It usually comes back on its own.',
    updated: 'Updated {when}',
  },
  ar: {
    title: 'أول من كتب',
    subtitle: 'كل الأوقات',
    unlinkedTitle: 'غير مرتبطة',
    unlinkedHint: 'القناة لم تربط Streamer Hub بهذه اللوحة بعد.',
    emptyTitle: 'لا أحد بعد',
    emptyHint: 'أول من يكتب في الشات بعد بدء البث يظهر هنا.',
    unavailableTitle: 'اللوحة غير متاحة',
    unavailableHint: 'تعذّر الوصول إلى Streamer Hub الآن. تعود عادةً من تلقاء نفسها.',
    updated: 'آخر نشر {when}',
  },
};

const panel = document.getElementById('panel');
const body = document.getElementById('body');
const titleEl = document.getElementById('title');
const subtitleEl = document.getElementById('subtitle');
const noteEl = document.getElementById('foot-note');

const params = new URLSearchParams(window.location.search);
const preview = params.get('preview');
let strings = STRINGS.en;
let token = null;
let lastBoard = null;
let lastFetchAt = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function applyLanguage(code) {
  strings = String(code).toLowerCase().startsWith('ar') ? STRINGS.ar : STRINGS.en;
  document.documentElement.lang = strings === STRINGS.ar ? 'ar' : 'en';
  document.documentElement.dir = strings === STRINGS.ar ? 'rtl' : 'ltr';
  titleEl.textContent = strings.title;
  subtitleEl.textContent = strings.subtitle;
  if (lastBoard) renderBoard(lastBoard, { animate: false });
}

function relativeDate(at) {
  const date = new Date(at);
  const sameDay = new Date().toDateString() === date.toDateString();
  const locale = document.documentElement.lang === 'ar' ? 'ar' : 'en';
  return date.toLocaleString(locale, sameDay ? { hour: '2-digit', minute: '2-digit' } : { month: 'short', day: 'numeric' });
}

function avatar(login, name, url, className) {
  const disc = el('span', className, initials(name || login));
  if (!url) return disc;
  const img = document.createElement('img');
  img.alt = '';
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.src = url;
  img.addEventListener('error', () => img.remove(), { once: true });
  disc.appendChild(img);
  return disc;
}

function podiumFigure(row, rank, index) {
  const figure = el('figure', rank === 1 ? 'first' : rank === 2 ? 'second' : 'third');
  figure.style.setProperty('--i', String(index));
  const av = avatar(row.login, row.name, row.avatarUrl, 'avatar');
  const medal = el('span', 'medal', String(rank));
  const name = el('span', 'name');
  const bdi = document.createElement('bdi');
  bdi.dir = 'auto';
  bdi.textContent = row.name;
  name.appendChild(bdi);
  const count = el('span', 'count', String(row.count));
  figure.append(av, medal, name, count);
  return figure;
}

function rankedRow(row, rank, index, isNew) {
  const line = el('div', isNew ? 'row is-new' : 'row');
  line.style.setProperty('--i', String(index));
  const nameWrap = document.createElement('bdi');
  nameWrap.dir = 'auto';
  nameWrap.className = 'name';
  nameWrap.textContent = row.name;
  line.append(el('span', 'rank', String(rank)), avatar(row.login, row.name, row.avatarUrl, 'avatar'), nameWrap, el('span', 'count', String(row.count)));
  return line;
}

function stateView(kind) {
  const box = el('div', 'state');
  const badge = el('span', kind === 'empty' ? 'badge trophy' : 'badge');
  badge.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8v4"/><path d="M12 16h.01"/><circle cx="12" cy="12" r="9"/></svg>';
  const copy = {
    unlinked: [strings.unlinkedTitle, strings.unlinkedHint],
    empty: [strings.emptyTitle, strings.emptyHint],
    unavailable: [strings.unavailableTitle, strings.unavailableHint],
  }[kind];
  box.append(badge, el('h2', '', copy[0]), el('p', '', copy[1]));
  return box;
}

function renderBoard(board, options = {}) {
  lastBoard = board;
  const kind = viewState(board, Date.now());
  panel.dataset.state = kind;
  body.replaceChildren();
  noteEl.textContent = '';

  if (kind === 'unlinked' || kind === 'empty') body.append(stateView(kind));

  if (kind === 'rows' || kind === 'stale') {
    const rows = (board.rows ?? []).slice(0, TOP_ROWS);
    const previousTop = options.previousTop;
    const topLogin = rows[0]?.login ?? null;
    const newLogin = options.animate && previousTop && topLogin !== previousTop ? topLogin : null;

    if (rows.length >= 3) {
      const podium = el('div', 'podium');
      const order = [rows[1], rows[0], rows[2]];
      order.forEach((row, i) => podium.append(podiumFigure(row, rows.indexOf(row) + 1, i)));
      body.append(podium);
    }
    const list = el('div', 'rows');
    const start = rows.length >= 3 ? 3 : 0;
    rows.slice(start).forEach((row, i) => list.append(rankedRow(row, start + i + 1, i + (rows.length >= 3 ? 3 : 0), row.login === newLogin)));
    if (list.childElementCount) body.append(list);

    if (kind === 'stale' || board.at) {
      noteEl.textContent = strings.updated.replace('{when}', relativeDate(board.at ?? Date.now()));
    }
  }
}

function renderUnavailable() {
  lastBoard = null;
  panel.dataset.state = 'unavailable';
  body.replaceChildren(stateView('unavailable'));
  noteEl.textContent = '';
}

function renderLoading() {
  panel.dataset.state = 'loading';
  const box = el('div', 'skeleton');
  box.append(el('span'), el('span'), el('span'), el('span'));
  body.replaceChildren(box);
  noteEl.textContent = '';
}

async function refresh() {
  if (preview) return;
  if (!token) return;
  try {
    const response = await fetch(`${WORKER_URL}/board`, {
      headers: { 'x-extension-jwt': token },
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(String(response.status));
    const board = await response.json();
    renderBoard(board, { animate: true, previousTop: lastBoard?.rows?.[0]?.login ?? null });
    lastFetchAt = Date.now();
  } catch {
    renderUnavailable();
  }
}

function renderPreview() {
  const sample = [
    { login: 'iibarne', name: 'IIBARNE', count: 150 },
    { login: 'it1rodi', name: 'IT1RODI', count: 128 },
    { login: 'omarr123', name: 'OMARR123', count: 121 },
    { login: 'jarahh1', name: 'Jarahh1', count: 109 },
    { login: 'champim7', name: 'Champim7', count: 97 },
    { login: 'xlight', name: 'xLight', count: 81 },
    { login: 'noura', name: 'Noura', count: 76 },
    { login: 'khalid', name: 'Khalid', count: 64 },
  ];
  if (preview === 'loading') return renderLoading();
  if (preview === 'unlinked') return renderBoard({ linked: false }, { animate: false });
  if (preview === 'empty') return renderBoard({ linked: true, rows: [], at: Date.now() }, { animate: false });
  if (preview === 'stale') return renderBoard({ linked: true, rows: sample, at: Date.now() - 30 * 60 * 60 * 1000 }, { animate: true });
  if (preview === 'unavailable') return renderUnavailable();
  renderBoard({ linked: true, rows: sample, at: Date.now() }, { animate: true });
}

function start() {
  applyLanguage(params.get('language') ?? navigator.language ?? 'en');
  if (preview) return renderPreview();

  const ext = window.Twitch?.ext;
  if (!ext) return renderUnavailable();

  ext.onContext((context) => {
    if (context?.language) applyLanguage(context.language);
  });
  ext.onAuthorized((auth) => {
    token = auth?.token ?? null;
    void refresh();
  });
  ext.listen('broadcast', (_target, _type, message) => {
    try {
      const data = JSON.parse(String(message));
      renderBoard({ linked: true, at: data.at, rows: data.rows }, { animate: true, previousTop: lastBoard?.rows?.[0]?.login ?? null });
    } catch {
      // ignore malformed broadcasts
    }
  });

  renderLoading();
  window.setInterval(() => {
    if (document.visibilityState === 'visible') void refresh();
  }, POLL_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastFetchAt > VISIBLE_REFRESH_MS) void refresh();
  });
}

start();
