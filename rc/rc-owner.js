/* rc-owner.js — หน้าจอเจ้าของ/แอดมิน (ขั้น B4a · 26 พ.ย. 69)
   แท็บ: รอใส่ราคา (เจ้าของ) · วันนี้ · ตั้งค่า › เครื่อง + พนักงาน
   สิทธิ์ทั้งหมดตัดสินที่ตัวกลาง (หน้าจอซ่อนปุ่มตามบทบาทเพื่อความสะดวกเท่านั้น)
   - อนุมัติเครื่อง: กด 2 ครั้ง หลังคนขับโทรยืนยัน (ไม่มีรหัสจับคู่แล้ว 3 ธ.ค. 69) · คนเดียวมีคำขอค้างหลายใบ = ไม่มีปุ่มอนุมัติ
   - ตั้ง PIN: ระบบสุ่ม PIN แล้วโชว์ครั้งเดียวบนจอนี้ (ไม่เก็บในเครื่อง ไม่ส่งไปไหน) · คำตอบหาย = กดตั้งใหม่ (PIN ล่าสุดเท่านั้นที่ใช้ได้)
   - ใส่ราคา: ผ่านคิว (job-price) · ดูรูปผ่าน RC.photoUrl (Storage REST + บัตร)
   ทุกข้อความใส่ด้วย textContent */
