/* rc-driver.js — หน้าคนขับทั้งหมด (หน้าหลัก · เริ่มงาน · ปิดงาน · จุดแวะ · เติมน้ำมัน · ยอดของฉัน)
   คุณหลิงเคาะ 9 ธ.ค. 69 "ทำหน้าตาเหมือนเดิมทุกหน้า" → ยกหน้าจอ + โค้ดหน้าจอจากแอปเดิม (rc-legacy.js / index.html เดิม) มาใช้
   ต่างจากแอปเดิมตรงที่ "บันทึก" ผ่านคิว RC.send (ตัวกลางตรวจสิทธิ์และคิดเงินเอง) แทนการเขียนฐานตรง
   - เงินที่โชว์มาจากตัวกลางเท่านั้น (total_u · amount_st · my-earnings) ไม่คิดกติกาค่าเที่ยวในเครื่อง
   - ออฟไลน์: รายการที่ยังไม่ส่งโชว์จากคิว (RC.pending) · งานที่ยังไม่ได้ id อ้างด้วย @ref (แบบ rc-home.js เดิม)
   - ข้อความจากผู้ใช้/ฐานผ่าน esc() ทุกจุดก่อนใส่ innerHTML · ไม่มีสคริปต์ในหน้า (CSP)
   แทน rc-home.js + rc-fuel.js (สองไฟล์นั้นไม่ได้โหลดแล้ว) */
