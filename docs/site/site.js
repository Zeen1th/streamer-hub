// Streamer Hub website: language switch, latest-release download link, the moment you are reading.
(function () {
  'use strict';

  var REPO = 'Zeen1th/streamer-hub';
  var RELEASES = 'https://github.com/' + REPO + '/releases/latest';
  var root = document.documentElement;

  // ---------- Language ----------
  function applyLang(lang) {
    var ar = lang === 'ar';
    root.lang = ar ? 'ar' : 'en';
    root.dir = ar ? 'rtl' : 'ltr';
    document.querySelectorAll('[data-set-lang]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-set-lang') === root.lang));
    });
    var title = document.querySelector('meta[name="title-' + root.lang + '"]');
    if (title) document.title = title.content;
    try { localStorage.setItem('sh-site-lang', root.lang); } catch (e) { /* private mode */ }
  }
  var fromUrl = new URLSearchParams(location.search).get('lang');
  var saved = null;
  try { saved = localStorage.getItem('sh-site-lang'); } catch (e) { /* private mode */ }
  var guess = (navigator.language || '').toLowerCase().indexOf('ar') === 0 ? 'ar' : 'en';
  applyLang(fromUrl === 'ar' || fromUrl === 'en' ? fromUrl : saved || guess);
  document.querySelectorAll('[data-set-lang]').forEach(function (b) {
    b.addEventListener('click', function () { applyLang(b.getAttribute('data-set-lang')); });
  });


  // ---------- Light / dark (the head script already set it before paint) ----------
  function applyTheme(t) {
    t = t === 'dark' ? 'dark' : 'light';
    root.setAttribute('data-theme', t);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = t === 'dark' ? '#0a0a0a' : '#f4f4f5';
    document.querySelectorAll('[data-toggle-theme]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(t === 'dark'));
    });
    return t;
  }
  applyTheme(root.getAttribute('data-theme'));
  document.querySelectorAll('[data-toggle-theme]').forEach(function (b) {
    b.addEventListener('click', function () {
      var t = applyTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
      try { localStorage.setItem('sh-site-theme', t); } catch (e) { /* private mode */ }
    });
  });

  // ---------- Download: the installer of the newest release ----------
  var links = document.querySelectorAll('[data-download]');
  links.forEach(function (a) { a.href = RELEASES; });
  fetch('https://api.github.com/repos/' + REPO + '/releases/latest', { headers: { Accept: 'application/vnd.github+json' } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (release) {
      if (!release || !Array.isArray(release.assets)) return;
      var setup = release.assets.find(function (x) { return /setup.*\.exe$/i.test(x.name); });
      if (!setup) return;
      var mb = Math.round(setup.size / 1048576);
      links.forEach(function (a) { a.href = setup.browser_download_url; });
      document.querySelectorAll('[data-version]').forEach(function (el) {
        el.textContent = (release.tag_name || '').replace(/^v?/, 'v') + (mb ? ' · ' + mb + ' MB' : '');
        el.hidden = false;
      });
    })
    .catch(function () { /* the links already point at the releases page */ });

  // ---------- The timeline: light up the moment being read ----------
  var moments = Array.prototype.slice.call(document.querySelectorAll('.moment'));
  if (moments.length && 'IntersectionObserver' in window) {
    var visible = new Map();
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { visible.set(e.target, e.isIntersecting ? e.intersectionRatio : 0); });
      var best = null, bestRatio = 0;
      moments.forEach(function (m) { var v = visible.get(m) || 0; if (v > bestRatio) { best = m; bestRatio = v; } });
      if (best) moments.forEach(function (m) { m.classList.toggle('is-now', m === best); });
    }, { rootMargin: '-35% 0px -45% 0px', threshold: [0, 0.25, 0.5, 0.75, 1] });
    moments.forEach(function (m) { io.observe(m); });
  }

  // ---------- Guide: mark the section being read in the side list ----------
  var navLinks = Array.prototype.slice.call(document.querySelectorAll('.guide-nav a[href^="#"]'));
  if (navLinks.length && 'IntersectionObserver' in window) {
    var byId = {};
    navLinks.forEach(function (a) { byId[a.getAttribute('href').slice(1)] = a; });
    var sio = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        navLinks.forEach(function (a) { a.classList.remove('is-current'); a.removeAttribute('aria-current'); });
        var a = byId[e.target.id];
        if (a) { a.classList.add('is-current'); a.setAttribute('aria-current', 'true'); }
      });
    }, { rootMargin: '-20% 0px -70% 0px' });
    Object.keys(byId).forEach(function (id) { var s = document.getElementById(id); if (s) sio.observe(s); });
  }
})();
