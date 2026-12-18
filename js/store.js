/* ============================================================
 *  STORE — Penyimpanan lokal & komunikasi ke Apps Script
 *  - Mode online : data tersimpan di Google Sheets melalui Apps Script
 *  - Mode lokal  : cadangan (offline/demo) bila APPS_SCRIPT_URL kosong
 * ============================================================ */
(function () {
  'use strict';

  var K = {
    votings: 'wv_votings',
    choices: 'wv_choices',
    active: 'wv_active_event',
    students: 'wv_students',
    session: 'wv_session',
    adminPassword: 'wv_admin_pw',
    userPassword: 'wv_user_pw',
    apiUrl: 'wv_api_url',
    users: 'wv_users'
  };

  var cfg = window.APP_CONFIG || {};
  var listeners = [];
  var memoryApiUrl = '';
  var loginAffinity = {};

  function read(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage penuh */ }
  }
  function remove(key) {
    try { localStorage.removeItem(key); } catch (e) { /* abaikan */ }
  }
  function emit() { listeners.forEach(function (fn) { try { fn(); } catch (e) {} }); }

  function uid(prefix) {
    return (prefix || 'ID') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  }
  function nowISO() { return new Date().toISOString(); }
  function normalizeText(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function normalizeName(s) { return normalizeText(s).toUpperCase(); }
  function normalizeUpper(s) { return normalizeText(s).toUpperCase(); }
  function normalizeNis(s) { return String(s == null ? '' : s).replace(/\D/g, ''); }

  function cleanUrl(u) {
    u = String(u == null ? '' : u).trim();
    if (!/^https?:\/\/[^\s]+$/i.test(u)) return '';
    return u;
  }

  function getBakedUrl() { return cleanUrl(cfg.APPS_SCRIPT_URL); }

  /**
   * URL backend efektif:
   * 1) parameter ?api=... (disimpan agar mudah dibagikan) 2) localStorage 3) config.js
   */
  function getApiUrl() {
    try {
      var m = String(location.search || '').match(/[?&]api=([^&]+)/);
      if (m) {
        var decoded = cleanUrl(decodeURIComponent(m[1]));
        if (decoded) {
          try { localStorage.setItem(K.apiUrl, decoded); } catch (e) {}
          memoryApiUrl = decoded;
        }
      }
    } catch (e) { /* abaikan */ }
    if (memoryApiUrl) return memoryApiUrl;
    return cleanUrl(read(K.apiUrl, '')) || getBakedUrl();
  }

  function setApiUrl(url) {
    var clean = cleanUrl(url);
    memoryApiUrl = clean;
    try {
      if (clean) localStorage.setItem(K.apiUrl, clean); else localStorage.removeItem(K.apiUrl);
    } catch (e) { /* abaikan */ }
  }

  function isOnline() {
    return !!getApiUrl();
  }

  function apiUrlForShare() {
    var current = getApiUrl();
    if (!current) return '';
    var base = location.href.split('#')[0].split('?')[0];
    return base + '?api=' + encodeURIComponent(current) + '#/';
  }

  /** Uji koneksi ke URL Apps Script tanpa mengubah konfigurasi. */
  function testBackend(url) {
    var clean = cleanUrl(url);
    if (!clean) return Promise.reject({ code: 'INVALID_URL', message: 'URL harus diawali https://' });
    return fetch(clean, {
      method: 'POST', body: JSON.stringify({ action: 'bootstrap', data: {} }), redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }
    }).catch(function () {
      var ne = new Error('Tidak dapat terhubung ke URL tersebut. Periksa koneksi internet dan pastikan URL /exec benar.');
      ne.code = 'NETWORK';
      throw ne;
    }).then(function (res) {
      if (!res.ok) throw { code: 'HTTP_' + res.status, message: 'Server membalas status ' + res.status + '.' };
      return res.text();
    }).then(function (text) {
      var json;
      try { json = JSON.parse(text); } catch (e) { throw { code: 'BAD_RESPONSE', message: 'Respons bukan JSON. Pastikan Deployment memakai akses "Anyone".' }; }
      if (!json || json.ok !== true) throw { code: 'BAD_RESPONSE', message: (json && json.message) || 'Backend menolak permintaan.' };
      return json.data;
    });
  }

  function clientId() {
    var id = read('wv_client_id', '');
    if (!id) { id = uid('CLI'); write('wv_client_id', id); }
    return id;
  }

  /* ---------------- Mode lokal (cadangan) ---------------- */
  function ensureLocal() {
    if (!read(K.votings, null)) {
      var idAcara = uid('ACR');
      write(K.votings, [{
        id: idAcara,
        nama: cfg.DEMO_EVENT || 'Aspirasi Acara Sekolah',
        deskripsi: 'Pilih pilihan aspirasi terbaik Anda. Satu siswa hanya dapat memilih satu kali.',
        status: 'Aktif',
        tampilPersentase: true,
        dibuat: nowISO(), diperbarui: nowISO()
      }]);
      var names = ['Ketua OSIS Putra', 'Ketua OSIS Putri', 'Wakil Ketua OSIS', 'Sekretaris', 'Bendahara'];
      write(K.choices, names.map(function (t, i) {
        return { id: uid('PIL'), acaraId: idAcara, urutan: i + 1, teks: t, keterangan: '', aktif: true };
      }));
      write(K.active, idAcara);
    }
    if (!read(K.votings + '_all', null)) write(K.votings + '_all', []);
    if (!read(K.students, null)) write(K.students, []);
  }

  function localData() {
    ensureLocal();
    return {
      acara: read(K.votings, []),
      pilihan: read(K.choices, []),
      voting: read(K.votings + '_all', []),
      siswa: read(K.students, [])
    };
  }

  function localPublic() {
    var d = localData();
    var aktif = d.acara.filter(function (a) { return String(a.status).toLowerCase() === 'aktif'; })[0] || null;
    if (!aktif) return { adaAcara: false, acara: null, pilihan: [], totalSuara: 0, persentase: [], acaraList: d.acara };
    var pilihan = d.pilihan.filter(function (p) { return p.acaraId === aktif.id && p.aktif !== false && String(p.aktif) !== 'Tidak'; })
      .sort(function (a, b) { return a.urutan - b.urutan; });
    var votes = d.voting.filter(function (v) { return v.acaraId === aktif.id; });
    var hitung = {};
    votes.forEach(function (v) { hitung[v.pilihanId] = (hitung[v.pilihanId] || 0) + 1; });
    var total = votes.length;
    var persentase = pilihan.map(function (p) {
      var n = hitung[p.id] || 0;
      return { id: p.id, teks: p.teks, jumlah: n, persen: total ? Math.round((n / total) * 1000) / 10 : 0 };
    }).sort(function (a, b) { return b.jumlah - a.jumlah; });
    var tampil = aktif.tampilPersentase !== false;
    return { adaAcara: true, acara: aktif, pilihan: pilihan, totalSuara: total, persentase: tampil ? persentase : [], acaraList: d.acara };
  }

  /* ---------------- Komunikasi Apps Script ---------------- */
  function api(action, data) {
    var url = getApiUrl();
    if (!url) return Promise.reject({ code: 'NO_BACKEND', message: 'Backend belum diatur.' });
    var payload = JSON.stringify({ action: action, data: data || {} });
    // text/plain menghindari preflight CORS yang tidak didukung Apps Script
    return fetch(url, { method: 'POST', body: payload, redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' } })
      .catch(function () {
        var ne = new Error('Tidak dapat terhubung ke server. Periksa koneksi internet lalu coba lagi.');
        ne.code = 'NETWORK';
        throw ne;
      })
      .then(function (res) {
        if (!res.ok) throw { code: 'HTTP_' + res.status, message: 'Server tidak dapat dihubungi (' + res.status + ').' };
        return res.text();
      })
      .then(function (text) {
        var json;
        try { json = JSON.parse(text); } catch (e) {
          throw { code: 'BAD_RESPONSE', message: 'Respons server tidak valid. Pastikan URL Web App benar.' };
        }
        if (!json || json.ok !== true) {
          var err = new Error((json && json.message) || 'Permintaan gagal.');
          err.code = (json && json.code) || 'ERROR';
          err.data = json && json.data;
          throw err;
        }
        return json.data;
      });
  }

  function apiBootstrap() {
    if (!isOnline()) return Promise.resolve(localPublic());
    return api('bootstrap', {}).then(function (data) {
      if (data && data.adaAcara && data.acara) {
        if (!data.acara.dibuat && data.acara.createdAt) data.acara.dibuat = data.acara.createdAt;
        if (!data.acara.tampilPersentase && data.acara.tampilPersentase !== false) data.acara.tampilPersentase = true;
      }
      return data;
    });
  }

  function apiLogin(role, password) {
    if (!isOnline()) return localLogin(role, password);
    return api('login', { role: role, password: password, clientId: clientId() }).then(function (res) {
      if (res && res.token && !res.expiresAt) res.expiresAt = Date.now() + 8 * 3600 * 1000;
      return res;
    });
  }

  /**
   * Login satu pintu (tanpa pilihan peran):
   * password admin -> peran admin + token; password siswa -> peran siswa.
   * Urutan percobaan mengikuti peran terakhir yang berhasil agar hemat permintaan
   * dan hitungan percobaan salah tidak terpakai dua kali.
   */
  function loginAffinityKey() { return 'wv_login_role'; }

  function apiLoginUnified(password) {
    if (!isOnline()) {
      return localLogin('user', password).then(function (r) { return r; }).catch(function (err1) {
        if (err1 && err1.code === 'WRONG_PASSWORD') {
          return localLogin('admin', password).catch(function (err2) {
            var e = new Error('Password salah.');
            e.code = 'WRONG_PASSWORD';
            throw e;
          });
        }
        throw err1;
      });
    }
    var preferred = read(loginAffinityKey(), '') || loginAffinity.last || '';
    var order = preferred === 'admin' ? ['admin', 'user'] : ['user', 'admin'];
    function attempt(i, lockErr) {
      if (i >= order.length) {
        throw lockErr || (function () { var e = new Error('Password salah.'); e.code = 'WRONG_PASSWORD'; return e; })();
      }
      return apiLogin(order[i], password).then(function (res) {
        var role = (res && res.role) || order[i];
        loginAffinity.last = role;
        write(loginAffinityKey(), role);
        res.role = role;
        if (role === 'admin' && !res.token) res.token = 'local-admin-token';
        return res;
      }).catch(function (err) {
        if (err && err.code === 'WRONG_PASSWORD') return attempt(i + 1, lockErr);
        // Bila peran pertama terkunci, tetap coba peran lain (bisa jadi password admin/siswa)
        if (err && err.code === 'LOCKED') return attempt(i + 1, lockErr || err);
        throw err;
      });
    }
    return attempt(0, null);
  }

  /* ---------------- Login lokal (cadangan) ---------------- */
  function localLogin(role, password) {
    var defAdmin = read(K.adminPassword, cfg.DEFAULT_ADMIN_PASSWORD || '2627oska');
    var defUser = read(K.userPassword, cfg.DEFAULT_USER_PASSWORD || '123456');
    var expected = role === 'admin' ? defAdmin : defUser;
    return new Promise(function (resolve, reject) {
      setTimeout(function () {
        if (String(password) === String(expected)) {
          resolve({ role: role, token: role === 'admin' ? 'local-admin-token' : null, message: 'Login berhasil.' });
        } else {
          var e = new Error('Password salah.');
          e.code = 'WRONG_PASSWORD';
          reject(e);
        }
      }, 60);
    });
  }

  /* ---------------- Voting ---------------- */
  function apiVote(payload) {
    if (!isOnline()) return localVote(payload);
    return api('vote', payload);
  }

  function localVote(p) {
    return new Promise(function (resolve, reject) {
      var d = localData();
      var acara = d.acara.filter(function (a) { return a.id === p.acaraId; })[0];
      if (!acara || String(acara.status).toLowerCase() !== 'aktif') {
        var e1 = new Error('Voting untuk acara ini sudah ditutup.'); e1.code = 'ACARA_CLOSED'; return reject(e1);
      }
      var pilihan = d.pilihan.filter(function (x) { return x.id === p.pilihanId && x.acaraId === p.acaraId; })[0];
      if (!pilihan) { var e2 = new Error('Pilihan tidak ditemukan pada acara ini.'); e2.code = 'PILIHAN_NOT_FOUND'; return reject(e2); }
      var nis = normalizeNis(p.nis);
      var nama = normalizeName(p.nama);
      var kelas = normalizeUpper(p.kelas);
      if (d.siswa.length > 0) {
        var siswa = d.siswa.filter(function (s) { return String(s.nis) === nis; })[0];
        if (!siswa) { var e3 = new Error('NIS tidak terdaftar dalam data siswa sekolah. Periksa kembali atau hubungi admin.'); e3.code = 'NIS_NOT_REGISTERED'; return reject(e3); }
        if (String(siswa.status || 'AKTIF').toLowerCase() !== 'aktif') { var e4 = new Error('Data Anda tidak aktif. Hubungi admin.'); e4.code = 'SISWA_NONAKTIF'; return reject(e4); }
        if (normalizeText(siswa.nama)) nama = normalizeName(siswa.nama);
        if (normalizeText(siswa.kelas)) kelas = normalizeUpper(siswa.kelas);
      }
      var sudah = d.voting.some(function (v) { return v.acaraId === p.acaraId && String(v.nis) === nis; });
      if (sudah) { var e5 = new Error('NIS ini sudah melakukan voting pada acara ini.'); e5.code = 'ALREADY_VOTED'; return reject(e5); }
      var waktu = nowISO();
      d.voting.push({
        id: uid('VOT'), waktu: waktu, acaraId: p.acaraId, namaAcara: acara.nama,
        nis: nis, nama: nama, kelas: kelas, pilihan: pilihan.teks, pilihanId: p.pilihanId
      });
      write(K.votings + '_all', d.voting);
      setTimeout(function () { resolve({ message: 'Voting berhasil disimpan!', waktu: waktu, voting: localPublic() }); }, 120);
    });
  }

  /* ---------------- Data untuk admin ---------------- */
  function adminData(token) {
    if (!isOnline()) {
      var d = localData();
      return Promise.resolve({
        acara: d.acara, pilihan: d.pilihan, voting: d.voting, siswa: d.siswa,
        public: localPublic(), adminContact: cfg.ADMIN_CONTACT, namaSekolah: cfg.SCHOOL_NAME, waktuServer: nowISO()
      });
    }
    return api('adminData', { token: token });
  }

  /* ---------------- CRUD yang bekerja di online & lokal ---------------- */
  function localAdminCall(action, data) {
    var d = localData();
    var p = data || {};
    var waktu = nowISO();
    switch (action) {
      case 'saveAcara': {
        var nama = normalizeText(p.nama);
        if (nama.length < 3) return Promise.reject({ code: 'INVALID_NAMA', message: 'Nama acara minimal 3 karakter.' });
        var id = normalizeText(p.id);
        if (id) {
          var found = d.acara.filter(function (a) { return a.id === id; })[0];
          if (!found) return Promise.reject({ code: 'NOT_FOUND', message: 'Acara tidak ditemukan.' });
          found.nama = nama;
          found.deskripsi = normalizeText(p.deskripsi || '');
          found.status = normalizeText(p.status || 'Aktif');
          found.tampilPersentase = p.tampilPersentase !== false;
          found.diperbarui = waktu;
          if (found.status.toLowerCase() === 'aktif') {
            d.acara.forEach(function (a) { if (a.id !== id && a.status.toLowerCase() === 'aktif') { a.status = 'Selesai'; a.diperbarui = waktu; } });
          }
        } else {
          var status = normalizeText(p.status || 'Draf');
          if (status.toLowerCase() === 'aktif') d.acara.forEach(function (a) { if (a.status.toLowerCase() === 'aktif') a.status = 'Selesai'; });
          id = uid('ACR');
          d.acara.push({ id: id, nama: nama, deskripsi: normalizeText(p.deskripsi || ''), status: status, tampilPersentase: p.tampilPersentase !== false, dibuat: waktu, diperbarui: waktu });
        }
        if (id === normalizeText(p.id) && String(p.status || '').toLowerCase() === 'aktif') write(K.active, id);
        write(K.votings, d.acara);
        return Promise.resolve({ id: id, message: 'Acara berhasil disimpan.' });
      }
      case 'setActiveAcara': {
        var idAktif = normalizeText(p.id);
        var ada = d.acara.some(function (a) { return a.id === idAktif; });
        if (!ada) return Promise.reject({ code: 'NOT_FOUND', message: 'Acara tidak ditemukan.' });
        d.acara.forEach(function (a) {
          if (a.id === idAktif) { if (a.status !== 'Aktif') { a.status = 'Aktif'; a.diperbarui = waktu; } }
          else if (a.status.toLowerCase() === 'aktif') a.status = 'Selesai';
        });
        write(K.votings, d.acara);
        write(K.active, idAktif);
        return Promise.resolve({ message: 'Acara aktif berhasil diperbarui.' });
      }
      case 'deleteAcara': {
        var idDel = normalizeText(p.id);
        if (d.voting.some(function (v) { return v.acaraId === idDel; })) return Promise.reject({ code: 'HAS_VOTES', message: 'Acara yang sudah memiliki suara tidak dapat dihapus.' });
        write(K.votings, d.acara.filter(function (a) { return a.id !== idDel; }));
        write(K.choices, d.pilihan.filter(function (x) { return x.acaraId !== idDel; }));
        return Promise.resolve({ message: 'Acara berhasil dihapus.' });
      }
      case 'savePilihan': {
        var teks = normalizeText(p.teks);
        if (teks.length < 1) return Promise.reject({ code: 'INVALID_TEKS', message: 'Nama pilihan wajib diisi.' });
        var idP = normalizeText(p.id);
        if (idP) {
          var fp = d.pilihan.filter(function (x) { return x.id === idP; })[0];
          if (!fp) return Promise.reject({ code: 'NOT_FOUND', message: 'Pilihan tidak ditemukan.' });
          fp.acaraId = normalizeText(p.acaraId) || fp.acaraId;
          fp.teks = teks;
          fp.keterangan = normalizeText(p.keterangan || '');
          fp.urutan = Number(p.urutan) || 0;
          fp.aktif = p.aktif !== false && p.aktif !== 'Tidak' && p.aktif !== 'tidak';
        } else {
          idP = uid('PIL');
          d.pilihan.push({ id: idP, acaraId: normalizeText(p.acaraId), urutan: Number(p.urutan) || 0, teks: teks, keterangan: normalizeText(p.keterangan || ''), aktif: true });
        }
        write(K.choices, d.pilihan);
        return Promise.resolve({ id: idP, message: 'Pilihan berhasil disimpan.' });
      }
      case 'deletePilihan': {
        var idPD = normalizeText(p.id);
        if (d.voting.some(function (v) { return v.pilihanId === idPD; })) return Promise.reject({ code: 'HAS_VOTES', message: 'Pilihan yang sudah memiliki suara tidak dapat dihapus. Nonaktifkan saja.' });
        write(K.choices, d.pilihan.filter(function (x) { return x.id !== idPD; }));
        return Promise.resolve({ message: 'Pilihan berhasil dihapus.' });
      }
      case 'saveSiswa': {
        var nis = normalizeNis(p.nis);
        if (!/^[0-9]{1,30}$/.test(nis) || nis.length < (cfg.NIS_MIN_LENGTH || 9)) return Promise.reject({ code: 'INVALID_NIS', message: 'NIS harus berupa angka, minimal ' + (cfg.NIS_MIN_LENGTH || 9) + ' digit.' });
        var namaS = normalizeName(p.nama);
        if (namaS.length < 2) return Promise.reject({ code: 'INVALID_NAMA', message: 'Nama siswa wajib diisi.' });
        var idx = -1;
        d.siswa.forEach(function (s, i) { if (String(s.nis) === nis) idx = i; });
        if (idx >= 0) {
          if (p.mode === 'add') return Promise.reject({ code: 'DUPLICATE_NIS', message: 'NIS sudah terdaftar. Gunakan tombol Edit untuk mengubah data.' });
          d.siswa[idx] = { nis: nis, nama: namaS, kelas: normalizeUpper(p.kelas), status: normalizeText(p.status || 'AKTIF').toUpperCase(), keterangan: normalizeText(p.keterangan || '') };
        } else {
          d.siswa.push({ nis: nis, nama: namaS, kelas: normalizeUpper(p.kelas), status: normalizeText(p.status || 'AKTIF').toUpperCase(), keterangan: normalizeText(p.keterangan || '') });
        }
        write(K.students, d.siswa);
        return Promise.resolve({ message: 'Data siswa berhasil disimpan.' });
      }
      case 'deleteSiswa': {
        var nisD = normalizeText(p.nis);
        write(K.students, d.siswa.filter(function (s) { return String(s.nis) !== nisD; }));
        return Promise.resolve({ message: 'Data siswa dihapus.' });
      }
      case 'importSiswa': {
        var rows = p.rows || [];
        if (!rows.length) return Promise.reject({ code: 'EMPTY', message: 'Tidak ada data untuk diimpor.' });
        var map = {};
        d.siswa.forEach(function (s, i) { map[String(s.nis).trim()] = i; });
        var baru = 0, update = 0, invalid = 0;
        rows.forEach(function (r) {
          var nisI = normalizeNis(r.nis || r.NIS || '');
          var namaI = normalizeName(r.nama || r.Nama || '');
          var kelasI = normalizeUpper(r.kelas || r.Kelas || '');
          if (!/^[0-9]+$/.test(nisI) || nisI.length < (cfg.NIS_MIN_LENGTH || 9) || !namaI) { invalid++; return; }
          if (map[nisI] === -1) return;
          if (map[nisI] !== undefined) {
            d.siswa[map[nisI]] = { nis: nisI, nama: namaI, kelas: kelasI, status: 'AKTIF', keterangan: '' };
            update++;
          } else {
            d.siswa.push({ nis: nisI, nama: namaI, kelas: kelasI, status: 'AKTIF', keterangan: '' });
            map[nisI] = -1;
            baru++;
          }
        });
        write(K.students, d.siswa);
        return Promise.resolve({ baru: baru, update: update, invalid: invalid, message: 'Import selesai: ' + baru + ' baru, ' + update + ' diperbarui, ' + invalid + ' tidak valid.' });
      }
      case 'deleteVote': {
        var nisV = normalizeText(p.nis);
        var acaraV = normalizeText(p.acaraId);
        var before = d.voting.length;
        var sisa = d.voting.filter(function (v) { return !(String(v.nis) === nisV && v.acaraId === acaraV); });
        if (sisa.length === before) return Promise.reject({ code: 'NOT_FOUND', message: 'Suara tidak ditemukan.' });
        write(K.votings + '_all', sisa);
        return Promise.resolve({ message: 'Suara berhasil dihapus.' });
      }
      case 'deleteAllVotes': {
        var jumlahV = d.voting.length;
        write(K.votings + '_all', []);
        return Promise.resolve({
          dihapus: jumlahV,
          message: jumlahV ? ('Seluruh ' + jumlahV + ' suara berhasil dihapus.') : 'Belum ada data suara.'
        });
      }
      case 'changePassword': {
        var baruP = String(p.baru || '');
        if (baruP.length < 4) return Promise.reject({ code: 'WEAK_PASSWORD', message: 'Password minimal 4 karakter.' });
        if (p.peran === 'admin') write(K.adminPassword, baruP); else write(K.userPassword, baruP);
        return Promise.resolve({ message: 'Password ' + (p.peran || 'admin') + ' berhasil diperbarui.' });
      }
      case 'adminLogout':
        return Promise.resolve({ message: 'Logout berhasil.' });
      default:
        return Promise.reject({ code: 'UNKNOWN_ACTION', message: 'Aksi tidak dikenali: ' + action });
    }
  }

  /* ---------------- API admin (online) ---------------- */
  function adminApi(action, token, data) {
    if (!isOnline()) {
      if (action === 'adminLogout') return Promise.resolve({ message: 'Logout berhasil.' });
      return localAdminCall(action, data);
    }
    var payload = Object.assign({ token: token }, data || {});
    return api(action, payload);
  }

  /* ---------------- Sesi ---------------- */
  function getSession() { return read(K.session, null); }
  function setSession(s) { write(K.session, s); }
  function clearSession() { remove(K.session); }

  /* ---------------- Daftar siswa (untuk validasi form siswa) ---------------- */
  function getPublicStudents() {
    if (!isOnline()) return localData().siswa || [];
    var cache = read(K.users, null);
    return Array.isArray(cache) ? cache : [];
  }
  function setPublicStudents(list) {
    write(K.users, Array.isArray(list) ? list : []);
  }

  /* ---------------- Helper data ---------------- */
  function normalizePublic(p) {
    p = p || {};
    return {
      adaAcara: !!p.adaAcara,
      acara: p.acara || null,
      pilihan: p.pilihan || [],
      totalSuara: Number(p.totalSuara) || 0,
      persentase: p.persentase || [],
      acaraList: p.acaraList || []
    };
  }

  function formatNumber(n) {
    return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }
  function formatPercent(n) {
    var v = Number(n) || 0;
    return (Math.round(v * 10) / 10).toString().replace('.', ',') + '%';
  }
  function formatDate(iso) {
    if (!iso) return '-';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    var pad = function (x) { return x < 10 ? '0' + x : '' + x; };
    return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  window.App = window.App || {};
  window.App.Store = {
    isOnline: isOnline,
    getApiUrl: getApiUrl,
    getBakedUrl: getBakedUrl,
    setApiUrl: setApiUrl,
    apiUrlForShare: apiUrlForShare,
    testBackend: testBackend,
    api: api,
    apiBootstrap: apiBootstrap,
    apiLogin: apiLogin,
    apiLoginUnified: apiLoginUnified,
    apiVote: apiVote,
    adminData: adminData,
    adminApi: adminApi,
    localAdminCall: localAdminCall,
    getSession: getSession,
    setSession: setSession,
    clearSession: clearSession,
    getPublicStudents: getPublicStudents,
    setPublicStudents: setPublicStudents,
    localPublic: localPublic,
    localData: localData,
    subscribe: function (fn) { listeners.push(fn); },
    emit: emit,
    clientId: clientId,
    normalizePublic: normalizePublic,
    normalizeText: normalizeText,
    normalizeName: normalizeName,
    normalizeUpper: normalizeUpper,
    normalizeNis: normalizeNis,
    uid: uid,
    nowISO: nowISO,
    formatNumber: formatNumber,
    formatPercent: formatPercent,
    formatDate: formatDate,
    read: read, write: write, remove: remove
  };
})();
