/* rc-core.js — แกนแอปค่าเที่ยวรุ่งชัย (ขั้น B3a · 26 พ.ย. 69 · แก้ตาม Codex B3a r1)
   หน้าที่: ล็อกอิน PIN + เครื่อง · บัตรผ่าน Firebase · อ่าน Firestore (อ่านอย่างเดียว) · คิวคำสั่งส่งซ้ำตอนเน็ตหลุด
   กติกา (แบบข้อ 4, 13 · แผน-B2 เงื่อนไขส่งต่อ B3):
   - secret เครื่องสุ่มด้วย crypto.getRandomValues · ส่งแค่ sha256 ตอนขอเครื่อง · เก็บใน localStorage (หน้าเว็บตั้ง CSP)
   - หมุน secret: เก็บ secret ใหม่ลงเครื่อง "ก่อน" ส่ง แล้วลอง "ใหม่ก่อน เก่าทีหลัง" · ขอบัตรทีละครั้ง (single-flight)
   - เปิดแอปได้ทีละหน้าต่าง (Web Locks) → คิว/secret ไม่ถูกหลายแท็บเขียนแข่งกัน
   - เขียนข้อมูลทางเดียว: POST /api/rc/<คำสั่ง> พร้อม opId (สุ่มครั้งเดียวต่อรายการในคิว ส่งซ้ำกี่ครั้งก็ได้ผลเดิม)
   - เข้าแบบออฟไลน์ได้เฉพาะเครื่องที่ยืนยันออนไลน์สำเร็จภายใน 72 ชม. และ cache บอกว่ายังใช้งานอยู่
   - เปลี่ยนคน/ออก/ถูกยกเลิก = ล้าง cache Firestore ก่อนเริ่มใช้ครั้งถัดไป
   - ไม่เก็บ PIN ในเครื่อง · ไม่ส่งบทบาท/emp_id ไปกับคำสั่ง (ตัวกลางอ่านจากบัตร) */
