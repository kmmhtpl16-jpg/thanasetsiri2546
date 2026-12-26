/* rc-app.js — หน้าจอแอปค่าเที่ยวรุ่งชัย (ขั้น B3a: ล็อกอิน + โครงแท็บ + อ่านงานของตัวเอง)
   ทุกข้อความจากฐาน/ผู้ใช้ใส่ด้วย textContent เท่านั้น (ไม่ใช้ innerHTML กับข้อมูล) */
(function () {
  'use strict';
  var RC = window.RC;
  function $(id) { return document.getElementById(id); }
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'cls') e.className = attrs[k];
      else if (k === 'on') Object.keys(attrs.on).forEach(function (ev) { e.addEventListener(ev, attrs.on[ev]); });
      else e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function show(id, on) { $(id).classList.toggle('hidden', !on); }
  var toastT = null;
  function toast(m, ms) { var t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove('on'); }, ms || 3200); }
  function say(m, bad) { var s = $('loginState'); s.textContent = m || ''; s.style.color = bad ? 'var(--bad, #c00)' : ''; }
  function bkkToday() { return new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10); }
  function addDays(d, n) { return new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
  function baht(st) { return (Number(st || 0) / 100).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }

  // ---------- ล็อกอิน ----------
  // 2 ทาง (คุณหลิงเลือก 4 ธ.ค. 69): 'claim' = ครั้งแรก เลือกชื่อที่ยังไม่มีคนรับ + ตั้ง PIN เอง · 'pin' = เคยเข้าแล้ว/เปลี่ยนมือถือ ใส่ PIN เดิม
  // ทั้ง 2 ทางต้องรอเจ้าของอนุมัติ · ตั้งระบบ (#setup) = แสดงทุกชื่อ
  var people = [], MODE = 'claim';
  function pinWeak(p) { return !/^\d{6}$/.test(p) || /^(\d)\1{5}$/.test(p) || '0123456789012'.indexOf(p) >= 0 || '9876543210987'.indexOf(p) >= 0; }   // เท่ากับ weakPin ฝั่งเซิร์ฟเวอร์
  function renderPick() {
    var claim = MODE === 'claim' && !setupMode();
    var list = setupMode() ? people : people.filter(function (p) { return claim ? p.st === 'free' : p.st === 'pin'; });
    var sel = $('whoSel'), keep = sel.value; sel.textContent = '';
    sel.appendChild(el('option', { value: '', text: '— เลือกชื่อ —' }));
    list.forEach(function (p) { sel.appendChild(el('option', { value: p.emp_id, text: p.name || '(ไม่มีชื่อ)' })); });
    if (list.some(function (p) { return p.emp_id === keep; })) sel.value = keep;
    $('pickTitle').textContent = setupMode() ? '' : claim ? 'เข้าแอปครั้งแรก: เลือกชื่อ แล้วตั้ง PIN ของคุณเอง' : 'เคยเข้าแล้ว / เปลี่ยนมือถือ: ใส่ PIN เดิมของคุณ';
    $('pickEmpty').textContent = list.length ? '' : claim ? 'ไม่มีชื่อที่ยังไม่ได้ตั้ง PIN — ถ้าคุณเคยเข้าแล้ว กดปุ่มด้านล่าง · ถ้าไม่มีชื่อคุณ ติดต่อเจ้าของ' : 'ยังไม่มีใครตั้ง PIN — กดปุ่มด้านล่างเพื่อตั้ง PIN ครั้งแรก';
    show('pickEmpty', !list.length);
    $('pinLbl').textContent = claim ? 'ตั้ง PIN 6 หลักของคุณ' : 'PIN 6 หลัก';
    show('pin2Box', claim); $('pinIn').value = ''; $('pin2In').value = '';
    $('pinGo').textContent = claim ? 'ส่งให้เจ้าของอนุมัติ' : 'เข้าสู่ระบบ';
    $('modeSwap').textContent = claim ? 'เคยเข้าแล้ว / เปลี่ยนมือถือ' : 'ยังไม่เคยเข้า (ตั้ง PIN ครั้งแรก)';
    show('modeSwap', !setupMode());
  }
  function loadNames(keepMode) {
    say('กำลังโหลดรายชื่อ…');
    return RC.names().then(function (r) {
      if (!r.ok) { say(r.error || 'โหลดรายชื่อไม่ได้', true); show('retryBtn', true); $('retryBtn').onclick = boot; return; }
      people = (r.people || []).filter(function (p) { return p && typeof p.emp_id === 'string'; });
      if (!keepMode) MODE = people.some(function (p) { return p.st === 'free'; }) ? 'claim' : 'pin';
      renderPick();
      say(''); show('stepPick', true); show('stepWait', false); show('stepSetup', setupMode()); show('setupKeyBox', setupMode());
    });
  }
  // ---------- ตั้งระบบครั้งแรก (เปิดด้วย #setup · ใช้ได้ครั้งเดียวในฐาน) ----------
  function setupMode() { return location.hash === '#setup'; }
  function setupClear() { $('setupKeyIn').value = ''; $('setupPinOut').textContent = ''; show('setupPinBox', false); }
  function setupGo() {
    if (busy) return;
    var emp = $('whoSel').value, k = $('setupKeyIn').value;
    $('setupKeyIn').value = '';   // อ่านแล้วล้างช่องทันที (ไม่ค้างในหน้า)
    if (!emp) { say('เลือกชื่อเจ้าของก่อน แล้วใส่รหัสใหม่', true); return; }
    if (!/^[A-Za-z0-9_-]{40,200}$/.test(k)) { say('รหัสตั้งระบบผิดรูป (ต้องเป็นตัวอักษร/ตัวเลขต่อกัน 40 ตัวขึ้นไป ไม่มีช่องว่าง)', true); return; }
    if (RC.device()) { k = ''; say('เครื่องนี้มีข้อมูลเครื่องค้างจากครั้งก่อน — กำลังลองเข้าด้วยเครื่องนั้น (ถ้าใช้ไม่ได้ ระบบจะล้างให้เอง แล้วค่อยตั้งใหม่)'); enter(); return; }
    var p = people.find(function (x) { return x.emp_id === emp; });
    busy = true; say('กำลังตั้งระบบ…');
    RC.setup(emp, p ? p.name : '', k).catch(function (e) { return { ok: false, error: 'บันทึกในเครื่องไม่ได้ (' + (e && e.message || e) + ')' }; }).then(function (r) {
      busy = false; k = '';
      if (r.ok) {
        $('setupPinOut').textContent = r.pin; show('setupPinBox', true); show('setupKeyBox', false); show('stepPick', false);
        say('จด PIN นี้ไว้ (แสดงครั้งเดียว · ใช้ตอนเข้าเครื่องอื่นหรือเข้าใหม่) แล้วกด "เข้าแอป"');
        return;
      }
      if (r.code === 'offline') { say('เน็ตหลุดระหว่างตั้งระบบ — กด "ลองใหม่" ระบบจะลองเข้าด้วยเครื่องนี้ (ถ้าตั้งสำเร็จแล้ว ให้ตั้ง PIN ใหม่ให้ตัวเองในแท็บตั้งค่า)', true); show('retryBtn', true); $('retryBtn').onclick = boot; return; }
      say(r.error || 'ตั้งระบบไม่ได้', true);
    });
  }
  function setupEnter() { setupClear(); show('stepSetup', false); if (setupMode()) history.replaceState(null, '', location.pathname + location.search); enter(); }
  var busy = false;
  function pinGo() {
    if (busy) return;
    var claim = MODE === 'claim' && !setupMode();
    var emp = $('whoSel').value, pin = $('pinIn').value.trim(), pin2 = $('pin2In').value.trim();
    if (!emp) { say('เลือกชื่อก่อน', true); return; }
    if (!/^\d{6}$/.test(pin)) { say('PIN ต้องเป็นตัวเลข 6 หลัก', true); return; }
    if (claim && pinWeak(pin)) { say('PIN ง่ายเกินไป (เลขเรียง/เลขซ้ำ) ตั้งใหม่', true); $('pinIn').value = ''; $('pin2In').value = ''; return; }
    if (claim && pin !== pin2) { say('PIN 2 ช่องไม่ตรงกัน พิมพ์ใหม่', true); $('pinIn').value = ''; $('pin2In').value = ''; return; }
    var p = people.find(function (x) { return x.emp_id === emp; });
    busy = true; say(claim ? 'กำลังส่งคำขอ…' : 'กำลังตรวจ PIN…');
    RC.start(emp, p ? p.name : '', pin, claim).catch(function (e) { return { ok: false, error: 'บันทึกในเครื่องไม่ได้ (' + (e && e.message || e) + ')' }; }).then(function (r) {
      busy = false; $('pinIn').value = ''; $('pin2In').value = ''; pin = pin2 = '';
      if (r.ok && r.approved) return enter();
      if (r.ok) return showWait(claim);
      if (r.code === 'claimed') { MODE = 'pin'; loadNames(true).then(function () { say(r.error, true); }); return; }   // มีคนรับชื่อไปแล้ว → พาไปทาง "เคยเข้าแล้ว"
      if (r.code === 'locked') say((claim ? 'ขอบ่อยเกินไป พักไว้ถึง ' : 'กด PIN ผิดหลายครั้ง ล็อกไว้ถึง ') + new Date(r.until).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.', true);
      else say(r.error || 'เข้าสู่ระบบไม่ได้', true);
    });
  }
  var waitTimer = null;
  function showWait(claim) {
    show('waitClaim', !!claim);
    show('stepPick', false); show('stepWait', true); say('');
    $('waitState').textContent = 'ระบบจะเช็กเองทุก 15 วินาที';
    clearInterval(waitTimer); waitTimer = setInterval(checkWait, 15000);
  }
  function checkWait() {
    $('waitState').textContent = 'กำลังเช็ก…';
    RC.enter().then(function (r) {
      if (r.ok) { clearInterval(waitTimer); return startApp(); }
      if (r.code === 'pending') { $('waitState').textContent = 'ยังรออนุมัติ · เช็กล่าสุด ' + new Date().toLocaleTimeString('th-TH'); return; }
      if (r.code === 'offline' || r.code === 'server' || r.code === 'retry') { $('waitState').textContent = 'ต่อระบบไม่ได้ จะลองใหม่เอง'; return; }
      clearInterval(waitTimer);
      if (r.wiping) return;   // หน้ากำลังล้างเครื่องแล้วโหลดใหม่
      say(r.error || 'คำขอนี้ใช้ไม่ได้แล้ว ล็อกอินใหม่', true); loadNames();
    });
  }
  function enter() {
    say('กำลังเข้าสู่ระบบ…');
    var stop = RC.afterVisible(12, function () { say('เข้าสู่ระบบนานกว่าปกติ — กด "เปิดใหม่" ได้เลย ไม่ต้องล็อกอินใหม่ (จุดที่ ' + (RC.step || 0) + ')'); var b = $('retryBtn'); b.textContent = 'เปิดใหม่'; b.onclick = RC.restart; show('retryBtn', true); });   // ค้าง = มีทางออก (10 ธ.ค. 69)
    return RC.enter().then(function (r) {
      stop(); $('retryBtn').textContent = 'ลองใหม่'; show('retryBtn', false);
      if (r.ok) return startApp();
      if (r.code === 'pending') return showWait();
      if (r.wiping) { say(r.error || 'เครื่องนี้ใช้ไม่ได้แล้ว', true); return; }
      if (r.code === 'nodevice') return loadNames();
      if (r.code === 'offline' || r.code === 'server' || r.code === 'retry') { say(r.error || 'ต่อระบบไม่ได้', true); show('retryBtn', true); $('retryBtn').onclick = boot; return; }
      if (r.code === 'locked') { say('เครื่องนี้ถูกพักชั่วคราว ลองใหม่ภายหลัง', true); show('retryBtn', true); $('retryBtn').onclick = boot; return; }
      say(r.error || 'เข้าสู่ระบบไม่ได้', true);
      if (!RC.device()) loadNames(); else { show('retryBtn', true); $('retryBtn').onclick = boot; }
    });
  }

  // ---------- แอป ----------
  // ---------- C7: หน้าเงินเดือนท่าทรายขอยอดรายได้คนขับ (เปิดหน้านี้เป็นหน้าต่างย่อย /rc/#earn=YYYY-MM,YYYY-MM-DD,nonce) ----------
  // ล็อกอินตามปกติ (PIN + เครื่องที่เจ้าของอนุมัติ · ไม่มีทางลัด) → เจ้าของเท่านั้น → อ่าน tha-earnings → ส่งกลับหน้าที่เปิดมา
  // ส่งเฉพาะหน้าโดเมนเดียวกัน (postMessage targetOrigin = โดเมนนี้ + ตรวจว่า opener อยู่โดเมนเดียวกันจริง) · อ่านคำขอครั้งเดียวแล้วลบออกจาก URL
  var EARN = (function () {
    var m = /^#earn=(\d{4}-(?:0[1-9]|1[0-2])),(\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])),([0-9a-f]{16,64})$/.exec(location.hash || '');
    if (!/^#earn=/.test(location.hash || '')) return null;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    if (!m || m[2].slice(0, 7) !== m[1] || !earnOpener()) return null;
    return { ym: m[1], upTo: m[2], nonce: m[3] };
  })();
  function earnOpener() {
    try { var o = window.opener; if (o && o !== window && o.location.origin === location.origin) return o; } catch (e) {}
    return null;   // ไม่มีหน้าที่เปิดมา หรือเป็นโดเมนอื่น = ไม่ส่ง
  }
  function earnSend(req, msg) {
    var o = earnOpener(); if (!o || !req) return false;
    o.postMessage(Object.assign({}, msg, { kind: 'rc-earn', v: 1, nonce: req.nonce, ym: req.ym }), location.origin);
    return true;
  }
  function earnRun() {
    var req = EARN; EARN = null; if (!req) return;   // ใช้คำขอครั้งเดียว (เข้าใหม่/บทบาทเปลี่ยนไม่ส่งซ้ำ)
    var fin = function (msg, note) { var sent = earnSend(req, msg); toast(sent ? note : 'ไม่พบหน้าเงินเดือนที่เปิดมา — ปิดหน้านี้แล้วกดดึงยอดใหม่', 6000); if (sent) setTimeout(function () { try { window.close(); } catch (e) {} }, 800); };
    if (!earnOpener()) { toast('ไม่พบหน้าเงินเดือนที่เปิดมา — ปิดหน้านี้แล้วกดดึงยอดใหม่', 6000); return; }
    var me = RC.me;
    if (!me || me.role !== 'owner') return fin({ ok: false, error: 'ยอดรายได้คนขับดูได้เฉพาะเจ้าของ (เครื่องนี้เข้าเป็น ' + (me ? me.name : '-') + ')' }, 'แจ้งหน้าเงินเดือนแล้ว: เฉพาะเจ้าของ');
    if (me.offline) return fin({ ok: false, error: 'แอปรุ่งชัยต่อระบบไม่ได้ (ออฟไลน์)' }, 'แจ้งหน้าเงินเดือนแล้ว: ออฟไลน์');
    toast('กำลังดึงยอดรายได้คนขับ…', 8000);
    RC.read('tha-earnings', { ym: req.ym, upTo: req.upTo }).then(function (r) {
      if (r && r.ok === true && Array.isArray(r.drivers)) fin({ ok: true, upTo: r.upTo, asOf: r.asOf, adjVer: r.adjVer, carryStale: r.carryStale, drivers: r.drivers }, 'ส่งยอดให้หน้าเงินเดือนแล้ว');
      else fin({ ok: false, error: (r && r.error) || 'ดึงยอดไม่ได้' }, 'แจ้งหน้าเงินเดือนแล้ว: ดึงยอดไม่ได้');
    }, function () { fin({ ok: false, error: 'การเชื่อมต่อขัดข้อง' }, 'แจ้งหน้าเงินเดือนแล้ว: เชื่อมต่อไม่ได้'); });
  }

  var tab = 'home', unsub = [];
  function tabsFor(me) {
    if (me.role === 'driver') return [['home', 'หน้าหลัก'], ['fuel', 'เติมน้ำมัน'], ['mine', 'ยอดของฉัน']];
    return window.RCOwner.tabs();   // เจ้าของ/แอดมิน (B4)
  }
  // เจ้าของ/แอดมิน → หน้าจอแบบแอปเดิม (owner.html) · ?tab=set|jr = เปิดหน้าจัดการของระบบใหม่ที่หน้าเดิมไม่มี (มาจากปุ่มในหน้าเดิม)
  var WANT = (/[?&]tab=(set|jr)(?:&|$)/.exec(location.search) || [])[1] || '';
  function legacyGo(q) {
    var at = 0; try { at = +sessionStorage.getItem('rc.legacyBack') || 0; } catch (e) {}
    if (Date.now() - at < 60000) return false;   // หน้าเดิมเพิ่งเด้งกลับมา (เข้าไม่ได้) → ใช้หน้าใหม่ กันวนไปมา
    if (/[?&]legacy=0(?:&|$)/.test(location.search)) return false;   // ธงในลิงก์ (ไม่พึ่ง sessionStorage)
    location.replace('owner.html' + (q || '')); return true;
  }
  // เปิดจากแจ้งเตือน: คำขอเข้าแอป = หน้าตั้งค่า ตรงคำขอนั้น · เรื่องงาน = ปล่อยให้ owner.html อ่านต่อ
  var OUT = false;
  function startApp() {
    if (RC.me.role === 'driver' || EARN) return startNow();
    return RC.nav.peek().then(function (t) {
      if (OUT) return;
      if (RC.me.role === 'driver') return startNow();   // บทบาทเปลี่ยนระหว่างรอ
      if (t) WANT = '';   // ทุกเรื่องไปจบที่ owner.html (หน้าตั้งค่าอยู่ที่นั่นที่เดียว)
      if (t && t.k === 'req' && RC.me.role === 'owner') { if (legacyGo()) return; RC.nav.claim(t); WANT = 'set'; startNow(); window.RCOwner.focusReq(t.id); return; }
      startNow();
    });
  }
  function navCheck() {
    if (OUT || EARN || !RC.me || RC.me.role === 'driver' || $('appView').classList.contains('hidden')) return;
    RC.nav.peek().then(function (t) {
      if (!t || OUT || RC.me.role === 'driver' || !RC.nav.claim(t)) return;
      if (t.k === 'req' && RC.me.role !== 'owner') return;
      var run = function () {
        if (OUT || !RC.me || RC.me.role === 'driver') return;
        RC.nav.save(t.tag).then(function () { if (!legacyGo()) { RC.nav.drop(); if (t.k === 'req') { if (RC.me && RC.me.role === 'owner') { go('set'); window.RCOwner.focusReq(t.id); } return; } toast('เปิดหน้างานไม่ได้ตอนนี้ ลองเปิดแอปใหม่'); } });
      };
      if (RC.nav.typing() || window.RCOwner.busy()) RC.nav.bar(run); else run();
    });
  }
  function startNow() {
    var me = RC.me;
    if (me.role !== 'driver' && !WANT && !EARN && legacyGo()) return;
    if (me.role !== 'driver' && WANT === 'set' && !EARN && legacyGo('?tab=set')) return;   // หน้าตั้งค่าเหลือที่เดียว (10 ธ.ค. 69) · หน้านี้เป็นตัวสำรองเมื่อเปิด owner.html ไม่ได้
    detachTabs();   // เริ่มใหม่ (เช่น บทบาทเปลี่ยน) = ปิดแท็บเดิมก่อน
    show('loginView', false); show('appView', true);
    $('meName').textContent = me.name || '';
    $('meAvatar').textContent = (me.name || '?').trim().charAt(0);
    tab = (WANT && me.role !== 'driver' && tabsFor(me).some(function (x) { return x[0] === WANT; })) ? WANT : tabsFor(me)[0][0];
    listen();   // ล้างข้อมูลเดิม + เริ่มอ่านของคนปัจจุบัน ก่อนวาดหน้าจอ
    buildTabs(); go(tab); paintQueue(RC.queueState()); paintNet();
    if (EARN) earnRun();   // C7: เปิดมาจากหน้าเงินเดือน
  }
  function buildTabs() {
    var t = $('tabs'); t.textContent = '';
    if (WANT && RC.me.role !== 'driver') t.appendChild(el('button', { cls: 'tab', role: 'tab', 'aria-selected': 'false', on: { click: function () { location.replace('owner.html'); } } }, ['← หน้าหลัก']));
    tabsFor(RC.me).forEach(function (x) {
      if (WANT === 'jr' && RC.me.role !== 'driver' && x[0] !== 'jr' && !/[?&]legacy=0(?:&|$)/.test(location.search)) return;   // หน้าเทียบบิล: ไม่โชว์แท็บซ้ำกับหน้าหลัก
      t.appendChild(el('button', { cls: 'tab', role: 'tab', 'aria-selected': x[0] === tab ? 'true' : 'false', on: { click: function () { go(x[0]); } } }, [x[1]]));
    });
  }
  function go(k) {
    tab = k;
    VIEWS.forEach(function (v) { show('v-' + v, v === k); });
    buildTabs(); render(); window.scrollTo(0, 0);
  }
  var JOBS = null, OPEN = null;   // null = กำลังโหลด (ไม่โชว์ข้อมูลเก่าของใคร)
  function docs(s) { return s.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }); }
  function listen() {
    unsub.forEach(function (f) { f(); }); unsub = [];
    JOBS = null; OPEN = null; readErr = null;
    if (RC.me.role !== 'driver') { render(); return; }
    var me = RC.me.emp, from = addDays(bkkToday(), -14), jobs = RC.db().collection('rc_jobs');
    // rules: คนขับอ่านได้เฉพาะ emp_id ตัวเอง — ทุกคิวรีต้องกรอง emp_id เสมอ
    // 1) งาน 14 วันล่าสุด (ประวัติบนหน้าแรก)
    unsub.push(jobs.where('emp_id', '==', me).where('job_date', '>=', from).onSnapshot(function (s) {
      if (!RC.me || RC.me.emp !== me) return;
      JOBS = docs(s); JOBS.sort(function (a, b) { return (b.job_date + (b.created_at || '')).localeCompare(a.job_date + (a.created_at || '')); });
      render();
    }, function (e) { readErr = 'อ่านงานไม่ได้ (' + (e && e.code || '') + ')'; render(); }));
    // 2) งานที่ยังเปิดค้าง (ไม่จำกัดวัน — งานเปิดเก่ากว่า 14 วันต้องเห็นเพื่อปิด)
    unsub.push(jobs.where('emp_id', '==', me).where('open', '==', true).onSnapshot(function (s) {
      if (!RC.me || RC.me.emp !== me) return;
      OPEN = docs(s).filter(function (j) { return j.status === 'active' && !j.void; }); render();
    }, function (e) { readErr = 'อ่านงานค้างไม่ได้ (' + (e && e.code || '') + ')'; render(); }));
  }
  var readErr = null;
  function render() {
    if (DRIVER_TABS.indexOf(tab) >= 0) renderDriver();
    else if (OWNER_TABS.indexOf(tab) >= 0) {
      if (!ownerOn) { var h = {}; OWNER_TABS.forEach(function (k) { h[k] = $('v-' + k); }); window.RCOwner.attach(h, toast); ownerOn = true; }
      else window.RCOwner.show(tab);
    }
  }
  function renderSoon(id, title, step) {
    var v = $(id); v.textContent = '';
    v.appendChild(el('div', { cls: 'card pad' }, [el('h3', { text: title }), el('p', { cls: 'hint', text: 'หน้านี้กำลังทำ (ขั้น ' + step + ')' })]));
  }
  function jobLine(j) {
    var what = [j.job_type, j.material, j.dest || j.label].filter(Boolean).join(' · ');
    var money = j.void ? 'ยกเลิก' : (j.priced ? baht(j.price_st + (j.stops_pay_st || 0) + (j.wait_pay_st || 0)) + ' บาท' : 'รอใส่ราคา');
    return el('div', { cls: 'rc-row' }, [
      el('div', {}, [el('div', { text: what || '(ไม่มีรายละเอียด)' }), el('div', { cls: 'rc-muted', text: j.job_date + (j.status === 'active' ? ' · กำลังวิ่ง' : '') })]),
      el('div', { cls: 'num', text: money })
    ]);
  }
  // หน้าคนขับทั้งหมดอยู่ใน rc-driver.js (หน้าตาแบบแอปเดิม — คุณหลิงเคาะ 9 ธ.ค. 69) · ส่งข้อมูลงานให้ แล้วให้ rc-driver วาด
  function renderDriver() {
    if (!driverOn) { window.RCDriver.attach({ go: go, retry: listen }); driverOn = true; }
    window.RCDriver.data(JOBS, OPEN, readErr);
    window.RCDriver.show(tab);
  }
  var DRIVER_TABS = ['home', 'fuel', 'mine', 'new', 'finish', 'stop', 'preq'];
  var VIEWS = ['home', 'fuel', 'mine', 'new', 'finish', 'stop', 'preq', 'wait', 'today', 'jobs', 'ofuel', 'rates', 'month', 'jr', 'set'], OWNER_TABS = ['wait', 'today', 'jobs', 'ofuel', 'rates', 'month', 'jr', 'set'];
  var driverOn = false, ownerOn = false;
  function detachTabs() {
    if (driverOn) { window.RCDriver.detach(); driverOn = false; }
    if (ownerOn) { window.RCOwner.detach(); ownerOn = false; }
  }

  // ---------- สถานะคิว/เน็ต ----------
  function paintQueue(s) {
    var dot = $('syncDot');
    dot.className = 'syncdot ' + (s.fail.length ? 'bad' : (s.wait || s.running) ? 'busy' : 'ok');
    dot.title = s.fail.length ? 'มีรายการส่งไม่ผ่าน' : s.wait ? 'รอส่ง ' + s.wait + ' รายการ' : 'ส่งครบแล้ว';
    var b = $('qBar'); b.textContent = '';
    if (s.halted) {   // บันทึกในเครื่องไม่ได้ → คิวหยุด · แสดงจนกว่าจะส่งต่อได้
      dot.className = 'syncdot bad'; dot.title = 'หยุดส่ง: บันทึกในเครื่องไม่ได้';
      b.appendChild(document.createTextNode('บันทึกในเครื่องไม่ได้ (พื้นที่เต็ม?) หยุดส่งไว้ก่อน · ลบรูป/แอปอื่นให้มีที่ว่างแล้วกด'));
      b.appendChild(el('button', { cls: 'btn sm', text: 'ส่งต่อ', on: { click: function () { RC.resume(); } } }));
      show('qBar', true); return;
    }
    if (s.fail.length) {
      var f = s.fail[0];
      b.appendChild(document.createTextNode('ส่งไม่ผ่าน: ' + f.label + ' — ' + (f.err && f.err.error || '')));
      b.appendChild(el('button', { cls: 'btn sm', text: 'ทิ้งรายการนี้', on: { click: function () { RC.dropFailed(f.opId); } } }));
      show('qBar', true);
    } else if (s.wait) { b.textContent = 'รอส่ง ' + s.wait + ' รายการ'; show('qBar', true); }
    else show('qBar', false);
  }
  function paintNet() { show('offBar', navigator.onLine === false || !!(RC.me && RC.me.offline)); }
  RC.on('queue', paintQueue);
  RC.on('net', function () { if (RC.me) paintNet(); });
  RC.on('me', function (x) { if (x && x.roleChanged) startApp(); else { $('meName').textContent = RC.me.name || ''; paintNet(); } });
  RC.on('failed', function (it) { toast('ส่งไม่ผ่าน: ' + it.label + ' — ' + (it.err && it.err.error || '')); });
  // ถูกยกเลิก/ปิดใช้งาน: หยุดอ่านทันที ปิดหน้าจอข้อมูล (core จะล้างเครื่องแล้วโหลดหน้าใหม่)
  RC.on('signedout', function () { OUT = true; unsub.forEach(function (f) { f(); }); unsub = []; detachTabs(); JOBS = OPEN = null; window.RCDriver.wipe(); VIEWS.forEach(function (v) { if (DRIVER_TABS.indexOf(v) < 0) $('v-' + v).textContent = ''; }); show('appView', false); show('loginView', true); say('กำลังล้างข้อมูลในเครื่อง…', true); });
  window.addEventListener('online', paintNet); window.addEventListener('offline', paintNet);

  // ทางลัด (11 ธ.ค. 69): เครื่องที่ครั้งก่อนเข้าเป็นเจ้าของ/แอดมินสำเร็จ → ไปหน้าเจ้าของเลย ไม่ขอบัตร/ลงชื่อที่นี่ก่อนแล้วทำซ้ำอีกรอบ
  // ไม่ใช่ด่านสิทธิ์: owner.html ขอบัตรและตรวจบทบาทเองทุกครั้ง · เข้าไม่ได้ = ลบธงนี้แล้วกลับมา (?legacy=0 → ทางเดิม)
  function staffGo() {
    try {
      if (EARN || WANT === 'jr' || sessionStorage.getItem('rc.why')) return false;
      var d = RC.device(), s = localStorage.getItem('rc.staff');
      return !!(d && s && d.emp_id === s && legacyGo(WANT === 'set' ? '?tab=set' : ''));
    } catch (e) { return false; }
  }
  function boot() {
    if (staffGo()) return;
    show('retryBtn', false);
    var why = null; try { why = sessionStorage.getItem('rc.why'); sessionStorage.removeItem('rc.why'); } catch (e) {}
    var go2 = RC.device() ? enter() : loadNames();
    if (why) Promise.resolve(go2).then(function () { say('เครื่องนี้ถูกยกเลิกหรือหมดอายุ (' + why + ') ล็อกอินใหม่ แล้วให้เจ้าของอนุมัติอีกครั้ง', true); });
  }
  // เปิดได้ทีละหน้าต่าง — ไม่ได้สิทธิ์ = ให้เลือก "ใช้หน้านี้แทน"
  function single() {
    RC.single(false).then(function (okLock) {
      if (okLock === 'nolocks') { say('เบราว์เซอร์นี้เก่าเกินไป ใช้แอปไม่ได้ · อัปเดตเครื่อง หรือเปิดลิงก์ด้วย Safari/Chrome รุ่นใหม่', true); return; }
      if (okLock === true) return boot();
      if (okLock === 'error') { say('เปิดแอปไม่ได้ (ขอสิทธิ์หน้าต่างไม่สำเร็จ) ลองปิดแล้วเปิดใหม่', true); return; }
      say('แอปเปิดอยู่ในอีกหน้าต่าง/แท็บหนึ่ง', true);
      var b = $('retryBtn'); b.textContent = 'ใช้หน้านี้แทน'; show('retryBtn', true);
      b.onclick = function () { b.textContent = 'ลองใหม่'; show('retryBtn', false); RC.single(true).then(function (x) { if (x === true) boot(); else single(); }); };
    }, function () { say('เปิดแอปไม่ได้ ลองโหลดหน้าใหม่', true); });
  }
  RC.nav.watch(navCheck);
  document.addEventListener('DOMContentLoaded', function () {
    $('pinGo').addEventListener('click', pinGo);
    $('setupGo').addEventListener('click', setupGo);
    $('setupEnter').addEventListener('click', setupEnter);
    window.addEventListener('hashchange', function () { if (!setupMode()) setupClear(); if (!$('loginView').classList.contains('hidden') && !$('stepPick').classList.contains('hidden')) { show('stepSetup', setupMode()); show('setupKeyBox', setupMode()); renderPick(); } });
    window.addEventListener('pagehide', setupClear);
    $('pinIn').addEventListener('keydown', function (e) { if (e.key === 'Enter') { if (MODE === 'claim' && !setupMode()) $('pin2In').focus(); else pinGo(); } });
    $('pin2In').addEventListener('keydown', function (e) { if (e.key === 'Enter') pinGo(); });
    $('modeSwap').addEventListener('click', function () { if (busy) return; MODE = MODE === 'claim' ? 'pin' : 'claim'; say(''); renderPick(); });
    window.addEventListener('pagehide', function () { $('pinIn').value = ''; $('pin2In').value = ''; });
    $('waitCheck').addEventListener('click', checkWait);
    $('waitCancel').addEventListener('click', function () {   // ยกเลิกไม่สำเร็จ (เน็ต/ระบบ) = ไม่ลบเครื่อง (คำขออาจเพิ่งถูกอนุมัติ) ให้ลองใหม่
      clearInterval(waitTimer); $('waitState').textContent = 'กำลังยกเลิกคำขอ…';
      RC.forget().then(function (r) { if (r && r.ok === false) { say(r.error || 'ยกเลิกไม่ได้ตอนนี้ ลองใหม่', true); $('waitState').textContent = 'ยกเลิกไม่สำเร็จ'; waitTimer = setInterval(checkWait, 15000); } });
    });
    $('logoutBtn').addEventListener('click', function () {
      // ไม่ใช้ confirm() (Safari มีปุ่มระงับกล่องเด้ง) → กดซ้ำภายใน 5 วินาทีเพื่อยืนยัน
      var s = RC.queueState(), b = $('logoutBtn');
      if (!b.dataset.arm) {
        b.dataset.arm = '1'; setTimeout(function () { delete b.dataset.arm; }, 5000);
        var n = s.wait + s.fail.length;
        toast((n ? 'ยังมี ' + n + ' รายการที่ยังไม่ได้ส่ง/ส่งไม่ผ่าน จะหายถ้าออก · ' : '') + 'ออกแล้วต้องให้เจ้าของอนุมัติเครื่องใหม่ · กด "ออก" อีกครั้งเพื่อยืนยัน', 5000);
        return;
      }
      delete b.dataset.arm;
      b.disabled = true;
      unsub.forEach(function (f) { f(); }); unsub = [];
      RC.logout().then(function (r) { b.disabled = false; if (r && !r.ok) { toast(r.error, 7000); listen(); } });   // สำเร็จ = core ล้างเครื่องแล้วโหลดหน้าใหม่
    });
    single();
  });
})();
