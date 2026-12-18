/* ============================================================
 *  VOTING ACARA — SMK WIRASABA
 *  Aplikasi web (SPA) mobile-first + PWA
 *  - Login satu pintu: kata sandi menentukan peran
 *    (admin -> panel admin, siswa -> alur voting 3 langkah)
 *  - Data tersimpan di Google Sheets melalui Apps Script
 * ============================================================ */
(function () {
  'use strict';

  var Store = window.App.Store;
  var cfg = window.APP_CONFIG || {};
  var School = cfg.SCHOOL_NAME || 'SMK WIRASABA';
  var Contact = cfg.ADMIN_CONTACT || '+6283190500505';
  var ContactIntl = cfg.ADMIN_PHONE_INTL || Contact.replace(/[^0-9]/g, '');
  var NIS_MIN = Number(cfg.NIS_MIN_LENGTH) || 9;
  var NIS_MAX = 30;
  var MAX_PILIHAN = 12;
  var SHEET_DEFAULT = 'https://docs.google.com/spreadsheets/d/1h6mGxYFARK4H4vKAt-78wEmomqDtUJniPII5Z54keRQ/edit';
  var LOCK_MSG = 'Terlalu banyak percobaan. Coba lagi beberapa menit, atau hubungi admin ' + Contact + '.';
  var ADMIN_TABS = ['overview', 'events', 'pilihan', 'voters', 'siswa', 'export', 'settings', 'rekam'];

  /* ---------- State ---------- */
  var state = {
    screen: 'login',
    publicData: null,
    loading: true,
    offline: false,
    loginBusy: false,
    // siswa
    userStep: 'identity',
    identity: null,
    vote: null,
    duplicate: false,
    userStats: null,
    userBusy: false,
    userSelected: '',
    userEvent: null,
    refreshCount: 0,
    // admin
    adminData: null,
    adminError: '',
    adminTab: 'overview',
    refreshing: false,
    adminSubtab: { pilihan: '', siswa: 'daftar' },
    siswaQuery: '',
    siswaPage: 1,
    voters: { eventId: '', query: '', page: 1 },
    recam: { eventId: '', query: '' },
    eventFilter: 'all',
    settingsStatus: '',
    settingsMsg: '',
    // PWA
    installPrompt: null,
    installDismissed: false
  };

  var pollTimer = null;
  var lastAutoRefresh = 0;
  var importState = { rows: [], invalid: 0, text: '' };

  /* ---------- Helpers ---------- */
  function $(id, root) {
    if (!root) return document.getElementById(id);
    if (typeof root.getElementById === 'function') return root.getElementById(id);
    if (typeof root.querySelector === 'function') return root.querySelector('#' + id);
    return document.getElementById(id);
  }
  function qsa(selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); }
  function qs(selector, root) { return (root || document).querySelector(selector); }
  function icon(name, cls) { return '<svg class="' + (cls || '') + '" aria-hidden="true"><use href="#' + name + '"></use></svg>'; }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function toast(message, type, timeout) {
    var rootEl = $('toast-root');
    if (!rootEl) return;
    while (rootEl.children.length >= 2) rootEl.removeChild(rootEl.firstChild);
    var el = document.createElement('div');
    el.className = 'toast ' + (type === 'error' ? 'error' : 'success');
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.innerHTML = icon(type === 'error' ? 'i-alert' : 'i-check') + '<span>' + esc(message) + '</span>';
    rootEl.appendChild(el);
    var life = timeout || (type === 'error' ? 5200 : 3200);
    setTimeout(function () { el.classList.add('leaving'); setTimeout(function () { if (el.parentNode) el.remove(); }, 260); }, life);
  }
  function clearToasts() {
    var rootEl = $('toast-root');
    if (rootEl) rootEl.innerHTML = '';
  }
  function setLoading(button, loading, label) {
    if (!button) return;
    if (loading) {
      if (!button.dataset.originalHtml) button.dataset.originalHtml = button.innerHTML;
      button.classList.add('is-loading');
      button.disabled = true;
      button.innerHTML = '<span class="spinner light"></span><span>' + esc(label || 'Memproses...') + '</span>';
    } else {
      button.classList.remove('is-loading');
      button.disabled = false;
      if (button.dataset.originalHtml) { button.innerHTML = button.dataset.originalHtml; delete button.dataset.originalHtml; }
    }
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function parseDate(v) {
    if (!v) return null;
    var d = v instanceof Date ? v : new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }
  var BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  var BULAN_P = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  function formatDate(v) { var d = parseDate(v); return d ? d.getDate() + ' ' + BULAN[d.getMonth()] + ' ' + d.getFullYear() : '—'; }
  function formatDateTime(v) { var d = parseDate(v); return d ? pad2(d.getDate()) + ' ' + BULAN_P[d.getMonth()] + ' ' + d.getFullYear() + ' ' + pad2(d.getHours()) + '.' + pad2(d.getMinutes()) : '—'; }
  function initials(name) {
    var parts = Store.normalizeText(name).toUpperCase().split(' ').filter(Boolean);
    if (!parts.length) return 'SW';
    return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }
  function fmtNum(n) { return Store.formatNumber(n); }
  function fmtPct(n) { return Store.formatPercent(n); }
  function fmtCount(n) { n = Number(n) || 0; var r = Math.round(n * 10) / 10; return (Number.isInteger(r) ? String(r) : r.toFixed(1).replace('.', ',')); }
  function waUrl(message) {
    return 'https://wa.me/' + ContactIntl + '?text=' + encodeURIComponent(message || ('Halo Admin ' + School + ', saya lupa kata sandi ruang aspirasi. Mohon bantuannya.'));
  }
  function errorMessage(err, fallback) { return (err && err.message) ? err.message : (fallback || 'Terjadi kendala. Coba lagi.'); }

  /* ---------- Modal ---------- */
  var modalCtx = { onClose: null, previousFocus: null, keyHandler: null };
  function modalOpen(opts) {
    var rootEl = $('modal-root');
    var actions = (opts.actions || []).map(function (action, index) {
      if (action.href) {
        return '<a class="btn ' + (action.kind || 'ghost') + '" href="' + esc(action.href) + '"' + (action.external ? ' target="_blank" rel="noopener noreferrer"' : '') + '>' + (action.icon ? icon(action.icon) : '') + esc(action.label) + '</a>';
      }
      return '<button class="btn ' + (action.kind || 'ghost') + '" type="button" data-modal-action="' + index + '">' + (action.icon ? icon(action.icon) : '') + esc(action.label) + '</button>';
    }).join('');
    var bodyContent = (opts.content || '') + (actions ? '<div class="modal-foot">' + actions + '</div>' : '');
    var content = bodyContent ? '<div class="modal-body">' + bodyContent + '</div>' : '';
    modalCtx.previousFocus = document.activeElement;
    rootEl.innerHTML =
      '<div class="modal-backdrop" data-modal-close="1"></div>' +
      '<div class="modal-wrap">' +
        '<div class="modal' + (opts.wide ? ' wide' : '') + '" role="dialog" aria-modal="true" aria-labelledby="modal-title">' +
          '<div class="modal-head">' +
            '<div><h2 id="modal-title">' + esc(opts.title || '') + '</h2>' + (opts.description ? '<p>' + esc(opts.description) + '</p>' : '') + '</div>' +
            '<button class="icon-btn modal-close" type="button" data-modal-close="1" aria-label="Tutup dialog">' + icon('i-x') + '</button>' +
          '</div>' + content +
        '</div>' +
      '</div>';
    rootEl.classList.add('open');
    rootEl.setAttribute('aria-hidden', 'false');
    document.body.classList.add('no-scroll');
    var modal = qs('.modal', rootEl);
    function close() {
      if (!rootEl.classList.contains('open')) return;
      if (modalCtx.keyHandler) document.removeEventListener('keydown', modalCtx.keyHandler);
      modalCtx.keyHandler = null;
      rootEl.classList.remove('open');
      rootEl.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('no-scroll');
      rootEl.innerHTML = '';
      var prev = modalCtx.previousFocus; modalCtx.previousFocus = null;
      var cb = modalCtx.onClose; modalCtx.onClose = null;
      if (prev && prev.focus && document.body.contains(prev)) { try { prev.focus({ preventScroll: true }); } catch (e) {} }
      if (typeof cb === 'function') cb();
    }
    modalCtx.onClose = opts.onClose || null;
    modalCtx.keyHandler = function (event) {
      if (event.key === 'Escape') { event.preventDefault(); close(); return; }
      if (event.key === 'Tab') {
        var focusables = qsa('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', modal).filter(function (el) { return el.offsetParent !== null; });
        if (!focusables.length) return;
        var first = focusables[0], last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', modalCtx.keyHandler);
    qsa('[data-modal-close]', rootEl).forEach(function (el) { el.addEventListener('click', close); });
    qsa('[data-modal-action]', rootEl).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var action = (opts.actions || [])[Number(btn.dataset.modalAction)];
        if (!action) return;
        if (typeof action.onClick !== 'function') { if (action.close !== false) close(); return; }
        if (action.close === false) { action.onClick({ btn: btn, close: close }); return; }
        var res;
        try { res = action.onClick({ btn: btn, close: close }); } catch (err) { toast(errorMessage(err), 'error'); return; }
        if (res && typeof res.then === 'function') {
          res.then(function (r) { if (r !== false) close(); }).catch(function () {});
        } else if (res !== false) close();
      });
    });
    if (typeof opts.onOpen === 'function') opts.onOpen(rootEl, close);
    setTimeout(function () {
      if (!rootEl.classList.contains('open')) return;
      var autofocus = qs('[data-autofocus]', rootEl) || qs('.modal-foot .btn:last-child', rootEl) || qs('input, select, textarea, button', modal);
      if (autofocus) { try { autofocus.focus({ preventScroll: true }); } catch (e) {} }
    }, 70);
    return { close: close, root: rootEl };
  }
  function modalClose() {
    var rootEl = $('modal-root');
    if (!rootEl || !rootEl.classList.contains('open')) return;
    if (modalCtx.keyHandler) document.removeEventListener('keydown', modalCtx.keyHandler);
    var cb = modalCtx.onClose; var prev = modalCtx.previousFocus;
    modalCtx.onClose = null; modalCtx.keyHandler = null; modalCtx.previousFocus = null;
    rootEl.classList.remove('open');
    rootEl.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('no-scroll');
    rootEl.innerHTML = '';
    if (prev && prev.focus && document.body.contains(prev)) { try { prev.focus({ preventScroll: true }); } catch (e) {} }
    if (typeof cb === 'function') cb();
  }
  function modalError(msg) {
    var box = $('modal-error'); var text = $('modal-error-text');
    if (text) text.textContent = msg || 'Terjadi kendala.';
    if (box) box.classList.add('show');
  }
  function modalErrorClear() { var box = $('modal-error'); if (box) box.classList.remove('show'); }
  function confirmDialog(opts) {
    var o = opts || {};
    return new Promise(function (resolve) {
      var settled = false;
      function done(v) { if (!settled) { settled = true; resolve(v); } }
      modalOpen({
        title: o.title || 'Konfirmasi',
        description: o.description || '',
        content: (o.icon ? '<div class="modal-icon ' + (o.tone === 'danger' ? 'danger' : '') + '">' + icon(o.icon) + '</div>' : '') +
          (o.message ? '<p class="small muted" style="line-height:1.65">' + esc(o.message) + '</p>' : '') +
          (o.note ? '<div class="danger-note">' + esc(o.note) + '</div>' : ''),
        actions: [
          { label: o.cancelText || 'Batal', kind: 'ghost', onClick: function () { done(false); } },
          { label: o.confirmText || 'Ya, lanjutkan', kind: o.tone === 'danger' ? 'danger' : 'dark', onClick: function () { done(true); } }
        ],
        onClose: function () { done(false); }
      });
    });
  }

  /* ---------- Routing (hash) ---------- */
  function parseHash() {
    var h = String(location.hash || '').replace(/^#/, '');
    var parts = h.split('?')[0].split('/').filter(Boolean);
    return { admin: parts[0] === 'admin', adminTab: parts[0] === 'admin' ? (parts[1] || '') : '' };
  }
  function setHash(hash) {
    if (location.hash === hash) return;
    try { history.replaceState(null, '', hash); } catch (e) { location.hash = hash; }
  }

  /* ---------- Sesi & peran ---------- */
  function getSession() {
    var s = Store.getSession();
    if (!s || !s.role) return null;
    if (s.role === 'admin' && (!s.token || Date.now() > (s.expiresAt || 0))) { Store.clearSession(); return null; }
    if (s.role !== 'admin' && s.expiresAt && Date.now() > s.expiresAt) { Store.clearSession(); return null; }
    return s;
  }
  function isAdmin() { var s = getSession(); return !!(s && s.role === 'admin'); }
  function setSessionRole(role, token) {
    var now = Date.now();
    Store.setSession({ role: role, token: role === 'admin' ? (token || 'local-admin-token') : null, loginAt: now, expiresAt: now + (role === 'admin' ? 8 : 7 * 24) * 3600 * 1000 });
  }

  /* ---------- Data publik ---------- */
  function normalizePublic(p) {
    var d = Store.normalizePublic(p);
    if (d.acara && !d.acara.dibuat && d.acara.createdAt) d.acara.dibuat = d.acara.createdAt;
    if (d.acara && d.acara.tampilPersentase === undefined) d.acara.tampilPersentase = true;
    d.pilihan = (d.pilihan || []).slice().sort(function (a, b) { return (Number(a.urutan) || 0) - (Number(b.urutan) || 0); });
    return d;
  }
  function sortedPersen(data) {
    var arr = (data && data.persentase) || [];
    var map = {};
    arr.forEach(function (item) { map[item.id] = item; });
    return (data.pilihan || []).map(function (p) {
      var hit = map[p.id];
      if (hit) return { id: p.id, teks: hit.teks || p.teks, jumlah: Number(hit.jumlah) || 0, persen: Number(hit.persen) || 0 };
      return { id: p.id, teks: p.teks, jumlah: 0, persen: 0 };
    }).sort(function (a, b) { return b.jumlah - a.jumlah; });
  }
  function refreshPublic(silent) {
    if (!silent) state.loading = true;
    return Store.apiBootstrap().then(function (data) {
      state.publicData = normalizePublic(data);
      state.offline = false;
      state.loading = false;
      updateLoginMeta();
      return state.publicData;
    }).catch(function (err) {
      state.loading = false;
      if (!state.publicData) { state.publicData = normalizePublic(null); state.offline = true; }
      updateLoginMeta();
      if (!silent) toast(errorMessage(err, 'Gagal memuat data acara.'), 'error');
      return state.publicData;
    });
  }
  function updateLoginMeta() {
    var pill = $('login-mode-pill'); var txt = $('login-mode-text');
    var online = Store.isOnline();
    if (pill && txt) {
      var dot = qs('.dot', pill);
      if (dot) { dot.classList.toggle('live', online && !state.offline); dot.classList.toggle('off', !online || state.offline); }
      if (!online) { txt.textContent = 'Mode lokal · Google Sheets belum terhubung'; pill.title = 'Belum ada URL Apps Script. Masuk sebagai admin lalu buka Pengaturan.'; }
      else if (state.offline) { txt.textContent = 'Tidak terhubung ke server'; pill.title = 'Periksa koneksi internet lalu klik untuk mencoba lagi.'; }
      else { txt.textContent = 'Google Sheets terhubung'; pill.title = 'Data voting tercatat otomatis di Google Sheets.'; }
      pill.dataset.online = online ? '1' : '0';
    }
    var mockName = $('mock-event-name'); var mockBars = $('mock-bars');
    if (mockName && mockBars && state.publicData) {
      var d = state.publicData;
      mockName.textContent = d.adaAcara ? d.acara.nama : (cfg.DEMO_EVENT || 'Aspirasi Acara Sekolah');
      var rows = d.adaAcara ? sortedPersen(d).slice(0, 3) : [];
      var list = rows.filter(function (r) { return r.jumlah > 0; });
      if (!list.length && d.adaAcara) list = (d.pilihan || []).slice(0, 3).map(function (p) { return { teks: p.teks, persen: 0 }; });
      if (list.length) {
        var colors = ['var(--good)', 'var(--mid)', 'var(--bad)', 'var(--violet)', 'var(--lime-dark)'];
        mockBars.innerHTML = list.map(function (r, i) {
          return '<div class="poll-bar-row"><span>' + esc(r.teks) + '</span><span class="poll-bar"><i style="width:' + Math.max(3, Number(r.persen) || 0).toFixed(1) + '%;background:' + colors[i % colors.length] + '"></i></span><b>' + fmtPct(r.persen) + '</b></div>';
        }).join('');
      }
    }
  }

  /* ---------- PWA ---------- */
  function setupPWA() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js').catch(function () { /* PWA opsional */ });
      });
    }
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      state.installPrompt = e;
      updateInstallRow();
    });
    window.addEventListener('appinstalled', function () {
      state.installPrompt = null;
      state.installDismissed = true;
      toast('Aplikasi Voting terpasang di perangkat!', 'success');
      updateInstallRow();
    });
  }
  function updateInstallRow() {
    var row = $('install-row');
    if (!row) return;
    row.hidden = !state.installPrompt || state.installDismissed;
  }
  function openInstallGuide() {
    modalOpen({
      title: 'Pasang Aplikasi Voting',
      description: 'Tambahkan aplikasi ke layar utama HP agar cepat dibuka seperti aplikasi biasa.',
      content: '<div class="guide-steps">' +
        '<div class="guide-step"><span class="n">1</span><div><strong>Android (Chrome)</strong>Menu ⋮ → “Tambahkan ke layar utama” / “Install app”.</div></div>' +
        '<div class="guide-step"><span class="n">2</span><div><strong>iPhone (Safari)</strong>Tombol Bagikan → “Tambahkan ke Layar Utama”.</div></div>' +
        '<div class="guide-step"><span class="n">3</span><div><strong>Komputer (Chrome/Edge)</strong>Klik ikon instal di kolom alamat browser.</div></div>' +
      '</div>',
      actions: [{ label: 'Mengerti', kind: 'dark' }]
    });
  }
  function doInstall() {
    if (state.installPrompt) {
      var p = state.installPrompt;
      state.installPrompt = null;
      updateInstallRow();
      p.prompt();
      if (p.userChoice && p.userChoice.then) p.userChoice.then(function () { updateInstallRow(); }).catch(function () {});
    } else openInstallGuide();
  }

  /* ---------- Layar ---------- */
  function showScreen(name, opts) {
    var o = opts || {};
    if (state.screen && state.screen !== name) clearToasts();
    state.screen = name;
    qsa('.screen').forEach(function (screen) {
      var active = screen.id === 'screen-' + name;
      screen.classList.toggle('is-active', active);
      screen.setAttribute('aria-hidden', active ? 'false' : 'true');
    });
    document.body.classList.toggle('admin-page', name === 'admin');
    if (!o.noScroll) { try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (e) { window.scrollTo(0, 0); } }
    var sb = $('scroll-top');
    if (sb) sb.classList.remove('show');
    if (name === 'login') {
      updateLoginMeta();
      updateInstallRow();
      var h = $('login-title');
      if (h && !o.noFocus) { h.setAttribute('tabindex', '-1'); setTimeout(function () { try { h.focus({ preventScroll: true }); } catch (e) {} }, 60); }
      var input = $('login-password');
      if (input && !o.noFocus) {
        try { if (window.matchMedia('(min-width: 980px)').matches) input.focus({ preventScroll: true }); } catch (e) {}
      }
    }
  }

  /* ============================================================
   *  LOGIN (SATU PINTU)
   * ============================================================ */
  function setPasswordVisible(visible) {
    var input = $('login-password'), button = $('toggle-password');
    if (!input || !button) return;
    input.type = visible ? 'text' : 'password';
    button.setAttribute('aria-label', visible ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi');
    button.setAttribute('aria-pressed', visible ? 'true' : 'false');
    var use = button.querySelector('use');
    if (use) use.setAttribute('href', visible ? '#i-eye-off' : '#i-eye');
  }
  function setLoginError(message) {
    var box = $('login-error'), text = $('login-error-text');
    if (!box || !text) return;
    text.textContent = message || 'Kata sandi tidak sesuai. Coba lagi atau hubungi panitia.';
    box.classList.add('show');
    var input = $('login-password');
    if (input) { input.setAttribute('aria-invalid', 'true'); try { input.focus({ preventScroll: false }); input.select(); } catch (e) {} }
  }
  function clearLoginError() {
    var box = $('login-error'), input = $('login-password');
    if (box) box.classList.remove('show');
    if (input) input.setAttribute('aria-invalid', 'false');
  }
  function resetLoginForm() {
    var form = $('login-form'), input = $('login-password'), button = $('login-submit');
    if (form) form.reset();
    if (input) { input.value = ''; input.setAttribute('aria-invalid', 'false'); }
    if (button) { button.disabled = false; if (button.dataset.originalHtml) { button.innerHTML = button.dataset.originalHtml; delete button.dataset.originalHtml; } button.classList.remove('is-loading'); }
    clearLoginError();
    setPasswordVisible(false);
  }
  function openHelp() {
    var wa = waUrl('Halo Admin ' + School + ', saya lupa kata sandi ruang aspirasi. Mohon bantuannya.');
    modalOpen({
      title: 'Lupa kata sandi?',
      description: 'Hubungi admin ' + School + ' melalui WhatsApp.',
      content: '<p class="small muted" style="line-height:1.7">Kata sandi siswa dibagikan saat acara berlangsung. Jika kamu lupa atau belum menerimanya, hubungi admin melalui WhatsApp. Panitia akan memastikan data dan aksesmu sesuai.</p>' +
        '<a class="contact-card" href="' + esc(wa) + '" target="_blank" rel="noopener noreferrer" aria-label="Hubungi admin SMK WIRASABA melalui WhatsApp">' +
          '<span class="contact-icon">' + icon('i-whatsapp') + '</span>' +
          '<span class="contact-copy"><strong>' + esc(Contact) + '</strong><span>Chat admin via WhatsApp</span></span>' +
          '<span class="contact-arrow">' + icon('i-arrow') + '</span>' +
        '</a>' +
        '<div class="login-note" style="margin-top:16px;padding-top:16px">' + icon('i-shield') + '<div><strong>Jangan bagikan kata sandi.</strong> Akses ini hanya untuk siswa dan panitia SMK WIRASABA.</div></div>',
      actions: [
        { label: 'Tutup', kind: 'ghost' },
        { label: 'Hubungi admin', kind: 'dark', href: wa, external: true, icon: 'i-whatsapp' }
      ]
    });
  }
  function handleLogin(event) {
    event.preventDefault();
    if (state.loginBusy) return;
    var input = $('login-password'), button = $('login-submit');
    var pw = input ? input.value : '';
    clearLoginError();
    if (!pw) { setLoginError('Masukkan kata sandi terlebih dahulu.'); return; }
    state.loginBusy = true;
    setLoading(button, true, 'Memeriksa...');
    Store.apiLoginUnified(pw).then(function (res) {
      state.loginBusy = false;
      setLoading(button, false);
      var role = (res && res.role) === 'admin' ? 'admin' : 'user';
      setSessionRole(role, (res && res.token) || null);
      if (input) input.value = '';
      setPasswordVisible(false);
      clearLoginError();
      if (role === 'admin') {
        state.adminData = null; state.adminError = ''; state.adminTab = 'overview';
        enterAdmin();
        toast('Selamat datang, admin ' + School + '.', 'success', 2600);
      } else enterUser();
    }).catch(function (err) {
      state.loginBusy = false;
      setLoading(button, false);
      if (err && err.code === 'LOCKED') setLoginError(LOCK_MSG);
      else if (err && err.code === 'NETWORK') setLoginError(errorMessage(err, 'Tidak dapat terhubung ke server.'));
      else setLoginError('Kata sandi tidak sesuai. Periksa lagi atau hubungi panitia.');
    });
  }

  /* ============================================================
   *  ALUR SISWA (3 LANGKAH)
   * ============================================================ */
  var IDENTITY_KEY = 'wv_identity_v1';
  var VOTED_KEY = 'wv_voted_v1';
  function readIdentity() {
    try {
      var raw = sessionStorage.getItem(IDENTITY_KEY);
      if (!raw) return null;
      var item = JSON.parse(raw);
      if (!item || !item.nis || !item.nama || !item.kelas) return null;
      return { nis: Store.normalizeNis(item.nis), nama: Store.normalizeName(item.nama), kelas: Store.normalizeUpper(item.kelas) };
    } catch (e) { return null; }
  }
  function writeIdentity(id) { try { sessionStorage.setItem(IDENTITY_KEY, JSON.stringify(id)); } catch (e) {} }
  function clearIdentity() { try { sessionStorage.removeItem(IDENTITY_KEY); } catch (e) {} }
  function readVoted() {
    try { var all = JSON.parse(sessionStorage.getItem(VOTED_KEY) || '{}') || {}; return all && typeof all === 'object' ? all : {}; } catch (e) { return {}; }
  }
  function writeVoted(acaraId, vote) {
    try { var all = readVoted(); all[acaraId] = vote; sessionStorage.setItem(VOTED_KEY, JSON.stringify(all)); } catch (e) {}
  }
  function clearVoted() { try { sessionStorage.removeItem(VOTED_KEY); } catch (e) {} }

  function enterUser() {
    state.userStep = 'identity';
    state.identity = null;
    state.vote = null;
    state.duplicate = false;
    state.userStats = null;
    state.userSelected = '';
    state.userEvent = null;
    state.userBusy = false;
    state.refreshCount = 0;
    setHash('#/');
    resetUserDom();
    showScreen('user');
    startUser();
  }
  function resetUserDom() {
    var form = $('identity-form'); if (form) form.reset();
    var empty = $('user-empty'); if (empty) empty.hidden = true;
    var voteErr = $('vote-error'); if (voteErr) voteErr.hidden = true;
    clearIdentityErrors();
    renderVerify(null);
  }
  function showUserStep(step) {
    if (state.userStep && state.userStep !== step) clearToasts();
    state.userStep = step;
    ['identity', 'vote', 'result'].forEach(function (key) {
      var node = $('user-step-' + key);
      if (node) node.hidden = key !== step;
    });
    var empty = $('user-empty'); if (empty) empty.hidden = true;
    setSteps({ identity: 1, vote: 2, result: 3 }[step] || 1);
  }
  function setSteps(active) {
    qsa('#user-steps .step').forEach(function (step) {
      var number = Number(step.dataset.step);
      var num = qs('.num', step);
      step.classList.toggle('active', number === active);
      step.classList.toggle('done', number < active);
      if (num) {
        if (number < active) num.innerHTML = '<svg aria-hidden="true"><use href="#i-check"></use></svg>';
        else num.textContent = String(number);
      }
      if (number === active) step.setAttribute('aria-current', 'step'); else step.removeAttribute('aria-current');
    });
  }
  function showUserEmpty(message, title) {
    ['identity', 'vote', 'result'].forEach(function (key) { var node = $('user-step-' + key); if (node) node.hidden = true; });
    var empty = $('user-empty'); if (!empty) return;
    empty.hidden = false;
    var h2 = qs('h2', empty); var p = $('user-empty-text');
    if (h2) h2.textContent = title || 'Belum ada acara aktif.';
    if (p && message) p.textContent = message;
    var wa = $('empty-wa'); if (wa) wa.href = waUrl('Halo Admin ' + School + ', kapan voting acara dibuka?');
    setSteps(0);
  }
  function renderEventBanner(event, total) {
    var chip = $('user-event-chip');
    if (chip) chip.innerHTML = '<span class="dot"' + (event ? '' : ' style="background:var(--mid)"') + '></span><span>' + esc(event ? event.nama : 'Belum ada acara') + '</span>';
    var title = $('user-event-title'); if (title) title.textContent = event ? event.nama : 'Belum ada acara aktif';
    var desc = $('user-event-desc');
    if (desc) {
      if (event && event.deskripsi) { desc.hidden = false; desc.textContent = event.deskripsi; }
      else { desc.hidden = true; desc.textContent = ''; }
    }
    var date = $('user-event-date'); if (date) date.textContent = event ? 'Dibuka ' + formatDate(event.dibuat || event.createdAt) : 'Tunggu informasi panitia';
    var tot = $('user-event-total'); if (tot) tot.textContent = fmtNum(total || 0) + ' suara masuk';
  }
  function renderVerify(identity) {
    var card = $('verify-identity');
    if (!card) return;
    if (!identity) { card.hidden = true; return; }
    card.hidden = false;
    var av = $('verify-avatar'); if (av) av.textContent = initials(identity.nama);
    var nm = $('verify-name'); if (nm) nm.textContent = identity.nama;
    var meta = $('verify-meta'); if (meta) meta.textContent = identity.nis + ' · ' + identity.kelas;
  }
  function readIdentityForm() {
    return {
      nis: Store.normalizeNis($('student-nis').value),
      nama: Store.normalizeName($('student-name').value),
      kelas: Store.normalizeUpper($('student-class').value)
    };
  }
  function clearIdentityErrors() {
    [['nis-error', 'student-nis'], ['name-error', 'student-name'], ['class-error', 'student-class']].forEach(function (pair) {
      var errEl = $(pair[0]), input = $(pair[1]);
      if (errEl) errEl.textContent = '';
      if (input) input.setAttribute('aria-invalid', 'false');
    });
  }
  function fieldError(errorId, inputId, message) {
    var errEl = $(errorId), input = $(inputId);
    if (errEl) errEl.textContent = message;
    if (input) { input.setAttribute('aria-invalid', 'true'); try { input.focus({ preventScroll: false }); } catch (e) {} }
  }
  function validateIdentity(id, rawNis) {
    clearIdentityErrors();
    var raw = String(rawNis == null ? id.nis : rawNis);
    if (!id.nis) { fieldError('nis-error', 'student-nis', 'NIS wajib diisi.'); return false; }
    if (!/^[0-9]+$/.test(raw)) { fieldError('nis-error', 'student-nis', 'NIS hanya boleh berisi angka (0–9).'); return false; }
    if (id.nis.length < NIS_MIN) { fieldError('nis-error', 'student-nis', 'NIS minimal ' + NIS_MIN + ' digit.'); return false; }
    if (id.nis.length > NIS_MAX) { fieldError('nis-error', 'student-nis', 'NIS terlalu panjang (maksimal ' + NIS_MAX + ' digit).'); return false; }
    if (!id.nama) { fieldError('name-error', 'student-name', 'Nama lengkap wajib diisi.'); return false; }
    if (id.nama.length < 3) { fieldError('name-error', 'student-name', 'Nama lengkap minimal 3 karakter.'); return false; }
    if (!id.kelas) { fieldError('class-error', 'student-class', 'Kelas wajib diisi. Contoh: XI TKJ 1'); return false; }
    if (id.kelas.length < 2) { fieldError('class-error', 'student-class', 'Kelas terlalu pendek. Contoh: XI TKJ 1'); return false; }
    return true;
  }
  function fillIdentityForm(identity) {
    if (!identity) return;
    var nis = $('student-nis'), nm = $('student-name'), kl = $('student-class');
    if (nis) nis.value = identity.nis;
    if (nm) nm.value = identity.nama;
    if (kl) kl.value = identity.kelas;
  }
  function startUser() {
    if (!state.userEvent) showUserStep('identity');
    return refreshPublic(true).then(function (d) {
      state.userEvent = d && d.adaAcara ? d.acara : null;
      if (!state.userEvent) {
        renderEventBanner(null, 0);
        showUserEmpty('Panitia belum membuka voting baru. Silakan coba lagi nanti atau hubungi panitia acara sekolah.', 'Belum ada acara aktif.');
        return;
      }
      renderEventBanner(state.userEvent, d.totalSuara);
      var identity = state.identity || readIdentity();
      var voted = readVoted()[state.userEvent.id];
      if (voted) {
        state.identity = voted.identity || identity;
        if (state.identity) { fillIdentityForm(state.identity); renderVerify(state.identity); }
        state.vote = { teks: voted.teks, pilihanId: voted.pilihanId, waktu: voted.waktu, acaraNama: state.userEvent.nama };
        state.duplicate = true;
        state.userStats = d;
        showResult(true);
        return;
      }
      if (identity) {
        state.identity = identity;
        fillIdentityForm(identity);
        renderVerify(identity);
        var keep = (d.pilihan || []).some(function (p) { return p.id === state.userSelected; });
        if (!keep) state.userSelected = '';
        state.userStats = d;
        showUserStep('vote');
        renderChoiceGrid();
        return;
      }
      showUserStep('identity');
      renderVerify(null);
    });
  }
  function onIdentitySubmit(event) {
    event.preventDefault();
    if (state.userBusy) return;
    var rawNis = $('student-nis') ? String($('student-nis').value || '').trim() : '';
    var identity = readIdentityForm();
    if (!validateIdentity(identity, rawNis)) return;
    var button = $('identity-submit');
    state.userBusy = true;
    setLoading(button, true, 'Memeriksa NIS...');
    refreshPublic(true).then(function (d) {
      state.userBusy = false;
      setLoading(button, false);
      state.userEvent = d && d.adaAcara ? d.acara : null;
      if (!state.userEvent) { renderEventBanner(null, 0); showUserEmpty(null, 'Belum ada acara aktif.'); return; }
      renderEventBanner(state.userEvent, d.totalSuara);
      var voted = readVoted()[state.userEvent.id];
      if (voted) {
        writeIdentity(identity);
        state.identity = identity;
        fillIdentityForm(identity);
        renderVerify(identity);
        state.vote = { teks: voted.teks, pilihanId: voted.pilihanId, waktu: voted.waktu, acaraNama: state.userEvent.nama };
        state.duplicate = true;
        state.userStats = d;
        showResult(true, 'NIS ini sudah tercatat memberi suara untuk acara ini.');
        toast('NIS ini sudah tercatat memberi suara untuk acara ini.', 'error', 5200);
        return;
      }
      writeIdentity(identity);
      state.identity = identity;
      fillIdentityForm(identity);
      renderVerify(identity);
      state.userStats = d;
      var keep = (d.pilihan || []).some(function (p) { return p.id === state.userSelected; });
      if (!keep) state.userSelected = '';
      showUserStep('vote');
      renderChoiceGrid();
      toast('Data tersimpan. Sekarang pilih aspirasimu.', 'success', 2800);
      scrollToStepVote();
    }).catch(function (err) {
      state.userBusy = false;
      setLoading(button, false);
      toast(errorMessage(err, 'Tidak bisa memuat data acara. Coba lagi.'), 'error');
    });
  }
  function scrollToStepVote() {
    setTimeout(function () {
      var step = $('user-step-vote');
      if (!step || state.userStep !== 'vote') return;
      var rect = step.getBoundingClientRect();
      if (rect.top < 70 || rect.top > window.innerHeight * 0.6) {
        try { window.scrollTo({ top: window.scrollY + rect.top - 84, behavior: 'smooth' }); } catch (e) {}
      }
    }, 60);
  }
  function renderChoiceGrid() {
    var grid = $('choice-grid');
    if (!grid) return;
    var data = state.publicData || normalizePublic(null);
    var pilihan = data.pilihan || [];
    grid.style.gridTemplateColumns = '';
    if (!pilihan.length) {
      grid.innerHTML = '<div class="empty-mini"><strong>Belum ada pilihan voting.</strong>Panitia belum menambahkan pilihan untuk acara ini.</div>';
      updateSubmitState();
      return;
    }
    var letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    grid.innerHTML = pilihan.map(function (p, i) {
      return '<label class="choice" data-choice="' + esc(p.id) + '" data-idx="' + i + '">' +
        '<input type="radio" name="choice" value="' + esc(p.id) + '"' + (state.userSelected === p.id ? ' checked' : '') + '>' +
        '<span class="choice-icon" aria-hidden="true">' + letters[i % 26] + '</span>' +
        '<span class="choice-copy"><strong>' + esc(p.teks) + '</strong>' + (p.keterangan ? '<span>' + esc(p.keterangan) + '</span>' : '') + '</span>' +
        '<span class="choice-check">' + icon('i-check') + '</span>' +
      '</label>';
    }).join('');
    if (window.matchMedia && window.matchMedia('(min-width: 1000px)').matches) {
      var cols = pilihan.length <= 4 ? 2 : 3;
      if (pilihan.length === 1) cols = 1;
      grid.style.gridTemplateColumns = 'repeat(' + cols + ',minmax(0,1fr))';
    }
    markChoice();
  }
  function markChoice() {
    qsa('#choice-grid .choice').forEach(function (label) {
      label.classList.remove('selected');
      void label.offsetWidth;
      label.classList.toggle('selected', label.dataset.choice === state.userSelected);
    });
    var err = $('vote-error'); if (err) err.hidden = true;
    updateSubmitState();
  }
  function updateSubmitState() {
    var submit = $('vote-submit');
    var count = (state.publicData && state.publicData.pilihan) ? state.publicData.pilihan.length : 0;
    if (submit) submit.disabled = state.userBusy || !state.userSelected || !count;
  }
  function onVoteSubmit(event) {
    event.preventDefault();
    if (state.userBusy) return;
    var selected = state.userSelected;
    if (!selected) { var err = $('vote-error'); if (err) err.hidden = false; return; }
    if (!state.identity || !state.userEvent) {
      toast('Data identitas belum lengkap. Ulangi langkah pertama.', 'error');
      showUserStep('identity');
      return;
    }
    var data = state.publicData || normalizePublic(null);
    var pilihan = (data.pilihan || []).filter(function (p) { return p.id === selected; })[0];
    if (!pilihan) { var e2 = $('vote-error'); if (e2) e2.hidden = false; return; }
    var button = $('vote-submit');
    state.userBusy = true;
    setLoading(button, true, 'Mengirim suara...');
    qsa('#choice-grid input[name="choice"]').forEach(function (input) { input.disabled = true; });
    var payload = {
      acaraId: state.userEvent.id, pilihanId: selected, nis: state.identity.nis,
      nama: state.identity.nama, kelas: state.identity.kelas, clientId: Store.clientId()
    };
    Store.apiVote(payload).then(function (res) {
      state.userBusy = false;
      setLoading(button, false);
      var waktu = (res && res.waktu) || new Date().toISOString();
      if (res && res.voting) state.publicData = normalizePublic(res.voting);
      state.vote = { teks: pilihan.teks, pilihanId: selected, waktu: waktu, acaraNama: state.userEvent.nama };
      state.duplicate = false;
      state.userStats = state.publicData;
      writeVoted(state.userEvent.id, { teks: pilihan.teks, pilihanId: selected, waktu: waktu, identity: state.identity });
      showResult(false);
      toast('Suaramu berhasil dicatat. Terima kasih!', 'success', 3600);
    }).catch(function (err) {
      state.userBusy = false;
      setLoading(button, false);
      qsa('#choice-grid input[name="choice"]').forEach(function (input) { input.disabled = false; });
      updateSubmitState();
      if (err && err.code === 'ALREADY_VOTED') {
        refreshPublic(true).then(function () {
          state.userStats = state.publicData;
          state.vote = { teks: '', pilihanId: '', waktu: '', acaraNama: state.userEvent.nama };
          state.duplicate = true;
          showResult(true, 'NIS ini sudah tercatat memberi suara untuk acara ini.');
          toast('NIS ini sudah tercatat memberi suara untuk acara ini.', 'error', 5200);
        });
        return;
      }
      if (err && err.code === 'ACARA_CLOSED') {
        toast('Voting untuk acara ini sudah ditutup.', 'error');
        refreshPublic(true).then(function () {
          state.userEvent = state.publicData.adaAcara ? state.publicData.acara : null;
          if (!state.userEvent) { renderEventBanner(null, 0); showUserEmpty('Voting untuk acara ini sudah ditutup panitia.', 'Voting sudah ditutup.'); }
          else { renderEventBanner(state.userEvent, state.publicData.totalSuara); showUserStep('vote'); renderChoiceGrid(); }
        });
        return;
      }
      var errEl = $('vote-error');
      if (errEl) { var span = qs('span', errEl); if (span) span.textContent = errorMessage(err, 'Suara belum terkirim. Coba lagi.'); errEl.hidden = false; }
      toast(errorMessage(err, 'Suara belum terkirim. Coba lagi.'), 'error', 5600);
    });
  }
  function showResult(duplicate, message) {
    var ev = state.userEvent;
    if (!ev) return;
    var dup = !!duplicate;
    var title = $('result-title'), sub = $('result-subtitle');
    if (title) title.textContent = dup ? 'Suara untuk NIS ini sudah tercatat.' : 'Suara kamu sudah sampai.';
    if (sub) sub.textContent = dup
      ? (message || 'Satu NIS hanya bisa memberi satu suara per acara. Hasil di bawah tetap bisa kamu lihat.')
      : 'Terima kasih sudah memilih. Hasil di bawah diperbarui dari suara seluruh siswa untuk acara ini.';
    renderChosenRecap();
    showUserStep('result');
    renderResults();
    setTimeout(function () {
      if (state.userStep !== 'result') return;
      var card = $('result-card');
      if (card && !card.hidden) { try { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {} }
    }, 140);
  }
  function renderChosenRecap() {
    var host = $('chosen-recap');
    if (!host) return;
    var vote = state.vote;
    if (!vote || !vote.teks) {
      host.innerHTML = '<span class="choice-icon"><svg aria-hidden="true"><use href="#i-ballot"></use></svg></span><span>Suara sudah tercatat sebelumnya</span><span class="tag">Tercatat</span>';
      return;
    }
    host.innerHTML = '<span class="choice-icon"><svg aria-hidden="true"><use href="#i-vote"></use></svg></span>' +
      '<span>Pilihanmu: <strong>' + esc(vote.teks) + '</strong></span>' +
      '<span class="tag">' + (state.duplicate ? 'Sudah tercatat' : 'Tercatat') + '</span>';
  }
  function renderResults() {
    var ev = state.userEvent;
    if (!ev) return;
    var data = state.userStats || state.publicData || normalizePublic(null);
    var total = Number(data.totalSuara) || 0;
    var acara = data.acara || ev;
    var showPct = !(acara.tampilPersentase === false || acara.tampilPersentase === 'Tidak' || acara.tampilPersentase === 'tidak');
    var hiddenBox = $('result-hidden'); var card = $('result-card');
    renderEventBanner(ev, total);
    if (!showPct) {
      if (hiddenBox) hiddenBox.hidden = false;
      if (card) card.hidden = true;
      return;
    }
    if (hiddenBox) hiddenBox.hidden = true;
    if (card) card.hidden = false;
    var rows = sortedPersen(data);
    var colors = ['var(--good)', 'var(--mid)', 'var(--bad)', 'var(--violet)', 'var(--lime-dark)', '#0e7c86', '#c2410c', '#4f46e5', '#15803d', '#9d174d', '#7c3aed', '#0369a1'];
    var pilihan = data.pilihan || [];
    var persenById = {};
    rows.forEach(function (r) { persenById[r.id] = r; });
    var ordered = pilihan.filter(function (p) { return persenById[p.id]; });
    var donut = $('user-donut');
    if (donut) {
      var sumP = 0;
      ordered.forEach(function (p) { sumP += Math.max(0, Number(persenById[p.id].persen) || 0); });
      if (total === 0 || sumP <= 0) {
        donut.classList.add('donut-empty');
        donut.style.background = '';
      } else {
        donut.classList.remove('donut-empty');
        var cum = 0; var stops = [];
        ordered.forEach(function (p, i) {
          var pct = Math.max(0, Number(persenById[p.id].persen) || 0);
          var from = cum / sumP * 100; cum += pct; var to = cum / sumP * 100;
          if (to <= from) return;
          stops.push(colors[i % colors.length] + ' ' + from.toFixed(3) + '% ' + to.toFixed(3) + '%');
        });
        donut.style.background = stops.length ? 'conic-gradient(' + stops.join(',') + ')' : '';
      }
    }
    var t1 = $('user-total'); if (t1) t1.textContent = fmtNum(total);
    var t2 = $('user-total-2'); if (t2) t2.textContent = fmtNum(total);
    var last = $('user-last-vote');
    if (last) {
      if (state.vote && state.vote.waktu) last.textContent = 'Suaramu: ' + formatDateTime(state.vote.waktu);
      else if (state.vote && state.vote.teks) last.textContent = 'Pilihan: ' + state.vote.teks;
      else last.textContent = '—';
    }
    var bars = $('user-result-bars');
    if (bars) {
      if (!total) {
        bars.innerHTML = '<div class="result-empty-note">Belum ada suara lain. Suaramu akan menjadi yang pertama.</div>';
      } else {
        bars.innerHTML = rows.map(function (r, i) {
          var you = state.vote && state.vote.pilihanId === r.id;
          var pct = Number(r.persen) || 0;
          return '<div class="result-bar-row">' +
            '<div class="result-bar-top">' +
              '<span class="result-bar-label"><span class="result-dot" style="--c:' + colors[i % colors.length] + '"></span><span class="result-name">' + esc(r.teks) + '</span>' + (you ? '<span class="your-tag">Kamu</span>' : '') + '</span>' +
              '<span class="result-bar-value">' + fmtPct(pct) + '<small>' + fmtNum(r.jumlah) + ' suara</small></span>' +
            '</div>' +
            '<div class="result-track"><div class="result-fill" style="--c:' + colors[i % colors.length] + ';width:' + Math.max(0, pct).toFixed(2) + '%"></div></div>' +
          '</div>';
        }).join('');
      }
    }
    var upd = $('result-updated');
    if (upd) upd.textContent = state.refreshCount > 0 ? 'Diperbarui baru saja' : 'Data terbaru';
  }
  function refreshResults(button) {
    if (state.userBusy) return;
    state.userBusy = true;
    setLoading(button, true, 'Memuat...');
    refreshPublic(true).then(function (d) {
      state.userBusy = false;
      setLoading(button, false);
      state.refreshCount += 1;
      if (!d.adaAcara) { state.userEvent = null; renderEventBanner(null, 0); showUserEmpty('Voting untuk acara ini sudah ditutup panitia.', 'Voting sudah ditutup.'); return; }
      state.userEvent = d.acara;
      state.userStats = d;
      if (state.vote && state.vote.pilihanId && !state.vote.teks) {
        var still = (d.pilihan || []).filter(function (p) { return p.id === state.vote.pilihanId; })[0];
        if (still) state.vote.teks = still.teks;
      }
      if (state.userStep === 'result') { renderChosenRecap(); renderResults(); }
      toast('Hasil terbaru sudah dimuat.', 'success', 2400);
    }).catch(function (err) {
      state.userBusy = false;
      setLoading(button, false);
      toast(errorMessage(err, 'Hasil belum bisa dimuat. Coba lagi.'), 'error');
    });
  }
  function logoutUser(showToast) {
    clearIdentity();
    clearVoted();
    state.identity = null; state.vote = null; state.userEvent = null; state.userStats = null;
    state.duplicate = false; state.userSelected = '';
    Store.clearSession();
    resetUserDom();
    resetLoginForm();
    setHash('#/');
    showScreen('login');
    if (showToast) toast('Kamu sudah keluar dari ruang aspirasi.', 'success');
  }

  /* ============================================================
   *  ADMIN — data & bantuan
   * ============================================================ */
  function adminApi(action, data) {
    var s = getSession();
    if (!s || s.role !== 'admin') {
      var e = new Error('Sesi admin berakhir. Silakan masuk lagi.');
      e.code = 'UNAUTHORIZED';
      return Promise.reject(e);
    }
    return Store.adminApi(action, s.token, data).catch(function (err) {
      if (err && err.code === 'UNAUTHORIZED') {
        Store.clearSession();
        stopPolling();
        state.adminData = null;
        toast('Sesi admin berakhir. Silakan masuk lagi.', 'error');
        resetLoginForm();
        setHash('#/');
        showScreen('login');
      }
      throw err;
    });
  }
  function normStatus(s) {
    var v = String(s == null ? '' : s).trim().toLowerCase();
    if (v === 'aktif') return 'Aktif';
    if (v === 'draf' || v === 'draft') return 'Draf';
    return 'Selesai';
  }
  function normalizeAdmin(d) {
    d = d || {};
    var acara = (d.acara || []).map(function (a) {
      return {
        id: String(a.id || ''), nama: Store.normalizeText(a.nama), deskripsi: Store.normalizeText(a.deskripsi || ''),
        status: normStatus(a.status), tampilPersentase: !(a.tampilPersentase === false || a.tampilPersentase === 'Tidak' || a.tampilPersentase === 'tidak'),
        dibuat: a.dibuat || a.createdAt || '', diperbarui: a.diperbarui || a.updatedAt || ''
      };
    }).sort(function (a, b) { return (parseDate(b.dibuat) || 0) - (parseDate(a.dibuat) || 0); });
    var pilihan = (d.pilihan || []).map(function (p) {
      return { id: String(p.id || ''), acaraId: String(p.acaraId || ''), urutan: Number(p.urutan) || 0, teks: Store.normalizeText(p.teks || ''), keterangan: Store.normalizeText(p.keterangan || ''), aktif: !(p.aktif === false || p.aktif === 'Tidak' || p.aktif === 'tidak') };
    });
    var voting = (d.voting || []).map(function (v) {
      return {
        waktu: v.waktu || v.createdAt || '', acaraId: String(v.acaraId || ''), acaraNama: v.acaraNama || v.namaAcara || '',
        nis: String(v.nis == null ? '' : v.nis), nama: Store.normalizeText(v.nama || ''), kelas: Store.normalizeUpper(v.kelas || ''),
        pilihan: Store.normalizeText(v.pilihan || ''), pilihanId: String(v.pilihanId || '')
      };
    });
    var siswa = (d.siswa || []).map(function (s) {
      return { nis: String(s.nis == null ? '' : s.nis), nama: Store.normalizeText(s.nama || ''), kelas: Store.normalizeUpper(s.kelas || ''), status: Store.normalizeUpper(s.status || 'AKTIF') || 'AKTIF', keterangan: Store.normalizeText(s.keterangan || '') };
    });
    return { acara: acara, pilihan: pilihan, voting: voting, siswa: siswa, public: d.public || null, adminContact: d.adminContact || Contact, namaSekolah: d.namaSekolah || School, waktuServer: d.waktuServer || new Date().toISOString() };
  }
  function loadAdminData(showToast) {
    if (state.refreshing) return Promise.resolve();
    state.refreshing = true;
    qsa('[data-admin-refresh]').forEach(function (b) { b.disabled = true; b.classList.add('is-spinning'); });
    var s = getSession();
    if (!s || s.role !== 'admin') { state.refreshing = false; return Promise.resolve(); }
    return Store.adminData(s.token).then(function (d) {
      state.adminData = normalizeAdmin(d);
      state.adminError = '';
      Store.setPublicStudents(state.adminData.siswa);
      steerAdminSelections();
      if (showToast) toast('Data terbaru sudah dimuat.', 'success', 2400);
    }).catch(function (err) {
      state.adminError = errorMessage(err, 'Data admin belum bisa dimuat.');
      if (err && err.code === 'UNAUTHORIZED') {
        Store.clearSession(); stopPolling(); state.adminData = null; resetAdminSelections();
        resetLoginForm(); setHash('#/'); showScreen('login');
        toast('Sesi admin berakhir. Silakan masuk lagi.', 'error');
      } else if (!state.adminData) toast(state.adminError, 'error', 5600);
    }).then(function () {
      state.refreshing = false;
      qsa('[data-admin-refresh]').forEach(function (b) { b.disabled = false; b.classList.remove('is-spinning'); });
      lastAutoRefresh = Date.now();
      if (state.screen === 'admin') renderAdminAll();
    });
  }
  function steerAdminSelections() {
    var d = state.adminData;
    if (!d) return;
    function pick(cur) {
      if (cur && d.acara.some(function (a) { return a.id === cur; })) return cur;
      var active = d.acara.filter(function (a) { return a.status === 'Aktif'; })[0];
      return (active || d.acara[0] || { id: '' }).id;
    }
    state.voters.eventId = pick(state.voters.eventId);
    state.recam.eventId = pick(state.recam.eventId);
    if (!d.acara.some(function (a) { return a.id === state.adminSubtab.pilihan; })) state.adminSubtab.pilihan = pick('');
  }
  function activeEvent() {
    var d = state.adminData;
    if (!d) return null;
    return d.acara.filter(function (a) { return a.status === 'Aktif'; })[0] || null;
  }
  function eventById(id) {
    var d = state.adminData;
    return d ? d.acara.filter(function (a) { return a.id === id; })[0] || null : null;
  }
  function pilihanEvent(acaraId) {
    var d = state.adminData;
    if (!d) return [];
    return d.pilihan.filter(function (p) { return p.acaraId === acaraId; }).sort(function (a, b) { return a.urutan - b.urutan; });
  }
  function votesEvent(acaraId) {
    var d = state.adminData;
    if (!d) return [];
    return d.voting.filter(function (v) { return v.acaraId === acaraId; });
  }
  function statsEvent(acaraId) {
    var pil = pilihanEvent(acaraId);
    var votes = votesEvent(acaraId);
    var total = votes.length;
    var counts = {};
    votes.forEach(function (v) { if (v.pilihanId) counts[v.pilihanId] = (counts[v.pilihanId] || 0) + 1; });
    var items = pil.map(function (p) {
      var jumlah = counts[p.id] || 0;
      return { pilihan: p, jumlah: jumlah, persen: total ? Math.round((jumlah / total) * 1000) / 10 : 0 };
    }).sort(function (a, b) { return b.jumlah - a.jumlah || a.pilihan.urutan - b.pilihan.urutan; });
    var orphan = 0;
    Object.keys(counts).forEach(function (id) { if (!pil.some(function (p) { return p.id === id; })) orphan += counts[id]; });
    return { total: total, items: items, orphan: orphan, votes: votes };
  }
  function choiceLabelFor(acaraId, v) {
    if (v.pilihan) return v.pilihan;
    var pil = pilihanEvent(acaraId).filter(function (p) { return p.id === v.pilihanId; })[0];
    return pil ? pil.teks : '—';
  }

  /* ---------- Admin: shell ---------- */
  var TABS = [
    { id: 'overview', icon: 'i-chart', label: 'Ringkasan', mobile: 'Ringkasan', title: 'Aspirasi sekolah, satu tempat.', sub: 'Pantau suara, kelola acara, dan siapkan rekap dalam satu panel.' },
    { id: 'events', icon: 'i-calendar', label: 'Acara', mobile: 'Acara', title: 'Kelola acara.', sub: 'Buat acara baru, atur pilihan aspirasi, dan tentukan acara yang sedang menerima suara.' },
    { id: 'voters', icon: 'i-users', label: 'Pemilih', mobile: 'Pemilih', title: 'Siapa yang sudah bersuara.', sub: 'Semua siswa yang mengisi form tercatat di sini. Satu NIS, satu suara.' },
    { id: 'export', icon: 'i-download', label: 'Ekspor', mobile: 'Ekspor', title: 'Bawa datanya keluar.', sub: 'Unduh rekap Excel lengkap, CSV, atau buka Google Sheets sekolah.' },
    { id: 'settings', icon: 'i-settings', label: 'Pengaturan', mobile: 'Atur', title: 'Pengaturan aplikasi.', sub: 'Hubungkan Google Sheets, atur kata sandi, dan pasang aplikasi.' },
    { id: 'pilihan', icon: 'i-ballot', label: 'Pilihan', mobile: 'Pilihan', title: 'Pilihan aspirasi.', sub: 'Tambah, ubah, dan atur urutan pilihan untuk setiap acara.' },
    { id: 'siswa', icon: 'i-users', label: 'Data siswa', mobile: 'Siswa', title: 'Data siswa.', sub: 'Daftar siswa sekolah (opsional). Bila diisi, hanya NIS terdaftar yang bisa voting.' },
    { id: 'rekam', icon: 'i-vote', label: 'Rekam suara', mobile: 'Rekam', title: 'Rekam suara.', sub: 'Semua baris suara mentah yang tersimpan di Google Sheets.' }
  ];
  var NAV_GROUPS = [
    { title: 'Utama', tabs: ['overview', 'events', 'voters', 'export'] },
    { title: 'Kelola', tabs: ['pilihan', 'siswa', 'rekam'] },
    { title: 'Konfigurasi', tabs: ['settings'] }
  ];
  function tabMeta(id) { return TABS.filter(function (t) { return t.id === id; })[0] || TABS[0]; }
  function mountAdminShell() {
    var rootEl = $('admin-root');
    if (!rootEl || rootEl.dataset.mounted === '1') return;
    rootEl.dataset.mounted = '1';
    var sheet = cfg.SHEET_URL || SHEET_DEFAULT;
    var MOBILE_NAV = ['overview', 'events', 'voters', 'export', 'settings'];
    function nav(scope) {
      var html = '';
      if (scope !== 'desktop') {
        return MOBILE_NAV.map(function (id) {
          var t = tabMeta(id);
          return '<button type="button" data-admin-tab="' + id + '">' + icon(t.icon) + '<span class="nav-label">' + esc(t.mobile) + '</span></button>';
        }).join('');
      }
      NAV_GROUPS.forEach(function (g, gi) {
        html += '<span class="side-nav-title' + (gi ? ' sep' : '') + '">' + esc(g.title) + '</span>';
        html += g.tabs.map(function (id) {
          var t = tabMeta(id);
          var count = id === 'events' ? '<span class="nav-count" data-nav-count="events">0</span>'
            : id === 'voters' ? '<span class="nav-count" data-nav-count="voters">0</span>'
            : id === 'pilihan' ? '<span class="nav-count" data-nav-count="pilihan">0</span>' : '';
          return '<button type="button" data-admin-tab="' + id + '">' + icon(t.icon) + '<span class="nav-label">' + esc(t.label) + '</span>' + count + '</button>';
        }).join('');
      });
      return html;
    }
    rootEl.innerHTML =
      '<header class="appbar admin-appbar"><div class="wrap appbar-inner">' +
        '<a class="brand" href="#/admin" id="admin-brand" aria-label="Kembali ke ringkasan admin"><span class="brand-mark"><img class="brand-logo" src="assets/logo.png" alt="" width="42" height="42" decoding="async"></span><span class="brand-text"><span class="brand-name">SMK WIRASABA</span><span class="brand-sub">Panel Admin</span></span></a>' +
        '<div class="appbar-right"><span class="event-chip" id="admin-active-chip"><span class="dot"></span><span>Memuat acara...</span></span>' +
          '<a class="icon-btn" id="admin-top-sheet" href="' + esc(sheet) + '" target="_blank" rel="noopener noreferrer" aria-label="Buka Spreadsheet" title="Buka Google Sheets"><svg aria-hidden="true"><use href="#i-sheet"></use></svg></a>' +
          '<button class="icon-btn" type="button" id="admin-top-logout" aria-label="Keluar dari panel admin" title="Keluar"><svg aria-hidden="true"><use href="#i-logout"></use></svg></button>' +
        '</div>' +
      '</div></header>' +
      '<div class="admin-shell wrap">' +
        '<aside class="admin-sidebar"><div class="admin-sidebar-inner">' +
          '<div class="side-brand"><span class="brand-mark"><img class="brand-logo" src="assets/logo.png" alt="" width="38" height="38" decoding="async"></span><div><strong>Ruang Admin</strong><span>SMK WIRASABA</span></div></div>' +
          '<nav class="side-nav" aria-label="Navigasi admin">' + nav('desktop') + '</nav>' +
          '<div class="side-foot"><a class="sheet-link" id="admin-side-sheet" href="' + esc(sheet) + '" target="_blank" rel="noopener noreferrer"><svg aria-hidden="true"><use href="#i-sheet"></use></svg><span>Buka Google Sheets<br>DATA BASE VOTING SMK WIRASABA</span></a><button class="logout" type="button" id="admin-side-logout"><svg aria-hidden="true"><use href="#i-logout"></use></svg>Keluar dari panel</button></div>' +
        '</div></aside>' +
        '<div class="admin-main"><div class="admin-content">' +
          '<div class="admin-desktop-title"><div><span class="eyebrow">Sekolah · panel admin</span><h1 id="admin-page-title">' + esc(TABS[0].title) + '</h1><p id="admin-page-sub">' + esc(TABS[0].sub) + '</p></div><div class="row"><span class="pill" id="admin-live-pill" style="background:#fff"><span class="dot"></span>Data langsung</span><button class="icon-btn" type="button" data-admin-refresh aria-label="Muat ulang data" title="Muat ulang data"><svg aria-hidden="true"><use href="#i-refresh"></use></svg></button></div></div>' +
          '<div class="admin-mobile-head"><div><span class="eyebrow">Panel admin</span><h1 id="admin-mobile-title">' + esc(TABS[0].mobile) + '</h1><p id="admin-mobile-sub">' + esc(TABS[0].sub) + '</p></div><button class="icon-btn" type="button" data-admin-refresh aria-label="Muat ulang data"><svg aria-hidden="true"><use href="#i-refresh"></use></svg></button></div>' +
          '<div id="admin-env-note"></div>' +
          '<section class="admin-tab is-active" data-admin-panel="overview" aria-label="Ringkasan">' +
            '<div class="summary-grid" id="admin-summary"><div class="skeleton skeleton-stat"></div><div class="skeleton skeleton-stat"></div><div class="skeleton skeleton-stat"></div><div class="skeleton skeleton-stat"></div></div>' +
            '<div class="active-event-card" id="admin-active-event"><div class="active-head"><div><span class="eyebrow on-dark">Acara aktif</span><h2>Memuat acara...</h2></div><span class="pill lime">Live</span></div><div class="active-body"><div class="active-total"><span class="num">—</span><span class="lbl">suara masuk total</span></div><div class="active-results"><div class="skeleton" style="height:10px;margin-bottom:10px"></div><div class="skeleton" style="height:10px;margin-bottom:10px"></div><div class="skeleton" style="height:10px"></div></div></div></div>' +
            '<div id="admin-voters-preview"></div>' +
            '<div class="section-head"><div><h2>Acara terbaru</h2><p>Pantau dan kelola acara yang sudah dibuat.</p></div><button class="link-btn" type="button" data-admin-tab="events">Kelola semua acara</button></div>' +
            '<div class="event-list" id="admin-recent-events"><div class="skeleton skeleton-row"></div><div class="skeleton skeleton-row"></div></div>' +
            '<div class="export-note" style="margin-top:18px"><strong>Catatan data:</strong> setiap suara tercatat satu kali per NIS pada acara yang sama. Persentase dihitung langsung dari total suara yang masuk dan otomatis tersimpan di Google Sheets.</div>' +
          '</section>' +
          '<section class="admin-tab" data-admin-panel="events" aria-label="Acara">' +
            '<div class="row wrap" style="margin-bottom:14px"><button class="btn soft sm" type="button" data-admin-tab="pilihan"><svg aria-hidden="true"><use href="#i-ballot"></use></svg>Kelola pilihan aspirasi</button><button class="btn soft sm" type="button" data-admin-tab="siswa"><svg aria-hidden="true"><use href="#i-users"></use></svg>Data siswa</button><button class="btn soft sm" type="button" data-admin-tab="rekam"><svg aria-hidden="true"><use href="#i-vote"></use></svg>Rekam suara</button></div>' +
            '<div class="create-card"><div class="row between wrap"><div><span class="eyebrow">Acara baru</span><h2>Buka voting untuk acara berikutnya.</h2><p>Lengkapi pilihan aspirasinya. Acara yang sedang aktif akan otomatis diselesaikan. Suara lama tetap tersimpan.</p></div><span class="pill" id="create-active-pill">1 acara aktif</span></div>' +
              '<form class="create-form" id="admin-create-form" novalidate><div class="field"><label for="new-event-name">Nama acara <span class="required" aria-hidden="true">*</span></label><input class="input" id="new-event-name" name="name" type="text" maxlength="90" placeholder="Contoh: Aspirasi Acara Sekolah" autocomplete="off" required><div class="field-error" id="create-name-error"></div></div>' +
                '<div class="field"><label for="new-event-note">Deskripsi <span class="opt">opsional</span></label><textarea class="input" id="new-event-note" name="note" maxlength="180" rows="2" placeholder="Keterangan singkat untuk acara ini"></textarea></div>' +
                '<div class="field"><label for="new-event-choices">Pilihan aspirasi <span class="required" aria-hidden="true">*</span></label><textarea class="input" id="new-event-choices" name="choices" maxlength="1200" rows="4" placeholder="Satu pilihan per baris, contoh:&#10;Ketua OSIS Putra&#10;Ketua OSIS Putri"></textarea><div class="field-help">Tulis satu pilihan per baris (maksimal ' + MAX_PILIHAN + '). Boleh ditambah atau diubah nanti di menu Pilihan.</div><div class="field-error" id="create-choices-error"></div></div>' +
                '<label class="check-field"><input type="checkbox" id="new-event-live" checked><span><strong>Langsung aktifkan acara</strong><span>Jika tidak dicentang, acara disimpan sebagai Draf dan bisa diaktifkan nanti.</span></span></label>' +
                '<label class="check-field"><input type="checkbox" id="new-event-pct" checked><span><strong>Tampilkan persentase hasil ke siswa</strong><span>Jika tidak dicentang, siswa hanya melihat pesan terima kasih setelah memilih.</span></span></label>' +
                '<div class="form-alert" id="create-error" role="alert"><svg aria-hidden="true"><use href="#i-alert"></use></svg><span id="create-error-text">Acara belum bisa dibuat.</span></div>' +
                '<div class="form-foot"><span class="small">Tekan Enter di nama acara untuk pindah ke daftar pilihan.</span><button class="btn dark" type="submit" id="admin-create-submit"><svg aria-hidden="true"><use href="#i-plus"></use></svg>Simpan acara</button></div>' +
              '</form></div>' +
            '<div class="section-head"><div><h2>Semua acara</h2><p><span id="admin-event-count">0</span> acara terdaftar, termasuk arsip.</p></div><div class="segment" id="event-filter" role="tablist" aria-label="Filter status acara"><button type="button" data-event-filter="all" class="active">Semua</button><button type="button" data-event-filter="Aktif">Aktif</button><button type="button" data-event-filter="Draf">Draf</button><button type="button" data-event-filter="Selesai">Selesai</button></div></div>' +
            '<div class="event-list" id="admin-event-list"><div class="skeleton skeleton-row"></div><div class="skeleton skeleton-row"></div><div class="skeleton skeleton-row"></div></div>' +
          '</section>' +
          '<section class="admin-tab" data-admin-panel="voters" aria-label="Daftar pemilih">' +
            '<div class="admin-card"><div class="admin-card-pad">' +
              '<div class="toolbar"><div class="input-wrap with-icon" style="flex:1.2"><svg aria-hidden="true"><use href="#i-search"></use></svg><input class="input" id="voters-search" type="search" placeholder="Cari nama, NIS, atau kelas" autocomplete="off" aria-label="Cari pemilih"></div>' +
                '<select class="input" id="voters-event-select" aria-label="Pilih acara" style="max-width:240px"></select>' +
                '<button class="icon-btn" type="button" id="voters-refresh" aria-label="Muat ulang daftar pemilih" title="Muat ulang daftar"><svg aria-hidden="true"><use href="#i-refresh"></use></svg></button>' +
                '<button class="btn soft sm" type="button" id="voters-export"><svg aria-hidden="true"><use href="#i-download"></use></svg>Unduh</button>' +
                '<button class="btn danger sm" type="button" id="voters-delete-all" data-vote-action="delete-all" title="Hapus seluruh data suara siswa"><svg aria-hidden="true"><use href="#i-trash"></use></svg>Hapus semua</button></div>' +
              '<div class="voters-summary"><span class="count" id="voters-summary">Memuat daftar...</span><span class="tag">Satu NIS, satu suara</span></div>' +
              '<div id="voters-results"><div class="loading-block"><div class="skeleton skeleton-row"></div><div class="skeleton skeleton-row"></div><div class="skeleton skeleton-row"></div></div></div>' +
              '<div class="pagination" id="voters-pagination"></div></div></div>' +
            '<div class="export-note"><strong>Kenapa semua siswa tampil di sini?</strong> Setiap kali siswa mengirim form (NIS, nama, kelas, dan pilihan), datanya langsung masuk ke Google Sheets dan daftar ini diperbarui otomatis. Kamu juga bisa menghapus suara bila siswa perlu memilih ulang.</div>' +
          '</section>' +
          '<section class="admin-tab" data-admin-panel="export" aria-label="Ekspor dan integrasi">' +
            '<div class="export-grid">' +
              '<div class="export-card first"><div class="export-icon"><svg aria-hidden="true"><use href="#i-download"></use></svg></div><h3>Excel lengkap (.xlsx)</h3><p>Satu file berisi semua acara, pilihan, data siswa, semua suara, dan rekap persentase. Bisa langsung dibuka di Excel atau Google Sheets.</p><div class="export-note" style="margin-top:12px">Sheet: <strong>RINGKASAN</strong>, <strong>DATA_SISWA</strong>, <strong>VOTING</strong>, <strong>ACARA</strong>, <strong>PILIHAN</strong>, <strong>REKAP</strong>.</div><button class="btn dark block" type="button" id="export-xlsx"><svg aria-hidden="true"><use href="#i-download"></use></svg>Unduh semua data</button><div class="btn-row"><button class="btn soft sm" type="button" id="export-csv">CSV voting</button><button class="btn soft sm" type="button" id="export-siswa-xlsx"><svg aria-hidden="true"><use href="#i-download"></use></svg>Excel data siswa</button><button class="btn soft sm" type="button" id="export-siswa-csv">CSV data siswa</button></div><div class="sheet-status"><span class="dot"></span><span id="export-record-count">Menghitung catatan...</span></div></div>' +
              '<div class="export-card"><div class="export-icon sheet"><svg aria-hidden="true"><use href="#i-sheet"></use></svg></div><h3>Google Sheets sekolah</h3><p>Data voting <strong>otomatis</strong> tersimpan di spreadsheet <strong>DATA BASE VOTING SMK WIRASABA</strong> melalui Apps Script. Buka untuk melihat baris yang masuk secara langsung.</p><a class="btn ghost sm" id="admin-sheet-main" href="' + esc(sheet) + '" target="_blank" rel="noopener noreferrer"><svg aria-hidden="true"><use href="#i-external"></use></svg>Buka Spreadsheet</a><button class="btn ghost sm" type="button" id="copy-sheet-url"><svg aria-hidden="true"><use href="#i-copy"></use></svg>Salin link</button><div class="sheet-status"><span class="dot"></span><span id="export-sheet-status">Data langsung di Google Sheets</span></div></div>' +
              '<div class="export-card"><div class="export-icon script"><svg aria-hidden="true"><use href="#i-code"></use></svg></div><h3>Alur &amp; bantuan</h3><p>Panduan singkat cara kerja data (mengapa suara masuk ke Google Sheets) dan cara menghubungkan URL Apps Script bila belum.</p><button class="btn ghost sm" type="button" id="open-script-guide"><svg aria-hidden="true"><use href="#i-info"></use></svg>Buka panduan</button><div class="sheet-status"><span class="dot"></span><span>3 langkah singkat</span></div></div>' +
            '</div>' +
            '<div class="admin-card" style="margin-top:18px"><div class="admin-card-pad"><div class="row between"><div><span class="eyebrow">Riwayat ekspor</span><h2 style="font-size:19px;margin-top:4px">Berkas terakhir</h2></div><span class="tag">Lokal di perangkat ini</span></div><div class="export-log" id="export-log"><div class="small muted">Belum ada ekspor dari perangkat ini.</div></div></div></div>' +
            '<div class="export-note"><strong>Kenapa data bisa masuk ke Sheets?</strong> Setiap suara dikirim web ke Apps Script (URL /exec), lalu Apps Script menuliskannya sebagai baris baru di spreadsheet milikmu. Karena itu spreadsheet selalu terbaru tanpa perlu menyalin manual.</div>' +
          '</section>' +
          '<section class="admin-tab" data-admin-panel="settings" aria-label="Pengaturan">' +
            '<div class="settings-grid">' +
              '<div class="setting-card span-2"><h3>' + icon('i-database') + 'Koneksi Google Sheets</h3><p>Tempel URL Web App Apps Script (diakhiri <code>/exec</code>) agar semua data tersimpan ke spreadsheet sekolah. Pengaturan ini juga bisa dibagikan lewat link <code>?api=</code>.</p>' +
                '<div class="form-stack"><div class="field"><label for="settings-api">URL Apps Script</label><div class="input-wrap"><input class="input mono" id="settings-api" type="url" placeholder="https://script.google.com/macros/s/AKfycb.../exec" autocomplete="off" spellcheck="false"></div><div class="field-error" id="settings-api-error"></div></div>' +
                '<div class="btn-row" style="margin-top:0"><button class="btn soft sm" type="button" id="settings-test"><svg aria-hidden="true"><use href="#i-refresh"></use></svg>Tes koneksi</button><button class="btn dark sm" type="button" id="settings-save">Simpan URL</button><button class="btn ghost sm" type="button" id="settings-copy"><svg aria-hidden="true"><use href="#i-copy"></use></svg>Salin link berbagi</button></div></div>' +
                '<div class="status-line"><span class="dot" id="settings-status-dot"></span><span id="settings-status-text">Belum diperiksa</span></div></div>' +
              '<div class="setting-card"><h3>' + icon('i-lock') + 'Ganti kata sandi</h3><p>Kata sandi admin untuk masuk ke panel ini, dan kata sandi siswa untuk masuk ke ruang voting.</p>' +
                '<form class="form-stack" id="pwd-form" novalidate><div class="field"><label for="pwd-role">Kata sandi untuk</label><select class="input" id="pwd-role"><option value="admin">Admin</option><option value="user">Siswa</option></select></div>' +
                '<div class="field"><label for="pwd-new">Kata sandi baru</label><div class="input-wrap with-trailing"><input class="input" id="pwd-new" type="password" autocomplete="new-password" placeholder="Minimal 4 karakter"><div class="trailing"><button class="input-action" type="button" id="pwd-toggle" aria-label="Tampilkan kata sandi"><svg aria-hidden="true"><use href="#i-eye"></use></svg></button></div></div><div class="field-error" id="pwd-error"></div></div>' +
                '<div class="btn-row" style="margin-top:0"><button class="btn dark sm" type="submit" id="pwd-submit">Simpan kata sandi</button></div></form>' +
                '<div class="status-line"><span class="dot"></span><span>Bila lupa kata sandi, hubungi admin: <strong>' + esc(Contact) + '</strong></span></div></div>' +
              '<div class="setting-card"><h3>' + icon('i-install') + 'Pasang aplikasi</h3><p>Pasang web ini ke layar utama HP atau komputer agar bisa dibuka cepat seperti aplikasi biasa. Ikon aplikasi memakai gambar resmi Voting Wirasaba.</p>' +
                '<div class="btn-row" style="margin-top:0"><button class="btn dark sm" type="button" id="settings-install"><svg aria-hidden="true"><use href="#i-install"></use></svg>Pasang aplikasi</button><button class="btn soft sm" type="button" id="settings-guide-install">Cara pasang</button></div>' +
                '<div class="status-line"><span class="dot ok"></span><span>Bisa dipasang di Android, iPhone, dan komputer</span></div></div>' +
              '<div class="setting-card span-2"><h3>' + icon('i-info') + 'Tentang data</h3><p><strong>Mode saat ini:</strong> <span id="settings-mode">—</span>. Setiap suara dan perubahan acara/pilihan/siswa dikirim ke Google Sheets. Bila belum ada URL Apps Script, aplikasi memakai mode lokal (data hanya di perangkat ini) agar tetap bisa dicoba.</p>' +
                '<div class="status-line"><span class="dot"></span><span>Versi aplikasi: <strong>' + esc(cfg.APP_VERSION || '1.0.0') + '</strong> · Kontak admin: <strong>' + esc(Contact) + '</strong></span></div></div>' +
            '</div>' +
          '</section>' +
          '<section class="admin-tab" data-admin-panel="pilihan" aria-label="Pilihan acara">' +
            '<div class="admin-card"><div class="admin-card-pad"><div class="toolbar"><div class="input-wrap" style="flex:1;min-width:180px"><select class="input" id="pilihan-event-select" aria-label="Pilih acara"></select></div><button class="btn dark sm" type="button" id="pilihan-add"><svg aria-hidden="true"><use href="#i-plus"></use></svg>Tambah pilihan</button></div><div class="voters-summary"><span class="count" id="pilihan-summary">—</span><span class="tag">Urutan tampil di siswa sesuai nomor</span></div><div class="choice-admin-list" id="pilihan-list"></div></div></div>' +
          '</section>' +
          '<section class="admin-tab" data-admin-panel="siswa" aria-label="Data siswa">' +
            '<div class="subtabs" id="siswa-subtabs"><button type="button" class="subtab active" data-siswa-subtab="daftar">Daftar siswa <span class="count" id="siswa-count">0</span></button><button type="button" class="subtab" data-siswa-subtab="impor">Impor CSV/Excel</button></div>' +
            '<div class="admin-card" data-siswa-panel="daftar"><div class="admin-card-pad"><div class="toolbar"><div class="input-wrap with-icon" style="flex:1.2"><svg aria-hidden="true"><use href="#i-search"></use></svg><input class="input" id="siswa-search" type="search" placeholder="Cari nama, NIS, atau kelas" autocomplete="off" aria-label="Cari siswa"></div><button class="btn dark sm" type="button" id="siswa-add"><svg aria-hidden="true"><use href="#i-plus"></use></svg>Tambah siswa</button><button class="btn soft sm" type="button" id="siswa-export"><svg aria-hidden="true"><use href="#i-download"></use></svg>Unduh</button></div><div class="voters-summary"><span class="count" id="siswa-summary">—</span><span class="tag">Opsional: bila kosong semua NIS boleh voting</span></div><div id="siswa-results"></div><div class="pagination" id="siswa-pagination"></div></div></div>' +
            '<div class="admin-card" data-siswa-panel="impor" hidden><div class="admin-card-pad"><div class="row between wrap"><div><span class="eyebrow">Impor massal</span><h2 style="font-size:19px;margin-top:4px">Impor data siswa</h2><p class="small muted" style="margin-top:6px">Unggah file CSV atau Excel (.xlsx) berisi kolom NIS, Nama, Kelas. Baris dengan NIS yang sudah ada akan diperbarui.</p></div><button class="btn soft sm" type="button" id="siswa-template"><svg aria-hidden="true"><use href="#i-download"></use></svg>Unduh template</button></div>' +
              '<div class="form-stack" style="margin-top:14px"><label class="import-drop" for="siswa-file"><input id="siswa-file" type="file" accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"><strong>Pilih file CSV / Excel</strong><span>atau tempel data di bawah: satu baris per siswa, pisahkan dengan koma (NIS, NAMA, KELAS)</span></label>' +
              '<textarea class="input" id="siswa-paste" rows="5" placeholder="242501234, MUHAMMAD HASBY IRWAN SAH, XI TKJ 1&#10;242501235, SITI AMINAH, XI TKJ 1" spellcheck="false"></textarea><div class="import-preview" id="siswa-import-preview"></div>' +
              '<div class="btn-row" style="margin-top:0"><button class="btn dark sm" type="button" id="siswa-import-run"><svg aria-hidden="true"><use href="#i-upload"></use></svg>Impor sekarang</button><button class="btn ghost sm" type="button" id="siswa-import-clear">Kosongkan</button></div></div></div></div>' +
          '</section>' +
          '<section class="admin-tab" data-admin-panel="rekam" aria-label="Rekam suara">' +
            '<div class="admin-card"><div class="admin-card-pad"><div class="toolbar"><div class="input-wrap with-icon" style="flex:1.2"><svg aria-hidden="true"><use href="#i-search"></use></svg><input class="input" id="recam-search" type="search" placeholder="Cari nama, NIS, kelas, atau pilihan" autocomplete="off" aria-label="Cari suara"></div><select class="input" id="recam-event-select" aria-label="Pilih acara" style="max-width:240px"></select><button class="icon-btn" type="button" id="recam-refresh" aria-label="Muat ulang" title="Muat ulang"><svg aria-hidden="true"><use href="#i-refresh"></use></svg></button><button class="btn soft sm" type="button" id="recam-export"><svg aria-hidden="true"><use href="#i-download"></use></svg>Unduh</button><button class="btn danger sm" type="button" id="recam-delete-all" data-vote-action="delete-all" title="Hapus seluruh data suara siswa"><svg aria-hidden="true"><use href="#i-trash"></use></svg>Hapus semua</button></div><div class="voters-summary"><span class="count" id="recam-summary">—</span><span class="tag">Semua baris Google Sheets</span></div><div id="recam-results"></div></div></div>' +
          '</section>' +
          '<div class="login-foot admin-foot"><span>SMK WIRASABA · panel panitia.</span><span>Perubahan langsung tersimpan di Google Sheets.</span></div>' +
        '</div></div></div>' +
      '<nav class="admin-bottom-nav" aria-label="Navigasi admin seluler">' + nav('mobile') + '</nav>';
  }
  function renderAdminAll() {
    if (state.screen !== 'admin') return;
    renderAdminShell();
    renderOverview();
    renderVotersTab();
    renderSettings();
    renderExportLog();
  }
  function renderAdminShell() {
    var d = state.adminData;
    var meta = tabMeta(state.adminTab);
    qsa('[data-admin-panel]').forEach(function (panel) {
      var active = panel.dataset.adminPanel === state.adminTab;
      panel.classList.toggle('is-active', active);
      panel.setAttribute('aria-hidden', active ? 'false' : 'true');
    });
    var bottomTab = state.adminTab;
    if (bottomTab === 'pilihan' || bottomTab === 'siswa' || bottomTab === 'rekam') bottomTab = 'events';
    qsa('[data-admin-tab]').forEach(function (button) {
      if (button.classList.contains('link-btn')) return;
      var inBottom = !!button.closest('.admin-bottom-nav');
      var active = button.dataset.adminTab === (inBottom ? bottomTab : state.adminTab);
      button.classList.toggle('active', active);
      button.setAttribute('aria-current', active ? 'page' : 'false');
    });
    var title = $('admin-page-title'); if (title) title.textContent = meta.title;
    var sub = $('admin-page-sub'); if (sub) sub.textContent = meta.sub;
    var mt = $('admin-mobile-title'); if (mt) mt.textContent = meta.mobile;
    var ms = $('admin-mobile-sub'); if (ms) ms.textContent = meta.sub;
    if (!d) return;
    var active = activeEvent();
    var chip = $('admin-active-chip');
    if (chip) chip.innerHTML = '<span class="dot"' + (active ? '' : ' style="background:var(--mid)"') + '></span><span>' + esc(active ? active.nama : 'Belum ada acara aktif') + '</span>';
    qsa('[data-nav-count="events"]').forEach(function (el) { el.textContent = String(d.acara.length); });
    qsa('[data-nav-count="voters"]').forEach(function (el) { el.textContent = String(d.voting.length); });
    qsa('[data-nav-count="pilihan"]').forEach(function (el) { el.textContent = String(d.pilihan.length); });
    var pill = $('create-active-pill'); if (pill) pill.textContent = active ? '1 acara aktif' : 'Tidak ada acara aktif';
    var env = $('admin-env-note');
    if (env) {
      if (!Store.isOnline()) env.innerHTML = '<div class="env-note">' + icon('i-info') + '<div><strong>Mode lokal.</strong> Google Sheets belum terhubung. Data hanya tersimpan di perangkat ini sampai URL Apps Script diisi di menu Pengaturan.</div></div>';
      else if (state.adminError) env.innerHTML = '<div class="env-note err">' + icon('i-alert') + '<div><strong>Gagal memuat data terbaru.</strong> ' + esc(state.adminError) + '</div></div>';
      else env.innerHTML = '';
    }
    var livePill = $('admin-live-pill');
    if (livePill) livePill.innerHTML = '<span class="dot"' + (Store.isOnline() ? '' : ' style="background:var(--mid)"') + '></span>' + (Store.isOnline() ? 'Data langsung' : 'Mode lokal');
  }

  /* ---------- Admin: Ringkasan ---------- */
  function renderOverview() {
    var d = state.adminData;
    if (!d) return;
    var active = activeEvent();
    var totalVotes = d.voting.length;
    var uniqueVoters = new Set(d.voting.map(function (v) { return v.nis; })).size;
    var summary = $('admin-summary');
    if (summary) {
      function card(label, iconName, value, sub, accent, id) {
        return '<div class="stat-card' + (accent ? ' accent' : '') + '">' +
          '<div class="stat-icon"><svg aria-hidden="true"><use href="#' + iconName + '"></use></svg></div>' +
          '<div class="stat-label">' + esc(label) + '</div>' +
          '<div class="stat-value" id="admin-stat-' + id + '">' + esc(value) + '</div>' +
          '<div class="stat-sub" id="admin-stat-' + id + '-sub">' + esc(sub) + '</div>' +
        '</div>';
      }
      summary.innerHTML =
        card('Total suara', 'i-users', fmtNum(totalVotes), uniqueVoters ? 'Dari ' + fmtNum(uniqueVoters) + ' pemilih unik' : 'Belum ada suara masuk', true, 'total') +
        card('Acara aktif', 'i-calendar', active ? '1' : '0', active ? 'Voting sedang berjalan' : 'Tidak ada voting aktif', false, 'active') +
        card('Pemilih tercatat', 'i-vote', fmtNum(uniqueVoters), 'Semua pengisi form tampil di menu Pemilih', false, 'voters') +
        card('Semua acara', 'i-layers', fmtNum(d.acara.length), fmtNum(d.pilihan.length) + ' pilihan · ' + fmtNum(d.siswa.length) + ' siswa', false, 'events');
    }
    var host = $('admin-active-event');
    if (host) {
      if (!active) {
        host.innerHTML = '<div class="active-head"><div><span class="eyebrow on-dark">Acara aktif</span><h2>Belum ada voting yang berjalan.</h2></div><span class="pill amber">Ditutup</span></div><p class="active-empty">Buat acara baru untuk membuka ruang aspirasi. Siswa bisa langsung memilih setelah acara diaktifkan.</p><div class="active-actions" style="border-top:0;padding-top:0;margin-top:4px"><button class="btn primary sm" type="button" data-admin-tab="events"><svg aria-hidden="true"><use href="#i-plus"></use></svg>Buat acara baru</button></div>';
      } else {
        var st = statsEvent(active.id);
        var top = st.items.slice(0, 4);
        var colors = ['var(--lime)', '#c9f45f', '#8ab4ff', '#ff9c9c', '#d9c7ff'];
        host.innerHTML = '<div class="active-head"><div><span class="eyebrow on-dark">Acara aktif</span><h2>' + esc(active.nama) + '</h2><div class="active-meta"><span>' + icon('i-calendar') + formatDate(active.dibuat) + '</span><span>' + icon('i-users') + fmtNum(st.total) + ' suara</span><span>' + icon('i-ballot') + fmtNum(pilihanEvent(active.id).length) + ' pilihan</span>' + (active.tampilPersentase ? '' : '<span>' + icon('i-lock') + 'Persentase disembunyikan</span>') + '</div></div><span class="pill orange">Voting terbuka</span></div>' +
          '<div class="active-body"><div class="active-total"><span class="num">' + fmtNum(st.total) + '</span><span class="lbl">suara masuk total</span></div><div class="active-results">' +
          (top.length ? top.map(function (it, i) {
            return '<div class="active-bar-row"><span title="' + esc(it.pilihan.teks) + '">' + esc(it.pilihan.teks) + '</span><span class="active-bar"><i style="--c:' + colors[i % colors.length] + ';width:' + (it.persen || 0).toFixed(2) + '%"></i></span><b>' + fmtPct(it.persen) + '</b></div>';
          }).join('') : '<div class="active-empty" style="padding:0"><p>Acara ini belum memiliki pilihan. Tambahkan pilihan agar siswa bisa memilih.</p><button class="btn primary sm" type="button" data-admin-tab="pilihan" data-event-id="' + esc(active.id) + '"><svg aria-hidden="true"><use href="#i-ballot"></use></svg>Tambah pilihan</button></div>') +
          '</div></div>' +
          '<div class="active-actions"><button class="btn primary sm" type="button" data-admin-tab="voters" data-event-id="' + esc(active.id) + '"><svg aria-hidden="true"><use href="#i-users"></use></svg>Lihat pemilih</button><button class="btn ghost-light sm" type="button" data-admin-tab="pilihan" data-event-id="' + esc(active.id) + '"><svg aria-hidden="true"><use href="#i-ballot"></use></svg>Kelola pilihan</button><button class="btn ghost-light sm" type="button" data-admin-tab="rekam" data-event-id="' + esc(active.id) + '"><svg aria-hidden="true"><use href="#i-vote"></use></svg>Rekam suara</button><button class="btn ghost-light sm" type="button" data-event-action="edit" data-event-id="' + esc(active.id) + '"><svg aria-hidden="true"><use href="#i-edit"></use></svg>Ubah acara</button><button class="btn danger sm" type="button" data-event-action="close" data-event-id="' + esc(active.id) + '" style="background:transparent;color:#ffb1b1;border-color:rgba(255,255,255,.2)"><svg aria-hidden="true"><use href="#i-archive"></use></svg>Selesaikan</button></div>';
      }
    }
    var prev = $('admin-voters-preview');
    if (prev) {
      var recent = d.voting.slice().sort(function (a, b) { return (parseDate(b.waktu) || 0) - (parseDate(a.waktu) || 0); }).slice(0, 5);
      var activeId = active ? active.id : (d.acara[0] ? d.acara[0].id : '');
      prev.innerHTML = '<div class="section-head"><div><h2>Pemilih terbaru</h2><p>' + (d.voting.length ? 'Semua siswa yang mengisi form tercatat di menu Pemilih. Berikut 5 terbaru.' : 'Belum ada siswa yang mengisi form.') + '</p></div><button class="link-btn" type="button" data-admin-tab="voters"' + (activeId ? ' data-event-id="' + esc(activeId) + '"' : '') + '>Lihat semua pemilih</button></div>' +
        '<div class="recent-voters">' + (recent.length ? recent.map(function (v) { return recentVoterRow(v); }).join('') : '<div class="empty-mini"><strong>Belum ada pemilih.</strong>Daftar siswa yang mengisi form akan muncul di sini secara otomatis.</div>') + '</div>';
    }
    var recentHost = $('admin-recent-events');
    if (recentHost) {
      recentHost.innerHTML = d.acara.length ? d.acara.slice(0, 3).map(function (a) { return eventRowHtml(a, true); }).join('') : '<div class="empty-mini"><strong>Belum ada acara.</strong>Mulai dengan membuat acara baru.</div>';
    }
    var listHost = $('admin-event-list');
    if (listHost) {
      var filtered = state.eventFilter === 'all' ? d.acara : d.acara.filter(function (a) { return a.status === state.eventFilter; });
      listHost.innerHTML = filtered.length ? filtered.map(function (a) { return eventRowHtml(a, false); }).join('') : '<div class="empty-mini"><strong>' + (state.eventFilter === 'all' ? 'Belum ada acara.' : 'Tidak ada acara berstatus ' + esc(state.eventFilter) + '.') + '</strong>' + (state.eventFilter === 'all' ? 'Buat acara pertama lewat formulir di atas.' : 'Coba filter lain atau buat acara baru.') + '</div>';
    }
    qsa('[data-event-filter]').forEach(function (b) { b.classList.toggle('active', b.dataset.eventFilter === state.eventFilter); });
    var ec = $('admin-event-count'); if (ec) ec.textContent = String(d.acara.length);
    renderPilihanTab();
    renderSiswaTab();
    renderRekamTab();
    var cnt = $('export-record-count');
    if (cnt) cnt.textContent = fmtNum(d.voting.length) + ' suara · ' + fmtNum(d.acara.length) + ' acara · ' + fmtNum(d.pilihan.length) + ' pilihan siap diekspor';
  }
  function statusPill(a) {
    if (a.status === 'Aktif') return '<span class="pill lime" style="padding:4px 8px;font-size:8.5px">Aktif</span>';
    if (a.status === 'Draf') return '<span class="tag draf">Draf</span>';
    return '<span class="tag selesai">Selesai</span>';
  }
  function eventRowHtml(a, compact) {
    var st = statsEvent(a.id);
    var pil = pilihanEvent(a.id);
    var mini = '';
    if (!compact) {
      var top = st.items.slice(0, 3);
      mini = '<div class="vote-mini dynamic">' + (top.length ? top.map(function (it) {
        return '<div class="vote-mini-item"><div class="label">' + esc(it.pilihan.teks) + '</div><div class="val" style="color:' + (it.jumlah ? 'var(--ink)' : 'var(--muted)') + '">' + fmtPct(it.persen) + '<small>' + fmtNum(it.jumlah) + '</small></div></div>';
      }).join('') : '<div class="vote-mini-item"><div class="label">Pilihan</div><div class="val" style="color:var(--muted)">Belum ada</div></div>') + '</div>';
    }
    var actions =
      '<button class="icon-btn" type="button" data-event-action="voters" data-event-id="' + esc(a.id) + '" aria-label="Lihat pemilih" title="Lihat pemilih">' + icon('i-users') + '</button>' +
      '<button class="icon-btn" type="button" data-event-action="choices" data-event-id="' + esc(a.id) + '" aria-label="Kelola pilihan" title="Kelola pilihan">' + icon('i-ballot') + '</button>' +
      (a.status !== 'Aktif' ? '<button class="icon-btn" type="button" data-event-action="activate" data-event-id="' + esc(a.id) + '" aria-label="Aktifkan acara" title="Aktifkan acara">' + icon('i-play') + '</button>' : '') +
      (a.status === 'Aktif' ? '<button class="icon-btn" type="button" data-event-action="close" data-event-id="' + esc(a.id) + '" aria-label="Selesaikan acara" title="Selesaikan acara">' + icon('i-archive') + '</button>' : '') +
      '<button class="icon-btn" type="button" data-event-action="edit" data-event-id="' + esc(a.id) + '" aria-label="Ubah acara" title="Ubah acara">' + icon('i-edit') + '</button>' +
      '<button class="icon-btn" type="button" data-event-action="delete" data-event-id="' + esc(a.id) + '" aria-label="Hapus acara" title="Hapus acara" style="color:var(--danger)">' + icon('i-trash') + '</button>';
    return '<article class="event-row" data-event-id="' + esc(a.id) + '">' +
      '<div class="event-row-main"><div class="event-row-title"><strong>' + esc(a.nama) + '</strong>' + statusPill(a) + (a.tampilPersentase ? '' : '<span class="tag">Persentase disembunyikan</span>') + '</div>' +
        '<div class="event-row-meta"><span>' + icon('i-calendar') + formatDate(a.dibuat) + '</span><span>' + icon('i-users') + fmtNum(st.total) + ' suara</span><span>' + icon('i-ballot') + fmtNum(pil.length) + ' pilihan</span>' + (a.deskripsi ? '<span>' + esc(a.deskripsi.length > 48 ? a.deskripsi.slice(0, 48) + '…' : a.deskripsi) + '</span>' : '') + '</div></div>' +
      '<div class="event-row-actions">' + actions + '</div>' + mini +
    '</article>';
  }
  function recentVoterRow(v) {
    var choice = choiceLabelFor(v.acaraId, v);
    var ev = eventById(v.acaraId);
    return '<div class="voter-row">' +
      '<span class="voter-avatar">' + esc(initials(v.nama)) + '</span>' +
      '<div class="voter-main"><strong>' + esc(v.nama || '—') + '</strong><span>' + esc(v.nis) + ' · ' + esc(v.kelas || '—') + ' · ' + esc(v.acaraNama || (ev ? ev.nama : '')) + ' · ' + formatDateTime(v.waktu) + '</span></div>' +
      '<span class="voter-choice pick" title="' + esc(choice) + '">' + esc(choice) + '</span>' +
    '</div>';
  }

  /* ---------- Admin: menu Pemilih ---------- */
  var VOTER_PAGE_SIZE = 20;
  function renderVotersTab() {
    var d = state.adminData;
    if (!d) return;
    var select = $('voters-event-select');
    if (select) {
      if (!d.acara.length) { select.innerHTML = '<option value="">Belum ada acara</option>'; select.disabled = true; }
      else {
        select.disabled = false;
        select.innerHTML = d.acara.map(function (a) {
          return '<option value="' + esc(a.id) + '"' + (a.id === state.voters.eventId ? ' selected' : '') + '>' + esc(a.nama) + ' · ' + a.status.toLowerCase() + '</option>';
        }).join('');
      }
    }
    var recamSel = $('recam-event-select');
    if (recamSel) {
      if (!d.acara.length) { recamSel.innerHTML = '<option value="">Belum ada acara</option>'; recamSel.disabled = true; }
      else {
        recamSel.disabled = false;
        recamSel.innerHTML = d.acara.map(function (a) {
          return '<option value="' + esc(a.id) + '"' + (a.id === state.recam.eventId ? ' selected' : '') + '>' + esc(a.nama) + ' · ' + a.status.toLowerCase() + '</option>';
        }).join('');
      }
    }
    renderVotersResults();
  }
  function renderVotersResults() {
    var d = state.adminData;
    var host = $('voters-results'), summary = $('voters-summary'), pag = $('voters-pagination');
    if (!host || !d) return;
    var acaraId = state.voters.eventId;
    var acara = eventById(acaraId);
    if (!acara) {
      if (summary) summary.innerHTML = '<strong>0</strong> pemilih ditemukan';
      host.innerHTML = '<div class="empty-mini"><strong>Belum ada acara.</strong>Buat acara terlebih dahulu di menu Acara.</div>';
      if (pag) pag.innerHTML = '';
      return;
    }
    var st = statsEvent(acaraId);
    var all = st.votes.slice().sort(function (a, b) { return (parseDate(b.waktu) || 0) - (parseDate(a.waktu) || 0); });
    var search = Store.normalizeText(state.voters.query).toLowerCase();
    var filtered = search ? all.filter(function (v) {
      return [v.nama, v.nis, v.kelas, choiceLabelFor(acaraId, v)].join(' ').toLowerCase().indexOf(search) !== -1;
    }) : all;
    if (summary) summary.innerHTML = '<strong>' + fmtNum(filtered.length) + '</strong> pemilih ditemukan' + (search ? ' · filter “' + esc(state.voters.query) + '”' : '') + ' · total ' + fmtNum(st.total) + ' suara';
    if (!filtered.length) {
      host.innerHTML = '<div class="empty-state" style="padding:38px 16px"><div class="empty-icon"><svg aria-hidden="true"><use href="#i-users"></use></svg></div><h2 style="font-size:21px">' + (search ? 'Tidak ada yang cocok.' : 'Belum ada pemilih.') + '</h2><p>' + (search ? 'Coba kata kunci lain atau hapus pencarian.' : 'Suara siswa untuk acara ini akan muncul di sini secara otomatis begitu form dikirim.') + '</p></div>';
      if (pag) pag.innerHTML = '';
      return;
    }
    var totalPages = Math.max(1, Math.ceil(filtered.length / VOTER_PAGE_SIZE));
    var current = Math.min(Math.max(1, state.voters.page), totalPages);
    state.voters.page = current;
    var start = (current - 1) * VOTER_PAGE_SIZE;
    var slice = filtered.slice(start, start + VOTER_PAGE_SIZE);
    var tableRows = slice.map(function (v, i) { return voterTableRow(v, start + i, acaraId); }).join('');
    var cards = slice.map(function (v) { return voterCardRow(v, acaraId); }).join('');
    host.innerHTML = '<div class="voter-table-wrap"><table class="voter-table"><thead><tr><th>No</th><th>Nama siswa</th><th>NIS</th><th>Kelas</th><th>Pilihan</th><th>Waktu</th><th>Aksi</th></tr></thead><tbody>' + tableRows + '</tbody></table></div><div class="voter-list">' + cards + '</div>';
    if (pag) pag.innerHTML = '<button class="btn ghost sm" type="button" data-voters-page="prev"' + (current <= 1 ? ' disabled' : '') + '>Sebelumnya</button><span>' + (start + 1) + '–' + Math.min(start + VOTER_PAGE_SIZE, filtered.length) + ' dari ' + filtered.length + '</span><button class="btn ghost sm" type="button" data-voters-page="next"' + (current >= totalPages ? ' disabled' : '') + '>Berikutnya</button>';
  }
  function deleteVoteBtn(v, acaraId) {
    return '<button class="icon-btn" type="button" data-vote-action="delete" data-nis="' + esc(v.nis) + '" data-acara-id="' + esc(acaraId) + '" aria-label="Hapus suara ' + esc(v.nama || v.nis) + '" title="Hapus suara (izinkan memilih ulang)" style="color:var(--danger)">' + icon('i-trash') + '</button>';
  }
  function voterTableRow(v, index, acaraId) {
    var choice = choiceLabelFor(acaraId, v);
    return '<tr><td class="num">' + (index + 1) + '</td>' +
      '<td><div class="who"><span class="voter-avatar">' + esc(initials(v.nama)) + '</span><strong>' + esc(v.nama || '—') + '</strong></div></td>' +
      '<td class="num">' + esc(v.nis) + '</td><td>' + esc(v.kelas || '—') + '</td>' +
      '<td><span class="voter-choice pick" title="' + esc(choice) + '">' + esc(choice) + '</span></td>' +
      '<td class="small muted num">' + formatDateTime(v.waktu) + '</td>' +
      '<td><div class="voter-actions">' + deleteVoteBtn(v, acaraId) + '</div></td></tr>';
  }
  function voterCardRow(v, acaraId) {
    var choice = choiceLabelFor(acaraId, v);
    return '<div class="voter-row"><span class="voter-avatar">' + esc(initials(v.nama)) + '</span>' +
      '<div class="voter-main"><strong>' + esc(v.nama || '—') + '</strong><span>' + esc(v.nis) + ' · ' + esc(v.kelas || '—') + ' · ' + formatDateTime(v.waktu) + '</span><span class="voter-choice pick" style="display:inline-block;margin-top:5px">' + esc(choice) + '</span></div>' +
      '<div class="voter-actions">' + deleteVoteBtn(v, acaraId) + '</div></div>';
  }
  function renderRekamTab() {
    var d = state.adminData;
    var host = $('recam-results'), summary = $('recam-summary');
    if (!host || !d) return;
    var acaraId = state.recam.eventId;
    var acara = eventById(acaraId);
    if (!acara) {
      if (summary) summary.textContent = 'Belum ada acara';
      host.innerHTML = '<div class="empty-mini"><strong>Belum ada acara.</strong>Buat acara untuk mulai merekam suara.</div>';
      return;
    }
    var rows = votesEvent(acaraId);
    var q = Store.normalizeText(state.recam.query).toLowerCase();
    if (q) rows = rows.filter(function (v) { return [v.nama, v.nis, v.kelas, choiceLabelFor(acaraId, v)].join(' ').toLowerCase().indexOf(q) !== -1; });
    rows = rows.slice().sort(function (a, b) { return (parseDate(b.waktu) || 0) - (parseDate(a.waktu) || 0); });
    if (summary) summary.innerHTML = '<strong>' + fmtNum(rows.length) + '</strong> baris suara' + (q ? ' · filter “' + esc(state.recam.query) + '”' : '') + ' · satu baris = satu suara di Google Sheets';
    if (!rows.length) {
      host.innerHTML = '<div class="empty-mini"><strong>' + (q ? 'Tidak ada yang cocok.' : 'Belum ada suara.') + '</strong>' + (q ? 'Coba kata kunci lain.' : 'Setiap suara yang dikirim siswa akan langsung tercatat di sini.') + '</div>';
      return;
    }
    host.innerHTML = '<div class="voter-table-wrap"><table class="voter-table"><thead><tr><th>No</th><th>Waktu</th><th>Nama</th><th>NIS</th><th>Kelas</th><th>Pilihan</th><th>Aksi</th></tr></thead><tbody>' +
      rows.map(function (v, i) {
        var choice = choiceLabelFor(acaraId, v);
        return '<tr><td class="num">' + (i + 1) + '</td><td class="small muted num">' + formatDateTime(v.waktu) + '</td>' +
          '<td><div class="who"><span class="voter-avatar">' + esc(initials(v.nama)) + '</span><strong>' + esc(v.nama || '—') + '</strong></div></td>' +
          '<td class="num">' + esc(v.nis) + '</td><td>' + esc(v.kelas || '—') + '</td><td><span class="voter-choice pick">' + esc(choice) + '</span></td>' +
          '<td><div class="voter-actions">' + deleteVoteBtn(v, acaraId) + '</div></td></tr>';
      }).join('') + '</tbody></table></div><div class="voter-list">' +
      rows.map(function (v) {
        var choice = choiceLabelFor(acaraId, v);
        return '<div class="voter-row"><span class="voter-avatar">' + esc(initials(v.nama)) + '</span><div class="voter-main"><strong>' + esc(v.nama || '—') + '</strong><span>' + esc(v.nis) + ' · ' + esc(v.kelas || '—') + ' · ' + formatDateTime(v.waktu) + '</span><span class="voter-choice pick" style="display:inline-block;margin-top:5px">' + esc(choice) + '</span></div>' +
          '<div class="voter-actions">' + deleteVoteBtn(v, acaraId) + '</div></div>';
      }).join('') + '</div>';
  }

  /* ---------- Admin: Pilihan ---------- */
  function renderPilihanTab() {
    var d = state.adminData;
    if (!d) return;
    var select = $('pilihan-event-select');
    if (select) {
      if (!d.acara.length) { select.innerHTML = '<option value="">Belum ada acara</option>'; select.disabled = true; }
      else {
        select.disabled = false;
        select.innerHTML = d.acara.map(function (a) {
          return '<option value="' + esc(a.id) + '"' + (a.id === state.adminSubtab.pilihan ? ' selected' : '') + '>' + esc(a.nama) + ' · ' + a.status.toLowerCase() + '</option>';
        }).join('');
      }
    }
    var acaraId = state.adminSubtab.pilihan;
    var host = $('pilihan-list'); var summary = $('pilihan-summary'); var addBtn = $('pilihan-add');
    if (!host) return;
    if (!acaraId) {
      if (summary) summary.textContent = 'Pilih acara terlebih dahulu';
      if (addBtn) addBtn.disabled = true;
      host.innerHTML = '<div class="empty-mini"><strong>Belum ada acara.</strong>Buat acara terlebih dahulu di menu Acara.</div>';
      return;
    }
    if (addBtn) addBtn.disabled = false;
    var pil = pilihanEvent(acaraId);
    var st = statsEvent(acaraId);
    var countById = {};
    st.items.forEach(function (it) { countById[it.pilihan.id] = it.jumlah; });
    if (summary) summary.innerHTML = '<strong>' + fmtNum(pil.filter(function (p) { return p.aktif; }).length) + '</strong> pilihan aktif · ' + fmtNum(pil.length) + ' total · ' + fmtNum(st.total) + ' suara';
    if (!pil.length) {
      host.innerHTML = '<div class="empty-mini"><strong>Belum ada pilihan.</strong>Tambahkan pilihan aspirasi agar siswa bisa memilih.</div>';
      return;
    }
    host.innerHTML = pil.map(function (p, i) {
      var n = countById[p.id] || 0;
      var pct = st.total ? Math.round((n / st.total) * 1000) / 10 : 0;
      return '<div class="choice-admin-row' + (p.aktif ? '' : ' off') + '">' +
        '<span class="ord">' + (i + 1) + '</span>' +
        '<div class="main"><strong>' + esc(p.teks) + '</strong>' + (p.keterangan ? '<span>' + esc(p.keterangan) + '</span>' : '') + '<span class="votes">' + icon('i-vote') + fmtNum(n) + ' suara · ' + fmtPct(pct) + (p.aktif ? '' : ' · NONAKTIF') + '</span></div>' +
        '<div class="actions">' +
          '<button class="icon-btn" type="button" data-choice-action="edit" data-id="' + esc(p.id) + '" aria-label="Ubah pilihan ' + esc(p.teks) + '" title="Ubah">' + icon('i-edit') + '</button>' +
          '<button class="icon-btn" type="button" data-choice-action="delete" data-id="' + esc(p.id) + '" aria-label="Hapus pilihan ' + esc(p.teks) + '" title="Hapus" style="color:var(--danger)">' + icon('i-trash') + '</button>' +
        '</div></div>';
    }).join('');
  }

  /* ---------- Admin: Data siswa ---------- */
  var SISWA_PAGE_SIZE = 20;
  function renderSiswaTab() {
    var d = state.adminData;
    if (!d) return;
    qsa('[data-siswa-subtab]').forEach(function (b) { b.classList.toggle('active', b.dataset.siswaSubtab === state.adminSubtab.siswa); });
    qsa('[data-siswa-panel]').forEach(function (p) { p.hidden = p.dataset.siswaPanel !== state.adminSubtab.siswa; });
    var cnt = $('siswa-count'); if (cnt) cnt.textContent = String(d.siswa.length);
    var host = $('siswa-results'), summary = $('siswa-summary'), pag = $('siswa-pagination');
    if (!host) return;
    var q = Store.normalizeText(state.siswaQuery).toLowerCase();
    var rows = d.siswa.slice().sort(function (a, b) { return a.nama.localeCompare(b.nama, 'id'); });
    if (q) rows = rows.filter(function (s) { return [s.nama, s.nis, s.kelas].join(' ').toLowerCase().indexOf(q) !== -1; });
    var activeCount = d.siswa.filter(function (s) { return s.status === 'AKTIF'; }).length;
    if (summary) summary.innerHTML = '<strong>' + fmtNum(rows.length) + '</strong> siswa' + (q ? ' · filter “' + esc(state.siswaQuery) + '”' : '') + ' · ' + fmtNum(activeCount) + ' aktif';
    if (!rows.length) {
      host.innerHTML = '<div class="empty-mini"><strong>' + (q ? 'Tidak ada yang cocok.' : 'Belum ada data siswa.') + '</strong>' + (q ? 'Coba kata kunci lain.' : 'Tidak wajib diisi. Bila diisi, hanya NIS terdaftar yang bisa voting.') + '</div>';
      if (pag) pag.innerHTML = '';
      return;
    }
    var totalPages = Math.max(1, Math.ceil(rows.length / SISWA_PAGE_SIZE));
    var current = Math.min(Math.max(1, state.siswaPage), totalPages);
    state.siswaPage = current;
    var start = (current - 1) * SISWA_PAGE_SIZE;
    var slice = rows.slice(start, start + SISWA_PAGE_SIZE);
    var editBtn = function (s) { return '<button class="icon-btn" type="button" data-siswa-action="edit" data-nis="' + esc(s.nis) + '" aria-label="Ubah siswa ' + esc(s.nama) + '" title="Ubah siswa">' + icon('i-edit') + '</button>'; };
    var delBtn = function (s) { return '<button class="icon-btn" type="button" data-siswa-action="delete" data-nis="' + esc(s.nis) + '" aria-label="Hapus siswa ' + esc(s.nama) + '" title="Hapus siswa" style="color:var(--danger)">' + icon('i-trash') + '</button>'; };
    host.innerHTML = '<div class="voter-table-wrap"><table class="voter-table"><thead><tr><th>No</th><th>Nama</th><th>NIS</th><th>Kelas</th><th>Status</th><th>Aksi</th></tr></thead><tbody>' +
      slice.map(function (s, i) {
        return '<tr><td class="num">' + (start + i + 1) + '</td><td><div class="who"><span class="voter-avatar">' + esc(initials(s.nama)) + '</span><strong>' + esc(s.nama) + '</strong></div></td><td class="num">' + esc(s.nis) + '</td><td>' + esc(s.kelas || '—') + '</td>' +
          '<td><span class="tag ' + (s.status === 'AKTIF' ? 'aktif' : 'off') + '">' + esc(s.status) + '</span></td><td><div class="voter-actions">' + editBtn(s) + delBtn(s) + '</div></td></tr>';
      }).join('') + '</tbody></table></div><div class="voter-list">' +
      slice.map(function (s) {
        return '<div class="voter-row"><span class="voter-avatar">' + esc(initials(s.nama)) + '</span><div class="voter-main"><strong>' + esc(s.nama) + '</strong><span>' + esc(s.nis) + ' · ' + esc(s.kelas || '—') + ' · ' + esc(s.status) + '</span></div><div class="voter-actions">' + editBtn(s) + delBtn(s) + '</div></div>';
      }).join('') + '</div>';
    if (pag) pag.innerHTML = '<button class="btn ghost sm" type="button" data-siswa-page="prev"' + (current <= 1 ? ' disabled' : '') + '>Sebelumnya</button><span>' + (start + 1) + '–' + Math.min(start + SISWA_PAGE_SIZE, rows.length) + ' dari ' + rows.length + '</span><button class="btn ghost sm" type="button" data-siswa-page="next"' + (current >= totalPages ? ' disabled' : '') + '>Berikutnya</button>';
  }

  /* ---------- Admin: form acara / pilihan / siswa ---------- */
  function parseChoiceLines(text) {
    return String(text || '').split(/\r?\n/).map(function (s) { return Store.normalizeText(s); }).filter(Boolean);
  }
  function openAcaraForm(acara) {
    var editing = !!acara;
    var a = acara || { nama: '', deskripsi: '', status: 'Aktif', tampilPersentase: true };
    var existing = editing ? pilihanEvent(a.id) : [];
    var existingText = existing.map(function (p) { return p.teks; }).join('\n');
    modalOpen({
      title: editing ? 'Ubah acara' : 'Acara baru',
      description: editing ? 'Perubahan langsung berlaku untuk siswa.' : 'Buat acara dan isi pilihan aspirasinya sekaligus.',
      wide: true,
      content: '<form id="acara-form" novalidate><div class="form-stack">' +
        '<div class="field"><label for="acara-nama">Nama acara <span class="required">*</span></label><input class="input" id="acara-nama" type="text" maxlength="90" value="' + esc(a.nama) + '" placeholder="Contoh: Aspirasi Acara Sekolah" data-autofocus><div class="field-error" id="acara-nama-error"></div></div>' +
        '<div class="field"><label for="acara-deskripsi">Deskripsi <span class="opt">opsional</span></label><textarea class="input" id="acara-deskripsi" rows="2" maxlength="180" placeholder="Keterangan singkat acara">' + esc(a.deskripsi || '') + '</textarea></div>' +
        '<div class="form-row-2"><div class="field"><label for="acara-status">Status</label><select class="input" id="acara-status"><option value="Aktif"' + (a.status === 'Aktif' ? ' selected' : '') + '>Aktif — menerima suara</option><option value="Draf"' + (a.status === 'Draf' ? ' selected' : '') + '>Draf — belum dibuka</option><option value="Selesai"' + (a.status === 'Selesai' ? ' selected' : '') + '>Selesai — ditutup</option></select></div>' +
          '<label class="check-field" style="align-self:end"><input type="checkbox" id="acara-pct"' + (a.tampilPersentase ? ' checked' : '') + '><span><strong>Tampilkan persentase</strong><span>Hasil ditampilkan ke siswa setelah memilih.</span></span></label></div>' +
        (editing
          ? '<div class="field"><label for="acara-choices-view">Pilihan aspirasi</label><textarea class="input" id="acara-choices-view" rows="3" readonly>' + esc(existingText || 'Belum ada pilihan') + '</textarea><div class="field-help">Pilihan dikelola di menu <strong>Pilihan</strong> agar suara yang sudah masuk tidak hilang.</div></div>'
          : '<div class="field"><label for="acara-choices">Pilihan aspirasi <span class="required">*</span></label><textarea class="input" id="acara-choices" rows="4" placeholder="Satu pilihan per baris, contoh:&#10;Ketua OSIS Putra&#10;Ketua OSIS Putri"></textarea><div class="field-help">Satu pilihan per baris, minimal 1 pilihan, maksimal ' + MAX_PILIHAN + '.</div><div class="field-error" id="acara-choices-error"></div></div>') +
        '<div class="form-alert" id="modal-error" role="alert">' + icon('i-alert') + '<span id="modal-error-text">Terjadi kendala.</span></div>' +
      '</div></form>',
      actions: [
        { label: 'Batal', kind: 'ghost' },
        { label: editing ? 'Simpan perubahan' : 'Simpan acara', kind: 'dark', close: false, onClick: function (ctx) { return submitAcaraForm(editing, a, ctx); } }
      ],
      onOpen: function (rootEl) {
        var form = $('acara-form', rootEl);
        if (form) form.addEventListener('submit', function (ev) { ev.preventDefault(); submitAcaraForm(editing, a, { btn: qs('[data-modal-action="1"]', rootEl), close: modalClose }); });
      }
    });
  }
  function submitAcaraForm(editing, orig, ctx) {
    modalErrorClear();
    var namaEl = $('acara-nama'), descEl = $('acara-deskripsi'), statusEl = $('acara-status'), pctEl = $('acara-pct');
    if (!namaEl || !statusEl || !pctEl) return false;
    var nama = Store.normalizeText(namaEl.value);
    var deskripsi = descEl ? Store.normalizeText(descEl.value) : '';
    var status = statusEl.value;
    var tampil = pctEl.checked;
    var ne = $('acara-nama-error'); if (ne) ne.textContent = '';
    namaEl.setAttribute('aria-invalid', 'false');
    if (nama.length < 3) { if (ne) ne.textContent = 'Nama acara minimal 3 karakter.'; namaEl.setAttribute('aria-invalid', 'true'); namaEl.focus(); return false; }
    var choices = [];
    if (!editing) {
      var ce = $('acara-choices-error'); var ci = $('acara-choices');
      if (ce) ce.textContent = '';
      if (ci) { ci.setAttribute('aria-invalid', 'false'); choices = parseChoiceLines(ci.value); }
      if (!choices.length) { if (ce) ce.textContent = 'Isi minimal 1 pilihan aspirasi (satu per baris).'; if (ci) { ci.setAttribute('aria-invalid', 'true'); ci.focus(); } return false; }
      if (choices.length > MAX_PILIHAN) { if (ce) ce.textContent = 'Maksimal ' + MAX_PILIHAN + ' pilihan.'; if (ci) ci.focus(); return false; }
    }
    var button = ctx.btn;
    var cur = activeEvent();
    function doSave() {
      setLoading(button, true, 'Menyimpan...');
      var payload = { nama: nama, deskripsi: deskripsi, status: status, tampilPersentase: tampil };
      if (editing) payload.id = orig.id;
      return adminApi('saveAcara', payload).then(function (res) {
        if (editing) return res;
        var id = (res && res.id) || '';
        var failed = 0; var chain = Promise.resolve();
        choices.forEach(function (teks, i) {
          chain = chain.then(function () {
            return adminApi('savePilihan', { acaraId: id, teks: teks, keterangan: '', urutan: i + 1, aktif: true }).catch(function () { failed++; });
          });
        });
        return chain.then(function () {
          if (failed) toast(failed + ' pilihan gagal disimpan. Tambahkan lewat menu Pilihan.', 'error', 5200);
          return res;
        });
      }).then(function () {
        setLoading(button, false);
        modalClose();
        toast(editing ? 'Acara berhasil diperbarui.' : 'Acara berhasil dibuat.', 'success', 3200);
        return loadAdminData();
      }).catch(function (err) {
        setLoading(button, false);
        modalError(errorMessage(err, 'Acara belum bisa disimpan.'));
        return false;
      });
    }
    if (status === 'Aktif' && cur && (!editing || cur.id !== orig.id)) {
      if (ctx && typeof ctx.close === 'function') ctx.close();
      confirmDialog({
        title: 'Aktifkan acara ini?',
        description: 'Acara yang sedang aktif akan diselesaikan.',
        message: '“' + cur.nama + '” akan ditutup untuk suara baru, tetapi semua suara dan daftar pemilihnya tetap tersimpan. “' + nama + '” langsung menerima suara siswa.',
        confirmText: 'Ya, aktifkan'
      }).then(function (ok) { if (ok) doSave(); });
      return false;
    }
    return doSave();
  }
  function openPilihanForm(pilihan, acaraId) {
    var editing = !!pilihan;
    var p = pilihan || { teks: '', keterangan: '', urutan: pilihanEvent(acaraId).length + 1, aktif: true };
    modalOpen({
      title: editing ? 'Ubah pilihan' : 'Tambah pilihan',
      description: 'Pilihan tampil di layar siswa sesuai urutan.',
      content: '<form id="pilihan-form" novalidate><div class="form-stack">' +
        '<div class="field"><label for="pilihan-teks">Nama pilihan <span class="required">*</span></label><input class="input" id="pilihan-teks" type="text" maxlength="80" value="' + esc(p.teks) + '" placeholder="Contoh: Ketua OSIS Putra" data-autofocus><div class="field-error" id="pilihan-teks-error"></div></div>' +
        '<div class="field"><label for="pilihan-ket">Keterangan <span class="opt">opsional</span></label><textarea class="input" id="pilihan-ket" rows="2" maxlength="140" placeholder="Penjelasan singkat pilihan">' + esc(p.keterangan || '') + '</textarea></div>' +
        '<div class="form-row-2"><div class="field"><label for="pilihan-urutan">Urutan</label><input class="input" id="pilihan-urutan" type="number" min="1" max="99" step="1" value="' + (Number(p.urutan) || 1) + '"></div>' +
        '<label class="check-field" style="align-self:end"><input type="checkbox" id="pilihan-aktif"' + (editing ? (p.aktif ? ' checked' : '') : ' checked') + '><span><strong>Pilihan aktif</strong><span>Hilangkan centang untuk menyembunyikan dari siswa.</span></span></label></div>' +
        '<div class="form-alert" id="modal-error" role="alert">' + icon('i-alert') + '<span id="modal-error-text">Terjadi kendala.</span></div>' +
      '</div></form>',
      actions: [
        { label: 'Batal', kind: 'ghost' },
        { label: editing ? 'Simpan perubahan' : 'Tambah pilihan', kind: 'dark', close: false, onClick: function (ctx) { return submitPilihanForm(editing, p, acaraId, ctx); } }
      ],
      onOpen: function (rootEl) {
        var form = $('pilihan-form', rootEl);
        if (form) form.addEventListener('submit', function (ev) { ev.preventDefault(); submitPilihanForm(editing, p, acaraId, { btn: qs('[data-modal-action="1"]', rootEl), close: modalClose }); });
      }
    });
  }
  function submitPilihanForm(editing, p, acaraId, ctx) {
    modalErrorClear();
    var teksEl = $('pilihan-teks'); if (!teksEl) return false;
    var teks = Store.normalizeText(teksEl.value);
    var te = $('pilihan-teks-error');
    if (!teks) { if (te) te.textContent = 'Nama pilihan wajib diisi.'; teksEl.setAttribute('aria-invalid', 'true'); teksEl.focus(); return false; }
    if (te) te.textContent = '';
    var ketEl = $('pilihan-ket'), urEl = $('pilihan-urutan'), akEl = $('pilihan-aktif');
    var payload = {
      acaraId: acaraId || p.acaraId, teks: teks, keterangan: ketEl ? Store.normalizeText(ketEl.value) : '',
      urutan: Math.max(1, Number(urEl && urEl.value) || 1), aktif: akEl ? akEl.checked : true
    };
    if (editing) payload.id = p.id;
    setLoading(ctx.btn, true, 'Menyimpan...');
    return adminApi('savePilihan', payload).then(function () {
      setLoading(ctx.btn, false);
      modalClose();
      toast(editing ? 'Pilihan berhasil diperbarui.' : 'Pilihan berhasil ditambahkan.', 'success', 3000);
      return loadAdminData();
    }).catch(function (err) {
      setLoading(ctx.btn, false);
      modalError(errorMessage(err, 'Pilihan belum bisa disimpan.'));
      return false;
    });
  }
  function openSiswaForm(siswa) {
    var editing = !!siswa;
    var s = siswa || { nis: '', nama: '', kelas: '', status: 'AKTIF', keterangan: '' };
    modalOpen({
      title: editing ? 'Ubah data siswa' : 'Tambah siswa',
      description: 'Daftar siswa bersifat opsional. Bila diisi, hanya NIS terdaftar yang bisa voting.',
      content: '<form id="siswa-form" novalidate><div class="form-stack">' +
        '<div class="form-row-2"><div class="field"><label for="siswa-nis">NIS <span class="required">*</span></label><input class="input" id="siswa-nis" type="text" inputmode="numeric" maxlength="24" value="' + esc(s.nis) + '" placeholder="Minimal ' + NIS_MIN + ' digit"' + (editing ? ' readonly' : ' data-autofocus') + '><div class="field-error" id="siswa-nis-error"></div></div>' +
          '<div class="field"><label for="siswa-status">Status</label><select class="input" id="siswa-status"><option value="AKTIF"' + (s.status === 'AKTIF' ? ' selected' : '') + '>AKTIF</option><option value="NONAKTIF"' + (s.status === 'NONAKTIF' ? ' selected' : '') + '>NONAKTIF</option></select></div></div>' +
        '<div class="field"><label for="siswa-nama">Nama lengkap <span class="required">*</span></label><input class="input" id="siswa-nama" type="text" maxlength="60" value="' + esc(s.nama) + '" placeholder="Contoh: MUHAMMAD HASBY IRWAN SAH"' + (editing ? ' data-autofocus' : '') + '><div class="field-error" id="siswa-nama-error"></div></div>' +
        '<div class="field"><label for="siswa-kelas">Kelas</label><input class="input" id="siswa-kelas" type="text" maxlength="24" value="' + esc(s.kelas) + '" placeholder="Contoh: XI TKJ 1"></div>' +
        '<div class="form-alert" id="modal-error" role="alert">' + icon('i-alert') + '<span id="modal-error-text">Terjadi kendala.</span></div>' +
      '</div></form>',
      actions: [
        { label: 'Batal', kind: 'ghost' },
        { label: editing ? 'Simpan perubahan' : 'Tambah siswa', kind: 'dark', close: false, onClick: function (ctx) { return submitSiswaForm(editing, s, ctx); } }
      ],
      onOpen: function (rootEl) {
        var form = $('siswa-form', rootEl);
        if (form) form.addEventListener('submit', function (ev) { ev.preventDefault(); submitSiswaForm(editing, s, { btn: qs('[data-modal-action="1"]', rootEl), close: modalClose }); });
      }
    });
  }
  function submitSiswaForm(editing, s, ctx) {
    modalErrorClear();
    var nisEl = $('siswa-nis'), namaEl = $('siswa-nama'), kelasEl = $('siswa-kelas'), statusEl = $('siswa-status');
    if (!nisEl || !namaEl) return false;
    var nis = Store.normalizeNis(nisEl.value);
    var nama = Store.normalizeName(namaEl.value);
    var kelas = Store.normalizeUpper(kelasEl ? kelasEl.value : '');
    var ne = $('siswa-nis-error'), nme = $('siswa-nama-error');
    if (ne) ne.textContent = ''; if (nme) nme.textContent = '';
    if (!/^[0-9]+$/.test(nis) || nis.length < NIS_MIN) { if (ne) ne.textContent = 'NIS harus berupa angka, minimal ' + NIS_MIN + ' digit.'; nisEl.setAttribute('aria-invalid', 'true'); nisEl.focus(); return false; }
    if (nama.length < 2) { if (nme) nme.textContent = 'Nama siswa wajib diisi.'; namaEl.focus(); return false; }
    var payload = { nis: nis, nama: nama, kelas: kelas, status: statusEl ? statusEl.value : 'AKTIF', keterangan: s.keterangan || '', mode: editing ? 'edit' : 'add' };
    setLoading(ctx.btn, true, 'Menyimpan...');
    return adminApi('saveSiswa', payload).then(function () {
      setLoading(ctx.btn, false);
      modalClose();
      toast(editing ? 'Data siswa berhasil diperbarui.' : 'Siswa berhasil ditambahkan.', 'success', 3000);
      return loadAdminData();
    }).catch(function (err) {
      setLoading(ctx.btn, false);
      modalError(errorMessage(err, 'Data siswa belum bisa disimpan.'));
      return false;
    });
  }
  function handleDeleteVote(acaraId, nis) {
    var acara = eventById(acaraId);
    var vote = votesEvent(acaraId).filter(function (v) { return v.nis === nis; })[0];
    var nama = vote ? vote.nama : nis;
    confirmDialog({
      title: 'Hapus suara siswa ini?',
      description: 'Suara dihapus dari Google Sheets dan siswa bisa memilih ulang.',
      message: 'Suara “' + nama + '” (' + nis + ') pada acara “' + (acara ? acara.nama : '') + '” akan dihapus. Tindakan ini tidak bisa dibatalkan.',
      confirmText: 'Ya, hapus suara',
      icon: 'i-trash',
      tone: 'danger'
    }).then(function (ok) {
      if (!ok) return;
      return adminApi('deleteVote', { nis: nis, acaraId: acaraId }).then(function () {
        toast('Suara ' + nama + ' dihapus. Siswa bisa memilih ulang.', 'success', 4200);
        return loadAdminData();
      }).catch(function (err) { toast(errorMessage(err, 'Suara belum bisa dihapus.'), 'error'); });
    });
  }

  /**
   * Hapus seluruh data suara siswa (semua acara).
   * Konfirmasi ganda: dialog + mengetik HAPUS, supaya tidak terhapus karena salah klik.
   */
  function handleDeleteAllVotes() {
    var d = state.adminData;
    var total = d ? d.voting.length : 0;
    if (!total) { toast('Belum ada data suara untuk dihapus.', 'success', 3600); return; }
    var acaraCount = new Set(d.voting.map(function (v) { return v.acaraId; })).size;
    modalOpen({
      title: 'Hapus seluruh data suara?',
      description: 'Semua suara siswa di semua acara akan dihapus permanen dari Google Sheets.',
      content: '<div class="modal-icon danger">' + icon('i-alert') + '</div>' +
        '<p class="small muted" style="line-height:1.65">Ada <strong>' + fmtNum(total) + ' suara</strong> dari <strong>' + fmtNum(acaraCount) + ' acara</strong> yang akan dihapus. Hasil voting kembali ke 0 dan semua siswa bisa memilih ulang. Data siswa, acara, dan pilihan <strong>tidak</strong> ikut terhapus.</p>' +
        '<div class="danger-note">Tindakan ini tidak bisa dibatalkan. Unduh rekap terlebih dahulu bila masih diperlukan.</div>' +
        '<div class="field" style="margin-top:16px"><label for="delete-all-confirm">Ketik <strong>HAPUS</strong> untuk melanjutkan</label><input class="input" id="delete-all-confirm" type="text" autocomplete="off" spellcheck="false" autocapitalize="characters" placeholder="HAPUS"></div>' +
        '<div class="form-alert" id="modal-error" role="alert" style="margin-top:12px"><svg aria-hidden="true"><use href="#i-alert"></use></svg><span id="modal-error-text"></span></div>',
      actions: [
        { label: 'Batal', kind: 'ghost' },
        {
          label: 'Hapus semua suara',
          kind: 'danger',
          close: false,
          onClick: function (ctx) {
            var input = $('delete-all-confirm');
            if (String(input ? input.value : '').trim().toUpperCase() !== 'HAPUS') {
              modalError('Ketik HAPUS untuk mengonfirmasi.');
              if (input) { try { input.focus({ preventScroll: true }); } catch (e) {} }
              return false;
            }
            setLoading(ctx.btn, true, 'Menghapus...');
            return adminApi('deleteAllVotes', {}).then(function (res) {
              var dihapus = res && typeof res.dihapus === 'number' ? res.dihapus : total;
              state.voters.page = 1;
              ctx.close();
              toast(dihapus ? ('Seluruh ' + fmtNum(dihapus) + ' suara berhasil dihapus. Siswa bisa memilih ulang.') : 'Tidak ada suara yang dihapus.', 'success', 4600);
              return loadAdminData();
            }).catch(function (err) {
              setLoading(ctx.btn, false);
              if (err && err.code === 'UNAUTHORIZED') { ctx.close(); return; }
              modalError(errorMessage(err, 'Data suara belum bisa dihapus.'));
            });
          }
        }
      ],
      onOpen: function (rootEl) {
        var input = $('delete-all-confirm', rootEl);
        if (input) {
          input.addEventListener('keydown', function (ev) {
            if (ev.key === 'Enter') {
              ev.preventDefault();
              var btn = qs('#modal-root [data-modal-action="1"]');
              if (btn) btn.click();
            }
          });
          setTimeout(function () { try { input.focus({ preventScroll: true }); } catch (e) {} }, 80);
        }
      }
    });
  }

  /* ---------- Admin: aksi acara ---------- */
  function handleEventAction(kind, id) {
    var a = eventById(id);
    if (!a) return;
    if (kind === 'voters') { setAdminTab('voters', { eventId: id }); return; }
    if (kind === 'choices') { setAdminTab('pilihan', { eventId: id }); return; }
    if (kind === 'edit') { openAcaraForm(a); return; }
    if (kind === 'activate') {
      var cur = activeEvent();
      confirmDialog({
        title: 'Aktifkan acara ini?',
        description: 'Acara akan menerima suara siswa. Satu NIS tetap hanya bisa memberi satu suara.',
        message: '“' + a.nama + '” akan dibuka.' + (cur && cur.id !== a.id ? ' Acara yang sedang aktif, “' + cur.nama + '”, akan diselesaikan.' : ''),
        confirmText: 'Ya, aktifkan'
      }).then(function (ok) {
        if (!ok) return;
        return adminApi('setActiveAcara', { id: id }).then(function () { toast('Acara sekarang aktif dan menerima suara.', 'success'); return loadAdminData(); }).catch(function (err) { toast(errorMessage(err, 'Acara belum bisa diaktifkan.'), 'error'); });
      });
      return;
    }
    if (kind === 'close') {
      var isCurrent = activeEvent() && activeEvent().id === id;
      confirmDialog({
        title: 'Selesaikan acara ini?',
        description: 'Siswa tidak bisa lagi mengirim suara baru setelah acara selesai.',
        message: '“' + a.nama + '” akan dipindahkan ke daftar Selesai. Semua suara dan daftar pemilih tetap aman dan bisa diunduh.',
        note: isCurrent ? 'Tidak akan ada acara aktif setelah ini sampai kamu mengaktifkan acara lain.' : '',
        confirmText: 'Ya, selesaikan',
        icon: 'i-archive',
        tone: 'danger'
      }).then(function (ok) {
        if (!ok) return;
        return adminApi('saveAcara', { id: a.id, nama: a.nama, deskripsi: a.deskripsi, status: 'Selesai', tampilPersentase: a.tampilPersentase }).then(function () {
          toast('Acara selesai dan diarsipkan.', 'success'); return loadAdminData();
        }).catch(function (err) { toast(errorMessage(err, 'Acara belum bisa diselesaikan.'), 'error'); });
      });
      return;
    }
    if (kind === 'delete') {
      var st = statsEvent(id);
      var isActive = activeEvent() && activeEvent().id === id;
      if (st.total > 0) {
        modalOpen({
          title: 'Acara tidak bisa dihapus',
          content: '<div class="modal-icon danger" style="margin-bottom:14px">' + icon('i-alert') + '</div><p class="small muted" style="line-height:1.65">Acara “' + esc(a.nama) + '” sudah memiliki <strong>' + fmtNum(st.total) + ' suara</strong>. Suara adalah data resmi, jadi acara tidak dapat dihapus. Kamu bisa menyelesaikannya, atau menghapus suara satu per satu di menu Pemilih / Rekam suara bila perlu.</p>',
          actions: [{ label: 'Mengerti', kind: 'dark' }]
        });
        return;
      }
      confirmDialog({
        title: 'Hapus acara?',
        description: 'Acara beserta pilihannya akan dihapus permanen dari Google Sheets.',
        message: 'Acara “' + a.nama + '” belum memiliki suara. ' + (isActive ? 'Acara ini sedang aktif, jadi siswa tidak bisa memilih sampai kamu mengaktifkan acara lain.' : ''),
        confirmText: 'Ya, hapus acara',
        icon: 'i-trash',
        tone: 'danger'
      }).then(function (ok) {
        if (!ok) return;
        return adminApi('deleteAcara', { id: a.id }).then(function () { toast('Acara berhasil dihapus.', 'success'); return loadAdminData(); }).catch(function (err) { toast(errorMessage(err, 'Acara belum bisa dihapus.'), 'error'); });
      });
      return;
    }
  }
  function handleChoiceAction(kind, id) {
    var d = state.adminData; if (!d) return;
    var p = d.pilihan.filter(function (x) { return x.id === id; })[0];
    if (!p) return;
    if (kind === 'edit') { openPilihanForm(p, p.acaraId); return; }
    if (kind === 'delete') {
      var used = votesEvent(p.acaraId).some(function (v) { return v.pilihanId === id; });
      if (used) {
        modalOpen({
          title: 'Pilihan sudah memiliki suara',
          content: '<div class="modal-icon danger" style="margin-bottom:14px">' + icon('i-alert') + '</div><p class="small muted" style="line-height:1.65">Pilihan “' + esc(p.teks) + '” sudah dipakai siswa. Pilihan tidak bisa dihapus agar suara tetap terhitung. Kamu bisa menonaktifkannya lewat tombol Ubah.</p>',
          actions: [
            { label: 'Mengerti', kind: 'ghost' },
            { label: 'Ubah pilihan', kind: 'dark', onClick: function () { setTimeout(function () { openPilihanForm(p, p.acaraId); }, 40); } }
          ]
        });
        return;
      }
      confirmDialog({
        title: 'Hapus pilihan ini?',
        description: 'Pilihan yang dihapus tidak bisa dikembalikan.',
        message: '“' + p.teks + '” akan dihapus dari acara ini.',
        confirmText: 'Ya, hapus pilihan', icon: 'i-trash', tone: 'danger'
      }).then(function (ok) {
        if (!ok) return;
        return adminApi('deletePilihan', { id: id }).then(function () { toast('Pilihan berhasil dihapus.', 'success'); return loadAdminData(); }).catch(function (err) { toast(errorMessage(err, 'Pilihan belum bisa dihapus.'), 'error'); });
      });
    }
  }
  function handleSiswaAction(kind, nis) {
    var d = state.adminData; if (!d) return;
    var s = d.siswa.filter(function (x) { return x.nis === nis; })[0];
    if (!s) return;
    if (kind === 'edit') { openSiswaForm(s); return; }
    if (kind === 'delete') {
      confirmDialog({
        title: 'Hapus data siswa?',
        description: 'Data siswa dihapus dari sheet Data Siswa. Suara yang sudah masuk tetap tersimpan.',
        message: 'Hapus “' + s.nama + '” (' + s.nis + ')?',
        confirmText: 'Ya, hapus siswa', icon: 'i-trash', tone: 'danger'
      }).then(function (ok) {
        if (!ok) return;
        return adminApi('deleteSiswa', { nis: nis }).then(function () { toast('Data siswa dihapus.', 'success'); return loadAdminData(); }).catch(function (err) { toast(errorMessage(err, 'Siswa belum bisa dihapus.'), 'error'); });
      });
    }
  }

  /* ---------- Admin: impor / ekspor ---------- */
  function parseCsv(text) {
    var rows = []; var row = []; var cur = ''; var inQ = false;
    var s = String(text || '').replace(/^\uFEFF/, '');
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (inQ) {
        if (ch === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
        else cur += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === ',' || ch === ';' || ch === '\t') { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && s[i + 1] === '\n') i++;
        row.push(cur); cur = '';
        if (row.some(function (c) { return String(c).trim() !== ''; })) rows.push(row);
        row = [];
      } else cur += ch;
    }
    row.push(cur);
    if (row.some(function (c) { return String(c).trim() !== ''; })) rows.push(row);
    return rows;
  }
  function rowsToSiswa(matrix) {
    if (!matrix || !matrix.length) return { rows: [], invalid: 0 };
    var first = matrix[0].map(function (c) { return String(c || '').trim().toLowerCase(); });
    var hasHeader = first.indexOf('nis') !== -1 && (first.indexOf('nama') !== -1 || first.indexOf('name') !== -1);
    var idxNis = first.indexOf('nis') !== -1 ? first.indexOf('nis') : 0;
    var idxNama = first.indexOf('nama') !== -1 ? first.indexOf('nama') : (first.indexOf('name') !== -1 ? first.indexOf('name') : 1);
    var idxKelas = first.indexOf('kelas') !== -1 ? first.indexOf('kelas') : 2;
    var rows = []; var invalid = 0;
    for (var i = hasHeader ? 1 : 0; i < matrix.length; i++) {
      var r = matrix[i];
      var nis = Store.normalizeNis(r[idxNis]);
      var nama = Store.normalizeName(r[idxNama]);
      var kelas = Store.normalizeUpper(r[idxKelas]);
      if (!/^[0-9]+$/.test(nis) || nis.length < NIS_MIN) { invalid++; continue; }
      if (!nama) { invalid++; continue; }
      rows.push({ nis: nis, nama: nama, kelas: kelas });
    }
    return { rows: rows, invalid: invalid };
  }
  function renderImportPreview(prefix) {
    var prev = $('siswa-import-preview');
    if (!prev) return;
    if (!importState.text) { prev.innerHTML = ''; return; }
    prev.innerHTML = (prefix || 'Terbaca:') + ' <strong>' + importState.rows.length + '</strong> baris valid' + (importState.invalid ? ' · <strong>' + importState.invalid + '</strong> baris tidak valid (dilewati)' : '');
  }
  function previewImport(pasteValue) {
    var text = typeof pasteValue === 'string' ? pasteValue : ($('siswa-paste') ? $('siswa-paste').value : '');
    var parsed = rowsToSiswa(parseCsv(text));
    importState = { rows: parsed.rows, invalid: parsed.invalid, text: String(text || '').trim() };
    renderImportPreview('Terbaca:');
  }
  function onImportFile(ev) {
    var input = ev.target;
    var file = input.files && input.files[0];
    if (!file) return;
    var name = String(file.name || '').toLowerCase();
    var paste = $('siswa-paste');
    if (/\.(csv|txt)$/.test(name)) {
      var reader = new FileReader();
      reader.onload = function () {
        var text = String(reader.result || '').replace(/\r\n?/g, '\n');
        if (paste) paste.value = text;
        previewImport(text);
        toast('File CSV terbaca: ' + file.name, 'success', 2600);
      };
      reader.onerror = function () { toast('File gagal dibaca. Coba lagi.', 'error'); };
      reader.readAsText(file);
      return;
    }
    if (!window.XLSX) { toast('Pustaka Excel belum termuat. Gunakan file CSV atau tempel datanya.', 'error'); return; }
    var reader2 = new FileReader();
    reader2.onload = function () {
      try {
        var wb = window.XLSX.read(new Uint8Array(reader2.result), { type: 'array' });
        var ws = wb.Sheets[wb.SheetNames[0]];
        var matrix = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
        var parsed = rowsToSiswa(matrix);
        var text = parsed.rows.map(function (r) { return r.nis + ', ' + r.nama + ', ' + r.kelas; }).join('\n');
        if (paste) paste.value = text;
        importState = { rows: parsed.rows, invalid: parsed.invalid, text: text };
        renderImportPreview('File Excel terbaca:');
        toast('File Excel terbaca: ' + file.name, 'success', 2600);
      } catch (err) { toast('File Excel gagal dibaca. Pastikan format .xlsx/.xls benar.', 'error'); }
    };
    reader2.onerror = function () { toast('File gagal dibaca. Coba lagi.', 'error'); };
    reader2.readAsArrayBuffer(file);
  }
  function submitImport(button) {
    var pasteValue = $('siswa-paste') ? $('siswa-paste').value : '';
    if (pasteValue.trim()) previewImport(pasteValue);
    var rows = importState.rows || [];
    if (!rows.length) { toast('Tidak ada baris valid untuk diimpor.', 'error'); return; }
    setLoading(button, true, 'Mengimpor...');
    adminApi('importSiswa', { rows: rows }).then(function (res) {
      setLoading(button, false);
      var msg = 'Impor selesai: ' + (res.baru || 0) + ' baru, ' + (res.update || 0) + ' diperbarui' + (res.invalid ? ', ' + res.invalid + ' tidak valid' : '') + '.';
      toast(msg, 'success', 4600);
      var paste = $('siswa-paste'); if (paste) paste.value = '';
      var prev = $('siswa-import-preview'); if (prev) prev.innerHTML = '';
      var file = $('siswa-file'); if (file) file.value = '';
      importState = { rows: [], invalid: 0, text: '' };
      state.adminSubtab.siswa = 'daftar';
      return loadAdminData();
    }).catch(function (err) {
      setLoading(button, false);
      toast(errorMessage(err, 'Impor gagal. Coba lagi.'), 'error', 5200);
    });
  }
  function buildVotingAoa(filterEventId) {
    var d = state.adminData;
    var votes = d.voting.filter(function (v) { return !filterEventId || v.acaraId === filterEventId; });
    votes.sort(function (a, b) { return (parseDate(b.waktu) || 0) - (parseDate(a.waktu) || 0); });
    var rows = [['Waktu', 'ID Acara', 'Nama Acara', 'NIS', 'Nama Pemilih', 'Kelas', 'Pilihan', 'ID Pilihan']];
    votes.forEach(function (v) {
      var a = eventById(v.acaraId);
      rows.push([formatDateTime(v.waktu), v.acaraId, v.acaraNama || (a ? a.nama : ''), v.nis, v.nama, v.kelas, choiceLabelFor(v.acaraId, v), v.pilihanId]);
    });
    return rows;
  }
  function buildSiswaAoa() {
    var d = state.adminData;
    var rows = [['No', 'NIS', 'Nama', 'Kelas']];
    d.siswa.slice().sort(function (a, b) { return a.nama.localeCompare(b.nama, 'id'); }).forEach(function (s, i) { rows.push([i + 1, s.nis, s.nama, s.kelas]); });
    return rows;
  }
  function stamp() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + '_' + pad2(d.getHours()) + pad2(d.getMinutes());
  }
  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 12000);
  }
  function downloadCsv(rows, filename) {
    var body = rows.map(function (row) {
      return row.map(function (cell) {
        var v = cell == null ? '' : String(cell);
        return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
      }).join(',');
    }).join('\r\n');
    downloadBlob(new Blob(['\uFEFF' + body], { type: 'text/csv;charset=utf-8' }), filename);
  }
  function workbookBlob(sheets) {
    if (!window.XLSX) return null;
    var wb = window.XLSX.utils.book_new();
    sheets.forEach(function (sh) {
      var ws = window.XLSX.utils.aoa_to_sheet(sh.rows);
      var first = sh.rows[0] || [];
      ws['!cols'] = first.map(function (_, i) { return { wch: i === sh.textCol ? 36 : 18 }; });
      window.XLSX.utils.book_append_sheet(wb, ws, sh.name);
    });
    var out = window.XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    return new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  function exportLogRead() {
    try { return JSON.parse(localStorage.getItem('wv_exports_v1') || '[]') || []; } catch (e) { return []; }
  }
  function exportLogAdd(scope, votes) {
    try {
      var list = exportLogRead();
      list.unshift({ at: new Date().toISOString(), scope: scope, votes: Number(votes) || 0 });
      localStorage.setItem('wv_exports_v1', JSON.stringify(list.slice(0, 8)));
    } catch (e) {}
    renderExportLog();
  }
  function renderExportLog() {
    var host = $('export-log'); if (!host) return;
    var entries = exportLogRead();
    if (!entries.length) { host.innerHTML = '<div class="small muted">Belum ada ekspor dari perangkat ini.</div>'; return; }
    host.innerHTML = entries.slice(0, 4).map(function (e) {
      return '<div class="log-row"><span>' + formatDateTime(e.at) + ' · ' + esc(e.scope || 'Semua data') + '</span><strong>' + fmtNum(e.votes) + ' suara</strong></div>';
    }).join('');
  }
  function exportVoting(acaraId, csvOnly) {
    var d = state.adminData; if (!d) return;
    var a = acaraId ? eventById(acaraId) : null;
    var name = 'Rekap-Voting-' + (a ? (a.nama.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'Acara') : 'Semua-Acara') + '-' + stamp();
    var rows = buildVotingAoa(acaraId || null);
    if (csvOnly || !window.XLSX) {
      downloadCsv(rows, name + '.csv');
      exportLogAdd((a ? 'CSV acara: ' + a.nama : 'CSV voting semua acara'), rows.length - 1);
      toast('File CSV sedang diunduh.', 'success', 3000);
      return;
    }
    var sheets = [{ name: 'Rekap Voting', rows: rows, textCol: 2 }];
    if (acaraId && a) {
      var st = statsEvent(acaraId);
      var rekap = [['No', 'Pilihan', 'Jumlah Suara', 'Persentase']];
      st.items.forEach(function (it, i) { rekap.push([i + 1, it.pilihan.teks, it.jumlah, fmtCount(it.persen) + '%']); });
      rekap.push(['', 'TOTAL', st.total, '100%']);
      sheets.push({ name: 'Rekap Pilihan', rows: rekap, textCol: 1 });
    } else {
      var rekapAll = [['Acara', 'Pilihan', 'Jumlah Suara', 'Persentase']];
      d.acara.forEach(function (ac) {
        var s2 = statsEvent(ac.id);
        s2.items.forEach(function (it) { rekapAll.push([ac.nama, it.pilihan.teks, it.jumlah, fmtCount(it.persen) + '%']); });
        rekapAll.push([ac.nama, 'TOTAL', s2.total, s2.total ? '100%' : '0%']);
      });
      sheets.push({ name: 'Rekap Pilihan', rows: rekapAll, textCol: 0 });
    }
    var blob = workbookBlob(sheets);
    if (blob) { downloadBlob(blob, name + '.xlsx'); exportLogAdd((a ? 'Excel acara: ' + a.nama : 'Excel voting semua acara'), rows.length - 1); toast('File Excel sedang diunduh.', 'success', 3000); }
  }
  function exportSiswa(csvOnly) {
    var d = state.adminData; if (!d) return;
    if (!d.siswa.length) { toast('Belum ada data siswa untuk diekspor.', 'error'); return; }
    var rows = buildSiswaAoa();
    if (csvOnly) { downloadCsv(rows, 'Data-Siswa-Wirasaba-' + stamp() + '.csv'); exportLogAdd('CSV data siswa', 0); toast('File CSV data siswa sedang diunduh.', 'success', 3000); return; }
    var blob = workbookBlob([{ name: 'Data Siswa', rows: rows, textCol: 2 }]);
    if (blob) { downloadBlob(blob, 'Data-Siswa-Wirasaba-' + stamp() + '.xlsx'); exportLogAdd('Excel data siswa', 0); toast('File Excel data siswa sedang diunduh.', 'success', 3000); }
    else downloadCsv(rows, 'Data-Siswa-Wirasaba-' + stamp() + '.csv');
  }
  function downloadTemplateSiswa() {
    var data = [['NIS', 'Nama', 'Kelas'], ['242501234', 'MUHAMMAD HASBY IRWAN SAH', 'XI TKJ 1'], ['242501235', 'SITI AMINAH', 'XI TKJ 1']];
    if (window.XLSX) {
      var blob = workbookBlob([{ name: 'Data Siswa', rows: data, textCol: 1 }]);
      if (blob) { downloadBlob(blob, 'Template-Data-Siswa.xlsx'); toast('Template Excel sedang diunduh.', 'success', 2600); return; }
    }
    downloadCsv(data, 'Template-Data-Siswa.csv');
  }
  function copyText(text, okMsg) {
    function fallback() {
      var area = document.createElement('textarea');
      area.value = text; area.style.position = 'fixed'; area.style.opacity = '0';
      document.body.appendChild(area); area.select();
      try { document.execCommand('copy'); toast(okMsg || 'Disalin.', 'success', 2400); } catch (e) { toast('Link: ' + text, 'success', 7000); }
      area.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(okMsg || 'Disalin.', 'success', 2400); }).catch(fallback);
    } else fallback();
  }
  function openGuide() {
    var sheet = cfg.SHEET_URL || SHEET_DEFAULT;
    modalOpen({
      title: 'Cara kerja data voting',
      description: 'Kenapa suara siswa otomatis masuk Google Sheets.',
      wide: true,
      content: '<div class="guide-steps">' +
        '<div class="guide-step"><span class="n">1</span><div><strong>Siswa mengisi form</strong>Siswa memasukkan NIS, nama, kelas, lalu memilih satu aspirasi. Semua dicek dulu (NIS minimal ' + NIS_MIN + ' digit, belum pernah memilih di acara yang sama).</div></div>' +
        '<div class="guide-step"><span class="n">2</span><div><strong>Web mengirim ke Apps Script</strong>Data dikirim ke URL Web App (<code>/exec</code>) milikmu. Apps Script menulis satu baris baru di sheet <strong>Voting</strong> pada spreadsheet sekolah.</div></div>' +
        '<div class="guide-step"><span class="n">3</span><div><strong>Tampil di panel admin &amp; Sheets</strong>Panel admin membaca spreadsheet yang sama, jadi semua siswa yang mengisi form langsung tampil di menu Pemilih dan Rekam suara. Hasil bisa diunduh sebagai Excel/CSV kapan saja.</div></div>' +
      '</div>' +
      '<div class="guide-note"><strong>Belum terhubung?</strong> Buka menu <em>Pengaturan</em> → tempel URL <code>/exec</code> → <em>Tes koneksi</em> → <em>Simpan URL</em>. Tanpa URL, aplikasi berjalan dalam mode lokal (data hanya di perangkat ini).</div>' +
      '<div class="divider"></div><p class="tiny muted">Sheet <strong>Voting</strong> = log suara mentah · <strong>Data Siswa</strong> = daftar siswa (opsional) · <strong>Acara</strong> &amp; <strong>Pilihan</strong> = pengaturan acara · <strong>Admin</strong> = akun &amp; hash kata sandi · <strong>Statistik</strong> = catatan aplikasi.</p>',
      actions: [
        { label: 'Tutup', kind: 'ghost' },
        { label: 'Buka Spreadsheet', kind: 'soft', href: sheet, external: true },
        { label: 'Unduh Excel', kind: 'dark', onClick: function () { exportVoting(null, false); } }
      ]
    });
  }

  /* ---------- Admin: Pengaturan ---------- */
  function renderSettings() {
    var input = $('settings-api');
    if (input && !input.dataset.touched) input.value = Store.getApiUrl() || '';
    var dot = $('settings-status-dot'); var text = $('settings-status-text');
    if (dot && text) {
      var url = Store.getApiUrl();
      if (state.settingsStatus === 'ok') { dot.className = 'dot ok'; text.innerHTML = 'Terhubung: <strong>' + esc(url) + '</strong>'; }
      else if (state.settingsStatus === 'err') { dot.className = 'dot err'; text.textContent = state.settingsMsg || 'Koneksi gagal.'; }
      else if (!url) { dot.className = 'dot'; text.textContent = 'Belum terhubung — mode lokal. Isi URL Apps Script di atas.'; }
      else { dot.className = 'dot ok'; text.innerHTML = 'Aktif: <strong>' + esc(url) + '</strong>'; }
    }
    var mode = $('settings-mode');
    if (mode) mode.textContent = Store.isOnline() ? 'Google Sheets (online)' : 'Lokal (belum ada URL Apps Script)';
    var sh = $('export-sheet-status');
    if (sh) sh.textContent = Store.isOnline() ? 'Data langsung di Google Sheets' : 'Mode lokal — belum terhubung ke Sheets';
  }
  function testApiFromInput() {
    var input = $('settings-api'); var errEl = $('settings-api-error');
    var url = input ? input.value.trim() : '';
    if (errEl) errEl.textContent = '';
    if (!url) { if (errEl) errEl.textContent = 'Isi URL Apps Script terlebih dahulu.'; return; }
    Store.testBackend(url).then(function () {
      state.settingsStatus = 'ok'; state.settingsMsg = '';
      renderSettings();
      toast('Koneksi ke Apps Script berhasil.', 'success', 3000);
    }).catch(function (err) {
      state.settingsStatus = 'err'; state.settingsMsg = errorMessage(err, 'Koneksi gagal.');
      renderSettings();
      if (errEl) errEl.textContent = errorMessage(err, 'Koneksi gagal.');
      toast(errorMessage(err, 'Koneksi gagal.'), 'error', 4600);
    });
  }
  function saveApiFromInput() {
    var input = $('settings-api'); var errEl = $('settings-api-error');
    var url = input ? input.value.trim() : '';
    if (errEl) errEl.textContent = '';
    if (!url) {
      Store.setApiUrl('');
      state.settingsStatus = ''; state.settingsMsg = '';
      if (input) input.dataset.touched = '';
      renderSettings();
      toast('URL dikosongkan. Aplikasi kembali ke mode lokal.', 'success', 3200);
      loadAdminData();
      return;
    }
    if (!/^https?:\/\/[^\s]+$/i.test(url)) { if (errEl) errEl.textContent = 'URL harus diawali https://'; return; }
    Store.testBackend(url).then(function () {
      Store.setApiUrl(url);
      state.settingsStatus = 'ok'; state.settingsMsg = '';
      if (input) input.dataset.touched = '';
      renderSettings();
      toast('URL Apps Script tersimpan. Memuat ulang data...', 'success', 3000);
      return loadAdminData();
    }).catch(function (err) {
      state.settingsStatus = 'err'; state.settingsMsg = errorMessage(err, 'URL belum bisa dipakai.');
      renderSettings();
      if (errEl) errEl.textContent = errorMessage(err, 'URL belum bisa dipakai.');
      toast(errorMessage(err, 'URL belum bisa dipakai.'), 'error', 4600);
    });
  }
  function onSubmitChangePassword(ev) {
    ev.preventDefault();
    var roleEl = $('pwd-role'), input = $('pwd-new'), errEl = $('pwd-error'), btn = $('pwd-submit');
    if (!roleEl || !input) return;
    var role = roleEl.value; var baru = input.value;
    if (errEl) errEl.textContent = '';
    if (baru.length < 4) { if (errEl) errEl.textContent = 'Kata sandi minimal 4 karakter.'; input.focus(); return; }
    setLoading(btn, true, 'Menyimpan...');
    adminApi('changePassword', { peran: role, baru: baru }).then(function () {
      setLoading(btn, false);
      input.value = '';
      toast('Kata sandi ' + (role === 'admin' ? 'admin' : 'siswa') + ' berhasil diperbarui. Gunakan kata sandi baru saat login.', 'success', 4200);
    }).catch(function (err) {
      setLoading(btn, false);
      if (errEl) errEl.textContent = errorMessage(err, 'Kata sandi belum bisa diubah.');
    });
  }

  /* ---------- Admin: tab, polling, logout ---------- */
  var TAB_ALIASES = { dashboard: 'overview', acara: 'events', voting: 'rekam', pemilih: 'voters', pengaturan: 'settings' };
  function setAdminTab(tab, options) {
    var o = options || {};
    var t = TAB_ALIASES[tab] || tab || 'overview';
    if (ADMIN_TABS.indexOf(t) === -1) t = 'overview';
    if (t === 'pilihan' && o.eventId) state.adminSubtab.pilihan = o.eventId;
    if (t === 'siswa' && o.sub) state.adminSubtab.siswa = o.sub;
    if (t === 'voters' && o.eventId) {
      state.voters.eventId = o.eventId; state.voters.query = ''; state.voters.page = 1;
      var vs = $('voters-search'); if (vs) vs.value = '';
    }
    if (t === 'rekam' && o.eventId) { state.recam.eventId = o.eventId; state.recam.query = ''; var rs = $('recam-search'); if (rs) rs.value = ''; }
    state.adminTab = t;
    setHash('#/admin' + (t !== 'overview' ? '/' + t : ''));
    renderAdminShell();
    if (state.adminData) {
      if (t === 'pilihan') renderPilihanTab();
      if (t === 'siswa') renderSiswaTab();
      if (t === 'rekam') renderRekamTab();
      if (t === 'voters') { renderVotersTab(); renderVotersResults(); }
      if (t === 'settings') renderSettings();
      if (t === 'overview') renderOverview();
    }
    if (t === 'events' && !o.noFocus) {
      setTimeout(function () {
        var input = $('new-event-name');
        var ae = document.activeElement;
        var typing = ae && /INPUT|TEXTAREA|SELECT/.test(ae.tagName) && ae !== input;
        if (input && !qs('#modal-root.open') && !typing) { try { input.focus({ preventScroll: true }); } catch (e) {} }
      }, 160);
    }
    if (o.scroll !== false) { try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); } }
  }
  function resetModalState() {
    modalClose();
    var po = $('progress-overlay'); if (po) { po.classList.remove('open'); po.innerHTML = ''; po.setAttribute('aria-hidden', 'true'); }
    document.body.classList.remove('no-scroll');
  }
  function enterAdmin() {
    setHash('#/admin' + (state.adminTab && state.adminTab !== 'overview' ? '/' + state.adminTab : ''));
    resetModalState();
    mountAdminShell();
    showScreen('admin');
    renderAdminShell();
    loadAdminData(false);
    startPolling();
  }
  function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }
  function startPolling() {
    stopPolling();
    pollTimer = setInterval(function () {
      if (document.hidden || state.screen !== 'admin' || state.refreshing) return;
      if (qs('#modal-root.open') || qs('.progress-overlay.open')) return;
      var ae = document.activeElement;
      if (ae && /INPUT|TEXTAREA|SELECT/.test(ae.tagName) && ae !== document.body) return;
      loadAdminData(false);
    }, 15000);
  }
  function resetAdminSelections() {
    state.voters = { eventId: '', query: '', page: 1 };
    state.recam = { eventId: '', query: '' };
    state.adminSubtab = { pilihan: '', siswa: 'daftar' };
    state.siswaQuery = ''; state.siswaPage = 1;
    state.eventFilter = 'all';
    state.settingsStatus = ''; state.settingsMsg = '';
  }
  function openLogoutAdmin() {
    confirmDialog({
      title: 'Keluar dari panel admin?',
      description: 'Sesi admin di perangkat ini akan diakhiri.',
      message: 'Data tetap tersimpan di Google Sheets. Kamu perlu memasukkan kata sandi lagi untuk masuk.',
      confirmText: 'Keluar',
      cancelText: 'Tetap di sini',
      icon: 'i-logout',
      tone: 'danger'
    }).then(function (ok) {
      if (!ok) return;
      stopPolling();
      state.adminData = null; state.adminError = ''; state.adminTab = 'overview'; resetAdminSelections();
      var s = getSession();
      var token = s ? s.token : '';
      Store.clearSession();
      if (token && Store.isOnline()) { Store.adminApi('adminLogout', token, {}).catch(function () {}); }
      resetLoginForm();
      setHash('#/');
      showScreen('login');
      toast('Kamu sudah keluar dari panel admin.', 'success');
    });
  }

  /* ============================================================
   *  EVENT BINDING
   * ============================================================ */
  function userRetry() {
    refreshPublic(true).then(function () { startUser(); });
  }
  function handleDocClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var el;
    if ((el = t.closest('.toast')) && !el.classList.contains('leaving')) { el.classList.add('leaving'); setTimeout(function () { if (el.parentNode) el.remove(); }, 260); return; }
    if ((el = t.closest('[data-voters-page]'))) {
      if (el.disabled) return;
      state.voters.page += el.dataset.votersPage === 'prev' ? -1 : 1;
      renderVotersResults();
      return;
    }
    if ((el = t.closest('[data-siswa-page]'))) {
      if (el.disabled) return;
      state.siswaPage += el.dataset.siswaPage === 'prev' ? -1 : 1;
      renderSiswaTab();
      return;
    }
    if ((el = t.closest('[data-event-filter]'))) { state.eventFilter = el.dataset.eventFilter; renderOverview(); return; }
    if ((el = t.closest('[data-vote-action="delete"]'))) { handleDeleteVote(el.dataset.acaraId, el.dataset.nis); return; }
    if (t.closest('[data-vote-action="delete-all"]')) { handleDeleteAllVotes(); return; }
    if ((el = t.closest('[data-siswa-action]'))) { handleSiswaAction(el.dataset.siswaAction, el.dataset.nis); return; }
    if ((el = t.closest('[data-choice-action]'))) { handleChoiceAction(el.dataset.choiceAction, el.dataset.id); return; }
    if ((el = t.closest('[data-event-action]'))) { handleEventAction(el.dataset.eventAction, el.dataset.eventId); return; }
    if ((el = t.closest('[data-siswa-subtab]'))) { state.adminSubtab.siswa = el.dataset.siswaSubtab; renderSiswaTab(); return; }
    if (t.closest('[data-admin-refresh]')) { loadAdminData(true); return; }
    if ((el = t.closest('[data-admin-tab]'))) {
      e.preventDefault();
      if (el.id === 'admin-brand') { setAdminTab('overview'); return; }
      if (el.closest('.admin-bottom-nav') && ['pilihan', 'siswa', 'rekam'].indexOf(state.adminTab) !== -1) return; // sudah di halaman itu
      setAdminTab(el.dataset.adminTab, { eventId: el.dataset.eventId || '' });
      return;
    }
    if (t.closest('#toggle-password')) { setPasswordVisible($('login-password').type === 'password'); return; }
    if (t.closest('#forgot-password')) { e.preventDefault(); openHelp(); return; }
    if (t.closest('#login-mode-pill')) {
      if (!Store.isOnline()) toast('Google Sheets belum terhubung. Masuk sebagai admin untuk mengatur URL Apps Script di menu Pengaturan.', 'success', 4200);
      else { refreshPublic(false); toast('Memeriksa ulang koneksi...', 'success', 1800); }
      return;
    }
    if (t.closest('#login-install') || t.closest('#user-install') || t.closest('#settings-install')) { doInstall(); return; }
    if (t.closest('#settings-guide-install')) { openInstallGuide(); return; }
    if (t.closest('#user-logout') || t.closest('#result-logout') || t.closest('#result-logout-2')) { logoutUser(true); return; }
    if (t.closest('#verify-edit')) {
      if (state.vote && state.vote.teks) { toast('Identitas tidak bisa diubah setelah suara tercatat.', 'error'); return; }
      showUserStep('identity');
      var nisInput = $('student-nis'); if (nisInput) { try { nisInput.focus(); } catch (er) {} }
      return;
    }
    if (t.closest('#refresh-results')) { refreshResults(t.closest('#refresh-results')); return; }
    if (t.closest('#empty-retry')) { userRetry(); return; }
    if (t.closest('#admin-top-logout') || t.closest('#admin-side-logout')) { openLogoutAdmin(); return; }
    if (t.closest('#pilihan-add')) {
      if (!state.adminSubtab.pilihan) { toast('Buat acara terlebih dahulu.', 'error'); return; }
      openPilihanForm(null, state.adminSubtab.pilihan); return;
    }
    if (t.closest('#siswa-add')) { openSiswaForm(null); return; }
    if (t.closest('#siswa-export')) { exportSiswa(false); return; }
    if (t.closest('#siswa-template')) { downloadTemplateSiswa(); return; }
    if (t.closest('#siswa-import-run')) { submitImport(t.closest('#siswa-import-run')); return; }
    if (t.closest('#siswa-import-clear')) {
      var paste = $('siswa-paste'); if (paste) paste.value = '';
      var prev = $('siswa-import-preview'); if (prev) prev.innerHTML = '';
      var file = $('siswa-file'); if (file) file.value = '';
      importState = { rows: [], invalid: 0, text: '' };
      return;
    }
    if (t.closest('#voters-refresh') || t.closest('#recam-refresh')) { loadAdminData(true); return; }
    if (t.closest('#voters-export')) {
      if (!state.voters.eventId) { toast('Belum ada acara untuk diekspor.', 'error'); return; }
      exportVoting(state.voters.eventId, false); return;
    }
    if (t.closest('#recam-export')) {
      if (!state.recam.eventId) { toast('Belum ada acara untuk diekspor.', 'error'); return; }
      exportVoting(state.recam.eventId, false); return;
    }
    if (t.closest('#export-xlsx')) { exportVoting(null, false); return; }
    if (t.closest('#export-csv')) { exportVoting(null, true); return; }
    if (t.closest('#export-siswa-xlsx')) { exportSiswa(false); return; }
    if (t.closest('#export-siswa-csv')) { exportSiswa(true); return; }
    if (t.closest('#copy-sheet-url')) { copyText(cfg.SHEET_URL || SHEET_DEFAULT, 'Link spreadsheet disalin.'); return; }
    if (t.closest('#open-script-guide')) { openGuide(); return; }
    if (t.closest('#settings-test')) { testApiFromInput(); return; }
    if (t.closest('#settings-save')) { saveApiFromInput(); return; }
    if (t.closest('#settings-copy')) {
      var link = Store.apiUrlForShare();
      if (!link) { toast('Belum ada URL Apps Script untuk dibagikan. Isi dan simpan URL dulu.', 'error', 4000); return; }
      copyText(link, 'Link berbagi (dengan URL Apps Script) disalin.');
      return;
    }
    if (t.closest('#pwd-toggle')) {
      var pw = $('pwd-new'); var btn = t.closest('#pwd-toggle');
      if (!pw || !btn) return;
      var show = pw.type === 'password';
      pw.type = show ? 'text' : 'password';
      var use = btn.querySelector('use'); if (use) use.setAttribute('href', show ? '#i-eye-off' : '#i-eye');
      return;
    }
  }
  function handleDocChange(e) {
    var t = e.target;
    if (!t) return;
    if (t.id === 'voters-event-select') {
      state.voters.eventId = t.value; state.voters.query = ''; state.voters.page = 1;
      var vs = $('voters-search'); if (vs) vs.value = '';
      renderVotersResults();
      return;
    }
    if (t.id === 'recam-event-select') { state.recam.eventId = t.value; renderRekamTab(); return; }
    if (t.id === 'pilihan-event-select') { state.adminSubtab.pilihan = t.value; renderPilihanTab(); return; }
    if (t.id === 'siswa-file') { onImportFile(e); return; }
    if (t.name === 'choice' && t.closest('#choice-grid')) { state.userSelected = t.value; markChoice(); return; }
  }
  function handleDocInput(e) {
    var t = e.target;
    if (!t || !t.id) return;
    if (t.id === 'voters-search') { state.voters.query = t.value; state.voters.page = 1; renderVotersResults(); return; }
    if (t.id === 'recam-search') { state.recam.query = t.value; renderRekamTab(); return; }
    if (t.id === 'siswa-search') { state.siswaQuery = t.value; state.siswaPage = 1; renderSiswaTab(); return; }
    if (t.id === 'siswa-paste') { previewImport(t.value); return; }
    if (t.id === 'settings-api') { t.dataset.touched = '1'; var er = $('settings-api-error'); if (er) er.textContent = ''; return; }
    if (t.id === 'pwd-new') { var pe = $('pwd-error'); if (pe) pe.textContent = ''; return; }
    if (t.id === 'new-event-name') {
      var ne = $('create-name-error'); if (ne) ne.textContent = '';
      t.setAttribute('aria-invalid', 'false');
      var box = $('create-error'); if (box) box.classList.remove('show');
      return;
    }
    if (t.id === 'new-event-choices') { var ce = $('create-choices-error'); if (ce) ce.textContent = ''; t.setAttribute('aria-invalid', 'false'); return; }
    if (t.id === 'student-nis' || t.id === 'student-name' || t.id === 'student-class') {
      var map = { 'student-nis': 'nis-error', 'student-name': 'name-error', 'student-class': 'class-error' };
      var errEl = $(map[t.id]); if (errEl) errEl.textContent = '';
      t.setAttribute('aria-invalid', 'false');
      return;
    }
    if (t.id === 'login-password') { clearLoginError(); return; }
  }
  function handleDocFocusin(e) {
    var t = e.target;
    if (t && t.id === 'student-nis' && t.value) { try { t.setSelectionRange(t.value.length, t.value.length); } catch (er) {} }
  }
  function handleDocKeydown(e) {
    var t = e.target;
    if (t && t.id === 'new-event-name' && e.key === 'Enter') {
      e.preventDefault();
      var nc = $('new-event-choices'); if (nc) { try { nc.focus(); } catch (er) {} }
    }
  }
  function handleDocSubmit(e) {
    var form = e.target;
    if (!form || !form.id) return;
    switch (form.id) {
      case 'login-form': handleLogin(e); break;
      case 'identity-form': onIdentitySubmit(e); break;
      case 'vote-form': onVoteSubmit(e); break;
      case 'admin-create-form': handleCreateEvent(e); break;
      case 'pwd-form': onSubmitChangePassword(e); break;
      default: break;
    }
  }
  function handleCreateEvent(e) {
    e.preventDefault();
    var nameInput = $('new-event-name'), noteInput = $('new-event-note'), choicesInput = $('new-event-choices');
    var liveEl = $('new-event-live'), pctEl = $('new-event-pct');
    var nameError = $('create-name-error'), choicesError = $('create-choices-error'), box = $('create-error'), boxText = $('create-error-text');
    if (!nameInput || !choicesInput || !liveEl || !pctEl) return;
    if (nameError) nameError.textContent = ''; if (choicesError) choicesError.textContent = ''; if (box) box.classList.remove('show');
    nameInput.setAttribute('aria-invalid', 'false'); choicesInput.setAttribute('aria-invalid', 'false');
    var name = Store.normalizeText(nameInput.value);
    if (name.length < 3) { if (nameError) nameError.textContent = 'Nama acara minimal 3 karakter.'; nameInput.setAttribute('aria-invalid', 'true'); nameInput.focus(); return; }
    var seen = {};
    var choices = parseChoiceLines(choicesInput.value).filter(function (c) {
      var k = c.toLowerCase();
      if (seen[k]) return false;
      seen[k] = true; return true;
    });
    if (!choices.length) { if (choicesError) choicesError.textContent = 'Isi minimal 1 pilihan aspirasi (satu per baris).'; choicesInput.setAttribute('aria-invalid', 'true'); choicesInput.focus(); return; }
    if (choices.length > MAX_PILIHAN) { if (choicesError) choicesError.textContent = 'Maksimal ' + MAX_PILIHAN + ' pilihan.'; choicesInput.focus(); return; }
    var live = liveEl.checked; var pct = pctEl.checked;
    var button = $('admin-create-submit');
    var cur = activeEvent();
    function doCreate() {
      setLoading(button, true, 'Membuat acara...');
      adminApi('saveAcara', { nama: name, deskripsi: Store.normalizeText(noteInput ? noteInput.value : ''), status: live ? 'Aktif' : 'Draf', tampilPersentase: pct }).then(function (res) {
        var id = (res && res.id) || '';
        var failed = 0; var chain = Promise.resolve();
        choices.forEach(function (teks, i) {
          chain = chain.then(function () {
            return adminApi('savePilihan', { acaraId: id, teks: teks, keterangan: '', urutan: i + 1, aktif: true }).catch(function () { failed++; });
          });
        });
        return chain.then(function () {
          setLoading(button, false);
          nameInput.value = ''; if (noteInput) noteInput.value = ''; choicesInput.value = '';
          liveEl.checked = true; pctEl.checked = true;
          if (failed) toast(failed + ' pilihan gagal disimpan. Tambahkan lewat menu Pilihan.', 'error', 5200);
          else toast(live ? 'Acara baru dibuat dan langsung aktif.' : 'Acara baru disimpan sebagai Draf.', 'success', 3600);
          state.adminSubtab.pilihan = id;
          return loadAdminData();
        });
      }).catch(function (err) {
        setLoading(button, false);
        if (box && boxText) { boxText.textContent = errorMessage(err, 'Acara belum bisa dibuat.'); box.classList.add('show'); }
        toast(errorMessage(err, 'Acara belum bisa dibuat.'), 'error');
      });
    }
    if (live && cur) {
      confirmDialog({
        title: 'Aktifkan acara baru?',
        description: 'Acara yang sedang aktif akan diselesaikan.',
        message: '“' + cur.nama + '” akan ditutup untuk suara baru, tetapi semua suara dan daftar pemilihnya tetap tersimpan. “' + name + '” langsung menerima suara siswa.',
        confirmText: 'Ya, buat & aktifkan',
        cancelText: 'Periksa lagi'
      }).then(function (ok) { if (ok) doCreate(); });
    } else doCreate();
  }
  function bindGlobal() {
    document.addEventListener('click', handleDocClick);
    document.addEventListener('change', handleDocChange);
    document.addEventListener('input', handleDocInput);
    document.addEventListener('focusin', handleDocFocusin);
    document.addEventListener('keydown', handleDocKeydown);
    document.addEventListener('submit', handleDocSubmit);
    var sb = $('scroll-top');
    if (sb) sb.addEventListener('click', function () { try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); } });
    window.addEventListener('scroll', function () {
      if (sb) sb.classList.toggle('show', window.scrollY > 520 && state.screen !== 'admin' && state.screen !== 'login');
    }, { passive: true });
    window.addEventListener('hashchange', applyHash);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && state.screen === 'admin' && isAdmin() && Date.now() - lastAutoRefresh > 15000 && !state.refreshing) loadAdminData(false);
    });
  }
  function applyHash() {
    var route = parseHash();
    if (route.admin) {
      if (isAdmin()) {
        if (route.adminTab) {
          var t = TAB_ALIASES[route.adminTab] || route.adminTab;
          if (ADMIN_TABS.indexOf(t) !== -1) state.adminTab = t;
        } else state.adminTab = 'overview';
        showScreen('admin', { noFocus: true });
        renderAdminShell();
      } else {
        setHash('#/');
        showScreen('login', { noFocus: true });
      }
    } else if (isAdmin()) {
      state.adminTab = 'overview';
      showScreen('admin', { noFocus: true });
      renderAdminShell();
    } else if (getSession()) {
      showScreen('user', { noFocus: true });
    } else {
      setHash('#/');
      showScreen('login', { noFocus: true });
    }
  }

  /* ---------- Boot ---------- */
  function boot() {
    bindGlobal();
    setupPWA();
    var s = getSession();
    if (!s) {
      resetLoginForm();
      setHash('#/');
      showScreen('login', { noFocus: true });
    } else if (s.role === 'admin') {
      var route = parseHash();
      if (route.admin && route.adminTab) {
        var t = TAB_ALIASES[route.adminTab] || route.adminTab;
        if (ADMIN_TABS.indexOf(t) !== -1) state.adminTab = t;
      }
      enterAdmin();
    } else {
      enterUser();
    }
    refreshPublic(true).then(function () {
      updateLoginMeta();
      if (state.screen === 'user' && state.userEvent === null && state.publicData && state.publicData.adaAcara) startUser();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.App = window.App || {};
  window.App.Ui = { toast: toast, modalOpen: modalOpen, modalClose: modalClose, confirm: confirmDialog };
  window.App.Session = { role: function () { var s = getSession(); return s ? s.role : null; }, get: getSession };
})();