(function () {
  'use strict';
  var RC = window.RC;
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'cls') e.className = attrs[k];
      else if (k === 'on') Object.keys(attrs.on).forEach(function (ev) { e.addEventListener(ev, attrs.on[ev]); });
      else if (k === 'disabled') e.disabled = !!attrs[k];
      else e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function bkkToday() { return new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10); }
  function thDate(d) { var p = String(d || '').split('-'); return p.length === 3 ? Number(p[2]) + '/' + Number(p[1]) : ''; }
  function baht(st) { return (Number(st || 0) / 100).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
  function isOwner() { return RC.me && RC.me.role === 'owner'; }
  var O = { drafts: {}, toast: function () {}, emps: [], trucks: [], waiting: null, today: null, unsub: [], hosts: {}, open: null, busy: false };
  function empName(id) { var e = O.emps.find(function (x) { return x.id === id; }); return e ? (e.nickname || e.name || '') : '(ไม่ทราบชื่อ)'; }
  function plate(id) { var t = O.trucks.find(function (x) { return x.id === id; }); return t ? t.plate : ''; }
  function jobWhat(j) { return [j.job_type, j.material, j.dest || j.label, plate(j.truck_id)].filter(Boolean).join(' · ') || '(ไม่มีรายละเอียด)'; }
  function money(j) { return j.void ? 'ยกเลิก' : j.priced ? baht(Math.round(Number(j.total_u || 0) / 1000)) + ' บาท' : 'รอใส่ราคา'; }   // total_u = ยอดรวมที่ตัวกลางคิด (1/100000 บาท)
  function rerender() { Object.keys(O.hosts).forEach(function (k) { if (O.hosts[k]) RENDER[k](); }); }

  function start() {
    stop();
    var db = RC.db();
    O.unsub.push(db.collection('rc_employees').onSnapshot(function (s) { O.emps = s.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'th'); }); if (!O.formOpen) rerender(); }, function () {}));
    O.unsub.push(db.collection('rc_config').doc('trucks').onSnapshot(function (s) { O.trucks = (s.exists && s.data().items) || []; if (!O.formOpen) rerender(); }, function () {}));
    // รอใส่ราคา: งานปิดแล้ว ยังไม่มีราคา (ไม่นับที่ยกเลิก)
    O.unsub.push(db.collection('rc_jobs').where('status', '==', 'done').where('priced', '==', false).onSnapshot(function (s) {
      O.waiting = s.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }).filter(function (j) { return !j.void; }).sort(function (a, b) { return (a.job_date + (a.created_at || '')).localeCompare(b.job_date + (b.created_at || '')); });
      if (!O.formOpen) rerender();
    }, function (e) { O.waiting = []; O.toast('อ่านงานรอราคาไม่ได้ (' + (e && e.code || '') + ')'); }));
    O.unsub.push(db.collection('rc_jobs').where('job_date', '==', bkkToday()).onSnapshot(function (s) {
      O.today = s.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }).sort(function (a, b) { return String(b.created_at || '').localeCompare(String(a.created_at || '')); });
      if (!O.formOpen) rerender();
    }, function () { O.today = []; }));
  }
  function stop() { O.unsub.forEach(function (f) { f(); }); O.unsub = []; }

  // ---------- รูป ----------
  function photoStrip(paths) {
    var box = el('div', { cls: 'rc-thumbs' });
    (paths || []).forEach(function (p) {
      var im = el('img', { alt: 'รูปงาน' }), a = el('div', { cls: 'rc-thumb' }, [im]);
      RC.photoUrl(p).then(function (u) { im.src = u; a.addEventListener('click', function () { window.open(u, '_blank', 'noopener'); }); }, function () { a.appendChild(el('span', { cls: 'rc-muted', text: 'เปิดไม่ได้' })); });
      box.appendChild(a);
    });
    return box;
  }

  // ================= รอใส่ราคา =================
  function priceForm(j) {
    var d = O.drafts[j.id] || (O.drafts[j.id] = { price: j.price_st ? String(j.price_st / 100) : '', pay_mode: j.pay_mode || 'เที่ยว', days: String(j.days || 1), qty: j.qty_milli != null ? String(j.qty_milli / 1000) : '', nights: String(j.nights || 0), night_rate: j.night_rate_st != null ? String(j.night_rate_st / 100) : '', wait: j.wait_pay_st ? String(j.wait_pay_st / 100) : '' });   // ร่างต่องาน — วาดใหม่ไม่ทำให้ค่าที่กรอกหาย
    var c = el('div', { cls: 'stack', style: 'margin-top:8px' });
    function inp(key, label, mode) { var i = el('input', { type: 'text', cls: 'rc-in', inputmode: mode || 'decimal', maxlength: '12' }); i.value = d[key]; i.addEventListener('input', function () { d[key] = i.value.trim(); }); return el('label', { cls: 'rc-field' }, [el('span', { cls: 'hint', text: label }), i]); }
    var pm = el('select', { cls: 'rc-sel' }); ['เที่ยว', 'วัน', 'คิว'].forEach(function (m) { pm.appendChild(el('option', { value: m, text: 'คิดเป็น' + m })); }); pm.value = d.pay_mode;
    var extra = el('div');
    function paintExtra() { extra.textContent = ''; if (d.pay_mode === 'วัน') extra.appendChild(inp('days', 'จำนวนวัน', 'numeric')); if (d.pay_mode === 'คิว') extra.appendChild(inp('qty', 'จำนวนคิว (ทศนิยมได้ 3 ตำแหน่ง)')); }
    pm.addEventListener('change', function () { d.pay_mode = pm.value; paintExtra(); });
    var ds = window.RCOwnerConfig && window.RCOwnerConfig.distSuggest ? window.RCOwnerConfig.distSuggest(j) : { kind: 'off' };   // ตารางระยะทาง (4 ธ.ค. 69)
    if (ds.kind === 'band') { c.appendChild(el('div', { cls: 'hint', text: 'ราคาตามระยะทาง ' + ds.km.toFixed(1) + ' กม.' + ds.note + ' (กดเพื่อเติม · ตรวจก่อนยืนยัน)' })); c.appendChild(el('div', { cls: 'chips' }, [el('button', { type: 'button', cls: 'chip', text: 'ตามระยะ ' + baht(ds.price_st) + '/เที่ยว', on: { click: function () { d.price = String(ds.price_st / 100); d.pay_mode = 'เที่ยว'; rerender(); } } })])); }
    else if (ds.kind === 'far') c.appendChild(el('div', { cls: 'hint', text: 'ระยะ ' + ds.km.toFixed(1) + ' กม. เกินตาราง — เจ้าของตั้งราคาเอง' }));
    else if (ds.kind === 'nokm') c.appendChild(el('div', { cls: 'hint', text: 'ยังไม่มีระยะถนน (ระบบคิดให้ภายในไม่กี่นาทีหลังปิดงาน)' }));
    var sg = window.RCOwnerConfig ? window.RCOwnerConfig.suggest(j) : [];
    if (sg.length) { var chips = el('div', { cls: 'chips' }); sg.forEach(function (r) { chips.appendChild(el('button', { type: 'button', cls: 'chip', text: r.label + ' ' + baht(r.price_st) + '/' + (r.unit || 'เที่ยว'), on: { click: function () { d.price = String(r.price_st / 100); d.pay_mode = r.unit || 'เที่ยว'; rerender(); } } })); }); c.appendChild(el('div', { cls: 'hint', text: 'ราคาแนะนำจากสมุด (กดเพื่อเติม · ตรวจก่อนยืนยัน)' })); c.appendChild(chips); }
    c.appendChild(inp('price', 'ราคา (บาท) ต่อ' + 'เที่ยว/วัน/คิว'));
    c.appendChild(el('label', { cls: 'rc-field' }, [el('span', { cls: 'hint', text: 'วิธีคิด' }), pm])); c.appendChild(extra); paintExtra();
    c.appendChild(inp('nights', 'ค้างคืน (คืน)', 'numeric')); c.appendChild(inp('night_rate', 'ค่าค้างคืนต่อคืน (บาท · ว่าง = ค่าตั้งต้น)')); c.appendChild(inp('wait', 'ค่ารอคิว (บาท · ถ้ามี)'));
    var dec = function (s, max) { return /^\d+(\.\d{1,2})?$/.test(s) && parseFloat(s) <= max; };
    c.appendChild(el('button', { cls: 'btn big block primary', type: 'button', text: '✓ ยืนยันราคา', on: { click: function () {
      if (!dec(d.price, 1000000)) return O.toast('ราคาต้องเป็นตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง');
      var b = { job_id: j.id, price_st: Math.round(parseFloat(d.price) * 100), pay_mode: d.pay_mode };
      if (d.pay_mode === 'วัน') { if (!/^\d{1,2}$/.test(d.days) || +d.days < 1 || +d.days > 60) return O.toast('จำนวนวัน 1–60'); b.days = +d.days; }
      if (d.pay_mode === 'คิว') { if (!/^\d+(\.\d{1,3})?$/.test(d.qty) || !(parseFloat(d.qty) > 0) || parseFloat(d.qty) > 100000) return O.toast('จำนวนคิวต้องมากกว่า 0 ไม่เกิน 100,000 ทศนิยมไม่เกิน 3 ตำแหน่ง'); b.qty_milli = Math.round(parseFloat(d.qty) * 1000); }
      if (!/^\d{1,2}$/.test(d.nights || '0') || +(d.nights || 0) > 60) return O.toast('จำนวนคืน 0–60'); b.nights = +(d.nights || 0);
      if (d.night_rate !== '') { if (!dec(d.night_rate, 100000)) return O.toast('ค่าค้างคืนผิดรูป'); b.night_rate_st = Math.round(parseFloat(d.night_rate) * 100); }
      if (d.wait !== '') { if (!dec(d.wait, 100000)) return O.toast('ค่ารอคิวผิดรูป'); b.wait_pay_st = Math.round(parseFloat(d.wait) * 100); }
      if (pricePending(j.id)) return O.toast('งานนี้ส่งราคาไปแล้ว รอระบบยืนยัน');
      try { RC.send('job-price', b, 'ใส่ราคา ' + empName(j.emp_id) + ' ' + thDate(j.job_date)); } catch (e) { return O.toast(e.message || 'บันทึกไม่ได้'); }
      delete O.drafts[j.id]; O.open = null; O.formOpen = false; O.toast('เข้าคิวส่งราคาแล้ว — รอระบบยืนยัน (ดูจุดสถานะมุมขวาบน)'); rerender();
    } } }));
    return c;
  }
  function pricePending(id) { return RC.pending().some(function (p) { return p.body && p.body.job_id === id; }); }   // คำสั่งใดของงานนี้ค้างอยู่ = ห้ามส่งราคาซ้อน
  function jobCard(j, withPrice) {
    if (withPrice && pricePending(j.id)) return el('div', { cls: 'card pad', style: 'margin-top:10px' }, [el('b', { text: empName(j.emp_id) }), el('div', { text: jobWhat(j) }), el('div', { cls: 'rc-muted', text: 'มีรายการของงานนี้รอระบบยืนยัน (เช่น ราคาที่เพิ่งส่ง)' })]);
    var c = el('div', { cls: 'card pad', style: 'margin-top:10px' }, [
      el('div', { cls: 'rc-row' }, [el('div', {}, [el('b', { text: empName(j.emp_id) }), el('div', { text: jobWhat(j) }), el('div', { cls: 'rc-muted', text: thDate(j.job_date) + (kmText(j) ? ' · ' + kmText(j) : '') + (j.stops_pay_st ? ' · ค่าจุดแวะ ' + baht(j.stops_pay_st) : '') + (j.bill_no ? ' · บิล ' + j.bill_no : '') })]), el('div', { cls: 'num', text: money(j) })])
    ]);
    if (j.note) c.appendChild(el('div', { cls: 'rc-muted', text: 'หมายเหตุ: ' + j.note }));
    var open = O.open === j.id;
    c.appendChild(el('button', { cls: 'btn sm', type: 'button', text: open ? 'ซ่อน' : (withPrice ? 'ดูรูป / ใส่ราคา' : 'ดูรูป'), on: { click: function () { O.open = open ? null : j.id; O.formOpen = !open && withPrice; rerender(); } } }));
    if (open) {
      c.appendChild(el('div', { cls: 'hint', text: 'รูปตอนเริ่ม' })); c.appendChild(photoStrip(j.photos_start));
      c.appendChild(el('div', { cls: 'hint', text: 'รูปตอนปิด' })); c.appendChild(photoStrip(j.photos_end));
      if (withPrice && isOwner()) c.appendChild(priceForm(j));
    }
    return c;
  }
  var RENDER = {};
  RENDER.wait = function () {
    var v = O.hosts.wait; v.textContent = '';
    if (!isOwner()) { v.appendChild(el('p', { cls: 'hint', text: 'ใส่ราคาได้เฉพาะเจ้าของ' })); return; }
    if (O.waiting === null) { v.appendChild(el('p', { cls: 'hint', text: 'กำลังโหลด…' })); return; }
    v.appendChild(el('h3', { text: 'รอใส่ราคา (' + O.waiting.length + ' งาน)' }));
    if (!O.waiting.length) v.appendChild(el('p', { cls: 'hint', text: 'ไม่มีงานรอใส่ราคา 🎉' }));
    O.waiting.forEach(function (j) { v.appendChild(jobCard(j, true)); });
  };
  RENDER.today = function () {
    var v = O.hosts.today; v.textContent = '';
    if (O.today === null) { v.appendChild(el('p', { cls: 'hint', text: 'กำลังโหลด…' })); return; }
    var live = O.today.filter(function (j) { return j.status === 'active' && !j.void; });
    v.appendChild(el('h3', { text: 'วันนี้ ' + thDate(bkkToday()) + ' · ' + O.today.length + ' งาน' + (live.length ? ' · กำลังวิ่ง ' + live.length : '') }));
    O.today.forEach(function (j) { v.appendChild(jobCard(j, false)); });
    if (!O.today.length) v.appendChild(el('p', { cls: 'hint', text: 'ยังไม่มีงานวันนี้' }));
  };

  // ================= ตั้งค่า › เครื่อง + พนักงาน =================
  var SET = { pending: null, devs: {}, pin: null, editing: null, add: null, msg: '', gen: 0 };
  function loadPending() {
    if (!isOwner()) return;
    RC.read('devices-list', {}).then(function (r) { SET.pending = r.ok ? r.devices || [] : []; if (!r.ok) O.toast(r.error || 'อ่านคำขอเครื่องไม่ได้'); RENDER.set(); });
  }
  function loadDevs(emp) {
    RC.read('devices-list', { emp_id: emp }).then(function (r) { SET.devs[emp] = r.ok ? r.devices || [] : []; if (!r.ok) O.toast(r.error || 'อ่านเครื่องไม่ได้'); RENDER.set(); });
  }
  // ผลที่มาช้าหลังออกจากหน้าตั้งค่า/เปลี่ยนตัวตน (SET.gen เปลี่ยน) = ทิ้ง — โดยเฉพาะ PIN ใหม่ ห้ามโผล่ภายหลัง
  // fail (ไม่บังคับ · Codex PUSH r12): เรียกทุกครั้งที่ไม่ได้เรียก after (ตอบผิด / เน็ตล่ม / เปลี่ยนหน้าไปแล้ว) → ผู้เรียกปลดล็อกของตัวเองตรงจังหวะ ไม่ต้องใช้ตัวจับเวลา · คืน false = ไม่ได้เริ่ม
  function act(cmd, body, okMsg, after, fail) {
    if (O.busy) return false;
    var g = SET.gen, tok = {}; O.busy = tok; RENDER.set();
    var free = function () { if (O.busy === tok) O.busy = false; };   // ปลดเฉพาะ busy ของคำสั่งนี้
    var nope = function (r) { if (fail) { try { fail(r); } catch (e) {} } };
    RC.call(cmd, body).then(function (r) {
      free(); if (g !== SET.gen) { nope(r); return; }
      // okMsg = null → ให้ after เลือกข้อความเองหลังดูผล (Codex PUSH r6)
      if (r.ok) { if (okMsg) O.toast(okMsg); if (after) after(r); } else { O.toast(r.error || 'ทำไม่สำเร็จ'); nope(r); }
      RENDER.set();
    }, function () { free(); nope(null); if (g === SET.gen) { O.toast('ไม่แน่ใจว่าสำเร็จไหม (การเชื่อมต่อขัดข้อง) ตรวจรายการแล้วค่อยลองใหม่'); RENDER.set(); } });
    return true;
  }
  function devRow(d, isPend) {
    var row = el('div', { cls: 'rc-row' }, [el('div', {}, [el('b', { text: empName(d.emp_id) }), isPend && d.claim ? el('div', { style: 'color:#b26a00; font-weight:700', text: '🆕 ตั้ง PIN ครั้งแรก (คนขับตั้งเอง · อนุมัติแล้ว PIN นี้ใช้ได้ทันที)' }) : null, el('div', { cls: 'rc-muted', text: (d.label || 'เครื่อง') + ' · ขอเมื่อ ' + new Date(d.created_at).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) + (d.last_seen_at ? ' · ใช้ล่าสุด ' + new Date(d.last_seen_at).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : '') })])]);
    if (isPend) {
      // คนเดียวมีคำขอค้าง > 1 = ไม่ให้เลือกอนุมัติ (ตัวกลางก็ปฏิเสธ) → ปฏิเสธทุกใบแล้วให้คนขับขอใหม่
      var dup = (SET.pending || []).filter(function (x) { return x.emp_id === d.emp_id; }).length > 1;
      row.appendChild(el('div', { cls: 'stack' }, [
        dup ? el('div', { cls: 'rc-muted', style: 'color:#c0392b; max-width:180px', text: '⚠️ คนนี้มีคำขอหลายเครื่อง ปฏิเสธทุกใบ แล้วให้คนขับขอใหม่' })
          : el('button', { cls: 'btn sm primary', type: 'button', disabled: O.busy, text: 'อนุมัติ', on: { click: function (ev) {
            var b = ev.currentTarget; if (!b.dataset.arm) { b.dataset.arm = '1'; b.textContent = d.claim ? 'ยืนยันว่าเป็น ' + empName(d.emp_id) + ' ตัวจริง (ต่อหน้า/โทรกลับเบอร์ที่บันทึกไว้)? กดอีกครั้ง' : 'ยืนยันตัวคนขับแล้ว (ต่อหน้า/โทรกลับเบอร์ที่บันทึกไว้)? กดอีกครั้ง'; setTimeout(function () { delete b.dataset.arm; b.textContent = 'อนุมัติ'; }, 5000); return; }
            act('device-approve', { sid: d.sid }, d.claim ? 'อนุมัติแล้ว — PIN ที่คนขับตั้งใช้ได้แล้ว' : 'อนุมัติเครื่องแล้ว', function () { loadPending(); });
          } } }),
        el('button', { cls: 'btn sm ghost', type: 'button', disabled: O.busy, text: 'ปฏิเสธ', on: { click: function () { act('device-reject', { sid: d.sid }, 'ปฏิเสธคำขอแล้ว', loadPending); } } })]));
    } else {
      row.appendChild(el('button', { cls: 'btn sm ghost', type: 'button', disabled: O.busy, text: 'ยกเลิกเครื่องนี้', on: { click: function (ev) {
        var b = ev.currentTarget; if (!b.dataset.arm) { b.dataset.arm = '1'; b.textContent = 'กดอีกครั้งเพื่อยืนยัน'; setTimeout(function () { delete b.dataset.arm; b.textContent = 'ยกเลิกเครื่องนี้'; }, 4000); return; }
        act('device-revoke', { sid: d.sid }, 'ยกเลิกเครื่องแล้ว (เครื่องนั้นต้องล็อกอินและขออนุมัติใหม่)', function () { loadDevs(d.emp_id); });
      } } }));
    }
    return row;
  }
  // ================= ตั้งค่า › แจ้งเตือนเด้งเครื่องนี้ (Web Push · 3 ธ.ค. 69) =================
  // เฉพาะเจ้าของ · เด้งเมื่อ: มีคนขอเข้าแอป · งานรอใส่ราคา · เครื่องผูกกับการล็อกอินนี้ (ออก/ถูกยกเลิกเครื่อง = หยุดเด้งเอง)
  // Codex PUSH r11: lock = กำลังปิด/เปิดอยู่ (ล็อกปุ่มทั้งการ์ดจนจบทุกขั้น ไม่ใช่แค่ช่วงเรียก API)
  // left = endpoint ที่ปิดที่ระบบแล้วแต่ยกเลิกในเบราว์เซอร์ไม่สำเร็จ (จำไว้ในเครื่อง) → ก่อนเปิดใหม่ต้องยกเลิกให้ได้ก่อน ไม่เอากลับมาใช้
  var PU = { info: null, sub: null, reg: null, err: '', gen: 0, lock: false };
  var LEFT_KEY = 'rc_push_left';
  function leftGet() { try { return localStorage.getItem(LEFT_KEY) || ''; } catch (e) { return ''; } }
  function leftSet(v) { try { if (v) localStorage.setItem(LEFT_KEY, v); else localStorage.removeItem(LEFT_KEY); } catch (e) {} }
  // ยกเลิกในเบราว์เซอร์ · Codex PUSH r12: ไม่ตัดเวลา — รอผลจริงเสมอ (ล็อกค้างจนกว่าจะจบ · รีโหลดหน้า = คำสั่งค้างหายไปพร้อมหน้า และ endpoint ถูกจำไว้ใน left แล้ว)
  // Codex PUSH r13: จด "เครื่องที่เปิดอยู่ในเบราว์เซอร์นี้" ให้ service worker (rc-sw.js) — ข้อความที่ dev ไม่ตรงจะขึ้นแบบไม่มีชื่อคนขับ
  var STATE_CACHE = 'rc-push-state', STATE_URL = './__push_dev';
  // Codex PUSH r14: ค่าที่จด = { u: ผู้ใช้ (ให้ rc-core ลบเมื่อคนอื่นเข้า), t: รหัสรอบการเปิดจากเซิร์ฟเวอร์ } · ทุกการเขียน/ลบเข้าคิวเดียวกัน (ลำดับตามที่สั่ง ไม่แซงกัน)
  var devQ = Promise.resolve();
  function devOp(fn) { devQ = devQ.then(function () { try { return caches.open(STATE_CACHE).then(fn).catch(function () {}); } catch (e) {} }); return devQ; }
  function devSet(tok) { var u = RC.me && RC.me.emp ? 'rc_' + RC.me.emp : ''; return devOp(function (c) { return c.put(STATE_URL, new Response(JSON.stringify({ u: u, t: String(tok) }))); }); }
  function devClear() { return devOp(function (c) { return c.delete(STATE_URL); }); }
  function unsubT(sub) { return sub.unsubscribe().then(function (d) { return d === true; }, function () { return false; }); }
  function pushSupported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
  function iosNeedsHome() { return /iPhone|iPad|iPod/.test(navigator.userAgent || '') && !(window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)); }
  function keyBytes(b64) { var t = b64.replace(/-/g, '+').replace(/_/g, '/'); var s = atob(t + '==='.slice((t.length + 3) % 4)); var a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
  function b64(buf) { var a = new Uint8Array(buf), s = ''; for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  // กุญแจระบบเปลี่ยน (หมุนกุญแจ) → การสมัครเดิมใช้ไม่ได้ → ถือว่ายังไม่เปิด ให้กดเปิดใหม่ (สมัครด้วยกุญแจใหม่)
  // คืน 'same' | 'diff' | 'unknown' (เบราว์เซอร์ไม่บอกกุญแจ) · Codex PUSH r3: ไม่เดาว่าตรง
  function keyState(sub, key) { try { var k = sub && sub.options && sub.options.applicationServerKey; if (!k) return 'unknown'; return b64(k) === key ? 'same' : 'diff'; } catch (e) { return 'unknown'; } }
  function loadPush() {
    if (!isOwner() || !pushSupported() || iosNeedsHome()) { RENDER.set(); return; }
    var g = ++PU.gen;
    navigator.serviceWorker.register('rc-sw.js', { scope: './' }).then(function (reg) { PU.reg = reg; return reg.pushManager.getSubscription(); }).then(function (sub) {
      if (g !== PU.gen) return; PU.sub = sub;
      return RC.read('push-info', sub ? { endpoint: sub.endpoint } : {}).then(function (r) { if (g !== PU.gen) return; PU.info = r.ok ? r : null; if (r.ok && r.mine && typeof r.dev === 'string' && !PU.lock) devSet(r.dev); else if (r.ok && !r.mine) devClear(); PU.err = r.ok ? '' : (r.error || 'อ่านสถานะแจ้งเตือนไม่ได้'); RENDER.set(); });
    }).catch(function () { if (g === PU.gen) { PU.err = 'เปิดตัวรับแจ้งเตือนในเครื่องนี้ไม่ได้'; RENDER.set(); } });
  }
  function pushOn() {
    if (!PU.reg || !PU.info || !PU.info.key || PU.lock || O.busy) return;
    PU.lock = true; RENDER.set();
    var unlock = function () { PU.lock = false; RENDER.set(); };
    var hop = '';   // Codex PUSH r18: รหัสการจองจาก op hold (ส่งคู่กับ add ถ้าสมัครได้ endpoint เดิม)
    // ต้องขออนุญาตในจังหวะที่กดปุ่ม (iPhone บังคับ)
    Notification.requestPermission().then(function (perm) {
      if (perm !== 'granted') { O.toast('ยังไม่ได้อนุญาตแจ้งเตือน — เปิดได้ที่ ตั้งค่ามือถือ → การแจ้งเตือน → ค่าเที่ยว'); return null; }
      var key = keyBytes(PU.info.key);
      hop = '';
      var mk = function () { return PU.reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }); };
      return PU.reg.pushManager.getSubscription().then(function (old) {
        if (!old) { leftSet(''); return mk(); }
        var stale = leftGet() === old.endpoint;   // Codex PUSH r11: ปิดไปแล้วแต่ยกเลิกไม่สำเร็จ = ห้ามเอากลับมาใช้ (ข้อความค้างอาจเด้ง)
        if (!stale && keyState(old, PU.info.key) !== 'diff') return old;
        // กุญแจระบบเปลี่ยน / การสมัครที่ปิดค้าง → ยกเลิกก่อนสมัครใหม่ · Codex PUSH r5: ถามเซิร์ฟเวอร์ก่อน — ยังเป็นของล็อกอินอื่นที่มีสิทธิ์ = ไม่ยกเลิก
        // Codex PUSH r17: ตรวจ + จอง endpoint ในคำสั่งเดียว (ล็อกอินอื่นสมัครแทรกก่อนยกเลิกเสร็จไม่ได้)
        // Codex PUSH r19: แท็บนี้จองไว้แล้ว (ยกเลิกไม่สำเร็จรอบก่อน) = ส่งรหัสเดิมไปขอใช้ต่อ
        var hb = { op: 'hold', endpoint: old.endpoint }; if (PU.hop && PU.hop.e === old.endpoint) hb.hold = PU.hop.c;
        return RC.call('push-sub', hb).then(function (r) {
          if (!r.ok) { O.toast(r.error || 'ตรวจสถานะแจ้งเตือนไม่ได้ ลองใหม่'); return null; }
          if (r.pending) { O.toast('มือถือนี้กำลังยกเลิกการสมัครเดิมอยู่ (อีกหน้าต่าง) — รอสักครู่แล้วลองใหม่'); return null; }
          if (r.busy || r.held !== true) { O.toast('มือถือนี้เปิดแจ้งเตือนให้ล็อกอินอื่นอยู่ — ให้ล็อกอินนั้นกดปิดก่อน'); return null; }
          hop = typeof r.op === 'string' ? r.op : ''; PU.hop = hop ? { e: old.endpoint, c: hop } : null;
          return unsubT(old).then(function (done) {
            if (!done) { O.toast('ยกเลิกการสมัครเดิมในเครื่องนี้ไม่สำเร็จ — ลองใหม่ หรือปิดแจ้งเตือนในตั้งค่ามือถือแล้วเปิดใหม่'); return null; }
            leftSet(''); return mk();
          });
        });
      });
    }).then(function (sub) {
      if (!sub) { unlock(); return; }
      PU.sub = sub;
      // Codex PUSH r12: ล็อกจนคำสั่ง add จบ (สำเร็จ/ล้ม) ไม่ปลดก่อน
      var addB = { op: 'add', endpoint: sub.endpoint, p256dh: b64(sub.getKey('p256dh')), auth: b64(sub.getKey('auth')) };
      if (hop) addB.hold = hop;
      if (!act('push-sub', addB, 'เปิดแจ้งเตือนเครื่องนี้แล้ว', function (x) { var go = function () { unlock(); loadPush(); }; if (x && typeof x.dev === 'string') devSet(x.dev).then(go); else go(); }, unlock)) unlock();
    }).catch(function () { unlock(); O.toast('เปิดแจ้งเตือนไม่สำเร็จ ลองใหม่'); });
  }
  function pushOff() {
    var sub = PU.sub; if (!sub || PU.lock || O.busy) return;
    PU.lock = true;   // Codex PUSH r11: ล็อกปุ่มเปิด/ทดสอบ/ปิด จนยกเลิกในเบราว์เซอร์เสร็จ (เปิดกลับแทรกกลางทางไม่ได้)
    var unlock = function () { PU.lock = false; RENDER.set(); };
    // Codex PUSH r7–r11: (1) เซิร์ฟเวอร์ปิดทะเบียน + จอง endpoint นี้ให้ล็อกอินนี้ 10 นาที (ล็อกอินอื่นสมัครทับไม่ได้ · off:true = ยังเป็นของล็อกอินนี้)
    // (2) ยกเลิก subscription ในเบราว์เซอร์ภายในช่วงจอง → ข้อความที่ค้างที่ผู้ให้บริการถูกทิ้ง ไม่เด้งหลังปิด · off:false = ไม่ใช่ของล็อกอินนี้ ไม่ยกเลิกอะไร
    // Codex PUSH r12: จำ endpoint เป็น "ค้าง" ก่อนเรียก del เลย (คำตอบ del หาย/เน็ตล่ม = ยังจำไว้ → กดเปิดครั้งหน้าจะยกเลิกของเดิมก่อน ไม่เอากลับมาใช้)
    leftSet(sub.endpoint);
    PU.gen++;   // Codex PUSH r14: ผลอ่านสถานะที่กำลังมา (ก่อนกดปิด) ถูกทิ้ง — ไม่เขียนรหัสกลับ
    devClear();   // Codex PUSH r13: เลิกแสดงเนื้อหาทันทีที่กดปิด (ก่อนรอเซิร์ฟเวอร์/ยกเลิก) — ข้อความค้างที่มาทีหลังขึ้นแบบไม่มีชื่อ
    var ok = act('push-sub', { op: 'del', endpoint: sub.endpoint }, null, function (r) {
      if (!(r && r.off === true)) { leftSet(''); unlock(); O.toast('เครื่องนี้ไม่ได้เปิดแจ้งเตือนให้ล็อกอินนี้ (ไม่ได้ปิดอะไร) — โหลดสถานะใหม่แล้ว'); loadPush(); return; }
      unsubT(sub).then(function (done) {
        if (done) leftSet('');
        unlock();
        // Codex PUSH r10: ยกเลิกในเครื่องไม่สำเร็จ = บอกตรง ๆ · r11: กดเปิดครั้งหน้าจะยกเลิกของค้างก่อนเสมอ
        O.toast(done ? 'ปิดแจ้งเตือนเครื่องนี้แล้ว' : 'ปิดที่ระบบแล้ว แต่ยกเลิกในเครื่องนี้ไม่สำเร็จ — ข้อความที่ส่งค้างอยู่อาจยังเด้งได้ภายใน 1 ชม. (ปิดได้ที่ ตั้งค่ามือถือ → การแจ้งเตือน) · กดเปิดใหม่ระบบจะลองยกเลิกของเดิมให้ก่อน');
        loadPush();
      });
    }, function () { unlock(); loadPush(); });   // ล้ม/เน็ตล่ม: left ยังจำไว้ (ไม่รู้ว่าเซิร์ฟเวอร์ปิดหรือยัง) → การ์ดแสดง "ยังไม่เปิด" กดเปิดใหม่ = ยกเลิกของเดิมก่อน
    if (!ok) { leftSet(''); unlock(); }   // act ไม่ได้เริ่ม (มีคำสั่งอื่นค้าง)
  }
  function pushCard() {
    var c = el('div', { cls: 'card pad', style: 'margin-bottom:12px' }, [el('h3', { text: '🔔 แจ้งเตือนเด้งเครื่องนี้' }),
      el('p', { cls: 'hint', text: 'เด้งเมื่อมีคนขอเข้าแอป และเมื่อมีงานรอใส่ราคา · บนจอล็อกขึ้นชื่อคนขับ ไม่มียอดเงิน' })]);
    if (!pushSupported()) { c.appendChild(el('p', { cls: 'rc-muted', text: 'เบราว์เซอร์นี้รับแจ้งเตือนไม่ได้ (iPhone ต้อง iOS 16.4 ขึ้นไป)' })); return c; }
    if (iosNeedsHome()) { c.appendChild(el('p', { cls: 'rc-muted', text: 'iPhone: กดปุ่มแชร์ ⬆️ → "เพิ่มไปยังหน้าจอโฮม" แล้วเปิดแอปจากไอคอนค่าเที่ยว (ต้องล็อกอินในไอคอนนั้นอีกครั้ง) จึงจะเปิดแจ้งเตือนได้' })); return c; }
    if (PU.err) { c.appendChild(el('p', { cls: 'rc-muted', text: PU.err })); }
    if (!PU.info) { c.appendChild(el('p', { cls: 'rc-muted', text: PU.err ? '' : 'กำลังโหลด…' })); return c; }
    if (!PU.info.configured) { c.appendChild(el('p', { cls: 'rc-muted', text: 'ระบบยังไม่ได้ตั้งรหัสแจ้งเตือน — แจ้งห้อง Code' })); return c; }
    var ks = PU.sub ? keyState(PU.sub, PU.info.key) : 'unknown';
    var on = !!(PU.sub && PU.info.mine && Notification.permission === 'granted' && ks !== 'diff' && leftGet() !== PU.sub.endpoint);
    var dis = O.busy || PU.lock;
    if (PU.lock) c.appendChild(el('p', { cls: 'rc-muted', text: 'กำลังดำเนินการ…' }));
    c.appendChild(el('p', { cls: 'rc-muted', text: on ? (ks === 'same' ? '✅ เครื่องนี้เปิดแจ้งเตือนอยู่' : '⚠️ เปิดแจ้งเตือนแล้ว แต่เบราว์เซอร์นี้ยืนยันกุญแจไม่ได้ — กด "ส่งทดสอบ" ถ้าไม่เด้ง ให้ปิดแล้วเปิดใหม่') : 'เครื่องนี้ยังไม่ได้เปิดแจ้งเตือน' }));
    if (!on) c.appendChild(el('button', { cls: 'btn block primary', type: 'button', disabled: dis, text: '🔔 เปิดแจ้งเตือนเครื่องนี้', on: { click: pushOn } }));
    else c.appendChild(el('div', { cls: 'stack' }, [
      el('button', { cls: 'btn block', type: 'button', disabled: dis, text: 'ส่งทดสอบ', on: { click: function () { if (PU.sub && !PU.lock) act('push-test', { endpoint: PU.sub.endpoint }, 'ส่งทดสอบแล้ว รอเด้งสักครู่'); } } }),
      el('button', { cls: 'btn block ghost', type: 'button', disabled: dis, text: 'ปิดแจ้งเตือนเครื่องนี้', on: { click: pushOff } })]));
    return c;
  }
  var ROLE_TH = { owner: 'เจ้าของ', admin: 'แอดมิน', driver: 'คนขับ' };
  function empCard(e) {
    var c = el('div', { cls: 'card pad', style: 'margin-top:8px' }, [el('div', { cls: 'rc-row' }, [
      el('div', {}, [el('b', { text: (e.nickname ? e.nickname + ' · ' : '') + (e.name || '') }), el('div', { cls: 'rc-muted', text: (ROLE_TH[e.role] || e.role) + (e.status !== 'active' ? ' · ปิดใช้งาน' : '') + (e.start_date ? ' · เริ่มงาน ' + e.start_date : '') })])])]);
    if (!isOwner()) return c;
    var open = SET.editing === e.id;
    c.appendChild(el('button', { cls: 'btn sm', type: 'button', text: open ? 'ปิด' : 'จัดการ', on: { click: function () { SET.editing = open ? null : e.id; if (!open && e.status === 'active') loadDevs(e.id); RENDER.set(); } } }));
    if (!open) return c;
    var box = el('div', { cls: 'stack', style: 'margin-top:8px' });
    if (e.status === 'active') {
      box.appendChild(el('button', { cls: 'btn block', type: 'button', disabled: O.busy, text: e.role === 'driver' ? '🔐 ตั้ง PIN ใหม่ให้ (ระบบสุ่ม · สำรอง)' : '🔐 ตั้ง PIN ใหม่ (ระบบสุ่มให้)', on: { click: function (ev) {
        var b = ev.currentTarget; if (!b.dataset.arm) { b.dataset.arm = '1'; b.textContent = 'PIN เดิมจะใช้ไม่ได้ทันที · กดอีกครั้งเพื่อยืนยัน'; setTimeout(function () { delete b.dataset.arm; b.textContent = e.role === 'driver' ? '🔐 ตั้ง PIN ใหม่ให้ (ระบบสุ่ม · สำรอง)' : '🔐 ตั้ง PIN ใหม่ (ระบบสุ่มให้)'; }, 5000); return; }
        act('pin-set', { emp_id: e.id }, 'ตั้ง PIN ใหม่แล้ว', function (r) { if (r.pin) SET.pin = { name: e.nickname || e.name, pin: r.pin }; else O.toast('ไม่ได้รับ PIN (คำตอบหาย) กดตั้งใหม่อีกครั้ง'); });
      } } }));
      if (e.role === 'driver') box.appendChild(el('button', { cls: 'btn block', type: 'button', disabled: O.busy, text: '🔓 ล้าง PIN (ลืม PIN · ให้คนขับตั้งเองใหม่)', on: { click: function (ev) {
        var b = ev.currentTarget; if (!b.dataset.arm) { b.dataset.arm = '1'; b.textContent = 'PIN เดิมใช้ไม่ได้ทันที · ชื่อกลับไปให้ตั้งใหม่ (คุณต้องอนุมัติอีกครั้ง) · เครื่องเดิมยังเข้าได้ ถ้ามือถือหาย/สงสัย ให้กด "ยกเลิกเครื่องนี้" ด้วย · กดอีกครั้งเพื่อยืนยัน'; setTimeout(function () { delete b.dataset.arm; b.textContent = '🔓 ล้าง PIN (ลืม PIN · ให้คนขับตั้งเองใหม่)'; }, 5000); return; }
        act('pin-clear', { emp_id: e.id }, 'ล้าง PIN แล้ว — ให้คนขับเปิดแอปแล้วตั้ง PIN ใหม่ จากนั้นกดอนุมัติ', function () { loadDevs(e.id); });
      } } }));
      box.appendChild(el('div', { cls: 'hint', text: 'เครื่องของคนนี้' }));
      var ds = SET.devs[e.id];
      if (!ds) box.appendChild(el('p', { cls: 'rc-muted', text: 'กำลังโหลด…' }));
      else if (!ds.length) box.appendChild(el('p', { cls: 'rc-muted', text: 'ยังไม่มีเครื่องที่ใช้ได้' }));
      else ds.forEach(function (d) { box.appendChild(devRow(d, d.pending)); });
    }
    var rs = el('select', { cls: 'rc-sel' }); ['driver', 'admin', 'owner'].forEach(function (r) { rs.appendChild(el('option', { value: r, text: ROLE_TH[r] })); }); rs.value = e.role;
    box.appendChild(el('label', { cls: 'rc-field' }, [el('span', { cls: 'hint', text: 'บทบาท (เปลี่ยนแล้วเครื่องทั้งหมดของคนนี้ถูกยกเลิก ต้องขออนุมัติใหม่)' }), rs]));
    box.appendChild(el('button', { cls: 'btn block', type: 'button', disabled: O.busy, text: 'บันทึกบทบาท', on: { click: function (ev) {
      if (rs.value === e.role) return O.toast('บทบาทเท่าเดิม');
      var b = ev.currentTarget, nm = e.nickname || e.name;
      if (b.dataset.arm && b.dataset.to !== rs.value) { delete b.dataset.arm; }   // เปลี่ยนตัวเลือกหลังกดครั้งแรก = ต้องยืนยันใหม่
      if (!b.dataset.arm) { b.dataset.arm = '1'; b.dataset.to = rs.value; b.textContent = 'ยืนยัน: ' + nm + ' จาก' + (ROLE_TH[e.role] || e.role) + ' → ' + ROLE_TH[rs.value] + ' (เครื่องทั้งหมดถูกยกเลิก) กดอีกครั้ง'; setTimeout(function () { delete b.dataset.arm; b.textContent = 'บันทึกบทบาท'; }, 6000); return; }
      var to = b.dataset.to; delete b.dataset.arm;
      act('emp-set', { emp_id: e.id, role: to }, 'เปลี่ยนบทบาทแล้ว');
    } } }));
    box.appendChild(el('button', { cls: 'btn block ' + (e.status === 'active' ? 'bad' : ''), type: 'button', disabled: O.busy, text: e.status === 'active' ? 'ปิดใช้งาน (ลาออก)' : 'เปิดใช้งานอีกครั้ง (ต้องตั้ง PIN ใหม่)', on: { click: function (ev) {
      var b = ev.currentTarget; if (!b.dataset.arm) { b.dataset.arm = '1'; b.textContent = 'กดอีกครั้งเพื่อยืนยัน'; setTimeout(function () { delete b.dataset.arm; RENDER.set(); }, 4000); return; }
      act('emp-set', { emp_id: e.id, status: e.status === 'active' ? 'left' : 'active' }, e.status === 'active' ? 'ปิดใช้งานแล้ว (เครื่องและ PIN ถูกยกเลิก)' : 'เปิดใช้งานแล้ว — ตั้ง PIN ใหม่ให้ด้วย');
    } } }));
    c.appendChild(box);
    return c;
  }
  RENDER.set = function () {
    var v = O.hosts.set; if (!v) return; v.textContent = '';
    if (SET.pin) {   // โชว์ PIN ครั้งเดียว — ปิดแล้วหาย (ไม่เก็บที่ไหน)
      v.appendChild(el('div', { cls: 'card pad stack rc-ask' }, [el('b', { text: 'PIN ใหม่ของ ' + SET.pin.name }), el('div', { cls: 'num rc-code', text: SET.pin.pin }),
        el('p', { cls: 'hint', text: 'บอกคนนี้ด้วยตัวเอง (ห้ามส่งในแชท/จดในไฟล์) · ปิดหน้านี้แล้วจะดู PIN นี้อีกไม่ได้' }),
        el('button', { cls: 'btn big block primary', type: 'button', text: 'จำแล้ว ปิด', on: { click: function () { SET.pin = null; RENDER.set(); } } })]));
      return;
    }
    if (isOwner()) v.appendChild(pushCard());
    if (isOwner()) {
      var pc = el('div', { cls: 'card pad' }, [el('h3', { text: '📱 เครื่องรออนุมัติ' }), el('p', { cls: 'hint', text: 'อนุมัติเฉพาะคำขอที่คนขับเพิ่งทำ และบอกต่อหน้า หรือเจ้าของโทรกลับเบอร์คนขับที่บันทึกไว้เองแล้วคนขับยืนยัน (อย่าเชื่อเบอร์แปลกที่โทรมา) · ไม่มีใครติดต่อมา หรือไม่แน่ใจ = ปฏิเสธ' })]);
      if (SET.pending === null) pc.appendChild(el('p', { cls: 'rc-muted', text: 'กำลังโหลด…' }));
      else if (!SET.pending.length) pc.appendChild(el('p', { cls: 'rc-muted', text: 'ไม่มีคำขอ' }));
      else SET.pending.forEach(function (d) { pc.appendChild(devRow(d, true)); });
      pc.appendChild(el('button', { cls: 'btn sm', type: 'button', text: 'โหลดใหม่', on: { click: loadPending } }));
      v.appendChild(pc);
    }
    var ec = el('div', { cls: 'card pad', style: 'margin-top:12px' }, [el('h3', { text: '👤 พนักงาน' })]);
    O.emps.forEach(function (e) { ec.appendChild(empCard(e)); });
    if (isOwner()) {
      if (!SET.add) ec.appendChild(el('button', { cls: 'btn block', type: 'button', style: 'margin-top:10px', text: '+ เพิ่มพนักงาน', on: { click: function () { SET.add = { name: '', nickname: '', role: 'driver' }; RENDER.set(); } } }));
      else {
        var a = SET.add, n = el('input', { type: 'text', cls: 'rc-in', maxlength: '80', placeholder: 'ชื่อ-นามสกุล' }), nn = el('input', { type: 'text', cls: 'rc-in', maxlength: '40', placeholder: 'ชื่อเล่น (โชว์หน้าล็อกอิน)' });
        n.value = a.name; nn.value = a.nickname; n.addEventListener('input', function () { a.name = n.value; }); nn.addEventListener('input', function () { a.nickname = nn.value; });
        var r = el('select', { cls: 'rc-sel' }); ['driver', 'admin', 'owner'].forEach(function (x) { r.appendChild(el('option', { value: x, text: ROLE_TH[x] })); }); r.value = a.role; r.addEventListener('change', function () { a.role = r.value; });
        ec.appendChild(el('div', { cls: 'card pad stack', style: 'margin-top:10px' }, [n, nn, r,
          el('button', { cls: 'btn block primary', type: 'button', disabled: O.busy, text: 'บันทึกพนักงานใหม่', on: { click: function () {
            if (!a.name.trim()) return O.toast('ใส่ชื่อก่อน');
            var b = { name: a.name.trim(), role: a.role }; if (a.nickname.trim()) b.nickname = a.nickname.trim();
            act('emp-add', b, 'เพิ่มแล้ว — กด "จัดการ" เพื่อตั้ง PIN', function () { SET.add = null; });
          } } }),
          el('button', { cls: 'btn ghost block', type: 'button', text: 'ยกเลิก', on: { click: function () { SET.add = null; RENDER.set(); } } })]));
      }
    }
    v.appendChild(ec);
    if (window.RCOwnerConfig) window.RCOwnerConfig.extra(v);   // ค่าตั้งระบบ · รถ · สินค้า · วันหยุด/วันลา (B4d)
  };

  // ส่งเครื่องมือภายในให้แท็บอื่นของเจ้าของ (rc-owner-jobs.js · B4b) ใช้ร่วม — ไม่ใช่ API สาธารณะ
  // ระยะทาง (B5d · แบบ kmOf/kmText เดิม): มีระยะตามถนน = ใช้ระยะถนน · ไม่มี = เส้นตรงพร้อมป้าย "(เส้นตรง)" · ตัวกลางล้างระยะถนนเมื่อพิกัดเปลี่ยน
  function kmOf(j) { return j && j.road_km_t != null ? j.road_km_t / 10 : (j && j.km_t ? j.km_t / 10 : 0); }
  function kmText(j) { if (!j) return ''; if (j.road_km_t != null) return (j.road_km_t / 10).toFixed(1) + ' กม.'; return j.km_t ? (j.km_t / 10).toFixed(1) + ' กม. (เส้นตรง)' : ''; }
  window.RCOwnerKit = { kmOf: kmOf, kmText: kmText, el: el, O: O, RENDER: RENDER, priceForm: priceForm, photoStrip: photoStrip, empName: empName, plate: plate, jobWhat: jobWhat, money: money, thDate: thDate, baht: baht, bkkToday: bkkToday, isOwner: isOwner };

  window.RCOwner = {
    tabs: function () { return isOwner() ? [['wait', 'รอใส่ราคา'], ['today', 'วันนี้'], ['jobs', 'งานทั้งหมด'], ['ofuel', 'ค่าน้ำมัน'], ['rates', 'สมุดราคางาน'], ['month', 'สรุปสิ้นเดือน'], ['jr', 'เทียบบิลจิราวัฒน์'], ['set', 'ตั้งค่า']] : [['today', 'วันนี้'], ['jobs', 'งานทั้งหมด'], ['ofuel', 'ค่าน้ำมัน'], ['month', 'สรุปสิ้นเดือน'], ['jr', 'เทียบบิลจิราวัฒน์'], ['set', 'ตั้งค่า']]; },
    attach: function (hosts, toast) { O.hosts = hosts; O.toast = toast; start(); if (window.RCOwnerConfig) window.RCOwnerConfig.start(); loadPending(); rerender(); },
    // ออกจากแท็บตั้งค่า = ลบ PIN ที่แสดงอยู่ทันที + คำตอบที่ค้างของหน้าตั้งค่าเดิมถูกทิ้ง
    show: function (k) { if (k === 'month' && window.RCOwnerMonth) window.RCOwnerMonth.refresh(); if (k === 'set') { loadPending(); loadPush(); } else { SET.pin = null; SET.gen++; if (O.hosts.set) O.hosts.set.textContent = ''; } if (RENDER[k]) RENDER[k](); },
    detach: function () { stop(); if (window.RCOwnerJobs) window.RCOwnerJobs.reset(); if (window.RCOwnerFuel) window.RCOwnerFuel.reset(); if (window.RCOwnerConfig) window.RCOwnerConfig.reset(); if (window.RCOwnerMonth) window.RCOwnerMonth.reset(); if (window.RCOwnerMatch) window.RCOwnerMatch.reset(); SET.gen++; PU.gen++; PU.info = null; PU.sub = null; PU.err = ''; if (O.hosts.set) O.hosts.set.textContent = ''; O.hosts = {}; SET.pin = null; O.drafts = {}; SET.pending = null; SET.devs = {}; O.open = null; O.busy = false; O.formOpen = false; }
  };
})();