(function () {
  'use strict';
  var RC = window.RC;

  /* ---------- ค่าคงที่ (แบบแอปเดิม) ---------- */
  var TYPES = ['ทั่วไป', 'ส่งสินค้า', 'รับสินค้า', 'อื่นๆ'];
  var TYPE_LABEL = { 'ทั่วไป': 'ทำงานทั่วไป', 'ส่งสินค้า': 'ส่งสินค้า', 'รับสินค้า': 'รับสินค้า', 'อื่นๆ': 'อื่นๆ' };
  var TYPE_ICON = { 'ทั่วไป': '🧰', 'ส่งสินค้า': '🚚', 'รับสินค้า': '⛏️', 'อื่นๆ': '📝' };
  var TYPE_SUB = { 'ทั่วไป': 'อยู่โรงงาน / งานจิปาถะ', 'ส่งสินค้า': 'ออกไปส่งหน้างาน', 'รับสินค้า': 'หิน หรือ ทราย', 'อื่นๆ': 'ระบุตอนปิดงาน' };
  var TYPE_PILL = { 'ทั่วไป': 't1', 'ส่งสินค้า': 't2', 'รับสินค้า': 't3', 'อื่นๆ': 't4' };
  var TWO_STEP = { 'ส่งสินค้า': 1, 'รับสินค้า': 1 };
  var MATS = ['หิน', 'ทราย'];
  var DESTS = ['โรงงาน', 'ส่งลูกค้า'];
  var TH_MONTH = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  var NEW_TYPES = [['ส่งสินค้า', '🚚'], ['รับสินค้า', '📦'], ['ทั่วไป', '🧰'], ['อื่นๆ', '✳️']];
  var STOP_LINK_HRS = 8, STOP_WORD = 'เหมางานละ ';
  var DEL_WINDOW_MS = 30 * 60 * 1000, BACK_DAYS = 3;
  // เหตุผลที่ส่งไปกับคำสั่งยกเลิก (ตัวกลางบังคับต้องมี) — คนขับไม่ต้องพิมพ์เอง แบบแอปเดิม
  var WHY_CANCEL = 'คนขับกดยกเลิกงานในหน้าปิดงาน (กดซ้ำยืนยัน)';
  var WHY_DEL = 'คนขับกดลบงานในรายการ (ภายใน 30 นาที · กดซ้ำยืนยัน)';
  var WHY_STOP = 'คนขับลบจุดแวะในหน้าปิดงาน (กดซ้ำยืนยัน)';

  /* ---------- ตัวช่วย ---------- */
  function $(id) { return document.getElementById(id); }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function today(ms) { return new Date((ms || Date.now()) + 7 * 3600e3).toISOString().slice(0, 10); }   // วันที่ไทย (ตรงกับตัวกลาง)
  function shift(ds, n) { return new Date(Date.parse(ds + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
  function ym(d) { return String(d || '').slice(0, 7); }
  function baht(n) {
    var r = Math.round((n || 0) * 100) / 100;
    return (Math.abs(r % 1) > 0.004) ? r.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : Math.round(r).toLocaleString('th-TH');
  }
  function stB(st) { return Number(st || 0) / 100; }       // สตางค์ → บาท
  function uB(u) { return Number(u || 0) / 100000; }       // total_u → บาท
  function clock(ts) { if (!ts) return '–'; var d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function fmtDate(iso) { if (!iso) return '–'; var p = String(iso).split('-'); return p[2] + '/' + p[1] + '/' + (parseInt(p[0], 10) + 543); }
  var TH_MS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];   // ตารางปีบนมือถือ (9 ธ.ค. 69 เพิ่มคอลัมน์เบิก)
  function fmtMonth(m) { var p = m.split('-'); return TH_MONTH[parseInt(p[1], 10) - 1] + ' ' + (parseInt(p[0], 10) + 543); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
  function haversine(a, b) {
    if (!a || !b || a.lat == null || b.lat == null) return null;
    var R = 6371, toR = Math.PI / 180, dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.sin(dLng / 2) * Math.sin(dLng / 2) * Math.cos(a.lat * toR) * Math.cos(b.lat * toR);
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function mapsPoint(p) { return 'https://www.google.com/maps?q=' + Number(p.lat) + ',' + Number(p.lng); }
  function mapsRouteVia(pts) {
    if (!pts || pts.length < 2) return '';
    var o = pts[0], d = pts[pts.length - 1], mid = pts.slice(1, -1).slice(0, 9);
    var u = 'https://www.google.com/maps/dir/?api=1&origin=' + Number(o.lat) + ',' + Number(o.lng) + '&destination=' + Number(d.lat) + ',' + Number(d.lng) + '&travelmode=driving';
    if (mid.length) u += '&waypoints=' + mid.map(function (p) { return Number(p.lat) + ',' + Number(p.lng); }).join('|');
    return u;
  }
  var TOAST_T = null;
  function toast(m, ms) {
    var t = $('toast'); t.textContent = m; t.classList.add('on');
    t.style.borderRadius = (String(m).indexOf('\n') >= 0 || String(m).length > 34) ? '18px' : '';
    clearTimeout(TOAST_T); TOAST_T = setTimeout(function () { t.classList.remove('on'); }, ms || 2600);
  }
  /* กดสองครั้งถึงทำจริง — ไม่ใช้ confirm() (Safari ระงับกล่องโต้ตอบได้) */
  function armBtn(btn, label, run) {
    var t = null, orig = btn.innerHTML;
    btn.onclick = function () {
      if (btn.getAttribute('data-armed') === '1') { clearTimeout(t); btn.setAttribute('data-armed', ''); btn.innerHTML = orig; run(); return; }
      btn.setAttribute('data-armed', '1'); btn.textContent = label;
      t = setTimeout(function () { btn.setAttribute('data-armed', ''); btn.innerHTML = orig; }, 4500);
    };
  }
  function tile(k, v, s, hero) { return '<div class="tile' + (hero ? ' hero' : '') + '"><div class="k">' + k + '</div><div class="v">' + v + '</div>' + (s ? '<div class="s">' + s + '</div>' : '') + '</div>'; }
  function getGeo(cb) {   // พิกัดปัจจุบัน (รอไม่เกิน 10 วิ) — ปัดทศนิยม 6 ตำแหน่ง
    if (!navigator.geolocation) { cb(null); return; }
    var done = false, t = setTimeout(function () { if (!done) { done = true; cb(null); } }, 11000);
    navigator.geolocation.getCurrentPosition(function (p) { if (done) return; done = true; clearTimeout(t); cb({ lat: Math.round(p.coords.latitude * 1e6) / 1e6, lng: Math.round(p.coords.longitude * 1e6) / 1e6 }); },
      function () { if (done) return; done = true; clearTimeout(t); cb(null); }, { enableHighAccuracy: true, timeout: 10000 });
  }
  function geoAcc(cb) {
    if (!navigator.geolocation) { cb(null); return; }
    var done = false, t = setTimeout(function () { if (!done) { done = true; cb(null); } }, 15000);
    navigator.geolocation.getCurrentPosition(function (p) { if (done) return; done = true; clearTimeout(t); cb({ lat: Math.round(p.coords.latitude * 1e6) / 1e6, lng: Math.round(p.coords.longitude * 1e6) / 1e6, acc: p.coords.accuracy || 0 }); },
      function () { if (done) return; done = true; clearTimeout(t); cb(null); }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
  }
  function lsGet(k) { try { var s = localStorage.getItem(k); return s ? JSON.parse(s) : null; } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v === null || v === undefined) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function meId() { return RC.me ? RC.me.emp : ''; }

  /* ---------- ข้อมูล ---------- */
  var S = { jobs: null, open: null, err: null, trucks: [], mats: null, places: [], cfg: {}, stops: {}, stopW: {}, fuels: null, unsub: [], on: false, tab: 'home', go: null, retry: null };
  var PHOTO_URL = {};   // '@photo:id' → blob URL (รูปที่ถ่ายในเครื่องนี้ ยังไม่ส่ง)
  function busyGuard() { if (S.jobs === null || S.open === null) { toast('กำลังโหลดข้อมูล รอสักครู่แล้วลองใหม่'); return true; } return false; }
  function start() {
    stopAll();
    var db = RC.db(), me = meId();
    S.unsub.push(db.collection('rc_config').doc('driver_trucks').onSnapshot(function (s) { S.trucks = ((s.exists && s.data().items) || []).filter(function (t) { return t && t.id; }); repaint(); }, function () {}));
    S.unsub.push(db.collection('rc_config').doc('materials').onSnapshot(function (s) { var it = (s.exists && s.data().items) || null; S.mats = Array.isArray(it) ? it.filter(function (x) { return typeof x === 'string' && x; }) : null; repaint(); }, function () {}));
    S.unsub.push(db.collection('rc_config').doc('places').onSnapshot(function (s) {
      S.places = ((s.exists && s.data().items) || []).filter(function (p) { return p && typeof p.lat === 'number' && typeof p.lng === 'number'; })
        .map(function (p) { return { id: p.id, name: String(p.name || ''), lat: p.lat, lng: p.lng, r: num(p.radius_m) || 1000, open: String(p.open_t || '').slice(0, 5), close: String(p.close_t || '').slice(0, 5) }; });
      repaint();
    }, function () {}));
    preqWatch(db, me);
    S.unsub.push(db.collection('rc_config').doc('driver_cfg').onSnapshot(function (s) { S.cfg = s.exists ? s.data() : {}; if (S.cfg.image_quality) RC.imgq = S.cfg.image_quality; }, function () {}));
    // น้ำมันของตัวเอง: เดือนนี้ + 40 วัน (เลขไมล์ครั้งก่อน) · rules: คนขับอ่านได้เฉพาะ emp_id ตัวเอง
    var from = shift(today(), -40); if (ym(today()) + '-01' < from) from = ym(today()) + '-01';
    S.unsub.push(db.collection('rc_fuel').where('emp_id', '==', me).where('fuel_date', '>=', from).onSnapshot(function (s) {
      S.fuels = s.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }); if (S.tab === 'fuel') renderFuel();
    }, function () { S.fuels = S.fuels || []; }));
  }
  function stopAll() {
    S.unsub.forEach(function (f) { try { f(); } catch (e) {} }); S.unsub = [];
    Object.keys(S.stopW).forEach(function (k) { try { S.stopW[k](); } catch (e) {} }); S.stopW = {}; S.stops = {};
    if (Y.unsub) { Y.unsub(); Y.unsub = null; }
  }

  /* งานจากฐาน → แถวแบบแอปเดิม */
  function rowJob(d) {
    var at = Date.parse(d.created_at || '') || 0;
    var r = {
      id: d.id, date: d.job_date, emp: d.emp_id, truck: d.truck_id || null, type: d.job_type, label: d.label || '', mat: d.material || '',
      bill: d.bill_no || '', dest: d.dest || '', nights: d.nights || 0, note: d.note || '', status: d.status, priced: d.priced === true, at: at,
      flatTrip: !!d.flat_trip, km: (d.km_t || 0) / 10, roadKm: d.road_km_t != null ? d.road_km_t / 10 : null,
      pay: uB(d.total_u), stopsPaySt: d.stops_pay_st || 0,
      shots: (d.photos_start || []).slice(), shotsEnd: (d.photos_end || []).slice(),
      start: { lat: num(d.start_lat), lng: num(d.start_lng), at: at },
      end: d.status === 'done' ? { lat: num(d.end_lat), lng: num(d.end_lng), at: Date.parse(d.end_at || d.closed_at || '') || 0 } : null,
      waitAt: d.wait_at ? Date.parse(d.wait_at) : null,
      sleep: d.hold_sleep || '', sleepOk: d.hold_ok || '', holdPin: num(d.hold_lat) != null && num(d.hold_lng) != null ? { lat: d.hold_lat, lng: d.hold_lng } : null,   // คำตอบ "วันนี้เลิกงาน?" + จุดที่กด (26 ธ.ค. 69)
      hold: d.hold_at ? (Date.parse(d.hold_at) || 0) : 0,   // รอลงตอนเช้า (เวลาที่กด) · ปิดงานแล้วยังคงไว้
      owned: d.priced === true && !!d.rate_snap && (['เจ้าของ', 'สมุด', 'v2'].indexOf(d.rate_snap.source) >= 0 || !!d.rate_snap.prev)
    };
    return r;
  }
  function pendRow(it, ref) {
    var b = it.body, two = !!TWO_STEP[b.job_type];
    return {
      id: ref, date: b.job_date || today(), emp: meId(), truck: b.truck_id || null, type: b.job_type, label: b.label || '', mat: b.material || '', bill: b.bill_no || '',
      dest: b.dest || '', nights: 0, note: b.note || '', status: two ? 'active' : 'done', priced: false, at: it.at, flatTrip: false, km: 0, roadKm: null,
      pay: 0, stopsPaySt: 0, shots: (b.photos_start || []).slice(), shotsEnd: [], start: { lat: num(b.start_lat), lng: num(b.start_lng), at: it.at },
      end: two ? null : { lat: null, lng: null, at: it.at }, waitAt: b.wait_at ? Date.parse(b.wait_at) : null, hold: 0, sleep: '', sleepOk: '', holdPin: null, owned: false, _pending: true, _fail: it.state === 'fail'
    };
  }
  function applyClose(r, it) {
    var b = it.body;
    r.status = 'done'; r._closing = true; r._fail = r._fail || it.state === 'fail';
    r.end = { lat: num(b.end_lat), lng: num(b.end_lng), at: it.at };
    if (b.photos_end) r.shotsEnd = b.photos_end.slice();
    if (b.bill_no) r.bill = b.bill_no; if (b.note) r.note = b.note; if (b.dest) r.dest = b.dest;
  }
  function applyReopen(r) { r.status = 'active'; r.end = null; r._closing = false; r.priced = false; r.pay = 0; r.km = 0; r.roadKm = null; }
  // รายการในคิวของงานหนึ่งใบ ตามลำดับที่กด: รอลง/ย้อนกลับ → ย้อนปิดงาน → ปิดงาน
  function applyPend(r, pi, keys) {
    function get(m) { for (var i = 0; i < keys.length; i++) if (m[keys[i]]) return m[keys[i]]; return null; }
    var h = get(pi.holdOf), o = get(pi.reopenOf), c = get(pi.closeOf);
    if (h) { var on = h.cmd === 'job-hold', hb = h.body; r.hold = on ? h.at : 0; if ((on ? hb.sleep : r.sleep) === 'site') r.nights = 0; r.sleep = on ? hb.sleep || '' : ''; r.sleepOk = ''; r._holdPend = on; r.holdPin = on && hb.hold_lat != null ? { lat: hb.hold_lat, lng: hb.hold_lng } : null; }
    if (o) applyReopen(r);
    if (c) applyClose(r, c);
  }
  /* คำสั่งที่ยังอยู่ในคิว (ยังไม่ถึงตัวกลาง) — ใช้วาดหน้าจอให้เหมือนบันทึกแล้ว */
  function pendInfo() {
    var P = RC.pending(), pi = { closeOf: {}, voidOf: {}, holdOf: {}, reopenOf: {}, rows: [], stops: [], stopVoid: {}, fuel: [] };
    P.forEach(function (it) {
      var b = it.body;
      if (it.cmd === 'job-hold' || it.cmd === 'job-unhold') { if (it.state !== 'fail') pi.holdOf[RC.resolveRef(b.job_id)] = it; }
      else if (it.cmd === 'job-reopen') { if (it.state !== 'fail') { pi.reopenOf[RC.resolveRef(b.job_id)] = it; delete pi.closeOf[RC.resolveRef(b.job_id)]; } }
      else if (it.cmd === 'job-close') { if (it.state !== 'fail') pi.closeOf[RC.resolveRef(b.job_id)] = it; }   // ปิดงานที่ส่งไม่ผ่าน = งานยังเปิดอยู่ ให้คนขับปิดใหม่ได้ (Codex r1)
      else if (it.cmd === 'job-void') { if (it.state !== 'fail') pi.voidOf[RC.resolveRef(b.job_id)] = it; }   // ยกเลิกที่ส่งไม่ผ่าน = งานยังอยู่ ต้องโชว์กลับ (Codex r1)
      else if (it.cmd === 'stop-add') pi.stops.push(it);
      else if (it.cmd === 'stop-void') pi.stopVoid[b.stop_id] = it;
      else if (it.cmd === 'fuel-add') pi.fuel.push(it);
      else if (it.cmd === 'job-open') pi.rows.push(pendRow(it, RC.ref(it.opId, 'job_id')));
    });
    return pi;
  }
  function allJobs() {
    var pi = pendInfo(), out = [], seen = {};
    function take(d) {
      if (!d || d.void || seen[d.id]) return; seen[d.id] = 1;
      if (pi.voidOf[d.id]) return;
      var r = rowJob(d); applyPend(r, pi, [d.id]); out.push(r);
    }
    (S.jobs || []).forEach(take); (S.open || []).forEach(take);
    pi.rows.forEach(function (r) {
      var rid = RC.resolveRef(r.id);
      if (pi.voidOf[r.id] || pi.voidOf[rid] || seen[rid]) return;
      applyPend(r, pi, [r.id, rid]);
      out.push(r);
    });
    return out;
  }
  function activeJob() {
    var best = null;
    allJobs().forEach(function (j) { if (j.status === 'active' && (!best || (j.at || 0) > (best.at || 0))) best = j; });
    return best;
  }
  function sorted(list) { return list.slice().sort(function (a, b) { if (a.date !== b.date) return a.date < b.date ? 1 : -1; return (b.at || 0) - (a.at || 0); }); }
  function truck(id) { if (!id) return { plate: 'ไม่ใช้รถ', size: '–', none: true }; for (var i = 0; i < S.trucks.length; i++) if (S.trucks[i].id === id) return S.trucks[i]; return { plate: '?', size: '?' }; }
  function truckLabel(t) { return t.plate + (t.size ? ' · ' + t.size : ''); }   // รายชื่อรถฝั่งคนขับยังไม่มีขนาดรถ → โชว์ทะเบียนอย่างเดียว
  function plateChip(j) { return j && j.truck ? '<span>' + esc(truck(j.truck).plate) + '</span>' : ''; }
  function mats() { var L = (S.mats && S.mats.length ? S.mats : MATS).slice(); (lsGet('rc.mats.extra.' + meId()) || []).forEach(function (m) { if (typeof m === 'string' && m && L.indexOf(m) < 0) L.push(m); }); return L; }
  function lastTruck() {
    // รถประจำที่เจ้าของผูกไว้ (หน้าตั้งค่า → รถ → คนขับประจำ) มาก่อนเสมอ เหมือนแอปเดิม — กันลงน้ำมัน/งานผิดคัน (เคยเกิด 1 ก.ย. 69)
    //   ผูกหลายคัน = ใช้คันล่าสุดถ้าอยู่ในกลุ่มรถประจำ ไม่งั้นคันแรก (Codex r1)
    var t = null; try { t = localStorage.getItem('rc.lasttruck'); } catch (e) {}
    var mine = myTrucks();
    if (mine.length) return mine.indexOf(t) >= 0 ? t : mine[0];
    if (t && S.trucks.some(function (x) { return x.id === t && x.active !== false; })) return t;
    var j = sorted(allJobs().filter(function (x) { return x.truck; }))[0];
    return j && S.trucks.some(function (x) { return x.id === j.truck && x.active !== false; }) ? j.truck : '';
  }
  function myTrucks() { return S.trucks.filter(function (x) { return x.driver_id && x.driver_id === meId() && x.active !== false; }).map(function (x) { return x.id; }); }
  function setLastTruck(id) { try { if (id) localStorage.setItem('rc.lasttruck', id); } catch (e) {} }

  /* ---------- สถานที่ ---------- */
  function placeOf(p) {
    if (!p || p.lat == null || p.lng == null) return null;
    var best = null, bd = 1e9;
    S.places.forEach(function (x) { var d = haversine(p, x) * 1000; if (d <= x.r && d < bd) { bd = d; best = x; } });
    return best;
  }
  function nearestPlace(p) { var best = null, bd = 1e9; S.places.forEach(function (x) { var d = haversine(p, x); if (d < bd) { bd = d; best = x; } }); return best ? { pl: best, km: bd } : null; }
  function placeLabel(p) {
    if (!p || p.lat == null || p.lng == null || !S.places.length) return '';
    var pl = placeOf(p); if (pl) return '📍 ' + pl.name;
    var n = nearestPlace(p);
    return '❓ ไม่ตรงสถานที่ไหน · ห่าง' + n.pl.name + ' ' + (n.km < 10 ? n.km.toFixed(1) : Math.round(n.km)) + ' กม.';
  }
  function destText(j) { var pl = (j && j.end && j.end.lat != null) ? placeOf(j.end) : null; return pl ? pl.name : (j.dest || ''); }
  function jobTitle(j) {
    if (j.label) return j.label;
    var t = TYPE_LABEL[j.type] || j.type || '';
    if (j.mat) t += ' ' + j.mat;
    var d = destText(j); if (d) t += ' → ' + d;
    return t;
  }
  function noteLine(j) { return j.note ? '<div class="jnote">📝 ' + esc(j.note) + '</div>' : ''; }

  /* ---------- จุดแวะ ---------- */
  function rowStop(d) { return { id: d.id, job: d.job_id, seq: d.seq || 0, lat: num(d.lat), lng: num(d.lng), mat: d.material || '', note: d.note || '', paySt: d.pay_st || 0, shots: (d.photos || []).slice(), at: Date.parse(d.at || d.created_at || '') || 0 }; }
  function watchStops(id) {
    if (!id || RC.isRef(id) || S.stopW[id] || !RC.me) return;
    S.stopW[id] = RC.db().collection('rc_job_stops').where('emp_id', '==', meId()).where('job_id', '==', id).onSnapshot(function (s) {
      S.stops[id] = s.docs.map(function (d) { var o = d.data(); o.id = d.id; if (o.pay_st > SEEN_RATE) SEEN_RATE = o.pay_st; return o; }).filter(function (x) { return !x.void; }).map(rowStop);
      repaint();
    }, function () { S.stops[id] = S.stops[id] || []; });
  }
  function stopsOf(j) {
    if (!j) return [];
    var pi = pendInfo(), id = RC.resolveRef(j.id);
    if (!RC.isRef(id)) watchStops(id);
    var out = (S.stops[id] || []).filter(function (t) { return !pi.stopVoid[t.id]; });
    pi.stops.forEach(function (it) {
      var b = it.body; if (b.job_id !== j.id && RC.resolveRef(b.job_id) !== id) return;
      out.push({ id: 'q:' + it.opId, job: id, seq: 999, lat: num(b.lat), lng: num(b.lng), mat: b.material || '', note: b.note || '', paySt: 0, shots: (b.photos || []).slice(), at: it.at, _pending: true, _fail: it.state === 'fail' });
    });
    return out.sort(function (a, b) { return (a.seq || 0) - (b.seq || 0) || (a.at || 0) - (b.at || 0); });
  }
  // ค่าแวะต่องาน: ตัวกลางเป็นคนตั้ง (ตามค่าตั้งของเจ้าของ) · คนขับอ่านค่าตั้งไม่ได้ → ใช้ค่าที่เห็นในจุดแวะของตัวเองล่าสุด ไม่รู้ = ไม่โชว์ตัวเลข
  var SEEN_RATE = 0;   // ค่าแวะสูงสุดที่เคยเห็นในจุดแวะของตัวเอง (รวมจุดที่ลบแล้ว)
  function stopRateTxt() {
    var best = SEEN_RATE; Object.keys(S.stops).forEach(function (k) { S.stops[k].forEach(function (t) { if (t.paySt > best) best = t.paySt; }); });
    return best > 0 ? baht(stB(best)) : '';
  }
  function stopRateWord() { var r = stopRateTxt(); return r ? STOP_WORD + r + ' บาท' : 'เหมาต่องาน'; }
  function stopsPayTxt(j) { return j.stopsPaySt > 0 ? baht(stB(j.stopsPaySt)) : ''; }
  function routePts(j) {
    var pts = [];
    if (j.start && j.start.lat != null) pts.push({ lat: j.start.lat, lng: j.start.lng });
    if (j.end && j.end.lat != null) pts.push({ lat: j.end.lat, lng: j.end.lng });
    stopsOf(j).forEach(function (t) { if (t.lat != null) pts.push({ lat: t.lat, lng: t.lng }); });
    return pts;
  }
  function routeKm(j) { var pts = routePts(j); if (pts.length < 2) return null; var d = 0; for (var i = 1; i < pts.length; i++) d += haversine(pts[i - 1], pts[i]); return Math.round(d * 10) / 10; }
  // ระยะที่ตัวกลางคิด (km_t = เส้นตรง · road_km_t = ตามถนน ถ้าคิดแล้ว)
  function kmText(j) {
    if (j.roadKm != null) return j.roadKm.toFixed(1) + ' กม.';
    if (!j.km) return '';
    return j.km.toFixed(1) + ' กม. (เส้นตรง)';
  }
  function ptLabel(p) { if (!p || p.lat == null) return 'ไม่มีพิกัด'; return placeLabel(p) || ('📍 ' + p.lat.toFixed(5) + ', ' + p.lng.toFixed(5)); }
  function buildStopsView(j, pan) {
    pan.innerHTML = '';
    var wrap = document.createElement('div'); wrap.className = 'stack'; wrap.style.gap = '8px';
    var steps = [];
    if (j.start) steps.push({ k: 'เริ่มงาน', p: j.start, at: j.start.at, shots: j.shots || [] });
    if (j.end && j.end.lat != null) steps.push({ k: (j.type === 'ส่งสินค้า' ? 'ส่งของ' : 'ปลายทาง'), p: j.end, at: j.end.at, shots: j.shotsEnd || [] });
    var ss = stopsOf(j);
    ss.forEach(function (t, i) { steps.push({ k: 'จุดแวะที่ ' + (i + 1), p: t, at: t.at, shots: t.shots || [], stop: t }); });
    var head = document.createElement('div'); head.className = 'hint'; head.style.fontWeight = '600';
    head.textContent = 'เส้นทางงานนี้ ' + steps.length + ' จุด · ' + kmText(j) + (ss.length && stopsPayTxt(j) ? ' · ค่าแวะเหมา +' + stopsPayTxt(j) + ' บาท' : '');
    wrap.appendChild(head);
    steps.forEach(function (st, n) {
      var c = document.createElement('div'); c.className = 'card pad';
      c.style.cssText = 'box-shadow:none; margin:0; background:' + (st.stop ? 'var(--ok-soft)' : 'var(--surface2)');
      var t = st.stop;
      c.innerHTML = '<div class="row" style="justify-content:space-between; align-items:flex-start; gap:8px"><div><b>' + (n + 1) + '. ' + esc(st.k) + '</b> <span class="hint">' + (st.at ? clock(st.at) + ' น.' : '') + '</span>' +
        '<div style="margin-top:2px">' + esc(ptLabel(st.p)) + '</div>' + (t ? '<div class="hint">สินค้า: ' + esc(t.mat || '–') + (t.note ? ' · ' + esc(t.note) : '') + '</div>' : '') + '</div></div>';
      var bar = document.createElement('div'); bar.style.cssText = 'display:flex; flex-wrap:wrap; gap:6px; margin-top:8px; align-items:center';
      (st.shots || []).forEach(function (u, i) { var im = photoImg(u, 'thumb', 'รูปบิล'); im.onclick = function () { zoom(st.shots, i); }; bar.appendChild(im); });
      if (!(st.shots || []).length) { var nr = document.createElement('span'); nr.className = 'hint'; nr.textContent = 'ไม่มีรูป'; bar.appendChild(nr); }
      if (st.p && st.p.lat != null) { var a = document.createElement('a'); a.className = 'btn sm ghost'; a.target = '_blank'; a.rel = 'noopener'; a.href = mapsPoint(st.p); a.textContent = '📍 ดูบนแผนที่'; bar.appendChild(a); }
      c.appendChild(bar); wrap.appendChild(c);
    });
    pan.appendChild(wrap);
  }

  /* ---------- รูป: แสดง · หมุน · กล่องดูรูป ---------- */
  var DEG = {}, ROT_AT = 0, ROT_SAID = false;
  function isPath(p) { return typeof p === 'string' && /^[0-9a-f-]{36}\//.test(p); }
  function photoId(p) { var m = /\/([^\/]+)\.(?:jpg|webp|png)$/.exec(String(p || '')); return m ? m[1] : ''; }
  function degOf(p) {
    if (!isPath(p)) return Promise.resolve(0);
    if (typeof DEG[p] === 'number') return Promise.resolve(DEG[p]);
    if (DEG[p] && DEG[p].then) return DEG[p];
    var id = photoId(p); if (!id) return Promise.resolve(0);
    var pr = RC.db().collection('rc_photos').doc(id).get().then(function (s) {
      if (DEG[p] !== pr) return typeof DEG[p] === 'number' ? DEG[p] : 0;
      var d = s.exists ? Number(s.data().deg) : 0; DEG[p] = [90, 180, 270].indexOf(d) >= 0 ? d : 0; return DEG[p];
    }, function () { if (DEG[p] === pr) DEG[p] = 0; return 0; });
    return (DEG[p] = pr);
  }
  function fitRot(im, deg) {
    if (!deg) { im.style.transform = ''; return; }
    var w = im.clientWidth, h = im.clientHeight, f = 1;
    if (w && h) f = Math.min(w / h, h / w);
    im.style.transformOrigin = 'center center'; im.style.transform = 'rotate(' + deg + 'deg) scale(' + f + ')';
  }
  function paintRot(im, src) {
    if (!isPath(src)) return;
    degOf(src).then(function (d) { if (!d) return; var go = function () { fitRot(im, d); }; if (im.complete && im.clientWidth) go(); im.addEventListener('load', go); });
  }
  function repaintRot(src) {
    var all = document.querySelectorAll('img[data-p]');
    for (var i = 0; i < all.length; i++) { if (all[i].getAttribute('data-p') !== src) continue; if (all[i].closest && all[i].closest('#lbBox')) continue; fitRot(all[i], DEG[src] || 0); }
  }
  // src = path ในถังรูป · '@photo:id' (รูปในเครื่อง) · blob/http URL
  function setImg(im, src) {
    if (src && typeof src === 'object') src = src.url || src.ref;
    if (typeof src !== 'string') return;
    if (/^@photo:/.test(src)) { if (PHOTO_URL[src]) im.src = PHOTO_URL[src]; else im.alt = 'รูปรอส่ง'; return; }
    if (!isPath(src)) { im.src = src; return; }
    im.setAttribute('data-p', src);
    RC.photoUrl(src).then(function (u) { im.src = u; }, function () { im.alt = 'เปิดรูปไม่ได้'; });
  }
  function photoImg(src, cls, alt) { var im = document.createElement('img'); if (cls) im.className = cls; im.alt = alt || 'รูป'; im.loading = 'lazy'; setImg(im, src); paintRot(im, src); return im; }
  function srcOf(x) { return x && typeof x === 'object' ? (x.url || x.ref) : x; }

  /* แถบรูปปัดซ้าย–ขวา (แบบแอปเดิม) · arr = รูปในร่าง {id,ref,url} หรือ path */
  function carousel(host, arr, counter, onChange, noZoom) {
    host.innerHTML = '';
    if (counter) $(counter).textContent = arr.length + '/3';
    if (!arr.length) return;
    var track = document.createElement('div'); track.className = 'car-track';
    arr.forEach(function (x, i) {
      var fig = document.createElement('figure');
      var im = document.createElement('img'); im.alt = 'รูปที่ ' + (i + 1); setImg(im, x);
      if (!noZoom) { im.style.cursor = 'zoom-in'; im.onclick = function () { zoom(arr, i); }; paintRot(im, srcOf(x)); }
      fig.appendChild(im);
      if (onChange) {
        var del = document.createElement('button'); del.className = 'car-del'; del.type = 'button'; del.textContent = '×'; del.title = 'ลบรูปนี้';
        del.onclick = function () { var g = arr.splice(i, 1)[0]; if (g && g.id) RC.dropPhoto(g.id); onChange(); };
        fig.appendChild(del);
      }
      track.appendChild(fig);
    });
    host.appendChild(track);
    if (arr.length > 1) {
      var dots = document.createElement('div'); dots.className = 'dots';
      arr.forEach(function (_, i) { var d = document.createElement('i'); if (i === 0) d.className = 'on'; dots.appendChild(d); });
      track.addEventListener('scroll', function () { var i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth)); for (var k = 0; k < dots.children.length; k++) dots.children[k].className = (k === i ? 'on' : ''); });
      host.appendChild(dots);
    }
  }
  var ADDING = 0;
  function addShots(files, arr, after) {
    var list = Array.prototype.slice.call(files || []);
    arr._keys = arr._keys || [];
    ADDING++;
    list.reduce(function (p, f) {
      return p.then(function () {
        if (arr.length >= 3) { toast('แนบได้สูงสุด 3 รูป'); return; }
        var key = f.name + '|' + f.size + '|' + f.lastModified;
        if (arr._keys.indexOf(key) >= 0) { toast('รูปนี้แนบไปแล้ว'); return; }
        return RC.addPhoto(f).then(function (x) {
          if (arr.length >= 3 || arr._dead) { RC.dropPhoto(x.id); return; }
          PHOTO_URL[x.ref] = x.url; arr.push(x); arr._keys.push(key); after();
        }, function (e) { toast((e && e.message) || 'เพิ่มรูปไม่ได้'); });
      });
    }, Promise.resolve()).then(function () { ADDING--; after(); }, function () { ADDING--; after(); });
  }
  function addingGuard() { if (ADDING > 0) { toast('รอเก็บรูปสักครู่…'); return true; } return false; }
  function dropShots(arr) { (arr || []).forEach(function (x) { if (x && x.id) RC.dropPhoto(x.id); }); if (arr) { arr._dead = true; } }
  function refs(arr) { return (arr || []).map(function (x) { return x.ref; }); }

  /* กล่องดูรูปใหญ่ — หมุน/ซูมได้ (แบบแอปเดิม) · รูปของตัวเองที่หมุน = จำองศาไว้ (photo-rot) */
  var lbArr = [], lbIdx = 0, lbSt = [];
  function lbCur() { return lbSt[lbIdx] || (lbSt[lbIdx] = { rot: 0, z: 1, x: 0, y: 0 }); }
  function lbFit(im, rot) {
    if (rot % 180 === 0) return 1;
    var w = im.clientWidth, h = im.clientHeight; if (!w || !h) return 1;
    var W = (im.parentNode && im.parentNode.clientWidth) || w, H = Math.round(window.innerHeight * 0.82);
    return Math.max(0.15, Math.min(1, Math.min(W / h, H / w)));
  }
  function lbPaint() {
    var tr = $('lbBox').querySelector('.car-track'); if (!tr) return;
    for (var i = 0; i < tr.children.length; i++) {
      var im = tr.children[i].querySelector('img'); if (!im) continue;
      var st = lbSt[i] || (lbSt[i] = { rot: 0, z: 1, x: 0, y: 0 });
      im.style.transformOrigin = 'center center';
      im.style.transform = 'translate(' + st.x + 'px,' + st.y + 'px) rotate(' + st.rot + 'deg) scale(' + (st.z * lbFit(im, st.rot)) + ')';
    }
    var c = lbCur(); $('lbZoomLv').textContent = Math.round(c.z * 100) + '%';
    var big = c.z > 1.01;
    tr.style.overflowX = big ? 'hidden' : 'auto'; tr.style.overflowY = big ? 'hidden' : ''; tr.style.touchAction = big ? 'none' : 'pan-x';
  }
  function canRot(src) { return isPath(src) && src.slice(0, 36) === meId(); }
  function lbSave(i) {
    var st = lbSt[i], src = lbArr[i]; if (!st || !st.touched) return;
    st.touched = false;
    if (!canRot(src) || st.rot === (DEG[src] || 0)) return;
    ROT_AT = Math.max(Date.now(), ROT_AT + 1);
    try { RC.send('photo-rot', { photo: src, deg: st.rot, at: ROT_AT }, 'จำการหมุนรูป'); } catch (e) { toast('จำการหมุนไม่ได้: ' + e.message); return; }
    DEG[src] = st.rot; repaintRot(src);
    if (!ROT_SAID) { ROT_SAID = true; toast('หมุนแล้ว — จำไว้ให้ ครั้งหน้าเปิดมาก็ตรงเลย'); }
  }
  function lbRot(step) { var s = lbCur(); s.rot = (s.rot + step + 360) % 360; s.x = 0; s.y = 0; s.touched = true; lbPaint(); }
  function lbZoomBy(mul, reset) {
    var s = lbCur();
    if (reset) { s.z = 1; s.x = 0; s.y = 0; } else { s.z = Math.max(1, Math.min(6, s.z * mul)); if (s.z <= 1.01) { s.z = 1; s.x = 0; s.y = 0; } }
    lbPaint();
  }
  function lbDist(t) { var dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY; return Math.sqrt(dx * dx + dy * dy) || 1; }
  function lbWire() {
    var tr = $('lbBox').querySelector('.car-track'); if (!tr) return;
    var pinch = 0, base = 1, lastTap = 0, drag = null;
    tr.addEventListener('touchstart', function (e) {
      if (e.touches.length === 2) { pinch = lbDist(e.touches); base = lbCur().z; drag = null; e.preventDefault(); return; }
      if (e.touches.length === 1) {
        var now = Date.now(), big = lbCur().z > 1.01;
        if (now - lastTap < 320) { lbZoomBy(big ? 1 : 2.5, big); lastTap = 0; e.preventDefault(); return; }
        lastTap = now;
        if (big) drag = { x: e.touches[0].clientX, y: e.touches[0].clientY, ox: lbCur().x, oy: lbCur().y };
      }
    }, { passive: false });
    tr.addEventListener('touchmove', function (e) {
      if (pinch && e.touches.length === 2) { var s = lbCur(); s.z = Math.max(1, Math.min(6, base * (lbDist(e.touches) / pinch))); if (s.z <= 1.01) { s.z = 1; s.x = 0; s.y = 0; } lbPaint(); e.preventDefault(); return; }
      if (drag && e.touches.length === 1) { var c = lbCur(); c.x = drag.ox + (e.touches[0].clientX - drag.x); c.y = drag.oy + (e.touches[0].clientY - drag.y); lbPaint(); e.preventDefault(); }
    }, { passive: false });
    tr.addEventListener('touchend', function () { pinch = 0; drag = null; });
    tr.addEventListener('touchcancel', function () { pinch = 0; drag = null; });
    tr.addEventListener('scroll', lbPaint);
  }
  function zoom(arr, start) {
    if (!arr || !arr.length) return;
    lbArr = arr.map(srcOf); lbIdx = start || 0;
    var box = $('lbBox'); box.innerHTML = ''; box.className = 'car';
    carousel(box, lbArr, null, null, true);
    $('lb').classList.add('on'); document.body.style.overflow = 'hidden';
    var tr = box.querySelector('.car-track');
    if (tr) {
      tr.scrollLeft = tr.clientWidth * lbIdx;
      tr.addEventListener('scroll', function () { var n = Math.round(tr.scrollLeft / Math.max(1, tr.clientWidth)); if (n !== lbIdx) { lbSave(lbIdx); lbIdx = n; } paintLbCount(); });
    }
    var one = lbArr.length < 2;
    $('lbPrev').classList.toggle('hidden', one); $('lbNext').classList.toggle('hidden', one);
    lbSt = lbArr.map(function (u) { return { rot: typeof DEG[u] === 'number' ? DEG[u] : 0, z: 1, x: 0, y: 0 }; });
    lbArr.forEach(function (u, i) { if (isPath(u) && typeof DEG[u] !== 'number') degOf(u).then(function (d) { if (lbArr[i] === u && lbSt[i] && !lbSt[i].touched) { lbSt[i].rot = d; lbPaint(); } }); });
    var ims = box.querySelectorAll('img'); for (var k = 0; k < ims.length; k++) ims[k].addEventListener('load', lbPaint);
    lbWire(); lbPaint(); paintLbCount(); $('lb').focus();
  }
  function paintLbCount() { $('lbCount').textContent = lbArr.length > 1 ? (lbIdx + 1) + ' / ' + lbArr.length : ''; }
  function lbGo(step) {
    if (lbArr.length < 2) return;
    var tr = $('lbBox').querySelector('.car-track'); if (!tr) return;
    lbSave(lbIdx);
    lbIdx = Math.min(lbArr.length - 1, Math.max(0, lbIdx + step));
    tr.scrollTo({ left: tr.clientWidth * lbIdx, behavior: 'smooth' });
    paintLbCount(); lbPaint();
  }
  function lbClose() { lbSave(lbIdx); $('lb').classList.remove('on'); document.body.style.overflow = ''; }

  /* ---------- กล่องถาม ---------- */
  function askChoice(o) {
    var box = document.createElement('div'); box.className = 'ask on'; box.id = 'askChoice';
    box.innerHTML = '<div class="ask-box"><h3></h3><div data-b style="font-size:15px; color:var(--ink2); line-height:1.55"></div>' +
      '<div class="stack" style="gap:10px; margin-top:16px"><button class="btn primary big block" data-y></button><button class="btn big block" data-n></button><button class="btn ghost block" data-c>ยกเลิก</button></div></div>';
    box.querySelector('h3').textContent = o.title;
    box.querySelector('[data-b]').innerHTML = o.body;   // body ประกอบจากข้อความที่ esc() แล้วเท่านั้น
    box.querySelector('[data-y]').textContent = o.yes;
    box.querySelector('[data-n]').textContent = o.no;
    document.body.appendChild(box); document.body.style.overflow = 'hidden';
    function close() { if (box.parentNode) box.parentNode.removeChild(box); document.body.style.overflow = ''; }
    box.querySelector('[data-y]').onclick = function () { close(); o.onYes(); };
    box.querySelector('[data-n]').onclick = function () { close(); o.onNo(); };
    box.querySelector('[data-c]').onclick = close;
  }
  var ASK_CB = null;
  function askText(title, hint, cb) {
    $('askTitle').textContent = title; $('askHint').textContent = hint; $('askInput').value = '';
    ASK_CB = cb; $('ask').classList.add('on'); setTimeout(function () { $('askInput').focus(); }, 50);
  }
  function askDone(ok) {
    var v = $('askInput').value.trim(), cb = ASK_CB;
    $('ask').classList.remove('on'); ASK_CB = null;
    if (ok && v && cb) cb(v.slice(0, 100));
  }

  /* ---------- หน้าหลัก ---------- */
  var draft = { type: 'ส่งสินค้า', mat: 'หิน', shots: [], other: '', _picked: false, _asNew: false };
  var fin = null, sDraft = null;
  function renderHome() {
    $('todayLabel').textContent = fmtDate(today());
    paintPreq();
    var box = $('liveBox');
    if (S.err) {
      box.innerHTML = ''; var p = document.createElement('p'); p.className = 'hint'; p.textContent = S.err; box.appendChild(p);
      var b = document.createElement('button'); b.className = 'btn'; b.textContent = 'ลองใหม่'; b.onclick = function () { if (S.retry) S.retry(); }; box.appendChild(b);
      paintNewGrid(false); $('homeTiles').innerHTML = ''; $('homeJobs').innerHTML = ''; return;
    }
    if (S.jobs === null || S.open === null) { box.innerHTML = '<p class="hint" style="margin:0">กำลังโหลดงานของคุณ…</p>'; paintNewGrid(false); $('homeTiles').innerHTML = ''; $('homeJobs').innerHTML = ''; return; }
    renderLive();
    var mine = sorted(allJobs().filter(function (j) { return j.date === today(); }));
    var done = mine.filter(function (j) { return j.status === 'done'; });
    var priced = done.filter(function (j) { return j.priced; });
    var wait = done.length - priced.length;
    var fee = 0; priced.forEach(function (j) { fee += j.pay; });
    $('homeTiles').innerHTML = tile('ค่าเที่ยววันนี้', baht(fee), done.length + ' งานที่ปิดแล้ว', true) + tile('รอเจ้าของใส่ราคา', wait, wait ? 'เจ้าของได้รับแจ้งแล้ว' : 'ครบทุกงาน');
    jobList($('homeJobs'), mine);
    paintNewGrid(!activeJob() && !waitGet());
  }
  function renderLive() {
    var box = $('liveBox'); box.innerHTML = '';
    var j = activeJob();
    if (!j) paintUndoClose(box);
    if (!j) { var w = waitGet(); if (w) { renderWaitCard(box, w); return; } box.insertAdjacentHTML('beforeend', '<p class="hint" style="margin:0">ยังไม่มีงานที่กำลังทำอยู่ · แตะงานที่จะเริ่ม</p>'); return; }
    if (j.hold) { renderHoldCard(box, j); return; }
    if (askOn(j)) { renderSleepAsk(box, j); return; }
    var two = !!TWO_STEP[j.type];
    var d = document.createElement('div'); d.className = 'live-card';
    d.innerHTML = '<div class="meta" style="margin:0 0 4px"><span class="pill live"><i class="dot"></i> กำลังทำงาน</span><span class="pill ' + (TYPE_PILL[j.type] || '') + '">' + esc(TYPE_LABEL[j.type] || j.type) + '</span>' + (j._pending ? '<span class="pill t4">' + (j._fail ? 'ส่งไม่ผ่าน' : 'รอส่ง') + '</span>' : '') + '</div>' +
      '<div class="jt" style="font-size:19px">' + esc(jobTitle(j)) + '</div>' +
      '<div class="meta">' + (j.mat && j.label ? '<span>' + esc(j.mat) + '</span>' : '') + plateChip(j) + '<span>' + (two ? 'ขึ้นสินค้า ' + dm(j.date) + ' เวลา ' : 'เริ่ม ') + clock(j.start && j.start.at) + ' น.</span>' +
      (j.start && j.start.lat != null ? '<a class="geo" target="_blank" rel="noopener" href="' + mapsPoint(j.start) + '">📍 จุดเริ่มต้น</a>' : '') + '</div>' + (two ? '<div class="slp-q">ลงสินค้าหรือยัง?</div>' : '');
    var b = document.createElement('button'); b.className = 'btn dark big block'; b.style.marginTop = '14px'; b.textContent = '✓ ถึงปลายทางแล้ว — ปิดงาน';
    if (two) { b.classList.add('two'); b.innerHTML = '✓ ลงสินค้าเสร็จแล้ว<small>ปิดงาน</small>'; }
    b.onclick = function () { openFinish(j); };
    d.appendChild(b);
    if (two) {
      var hb = document.createElement('button'); hb.type = 'button'; hb.className = 'btn big block hold-btn two'; hb.style.marginTop = '10px'; hb.innerHTML = '🌙 สินค้ายังอยู่บนรถ<small>พรุ่งนี้ค่อยลง</small>';
      hb.onclick = function () { holdJob(j); };
      var hh = document.createElement('p'); hh.className = 'hint'; hh.style.cssText = 'margin:8px 0 0; text-align:center';
      hh.textContent = 'กดปุ่มไหนก็ตาม ระบบเก็บพิกัดตรงที่ยืนอยู่ให้เอง';
      d.appendChild(hb); d.appendChild(hh);
    }
    box.appendChild(d);
  }

  /* ---------- รอลงตอนเช้า (คุณหลิงสั่ง 19 ธ.ค. 69) ----------
     ขึ้นของตอนเย็น ลงหน้างานเช้าวันถัดไป: กดครั้งเดียว งานยังเปิดอยู่ (นับเที่ยววันขึ้นของ) เช้ากดลงเสร็จ = ปิดงาน ใช้รูปใบชั่งใบเดิม */
  var UNLOADING = {};   // กำลังหาพิกัดเพื่อปิดงาน (กันกดซ้ำตอนหน้าจอวาดใหม่)
  var UNDO_T = null;
  function dm(iso) { var p = String(iso || '').split('-'); return p.length === 3 ? parseInt(p[2], 10) + '/' + parseInt(p[1], 10) : '–'; }
  // กด "สินค้ายังอยู่บนรถ" (คุณหลิงเคาะ 26 ธ.ค. 69): เก็บพิกัดจุดที่กดทันที แล้วถามว่าคนขับกลับบ้านหรือนอนรอหน้างาน → ส่งไปพร้อมกัน
  //   หาพิกัดไม่ได้ใน 10 วิ = บันทึกได้ตามปกติ ไม่มีพิกัด · ถามค้างไว้เกิน 15 นาที = เริ่มใหม่ (พิกัดเก่าไม่ใช่จุดที่จอดแล้ว)
  var ASKS = null, ASK_MS = 15 * 60e3;
  function askOn(j) { if (ASKS && (ASKS.k !== fdKey(j) || Date.now() - ASKS.at > ASK_MS)) ASKS = null; return !!ASKS; }
  function holdJob(j) {
    if (busyGuard()) return;
    var a = ASKS = { k: fdKey(j), at: Date.now(), geo: false, pin: null, ans: '' };
    renderLive();
    getGeo(function (p) {
      if (ASKS !== a) return;   // กดย้อนกลับ/กดใหม่ระหว่างหาพิกัด
      a.geo = true; a.pin = p || null; a.geoAt = Date.now();
      if (a.ans) holdSend(a); else if (S.tab === 'home') renderHome();
    });
  }
  function holdSend(a) {
    ASKS = null;
    var cur = allJobs().filter(function (x) { return fdKey(x) === a.k; })[0];
    if (!cur || cur.status !== 'active' || cur.hold) { renderHome(); return; }   // ปิด/กดรอลงจากที่อื่นระหว่างหาพิกัด
    var b = { job_id: RC.resolveRef(cur.id), sleep: a.ans };
    if (a.pin) { b.hold_lat = a.pin.lat; b.hold_lng = a.pin.lng; }
    try { RC.send('job-hold', b, 'สินค้ายังอยู่บนรถ'); } catch (e) { toast(e.message); renderHome(); return; }
    var f = fdOf(cur); f.end = null; f.asked = false; fdSave(cur);   // พิกัดปลายทางที่เผลอปักไว้ตอนเย็นใช้ไม่ได้
    toast(a.ans === 'site' ? 'บันทึกแล้ว ระบบจะแจ้งเจ้าของให้' : 'บันทึกแล้ว พรุ่งนี้ลงสินค้าเสร็จค่อยกดปิดงาน'); renderHome();
  }
  function renderSleepAsk(box, j) {   // ต้องเหมือน renderSleepAsk ใน rc-legacy.js (โหมดลองดูหน้าจอ)
    var a = ASKS, d = document.createElement('div'); d.className = 'live-card hold-card';
    d.innerHTML = '<div class="slp-geo' + (a.geo && a.pin ? '' : ' wait') + '">' + (!a.geo ? 'กำลังเก็บพิกัด…' : a.pin ? '✓ เก็บพิกัดแล้ว ' + clock(a.geoAt) + ' น.' : 'หาพิกัดไม่ได้ บันทึกต่อได้เลย') + '</div>' +
      '<div class="slp-q">วันนี้เลิกงาน?</div><div class="hint">ถามถึงตัวคนขับ ไม่ใช่สินค้าบนรถ</div>' +
      '<button type="button" class="slp-opt" data-a="home"><svg viewBox="0 0 38 38" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 18 19 6l14 12"/><path d="M9 16v16h20V16"/><path d="M16 32v-9h6v9"/></svg><div><b>เลิกงานกลับบ้าน</b><span>จอดรถไว้ พรุ่งนี้ค่อยไปลง</span></div></button>' +
      '<button type="button" class="slp-opt" data-a="site"><svg viewBox="0 0 38 38" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10h19v17H3z"/><path d="M22 16h7l6 6v5H22"/><circle cx="10" cy="28" r="3.2"/><circle cx="28" cy="28" r="3.2"/></svg><div><b>นอนรอที่หน้างาน</b><span>ไม่ได้กลับบ้าน รอลงตอนเช้า</span></div></button>' +
      (a.ans ? '<div class="slp-wait">กำลังเก็บพิกัด แล้วบันทึกให้เอง…</div>' : '') +
      '<button type="button" class="btn block" data-x style="margin-top:12px">↩ กดผิด ย้อนกลับ</button>';
    Array.prototype.forEach.call(d.querySelectorAll('[data-a]'), function (b) {
      b.disabled = !!a.ans;
      b.onclick = function () { if (ASKS !== a || a.ans || busyGuard()) return; a.ans = b.getAttribute('data-a'); if (a.geo) holdSend(a); else renderLive(); };
    });
    d.querySelector('[data-x]').onclick = function () { ASKS = null; renderHome(); };
    box.appendChild(d);
  }
  // แถวในการ์ดรอลง: จอดรถไว้ที่ / คนขับ
  function parkText(p) { var pl = placeOf(p); return pl ? esc(pl.name) : p.lat.toFixed(4) + ', ' + p.lng.toFixed(4); }
  function sleepRows(j) {
    return (j.holdPin ? '<div class="hold-ln"><span>จอดรถไว้ที่</span><b><a class="geo" target="_blank" rel="noopener" href="' + mapsPoint(j.holdPin) + '">' + parkText(j.holdPin) + '</a></b></div>' : '') +
      (j.sleep ? '<div class="hold-ln"><span>คนขับ</span><b>' + (j.sleep === 'site' ? 'นอนรอที่หน้างาน' : 'เลิกงานกลับบ้าน') + '</b></div>' : '') +
      (j.sleep === 'site' ? '<div class="slp-wait">' + (j.sleepOk === 'yes' ? '✓ เจ้าของยืนยันแล้ว' : j.sleepOk === 'no' ? 'เจ้าของดูแล้ว ไม่นับเป็นนอนหน้างาน' : j._holdPend ? 'รอส่งถึงเจ้าของ (รอสัญญาณเน็ต)' : 'แจ้งเจ้าของแล้ว รอยืนยัน') + '</div>' : '');
  }
  function unholdJob(j) {
    if (busyGuard()) return;
    try { RC.send('job-unhold', { job_id: RC.resolveRef(j.id) }, 'ย้อนกลับ สินค้าไม่ได้ค้างบนรถ'); } catch (e) { toast(e.message); return; }
    toast('ย้อนกลับแล้ว งานกำลังทำอยู่'); renderHome();
  }
  function renderHoldCard(box, j) {
    var late = j.date < today(), busy = !!UNLOADING[fdKey(j)];
    var d = document.createElement('div'); d.className = 'live-card hold-card';
    d.innerHTML = '<div class="meta" style="margin:0 0 6px"><span class="pill hold-pill">🌙 สินค้าอยู่บนรถ รอลง' + (late ? '' : 'พรุ่งนี้') + '</span><span class="pill ' + (TYPE_PILL[j.type] || '') + '">' + esc(TYPE_LABEL[j.type] || j.type) + '</span>' + (j._pending ? '<span class="pill t4">' + (j._fail ? 'ส่งไม่ผ่าน' : 'รอส่ง') + '</span>' : '') + '</div>' +
      '<div class="jt" style="font-size:19px">' + esc(jobTitle(j)) + '</div>' +
      '<div class="meta">' + (j.mat && j.label ? '<span>' + esc(j.mat) + '</span>' : '') + plateChip(j) + '</div>' +
      '<div class="hold-ln"><span>ขึ้นสินค้า</span><b class="num">' + dm(j.date) + ' เวลา ' + clock(j.start && j.start.at) + ' น.</b></div>' +
      sleepRows(j) +
      (late ? '<div class="hold-ask">งานนี้ขึ้นสินค้าไว้ตั้งแต่วันก่อน ลงแล้วหรือยัง? ลงเสร็จแล้วกดปุ่มข้างล่าง</div>' : '<div class="hint" style="margin-top:14px; text-align:center">พรุ่งนี้ลงสินค้าเสร็จ' + (j.sleep === 'site' ? 'ที่หน้างาน' : '') + 'แล้ว ค่อยกดปุ่มนี้</div>');
    var b = document.createElement('button'); b.type = 'button'; b.className = 'btn dark big block two'; b.style.marginTop = '14px';
    b.innerHTML = busy ? 'กำลังหาพิกัด…' : '✓ ลงสินค้าเสร็จแล้ว<small>ปิดงาน</small>'; b.disabled = busy;
    b.onclick = function () { unloadDone(j); };
    var u = document.createElement('button'); u.type = 'button'; u.className = 'btn block'; u.style.marginTop = '10px'; u.textContent = '↩ กดผิด ย้อนกลับ'; u.disabled = busy;
    u.onclick = function () { unholdJob(j); };
    var h = document.createElement('p'); h.className = 'hint'; h.style.cssText = 'margin:8px 0 0; text-align:center';
    h.textContent = 'ใช้รูปใบชั่งใบเดิมได้ ไม่ต้องถ่ายใหม่';
    d.appendChild(b); if (!(j.sleep === 'site' && j.nights > 0)) d.appendChild(u); d.appendChild(h); box.appendChild(d);   // เจ้าของนับค้างคืนแล้ว = คนขับย้อนเองไม่ได้
  }
  // ลงของเสร็จ = ปิดงาน (ไม่ต้องถ่ายรูปใหม่) · ยังถามเรื่องแวะรับของเหมือนเดิม เพราะมีผลกับค่าแวะ
  function unloadDone(j) {
    if (busyGuard()) return;
    var k = fdKey(j), f = fdOf(j);
    if (UNLOADING[k]) return;
    if (!stopsOf(j).length && !f.asked) {
      var rate = stopRateTxt();
      askChoice({
        title: 'วันนี้แวะรับของต่อไหม?',
        body: 'แวะรับสินค้าได้ <b>เหมา' + (rate ? ' ' + esc(rate) + ' บาท' : 'จ่าย') + '/งาน ไม่จำกัดจุด</b> ถ้าแวะแล้วไม่บันทึก เงินส่วนนี้จะหายไปเลย<br><br>ไม่ได้แวะก็กด "จบงานเลย" ได้ตามปกติ',
        yes: '✓ จบงานเลย ไม่ได้แวะรับของ', no: '🛑 ยังต้องแวะรับของ — บันทึกจุดแวะก่อน',
        onYes: function () { f.asked = true; fdSave(j); unloadDone(j); },
        onNo: function () { f.asked = true; fdSave(j); openFinish(j); openStop(); }
      });
      return;
    }
    UNLOADING[k] = 1; renderLive();
    getGeo(function (p) {
      delete UNLOADING[k];
      var cur = allJobs().filter(function (x) { return fdKey(x) === k; })[0];
      if (!cur || cur.status !== 'active') { renderHome(); return; }   // ปิด/ยกเลิกจากที่อื่นระหว่างหาพิกัด
      fdOf(cur).end = p ? { lat: p.lat, lng: p.lng, at: Date.now() } : null;
      finishJobNow(cur, !!p);
    });
  }
  // ลงเสร็จแล้วกดผิด: ย้อนเองได้ 30 นาที (เจ้าของใส่ราคาแล้ว / เปิดงานใหม่แล้ว = ย้อนไม่ได้)
  function paintUndoClose(box) {
    clearTimeout(UNDO_T);
    var best = null;
    allJobs().forEach(function (j) {
      if (!j.hold || j.status !== 'done' || j.owned || !j.end || !j.end.at || Date.now() - j.end.at > DEL_WINDOW_MS) return;
      if (!best || j.end.at > best.end.at) best = j;
    });
    if (!best || openedAfter(best)) return;
    var left = DEL_WINDOW_MS - (Date.now() - best.end.at);
    var d = document.createElement('div'); d.className = 'card pad'; d.style.marginBottom = '12px';
    d.innerHTML = '<div class="meta" style="margin:0 0 4px"><span class="pill t3">✓ ลงสินค้าเสร็จแล้ว</span>' + plateChip(best) + '</div><div class="jt">' + esc(jobTitle(best)) + '</div>' +
      '<div class="hint">ขึ้นสินค้า ' + dm(best.date) + ' → ลงสินค้า ' + dm(today(best.end.at)) + ' เวลา ' + clock(best.end.at) + ' น.</div>';
    var u = document.createElement('button'); u.type = 'button'; u.className = 'btn block'; u.style.marginTop = '10px'; u.textContent = '↩ กดผิด ย้อนกลับ';
    u.onclick = function () { reopenJob(best); };
    var h = document.createElement('p'); h.className = 'hint'; h.style.cssText = 'margin:6px 0 0; text-align:center'; h.textContent = 'ย้อนเองได้ถึง ' + clock(best.end.at + DEL_WINDOW_MS) + ' น. · เปิดงานใหม่แล้วย้อนไม่ได้';
    d.appendChild(u); d.appendChild(h); box.appendChild(d);
    UNDO_T = setTimeout(function () { if (S.tab === 'home' && S.on !== false) repaint(); }, Math.max(1000, left + 500));
  }
  function openedAfter(j) { return allJobs().some(function (x) { return x.id !== j.id && (x.at || 0) > j.end.at; }); }   // เปิดงานใหม่หลังปิดใบนี้แล้ว
  function reopenJob(j) {
    if (busyGuard()) return;
    if (activeJob() || (j.end && openedAfter(j))) { toast('เปิดงานใหม่ไปแล้ว ย้อนงานเก่าไม่ได้ ให้แจ้งเจ้าของย้อนให้', 4500); renderHome(); return; }
    if (!j.end || Date.now() - j.end.at > DEL_WINDOW_MS) { toast('เกิน 30 นาทีแล้ว ให้แจ้งเจ้าของย้อนให้', 4500); renderHome(); return; }
    try { RC.send('job-reopen', { job_id: RC.resolveRef(j.id) }, 'ย้อนกลับ ยังไม่ได้ลง'); } catch (e) { toast(e.message); return; }
    toast('ย้อนกลับแล้ว งานกลับไปรอลง'); renderHome();
  }
  function jobList(host, list) {
    host.innerHTML = '';
    if (!list.length) { host.innerHTML = '<div class="pad hint">ยังไม่มีรายการ</div>'; return; }
    list.forEach(function (j) {
      if (j.stopsPaySt > 0 || j.status === 'active') watchStops(RC.resolveRef(j.id));
      var row = document.createElement('div'); row.className = 'job';
      var ss = stopsOf(j), pics = (j.shots || []).concat(j.shotsEnd || []);
      ss.forEach(function (t) { pics = pics.concat(t.shots || []); });
      if (pics.length) {
        var im = photoImg(pics[0], 'thumb', 'รูปงาน'); im.title = 'ดูรูปทั้งหมด ' + pics.length + ' รูป';
        im.onclick = function () { zoom(pics, 0); }; row.appendChild(im);
      } else { var ph = document.createElement('div'); ph.className = 'thumb none'; ph.textContent = 'ไม่มีรูป'; row.appendChild(ph); }
      var body = document.createElement('div'); body.className = 'body';
      var geo = '', rp = routePts(j);
      if (rp.length > 1) geo = '<a class="geo" target="_blank" rel="noopener" href="' + esc(mapsRouteVia(rp)) + '">🗺️ เส้นทาง</a>';
      else if (j.end && j.end.lat != null) geo = '<a class="geo" target="_blank" rel="noopener" href="' + mapsPoint(j.end) + '">📍 ปลายทาง</a>';
      else if (j.start && j.start.lat != null) geo = '<a class="geo" target="_blank" rel="noopener" href="' + mapsPoint(j.start) + '">📍 ต้นทาง</a>';
      var nStop = ss.length, sp = stopsPayTxt(j);
      body.innerHTML = '<div class="jt">' + esc(jobTitle(j)) + '</div>' + noteLine(j) +
        '<div class="meta"><span class="pill ' + (TYPE_PILL[j.type] || '') + '">' + esc(TYPE_LABEL[j.type] || j.type) + '</span>' +
        (j.mat && j.label ? '<span>' + esc(j.mat) + '</span>' : '') + (j.dest && j.label ? '<span>→ ' + esc(destText(j)) + '</span>' : '') +
        (j.bill ? '<span>บิล ' + esc(j.bill) + '</span>' : '') + plateChip(j) +
        '<span class="num">' + fmtDate(j.date) + '</span>' + (j.at ? '<span>' + clock(j.at) + ' น.</span>' : '') +
        (kmText(j) ? '<span class="num"' + (j.roadKm != null ? ' title="ระยะตามถนน"' : ' title="ระยะเส้นตรงระหว่างพิกัด"') + '>' + kmText(j) + '</span>' : '') +
        (j.nights ? '<span>🌙 นอนหน้างาน ' + j.nights + ' คืน</span>' : j.sleep === 'site' && !j.sleepOk ? '<span>🌙 นอนหน้างาน รอเจ้าของยืนยัน</span>' : '') +
        (j.flatTrip && j.pay > 0 ? '<span class="pill t3">เหมาวันงานทั่วไป</span>' : '') +
        (nStop ? '<button type="button" class="pill t3" data-stopsbtn="1" style="border:0; cursor:pointer; font-family:inherit" title="กดดูรายละเอียดจุดแวะ">🛑 แวะรับ ' + nStop + ' จุด' + (sp ? ' +' + sp : '') + ' ▾</button>' : '') + geo +
        (j.status === 'active' ? (j.hold ? '<span class="pill hold-pill">🌙 สินค้าอยู่บนรถ รอลง</span>' : '<span class="pill live"><i class="dot"></i> กำลังทำงาน</span>') : '') +
        (j.hold && j.status === 'done' && j.end && j.end.at && today(j.end.at) !== j.date ? '<span>ลงสินค้า ' + dm(today(j.end.at)) + ' ' + clock(j.end.at) + ' น.</span>' : '') + '</div>';
      var amt = document.createElement('div');
      if (j._pending || j._closing) { amt.className = 'amt wait'; amt.textContent = j._fail ? 'ส่งไม่ผ่าน' : 'รอส่ง'; }
      else if (j.status === 'active') { amt.className = 'amt'; amt.textContent = '—'; }
      else if (!j.priced) { amt.className = 'amt wait'; amt.textContent = 'รอเจ้าของใส่ราคา'; }
      else { amt.className = 'amt'; amt.textContent = baht(j.pay); }
      var side = document.createElement('div'); side.style.cssText = 'display:flex; flex-direction:column; align-items:flex-end; gap:7px';
      side.appendChild(amt);
      var pan = document.createElement('div'); pan.className = 'jobedit hidden';
      row.appendChild(body); row.appendChild(side); row.appendChild(pan);
      function panShut() { pan.classList.add('hidden'); pan.innerHTML = ''; }
      var stb = body.querySelector('[data-stopsbtn]');
      if (stb) stb.onclick = function () { if (!pan.classList.contains('hidden') && pan.dataset.k === 'stops') { panShut(); return; } pan.classList.remove('hidden'); pan.dataset.k = 'stops'; buildStopsView(j, pan); };
      if (canDelJob(j)) {
        var xb = document.createElement('button'); xb.className = 'btn sm ghost'; xb.style.color = 'var(--accent)'; xb.textContent = '🗑️ ลบ';
        side.appendChild(xb); armBtn(xb, 'ลบจริงไหม? กดอีกครั้ง', function () { delJob(j); });
      }
      if (canSwapPhoto(j)) {
        var sb = document.createElement('button'); sb.className = 'btn sm ghost'; sb.textContent = '🖼️ เปลี่ยนรูป';
        side.appendChild(sb);
        sb.onclick = function () { if (!pan.classList.contains('hidden') && pan.dataset.k === 'swap') { panShut(); return; } pan.classList.remove('hidden'); pan.dataset.k = 'swap'; buildSwapPhoto('job', j, pan); };
      }
      host.appendChild(row);
    });
  }
  /* ลบงานของตัวเอง (กติกาตัวกลาง job-void: วันนี้ · 30 นาที · ยังไม่มีราคา ยกเว้นงานทั่วไป · ส่ง/รับ ต้องยังไม่ปิด) */
  function canDelJob(j) {
    if (j._fail || j._closing) return false;
    if (j.date !== today()) return false;
    if (Date.now() - (j.at || 0) > DEL_WINDOW_MS) return false;
    if (j._pending) return true;
    if (j.priced && j.type !== 'ทั่วไป') return false;
    if (TWO_STEP[j.type] && j.status !== 'active') return false;
    return true;
  }
  function delJob(j) {
    if (busyGuard()) return;
    try { RC.send('job-void', { job_id: RC.resolveRef(j.id), reason: WHY_DEL }, 'ลบงาน'); } catch (e) { toast(e.message); return; }
    if (fin && fin.id === j.id) fin = null;
    toast('ลบแล้ว — แจ้งเจ้าของแล้ว ถ้าลบผิดให้บอกเจ้าของกู้คืนให้');
    renderHome();
  }

  /* ---------- รอคิวโรงโม่ (สถานะอยู่ในเครื่องจนกว่าจะเปิดงาน · แบบแอปเดิม) ---------- */
  var WAIT_KEY = 'rc-wait-', WAIT_TICK = null;
  var WAIT_FLAG_TXT = { nogps: 'ตอนกดรอคิวจับ GPS ไม่ได้', acc: 'GPS ตอนกดรอคิวไม่แม่น', farstart: 'ตอนเริ่มงานไม่ได้อยู่ที่โรงโม่', fuel: 'มีรายการเติมน้ำมันระหว่างรอ', job: 'มีงานอื่นระหว่างรอ' };
  function isQuarry(x) { return !!x && /^โรงโม่/.test((x.name || '').trim()); }
  function waitFree() { var v = S.cfg && num(S.cfg.wait_free_h); return v != null ? v : 2; }
  function quarryNear(p) {
    if (!p || p.lat == null) return null;
    var best = null, bd = 1e12;
    S.places.forEach(function (x) { if (!isQuarry(x)) return; var d = haversine(p, x) * 1000; if (d < bd) { bd = d; best = x; } });
    return best ? { place: best, d: bd, inside: bd <= best.r } : null;
  }
  function waitGet() { if (!RC.me) return null; var w = lsGet(WAIT_KEY + meId()); return w && typeof w.at === 'number' ? w : null; }
  function waitSet(w) { if (RC.me) lsSet(WAIT_KEY + meId(), w || null); }
  function hmAt(ts, hm) { var d = new Date(ts), p = (hm || '').split(':'); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), +p[0] || 0, +p[1] || 0).getTime(); }
  function waitFromOf(at, pl) { return (pl && pl.open) ? Math.max(at, hmAt(at, pl.open)) : at; }
  function waitMins(from, until, pl) {
    if (!from || !until) return 0;
    var u = until;
    if (pl && pl.close) { var c = hmAt(from, pl.close); if (c > from && u > c) u = c; }
    var eod = hmAt(from, '24:00'); if (u > eod) u = eod;
    return Math.max(0, Math.floor((u - from) / 60000));
  }
  function hmTxt(mins) { mins = Math.max(0, Math.floor(mins || 0)); return Math.floor(mins / 60) + ':' + pad(mins % 60); }
  function paintNewGrid(show) {
    var g = $('newGrid'); if (!g) return;
    g.classList.toggle('hidden', !show);
    if (!show || g.children.length) return;
    NEW_TYPES.forEach(function (x) {
      var b = document.createElement('button'); b.type = 'button'; b.dataset.t = x[0];
      b.innerHTML = '<span>' + (TYPE_ICON[x[0]] || x[1]) + '</span>' + esc(x[0] === 'ทั่วไป' ? 'งานทั่วไป' : (TYPE_LABEL[x[0]] || x[0]));
      b.onclick = function () { tapNewType(x[0], b); };
      g.appendChild(b);
    });
  }
  function tapNewType(t, btn) {
    if (busyGuard()) return;
    if (t !== 'รับสินค้า' || !S.places.some(isQuarry)) { openNew(t); return; }
    var keep = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span>⏳</span>กำลังจับพิกัด…';
    geoAcc(function (pos) {
      btn.disabled = false; btn.innerHTML = keep;
      var q = pos ? quarryNear(pos) : null;
      if (pos && q && q.inside && pos.acc <= 1000) {
        askChoice({ title: '📍 อยู่ที่ ' + q.place.name, body: 'รับสินค้าที่โรงโม่ — ตอนนี้เป็นแบบไหน', yes: '⏱️ ยังรอคิว — เริ่มนับเวลารอ', no: '🧾 ได้ใบชั่งแล้ว — เริ่มงานเลย',
          onYes: function () { waitStart(pos, q.place, ''); }, onNo: function () { openNew(t); } });
        return;
      }
      if (!pos || pos.acc > 1000) {
        askChoice({ title: '❓ จับพิกัดไม่ได้', body: 'ถ้ากำลังรอคิวที่โรงโม่ เริ่มนับได้ แต่<b>เจ้าของจะตรวจก่อน</b>คิดค่ารอ<br>ออกไปที่โล่งแล้วลองใหม่ จะจับได้ง่ายกว่า',
          yes: '⏱️ รอคิวที่โรงโม่ — เริ่มนับ (เจ้าของตรวจ)', no: 'เริ่มงานรับสินค้าเลย',
          onYes: function () { waitStart(pos, (pos && q) ? q.place : null, pos ? 'acc' : 'nogps'); }, onNo: function () { openNew(t); } });
        return;
      }
      if (q && q.d <= 15000) {
        askChoice({ title: '⛔ ยังไม่ถึงโรงโม่', body: 'ตอนนี้ห่าง' + esc(q.place.name) + ' <b>' + (q.d / 1000).toFixed(1) + ' กม.</b><br>ยังไม่เริ่มนับเวลารอ — ถึงโรงโม่แล้วค่อยแตะ "รับสินค้า" ใหม่',
          yes: 'เริ่มงานรับสินค้าเลย (ไม่ได้รอคิว)', no: 'ปิด — ถึงแล้วค่อยกดใหม่', onYes: function () { openNew(t); }, onNo: function () {} });
        return;
      }
      openNew(t);
    });
  }
  function waitStart(pos, pl, flag) {
    var at = Date.now();
    waitSet({ at: at, from: waitFromOf(at, pl), lat: pos ? pos.lat : null, lng: pos ? pos.lng : null, place: pl ? pl.id : null, name: pl ? pl.name : '', open: pl ? pl.open : '', close: pl ? pl.close : '', flag: flag || '' });
    toast('เริ่มนับเวลารอคิวแล้ว — โหลดเสร็จได้ใบชั่ง ค่อยกดเริ่มงาน', 3500);
    renderHome();
  }
  function waitCardHtml(w) {
    var pl = { open: w.open, close: w.close };
    var mins = waitMins(w.from || w.at, Date.now(), pl), before = Date.now() < (w.from || w.at);
    return '<div class="meta" style="margin:0 0 4px"><span class="pill t3">⏱️ รอคิวโหลด</span></div>' +
      '<div class="jt" style="font-size:19px">' + (w.name ? '📍 ' + esc(w.name) : '❓ ไม่รู้ว่าโรงโม่ไหน') + '</div>' +
      '<div class="hint">ถึง ' + clock(w.at) + ' น.' + (w.flag ? '' : ' · ✓ ตรงโรงโม่') + '</div>' +
      '<div class="wt">' + hmTxt(mins) + ' <span style="font-size:18px">ชม.</span></div>' +
      ((w.from || w.at) > w.at ? '<div class="hint" style="margin-top:6px; background:var(--surface); border-radius:10px; padding:8px 10px">🕖 โรงโม่เปิด ' + esc(w.open) + ' น. — <b>เริ่มนับตั้งแต่ ' + clock(w.from) + '</b>' + (before ? ' (ยังไม่ถึงเวลา)' : '') + '</div>' : '') +
      '<div class="hint" style="margin-top:4px">ฟรี ' + esc(waitFree()) + ' ชม. แรก</div>' +
      (w.flag ? '<div class="card pad" style="box-shadow:none; margin-top:8px; background:var(--warn-soft); color:var(--warn)">⚠️ ' + esc(WAIT_FLAG_TXT[w.flag] || w.flag) + ' — นับเวลาไว้ให้แล้ว <b>เจ้าของจะตรวจก่อนคิดค่ารอ</b></div>' : '');
  }
  function renderWaitCard(box, w) {
    var d = document.createElement('div'); d.className = 'wait-card'; d.id = 'waitCard';
    d.innerHTML = waitCardHtml(w);
    var b = document.createElement('button'); b.className = 'btn primary big block'; b.style.marginTop = '12px';
    b.textContent = '✓ โหลดเสร็จ ได้ใบชั่งแล้ว — เริ่มงานรับสินค้า'; b.onclick = function () { openNew('รับสินค้า'); };
    var c = document.createElement('button'); c.className = 'btn ghost sm block'; c.style.marginTop = '8px'; c.textContent = 'ยกเลิก ไม่ได้รอแล้ว';
    armBtn(c, 'กดอีกครั้ง = ยกเลิกการนับเวลารอ', function () { waitSet(null); toast('ยกเลิกการนับเวลารอแล้ว'); renderHome(); });
    d.appendChild(b); d.appendChild(c); box.appendChild(d);
    clearInterval(WAIT_TICK);
    WAIT_TICK = setInterval(function () {
      var el = $('waitCard'), ww = waitGet();
      if (!el || !ww) { clearInterval(WAIT_TICK); WAIT_TICK = null; return; }
      var keep = [].slice.call(el.querySelectorAll('button'));
      el.innerHTML = waitCardHtml(ww); keep.forEach(function (x) { el.appendChild(x); });
    }, 30000);
  }
  function waitFlagsAtStart(w, pos) {
    var f = (w.flag || '').split(',').filter(Boolean);
    var pl = null; S.places.forEach(function (x) { if (x.id === w.place) pl = x; });
    if (pl && pos && pos.lat != null && haversine(pos, pl) * 1000 > pl.r && f.indexOf('farstart') < 0) f.push('farstart');
    var fuelAfter = (S.fuels || []).some(function (x) { return !x.void && Date.parse(x.created_at || '') > w.at; }) || RC.pending().some(function (x) { return x.cmd === 'fuel-add' && x.at > w.at; });
    if (fuelAfter) f.push('fuel');
    if (allJobs().some(function (x) { return x.at && x.at > w.at; })) f.push('job');
    return f.filter(function (x) { return /^[a-z]{1,20}$/.test(x); }).slice(0, 8).join(',');
  }

  /* ---------- เริ่มงานใหม่ ---------- */
  function buildChoices() {
    var el = $('typeChoices'); el.innerHTML = '';
    TYPES.forEach(function (t) {
      var b = document.createElement('button'); b.className = 'choice'; b.type = 'button'; b.dataset.t = t;
      b.innerHTML = '<span class="ic">' + TYPE_ICON[t] + '</span>' + esc(TYPE_LABEL[t]) + '<small>' + esc(TYPE_SUB[t]) + '</small>';
      b.onclick = function () { draft.type = t; paintNew(); };
      el.appendChild(b);
    });
    buildMatChips();
    var dc = $('destChips'); dc.innerHTML = '';
    DESTS.forEach(function (d) {
      var b = document.createElement('button'); b.className = 'chip'; b.type = 'button'; b.textContent = d; b.dataset.d = d;
      b.onclick = function () { if (fin) { fdOf(fin).dest = d; fdSave(fin); paintDest(); } };
      dc.appendChild(b);
    });
  }
  function matChipsInto(mc, picked, onPick) {
    mc.innerHTML = '';
    mats().forEach(function (m) {
      var b = document.createElement('button'); b.className = 'chip'; b.type = 'button'; b.textContent = m; b.dataset.m = m;
      b.onclick = function () { onPick(m); }; mc.appendChild(b);
    });
    var add = document.createElement('button'); add.className = 'chip'; add.type = 'button'; add.textContent = '＋ เพิ่มสินค้า'; add.style.borderStyle = 'dashed';
    add.onclick = function () {
      askText('เพิ่มสินค้า', 'เช่น ลูกรัง · บล็อค · ท่อ · เสาไฟฟ้า', function (n) {
        // รายชื่อสินค้ากลางแก้ได้เฉพาะเจ้าของ/แอดมิน → คนขับเพิ่มได้ในเครื่องนี้ (ส่งชื่อไปกับงานนี้ตามที่พิมพ์)
        var L = lsGet('rc.mats.extra.' + meId()) || []; if (L.indexOf(n) < 0 && mats().indexOf(n) < 0) { L.push(n); lsSet('rc.mats.extra.' + meId(), L.slice(-30)); }
        onPick(n); toast('เพิ่ม "' + n + '" แล้ว ครั้งหน้าเลือกได้เลย (ในมือถือเครื่องนี้)');
      });
    };
    mc.appendChild(add);
  }
  function paintMatPressed(mc, picked) { var c = mc.children; for (var i = 0; i < c.length; i++) if (c[i].dataset.m) c[i].setAttribute('aria-pressed', c[i].dataset.m === picked ? 'true' : 'false'); }
  function buildMatChips() { matChipsInto($('matChips'), draft.mat, function (m) { draft.mat = m; if (mats().indexOf(m) >= 0 && !$('matChips').querySelector('[data-m="' + CSS.escape(m) + '"]')) buildMatChips(); paintNew(); }); }
  function fillSelect(el, items, valFn, labFn, keep) {
    var cur = keep ? el.value : null; el.innerHTML = '';
    items.forEach(function (it) { var o = document.createElement('option'); o.value = valFn(it); o.textContent = labFn(it); el.appendChild(o); });
    if (cur) { for (var i = 0; i < el.options.length; i++) if (el.options[i].value === cur) { el.value = cur; break; } }
  }
  function activeTrucks(keepId) { return S.trucks.filter(function (t) { return t.active !== false || t.id === keepId; }); }
  function fillTruckSel(reset) {
    var sel = $('fTruck'), cur = reset ? null : sel.value, i;
    fillSelect(sel, activeTrucks(), function (t) { return t.id; }, truckLabel);
    if (draft.type === 'ทั่วไป') { var o = document.createElement('option'); o.value = ''; o.textContent = 'ไม่ได้ใช้รถ'; sel.insertBefore(o, sel.firstChild); }
    for (i = 0; i < sel.options.length; i++) if (sel.options[i].value === cur) { sel.value = cur; return; }
    var def = lastTruck();
    if (def) sel.value = def;
    else if (sel.options.length) sel.value = sel.options[sel.options.length - 1].value;
  }
  function refreshCar1() { carousel($('car1'), draft.shots, 'cnt1', refreshCar1); paintNew(); }
  function paintNew() {
    var W = waitGet(), wb = $('waitSumNew');
    var on = !!W && draft.type === 'รับสินค้า';
    wb.classList.toggle('hidden', !on);
    if (on) wb.innerHTML = '<div class="row" style="justify-content:space-between"><b>⏱️ รอคิว' + (W.name ? ' ' + esc(W.name) : '') + '</b><span class="num" style="font-size:19px; font-weight:600">' + hmTxt(waitMins(W.from || W.at, Date.now(), { open: W.open, close: W.close })) + ' ชม.</span></div><div class="hint">ถึง ' + clock(W.at) + ' น. → เวลารอหยุดตอนกดเริ่มงาน</div>';
    $('typeBox').classList.toggle('hidden', !!draft._picked);
    $('typePicked').classList.toggle('hidden', !draft._picked);
    $('typePickedPill').className = 'pill ' + (TYPE_PILL[draft.type] || '');
    $('typePickedPill').textContent = (TYPE_ICON[draft.type] || '') + ' ' + (TYPE_LABEL[draft.type] || draft.type);
    var el = $('typeChoices').children;
    for (var i = 0; i < el.length; i++) el[i].setAttribute('aria-pressed', el[i].dataset.t === draft.type ? 'true' : 'false');
    var hasMat = draft.type === 'รับสินค้า' || draft.type === 'ส่งสินค้า';
    $('matBox').classList.toggle('hidden', !hasMat);
    $('otherBox').classList.toggle('hidden', draft.type !== 'อื่นๆ');
    paintMatPressed($('matChips'), draft.mat);
    var two = !!TWO_STEP[draft.type];
    fillTruckSel(false);
    $('truckHint').textContent = draft.type === 'ทั่วไป' ? 'ถ้าวันนี้ไม่ได้ขับรถ เลือก "ไม่ได้ใช้รถ" ได้' : '';
    $('shot1Label').textContent = draft.type === 'รับสินค้า' ? 'รูปใบชั่ง / บิลตอนรับของ' : draft.type === 'ส่งสินค้า' ? 'รูปบิล / ใบส่งของ' : 'รูปประกอบ (ถ้ามี)';
    $('shot1Req').innerHTML = two ? (draft.shots.length ? '<span style="color:var(--ok); font-weight:600">✓ แนบรูปแล้ว</span>' : '<span style="color:var(--accent); font-weight:600">* ต้องมีอย่างน้อย 1 รูป ถึงจะเริ่มงานได้</span>') : 'แนบหรือไม่แนบก็ได้';
    $('btnStart').textContent = two ? '📍 เริ่มงาน — ปักจุดเริ่มต้น' : '✓ บันทึกงานนี้';
    $('startHint').textContent = two ? 'ปักพิกัดต้นทางแล้วออกรถได้เลย ค่อยมากดปิดงานตอนถึงปลายทาง' : 'งานประเภทนี้บันทึกจบในครั้งเดียว';
    $('dateLabel').textContent = fmtDate($('fDate').value);
    paintBusy();
  }
  function paintBusy() {
    var b = activeJob();
    $('busyWarn').classList.toggle('hidden', !b);
    if (b) {
      $('busyWarnText').innerHTML = esc(jobTitle(b)) + ' · เริ่ม ' + clock(b.start && b.start.at) + ' น.<br>ปิดงานใบนี้ก่อน ถึงจะเปิดงานใหม่ได้';
      $('btnStart').textContent = '✓ ไปปิดงานที่ค้างก่อน';
      $('startHint').textContent = 'กดแล้วพาไปหน้าปิดงานของใบที่ค้างอยู่';
    }
    return b;
  }
  function openNew(t) {
    if (busyGuard()) return;
    dropShots(draft.shots);
    draft.shots = []; draft.other = ''; draft._asNew = false; draft._picked = false;
    if (t && TYPE_LABEL[t]) { draft.type = t; draft._picked = true; }
    if (!draft.mat) draft.mat = mats()[0] || '';
    $('fOther').value = '';
    buildMatChips();
    $('fDate').max = today(); $('fDate').min = shift(today(), -BACK_DAYS); $('fDate').value = today();
    refreshCar1(); fillTruckSel(true);
    paintNew(); nav('new');
  }
  function startJob() {
    var busyJob = activeJob();
    if (busyJob) { toast('ยังมีงานค้างอยู่ ปิดงานนั้นก่อนถึงจะเปิดงานใหม่ได้'); openFinish(busyJob); return; }
    if (addingGuard()) return;
    var two = !!TWO_STEP[draft.type];
    if (draft.type === 'อื่นๆ') { draft.other = $('fOther').value.trim(); if (!draft.other) { toast('งานอื่นๆ ต้องระบุก่อนว่าทำอะไร'); $('fOther').focus(); return; } }
    if (two && !draft.shots.length) {
      toast(draft.type === 'รับสินค้า' ? 'ต้องแนบรูปใบชั่ง/บิลอย่างน้อย 1 รูปก่อน' : 'ต้องแนบรูปบิล/ใบส่งของอย่างน้อย 1 รูปก่อน');
      $('car1').scrollIntoView({ behavior: 'smooth', block: 'center' }); return;
    }
    var date = $('fDate').value;
    if (!date || date > today() || date < shift(today(), -BACK_DAYS)) { toast('ลงงานย้อนหลังได้ไม่เกิน ' + BACK_DAYS + ' วัน — เลือกวันใหม่'); $('fDate').value = today(); paintNew(); return; }
    var tv = $('fTruck').value;
    if (draft.type !== 'ทั่วไป' && !tv) { toast('เลือกรถที่ใช้ก่อน'); $('fTruck').focus(); return; }
    var WT = draft.type === 'รับสินค้า' ? waitGet() : null;
    if (draft.type === 'รับสินค้า' && !draft._asNew && !WT) { var prevJob = stopCandidate(tv, date); if (prevJob) { askStopOrNew(prevJob); return; } }
    draft._asNew = false;
    var b = { job_type: draft.type, job_date: date };
    if (tv) b.truck_id = tv;
    if (two) { if (draft.mat) b.material = draft.mat; }
    else { b.label = draft.type === 'อื่นๆ' ? draft.other : TYPE_LABEL[draft.type]; }
    if (draft.shots.length) b.photos_start = refs(draft.shots);
    if (tv) setLastTruck(tv);
    if (!two) {
      var o;
      try {
        if (draft.type === 'อื่นๆ') o = RC.sendMany(2, function (ids) { return [{ cmd: 'job-open', body: b, label: 'บันทึกงานอื่นๆ' }, { cmd: 'job-close', body: { job_id: RC.ref(ids[0], 'job_id') }, label: 'ปิดงานอื่นๆ' }]; })[0];
        else o = RC.send('job-open', b, 'บันทึก' + draft.type);
      } catch (e) { toast(e.message); return; }
      draft.shots = [];
      toast(navigator.onLine === false ? 'บันทึกแล้ว — จะส่งให้เจ้าของเองเมื่อมีเน็ต' : 'บันทึกแล้ว — ส่งให้เจ้าของใส่ค่าเที่ยว');
      if (draft.type === 'ทั่วไป' && o && o.done) o.done.then(function (r) {   // ค่าแรงทั่วไป: ตัวกลางคิดให้ (ยอดจากตัวกลาง)
        if (r && r.priced === true) toast(r.price_st > 0 ? 'บันทึกแล้ว ' + baht(stB(r.price_st)) + ' บาท' : 'บันทึกแล้ว — วันนี้ลงค่าแรงงานทั่วไปไปแล้ว งานนี้จึงไม่บวกเพิ่ม');
      }, function () {});
      nav('home'); return;
    }
    $('btnStart').disabled = true; $('btnStart').textContent = 'กำลังหาพิกัด…';
    getGeo(function (pos) {
      $('btnStart').disabled = false;
      if (pos) { b.start_lat = pos.lat; b.start_lng = pos.lng; }
      if (WT) {
        if (Date.now() - WT.at < 24 * 3600e3) {   // ตัวกลางรับเวลารอคิวไม่เกิน 24 ชม.
          b.wait_at = new Date(WT.at).toISOString(); b.wait_from = new Date(Math.max(WT.at, WT.from || WT.at)).toISOString();
          if (WT.lat != null && WT.lng != null) { b.wait_lat = WT.lat; b.wait_lng = WT.lng; }
          if (WT.place && S.places.some(function (p) { return p.id === WT.place; })) b.wait_place = WT.place;
          var fl = waitFlagsAtStart(WT, pos); if (fl) b.wait_flag = fl;
        } else toast('นับเวลารอเกิน 24 ชม. — ระบบไม่บันทึกเวลารอของรอบนี้ (แจ้งเจ้าของ)', 5000);
      }
      try { RC.send('job-open', b, 'เปิดงาน' + draft.type); } catch (e) { toast(e.message); paintNew(); return; }
      if (WT) waitSet(null);
      draft.shots = [];
      toast(pos ? 'เริ่มงานแล้ว ปักจุดเริ่มต้นเรียบร้อย' : 'เริ่มงานแล้ว (ปักพิกัดไม่ได้ ค่อยปักตอนปิดงาน)');
      nav('home');
    });
  }
  /* รับของต่อจากงานส่งที่เพิ่งปิด = จุดแวะของงานเดิม (17 ก.ย. 2569 แอปเดิม) */
  function stopCandidate(tv, date) {
    if (!RC.me || date !== today()) return null;
    var best = null;
    allJobs().forEach(function (o) {
      if (o.status !== 'done' || !TWO_STEP[o.type] || o.date !== date || o._pending) return;
      if (tv && o.truck && o.truck !== tv) return;
      var at = (o.end && o.end.at) || 0;
      if (!at || Date.now() - at > STOP_LINK_HRS * 3600e3) return;
      if (!best || at > best.end.at) best = o;
    });
    return best;
  }
  function askStopOrNew(prev) {
    askChoice({
      title: 'รับของต่อจากงานที่เพิ่งส่งใช่ไหม?',
      body: 'งานที่เพิ่งปิด: <b>' + esc(jobTitle(prev)) + '</b><br>ปิดงานเมื่อ ' + clock(prev.end.at) + ' น.' + (prev.truck ? ' · ' + esc(truck(prev.truck).plate) : '') + '<br><br>' +
        'ถ้าใช่ ระบบจะบันทึกเป็น <b>จุดแวะรับสินค้า</b> ของงานนั้น <b>(ค่าแวะ' + esc(stopRateWord()) + ')</b> ไม่ต้องเปิดงานใหม่',
      yes: '✅ ใช่ — เป็นจุดแวะของงานเดิม', no: 'ไม่ใช่ — เปิดงานรับสินค้าใหม่',
      onYes: function () { saveStopFromDraft(prev); },
      onNo: function () { draft._asNew = true; startJob(); }
    });
  }
  function saveStopFromDraft(prev) {
    var b = $('btnStart'); b.disabled = true; b.textContent = 'กำลังหาพิกัด…';
    getGeo(function (p) {
      b.disabled = false; paintNew();
      var body = { job_id: RC.resolveRef(prev.id), photos: refs(draft.shots), note: 'บันทึกจากหน้าเริ่มงานรับสินค้า' };
      if (draft.mat) body.material = draft.mat;
      if (p) { body.lat = p.lat; body.lng = p.lng; }
      try { RC.send('stop-add', body, 'จุดแวะ'); } catch (e) { toast(e.message); return; }
      var n = stopsOf(prev).length;
      draft.shots = [];
      toast('บันทึกเป็นจุดแวะที่ ' + n + ' ของงาน "' + jobTitle(prev) + '" แล้ว (ค่าแวะ' + stopRateWord() + ')' + (p ? '' : ' (ปักพิกัดไม่ได้)'), 5000);
      nav('home');
    });
  }

  /* ---------- ปิดงาน ---------- */
  // ร่างปิดงานต่อใบ (รูปอยู่ในหน่วยความจำ · พิกัดที่ปัก/เลขบิล/หมายเหตุ/คืน/ปลายทาง จำในเครื่องนี้)
  var FD = {};
  function fdKey(j) { return RC.resolveRef(j.id); }
  function fdLsKey(k) { return 'rc-fin-' + meId() + '-' + k; }
  function fdOf(j) {
    var k = fdKey(j);
    Object.keys(FD).forEach(function (x) { if (x !== k && RC.resolveRef(x) === k) { FD[k] = FD[k] || FD[x]; delete FD[x]; var o = lsGet(fdLsKey(x)); if (o && !lsGet(fdLsKey(k))) lsSet(fdLsKey(k), o); lsSet(fdLsKey(x), null); } });
    if (!FD[k]) {
      var s = lsGet(fdLsKey(k)) || (j.id !== k ? lsGet(fdLsKey(j.id)) : null) || {};
      FD[k] = { shotsEnd: [], bill: s.bill || '', note: s.note || '', dest: s.dest || (DESTS.indexOf(j.dest) >= 0 ? j.dest : ''), end: s.end || null, asked: !!s.asked };
    }
    return FD[k];
  }
  function fdSave(j) { var f = fdOf(j); lsSet(fdLsKey(fdKey(j)), { bill: f.bill, note: f.note, dest: f.dest, end: f.end, asked: f.asked, at: Date.now() }); }
  function fdDrop(j) { var k = fdKey(j); if (FD[k]) dropShots(FD[k].shotsEnd); delete FD[k]; lsSet(fdLsKey(k), null); lsSet(fdLsKey(j.id), null); }
  function finView(j) {   // แถวงาน + ร่างปิดงาน (พิกัดปลายทางที่ปักไว้ในเครื่อง)
    var f = fdOf(j), v = Object.assign({}, j); v.end = f.end ? { lat: f.end.lat, lng: f.end.lng, at: f.end.at } : null; return v;
  }
  function openFinish(j) {
    fin = j; var f = fdOf(j);
    watchStops(RC.resolveRef(j.id));
    $('destBox').classList.toggle('hidden', j.type !== 'รับสินค้า');
    if (j.type === 'รับสินค้า' && !f.dest) f.dest = 'โรงงาน';
    $('shotLabel').textContent = j.type === 'รับสินค้า' ? 'รูปใบชั่ง / บิลปลายทาง ที่มีลายเซ็นผู้รับ' : j.type === 'ส่งสินค้า' ? 'รูปบิลที่มีลายเซ็นลูกค้า' : 'รูปหน้างาน';
    $('shotDrop2').textContent = j.type === 'รับสินค้า' ? 'ถ่ายรูปใบชั่ง / บิลที่เซ็นรับ' : 'ถ่ายรูปบิลที่ลูกค้าเซ็น';
    $('fBill').value = f.bill || ''; $('finNote').value = f.note || '';
    $('moreBox').classList.add('hidden');
    paintFinHead();
    $('stopBox').classList.toggle('hidden', !TWO_STEP[j.type]);
    paintStops(); paintDest(); paintEndGeo(); refreshCar2();
    nav('finish');
  }
  function paintFinHead() {
    var j = fin; if (!j) return;
    var sp = placeOf(j.start);
    $('finHead').innerHTML = '<div class="jt">' + esc(jobTitle(j)) + '</div>' +
      '<div class="meta"><span class="pill ' + (TYPE_PILL[j.type] || '') + '">' + esc(TYPE_LABEL[j.type] || j.type) + '</span>' + (j.mat && j.label ? '<span>' + esc(j.mat) + '</span>' : '') +
      plateChip(j) + '<span class="num">' + fmtDate(j.date) + '</span><span>เริ่ม ' + clock(j.start && j.start.at) + ' น.</span>' +
      (j.start && j.start.lat != null ? '<a class="geo" target="_blank" rel="noopener" href="' + mapsPoint(j.start) + '">' + (sp ? esc('📍 เริ่มที่ ' + sp.name) : '📍 จุดเริ่มต้น') + '</a>' : '<span style="color:var(--ink3)">ไม่มีพิกัดต้นทาง</span>') +
      ((j.shots || []).length ? '<button class="btn sm ghost" id="seeBill" type="button" style="padding:2px 9px">🧾 ดูรูปบิล ' + j.shots.length + ' รูป</button>' : '') + '</div>';
    if ($('seeBill')) $('seeBill').onclick = function () { zoom(fin.shots, 0); };
  }
  function paintDest() { var f = fin ? fdOf(fin) : null, dc = $('destChips').children; for (var i = 0; i < dc.length; i++) dc[i].setAttribute('aria-pressed', (f && dc[i].dataset.d === f.dest) ? 'true' : 'false'); }
  function refreshCar2() {
    if (!fin) return;
    var f = fdOf(fin);
    carousel($('car2'), f.shotsEnd, 'cnt2', refreshCar2);
    $('shot2Req').innerHTML = fin.hold && !f.shotsEnd.length ? 'ใช้รูปใบชั่งใบเดิมได้ ไม่ต้องถ่ายใหม่' : TWO_STEP[fin.type] ? (f.shotsEnd.length ? '<span style="color:var(--ok); font-weight:600">✓ แนบรูปแล้ว</span>' : '<span style="color:var(--accent); font-weight:600">* ต้องมีบิลที่ลูกค้าเซ็นรับ อย่างน้อย 1 รูป ถึงจะปิดงานได้</span>') : 'แนบหรือไม่แนบก็ได้';
  }
  function paintEndGeo() {
    if (!fin) return;
    var v = finView(fin), e = v.end;
    $('endGeoText').textContent = (e && e.lat != null) ? (placeLabel(e) || (e.lat.toFixed(5) + ', ' + e.lng.toFixed(5))) : 'ยังไม่ได้ปัก';
    $('endGeoText').title = (e && e.lat != null) ? (e.lat.toFixed(5) + ', ' + e.lng.toFixed(5)) : '';
    var d = routeKm(v), ns = stopsOf(fin).length;
    if (d != null) {
      $('kmVal').textContent = d.toFixed(1) + ' กม.';
      $('straightTxt').textContent = ns ? 'รวมช่วงที่แวะรับของ ' + ns + ' จุดแล้ว (ตอนนี้เป็นเส้นตรง — ระยะตามถนนระบบคำนวณให้หลังกดงานสำเร็จ)' : 'ตอนนี้เป็นระยะเส้นตรง — ระยะตามถนนจริงระบบจะคำนวณให้เองหลังกดงานสำเร็จ (ประมาณ 1–2 นาที)';
      $('linkRoute').classList.remove('hidden'); $('linkRoute').href = mapsRouteVia(routePts(v));
    } else {
      $('kmVal').textContent = '–'; $('straightTxt').textContent = 'ปักพิกัดปลายทางแล้วระบบจะคำนวณให้'; $('linkRoute').classList.add('hidden');
    }
  }
  function paintStops() {
    var box = $('stopList'); if (!box || !fin) return;
    box.innerHTML = '';
    var list = stopsOf(fin), sp = stopsPayTxt(fin), rate = stopRateTxt();
    $('stopSum').textContent = list.length ? (list.length + ' จุด' + (sp ? ' · +' + sp + ' บาท' : '')) : 'ยังไม่มี';
    $('btnAddStop').textContent = '＋ แวะรับสินค้า' + (rate ? ' (เหมา ' + rate + ' บาท/งาน)' : ' (เหมาต่องาน)');
    list.forEach(function (t, i) {
      var d = document.createElement('div'); d.className = 'card pad'; d.style.cssText = 'box-shadow:none; background:var(--surface2); margin-bottom:8px';
      d.innerHTML = '<div class="row" style="justify-content:space-between; align-items:flex-start; gap:10px"><div><b>จุดแวะที่ ' + (i + 1) + (t.mat ? ' · ' + esc(t.mat) : '') + '</b>' +
        '<div class="hint">' + (t.lat != null ? '📍 ' + t.lat.toFixed(5) + ', ' + t.lng.toFixed(5) : 'ไม่มีพิกัด') + ' · ' + ((t.shots && t.shots.length) || 0) + ' รูป</div>' +
        (t.note ? '<div class="hint">' + esc(t.note) + '</div>' : '') + '</div>' +
        '<div class="num" style="font-weight:700; white-space:nowrap">' + (t._pending ? (t._fail ? 'ส่งไม่ผ่าน' : 'รอส่ง') : (t.paySt > 0 ? '+' + baht(stB(t.paySt)) : '')) + '</div></div>';
      var bar = document.createElement('div'); bar.className = 'row'; bar.style.marginTop = '8px';
      if (t.lat != null) { var mb = document.createElement('a'); mb.className = 'btn sm ghost'; mb.textContent = '📍 ดูจุด'; mb.target = '_blank'; mb.rel = 'noopener'; mb.href = mapsPoint(t); bar.appendChild(mb); }
      if (t.shots && t.shots.length) { var vb = document.createElement('button'); vb.className = 'btn sm ghost'; vb.type = 'button'; vb.textContent = '🧾 ดูรูป'; vb.onclick = function () { zoom(t.shots, 0); }; bar.appendChild(vb); }
      if (!t._pending) {
        var xb = document.createElement('button'); xb.className = 'btn sm ghost'; xb.type = 'button'; xb.style.color = 'var(--accent)'; xb.textContent = '🗑️ ลบจุดนี้';
        armBtn(xb, 'ลบจริงไหม? กดอีกครั้ง', function () {
          try { RC.send('stop-void', { stop_id: t.id, reason: WHY_STOP }, 'ลบจุดแวะ'); } catch (e) { toast(e.message); return; }
          paintStops(); paintEndGeo(); toast('ลบจุดแวะแล้ว');
        });
        bar.appendChild(xb);
      }
      d.appendChild(bar); box.appendChild(d);
    });
  }
  function pinEnd() {
    if (!fin) return;
    $('endGeoText').textContent = 'กำลังหาพิกัด…';
    var j = fin;
    getGeo(function (p) {
      if (!p) { $('endGeoText').textContent = 'ปักไม่ได้'; toast('เปิดสิทธิ์ตำแหน่งในเบราว์เซอร์ก่อน แล้วลองใหม่'); return; }
      var f = fdOf(j); f.end = { lat: p.lat, lng: p.lng, at: Date.now() }; fdSave(j);
      if (fin === j) paintEndGeo();
      var where = placeLabel(f.end);
      toast((where ? 'ปักพิกัดแล้ว: ' + where + '\n' : 'ปักพิกัดปลายทางแล้ว — ') + 'อย่าลืมกดปุ่ม "งานสำเร็จ" ด้านล่างด้วย', where ? 4500 : 0);
    });
  }
  function readFinForm() { if (!fin) return; var f = fdOf(fin); f.bill = $('fBill').value.trim(); f.note = $('finNote').value.trim(); fdSave(fin); }
  function doneJob() {
    if (!fin) return;
    if (addingGuard()) return;
    readFinForm();
    var f = fdOf(fin);
    if (TWO_STEP[fin.type] && !fin.hold && !f.shotsEnd.length) { toast('ต้องแนบรูปบิลที่ลูกค้าเซ็นรับ อย่างน้อย 1 รูป ถึงจะปิดงานได้'); $('car2').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (TWO_STEP[fin.type] && !stopsOf(fin).length && !f.asked) {
      var j0 = fin, rate = stopRateTxt();
      askChoice({
        title: 'วันนี้แวะรับของต่อไหม?',
        body: 'แวะรับสินค้าได้ <b>เหมา' + (rate ? ' ' + esc(rate) + ' บาท' : 'จ่าย') + '/งาน ไม่จำกัดจุด</b> ถ้าแวะแล้วไม่บันทึก เงินส่วนนี้จะหายไปเลย<br><br>ไม่ได้แวะก็กด "จบงานเลย" ได้ตามปกติ',
        yes: '✓ จบงานเลย ไม่ได้แวะรับของ', no: '🛑 ยังต้องแวะรับของ — บันทึกจุดแวะก่อน',
        onYes: function () { fdOf(j0).asked = true; fdSave(j0); doneJob(); },
        onNo: function () { fdOf(j0).asked = true; fdSave(j0); openStop(); }
      });
      return;
    }
    var job = fin;
    if (f.end && f.end.lat != null) { finishJobNow(job, true); return; }
    var b = $('btnDone'), orig = b.textContent;
    b.disabled = true; b.textContent = 'กำลังหาพิกัด…';
    getGeo(function (p) {
      b.disabled = false; b.textContent = orig;
      if (p) { fdOf(job).end = { lat: p.lat, lng: p.lng, at: Date.now() }; if (job === fin) paintEndGeo(); }
      finishJobNow(job, !!p);
    });
  }
  function finishJobNow(j, gotGeo) {
    var f = fdOf(j);
    var b = { job_id: RC.resolveRef(j.id) };
    if (f.end && f.end.lat != null) { b.end_lat = f.end.lat; b.end_lng = f.end.lng; }
    if (f.shotsEnd.length) b.photos_end = refs(f.shotsEnd);
    if (f.bill) b.bill_no = f.bill.slice(0, 60);
    if (f.note) b.note = f.note.slice(0, 1000);
    if (j.type === 'รับสินค้า' && DESTS.indexOf(f.dest) >= 0) b.dest = f.dest;
    var o;
    try { o = RC.send('job-close', b, 'ปิดงาน' + j.type); } catch (e) { toast(e.message); return; }
    var where = gotGeo ? placeLabel(f.end) : '';
    f.shotsEnd = []; fdDrop(j);
    var msg = 'งานสำเร็จ — แจ้งเจ้าของให้ใส่ค่าเที่ยวแล้ว';
    toast(gotGeo ? (where ? msg + '\nปลายทาง: ' + where : msg) : msg + ' (ปักพิกัดปลายทางไม่ได้)', where ? 5000 : 0);
    if (o && o.done) o.done.then(function (r) { if (r && r.flat_trip === true) toast('งานสำเร็จ — ค่าเที่ยวเหมาวันงานทั่วไป (ระบบคิดให้แล้ว)', 4000); }, function () {});
    fin = null; nav('home');
  }
  function canVoidFin(j) {
    if (j._pending) return !j._fail;
    if (j.date !== today()) return false;
    if (Date.now() - (j.at || 0) > DEL_WINDOW_MS) return false;
    if (TWO_STEP[j.type] && j.status !== 'active') return false;
    return !j.priced || j.type === 'ทั่วไป';
  }
  function cancelJob() {
    if (!fin) return;
    var j = fin;
    if (!canVoidFin(j)) { toast('ยกเลิกเองได้ภายใน 30 นาทีหลังเริ่มงาน (งานของวันนี้) — เกินแล้วให้แจ้งเจ้าของยกเลิกให้', 5000); return; }
    try { RC.send('job-void', { job_id: RC.resolveRef(j.id), reason: WHY_CANCEL }, 'ยกเลิกงาน'); } catch (e) { toast(e.message); return; }
    fdDrop(j); fin = null; toast('ยกเลิกงานแล้ว'); nav('home');
  }

  /* ---------- จุดแวะรับสินค้า ---------- */
  function paintStopMats() { paintMatPressed($('stopMatChips'), sDraft ? sDraft.mat : ''); }
  function buildStopMats() { matChipsInto($('stopMatChips'), sDraft ? sDraft.mat : '', function (m) { if (sDraft) sDraft.mat = m; buildStopMats(); paintStopMats(); }); }
  function paintStopGeo() { $('stopGeoText').textContent = (sDraft && sDraft.lat != null) ? (sDraft.lat.toFixed(5) + ', ' + sDraft.lng.toFixed(5)) : 'ยังไม่ได้ปัก'; }
  function refreshCar5() {
    carousel($('car5'), sDraft ? sDraft.shots : [], 'cnt5', refreshCar5);
    $('shot5Req').innerHTML = (sDraft && sDraft.shots.length) ? '<span style="color:var(--ok); font-weight:600">✓ แนบรูปแล้ว</span>' : '<span style="color:var(--accent); font-weight:600">* ต้องมีรูปบิลรับสินค้า อย่างน้อย 1 รูป</span>';
  }
  function openStop() {
    if (!fin) return;
    readFinForm();
    sDraft = { job: fin, seq: stopsOf(fin).length + 1, lat: null, lng: null, mat: '', shots: [] };
    $('stopTitle').textContent = 'จุดแวะที่ ' + sDraft.seq;
    var rate = stopRateTxt();
    $('stopHead').innerHTML = '<div class="jt">' + esc(jobTitle(fin)) + '</div><div class="meta"><span class="pill ' + (TYPE_PILL[fin.type] || '') + '">' + esc(TYPE_LABEL[fin.type] || fin.type) + '</span>' +
      plateChip(fin) + '<span class="num">' + fmtDate(fin.date) + '</span><span class="pill t3">' + (rate ? 'เหมา ' + esc(rate) + ' บาท/งาน' : 'ค่าแวะเหมาต่องาน') + '</span></div>';
    $('stopNote').value = '';
    buildStopMats(); paintStopMats(); refreshCar5();
    $('stopGeoText').textContent = 'กำลังหาพิกัด…';
    nav('stop');
    var d0 = sDraft;
    getGeo(function (p) { if (sDraft !== d0) return; if (p) { sDraft.lat = p.lat; sDraft.lng = p.lng; } paintStopGeo(); });
  }
  function saveStop() {
    if (!sDraft || !fin) return;
    if (addingGuard()) return;
    if (!sDraft.mat) { toast('เลือกสินค้าที่รับก่อน'); return; }
    if (!sDraft.shots.length) { toast('ต้องแนบรูปบิลรับสินค้าอย่างน้อย 1 รูป'); $('car5').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    var b = { job_id: RC.resolveRef(sDraft.job.id), photos: refs(sDraft.shots), material: sDraft.mat };
    var note = $('stopNote').value.trim(); if (note) b.note = note.slice(0, 500);
    if (sDraft.lat != null) { b.lat = sDraft.lat; b.lng = sDraft.lng; }
    try { RC.send('stop-add', b, 'จุดแวะ'); } catch (e) { toast(e.message); return; }
    var n = sDraft.seq, noGeo = sDraft.lat == null;
    sDraft = null;
    paintStops(); paintEndGeo(); nav('finish');
    toast('บันทึกจุดแวะที่ ' + n + ' แล้ว (ค่าแวะ' + stopRateWord() + ')' + (noGeo ? ' (ไม่มีพิกัด)' : '') + ' — แวะเพิ่มอีกจุด หรือกดจบงานได้เลย');
  }

  /* ---------- ขอรูปใหม่จากเจ้าของ/แอดมิน (ขั้น 2 · 15 ธ.ค. 69 · คุณหลิงสั่ง) ----------
     แถบแดงบาง ๆ บนหน้าหลัก (อยู่เหนือการ์ดงานที่ทำอยู่ ไม่บัง) → แตะ = หน้าถ่ายรูปใหม่ → ส่งแล้วแถบหายเอง
     อ่านจาก rc_photos ของตัวเอง (req_on == true · rules เดิม) · ส่งผ่านคิว photo-req-fill (ออฟไลน์ก็เข้าคิวไว้)
     คำขอที่มีรายการรอส่งในคิวแล้ว = ไม่ขึ้นในแถบ (ส่งล้มจนผู้ใช้ทิ้งรายการ = กลับมาขึ้น) */
  var PQ = { list: null, sel: null, ph: null, phFor: null, sent: {}, err: '', tidyAt: 0, tidyRun: false, tg: 0 };   // sent = ส่งสำเร็จแล้ว รอข้อมูลจากคลาวด์ตามมา (กันแถบกะพริบกลับ)
  function preqWatch(db, me) {
    PQ.list = null;
    S.unsub.push(db.collection('rc_photos').where('emp_id', '==', me).where('req_on', '==', true).onSnapshot(function (s) {
      PQ.list = s.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; })
        .filter(function (o) { return o.req && typeof o.req.id === 'string' && typeof o.photo === 'string'; })
        .sort(function (a, b) { return String(a.req.at || '').localeCompare(String(b.req.at || '')); });
      PQ.err = '';
      // Codex r1 ข้อ 3: คำขอที่เจ้าของเปลี่ยนรูป/ยกเลิกรายการไปเองแล้ว → ให้ตัวกลางปิดให้ (ครั้งเดียวต่อการเข้าแอป · เน็ตไม่มี = ข้าม)
      if (PQ.list.length && !PQ.tidyRun && Date.now() - PQ.tidyAt > 600000) { PQ.tidyRun = true; PQ.tidyAt = Date.now(); var tg = PQ.tg, tn = 0, done = function (ok) { if (tg !== PQ.tg) return; PQ.tidyRun = false; PQ.tidyAt = ok ? Date.now() : Date.now() - 540000; }, tidy = function () { RC.call('photo-req-tidy', {}).then(function (r) { if (tg !== PQ.tg) return; if (!(r && r.ok)) { done(false); return; } if (r.closed >= 10 && ++tn < 3) tidy(); else done(true); }, function () { done(false); }); }; tidy(); }   // ปิดได้ครั้งละ 10 ใบ → ครบ 10 = เรียกต่อ (≤ 3 รอบ) · Codex r4: ทำซ้ำได้ทุก 10 นาทีเมื่อข้อมูลเปลี่ยน · ล้ม/ไม่มีเน็ต = ลองใหม่ได้หลัง 1 นาที (ไม่ยิงถี่)
      paintPreq(); if (S.tab === 'preq') renderPreq();
    }, function (e) { PQ.list = []; PQ.err = 'อ่านรายการขอรูปใหม่ไม่ได้ (' + ((e && e.code) || 'เน็ต') + ') — ปิดแอปแล้วเปิดใหม่'; paintPreq(); }));
  }
  function preqQueued() { var m = {}; RC.pending().forEach(function (x) { if (x.cmd === 'photo-req-fill' && x.body && typeof x.body.req_id === 'string') m[x.body.req_id] = x.state === 'fail' ? 'fail' : 'wait'; }); return m; }
  function preqOpen() { var q = preqQueued(); return (PQ.list || []).filter(function (o) { return !q[o.req.id] && !PQ.sent[o.req.id]; }); }
  function preqLine(o) { return String(o.req.title || 'รายการ') + (o.req.date ? ' ' + fmtDate(o.req.date) : ''); }
  function paintPreq() {
    var h = $('preqBar'); if (!h) return; h.innerHTML = '';
    if (PQ.err) { var er = document.createElement('div'); er.className = 'preq-bar'; er.style.cursor = 'default'; er.innerHTML = '<span class="ic">⚠️</span><span class="tx"><span style="white-space:normal">' + esc(PQ.err) + '</span></span>'; h.appendChild(er); return; }
    // Codex r1 ข้อ 5: ส่งแล้วแต่ยังอยู่ในคิว = บอกว่ากำลังส่ง / ส่งไม่ผ่าน (ไม่ซ่อนเงียบ)
    var q = preqQueued(), qn = { wait: 0, fail: 0 };
    (PQ.list || []).forEach(function (o) { if (q[o.req.id] && !PQ.sent[o.req.id]) qn[q[o.req.id]]++; });
    if (qn.fail || qn.wait) {
      var w = document.createElement('div'); w.className = 'preq-bar' + (qn.fail ? '' : ' wait'); w.style.cursor = 'default';
      w.innerHTML = qn.fail ? '<span class="ic">⚠️</span><span class="tx"><b>ส่งรูปใหม่ไม่ผ่าน ' + qn.fail + ' รายการ</b><span style="white-space:normal">กดส่งอีกครั้งที่แถบรายการรอส่งด้านบน</span></span>'
        : '<span class="ic">⏳</span><span class="tx"><b>กำลังส่งรูปใหม่ ' + qn.wait + ' รายการ</b><span style="white-space:normal">ส่งเองเมื่อมีเน็ต — ไม่ต้องทำอะไรเพิ่ม</span></span>';
      h.appendChild(w);
    }
    var L = preqOpen(); if (!L.length) return;
    var b = document.createElement('button'); b.type = 'button'; b.className = 'preq-bar';
    b.innerHTML = '<span class="ic">📷</span><span class="tx"><b>ขอรูปใหม่ ' + L.length + ' รายการ</b><span>' + esc(String(L[0].req.what || 'รูป') + ' · ' + preqLine(L[0])) + ' · แตะเพื่อถ่ายใหม่</span></span><span class="go">›</span>';
    b.onclick = function () { PQ.sel = L.length === 1 ? L[0].req.id : null; nav('preq'); };
    h.appendChild(b);
  }
  function preqDrop() { if (PQ.ph) RC.dropPhoto(PQ.ph.id); PQ.ph = null; PQ.phFor = null; }
  function preqBtn(txt, cls, fn) { var b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = txt; b.onclick = fn; return b; }
  function renderPreq() {
    var v = $('v-preq'); if (!v) return;
    v.innerHTML = '';
    var head = document.createElement('div'); head.style.cssText = 'display:flex; gap:12px; align-items:center; margin:14px 0 12px';
    head.appendChild(preqBtn('‹ กลับ', 'btn sm ghost', function () { preqDrop(); PQ.sel = null; nav('home'); }));
    var ht = document.createElement('b'); ht.style.fontSize = '20px'; ht.textContent = 'ขอรูปใหม่'; head.appendChild(ht);
    v.appendChild(head);
    var hint = function (t) { var p = document.createElement('p'); p.className = 'hint'; p.textContent = t; v.appendChild(p); };
    if (PQ.list === null) { hint('กำลังโหลด…'); return; }
    var L = preqOpen();
    if (!L.length) { preqDrop(); hint('ไม่มีรูปที่ต้องถ่ายใหม่แล้ว ✓'); return; }
    var cur = L.filter(function (o) { return o.req.id === PQ.sel; })[0];
    if (!cur) {   // หลายรายการ = ให้เลือกก่อน
      if (PQ.ph) preqDrop();
      hint('แตะรายการที่จะถ่ายรูปใหม่');
      L.forEach(function (o) {
        var c = document.createElement('button'); c.type = 'button'; c.className = 'card pad preq-card'; c.style.cssText = 'display:block; width:100%; text-align:left; margin-bottom:10px; font:inherit; cursor:pointer';
        c.innerHTML = '<div class="jt">' + esc(o.req.title || 'รายการ') + '</div><div class="meta"><span>' + esc(o.req.what || 'รูป') + '</span>' + (o.req.date ? '<span>' + esc(fmtDate(o.req.date)) + '</span>' : '') + '</div>' +
          '<div class="preq-why" style="margin-bottom:0">💬 ' + esc(o.req.reason || '') + '</div>';
        c.onclick = function () { PQ.sel = o.req.id; renderPreq(); };
        v.appendChild(c);
      });
      return;
    }
    if (PQ.ph && PQ.phFor !== cur.req.id) preqDrop();
    var card = document.createElement('div'); card.className = 'card pad preq-card';
    card.innerHTML = '<div class="jt" style="font-size:20px">' + esc(cur.req.title || 'รายการ') + '</div><div class="meta"><span>' + esc(cur.req.what || 'รูป') + '</span>' + (cur.req.date ? '<span>' + esc(fmtDate(cur.req.date)) + '</span>' : '') + '</div>' +
      '<div class="preq-why"><b>💬 เหตุผลจาก' + (cur.req.by_role === 'owner' ? 'เจ้าของ' : 'แอดมิน') + ':</b> ' + esc(cur.req.reason || '') + '</div>';
    var old = document.createElement('div'); old.className = 'preq-old';
    var oi = photoImg(cur.photo, '', 'รูปเดิม'); oi.onclick = function () { zoom([cur.photo], 0); }; old.appendChild(oi);
    var ot = document.createElement('div'); ot.className = 'hint'; ot.textContent = 'รูปเดิม — จะถูกแทนที่ด้วยรูปใหม่ (เจ้าของยังดูรูปเดิมในประวัติได้)'; old.appendChild(ot);
    card.appendChild(old);
    var cam = document.createElement('input'); cam.type = 'file'; cam.accept = 'image/*'; cam.setAttribute('capture', 'environment'); cam.className = 'hidden';
    var gal = document.createElement('input'); gal.type = 'file'; gal.accept = 'image/*'; gal.className = 'hidden';
    var took = function (inp) {
      var file = inp.files && inp.files[0]; inp.value = ''; if (!file) return;
      var id0 = cur.req.id; toast('กำลังย่อรูป…');
      RC.addPhoto(file).then(function (x) {
        if (PQ.sel !== id0 || S.tab !== 'preq') { RC.dropPhoto(x.id); return; }   // ออกจากหน้านี้ไปแล้ว
        if (PQ.ph) RC.dropPhoto(PQ.ph.id);
        PQ.ph = x; PQ.phFor = id0; PHOTO_URL[x.ref] = x.url; renderPreq();
      }, function (e) { toast((e && e.message) || 'อ่านรูปไม่ได้ ลองรูปอื่น'); });
    };
    cam.onchange = function () { took(cam); }; gal.onchange = function () { took(gal); };
    card.appendChild(cam); card.appendChild(gal);
    var bar = document.createElement('div'); bar.className = 'stack'; bar.style.marginTop = '12px';
    if (PQ.ph) {
      var nw = document.createElement('div'); nw.className = 'preq-old preq-new';
      var ni = document.createElement('img'); ni.alt = 'รูปใหม่'; ni.src = PQ.ph.url; ni.onclick = function () { zoom([PQ.ph.url], 0); }; nw.appendChild(ni);
      var nt = document.createElement('div'); nt.className = 'hint'; nt.textContent = 'รูปใหม่ — ตรวจว่าชัด อ่านตัวเลขได้ แล้วกดส่ง'; nw.appendChild(nt);
      card.appendChild(nw);
      bar.appendChild(preqBtn('✓ ส่งรูปนี้', 'btn primary big block', function () { preqSend(cur); }));
      bar.appendChild(preqBtn('📷 ถ่ายใหม่อีกครั้ง', 'btn ghost block', function () { cam.click(); }));
    } else {
      bar.appendChild(preqBtn('📷 ถ่ายรูปใหม่', 'btn primary big block', function () { cam.click(); }));
      bar.appendChild(preqBtn('🖼️ เลือกจากอัลบั้ม', 'btn big block', function () { gal.click(); }));
    }
    card.appendChild(bar);
    v.appendChild(card);
  }
  function preqSend(o) {
    if (!PQ.ph || PQ.phFor !== o.req.id) return;
    var x = PQ.ph, h;
    try { h = RC.send('photo-req-fill', { req_id: o.req.id, photo: x.ref }, 'ส่งรูปใหม่ตามที่ขอ'); } catch (e) { toast(e.message); return; }
    PQ.ph = null; PQ.phFor = null; PQ.sel = null;   // รูปอยู่ในคิวแล้ว (คิวถือรูปไว้เอง) — ห้ามลบ
    var rid = o.req.id;
    h.done.then(function (r) { PQ.sent[rid] = 1; paintPreq(); if (r && r.closed) toast('รายการนี้เจ้าของจัดการแล้ว ไม่ต้องส่งรูป', 5000); }, function () { paintPreq(); });
    toast('เข้าคิวส่งรูปใหม่แล้ว ขอบคุณครับ 🙏', 3500);
    if (preqOpen().length) renderPreq(); else nav('home');
    paintPreq();
  }

  /* ---------- เปลี่ยนรูป (งานของตัวเองวันนี้ที่ยังไม่มีราคา · น้ำมันของวันนี้) ---------- */
  var SWAP = null;   // ร่างรูปใหม่ที่ถือไว้ (กันงานล้างรูปลบ)
  function canSwapPhoto(j) { return !j._pending && !j._closing && j.date === today() && !j.priced && !RC.isRef(j.id); }
  function buildSwapPhoto(kind, o, pan) {
    pan.innerHTML = '';
    var fields = kind === 'job' ? [['photos_end', 'shotsEnd', 'รูปตอนปิดงาน (บิล)'], ['photos_start', 'shots', 'รูปตอนเริ่มงาน']] : [['photos_receipt', 'shots', 'รูปใบเสร็จ'], ['photos_odo', 'odoShots', 'รูปเลขไมล์']];
    if (kind === 'job' && o.status !== 'done') fields = fields.slice(1);
    var wrap = document.createElement('div'); wrap.className = 'stack'; pan.appendChild(wrap);
    var head = document.createElement('div'); head.className = 'hint';
    head.textContent = 'เลือกรูปที่ผิด แล้วถ่าย/เลือกรูปที่ถูกต้องมาแทน (รูปใหม่ขึ้นเป็นรูปแรก) · กด 🗑️ ใต้รูปเพื่อเอารูปออก · แจ้งเจ้าของทุกครั้ง';
    wrap.appendChild(head);
    var lf = document.createElement('label'); lf.className = 'f'; lf.style.maxWidth = '260px'; lf.appendChild(document.createTextNode('ช่องรูป'));
    var fSel = document.createElement('select');
    fields.forEach(function (f) { var op = document.createElement('option'); op.value = f[0]; op.textContent = f[2] + ' (' + (o[f[1]] || []).length + ' รูป)'; fSel.appendChild(op); });
    for (var fi = 0; fi < fields.length; fi++) if ((o[fields[fi][1]] || []).length) { fSel.value = fields[fi][0]; break; }
    lf.appendChild(fSel); wrap.appendChild(lf);
    var t1 = document.createElement('div'); t1.style.fontWeight = '600'; t1.textContent = '1) แตะรูปที่จะเปลี่ยน';
    var picks = document.createElement('div'); picks.className = 'row'; picks.style.cssText = 'gap:8px; flex-wrap:wrap';
    wrap.appendChild(t1); wrap.appendChild(picks);
    var t2 = document.createElement('div'); t2.style.fontWeight = '600'; t2.textContent = '2) รูปที่ถูกต้อง';
    var nbar = document.createElement('div'); nbar.className = 'row'; nbar.style.cssText = 'gap:8px; flex-wrap:wrap; align-items:center';
    var cam = document.createElement('input'); cam.type = 'file'; cam.accept = 'image/*'; cam.setAttribute('capture', 'environment'); cam.className = 'hidden';
    var gal = document.createElement('input'); gal.type = 'file'; gal.accept = 'image/*'; gal.className = 'hidden';
    var bCam = document.createElement('button'); bCam.type = 'button'; bCam.className = 'btn sm ghost'; bCam.textContent = '📷 ถ่ายรูป';
    var bGal = document.createElement('button'); bGal.type = 'button'; bGal.className = 'btn sm ghost'; bGal.textContent = '🖼️ เลือกจากเครื่อง';
    bCam.onclick = function () { cam.click(); }; bGal.onclick = function () { gal.click(); };
    var prev = document.createElement('img'); prev.alt = 'รูปใหม่'; prev.className = 'hidden'; prev.style.cssText = 'width:120px; height:120px; object-fit:cover; border-radius:8px; border:2px solid var(--ok,#2a7); cursor:zoom-in';
    nbar.appendChild(bCam); nbar.appendChild(bGal); nbar.appendChild(cam); nbar.appendChild(gal); nbar.appendChild(prev);
    wrap.appendChild(t2); wrap.appendChild(nbar);
    var info = document.createElement('div'); info.className = 'hint';
    var bar = document.createElement('div'); bar.className = 'row';
    var go = document.createElement('button'); go.type = 'button'; go.className = 'btn sm primary'; go.textContent = 'เปลี่ยนรูป'; go.style.marginRight = '8px';
    var no = document.createElement('button'); no.type = 'button'; no.className = 'btn sm ghost'; no.textContent = 'ยกเลิก';
    bar.appendChild(go); bar.appendChild(no); wrap.appendChild(info); wrap.appendChild(bar);
    var st = { old: null, ph: null };
    function fdef() { for (var i = 0; i < fields.length; i++) if (fields[i][0] === fSel.value) return fields[i]; return fields[0]; }
    function thumb(src, label, on, isAdd) {
      var b = document.createElement('button'); b.type = 'button';
      b.style.cssText = 'border:2px solid ' + (on ? 'var(--accent)' : 'var(--line)') + '; border-radius:10px; padding:4px; background:var(--surface); width:92px; display:flex; flex-direction:column; align-items:center; gap:4px; cursor:pointer';
      if (src) { var im = photoImg(src, '', label); im.style.cssText = 'width:80px; height:80px; object-fit:cover; border-radius:6px'; b.appendChild(im); }
      else { var ph = document.createElement('div'); ph.textContent = isAdd ? '➕' : '🖼️'; ph.style.cssText = 'width:80px; height:80px; display:flex; align-items:center; justify-content:center; font-size:26px; border-radius:6px; background:var(--line)'; b.appendChild(ph); }
      var t = document.createElement('span'); t.className = 'hint'; t.style.fontSize = '12px'; t.textContent = label; b.appendChild(t);
      return b;
    }
    function send(arr, okMsg) {
      var f = fdef(), body = {}, cmd = kind === 'job' ? 'job-edit' : 'fuel-edit';
      body[kind === 'job' ? 'job_id' : 'fuel_id'] = o.id; body[f[0]] = arr;
      try { RC.send(cmd, body, 'เปลี่ยนรูป'); } catch (e) { toast(e.message); return false; }
      SWAP = null; toast(okMsg + ' — รอระบบอัปเดตสักครู่'); pan.classList.add('hidden'); pan.innerHTML = ''; return true;
    }
    function paint() {
      var f = fdef(), paths = (o[f[1]] || []);
      picks.innerHTML = '';
      paths.forEach(function (p, i) {
        var b = thumb(p, 'รูปที่ ' + (i + 1), st.old === p, false); b.onclick = function () { st.old = p; paint(); };
        var cell = document.createElement('div'); cell.style.cssText = 'display:flex; flex-direction:column; align-items:center; gap:4px';
        var del = document.createElement('button'); del.type = 'button'; del.className = 'btn sm ghost'; del.style.cssText = 'padding:4px 8px; font-size:13px; color:var(--accent); width:92px'; del.textContent = '🗑️ ลบรูปนี้';
        armBtn(del, paths.length === 1 ? 'รูปสุดท้าย! กดอีกครั้ง' : 'กดอีกครั้ง', function () { send(paths.filter(function (x) { return x !== p; }), 'เอารูปออกแล้ว'); });
        cell.appendChild(b); cell.appendChild(del); picks.appendChild(cell);
      });
      if (paths.length < 3) { var add = thumb(null, paths.length ? 'เพิ่มอีกรูป' : 'ยังไม่มีรูป · เพิ่ม', st.old === null, true); add.onclick = function () { st.old = null; paint(); }; picks.appendChild(add); }
      go.textContent = st.old ? 'เปลี่ยนรูป' : 'เพิ่มรูป';
      info.textContent = !st.ph ? 'ยังไม่ได้เลือกรูปใหม่' : (st.old ? 'พร้อมเปลี่ยน — รูปเดิมยังเก็บไว้ในระบบ' : 'พร้อมเพิ่มรูปในช่องนี้');
    }
    fSel.onchange = function () { var paths = (o[fdef()[1]] || []); st.old = paths.length === 1 ? paths[0] : null; paint(); };
    fSel.onchange();
    function took(inp) {
      var file = inp.files && inp.files[0]; inp.value = ''; if (!file) return;
      info.textContent = 'กำลังย่อรูป…';
      RC.addPhoto(file).then(function (x) {
        if (st.ph) RC.dropPhoto(st.ph.id);
        st.ph = x; SWAP = x; PHOTO_URL[x.ref] = x.url; prev.src = x.url; prev.classList.remove('hidden'); prev.onclick = function () { zoom([x.url], 0); }; paint();
      }, function (e) { toast((e && e.message) || 'อ่านรูปไม่ได้ ลองรูปอื่น'); paint(); });
    }
    cam.onchange = function () { took(cam); }; gal.onchange = function () { took(gal); };
    no.onclick = function () { if (st.ph) RC.dropPhoto(st.ph.id); SWAP = null; pan.classList.add('hidden'); pan.innerHTML = ''; };
    go.onclick = function () {
      if (!st.ph) { toast('ถ่ายหรือเลือกรูปใหม่ก่อน'); return; }
      var paths = (o[fdef()[1]] || []).slice();
      if (st.old) paths = paths.filter(function (x) { return x !== st.old; });
      else if (paths.length >= 3) { toast('ช่องนี้มีครบ 3 รูปแล้ว — แตะเลือกรูปที่จะเปลี่ยน'); return; }
      send([st.ph.ref].concat(paths), st.old ? 'เปลี่ยนรูปแล้ว' : 'เพิ่มรูปแล้ว');
    };
  }

  /* ---------- เติมน้ำมัน ---------- */
  var uDraft = { shots: [], odoShots: [] }, uSrc = '', FUEL_SAVING = false;
  function rowFuel(d) {
    var amount = stB(d.amount_st), price = stB(d.price_per_l_st);
    return { id: d.id, date: d.fuel_date, truck: d.truck_id, amount: amount, price: price, liters: d.liters_c != null ? d.liters_c / 100 : (price > 0 ? Math.round(amount / price * 100) / 100 : 0),
      odo: d.odo || 0, prevOdo: d.prev_odo || 0, dist: d.dist != null ? d.dist : null, src: d.source, note: d.note || '', lat: num(d.lat), lng: num(d.lng),
      shots: (d.photos_receipt || []).slice(), odoShots: (d.photos_odo || []).slice(), at: Date.parse(d.created_at || '') || 0 };
  }
  function fuelRows() {
    var out = (S.fuels || []).filter(function (d) { return !d.void; }).map(rowFuel);
    pendInfo().fuel.forEach(function (it) {
      var b = it.body, amt = stB(b.amount_st), pr = stB(b.price_per_l_st);
      out.push({ id: 'q:' + it.opId, date: today(), truck: b.truck_id, amount: amt, price: pr, liters: pr > 0 ? Math.round(amt / pr * 100) / 100 : 0, odo: b.odo || 0, prevOdo: 0, dist: null,
        src: b.source, note: b.note || '', lat: num(b.lat), lng: num(b.lng), shots: (b.photos_receipt || []).slice(), odoShots: (b.photos_odo || []).slice(), at: it.at, _pending: true, _fail: it.state === 'fail' });
    });
    return out;
  }
  function lastOdo(truckId) { var best = null; fuelRows().forEach(function (f) { if (f.truck === truckId && f.odo > 0 && (best === null || f.at > best.at)) best = f; }); return best; }
  function fuelRun(f) { if (f.dist != null) return f.dist > 0 ? f.dist : 0; return (f.prevOdo && f.odo > f.prevOdo) ? (f.odo - f.prevOdo) : 0; }
  function fuelKmL(f) { var run = fuelRun(f), l = f.liters || 0; return (run > 0 && l > 0) ? run / l : 0; }
  function tankPrice() { var v = S.cfg && S.cfg.tank_price; return (v != null && v !== '' && !isNaN(parseFloat(v))) ? parseFloat(v) : ''; }
  // ราคาปั๊มตั้งต้น = ราคาปั๊มล่าสุดที่คุณบันทึก (คนขับเห็นแค่ของตัวเอง) · ไม่มี = ค่าตั้งต้นของเจ้าของ
  function pumpLatest() { var best = null; fuelRows().forEach(function (f) { if (f.src === 'tank' || !(f.price > 0)) return; if (!best || f.at > best.at) best = { price: f.price, date: f.date, at: f.at }; }); return best; }
  function pumpPrice() { var b = pumpLatest(); if (b) return b.price; var v = S.cfg && S.cfg.fuel_price_default; return (v != null && v !== '' && !isNaN(parseFloat(v))) ? parseFloat(v) : ''; }
  function paintFuelSrc() {
    var ch = $('uSrcChips').children;
    for (var i = 0; i < ch.length; i++) ch[i].setAttribute('aria-pressed', ch[i].dataset.src === uSrc ? 'true' : 'false');
    var tank = uSrc === 'tank';
    $('uLitLbl').textContent = tank ? 'จำนวนลิตร ตามมิเตอร์ถัง' : (uSrc === 'pump' ? 'จำนวนลิตร ตามใบเสร็จ' : 'จำนวนลิตร');
    $('uCalcLbl').textContent = 'ยอดรวม (บาท)';
    var pl = pumpLatest();
    $('uPriceHint').textContent = tank ? (tankPrice() !== '' ? 'ราคาถังท่าทรายจากค่าตั้งต้น' : 'ยังไม่มีราคาถังในค่าตั้ง — ใส่ราคาเอง') : (pl ? 'ราคาล่าสุดที่คุณบันทึก ' + pl.price.toFixed(2) + ' บาท (' + fmtDate(pl.date) + ') — ใบเสร็จไม่ตรงให้แก้ได้' : '');
    $('uShotTitle').textContent = tank ? 'รูปมิเตอร์ที่ถัง' : 'รูปใบเสร็จ / หน้าปั๊ม';
    $('uShotBig').textContent = tank ? 'ถ่ายรูปมิเตอร์ถัง' : 'ถ่ายรูปใบเสร็จ';
    $('uShotIcon').textContent = tank ? '🛢️' : '⛽';
    $('uSrcHint').innerHTML = !uSrc ? '<span style="color:var(--accent); font-weight:600">* เลือกก่อนว่าเติมที่ไหน</span>' : (tank ? '<span style="color:var(--ink3)">ระบบจะเทียบลิตรกับที่ท่าทรายบันทึกเบิก ถ้าไม่ตรงจะแจ้งเจ้าของ</span>' : '');
    calcLiters(); refreshCar3();
  }
  function setFuelSrc(v) { if (v === uSrc) return; uSrc = v; var p = v === 'tank' ? tankPrice() : pumpPrice(); $('uPrice').value = p === '' ? '' : p; paintFuelSrc(); $('uLiters').focus(); }
  function moneyOf() {   // สตางค์ (จำนวนเต็ม): ลิตรปัด 2 ตำแหน่ง × ราคาปัด 2 ตำแหน่ง แบบแอปเดิม
    var lit = Math.round((parseFloat($('uLiters').value) || 0) * 100), pr = Math.round((parseFloat($('uPrice').value) || 0) * 100);
    return { lit100: lit, price_st: pr, amount_st: Math.round(lit * pr / 100) };
  }
  function calcLiters() { var m = moneyOf(); $('uLitersOut').textContent = m.amount_st > 0 ? baht(m.amount_st / 100) : '–'; }
  function paintOdoHint() {
    var b = lastOdo($('uTruck').value);
    if (!b) { $('odoPrev').innerHTML = '<span class="dt">ยังไม่เคยบันทึกของคันนี้</span>'; $('odoRun').textContent = '–'; return; }
    $('odoPrev').innerHTML = b.odo.toLocaleString('th-TH') + '<span class="dt">' + fmtDate(b.date) + '</span>';
    var cur = parseInt($('uOdo').value, 10) || 0, run = cur > b.odo ? cur - b.odo : 0;
    $('odoRun').innerHTML = run ? run.toLocaleString('th-TH') + '<span class="u">กม.</span>' : '–';
  }
  // เทียบกับรถประจำที่เจ้าของผูกไว้ (18 ธ.ค. 69) · ยังไม่ได้ผูก = เทียบกับคันที่คุณใช้ล่าสุดแทน
  function paintTruckHint() {
    var el = $('uTruckHint'); if (!el) return;
    var last = lastTruck(), cur = $('uTruck').value;
    var mine = myTrucks(), own = mine.length > 0;
    var nm = own ? 'รถประจำของคุณ' : 'คันที่คุณใช้ล่าสุด';
    if (!last) { el.innerHTML = '<span style="color:var(--ink3)">เลือกคันที่เติมเอง</span>'; return; }
    if (cur === last || (own && mine.indexOf(cur) >= 0)) { el.innerHTML = '<span style="color:var(--ok); font-weight:600">✓ ' + nm + '</span>'; return; }
    el.innerHTML = '<span style="color:var(--accent); font-weight:600">⚠️ ไม่ใช่' + nm + '</span> — ' + (own ? 'รถประจำ' : 'คันล่าสุด') + 'คือ ' + esc(truck(last).plate) + ' ถ้าเลือกผิดกดเปลี่ยนกลับได้';
  }
  function refreshCar3() {
    carousel($('car3'), uDraft.shots, 'cnt3', refreshCar3);
    $('shot3Req').innerHTML = uDraft.shots.length ? '<span style="color:var(--ok); font-weight:600">✓ แนบรูปแล้ว</span>' : '<span style="color:var(--accent); font-weight:600">* ต้องมีรูป' + (uSrc === 'tank' ? 'มิเตอร์ถัง' : 'ใบเสร็จ') + 'อย่างน้อย 1 รูป</span>';
  }
  function refreshCar4() {
    carousel($('car4'), uDraft.odoShots, 'cnt4', refreshCar4);
    $('shot4Req').innerHTML = uDraft.odoShots.length ? '<span style="color:var(--ok); font-weight:600">✓ แนบรูปแล้ว</span>' : '<span style="color:var(--accent); font-weight:600">* ต้องมีรูปเลขไมล์อย่างน้อย 1 รูป</span>';
  }
  function fuelLock(on) {
    FUEL_SAVING = on; var b = $('uSave'); if (!b) return;
    if (on) { if (!b.dataset.t) b.dataset.t = b.textContent; b.disabled = true; b.classList.add('saving'); b.textContent = '⏳ กำลังบันทึก…'; }
    else { b.disabled = false; b.classList.remove('saving'); if (b.dataset.t) b.textContent = b.dataset.t; }
  }
  function saveFuel() {
    if (FUEL_SAVING) return;
    if (addingGuard()) return;
    if (uSrc !== 'pump' && uSrc !== 'tank') { toast('เลือกก่อนว่าเติมที่ปั๊ม หรือถังท่าทราย'); $('uSrcChips').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    var tv = $('uTruck').value; if (!tv) { toast('เลือกรถที่เติมก่อน'); $('uTruck').focus(); return; }
    var ls = String($('uLiters').value || '').trim(), ps = String($('uPrice').value || '').trim();
    var lit = parseFloat(ls), pr = parseFloat(ps);
    if (!lit || lit <= 0) { toast('ใส่จำนวนลิตร' + (uSrc === 'tank' ? 'ตามมิเตอร์ถัง' : 'ตามใบเสร็จ') + 'ก่อน'); $('uLiters').focus(); return; }
    if (!/^\d+(\.\d{1,2})?$/.test(ls)) { toast('จำนวนลิตรต้องเป็นตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง'); $('uLiters').focus(); return; }
    if (lit > 600) { toast('ลิตรเยอะผิดปกติ (' + lit + ') ช่องนี้กรอกลิตร ไม่ใช่ยอดเงิน'); $('uLiters').focus(); return; }
    if (!pr || pr <= 0 || pr > 1000 || !/^\d+(\.\d{1,2})?$/.test(ps)) { toast('ใส่ราคาต่อลิตรก่อน (ตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง)'); $('uPrice').focus(); return; }
    var os = String($('uOdo').value || '').trim(), odo = parseInt(os, 10);
    if (!odo || odo <= 0 || !/^\d+$/.test(os)) { toast('ต้องกรอกเลขไมล์'); $('uOdo').focus(); return; }
    var prev = lastOdo(tv);
    if (prev && odo < prev.odo) { toast('เลขไมล์น้อยกว่าครั้งก่อน (' + prev.odo.toLocaleString('th-TH') + ') ตรวจอีกที'); $('uOdo').focus(); return; }
    if (!uDraft.shots.length) { toast('ต้องแนบรูป' + (uSrc === 'tank' ? 'มิเตอร์ถัง' : 'ใบเสร็จ') + 'อย่างน้อย 1 รูป'); $('car3').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (!uDraft.odoShots.length) { toast('ต้องแนบรูปเลขไมล์อย่างน้อย 1 รูป'); $('car4').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    var m = moneyOf(); if (m.amount_st < 1) { toast('ยอดเงินคำนวณไม่ได้ ตรวจลิตร/ราคา'); return; }
    var src = uSrc, note = $('uNote').value.trim();
    setLastTruck(tv);
    fuelLock(true);
    getGeo(function (pos) {
      fuelLock(false);
      var b = { truck_id: tv, source: src, amount_st: m.amount_st, price_per_l_st: m.price_st, odo: odo, photos_receipt: refs(uDraft.shots), photos_odo: refs(uDraft.odoShots) };
      if (note) b.note = note.slice(0, 500);
      if (pos) { b.lat = pos.lat; b.lng = pos.lng; }
      try { RC.send('fuel-add', b, 'เติมน้ำมัน ' + (m.lit100 / 100) + ' ลิตร'); } catch (e) { toast(e.message); return; }
      uDraft = { shots: [], odoShots: [] };
      $('uLiters').value = ''; $('uOdo').value = ''; $('uNote').value = '';
      $('uMoreBox').classList.add('hidden'); uSrc = '';
      refreshCar4(); paintFuelSrc();
      toast('บันทึกแล้ว ' + (src === 'tank' ? (m.lit100 / 100) + ' ลิตร จากถังท่าทราย' : baht(m.amount_st / 100) + ' บาท · ' + (m.lit100 / 100).toFixed(2) + ' ลิตร'));
      renderFuel();
    });
  }
  function canFixFuel(f) { return !f._pending && f.date === today(); }
  function fuelList(host, list) {
    host.innerHTML = '';
    if (!list.length) { host.innerHTML = '<div class="pad hint">ยังไม่มีรายการ</div>'; return; }
    list.forEach(function (f) {
      var row = document.createElement('div'); row.className = 'job frow';
      var rc = f.shots || [], oc = f.odoShots || [], fpics = rc.concat(oc);
      var pc = document.createElement('div'); pc.className = 'fpics';
      [[rc[0], 0, 'ใบเสร็จ' + (rc.length > 1 ? ' (' + rc.length + ')' : '')], [oc[0], rc.length, 'เลขไมล์' + (oc.length > 1 ? ' (' + oc.length + ')' : '')]].forEach(function (x) {
        var cell = document.createElement('div'); cell.className = 'fpic';
        if (x[0]) { var im = photoImg(x[0], 'thumb', x[2]); im.title = 'แตะเพื่อดูรูปเต็ม'; im.onclick = function () { zoom(fpics, x[1]); }; cell.appendChild(im); }
        else { var ph = document.createElement('div'); ph.className = 'thumb none'; ph.textContent = 'ไม่มีรูป'; cell.appendChild(ph); }
        var cap = document.createElement('span'); cap.textContent = x[2]; cell.appendChild(cap); pc.appendChild(cell);
      });
      row.appendChild(pc);
      var body = document.createElement('div'); body.className = 'body';
      var run = fuelRun(f), kml = fuelKmL(f);
      body.innerHTML = '<div class="jt">' + esc(truck(f.truck).plate) + (f.note ? ' · ' + esc(f.note) : '') + '</div><div class="meta">' +
        (f.src === 'tank' ? '<span class="pill t4">🛢️ ถังท่าทราย</span>' : '') + (f._pending ? '<span class="pill t4">' + (f._fail ? 'ส่งไม่ผ่าน' : 'รอส่ง') + '</span>' : '') +
        (f.liters ? '<span class="pill t3 num">' + f.liters.toFixed(2) + ' ลิตร</span>' : '') + (kml ? '<span class="pill t2 num">' + kml.toFixed(2) + ' กม./ล.</span>' : '') +
        (f.price ? '<span class="num">฿' + f.price.toFixed(2) + '/ล.</span>' : '') +
        '<span class="num">' + fmtDate(f.date) + '</span><span>' + clock(f.at) + ' น.</span>' +
        (f.odo ? '<span class="num">ไมล์ ' + f.odo.toLocaleString('th-TH') + '</span>' : '') + (run ? '<span class="num">วิ่ง ' + run.toLocaleString('th-TH') + ' กม.</span>' : '') +
        (run && f.amount ? '<span class="num">฿' + (f.amount / run).toFixed(2) + '/กม.</span>' : '') +
        (f.lat != null ? '<a class="geo" target="_blank" rel="noopener" href="' + mapsPoint(f) + '">' + (f.src === 'tank' ? '📍 จุดเติม' : '📍 ปั๊ม') + '</a>' : '') + '</div>';
      var amt = document.createElement('div'); amt.className = 'amt'; amt.textContent = baht(f.amount);
      row.appendChild(body); row.appendChild(amt); host.appendChild(row);
      var fbar = document.createElement('div'); fbar.className = 'fbar'; body.appendChild(fbar);
      if (canFixFuel(f)) {
        var fb = document.createElement('button'); fb.className = 'btn sm ghost'; fb.type = 'button'; fb.textContent = '✏️ แก้ทะเบียน'; fb.style.marginTop = '8px';
        fb.onclick = function () { openFixTruck(f, body, fb); }; fbar.appendChild(fb);
        var spn = document.createElement('div'); spn.className = 'jobedit hidden';
        var sbt = document.createElement('button'); sbt.className = 'btn sm ghost'; sbt.type = 'button'; sbt.textContent = '🖼️ เปลี่ยนรูป'; sbt.style.cssText = 'margin-top:8px; margin-left:6px';
        sbt.onclick = function () { if (!spn.classList.contains('hidden')) { spn.classList.add('hidden'); spn.innerHTML = ''; return; } spn.classList.remove('hidden'); buildSwapPhoto('fuel', f, spn); };
        fbar.appendChild(sbt); row.appendChild(spn);
      }
    });
  }
  function openFixTruck(f, body, btn) {
    if (busyGuard()) return;
    btn.classList.add('hidden');
    var box = document.createElement('div'); box.style.marginTop = '8px';
    var sel = document.createElement('select');
    activeTrucks(f.truck).forEach(function (t) { var o = document.createElement('option'); o.value = t.id; o.textContent = truckLabel(t); if (t.id === f.truck) o.selected = true; sel.appendChild(o); });
    var ok = document.createElement('button'); ok.className = 'btn sm primary'; ok.type = 'button'; ok.textContent = 'เปลี่ยนทะเบียน'; ok.style.marginRight = '8px';
    var no = document.createElement('button'); no.className = 'btn sm ghost'; no.type = 'button'; no.textContent = 'ยกเลิก';
    var bar = document.createElement('div'); bar.className = 'row'; bar.style.marginTop = '8px'; bar.appendChild(ok); bar.appendChild(no);
    box.appendChild(sel); box.appendChild(bar); body.appendChild(box);
    no.onclick = function () { renderFuel(); };
    ok.onclick = function () {
      var nw = sel.value; if (!nw || nw === f.truck) { renderFuel(); return; }
      try { RC.send('fuel-edit', { fuel_id: f.id, truck_id: nw }, 'แก้ทะเบียนน้ำมัน'); } catch (e) { toast(e.message); return; }
      toast('เปลี่ยนเป็น ' + truck(nw).plate + ' แล้ว'); renderFuel();
    };
  }
  function renderFuel() {
    fillSelect($('uTruck'), activeTrucks(), function (t) { return t.id; }, truckLabel, true);
    if (!$('uTruck').dataset.touched) { var def = lastTruck(); if (def) $('uTruck').value = def; }
    if (!$('uPrice').value) { var p = uSrc === 'tank' ? tankPrice() : pumpPrice(); if (p !== '') $('uPrice').value = p; }
    paintFuelSrc(); paintOdoHint(); paintTruckHint();
    var m = ym(today());
    var mine = fuelRows().filter(function (f) { return ym(f.date) === m; }).sort(function (a, b) { return b.at - a.at; });
    var todayL = mine.filter(function (f) { return f.date === today(); });
    var sum = function (L) { var s = 0; L.forEach(function (f) { s += f.amount; }); return s; };
    $('fuelTiles').innerHTML = tile('ค่าน้ำมันเดือนนี้', baht(sum(mine)), mine.length + ' ครั้ง', true) + tile('วันนี้', baht(sum(todayL)), todayL.length + ' ครั้ง');
    if (S.fuels === null) $('fuelList').innerHTML = '<div class="pad hint">กำลังโหลด…</div>'; else fuelList($('fuelList'), mine);
    refreshCar4();
  }

  /* ---------- ยอดของฉัน (ยอดเงินจากตัวกลาง my-earnings) ---------- */
  var Y = { m: null, jobs: null, unsub: null, earn: {}, at: {}, mon: {}, loadingYear: false, gen: 0 };   // gen: เปลี่ยนทุกครั้งที่ออก/ล้าง — ผลที่มาช้าหลังออกจากระบบ ไม่เขียนกลับ
  function monthOptions(el, count) {
    var cur = el.value, now = today(), y = parseInt(now.slice(0, 4), 10), mm0 = parseInt(now.slice(5, 7), 10);
    el.innerHTML = '';
    for (var i = 0; i < count; i++) { var mm = mm0 - i, yy = y; while (mm <= 0) { mm += 12; yy--; } var v = yy + '-' + pad(mm); var o = document.createElement('option'); o.value = v; o.textContent = fmtMonth(v); el.appendChild(o); }
    el.value = cur && Array.prototype.some.call(el.options, function (o) { return o.value === cur; }) ? cur : ym(now);
  }
  function wdDone(r) { var w = r && r.wd; return !!w && (w.linked === false || (Array.isArray(w.items) && Array.isArray(w.slips))); }
  function earnGet(m, force) {
    // Codex r4 ข้อ 3: ยอดเบิก/สลิปอ่านไม่สำเร็จ = ไม่จำนาน (ขอใหม่ได้หลัง 30 วิ) · ผลแบบเก่าที่ไม่มีรายการเบิก ถือว่าไม่ครบ
    var e = Y.earn[m], fresh = e && e.ok && Date.now() - (Y.at[m] || 0) < (m < ym(today()) && wdDone(e) ? 12 * 3600e3 : 30000);
    if (fresh && !force) return Promise.resolve(e);
    if (e && e._p) return e._p;
    // เดือนที่ผ่านไปแล้ว: จำผลไว้ในเครื่อง 12 ชม. (ตารางทั้งปีไม่ต้องขอตัวกลาง 12 ครั้งทุกครั้งที่เปิดแอป)
    var lk = 'rc_earn_v1_' + ((RC.me && RC.me.emp) || '') + '_' + m, past = m < ym(today());
    if (past && !force) { try { var c = JSON.parse(localStorage.getItem(lk) || 'null'); if (c && c.r && c.r.ok && wdDone(c.r) && Date.now() - c.at < 12 * 3600e3) { Y.earn[m] = c.r; Y.at[m] = c.at; return Promise.resolve(c.r); } } catch (x) {} }
    Y.at[m] = Date.now(); var g = Y.gen;
    var p = RC.read('my-earnings', { ym: m }).then(function (r) { if (g !== Y.gen) return { ok: false }; Y.earn[m] = r || { ok: false }; if (past && r && r.ok) { try { if (wdDone(r)) localStorage.setItem(lk, JSON.stringify({ at: Date.now(), r: r })); else localStorage.removeItem(lk); } catch (x) {} }   /* Codex r5 ข้อ 2: ผลใหม่ไม่ครบ = ลบของเก่าที่จำไว้ด้วย */ return Y.earn[m]; }, function () { if (g !== Y.gen) return { ok: false }; Y.earn[m] = { ok: false, code: 'offline' }; return Y.earn[m]; });
    Y.earn[m] = Object.assign({}, e || { ok: false, _loading: true }, { _p: p });
    return p;
  }
  function monGet(m) {   // สรุปเดือน (กม./คืน ของงานที่ใส่ราคาแล้ว) จาก rc_month ของตัวเอง
    if (Y.mon[m] !== undefined && m < ym(today())) return Promise.resolve(Y.mon[m]);
    return RC.db().collection('rc_month').doc(meId() + '_' + m).get().then(function (s) { Y.mon[m] = s.exists ? (s.data().totals || null) : null; return Y.mon[m]; }, function () { Y.mon[m] = null; return null; });
  }
  function mineListen() {
    if (Y.unsub) Y.unsub(); Y.unsub = null; Y.jobs = null;
    var m = Y.m;
    Y.unsub = RC.db().collection('rc_jobs').where('emp_id', '==', meId()).where('job_date', '>=', m + '-01').where('job_date', '<=', m + '-31').onSnapshot(function (s) {
      if (Y.m !== m) return;
      Y.jobs = s.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }).filter(function (d) { return !d.void && d.status === 'done'; }).map(rowJob);
      if (S.tab === 'mine') renderMine();
    }, function () { Y.jobs = []; if (S.tab === 'mine') renderMine(); });
  }
  var mineLimit = 10;
  function renderMine() {
    monthOptions($('minePick'), 3);
    var m = $('minePick').value;
    if (Y.m !== m) { Y.m = m; mineLimit = 10; mineListen(); }
    var r = Y.earn[m];
    if (!r || (!r.ok && !r._loading && !r._p && Date.now() - (Y.at[m] || 0) >= 30000)) {   /* ขอไม่สำเร็จ = เว้น 30 วิ (เดิมวาดใหม่แล้วขอใหม่ทันที วนไม่หยุด · 10 ธ.ค. 69) */ earnGet(m).then(function () { if (S.tab === 'mine' && Y.m === m) renderMine(); }); r = Y.earn[m]; }
    var list = sorted(Y.jobs || []), wait = list.filter(function (j) { return !j.priced; }).length;
    var days = {}; list.forEach(function (j) { days[j.date] = 1; });
    var h = '';
    if (!r || !r.ok) {
      h = (r && (r._loading || r._p) && !r.code) ? tile('รวมรับเดือนนี้', '…', 'กำลังโหลดยอด', true)
        : tile('รวมรับเดือนนี้', '–', esc(r && r.code === 'offline' ? 'ต้องต่อเน็ตเพื่อดูยอดเงิน' : 'ดูยอดไม่ได้ ' + ((r && r.error) || '')), true);
      h += tile('วันที่ออกงาน', Object.keys(days).length, 'วันในเดือนนี้');
    } else {
      var allowNet = Math.max(0, (r.allowanceSt || 0) - (r.deductSt || 0));
      h = tile('รวมรับเดือนนี้', baht(stB(r.totalSt)), 'ค่าเที่ยว + เบี้ยเลี้ยง' + (r.adjustSt ? ' · ปรับยอด ' + adjB(r.adjustSt) : ''), true) +
        tile('ค่าเที่ยว', baht(stB(r.jobPaySt)), (r.jobCount || 0) + ' งาน' + (wait ? ' · รอราคา ' + wait : '')) +
        tile('เบี้ยเลี้ยง', baht(stB(allowNet)), r.leaveDays ? 'เต็ม ' + baht(stB(r.allowanceSt)) + ' · ลา ' + r.leaveDays + ' วัน หัก ' + baht(stB(r.deductSt)) : 'ไม่มีวันลา') +
        tile('วันที่ออกงาน', Object.keys(days).length, 'วันในเดือนนี้');
      // ยอดเบิก จากหน้าเงินเดือนท่าทราย · 9 ธ.ค. 69 (แบบ r1 รูป 1): การ์ด "เบิกแล้ว" + "เหลือรับ (ประมาณ)" = รวมรับ − เบิก · รายการทีละครั้งอยู่ใต้การ์ด
      var w = r.wd;
      if (w && w.linked) {
        var wdSt = (w.advanceSt || 0) + (w.settleSt || 0), wdN = (w.advanceN || 0) + (w.settleN || 0);
        h += tile('เบิกแล้ว', baht(stB(wdSt)), wdN ? wdN + ' ครั้ง · ดูรายการด้านล่าง' : 'ยังไม่ได้เบิกเดือนนี้');
        h += '<div class="tile wdleft"><div class="k">เหลือรับ (ประมาณ)</div><div class="v">' + (r.carriedTo ? '0' : baht(stB((r.totalSt || 0) - wdSt))) + '</div><div class="s">' + (r.carriedTo ? 'ยกไปรวมรอบ ' + esc(fmtMonth(r.carriedTo)) + ' แล้ว' : 'รวมรับ − เบิก · ก่อนหักอื่น ๆ') + '</div></div>';
      } else h += tile('ยอดเบิก', '–', w && w.linked === false ? 'ยังไม่ได้จับคู่ชื่อกับหน้าเงินเดือน (แจ้งเจ้าของ)' : 'ดูไม่ได้ตอนนี้ ลองใหม่ภายหลัง');
    }
    $('myTiles').innerHTML = h;
    renderMyWd(m, r && r.ok ? r.wd : null, r && r.ok ? adjCard(r) : '');
    $('foldJobsSub').textContent = Y.jobs ? list.length + ' งาน' : '';
    if (Y.jobs === null) $('myJobs').innerHTML = '<div class="pad hint">กำลังโหลด…</div>'; else jobList($('myJobs'), list.slice(0, mineLimit));
    var more = $('mineMore');
    if (list.length > mineLimit) { more.classList.remove('hidden'); more.textContent = 'ดูรายการเพิ่ม (เหลืออีก ' + (list.length - mineLimit) + ')'; } else more.classList.add('hidden');
    renderMyYear();
  }
  // รายการเบิกของเดือน + ปุ่มดูสลิป (สลิปที่เจ้าของติดชื่อคนนี้ไว้เท่านั้น · เซิร์ฟเวอร์กรองแล้ว)
  function wdDate(d) { return /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) ? esc(fmtDate(d)) : 'ไม่ระบุวันที่'; }
  function slipKeyOf(it) { return it.k === 's' ? 'c:' + it.p : 'd:' + it.d; }
  // ปรับยอดตอนจ่าย (26 ธ.ค. 69): หัก/เพิ่มที่เจ้าของลงไว้ในรอบนี้ แยกบรรทัดพร้อมเลขที่งานและเหตุผล
  function adjB(st) { return (st < 0 ? '−' : '+') + baht(stB(Math.abs(st))); }
  function adjCard(r) {
    var L = r && Array.isArray(r.adjusts) ? r.adjusts : [];
    if (!L.length) return '';
    return '<div class="wdcard"><div class="wd-h">± ปรับยอดตอนจ่าย<span class="r">' + adjB(r.adjustSt || 0) + '</span></div>' + L.map(function (x) {
      return '<div class="wd-r"><div class="wd-d">' + esc(x.k === 'carry' ? x.reason : (x.st < 0 ? 'ปรับลด' : 'ปรับเพิ่ม') + (x.no ? ' งาน ' + x.no : '') + (x.d ? ' (' + fmtDate(x.d).slice(0, 5) + ')' : '') + ' ' + x.reason) + '</div><span class="wd-a">' + adjB(x.st) + '</span></div>';
    }).join('') + '</div>';
  }
  function renderMyWd(m, w, pre) {
    var box = $('myWd');
    if (!w || !w.linked || !Array.isArray(w.items)) { box.innerHTML = pre; return; }
    var slips = Array.isArray(w.slips) ? w.slips : null, byKey = {}, used = {};
    (slips || []).forEach(function (x) { var k = x.c ? 'c:' + x.c : 'd:' + x.d; (byKey[k] = byKey[k] || []).push(x.id); });
    var tot = (w.advanceSt || 0) + (w.settleSt || 0);
    var h = pre + '<div class="wdcard"><div class="wd-h">💵 รายการเบิก ' + esc(fmtMonth(m)) + '<span class="r">รวม ' + baht(stB(tot)) + '</span></div>';
    if (!w.items.length) h += '<div class="wd-r"><div class="wd-d hint">ยังไม่มีรายการเบิกเดือนนี้</div></div>';
    w.items.forEach(function (it, i) {
      var k = slipKeyOf(it), ids = it.k === 's' ? (it.p ? byKey[k] : null) : (it.d ? byKey[k] : null);
      if (ids) used[k] = 1;
      var lab = it.k === 's' ? '<span class="wd-k s">จ่ายปิดงวด' + (it.p === '1-15' ? ' 1–15' : it.p === '16-end' ? ' 16–สิ้นเดือน' : '') + '</span>' : '<span class="wd-k">เบิก</span>';
      h += '<div class="wd-r"><div class="wd-d"><b>' + wdDate(it.d) + '</b>' + lab + '</div>' +
        (ids ? '<button class="btn sm ghost" type="button" data-slip="' + esc(k) + '">🧾 สลิป' + (ids.length > 1 ? ' ' + ids.length : '') + '</button>' : '<span class="wd-no">' + (slips ? 'ยังไม่มีสลิป' : '') + '</span>') +
        '<span class="wd-a">' + baht(stB(it.st)) + '</span></div>';
    });
    // สลิปที่ติดชื่อแต่ไม่มีรายการเบิกตรงวัน/งวด (เช่น โอนรวมวันอื่น) ยังให้ดูได้
    Object.keys(byKey).forEach(function (k) {
      if (used[k]) return;
      h += '<div class="wd-r"><div class="wd-d"><b>' + (k.charAt(0) === 'd' ? wdDate(k.slice(2)) : 'งวด ' + (k === 'c:1-15' ? '1–15' : '16–สิ้นเดือน')) + '</b><span class="wd-k">สลิป</span></div>' +
        '<button class="btn sm ghost" type="button" data-slip="' + esc(k) + '">🧾 สลิป' + (byKey[k].length > 1 ? ' ' + byKey[k].length : '') + '</button></div>';
    });
    h += '<div class="wd-f">ยอดเบิกมาจากโปรแกรมเงินเดือน (ท่าทราย)' + (slips ? ' · กด 🧾 เพื่อดูสลิปโอน' : ' · ดูสลิปไม่ได้ตอนนี้') + '</div></div>';
    box.innerHTML = h;
    var bs = box.querySelectorAll('[data-slip]');
    for (var i = 0; i < bs.length; i++) (function (b) { b.onclick = function () { openSlips(byKey[b.getAttribute('data-slip')] || [], b); }; })(bs[i]);
  }
  // เปิดรูปสลิป: ขอจากตัวกลางทีละใบ (ต้องออนไลน์) · จำไว้ในหน่วยความจำ (ไม่เก็บลงเครื่อง) · ใช้กล่องดูรูปเดิม (หมุน/ซูมได้ ไม่บันทึกอะไร)
  var SLIP_IMG = {}, SLIP_GEN = -1;
  function slipGet(id) {
    if (SLIP_GEN !== Y.gen) { SLIP_IMG = {}; SLIP_GEN = Y.gen; }
    if (SLIP_IMG[id]) return SLIP_IMG[id];
    var g = SLIP_GEN, p, drop = function () { if (SLIP_GEN === g && SLIP_IMG[id] === p) delete SLIP_IMG[id]; };   // Codex r6: คำขอเก่าไม่ลบของบัญชีใหม่
    p = RC.read('my-wd-slip', { id: id }).then(function (r) {
      if (!r || !r.ok || typeof r.img !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(r.img)) { drop(); throw new Error((r && r.error) || 'เปิดสลิปไม่ได้'); }
      return r.img;
    }, function (e) { drop(); throw e; });
    return (SLIP_IMG[id] = p);
  }
  function openSlips(ids, btn) {
    if (!ids.length) return;
    if (btn) { btn.disabled = true; btn.dataset.t = btn.textContent; btn.textContent = 'กำลังเปิด…'; }
    var g = Y.gen;   // Codex r2 ข้อ 6: ออกจากระบบ/เปลี่ยนคนระหว่างรอ = ไม่เปิดรูป
    Promise.all(ids.map(slipGet)).then(function (imgs) { if (g === Y.gen && S.on) zoom(imgs, 0); }, function (e) { toast('เปิดสลิปไม่ได้: ' + (e && e.message || 'ลองใหม่อีกครั้ง')); })
      .then(function () { if (btn) { btn.disabled = false; btn.textContent = btn.dataset.t; } });
  }
  function renderMyYear() {
    var y = today().slice(0, 4), thisMonth = ym(today());
    $('yearLabel').textContent = (parseInt(y, 10) + 543);
    var months = []; for (var i = 1; i <= 12; i++) { var mk = y + '-' + pad(i); if (mk > thisMonth) break; months.push(mk); }
    var totFee = 0, totAllow = 0, totJobs = 0, totNights = 0, totKm = 0, worked = 0, missing = [], totCarry = 0, totAdj = 0;   // totAdj เป็นสตางค์
    var totWd = 0, wdKnown = false, wdGap = false;
    var h = '<thead><tr><th>เดือน</th><th class="r">งาน</th><th class="r">ค่าเที่ยว</th><th class="r">เบี้ยเลี้ยง</th><th class="r">รวมรับ</th><th class="r">เบิก</th></tr></thead><tbody>';
    months.forEach(function (mk) {
      var r = Y.earn[mk], mo = Y.mon[mk];
      if (!r || (!r.ok && !r._p && !r.code)) missing.push(mk);
      var ok = r && r.ok, any = ok && ((r.jobCount || 0) > 0 || (r.totalSt || 0) !== 0 || !!(r.adjusts && r.adjusts.length));
      var fee = ok ? stB(r.jobPaySt) : 0, allow = ok ? stB(Math.max(0, (r.allowanceSt || 0) - (r.deductSt || 0))) : 0;
      if (any) { if ((r.jobCount || 0) > 0 || (r.totalSt || 0) - (r.adjustSt || 0) > 0) worked++; var ca = (r.adjusts || []).reduce(function (s, x) { return s + (x.k === 'carry' ? x.st : 0); }, 0); totCarry += ca; totAdj += (r.adjustSt || 0) - ca; totFee += fee; totAllow += allow; totJobs += r.jobCount || 0; }
      if (mo) { totNights += mo.nights || 0; totKm += (mo.km_t || 0) / 10; } else if (Y.mon[mk] === undefined) monGet(mk).then(function () { if (S.tab === 'mine') renderMyYear(); });
      var dash = ok ? '–' : (r && r.code ? '!' : '…');
      var w = ok && r.wd && r.wd.linked ? r.wd : null, wdSt = w ? (w.advanceSt || 0) + (w.settleSt || 0) : 0;
      if (w) { wdKnown = true; totWd += stB(wdSt); } else wdGap = true;   // Codex r1 ข้อ 4: บางเดือนดูยอดเบิกไม่ได้ = รวมทั้งปีไม่ครบ
      // 9 ธ.ค. 69: ซ่อนเดือนที่โหลดแล้วไม่มีงานและไม่มีเบิก (ยกเว้นเดือนนี้)
      if (ok && !any && w && !wdSt && mk !== thisMonth) return;   // Codex r3 ข้อ 5: ซ่อนเฉพาะเดือนที่รู้แน่ว่าเบิก 0
      h += '<tr' + (mk === thisMonth ? ' style="background:var(--surface2)"' : '') + '><td style="white-space:nowrap">' + TH_MS[parseInt(mk.slice(5), 10) - 1] + '' + '</td>' +
        '<td class="r num">' + (any ? r.jobCount : dash) + '</td><td class="r num">' + (any ? baht(fee) : dash) + '</td><td class="r num">' + (any ? baht(allow) : dash) + '</td>' +
        '<td class="r num" style="font-weight:600">' + (any ? baht(stB(r.totalSt)) + (r.adjustSt ? '<div class="hint">ปรับ ' + adjB(r.adjustSt) + '</div>' : '') : dash) + '</td>' +
        '<td class="r num">' + (w ? (wdSt ? baht(stB(wdSt)) : '–') : dash) + '</td></tr>';
    });
    h += '</tbody><tfoot><tr><td>รวมทั้งปี</td><td class="r num">' + totJobs + '</td><td class="r num">' + baht(totFee) + '</td><td class="r num">' + baht(totAllow) + '</td><td class="r num">' + baht(totFee + totAllow + stB(totAdj)) + '</td><td class="r num">' + (wdKnown ? baht(totWd) + (wdGap ? '*' : '') : '–') + '</td></tr></tfoot>';
    $('foldYearSub').textContent = 'รวมรับ ' + baht(totFee + totAllow + stB(totAdj));
    if (wdKnown && wdGap) h = '<caption style="caption-side:bottom; text-align:left; padding:8px; font-size:12px; color:var(--ink3)">* ยอดเบิกรวมยังไม่ครบ บางเดือนดูไม่ได้ตอนนี้</caption>' + h;
    $('yearTable').innerHTML = h;
    $('yearTiles').innerHTML = tile('รวมรับทั้งปี', baht(totFee + totAllow + stB(totAdj)), 'ค่าเที่ยว + เบี้ยเลี้ยง' + (totAdj ? ' · ปรับยอด ' + adjB(totAdj) : '') + (totCarry ? ' · ไม่นับยอดยกข้ามเดือนซ้ำ' : '') + ' ปี ' + (parseInt(y, 10) + 543), true) +
      tile('ค่าเที่ยวทั้งปี', baht(totFee), totJobs + ' งาน' + (totNights ? ' · นอนหน้างาน ' + totNights + ' คืน' : '')) +
      tile('เบี้ยเลี้ยงทั้งปี', baht(totAllow), worked + ' เดือนที่มีงาน') + tile('ระยะทางทั้งปี', totKm.toFixed(0), 'กิโลเมตร');
    // ดึงยอดเดือนที่ยังไม่มีทีละเดือน (ไม่ยิงพร้อมกัน) แล้ววาดใหม่
    if (missing.length && !Y.loadingYear) {
      Y.loadingYear = true;
      missing.reduce(function (p, mk) { return p.then(function () { return earnGet(mk); }); }, Promise.resolve()).then(function () { Y.loadingYear = false; if (S.tab === 'mine') renderMyYear(); });
    }
  }

  /* ---------- หน้าจอ/การนำทาง ---------- */
  function nav(k) { if (S.go) S.go(k); else show(k); }
  function show(k) {
    S.tab = k;
    if (k === 'home') renderHome();
    else if (k === 'fuel') renderFuel();
    else if (k === 'mine') { var cur = ym(today()); earnGet(Y.m || cur).then(function () { if (S.tab === 'mine') renderMine(); }); renderMine(); }
    else if (k === 'new') paintBusy();
    else if (k === 'preq') renderPreq();
    else if (k === 'finish') { if (fin) { paintFinHead(); paintStops(); paintEndGeo(); } }
  }
  function repaint() {
    if (!S.on) return;
    if (S.tab === 'home') renderHome();
    else if (S.tab === 'fuel') renderFuel();
    else if (S.tab === 'preq') renderPreq();
    else if (S.tab === 'finish' && fin) { refreshFin(); paintStops(); paintEndGeo(); }
    else if (S.tab === 'mine' && Y.jobs) jobList($('myJobs'), sorted(Y.jobs).slice(0, mineLimit));
  }
  // งานในหน้าปิดงานได้ id จริง/ข้อมูลใหม่จากฐาน → ใช้แถวใหม่ (ร่างปิดงานผูกกับ id จริงเดียวกัน)
  function refreshFin() {
    if (!fin) return;
    var k = RC.resolveRef(fin.id), nu = null;
    allJobs().forEach(function (j) { if (RC.resolveRef(j.id) === k) nu = j; });
    if (nu) fin = nu;
  }
  function wire() {
    $('btnNew').onclick = function () { openNew(); };
    $('typeChange').onclick = function () { draft._picked = false; paintNew(); };
    $('cancelNew').onclick = function () { nav('home'); };
    $('fDate').onchange = function () {
      var v = this.value, lo = shift(today(), -BACK_DAYS);
      if (!v || v > today() || v < lo) { toast('ลงงานย้อนหลังได้ไม่เกิน ' + BACK_DAYS + ' วัน (' + fmtDate(lo) + ' ถึงวันนี้)', 4000); this.value = today(); }
      $('dateLabel').textContent = fmtDate(this.value);
    };
    $('btnStart').onclick = function () { var b = activeJob(); if (b) { openFinish(b); return; } startJob(); };
    $('backFinish').onclick = function () { readFinForm(); nav('home'); };
    $('btnEndGeo').onclick = pinEnd;
    $('cam1').onchange = function () { addShots(this.files, draft.shots, refreshCar1); this.value = ''; };
    $('file1').onchange = function () { addShots(this.files, draft.shots, refreshCar1); this.value = ''; };
    $('cam2').onchange = function () { if (fin) addShots(this.files, fdOf(fin).shotsEnd, refreshCar2); this.value = ''; };
    $('file2').onchange = function () { if (fin) addShots(this.files, fdOf(fin).shotsEnd, refreshCar2); this.value = ''; };
    $('fBill').oninput = readFinForm; $('finNote').oninput = readFinForm;
    $('cam5').onchange = function () { if (sDraft) addShots(this.files, sDraft.shots, refreshCar5); this.value = ''; };
    $('file5').onchange = function () { if (sDraft) addShots(this.files, sDraft.shots, refreshCar5); this.value = ''; };
    $('btnAddStop').onclick = openStop;
    $('btnSaveStop').onclick = saveStop;
    $('btnStopBack').onclick = function () { if (sDraft) dropShots(sDraft.shots); sDraft = null; nav('finish'); };
    $('btnStopGeo').onclick = function () {
      if (!sDraft) return;
      var b = $('btnStopGeo'), orig = b.textContent, d0 = sDraft;
      b.disabled = true; b.textContent = 'กำลังหาพิกัด…';
      getGeo(function (p) {
        b.disabled = false; b.textContent = orig;
        if (sDraft !== d0) return;
        if (!p) { $('stopGeoText').textContent = 'ปักไม่ได้'; toast('เปิดสิทธิ์ตำแหน่งในเบราว์เซอร์ก่อน แล้วลองใหม่'); return; }
        sDraft.lat = p.lat; sDraft.lng = p.lng; paintStopGeo(); toast('ปักพิกัดจุดแวะแล้ว');
      });
    };
    $('moreToggle').onclick = function () { $('moreBox').classList.toggle('hidden'); };
    $('btnDone').onclick = doneJob;
    armBtn($('btnCancelJob'), 'ยกเลิกงานนี้จริงไหม? กดอีกครั้ง', cancelJob);
    $('cam3').onchange = function () { addShots(this.files, uDraft.shots, refreshCar3); this.value = ''; };
    $('file3').onchange = function () { addShots(this.files, uDraft.shots, refreshCar3); this.value = ''; };
    $('cam4').onchange = function () { addShots(this.files, uDraft.odoShots, refreshCar4); this.value = ''; };
    $('file4').onchange = function () { addShots(this.files, uDraft.odoShots, refreshCar4); this.value = ''; };
    $('uMoreToggle').onclick = function () { $('uMoreBox').classList.toggle('hidden'); };
    $('uTruck').onchange = function () { this.dataset.touched = '1'; paintOdoHint(); paintTruckHint(); };
    $('uPrice').oninput = calcLiters; $('uLiters').oninput = calcLiters;
    $('uSrcChips').onclick = function (e) { var b = e.target && e.target.closest ? e.target.closest('[data-src]') : null; if (b) setFuelSrc(b.dataset.src); };
    $('uOdo').oninput = paintOdoHint;
    $('uSave').onclick = saveFuel;
    $('minePick').onchange = function () { mineLimit = 10; renderMine(); };
    $('mineMore').onclick = function () { mineLimit += 10; renderMine(); };
    $('lb').onclick = function (e) { if (e.target === this) lbClose(); };
    $('lbClose').onclick = lbClose;
    $('lbPrev').onclick = function (e) { e.stopPropagation(); lbGo(-1); };
    $('lbNext').onclick = function (e) { e.stopPropagation(); lbGo(1); };
    $('lbRotL').onclick = function (e) { e.stopPropagation(); lbRot(-90); };
    $('lbRotR').onclick = function (e) { e.stopPropagation(); lbRot(90); };
    $('lbZoomOut').onclick = function (e) { e.stopPropagation(); lbZoomBy(1 / 1.5); };
    $('lbZoomIn').onclick = function (e) { e.stopPropagation(); lbZoomBy(1.5); };
    $('lbZoomLv').onclick = function (e) { e.stopPropagation(); lbZoomBy(1, true); };
    document.addEventListener('keydown', function (e) {
      if (!$('lb').classList.contains('on')) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); lbGo(-1); } else if (e.key === 'ArrowRight') { e.preventDefault(); lbGo(1); }
      else if (e.key === 'Escape') { e.preventDefault(); lbClose(); } else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); lbRot(e.shiftKey ? -90 : 90); }
      else if (e.key === '+' || e.key === '=') { e.preventDefault(); lbZoomBy(1.5); } else if (e.key === '-') { e.preventDefault(); lbZoomBy(1 / 1.5); } else if (e.key === '0') { e.preventDefault(); lbZoomBy(1, true); }
    }, true);
    $('askOk').onclick = function () { askDone(true); };
    $('askCancel').onclick = function () { askDone(false); };
    $('askInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') askDone(true); });
    $('ask').onclick = function (e) { if (e.target === this) askDone(false); };
    buildChoices();
  }

  // รูป/งาน @ref ที่ร่างถืออยู่ (กันงานล้างรูปเก่าในเครื่องลบ และกันผลเปิดงานที่ฟอร์มอ้างถูกล้าง)
  RC.holdFn = function () {
    var ph = [], rf = [];
    var add = function (arr) { (arr || []).forEach(function (x) { if (x && x.id) ph.push(x.id); }); };
    add(draft.shots); add(uDraft.shots); add(uDraft.odoShots); if (sDraft) add(sDraft.shots);
    Object.keys(FD).forEach(function (k) { add(FD[k].shotsEnd); if (RC.isRef(k)) rf.push(k); });
    if (SWAP && SWAP.id) ph.push(SWAP.id);
    if (PQ.ph && PQ.ph.id) ph.push(PQ.ph.id);
    if (fin && RC.isRef(fin.id)) rf.push(fin.id);
    if (sDraft && sDraft.job && RC.isRef(sDraft.job.id)) rf.push(sDraft.job.id);
    return { photos: ph, refs: rf };
  };
  RC.on('queue', function () { if (!S.on) return; if (S.tab === 'preq') { paintPreq(); return; } if (S.tab === 'home' || S.tab === 'finish' || (S.tab === 'fuel' && !FUEL_SAVING)) repaint(); });
  RC.on('sent', function (x) { if (x && x.item && x.item.cmd === 'fuel-add' && x.result && x.result.warn) toast('⚠️ ' + x.result.warn, 6000); });

  var wired = false;
  window.RCDriver = {
    // rc-app เรียกตอนคนขับเข้าแอป · go = ฟังก์ชันเปลี่ยนหน้าของ rc-app (แท็บ + ซ่อน/โชว์ section)
    attach: function (o) { if (!wired) { wire(); wired = true; } S.go = o.go; S.retry = o.retry; S.on = true; start(); if (window.RCOwner && window.RCOwner.pushMount) window.RCOwner.pushMount($('drvPush'), toast); },
    detach: function () {
      S.on = false; stopAll(); clearInterval(WAIT_TICK); clearTimeout(UNDO_T); UNLOADING = {};
      preqDrop(); PQ.list = null; PQ.sel = null; PQ.sent = {}; PQ.err = ''; PQ.tidyAt = 0; PQ.tidyRun = false; PQ.tg++; if ($('preqBar')) $('preqBar').innerHTML = ''; if (window.RCOwner && window.RCOwner.pushUnmount) window.RCOwner.pushUnmount();
      dropShots(draft.shots); draft.shots = []; dropShots(uDraft.shots); dropShots(uDraft.odoShots); uDraft = { shots: [], odoShots: [] };
      if (sDraft) dropShots(sDraft.shots); sDraft = null; Object.keys(FD).forEach(function (k) { dropShots(FD[k].shotsEnd); }); FD = {}; fin = null;
      S.jobs = S.open = null; S.fuels = null; Y.gen++; Y.earn = {}; Y.at = {}; Y.mon = {}; Y.m = null; Y.jobs = null;
    },
    data: function (jobs, open, err) { S.jobs = jobs; S.open = open; S.err = err || null; },
    show: show,
    tabs: ['home', 'fuel', 'mine', 'new', 'finish', 'stop', 'preq'],
    wipe: function () { Y.gen++; Y.earn = {}; Y.at = {}; SLIP_IMG = {}; try { $('myWd').innerHTML = ''; $('myTiles').innerHTML = ''; $('yearTable').innerHTML = ''; $('yearTiles').innerHTML = ''; $('foldYearSub').textContent = ''; $('foldJobsSub').textContent = ''; } catch (x) {} lbArr = []; lbSt = [];   /* Codex r3 ข้อ 1: ล้างยอดเบิก/ยอดเงินบนหน้าจอด้วย */ try { if ($('lb').classList.contains('on')) { $('lb').classList.remove('on'); document.body.style.overflow = ''; } $('lbBox').innerHTML = ''; } catch (x) {}   /* Codex r5 ข้อ 1: ลบรูปในกล่องเสมอ แม้ปิดกล่องไปแล้ว */   /* ออกจากระบบ = ล้างรูปสลิปที่จำไว้ + ปิดกล่องดูรูป (Codex r2 ข้อ 6) */ try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf('rc_earn_') === 0) localStorage.removeItem(k); }); } catch (x) {}   /* ออกจากระบบ = ล้างยอดเงินที่จำไว้ (Codex r1) */ ['liveBox', 'homeTiles', 'homeJobs', 'fuelTiles', 'fuelList', 'myTiles', 'myJobs', 'yearTiles', 'yearTable', 'finHead', 'stopHead', 'stopList'].forEach(function (id) { if ($(id)) $(id).innerHTML = ''; }); }
  };
})();