(function (W) {
  'use strict';
  var FB_CFG = {
    apiKey: 'AIzaSyAaxKbw-MKrsVnCEw6IY_cYkiWsp1Ql8SA',
    authDomain: 'thanasetsiri2546-20cb6.firebaseapp.com',
    projectId: 'thanasetsiri2546-20cb6',
    storageBucket: 'thanasetsiri2546-20cb6.firebasestorage.app',
    messagingSenderId: '1084804762783',
    appId: '1:1084804762783:web:6a82b10785e0d6a1e166aa'
  };
  // เครื่องทดลองในเครื่องนี้เท่านั้น (เปิดจาก 127.0.0.1/localhost) → ต่อ Firebase Emulator
  var DEV = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
  var DEV_KEY = 'rc.dev.v1', QKEY = 'rc.q.v1.', SEEN = 'rc.lastuid', NEEDCLEAR = 'rc.needclear';
  var OFFLINE_MAX = 72 * 3600e3, FETCH_MS = 20000, RESULT_KEEP = 24 * 3600e3;
  var app = null, auth = null, db = null, store = null, fbReady = null;

  // ---------- เครื่องมือ ----------
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join(''); }
  function randHex(n) { var a = new Uint8Array(n); crypto.getRandomValues(a); return hex(a.buffer); }
  function sha256(s) { return crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)).then(hex); }
  function newOpId() { return 'w' + Date.now().toString(36) + randHex(8); }
  function jget(k) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
  function jset(k, v) { localStorage.setItem(k, JSON.stringify(v)); }   // เต็ม/ถูกปิด = โยน error ให้ผู้เรียกแจ้งผู้ใช้
  function jdel(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function devLabel() {
    var u = navigator.userAgent || '';
    var os = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows' : /Mac/.test(u) ? 'Mac' : 'เครื่อง';
    var br = /Line\//.test(u) ? 'LINE' : /CriOS|Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : /Firefox\//.test(u) ? 'Firefox' : '';
    return (os + ' ' + br).trim().slice(0, 60);
  }
  function post(path, body, token, extra) {
    var h = { 'Content-Type': 'application/json' };
    if (token) h.Authorization = 'Bearer ' + token;
    if (extra && typeof extra.setupKey === 'string' && extra.setupKey) h['x-rc-setup-key'] = extra.setupKey;   // ตั้งระบบครั้งแรกเท่านั้น (ไม่เก็บในเครื่อง)
    var ac = typeof AbortController === 'function' ? new AbortController() : null, t = null;
    var off = { ok: false, code: 'offline', error: 'ไม่มีอินเทอร์เน็ต หรือระบบตอบช้า', _st: 0 };
    // หมดเวลา 20 วิ ทั้งเบราว์เซอร์ที่มีและไม่มี AbortController (race) · fetch โยนทันทีก็ได้ผล "offline"
    var timeout = new Promise(function (res) { t = setTimeout(function () { if (ac) ac.abort(); res(off); }, FETCH_MS); });
    var req = Promise.resolve().then(function () {
      return fetch(path, { method: 'POST', headers: h, body: JSON.stringify(body || {}), credentials: 'same-origin', cache: 'no-store', signal: ac ? ac.signal : undefined });
    }).then(function (r) {
      return r.json().catch(function () { return { ok: false, code: 'server', error: 'ระบบตอบผิดรูป' }; })
        .then(function (j) { j = j && typeof j === 'object' ? j : {}; j._st = r.status; return j; });
    }, function () { return off; });
    return Promise.race([req, timeout]).then(function (x) { clearTimeout(t); return x; });
  }

  // ---------- Firebase ----------
  // ล้าง cache ก่อนเริ่มใช้ Firestore เสมอ (clearPersistence ใช้ได้เฉพาะตอนยังไม่เริ่ม) เมื่อ: เปลี่ยนคน / มีธงค้างจากการออกครั้งก่อน
  function fb(empId) {
    if (fbReady) return fbReady;
    RC.step = 1;
    // ไม่มีเน็ต = ไม่ตรวจ (ต้องใช้ที่เก็บเพื่อเข้าแบบออฟไลน์อยู่แล้ว)
    fbReady = (noCache() ? Promise.resolve(false) : navigator.onLine === false ? Promise.resolve(true) : idbAlive()).then(function (alive) {
      if (!alive) { setNoCache(); idbHide(); }
      return fbInit(empId, !alive);
    });
    return fbReady;
  }
  // ---------- ที่เก็บในเครื่อง (IndexedDB) ของ iPhone ค้าง = เปิดแล้วไม่ตอบเลย (15:38 10 ธ.ค. 69 เข้าแอปไม่ได้) ----------
  // ตัวล็อกอินของ Firebase เปิดที่เก็บนี้เองเสมอ → ข้ามแค่ของ Firestore ไม่พอ ต้องซ่อนทั้งหน้า (Firebase จะใช้ localStorage แทน)
  // รูปที่รอส่ง (rc-photos) ยังใช้ตัวจริงผ่าน IDB · ซ่อนเฉพาะหน้านี้ ไม่ลบอะไรในเครื่อง
  var IDB = W.indexedDB, idbHidden = false;
  function idbHide() { try { Object.defineProperty(W, 'indexedDB', { value: undefined, configurable: true, writable: true }); } catch (e) {} idbHidden = !W.indexedDB; }
  function idbAlive() {
    return new Promise(function (res) {
      var stop = RC.afterVisible(4, function () { res(false); }), done = function () { stop(); res(true); };   // ตอบว่าผิดพลาด = ยังตอบอยู่ ไม่ใช่ค้าง (Firebase จัดการเอง)
      try { var r = IDB.open('rc-probe', 1); r.onsuccess = function () { try { r.result.close(); } catch (e) {} done(); }; r.onerror = r.onblocked = done; } catch (e) { done(); }
    });
  }
  function fbInit(empId, off) {
    // ใช้แอปชื่อแยก 'rc' → บัตรรุ่งชัยเก็บแยกจากบัญชีท่าทรายบนโดเมนเดียวกัน (ไม่ทับกัน)
    app = firebase.initializeApp(FB_CFG, 'rc');
    auth = app.auth(); db = app.firestore(); store = app.storage ? app.storage() : null;
    if (DEV) {
      auth.useEmulator('http://127.0.0.1:9188', { disableWarnings: true });
      db.useEmulator('127.0.0.1', 8181);
      if (store) store.useEmulator('127.0.0.1', 9198);
    }
    var uid = empId ? 'rc_' + empId : null;
    pushStateCheck(uid);   // Codex PUSH r14
    var mustClear = localStorage.getItem(NEEDCLEAR) === '1' || (uid && localStorage.getItem(SEEN) && localStorage.getItem(SEEN) !== uid);
    if (mustClear) localStorage.setItem(NEEDCLEAR, '1');   // จำไว้จนกว่าจะล้างสำเร็จจริง (หน้าโหลดใหม่กลางทางก็ยังล้างครั้งหน้า) · เขียนไม่ได้ = โยน error ไม่เปิดต่อ
    // รอบก่อนที่เก็บข้อมูลในเครื่องค้าง (จอขาว 10 ธ.ค. 69) → รอบนี้ไม่ใช้ที่เก็บนั้นเลย อ่านจากระบบอย่างเดียว
    // (ไม่แตะ SEEN: รอบนี้ไม่ได้สร้างที่เก็บใหม่ → ครั้งหน้ายังเทียบกับเจ้าของที่เก็บตัวจริงได้)
    if (off) return;
    var stopWatch = RC.afterVisible(10, function () { if (setNoCache()) location.reload(); });   // ค้างเกิน 10 วิ = โหลดใหม่แบบไม่ใช้ที่เก็บ (ตั้งธงไม่ได้ = ไม่โหลด กันวน)
    var pre = mustClear ? db.clearPersistence().then(function () { jdel(NEEDCLEAR); }, function () { /* หน้าต่างอื่นยังเปิด cache อยู่ → ไม่เปิด cache รอบนี้ */ return 'nocache'; }) : Promise.resolve();
    var ready = pre.then(function (x) {
      if (uid) localStorage.setItem(SEEN, uid);
      if (x === 'nocache') return;
      // cache ในเครื่อง: เปิดดูงานล่าสุดตอนเน็ตหลุดได้ (แบบข้อ 4.8)
      return db.enablePersistence({ synchronizeTabs: false }).catch(function () {});
    });
    ready.then(stopWatch, stopWatch);
    return ready;
  }
  // ธง "ไม่ใช้ที่เก็บในเครื่อง" มีผล 2 นาทีในหน้าต่างนี้ (พอให้ /rc/ → หน้าเจ้าของ ไม่ค้างซ้ำ) · ระหว่างธงมีผลไม่มีตัวจับเวลา = ไม่โหลดวน
  var NOCACHE = 'rc.nocache';
  function setNoCache() { try { sessionStorage.setItem(NOCACHE, String(Date.now())); return noCache(); } catch (e) { return false; } }
  function noCache() { try { var a = Date.now() - (+sessionStorage.getItem(NOCACHE) || 0); return a >= 0 && a < 120000; } catch (e) { return false; } }
  // สถานะแจ้งเตือนเด้ง (ดู rc-owner.js / rc-sw.js) · ลบ = แจ้งเตือนที่มาถึงเครื่องนี้ขึ้นแบบไม่มีชื่อคนขับ
  var PUSH_CACHE = 'rc-push-state', PUSH_URL = './__push_dev';
  function pushStateClear() { try { return caches.open(PUSH_CACHE).then(function (c) { return c.delete(PUSH_URL).then(function () { return c.delete('./__push_nav'); }); }).catch(function () {}); } catch (e) { return Promise.resolve(); } }
  // เปิดแอปด้วยผู้ใช้คนอื่น (หรือยังไม่ล็อกอิน) = ลบสถานะของคนเดิม
  function pushStateCheck(uid) {
    try { return caches.open(PUSH_CACHE).then(function (c) { return c.match(PUSH_URL).then(function (r) { return r ? r.text() : ''; }).then(function (s) {
      var o = null; try { o = JSON.parse(s); } catch (e) {}
      if (s && (!o || o.u !== uid)) return c.delete(PUSH_URL);
    }); }).catch(function () {}); } catch (e) { return Promise.resolve(); }
  }
  // ล้างทุกอย่างของคนนี้ออกจากเครื่อง แล้วโหลดหน้าใหม่ (ปิด Firestore ก่อนล้าง cache · ล้างไม่ได้ = ตั้งธงให้ล้างตอนเปิดครั้งหน้า ก่อนอ่านอะไร)
  function wipeAndReload(keepQueue) {
    var empQ = RC.me ? QKEY + RC.me.emp : null;
    try { localStorage.setItem(NEEDCLEAR, '1'); } catch (e) {}   // เขียนธงไม่ได้ (พื้นที่เต็ม) ก็ล้างต่อ — ไม่หยุดกลางทาง
    jdel(DEV_KEY);   // SEEN (คนเดิม) ลบเฉพาะเมื่อล้าง cache สำเร็จ → ล้างไม่ได้ + เขียนธงไม่ได้ ก็ยังรู้ว่าต้องล้างเมื่อคนอื่นเข้า
    if (!keepQueue && empQ) jdel(empQ);
    if (!keepQueue) { try { IDB.deleteDatabase('rc-photos'); } catch (e) {} }   // ออกเอง = ลบรูปที่ยังไม่ส่งด้วย (ถูกตัดสิทธิ์ = เก็บไว้คู่กับคิว)
    var p = auth ? auth.signOut().catch(function () {}) : Promise.resolve();
    jdel('rc.staff');
    p = p.then(pushStateClear);   // Codex PUSH r14: ออก/ถูกตัดสิทธิ์ = เลิกแสดงชื่อคนขับในแจ้งเตือนที่ค้าง (service worker เทียบค่านี้)
    // ที่เก็บถูกซ่อนอยู่ = ล้างจริงไม่ได้ → คงธง NEEDCLEAR + SEEN ไว้ ให้ล้างตอนเปิดครั้งหน้า
    return p.then(function () { return db && !idbHidden ? db.terminate().then(function () { return db.clearPersistence(); }).then(function () { jdel(NEEDCLEAR); jdel(SEEN); }).catch(function () {}) : null; })
      .then(function () { location.reload(); });
  }

  // ---------- สถานะ + เหตุการณ์ ----------
  var RC = { DEV: DEV, me: null, listeners: {} };
  // ทำ fn เมื่อหน้าจอถูกเปิดดูอยู่ครบ sec วินาที (พับแอปไว้ = ไม่นับ) · คืนฟังก์ชันยกเลิก
  RC.afterVisible = function (sec, fn) {
    var n = 0, t = setInterval(function () { if (document.hidden) return; if (++n >= sec) { clearInterval(t); fn(); } }, 1000);
    return function () { clearInterval(t); };
  };
  // ปุ่ม "เปิดใหม่" ตอนเข้าแอปค้าง (ไม่ลบเครื่อง ไม่ลบรายการที่รอส่ง) · ครั้งแรก = โหลดหน้าใหม่ธรรมดา (เน็ตช้า/ไม่มีเน็ตยังเข้าแบบออฟไลน์ได้) · กดซ้ำใน 2 นาที = ไม่ใช้ที่เก็บในเครื่อง
  RC.restart = function () {
    try { var a = Date.now() - (+sessionStorage.getItem('rc.restartAt') || 0); if (a >= 0 && a < 120000) setNoCache(); sessionStorage.setItem('rc.restartAt', String(Date.now())); } catch (e) {}
    location.reload();
  };
  // ---------- กดแจ้งเตือนแล้วไปถึงเรื่องนั้น (10 ธ.ค. 69) ----------
  // rc-sw.js จด tag ที่กดไว้ใน Cache → หน้าเว็บอ่านที่นี่ · อายุ 2 นาที · รับเฉพาะ 3 แบบที่รู้จัก · แค่พาไปดู ไม่อนุมัติ/แก้อะไรให้
  var NAV = RC.nav = {}, NAV_URL = './__push_nav', NAV_RE = /^(req|job|new|slp)_([A-Za-z0-9_-]{8,32})$/;
  function navCache(fn) { try { return Promise.race([caches.open(PUSH_CACHE).then(fn).catch(function () { return null; }), new Promise(function (r) { setTimeout(function () { r(null); }, 1500); })]); } catch (e) { return Promise.resolve(null); } }   // อ่านค้าง = ไม่พาไปไหน แอปเปิดตามปกติ
  NAV.peek = function () {
    return navCache(function (c) { return c.match(NAV_URL).then(function (r) { return r ? r.text() : ''; }); }).then(function (s) {
      var o = null, m; try { o = JSON.parse(s); } catch (e) {}
      if (!o || typeof o.t !== 'string' || !(m = NAV_RE.exec(o.t))) return null;
      var age = Date.now() - o.at; if (!(age >= -5000 && age < 120000)) { NAV.drop(); return null; }
      return { tag: o.t, k: m[1], id: m[2], at: o.at };
    });
  };
  // รับเรื่องนี้ไปทำครั้งเดียว (กลับมาหน้าจอ 1 ครั้งมีหลายสัญญาณพร้อมกัน)
  var claimed = 0;
  NAV.claim = function (t) { if (claimed === t.at) return false; claimed = t.at; NAV.drop(t.at); return true; };
  // ลบเฉพาะรายการที่รับไปแล้ว (at ตรงกัน · ไม่ระบุ = ลบเลย) — กดแจ้งเตือนใหม่ระหว่างนั้นต้องไม่หาย (Codex NAV r1)
  var dropping = Promise.resolve();
  NAV.drop = function (at) {
    dropping = navCache(function (c) {
      if (at === undefined) return c.delete(NAV_URL);
      return c.match(NAV_URL).then(function (r) { return r ? r.text() : ''; }).then(function (s) { var o = null; try { o = JSON.parse(s); } catch (e) {} return o && o.at === at ? c.delete(NAV_URL) : null; });
    });
    return dropping;
  };
  NAV.save = function (tag) { return dropping.then(function () { return navCache(function (c) { return c.put(NAV_URL, new Response(JSON.stringify({ t: tag, at: Date.now() }))); }); }); };
  // เรียก fn เมื่อกลับมาหน้าจอ / service worker บอกว่าเพิ่งกดแจ้งเตือน (ดูซ้ำอีกครั้งเผื่อจดเสร็จทีหลัง)
  NAV.watch = function (fn) {
    var go = function () { if (document.hidden) return; fn(); setTimeout(function () { if (!document.hidden) fn(); }, 1000); };
    document.addEventListener('visibilitychange', go); window.addEventListener('pageshow', go);
    if (navigator.serviceWorker && navigator.serviceWorker.addEventListener) navigator.serviceWorker.addEventListener('message', function (e) { if (e.data && e.data.rcNav === 1) go(); });
  };
  // กำลังพิมพ์/มีช่องที่เพิ่งแก้ค้างบนจอ → ไม่กระโดดหนี
  var touched = [];
  ['input', 'change'].forEach(function (ev) { document.addEventListener(ev, function (e) { if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && touched.indexOf(e.target) < 0) { touched = touched.filter(function (x) { return x.isConnected; }); touched.push(e.target); } }, true); });
  NAV.typing = function () {
    var a = document.activeElement;
    if (a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return true;
    return touched.some(function (x) { return x.isConnected && x.offsetParent && x.value && !x.disabled && !/^(checkbox|radio|date|month)$/.test(x.type); });
  };
  // แถบล่างจอ: ให้เลือกเองว่าจะไปดูเมื่อไหร่ (fn คืน false = ยังไปไม่ได้ คงแถบไว้)
  NAV.bar = function (fn) {
    var old = document.getElementById('navBar'); if (old) old.remove();
    var b = document.createElement('div'); b.id = 'navBar'; b.className = 'card pad';
    b.style.cssText = 'position:fixed; left:10px; right:10px; bottom:calc(12px + env(safe-area-inset-bottom)); z-index:9000; max-width:520px; margin:0 auto; box-shadow:0 6px 24px rgba(0,0,0,.25)';
    var p = document.createElement('p'); p.style.margin = '0 0 8px'; p.textContent = '🔔 เปิดเรื่องที่แจ้งเตือนเลยไหม — ตอนนี้มีรายการที่กำลังกรอกค้างอยู่ ถ้าไป ที่กรอกค้างอาจหาย'; b.appendChild(p);
    [['ไปดูเลย', 'btn primary', function () { if (fn() !== false) b.remove(); }], ['ไว้ก่อน', 'btn ghost', function () { b.remove(); }]].forEach(function (x) {
      var t = document.createElement('button'); t.type = 'button'; t.className = x[1]; t.textContent = x[0]; t.style.marginRight = '8px'; t.onclick = x[2]; b.appendChild(t); });
    document.body.appendChild(b);
  };
  // เลื่อนไปที่ find() · เลื่อนซ้ำเผื่อหน้ายังขยับ (การ์ด/รูปโหลดทีหลัง) · แตะจอเมื่อไหร่หยุดทันที
  NAV.scroll = function (find) {
    var stop = false, off = function () { stop = true; };
    ['touchstart', 'wheel', 'mousedown', 'keydown'].forEach(function (ev) { window.addEventListener(ev, off, { once: true, passive: true }); });
    [0, 400, 1200, 2500].forEach(function (ms) { setTimeout(function () { var e = stop ? null : find(); if (!e) return;
      var bar = document.querySelector('.topbar'), top = (bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0) + 10, r = e.getBoundingClientRect();
      if (r.height > (innerHeight - top) * 0.7) window.scrollBy(0, r.top - top); else e.scrollIntoView({ block: 'center' });   // การ์ดสูง = ให้เห็นหัวการ์ด (ชื่อ/ทะเบียน) ก่อน
    }, ms); });
  };
  RC.on = function (ev, fn) { (RC.listeners[ev] = RC.listeners[ev] || []).push(fn); };
  function emit(ev, x) { (RC.listeners[ev] || []).forEach(function (f) { try { f(x); } catch (e) { console.error(e); } }); }
  var GEN = 0;   // รุ่นของตัวตนในหน้านี้ · เปลี่ยนคน/ออก = รุ่นใหม่ → ผลของคำขอรุ่นเก่าที่กลับมาทีหลังถูกทิ้ง

  // ---------- หน้าต่างเดียว (Web Locks) ----------
  // ได้ล็อก = หน้านี้เป็นตัวหลัก · ไม่ได้ = แจ้งผู้ใช้ (กด "ใช้หน้านี้แทน" = แย่งล็อก หน้าเก่าจะโหลดใหม่เป็นหน้ารอง)
  RC.single = function (steal) {
    if (!navigator.locks || !navigator.locks.request) return Promise.resolve('nolocks');   // เบราว์เซอร์เก่า: ไม่เปิดแอป (กันหลายแท็บเขียนคิว/secret แข่งกัน)
    return new Promise(function (res) {
      navigator.locks.request('rc-app-main', steal ? { steal: true } : { ifAvailable: true }, function (lock) {
        if (!lock) { res(false); return null; }
        res(true);
        return new Promise(function () {});   // ถือไว้ตลอดอายุหน้า
      }).catch(function (e) {
        if (e && e.name === 'AbortError') { location.reload(); return; }   // ถูกหน้าอื่นแย่ง → โหลดใหม่ (จะเห็นว่าเปิดอยู่อีกหน้าต่าง)
        res('error');                                                       // ขอล็อกไม่ได้ด้วยเหตุอื่น → แจ้งบนหน้าจอ ไม่โหลดวน
      });
    });
  };

  // ---------- ล็อกอิน ----------
  RC.device = function () { return jget(DEV_KEY); };
  RC.names = function () { return post('/api/rc-login/names', {}); };

  // ขอเครื่องใหม่ด้วยชื่อ + PIN → ได้ sid (รอเจ้าของอนุมัติ · ไม่มีรหัสจับคู่แล้ว 3 ธ.ค. 69)
  // ตั้งระบบครั้งแรก (ขั้น C · ธุรกรรมเดียว): เครื่องสุ่ม sid + secret แล้วเก็บไว้ "ก่อน" ส่ง → คำตอบหายก็ยังเข้าด้วยเครื่องนี้ได้
  // รหัสตั้งระบบส่งในหัวคำขอครั้งเดียว ไม่เก็บในเครื่อง · ตอบชัดว่าไม่สำเร็จ (ไม่ใช่เน็ตหลุด) = ลบเครื่องที่เตรียมไว้ทิ้ง
  RC.setup = function (empId, name, setupKey) {
    var secret = randHex(32), sidB = new Uint8Array(24); crypto.getRandomValues(sidB);
    var sid = btoa(String.fromCharCode.apply(null, sidB)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    if (jget(DEV_KEY)) return Promise.resolve({ ok: false, code: 'has_device', error: 'มีข้อมูลเครื่องค้างอยู่ ลองเข้าด้วยเครื่องนั้นก่อน' });   // ห้ามเขียนทับ
    return sha256(secret).then(function (h) {
      if (jget(DEV_KEY)) throw new Error('มีข้อมูลเครื่องจากหน้าต่างอื่นเพิ่งบันทึก โหลดหน้าใหม่');   // ตรวจซ้ำหลังรอ (อีกแท็บอาจเขียนระหว่างนี้)
      jset(DEV_KEY, { sid: sid, secret: secret, emp_id: empId, name: String(name || '').slice(0, 40), at: Date.now(), last_ok: 0 });
      return post('/api/rc-login/setup', { emp_id: empId, sid: sid, secret_hash: h, label: devLabel() }, null, { setupKey: setupKey });
    }).then(function (r) {
      var cur = jget(DEV_KEY);
      if (!r.ok && r.code !== 'offline' && r._st >= 400 && r._st < 500 && cur && cur.sid === sid) jdel(DEV_KEY);   // ลบเฉพาะเครื่องของคำขอนี้
      return r;
    });
  };
  // claim = คนขับที่ยังไม่มี PIN ตั้ง PIN เอง (4 ธ.ค. 69) → คำขอแบบเดียวกัน รอเจ้าของอนุมัติ (PIN มีผลตอนอนุมัติ)
  RC.start = function (empId, name, pin, claim) {
    var secret = randHex(32);
    if (jget(DEV_KEY)) return Promise.resolve({ ok: false, code: 'has_device', error: 'เครื่องนี้มีข้อมูลเครื่องอยู่แล้ว โหลดหน้าใหม่' });
    return sha256(secret).then(function (h) {
      return post(claim ? '/api/rc-login/claim' : '/api/rc-login/start', { emp_id: empId, pin: pin, secret_hash: h, label: devLabel() });
    }).then(function (r) {
      if (r.ok && r.sid && jget(DEV_KEY)) return { ok: false, code: 'has_device', error: 'มีข้อมูลเครื่องจากหน้าต่างอื่นเพิ่งบันทึก โหลดหน้าใหม่' };   // ไม่เขียนทับ (คำขอนี้ค้างเป็นคำขอรออนุมัติ หมดอายุเอง)
      if (r.ok && r.sid) jset(DEV_KEY, { sid: r.sid, secret: secret, emp_id: empId, name: String(name || '').slice(0, 40), at: Date.now(), last_ok: 0 });
      return r;
    });
  };

  // ขอบัตรผ่านจากเครื่องที่จำไว้ · หมุน secret เมื่อถึงเวลา (ใหม่ก่อน เก่าทีหลัง) · ทีละครั้ง
  function tokenOnce(d, secret, newHash) {
    var b = { sid: d.sid, secret: secret };
    if (newHash) b.new_secret_hash = newHash;
    return post('/api/rc-login/token', b);
  }
  var tokenFlight = null, flightGen = 0, flightSid = null;
  // เขียนข้อมูลเครื่องได้เฉพาะเมื่อยังเป็นรุ่น/เครื่องเดียวกับตอนเริ่มขอบัตร (ถูกล้างเครื่องระหว่างรอ = ไม่เขียนกลับ)
  function devSave(d) {
    var cur = jget(DEV_KEY);
    if (flightGen !== GEN || !cur || cur.sid !== flightSid || d.sid !== flightSid) return false;
    jset(DEV_KEY, d); return true;
  }
  RC.token = function () {
    if (tokenFlight) return tokenFlight;
    var d0 = jget(DEV_KEY); flightGen = GEN; flightSid = d0 && d0.sid;
    tokenFlight = tokenWork().then(function (r) { tokenFlight = null; return r; },   // last_ok ตั้งหลังยืนยันออนไลน์ครบ (afterSignIn อ่านจาก server สำเร็จ) เท่านั้น
      function (e) { tokenFlight = null; return { ok: false, code: 'server', error: String(e && e.message || e) }; });
    return tokenFlight;
  };
  function tokenWork() {
    var d = jget(DEV_KEY);
    if (!d || !d.sid || !d.secret) return Promise.resolve({ ok: false, code: 'nodevice' });
    var jset = function (k, v) { devSave(v); };   // ทุกจุดในการขอบัตร/หมุน เขียนผ่านตัวกันรุ่น
    var first = d.next_secret ? tokenOnce(d, d.next_secret) : Promise.resolve(null);
    return first.then(function (r) {
      if (r && r.ok) { d.secret = d.next_secret; delete d.next_secret; jset(DEV_KEY, d); return r; }   // รอบก่อนหมุนสำเร็จแล้วแต่คำตอบหาย
      if (r && r.code !== 'session') return r;                                                   // เน็ต/ล็อก → ยังไม่ตัดสิน (คง next ไว้ลองรอบหน้า)
      return tokenOnce(d, d.secret).then(function (r2) {
        if (r2.ok && d.next_secret) { delete d.next_secret; jset(DEV_KEY, d); }                   // ตัวใหม่ไม่ถูกรับ ตัวเก่ายังใช้ได้ → ทิ้งตัวใหม่
        if (r2.ok && r2.rotate_due) return rotate(d).then(function (r3) { return r3 && r3.ok ? r3 : r2; });
        if (!r2.ok && r2.code === 'rotate') return rotate(d);
        return r2;
      });
    });
  }
  function rotate(d) {
    var ns = d.next_secret || randHex(32);        // มีตัวที่ยังไม่รู้ผลอยู่ = ใช้ตัวเดิม ไม่สร้างทับ
    d.next_secret = ns;
    if (!devSave(d)) return Promise.resolve({ ok: false, code: 'server', error: 'เครื่องถูกล้างระหว่างทำงาน' });   // เก็บก่อนส่ง (คำตอบหาย = ครั้งหน้าลองตัวใหม่ก่อน)
    return sha256(ns).then(function (h) { return tokenOnce(d, d.secret, h); }).then(function (r) {
      if (r.ok && r.rotated) { d.secret = ns; delete d.next_secret; devSave(d); }
      else if (r.ok) { delete d.next_secret; devSave(d); }
      return r;                                     // ไม่ ok (เน็ตหลุด) = คง next ไว้ ครั้งหน้าลองตัวใหม่ก่อน
    });
  }

  // เข้าแอป: ขอบัตร → sign in → อ่านข้อมูลพนักงานตัวเอง (บทบาทปัจจุบันจากฐาน)
  // เน็ตหลุด/ระบบขัดข้อง + เครื่องนี้ยืนยันออนไลน์สำเร็จภายใน 72 ชม. = เข้าแบบออฟไลน์ (อ่าน cache · คำสั่งเข้าคิว)
  RC.enter = function () {
    var d0 = jget(DEV_KEY), g = GEN;
    return fb(d0 && d0.emp_id).then(function () { RC.step = 2; return RC.token(); }).then(function (r) {
      if (g !== GEN) return { ok: false, code: 'server', error: 'ยกเลิกระหว่างเข้าสู่ระบบ' };
      if (r.ok && r.token) return signIn(r.token).then(function () { RC.step = 4; return afterSignIn(false, g); }, function () { return { ok: false, code: 'offline', error: 'เข้าสู่ระบบไม่สำเร็จ ลองใหม่' }; });
      if (r.code === 'offline' || r.code === 'server' || r.code === 'retry') return offlineEntry(r, g);
      if (r.code === 'pending') return { ok: false, code: 'pending' };
      if (r.code === 'session' || r.code === 'inactive') { RC.signedOut(r); return { ok: false, code: r.code, error: r.error, wiping: true }; }
      return r;
    }).then(function (x) { return g === GEN ? x : { ok: false, code: 'server', error: 'ยกเลิกระหว่างเข้าสู่ระบบ' }; },
      function (e) { return { ok: false, code: 'server', error: 'เปิดแอปไม่ได้ (' + (e && e.message || e) + ')' }; });
  };
  // ลงชื่อเข้า Firebase ค้างเกิน 10 วิ (ที่เก็บเพิ่งค้างหลังตรวจผ่าน) = โหลดใหม่แบบไม่ใช้ที่เก็บ ครั้งเดียว (มีธงแล้ว = ไม่โหลดวน)
  function signIn(tk) {
    RC.step = 3;
    var stop = noCache() || idbHidden ? function () {} : RC.afterVisible(10, function () { if (setNoCache()) location.reload(); });
    var p = auth.signInWithCustomToken(tk); p.then(stop, stop); return p;
  }
  function offlineEntry(r, g) {
    var d = jget(DEV_KEY);
    if (g === undefined) g = GEN;
    if (!d || !d.last_ok || Date.now() - d.last_ok > OFFLINE_MAX) return Promise.resolve({ ok: false, code: r.code, error: (r.error || 'ต่อระบบไม่ได้') + ' · เครื่องนี้ไม่ได้ต่อเน็ตนานเกิน 3 วัน ต้องต่อเน็ตก่อนเข้าใช้' });
    return waitUser().then(function (u) {
      if (g !== GEN) return { ok: false, code: 'server', error: 'ยกเลิกระหว่างเข้าสู่ระบบ' };
      if (!u || u.uid !== 'rc_' + d.emp_id) return { ok: false, code: r.code, error: r.error || 'ต่อระบบไม่ได้' };
      return afterSignIn(true, g);
    });
  }
  function waitUser() { return new Promise(function (res) { var off = auth.onAuthStateChanged(function (u) { off(); res(u); }); }); }
  // ยืนยันออนไลน์ = อ่านจากเซิร์ฟเวอร์เท่านั้น (ไม่ยอมรับ cache) · อ่านไม่ได้ = ถอยไปทางออฟไลน์ (เงื่อนไข 72 ชม.) · ตรวจรุ่นก่อนทุกผลข้างเคียง
  // seq = ลำดับการตรวจออนไลน์ (reonline/revalidate) · ใช้ผลเฉพาะการตรวจล่าสุด (ผลเก่าที่กลับมาทีหลังไม่เปลี่ยนสถานะ)
  function afterSignIn(offline, g, seq) {
    var d = jget(DEV_KEY);
    if (g === undefined) g = GEN;
    var stale = function () { return g !== GEN || (seq !== undefined && seq !== checkSeq); };
    if (!d || stale()) return Promise.resolve({ ok: false, code: 'server', error: 'ยกเลิกระหว่างเข้าสู่ระบบ' });
    return db.collection('rc_employees').doc(d.emp_id).get({ source: offline ? 'cache' : 'server' }).then(function (s) {
      if (stale()) return { ok: false, code: 'server', error: 'ยกเลิกระหว่างเข้าสู่ระบบ' };
      var e = s.exists ? s.data() : null;
      if (!e || e.status !== 'active') {
        if (!offline) { RC.signedOut({ code: 'inactive', error: 'บัญชีนี้ถูกปิดใช้งาน' }); return { ok: false, code: 'inactive', error: 'บัญชีนี้ถูกปิดใช้งาน', wiping: true }; }
        return { ok: false, code: 'offline', error: 'ต่อระบบไม่ได้ และในเครื่องไม่มีข้อมูลที่ยืนยันว่าบัญชีนี้ยังใช้งานอยู่' };
      }
      if (!offline) { var dd = jget(DEV_KEY); if (dd && dd.sid === d.sid) { dd.last_ok = Date.now(); try { jset(DEV_KEY, dd); } catch (x) {} } }
      var prev = RC.me;
      RC.me = { emp: d.emp_id, sid: d.sid, name: e.nickname || e.name || d.name, role: e.role || 'driver', offline: offline };
      emit('net', {});
      if (prev && (prev.role !== RC.me.role || prev.emp !== RC.me.emp)) emit('me', { roleChanged: true });
      watchMe(d.emp_id);
      qStart();
      return { ok: true, me: RC.me };
    }, function (err) {
      if (g !== GEN) return { ok: false, code: 'server', error: 'ยกเลิกระหว่างเข้าสู่ระบบ' };
      if (offline) return { ok: false, code: 'offline', error: 'ต่อระบบไม่ได้ และอ่านข้อมูลในเครื่องไม่ได้' };
      if (err && err.code === 'permission-denied') return { ok: false, code: 'read', error: 'ไม่มีสิทธิ์อ่านข้อมูล (เครื่องอาจถูกยกเลิก) ลองใหม่' };
      return offlineEntry({ code: 'offline', error: 'อ่านข้อมูลจากระบบไม่ได้ (' + (err && err.code || '') + ')' }, g);
    });
  }
  // ติดตามเอกสารพนักงานของตัวเองระหว่างใช้งาน: ปิดใช้งาน = ออก · บทบาทเปลี่ยน = สร้างหน้าจอใหม่ (ตัวกลางก็ยกเลิกเครื่องเมื่อบทบาทเปลี่ยนอยู่แล้ว)
  var meUnsub = null;
  function watchMe(emp) {
    if (meUnsub) return;
    meUnsub = db.collection('rc_employees').doc(emp).onSnapshot(function (s) {
      if (!RC.me || RC.me.emp !== emp || s.metadata.fromCache) return;
      var e = s.exists ? s.data() : null;
      if (!e || e.status !== 'active') { RC.signedOut({ code: 'inactive', error: 'บัญชีนี้ถูกปิดใช้งาน' }); return; }
      if (e.role !== RC.me.role) { RC.me.role = e.role; emit('me', { roleChanged: true }); }
    }, function () {   // อ่านไม่ได้ (เช่น ถูกยกเลิกเครื่อง → rules ปฏิเสธ) → ตรวจเครื่องกับตัวกลางทันที (ถูกตัด = ออก)
      meUnsub = null;
      if (RC.me) { goOffline(); reonline(); }
    });
  }
  // ถูกยกเลิกเครื่อง/ปิดใช้งาน: หยุดคิว (เก็บรายการที่ยังไม่ส่งไว้ให้คนเดิมส่งต่อเมื่อเข้าใหม่ — เป็นงานที่วิ่งจริง ตัวกลางตรวจสิทธิ์ใหม่ทุกครั้ง) แล้วล้างเครื่อง
  var signingOut = false;
  RC.signedOut = function (r) {
    if (signingOut) return; signingOut = true;
    GEN++; qStop();
    try { sessionStorage.setItem('rc.why', (r && r.error) || 'เครื่องนี้ถูกยกเลิกหรือหมดอายุ'); } catch (e) {}
    emit('signedout', r);
    wipeAndReload(true);
  };
  RC.forget = function () {   // แจ้งตัวกลางให้ยกเลิกคำขอนี้ก่อน (กันคำขอซ้ำ = เจ้าของอนุมัติไม่ได้) · ไม่รู้ผล = เก็บเครื่องไว้ให้ลองใหม่ · ตัวกลางตอบว่าไม่มีคำขอนี้/ปิดแล้ว = ลบในเครื่อง
    GEN++; qStop();
    var d = jget(DEV_KEY);
    var p = d && d.sid && d.secret ? Promise.resolve().then(function () { return post('/api/rc-login/cancel', { sid: d.sid, secret: d.secret }); }).catch(function () { return { ok: false, code: 'offline', _st: 0 }; }) : Promise.resolve();
    return p.then(function (r) {
      // เจ้าของเพิ่งอนุมัติก่อนกดยกเลิก → ไม่ลบเครื่อง (ไม่ทิ้งเครื่องที่อนุมัติแล้วไว้ที่ระบบ) โหลดหน้าใหม่ให้เข้าแอปตามปกติ
      if (r && r._st === 200 && r.ok === true && r.cancelled === false && r.approved === true) { try { location.reload(); } catch (e) {} return r; }
      // ลบเครื่องเฉพาะเมื่อตัวกลางยืนยันชัด: ยกเลิกแล้ว · คำขอปิดไปแล้ว (ไม่ได้อนุมัติ) · ไม่มีคำขอนี้ (401 session)
      var sure = r && ((r._st === 200 && r.ok === true && r.cancelled === true && (r.approved === undefined || r.approved === false)) || (r._st === 200 && r.ok === true && r.cancelled === false && r.approved === false) || (r.ok === false && r._st === 401 && r.code === 'session'));
      if (sure) return wipeAndReload(false);
      // นอกนั้น (เน็ตหลุด/หมดเวลา/พักชั่วคราว/403/ระบบขัดข้อง/คำตอบผิดรูป) → เก็บเครื่องไว้ ให้ลองใหม่ (คำขออาจถูกอนุมัติไปแล้ว)
      GEN++; return { ok: false, code: (r && r.code) || 'server', error: 'ยกเลิกคำขอไม่ได้ตอนนี้ (' + ((r && r.error) || 'ต่อระบบไม่ได้') + ') ลองใหม่' };
    });
  };   // ยกเลิกคำขอที่รออนุมัติ (ยังไม่เคยเข้าใช้)
  // ออกจากระบบ = ยกเลิกเครื่องนี้ที่ตัวกลางก่อน · ส่งไม่ได้ = ไม่ลบ (เครื่องยังใช้ได้อยู่ที่ระบบ) ให้ลองใหม่เมื่อมีเน็ต หรือให้เจ้าของยกเลิกเครื่อง
  // · ลบคิวเฉพาะเมื่อตัวกลางยืนยันว่ายกเลิกเครื่องนี้แล้วจริง (ok) · ตอบว่าเครื่อง/คนถูกตัดอยู่แล้ว = ทางถูกตัดสิทธิ์ (เก็บคิว)
  RC.logout = function () {
    var cant = function (why) { return { ok: false, error: 'ออกจากระบบไม่ได้ตอนนี้ (' + why + ') ลองใหม่เมื่อมีเน็ต หรือให้เจ้าของกดยกเลิกเครื่องนี้' }; };
    if (!auth || !auth.currentUser) return Promise.resolve(cant('ยังต่อระบบไม่ได้'));
    return auth.currentUser.getIdToken().then(function (t) { return post('/api/rc/device-logout', { opId: newOpId() }, t); }, function () { return { ok: false, code: 'offline' }; })
      .then(function (r) {
        if (r.ok) { GEN++; qStop(); return wipeAndReload(false).then(function () { return { ok: true }; }); }
        if (r.code === 'session' || r.code === 'inactive') { RC.signedOut(r); return { ok: true }; }
        return cant(r.error || 'ไม่มีเน็ต');
      }, function (e) { return cant(String(e && e.message || e)); });
  };

  // คำสั่งอ่านอย่างเดียวของตัวกลาง (ไม่เข้าคิว ไม่มี opId) เช่น my-earnings · ออฟไลน์ = คืน code offline
  RC.read = function (cmd, body) {
    if (!RC.me || !auth || !auth.currentUser) return Promise.resolve({ ok: false, code: 'offline', error: 'ยังไม่ได้เข้าสู่ระบบ' });
    if (!/^[a-z-]{3,30}$/.test(cmd)) return Promise.resolve({ ok: false, code: 'field', error: 'คำสั่งผิดรูป' });
    return auth.currentUser.getIdToken().then(function (t) { return post('/api/rc/' + cmd, body || {}, t); }, function () { return { ok: false, code: 'offline', error: 'ไม่มีอินเทอร์เน็ต' }; });
  };

  // คำสั่งที่ต้องได้ผลตอนนี้เท่านั้น (ไม่เข้าคิว · ต้องออนไลน์) เช่น ตั้ง PIN (PIN ใหม่มาในคำตอบครั้งเดียว ไม่เก็บที่ไหน)
  // · อนุมัติเครื่อง · เพิ่มพนักงาน — คำตอบหาย = ผู้ใช้กดใหม่ (opId ใหม่) · ตั้ง PIN ซ้ำ = PIN ใหม่ล่าสุดเท่านั้นที่ใช้ได้
  RC.call = function (cmd, body) {
    if (!RC.me || RC.me.offline || !auth || !auth.currentUser) return Promise.resolve({ ok: false, code: 'offline', error: 'ต้องต่อเน็ตก่อน' });
    if (!/^[a-z-]{3,30}$/.test(cmd)) return Promise.resolve({ ok: false, code: 'field', error: 'คำสั่งผิดรูป' });
    var b = Object.assign({}, body || {}, { opId: newOpId() });
    return auth.currentUser.getIdToken().then(function (t) { return post('/api/rc/' + cmd, b, t); }, function () { return { ok: false, code: 'offline', error: 'ไม่มีอินเทอร์เน็ต' }; });
  };
  // ดูรูปที่อัปแล้ว: อ่านผ่าน Storage REST พร้อมบัตร (กฎ Storage ตรวจสิทธิ์ทุกครั้ง) → blob URL ในเครื่อง · ไม่ใช้ลิงก์ token ถาวร (แบบข้อ 5)
  var PATH_OK = /^[0-9a-f-]{36}\/\d{4}-\d{2}\/\d{13}-(?:[a-z0-9]{6}(?:-swap)?|fixbill)\.(jpg|webp|png)$/, urlCache = {}, photoFlight = {};
  // cache ผูกกับรุ่นตัวตน (GEN) และอายุ 10 นาที — หมดอายุ/เปลี่ยนตัวตน = revoke แล้วขอใหม่ผ่านกฎ Storage อีกครั้ง
  RC.photoOk = function (path) { return PATH_OK.test(String(path || '')); };
  var dropped = [];
  RC.photoDrop = function (path, u) { var c = urlCache[path]; if (c && (!u || c.u === u)) { dropped.push(c.u); delete urlCache[path]; } };   // รูปเสีย = ลองใหม่จากระบบ (revoke ทีหลังตอนล้าง: <img> อื่นอาจใช้ URL เดียวกันอยู่)
  RC.photoUrl = function (path) {
    if (!PATH_OK.test(String(path || ''))) return Promise.reject(new Error('path รูปผิดรูป'));
    var c = urlCache[path];
    if (c && c.gen === GEN && Date.now() - c.at < 600000) return Promise.resolve(c.u);
    if (c) { try { URL.revokeObjectURL(c.u); } catch (e) {} delete urlCache[path]; }
    if (!auth || !auth.currentUser) return Promise.reject(new Error('ยังไม่ได้เข้าสู่ระบบ'));
    var key = GEN + '|' + path; if (photoFlight[key]) return photoFlight[key];   // ขอรูปเดียวกันพร้อมกัน = ใช้คำขอเดียว (URL เดียว revoke ได้ครบ)
    var g = GEN, base = DEV ? 'http://127.0.0.1:9198' : 'https://firebasestorage.googleapis.com';
    var me = auth.currentUser, ac = typeof AbortController === 'function' ? new AbortController() : null;
    var cut = null, over = false, fp = me.getIdToken().then(function (t) {
      if (over) throw new Error('หมดเวลาแล้ว');
      if (g !== GEN || auth.currentUser !== me) throw new Error('ตัวตนเปลี่ยนแล้ว');
      return fetch(base + '/v0/b/' + encodeURIComponent(FB_CFG.storageBucket) + '/o/' + encodeURIComponent('rc/' + path) + '?alt=media', { headers: { Authorization: 'Firebase ' + t }, cache: 'no-store', credentials: 'omit', signal: ac && ac.signal });
    }).then(function (r) {
      if (!r.ok) throw new Error('เปิดรูปไม่ได้ (' + r.status + ')');
      return r.blob();
    }).then(function (b) {
      if (over) throw new Error('หมดเวลาแล้ว');   // หมดเวลาไปแล้ว = ทิ้ง (รอบใหม่อาจเขียนแคชไปแล้ว)
      if (g !== GEN || auth.currentUser !== me) throw new Error('ตัวตนเปลี่ยนแล้ว');   // คำตอบมาช้าหลังออก/เปลี่ยนคน = ทิ้ง
      var u = URL.createObjectURL(b); urlCache[path] = { u: u, at: Date.now(), gen: g }; return u;
    });
    // ทั้งขั้นตอน (บัตร+ดาวน์โหลด) ไม่จบใน 20 วิ = ล้ม · ปลดคำขอนี้ให้ลองใหม่ได้ · ผลที่มาช้าทีหลังไม่ไปปลดคำขอรอบใหม่
    var all = Promise.race([fp, new Promise(function (_, rej) { cut = setTimeout(function () { over = true; if (ac) ac.abort(); rej(new Error('โหลดรูปนานเกินไป')); }, 20000); })]);
    var end = function () { clearTimeout(cut); if (photoFlight[key] === all) delete photoFlight[key]; };
    all.then(end, end);
    return (photoFlight[key] = all);
  };
  function clearPhotoUrls() { Object.keys(urlCache).forEach(function (k) { try { URL.revokeObjectURL(urlCache[k].u); } catch (e) {} }); urlCache = {}; dropped.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) {} }); dropped = []; }

  // ---------- อ่านข้อมูล (Firestore ตรง · rules ตรวจบัตร/เครื่อง/บทบาท) ----------
  RC.db = function () { return db; };
  RC.storage = function () { return store; };

  // ---------- รูปในเครื่อง (IndexedDB · ขั้น B3b) ----------
  // ถ่ายรูป = ย่อแล้วเก็บในเครื่องก่อน (เน็ตหลุดก็ไม่หาย) · ในคำสั่งใส่ '@photo:<id>' · ตอนส่ง worker: ขอช่อง (opId ของรูปเอง) → อัปตาม upload_path → แทนด้วย path จริง
  // ช่องหมดเวลา/ถูกยกเลิกก่อนอัป = ขอช่องใหม่ (opId ใหม่) · อัปแล้วแต่คำตอบหาย = เช็กว่ามีไฟล์แล้ว (อ่านโฟลเดอร์ตัวเองได้) ไม่อัปทับ
  var IMGQ = { 'ประหยัด': { max: 900, q: 0.42 }, 'ปกติ': { max: 1100, q: 0.5 }, 'ชัด': { max: 1500, q: 0.62 } };
  RC.imgq = 'ประหยัด';
  var idbP = null;
  function idb() {
    if (idbP) return idbP;
    idbP = new Promise(function (res, rej) {
      var r = IDB.open('rc-photos', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('p', { keyPath: 'id' }); };
      r.onsuccess = function () { res(r.result); }; r.onerror = function () { idbP = null; rej(r.error); };
    });
    return idbP;
  }
  function pTx(mode, fn) {
    return idb().then(function (d) {
      return new Promise(function (res, rej) {
        var tx = d.transaction('p', mode), req = fn(tx.objectStore('p'));
        tx.oncomplete = function () { res(req ? req.result : undefined); };
        tx.onerror = tx.onabort = function () { rej(tx.error || new Error('idb')); };
      });
    });
  }
  function pGet(id) { return pTx('readonly', function (s) { return s.get(id); }); }
  function pPut(rec) { return pTx('readwrite', function (s) { return s.put(rec); }); }
  function pDel(id) { return pTx('readwrite', function (s) { return s.delete(id); }); }
  // Safari (iPhone): Blob ที่เก็บใน IndexedDB อาจอ่านไม่ได้หลังรีเฟรช/ปิดแอป → เก็บเป็น ArrayBuffer (ไบต์ล้วน) แทน · รายการเก่าที่ยังเป็น blob ใช้ต่อได้
  function toBuf(b) { return b.arrayBuffer ? b.arrayBuffer() : new Promise(function (res, rej) { var fr = new FileReader(); fr.onload = function () { res(fr.result); }; fr.onerror = fr.onabort = function () { rej(fr.error || new Error('read')); }; fr.readAsArrayBuffer(b); }); }
  // เตรียมไบต์รูปก่อนขอช่องอัป: อ่านได้จริงเท่านั้น · รายการเก่า (blob) อ่านเป็นไบต์แล้วเก็บแบบใหม่ · อ่านไม่ได้/ว่าง = ให้ถ่ายใหม่ (ไม่วนส่งซ้ำแบบเน็ตหลุด)
  function recData(rec) {
    var bad = function () { return photoErr('field', 'อ่านรูปในเครื่องไม่ได้ (เครื่องอาจล้างไฟล์) ถ่ายใหม่แล้วบันทึกอีกครั้ง'); };
    if (rec.buf instanceof ArrayBuffer) { if (!rec.buf.byteLength) throw bad(); return Promise.resolve(new Blob([rec.buf], { type: rec.type || 'image/jpeg' })); }
    if (!(rec.blob instanceof Blob) || !rec.blob.size) throw bad();
    return Promise.resolve().then(function () { return toBuf(rec.blob); }).then(function (buf) {
      if (!(buf instanceof ArrayBuffer) || !buf.byteLength) throw bad();
      rec.buf = buf; delete rec.blob;
      return pPut(rec).catch(function () {}).then(function () { return new Blob([buf], { type: rec.type || 'image/jpeg' }); });
    }, function () { throw bad(); });
  }
  // ลายนิ้วมือรูป dHash 64 บิต (15 ธ.ค. 69 กันรูปซ้ำ): ย่อเหลือ 9×8 ขาวดำ เทียบช่องติดกัน → 16 ตัวอักษร hex
  // ตัวช่วยเท่านั้น (ตัวกลางเทียบ md5 ของไฟล์เองอีกชั้น) · คิดไม่ได้ = ไม่ส่ง (อัปรูปได้ตามปกติ)
  function dhash(src) {
    try {
      // ย่อเป็น 90×80 ก่อน แล้วเฉลี่ยช่องละ 10×10 → 9×8 (ย่อทีเดียวถึง 9×8 แต่ละเบราว์เซอร์สุ่มจุดต่างกัน ลายนิ้วมือจะไม่นิ่ง)
      var c = document.createElement('canvas'); c.width = 90; c.height = 80;
      var g = c.getContext('2d'); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, 90, 80);
      var d = g.getImageData(0, 0, 90, 80).data, L = [], h = '', nib = 0, n = 0;
      for (var by = 0; by < 8; by++) for (var bx = 0; bx < 9; bx++) {
        var t = 0;
        for (var yy = 0; yy < 10; yy++) for (var xx = 0; xx < 10; xx++) { var k = ((by * 10 + yy) * 90 + bx * 10 + xx) * 4; t += d[k] * 299 + d[k + 1] * 587 + d[k + 2] * 114; }
        L.push(t);
      }
      for (var y = 0; y < 8; y++) for (var x = 0; x < 8; x++) {
        var a = L[y * 9 + x], b = L[y * 9 + x + 1];
        nib = (nib << 1) | (a > b ? 1 : 0); n++;
        if (n === 4) { h += nib.toString(16); nib = 0; n = 0; }
      }
      return /^[0-9a-f]{16}$/.test(h) ? h : null;
    } catch (e) { return null; }
  }
  function shrink(file) {
    var pf = IMGQ[RC.imgq] || IMGQ['ประหยัด'];
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), im = new Image();
      im.onload = function () {
        var s = Math.min(1, pf.max / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(im.naturalWidth * s)); c.height = Math.max(1, Math.round(im.naturalHeight * s));
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        var dh = dhash(c);
        c.toBlob(function (b) { if (b && b.size > 0 && b.size <= 2 * 1024 * 1024) { if (dh) b.__dh = dh; res(b); } else rej(new Error('ย่อรูปไม่ได้ หรือรูปใหญ่เกิน 2 MB')); }, 'image/jpeg', pf.q);
      };
      im.onerror = function () { URL.revokeObjectURL(url); rej(new Error('ไฟล์นี้ไม่ใช่รูป')); };
      im.src = url;
    });
  }
  // เพิ่มรูปจากกล้อง/อัลบั้ม → { id, ref: '@photo:id', url (ไว้โชว์ในเครื่อง) }
  RC.addPhoto = function (file) {
    if (!RC.me) return Promise.reject(new Error('ยังไม่ได้เข้าสู่ระบบ'));
    return shrink(file).then(function (blob) { return toBuf(blob).then(function (buf) { if (!(buf instanceof ArrayBuffer) || !buf.byteLength) throw new Error('เก็บรูปในเครื่องไม่ได้ ลองถ่ายใหม่'); return { blob: blob, buf: buf }; }); }).then(function (x) {
      var blob = x.blob, rec = { id: 'p' + Date.now().toString(36) + randHex(6), emp: RC.me.emp, buf: x.buf, type: 'image/jpeg', at: Date.now(), slotOp: newOpId(), slot: null, path: null, uploaded: false };
      if (blob && typeof blob.__dh === 'string') rec.dh = blob.__dh;
      return pPut(rec).then(function () { return { id: rec.id, ref: '@photo:' + rec.id, url: URL.createObjectURL(blob) }; });
    });
  };
  RC.dropPhoto = function (id) { return pDel(id).catch(function () {}); };
  var PHOTO_RE = /^@photo:(p[a-z0-9]+)$/;
  function scanPhotos(v, fn) {
    if (typeof v === 'string') { var m = PHOTO_RE.exec(v); if (m) fn(m[1]); }
    else if (Array.isArray(v)) v.forEach(function (x) { scanPhotos(x, fn); });
    else if (v && typeof v === 'object') Object.keys(v).forEach(function (k) { scanPhotos(v[k], fn); });
  }
  function photoErr(code, msg) { var e = new Error(msg); e.rc = { code: code, error: msg }; return e; }
  function uploadOne(id, token) {
    return pGet(id).then(function (rec) {
      if (!rec || rec.emp !== RC.me.emp) throw photoErr('field', 'ไม่พบรูปในเครื่อง (อาจถูกล้าง) ถ่ายใหม่แล้วบันทึกอีกครั้ง');
      if (rec.uploaded && rec.path) return rec.path;
      return recData(rec).then(function (data) {
      var slotP = rec.slot && Date.parse(rec.slot.expires_at) > Date.now() + 60000 ? Promise.resolve(rec.slot)
        : post('/api/rc/photo-slot', rec.dh ? { opId: rec.slotOp, ext: 'jpg', dh: rec.dh } : { opId: rec.slotOp, ext: 'jpg' }, token).then(function (r) {
          if (!r.ok) {
            if (r.code === 'limit' || r.code === 'field' || r.code === 'forbidden') throw photoErr(r.code, 'ขอช่องอัปรูปไม่ได้: ' + (r.error || ''));
            throw photoErr(r.code === 'offline' ? 'offline' : 'retry', r.error || 'ขอช่องอัปรูปไม่ได้');
          }
          if (Date.parse(r.expires_at) <= Date.now() + 60000) { rec.slotOp = newOpId(); rec.slot = null; return pPut(rec).then(function () { throw photoErr('retry', 'ช่องอัปรูปหมดเวลา ขอใหม่'); }); }
          rec.slot = { photo: r.photo, upload_path: r.upload_path, content_type: r.content_type, expires_at: r.expires_at };
          return pPut(rec).then(function () { return rec.slot; });
        });
      return slotP.then(function (slot) {
        var ref = store.ref(slot.upload_path);
        return ref.put(data, { contentType: slot.content_type }).then(function () { return true; }, function (e) {
          // อัปไม่ผ่าน: ไฟล์มีอยู่แล้ว (รอบก่อนอัปสำเร็จแต่คำตอบหาย) = ใช้ได้ · ไม่มีไฟล์ = ช่องหมดเวลา/ถูกยกเลิก → ขอช่องใหม่รอบหน้า
          return ref.getMetadata().then(function (m) { return !!(m && m.size === data.size); }, function () { return false; }).then(function (have) {
            if (have) return true;
            if (e && e.code === 'storage/unauthorized') { rec.slotOp = newOpId(); rec.slot = null; return pPut(rec).then(function () { throw photoErr('retry', 'ช่องอัปรูปใช้ไม่ได้แล้ว ขอใหม่'); }); }
            throw photoErr('offline', 'อัปรูปไม่สำเร็จ');
          });
        }).then(function () { rec.uploaded = true; rec.path = slot.photo; return pPut(rec).then(function () { return rec.path; }); });
      });
      });
    });
  }
  function resolvePhotos(body, token) {
    var ids = []; scanPhotos(body, function (id) { if (ids.indexOf(id) < 0) ids.push(id); });
    if (!ids.length) return Promise.resolve(body);
    var map = {};
    return ids.reduce(function (p, id) { return p.then(function () { return uploadOne(id, token).then(function (path) { map[id] = path; }); }); }, Promise.resolve())
      .then(function () {
        var sub = function (v) {
          if (typeof v === 'string') { var m = PHOTO_RE.exec(v); return m ? map[m[1]] : v; }
          if (Array.isArray(v)) return v.map(sub);
          if (v && typeof v === 'object') { var o = {}; Object.keys(v).forEach(function (k) { o[k] = sub(v[k]); }); return o; }
          return v;
        };
        return sub(body);
      });
  }

  // ---------- คิวคำสั่ง ----------
  // รายการ: { opId, cmd, body, at, tries, state: 'wait'|'fail', err, label } · ผลที่สำเร็จเก็บ 24 ชม. (ให้ @ref อ้างได้แม้สร้างทีหลัง)
  // อ้างผลรายการก่อนหน้า: ค่าในเนื้อคำสั่งเป็น '@ref:<opId>:<ช่อง>' → แทนด้วยผลจริงตอนส่ง (เช่น เปิดงานแล้วปิดงานตอนออฟไลน์)
  // ลำดับ: ส่งทีละรายการตามลำดับเข้าคิว · รายการที่ล้มหยุดเฉพาะรายการที่อ้างถึงมัน (ทุกชั้น) · คำสั่งที่ต้องพึ่งกันต้องใช้ @ref เสมอ
  var Q = [], results = {}, running = false, timer = null, backoff = 0, qOn = false;
  var REF_RE = /^@ref:([A-Za-z0-9_-]+):([a-z_]+)$/;
  function qkey() { return QKEY + (RC.me ? RC.me.emp : 'x'); }
  function qLoad() { var s = jget(qkey()) || {}; Q = Array.isArray(s.q) ? s.q : []; results = s.r && typeof s.r === 'object' ? s.r : {}; remap = s.m && typeof s.m === 'object' ? s.m : {}; }
  function snap() { return { q: Q, r: results, m: remap }; }
  // ผลที่รายการในคิว (รอ/ล้ม) ยังอ้างถึง = เก็บไว้ไม่มีกำหนด · ที่ไม่มีใครอ้างแล้วเก็บ 24 ชม.
  // บันทึกไม่ได้ (พื้นที่เต็ม) = หยุดส่งต่อทันที คืน false (สถานะในเครื่องเก่ากว่าตัวกลาง แต่ส่งซ้ำด้วย opId เดิมได้ผลเดิม จึงไม่เกิดซ้ำ)
  var halted = false;
  function qSave() {
    var now = Date.now(), keep = {}, need = held().ops;   // ผลที่ร่างในหน้าจอยังอ้าง (ฟอร์มที่ตรึง @ref) ก็เก็บไว้
    Q.forEach(function (it) { scanRefs(it.body, function (op) { need[op] = 1; }); if (it.after) need[it.after] = 1; });
    Object.keys(results).forEach(function (k) { if (need[k] || now - (results[k]._at || 0) < RESULT_KEEP) keep[k] = results[k]; });
    results = keep;
    var okSave = true;
    try { jset(qkey(), snap()); } catch (e) { okSave = false; halted = true; if (timer) clearTimeout(timer); emit('storagefail', e); }
    emit('queue', RC.queueState());
    return okSave;
  }
  // แจ้งผล (สำเร็จ/ล้ม/ทิ้ง) หลังบันทึกในเครื่องสำเร็จเท่านั้น · บันทึกไม่ได้ = เก็บไว้แจ้งตอนกด "ส่งต่อ" แล้วบันทึกได้
  var pendNotify = [];
  function afterSave(fn) { if (qSave()) fn(); else pendNotify.push(fn); }
  RC.resume = function () {
    halted = false;
    if (!qSave()) return;
    var fns = pendNotify; pendNotify = [];
    fns.forEach(function (f) { try { f(); } catch (e) { console.error(e); } });
    kick(0);
  };
  function scanRefs(v, fn) {
    if (typeof v === 'string') { var m = REF_RE.exec(v); if (m) fn(m[1], m[2]); }
    else if (Array.isArray(v)) v.forEach(function (x) { scanRefs(x, fn); });
    else if (v && typeof v === 'object') Object.keys(v).forEach(function (k) { scanRefs(v[k], fn); });
  }
  function resolveRefs(v) {
    if (typeof v === 'string') {
      var m = REF_RE.exec(v);
      if (!m) return v;
      var r = results[m[1]];
      if (!r || r[m[2]] === undefined) throw { unresolved: m[1] };
      return r[m[2]];
    }
    if (Array.isArray(v)) return v.map(resolveRefs);
    if (v && typeof v === 'object') { var o = {}; Object.keys(v).forEach(function (k) { o[k] = resolveRefs(v[k]); }); return o; }
    return v;
  }
  RC.ref = function (opId, field) { return '@ref:' + opId + ':' + field; };
  RC.isRef = function (v) { return typeof v === 'string' && REF_RE.test(v); };
  // ฟอร์มที่ตรึง @ref ไว้: แปลงเป็น id จริงตอนบันทึก (ถ้ารายการเปิดส่งสำเร็จแล้ว) · opId ที่ถูกเปลี่ยน (ส่งรูปใหม่) ตามไปให้ถูก
  var remap = {};
  RC.resolveRef = function (v) {
    var m = typeof v === 'string' ? REF_RE.exec(v) : null;
    if (!m) return v;
    var op = m[1], n = 0; while (remap[op] && n++ < 10) op = remap[op];
    var r = results[op];
    return r && r[m[2]] !== undefined ? r[m[2]] : '@ref:' + op + ':' + m[2];
  };
  // รายการที่ยังไม่ส่ง (ให้หน้าจอโชว์งานที่เพิ่งบันทึกตอนออฟไลน์) — สำเนา ห้ามแก้
  RC.pending = function () { return Q.map(function (x) { return { opId: x.opId, cmd: x.cmd, body: JSON.parse(JSON.stringify(x.body)), state: x.state, label: x.label, at: x.at }; }); };
  // ล้างรูปในเครื่องที่ไม่มีรายการในคิวอ้างถึงแล้ว และเก่ากว่า 1 วัน (ร่างที่ถ่ายแล้วไม่ได้บันทึก)
  // หน้าจอบอกว่าร่างที่เปิดอยู่ถือรูป/opId อะไร (RC.holdFn คืน { photos: [id], refs: ['@ref:…'] }) → ห้ามลบ/ห้ามล้างผล
  function held() {
    var out = { photos: {}, ops: {} };
    try { var h = RC.holdFn ? RC.holdFn() : null; if (h) { (h.photos || []).forEach(function (id) { out.photos[id] = 1; }); (h.refs || []).forEach(function (v) { var m = typeof v === 'string' ? REF_RE.exec(v) : null; if (m) { var op = m[1], n = 0; out.ops[op] = 1; while (remap[op] && n++ < 10) { op = remap[op]; out.ops[op] = 1; } } }); } } catch (e) {}
    return out;
  }
  function gcPhotos() {
    var used = held().photos; Q.forEach(function (it) { scanPhotos(it.body, function (id) { used[id] = 1; }); });
    pTx('readonly', function (s) { return s.getAllKeys(); }).then(function (keys) {
      return Promise.all((keys || []).map(function (k) {
        return used[k] ? null : pGet(k).then(function (r) {
          if (!r || Date.now() - r.at <= 864e5) return;
          var now = held().photos; Q.forEach(function (it) { scanPhotos(it.body, function (id) { now[id] = 1; }); });   // ตรวจคิว+ร่างอีกครั้งตอนจะลบ (เพิ่งเข้าคิว/ยังอยู่ในร่าง = ไม่ลบ)
          if (!now[k]) return pDel(k);
        });
      }));
    }).catch(function () {});
  }
  RC.queueState = function () {
    return { wait: Q.filter(function (x) { return x.state === 'wait'; }).length, fail: Q.filter(function (x) { return x.state === 'fail'; }), running: running, halted: halted, online: navigator.onLine !== false };
  };
  // ส่งคำสั่ง: เข้าคิวก่อนเสมอ (ปิดแอป/เน็ตหลุดแล้วไม่หาย) · คืน { opId, done: Promise(ผล) }
  // @ref ต้องชี้รายการที่อยู่ในคิวก่อนหน้า หรือผลที่ยังเก็บอยู่ (กันอ้างรายการภายหลัง/วงจร)
  var waiters = {};
  RC.send = function (cmd, body, label) {
    if (!RC.me || !qOn) throw new Error('ยังไม่ได้เข้าสู่ระบบ');
    if (!/^[a-z-]{3,30}$/.test(cmd)) throw new Error('คำสั่งผิดรูป');
    body = JSON.parse(JSON.stringify(body || {}));   // ตรึงสำเนา: ผู้เรียกแก้ object เดิมทีหลังไม่กระทบรายการในคิว (opId เดิม = payload เดิมเสมอ)
    var known = {}; Q.forEach(function (x) { known[x.opId] = 1; });
    scanRefs(body, function (op) { if (!known[op] && !results[op]) throw new Error('อ้างรายการที่ไม่มีในคิว'); });
    var it = { opId: newOpId(), cmd: cmd, body: body, at: Date.now(), tries: 0, state: 'wait', err: null, label: String(label || cmd).slice(0, 80) };
    Q.push(it);
    try { jset(qkey(), snap()); } catch (e) { Q.pop(); throw new Error('บันทึกในเครื่องไม่ได้ (พื้นที่เต็ม?) รายการนี้ยังไม่ถูกบันทึก'); }
    emit('queue', RC.queueState());
    var done = new Promise(function (res, rej) { waiters[it.opId] = { res: res, rej: rej }; });
    kick(0);
    return { opId: it.opId, done: done };
  };
  // ส่งหลายคำสั่งที่ต้องไปด้วยกัน (เช่น เปิด+ปิดงานอื่นๆ · ใส่ปลายทาง+ปิดงาน) → บันทึกลงคิวครั้งเดียว ได้ทั้งชุดหรือไม่ได้เลย
  // build(opIds) คืน [{cmd, body, label}] · อ้างรายการก่อนหน้าในชุดด้วย RC.ref(opIds[i], 'ช่อง')
  RC.sendMany = function (n, build) {
    if (!RC.me || !qOn) throw new Error('ยังไม่ได้เข้าสู่ระบบ');
    var ids = []; for (var i = 0; i < n; i++) ids.push(newOpId());
    var list = build(ids);
    if (!Array.isArray(list) || list.length !== n) throw new Error('ชุดคำสั่งผิดรูป');
    var known = {}; Q.forEach(function (x) { known[x.opId] = 1; });
    var items = list.map(function (c, k) {
      if (!/^[a-z-]{3,30}$/.test(c.cmd)) throw new Error('คำสั่งผิดรูป');
      var body = JSON.parse(JSON.stringify(c.body || {}));
      scanRefs(body, function (op) { if (!known[op] && !results[op]) throw new Error('อ้างรายการที่ไม่มีในคิว'); });
      known[ids[k]] = 1;
      // after: i = ส่งได้เมื่อรายการที่ i ในชุดสำเร็จแล้วเท่านั้น (ล้ม = ล้มตาม) เช่น ปิดงานต้องรอใส่ปลายทางสำเร็จ
      var after = (typeof c.after === 'number' && c.after >= 0 && c.after < k) ? ids[c.after] : undefined;
      return { opId: ids[k], cmd: c.cmd, body: body, after: after, at: Date.now(), tries: 0, state: 'wait', err: null, label: String(c.label || c.cmd).slice(0, 80) };
    });
    var before = Q.length;
    items.forEach(function (it) { Q.push(it); });
    try { jset(qkey(), snap()); } catch (e) { Q.length = before; throw new Error('บันทึกในเครื่องไม่ได้ (พื้นที่เต็ม?) ยังไม่ได้บันทึกรายการนี้'); }
    emit('queue', RC.queueState());
    var out = items.map(function (it) { return { opId: it.opId, done: new Promise(function (res, rej) { waiters[it.opId] = { res: res, rej: rej }; }) }; });
    kick(0);
    return out;
  };
  // ทิ้งรายการที่ล้ม (ผู้ใช้กด) — รายการที่อ้างถึงทุกชั้นถูกทิ้งด้วย
  RC.dropFailed = function (opId) {
    for (var hop = 0; remap[opId] && hop < 20; hop++) opId = remap[opId];   // รายการที่ส่งใหม่ด้วยรหัสใหม่ (รูปอัปซ้ำ) = ทิ้งตัวปัจจุบัน
    var gone = {}; gone[opId] = 1;
    var changed = true;
    while (changed) { changed = false; Q.forEach(function (it) { if (gone[it.opId]) return; if (it.after && gone[it.after]) { gone[it.opId] = 1; changed = true; return; } scanRefs(it.body, function (op) { if (gone[op] && !gone[it.opId]) { gone[it.opId] = 1; changed = true; } }); }); }
    var dropped = Q.filter(function (it) { return gone[it.opId]; });
    Q = Q.filter(function (it) { return !gone[it.opId]; });
    afterSave(function () { dropped.forEach(function (it) { settle(it.opId, null, { code: 'dropped', error: 'ยกเลิกรายการแล้ว' }); }); kick(0); });
  };
  function settle(opId, res, err) { var w = waiters[opId]; if (!w) return; delete waiters[opId]; if (err) w.rej(err); else w.res(res); }
  function kick(ms) { if (!qOn || halted) return; if (timer) clearTimeout(timer); timer = setTimeout(run, ms); }
  function qStop() {
    clearPhotoUrls();   // ออก/ถูกตัดสิทธิ์ = ทิ้งรูปที่เปิดไว้ทั้งหมด
    qOn = false; running = false; if (timer) clearTimeout(timer); timer = null;
    if (meUnsub) { try { meUnsub(); } catch (e) {} meUnsub = null; }
    Object.keys(waiters).forEach(function (k) { settle(k, null, { code: 'signedout', error: 'ออกจากระบบแล้ว' }); });
    Q = []; results = {};
  }
  // เข้าแบบออฟไลน์อยู่ แล้วเน็ตกลับมา → ขอบัตรใหม่ (เช็กเครื่องยังใช้ได้ + บทบาทปัจจุบัน) ก่อนส่งคิว
  var reFlight = null, checkSeq = 0;
  function reonline() {
    if (!RC.me || !RC.me.offline || reFlight) return reFlight;
    var g = GEN, my = ++checkSeq;
    reFlight = RC.token().then(function (r) {
      if (g !== GEN || my !== checkSeq) return;
      if (r.ok && r.token) return auth.signInWithCustomToken(r.token).then(function () { return afterSignIn(false, g, my); }).then(function (x) {
        if (g === GEN && x && x.ok) { emit('me', {}); kick(0); }
      }, function () {});
      if (r.code === 'session' || r.code === 'inactive') RC.signedOut(r);
    }).then(function () { reFlight = null; }, function () { reFlight = null; });
    return reFlight;
  }
  // ตรวจเครื่องกับตัวกลางเป็นระยะระหว่างออนไลน์ (listener ของ Firestore ไม่ตรวจ rules ใหม่เมื่อเครื่องถูกยกเลิก — ต้องตรวจเอง)
  // ทุก 5 นาที + ทุกครั้งที่เปิดแอปกลับขึ้นมา (ไม่ถี่กว่า 1 นาที) · ถูกตัด = ออก + ล้างเครื่อง
  function goOffline() { if (RC.me && !RC.me.offline) { RC.me.offline = true; emit('net', {}); } }
  // ระหว่างตรวจ = พัก worker (checking) · ผ่านแล้วจึงปล่อยคิว
  var checking = false;
  function revalidate() {
    if (!RC.me || RC.me.offline) return reonline();
    if (checking) return;
    checking = true;
    var g = GEN, my = ++checkSeq;   // การตรวจรอบใหม่ทำให้ผลของ reonline ที่ค้างอยู่กลายเป็นผลเก่า
    RC.token().then(function (r) {
      if (g !== GEN || my !== checkSeq) return;
      if (r.code === 'session' || r.code === 'inactive') { RC.signedOut(r); return; }
      if (!r.ok) goOffline();          // ตรวจไม่ได้ (เน็ต/ระบบ) → ถือว่ายังไม่ยืนยัน (worker รอ reonline)
    }).then(function () { checking = false; if (g === GEN) kick(0); }, function () { checking = false; });
  }
  var hooked = false;
  function qStart() {
    var fresh = !qOn;
    qOn = true;
    if (fresh) { qLoad(); emit('queue', RC.queueState()); gcPhotos(); }
    if (!hooked) {
      hooked = true;
      W.addEventListener('offline', function () { if (RC.me) goOffline(); });
      W.addEventListener('online', function () { backoff = 0; reonline(); kick(0); });
      document.addEventListener('visibilitychange', function () { if (!document.hidden) revalidate(); });   // กลับมาหน้าจอ = ตรวจทุกครั้งก่อนส่งคิว
      setInterval(reonline, 60000);
      setInterval(revalidate, 5 * 60000);
      RC.revalidate = revalidate;
    }
    kick(0);
  }
  var FINAL = { field: 1, forbidden: 1, not_found: 1, state: 1, odo: 1, dup_active: 1, limit: 1, op_conflict: 1, conflict: 1, need_ack: 1 };
  function fail(it, err) { it.state = 'fail'; it.err = err; afterSave(function () { settle(it.opId, null, err); emit('failed', it); }); }
  function run() {
    if (running || !RC.me || !qOn || halted) return;
    if (checking) { kick(2000); return; }                            // กำลังตรวจเครื่อง → รอผลก่อน
    if (RC.me.offline) { reonline(); kick(15000); return; }          // ยังไม่ได้ยืนยันเครื่องกับตัวกลาง → ยังไม่ส่ง
    var it = null, body = null;
    for (var i = 0; i < Q.length && !it; i++) {
      var x = Q[i];
      if (x.state !== 'wait') continue;
      if (x.after) {   // ต้องรอรายการ after สำเร็จ (ยังอยู่ในคิว = ยังไม่สำเร็จ)
        var dep = Q.find(function (y) { return y.opId === x.after; });
        if (dep && dep.state === 'fail') { fail(x, { code: 'dep', error: 'รายการก่อนหน้าส่งไม่ผ่าน (' + dep.label + ')' }); kick(0); return; }
        if (dep) continue;
        if (!results[x.after]) { fail(x, { code: 'dep', error: 'ยืนยันผลรายการก่อนหน้าไม่ได้' }); kick(0); return; }   // ไม่อยู่ในคิว + ไม่มีผลสำเร็จ = ไม่ส่ง
      }
      try { body = resolveRefs(x.body); it = x; }
      catch (e) {
        var src = e && e.unresolved ? Q.find(function (y) { return y.opId === e.unresolved; }) : null;
        if (!src || src.state === 'fail') { fail(x, { code: 'dep', error: src ? 'รายการก่อนหน้าส่งไม่ผ่าน (' + src.label + ')' : 'ไม่พบผลของรายการก่อนหน้า' }); kick(0); return; }
        // อ้างรายการที่ยังรอ (มาก่อนเสมอ) → รอให้ตัวนั้นส่งก่อน
      }
    }
    if (!it) return;
    if (!auth || !auth.currentUser) { kick(3000); return; }
    var g = GEN;
    running = true; emit('queue', RC.queueState());
    // ตรวจอีกครั้งก่อนยิงจริง: ตัวตนเปลี่ยน/กำลังตรวจเครื่อง/ยังไม่ยืนยันออนไลน์ = ยังไม่ส่ง (คำขอที่ออกไปแล้วตัวกลางตรวจสิทธิ์ในธุรกรรมเสมอ)
    var paused = function () { return g !== GEN || checking || !RC.me || RC.me.offline; };
    auth.currentUser.getIdToken().then(function (t) {
      if (paused()) return { ok: false, code: '_paused' };
      // เนื้อคำสั่งที่ส่งจริง (รูปแทนเป็น path แล้ว) ตรึงไว้ตั้งแต่ส่งครั้งแรก → ส่งซ้ำด้วย opId เดิม = payload เดิมเสมอ
      var bp = it.sentBody ? Promise.resolve(it.sentBody) : resolvePhotos(body, t).then(function (rb) {
        it.sentBody = rb; if (!qSave()) throw photoErr('_halt', 'บันทึกในเครื่องไม่ได้'); return rb;
      });
      return bp.then(function (rb) {
        if (paused()) return { ok: false, code: '_paused' };
        return post('/api/rc/' + it.cmd, Object.assign({}, rb, { opId: it.opId }), t);
      }, function (e) { return e && e.rc ? Object.assign({ ok: false }, e.rc) : { ok: false, code: 'retry', error: String(e && e.message || e) }; });
    }, function () { return { ok: false, code: 'auth', _st: 401 }; })
      .then(function (r) {
        if (g !== GEN) return;                                           // ตัวตนเปลี่ยนระหว่างรอ → ทิ้งผล (opId เดิมส่งซ้ำได้ผลเดิม)
        if (r.code === '_paused') { running = false; kick(2000); return; }
        if (r.code === '_halt') { running = false; return; }
        // รูปที่อัปไว้ใช้ไม่ได้แล้ว (ช่องถูกยกเลิก/เครื่องที่อัปหมดอายุ/ไฟล์หาย) — ตัวกลางปฏิเสธโดยไม่บันทึกอะไร (opId ไม่ถูกเก็บ)
        // → ครั้งเดียว: ล้างสถานะอัปของรูปชุดนี้ (ไฟล์ต้นฉบับยังอยู่ในเครื่อง) แล้วส่งใหม่ด้วย opId ใหม่
        if (!r.ok && r.code === 'field' && it.sentBody && !it.photoRetry && /รูป|ช่อง|เครื่องที่อัป/.test(r.error || '')) {
          var pids = []; scanPhotos(it.body, function (id) { pids.push(id); });
          if (pids.length) {
            it.photoRetry = true;
            return Promise.all(pids.map(function (id) { return pGet(id).then(function (rec) { if (rec) { rec.uploaded = false; rec.path = null; rec.slot = null; rec.slotOp = newOpId(); return pPut(rec); } }); }))
              .then(function () {
                if (g !== GEN) return;
                var oldOp = it.opId, nu = newOpId();
                Q.forEach(function (y) { y.body = JSON.parse(JSON.stringify(y.body).split('@ref:' + oldOp + ':').join('@ref:' + nu + ':')); if (y.after === oldOp) y.after = nu; });   // รายการที่อ้าง/รอตัวนี้ชี้ opId ใหม่
                remap[oldOp] = nu;
                if (waiters[oldOp]) { waiters[nu] = waiters[oldOp]; delete waiters[oldOp]; }
                it.opId = nu; delete it.sentBody; running = false;
                if (qSave()) kick(0);
              }, function () { running = false; kick(nextWait()); });
          }
        }
        running = false; it.tries++;
        if (r.ok) {
          r._at = Date.now(); results[it.opId] = r;
          Q = Q.filter(function (y) { return y !== it; }); backoff = 0;
          // บันทึกไม่ได้ → หยุด (ไม่แจ้งสำเร็จ ไม่ส่งรายการถัดไป) · แจ้งทีหลังเมื่อกด "ส่งต่อ" แล้วบันทึกได้
          afterSave(function () {
            // บันทึกว่าสำเร็จลงเครื่องแล้วจึงลบรูปในเครื่อง (อยู่บน Storage แล้ว) เฉพาะรูปที่รายการอื่นในคิว/ร่างไม่ได้ใช้
            var still = held().photos; Q.forEach(function (y) { scanPhotos(y.body, function (id) { still[id] = 1; }); });
            scanPhotos(it.body, function (id) { if (!still[id]) pDel(id).catch(function () {}); });
            settle(it.opId, r); emit('sent', { item: it, result: r }); kick(0);
          }); return;
        }
        if (r.code === 'offline' || r._st === 0) goOffline();  // เน็ตหลุดระหว่างใช้ → ต้องยืนยันเครื่องกับตัวกลางใหม่ก่อนส่งต่อ
        if (r.code === 'inactive') { RC.signedOut(r); return; }
        if (r.code === 'auth' || r.code === 'session' || r._st === 401) {
          // บัตรหมดอายุ/ถูกตัด → ขอใหม่ · เครื่องถูกยกเลิก = ออกจากระบบ · ได้บัตรใหม่แล้วยังโดนตีกลับซ้ำ = พักแบบถอยเวลา (ไม่วนถี่)
          it.authTries = (it.authTries || 0) + 1; qSave();
          return RC.token().then(function (tr) {
            if (g !== GEN) return;
            if (tr.ok && tr.token) return auth.signInWithCustomToken(tr.token).then(function () { kick(it.authTries > 2 ? nextWait() : 0); }, function () { kick(nextWait()); });
            if (tr.code === 'session' || tr.code === 'inactive') { RC.signedOut(tr); return; }
            kick(nextWait());
          });
        }
        if (FINAL[r.code]) { fail(it, { code: r.code, error: r.error || 'ส่งไม่ผ่าน' }); kick(0); return; }
        // เน็ต/ระบบขัดข้อง/ชนกัน (retry) → ส่งซ้ำด้วย opId เดิม (ได้ผลเดิม ไม่เกิดซ้ำ)
        qSave(); kick(nextWait());
      }, function () { if (g !== GEN) return; running = false; kick(nextWait()); });
  }
  function nextWait() { backoff = Math.min(backoff ? backoff * 2 : 2000, 60000); return backoff; }

  W.RC = RC;
})(window);
