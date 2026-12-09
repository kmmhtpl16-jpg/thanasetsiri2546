/* rc-owner-fuel.js — แท็บ "ค่าน้ำมัน" ของเจ้าของ/แอดมิน (ขั้น B4c · 26 พ.ย. 69)
   เลือกเดือน (ช่วง fuel_date) · กรองรถ/ที่เติม · สรุปต่อคัน (ครั้ง ลิตร บาท กม. กม./ลิตร บาท/กม.) · กดรายการ = ดูรูป + ปุ่ม:
   แก้ (fuel-edit ช่องของ staff · ส่งเฉพาะช่องที่แตะ · ชนกับข้อมูลล่าสุด = หยุด) · ยกเลิก (เหตุผล · staff) · คืน (เจ้าของ) · ประวัติ
   · ไล่เลขไมล์ใหม่ทั้งคัน (เจ้าของ · กดสองครั้ง) — ระยะ/ลิตร/เลขไมล์ครั้งก่อน คิดที่ตัวกลางเสมอ (หน้าจอแสดงเท่านั้น)
   ข้อความใส่ด้วย textContent · เขียนผ่านคิว */
(function () {
  'use strict';
  var RC = window.RC, K = window.RCOwnerKit, el = K.el, O = K.O, RENDER = K.RENDER;
  var F = { ym: null, truck: '', src: '', list: null, unsub: null, open: null, mode: null, drafts: {}, logs: {} };
  function listen() {
    if (F.unsub) F.unsub(); F.list = null;
    F.unsub = RC.db().collection('rc_fuel').where('fuel_date', '>=', F.ym + '-01').where('fuel_date', '<=', F.ym + '-31').onSnapshot(function (s) {
      F.list = s.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }).sort(function (a, b) { return (b.fuel_date + String(b.odo).padStart(8, '0')).localeCompare(a.fuel_date + String(a.odo).padStart(8, '0')); });
      if (!F.mode || F.mode === 'log') RENDER.ofuel();
    }, function (e) { F.list = []; O.toast('อ่านรายการน้ำมันไม่ได้ (' + (e && e.code || '') + ')'); RENDER.ofuel(); });
  }
  function live(id) { return (F.list || []).find(function (x) { return x.id === id; }) || null; }
  function busy(id) { return RC.pending().some(function (p) { return p.body && p.body.fuel_id === id; }); }
  function truckOf(fid) { var f = live(fid); return f ? f.truck_id : null; }
  function busyTruck(tid) { return !!tid && RC.pending().some(function (p) { var b = p.body || {}; return (p.cmd.indexOf('fuel-') === 0) && (b.truck_id === tid || (b.fuel_id && truckOf(b.fuel_id) === tid)); }); }
  function dropDrafts(id) { if (!id) return; delete F.drafts[id]; delete F.drafts['void:' + id]; }
  function validDay(s) { if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; var t = Date.parse(s + 'T00:00:00Z'); return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s; }
  function lit(f) { return Number(f.liters_c || 0) / 100; }
  function num(n, d) { return Number(n).toLocaleString('th-TH', { minimumFractionDigits: d, maximumFractionDigits: d }); }
  var SRC_TH = { pump: '⛽ ปั๊ม', tank: '🛢️ ถัง' };

  // สรุปต่อคัน (เฉพาะรายการที่ไม่ยกเลิก) · กม./ลิตร = ระยะรวม ÷ ลิตรรวมของรายการที่มีระยะ (มีครั้งก่อนให้เทียบ)
  function summary(rows) {
    var by = {};
    rows.forEach(function (f) {
      if (f.void) return;
      var t = by[f.truck_id] || (by[f.truck_id] = { n: 0, l: 0, st: 0, km: 0, lkm: 0, kst: 0 });
      t.n++; t.l += lit(f); t.st += f.amount_st || 0;
      if (f.dist != null && f.dist > 0) { t.km += f.dist; t.lkm += lit(f); t.kst += f.amount_st || 0; }
    });
    return by;
  }
  function formVals(f) { return { truck_id: f.truck_id, fuel_date: f.fuel_date, amount: String((f.amount_st || 0) / 100), price: String((f.price_per_l_st || 0) / 100), odo: String(f.odo || ''), source: f.source || 'pump', note: f.note || '' }; }
  function editForm(f) {
    var d = F.drafts[f.id] || (F.drafts[f.id] = { v: formVals(f), base: formVals(f), touched: {} });
    var c = el('div', { cls: 'stack', style: 'margin-top:8px' });
    function lab(t, x) { return el('label', { cls: 'rc-field' }, [el('span', { cls: 'hint', text: t }), x]); }
    function inp(key, label, mode, max) { var i = el('input', { type: 'text', cls: 'rc-in', inputmode: mode || 'text', maxlength: String(max || 12) }); i.value = d.v[key]; i.addEventListener('input', function () { d.v[key] = i.value; d.touched[key] = 1; }); return lab(label, i); }
    var tr = el('select', { cls: 'rc-sel' }); O.trucks.forEach(function (t) { tr.appendChild(el('option', { value: t.id, text: (t.plate || t.id) + (t.active === false ? ' (ปิดใช้)' : '') })); }); tr.value = d.v.truck_id; tr.addEventListener('change', function () { d.v.truck_id = tr.value; d.touched.truck_id = 1; });
    var sr = el('select', { cls: 'rc-sel' }); [['pump', 'ปั๊ม'], ['tank', 'ถังท่าทราย']].forEach(function (x) { sr.appendChild(el('option', { value: x[0], text: x[1] })); }); sr.value = d.v.source; sr.addEventListener('change', function () { d.v.source = sr.value; d.touched.source = 1; });
    var dt = el('input', { type: 'date', cls: 'rc-in', max: K.bkkToday() }); dt.value = d.v.fuel_date; dt.addEventListener('change', function () { d.v.fuel_date = dt.value; d.touched.fuel_date = 1; });
    c.appendChild(lab('รถ (ย้ายคัน = ไล่เลขไมล์ใหม่ทั้งสองคัน)', tr)); c.appendChild(lab('ที่เติม', sr)); c.appendChild(lab('วันที่เติม', dt));
    c.appendChild(inp('amount', 'ยอดเงิน (บาท)', 'decimal')); c.appendChild(inp('price', 'ราคาต่อลิตร (บาท)', 'decimal')); c.appendChild(inp('odo', 'เลขไมล์', 'numeric', 8)); c.appendChild(inp('note', 'หมายเหตุ', 'text', 500));
    c.appendChild(el('button', { cls: 'btn big block primary', type: 'button', text: '✓ บันทึกการแก้ไข', on: { click: function () {
      var lv = live(f.id); if (!lv || lv.void) return O.toast('รายการนี้ถูกยกเลิก/หายไปแล้ว');
      if (busy(f.id) || busyTruck(lv.truck_id) || (d.touched.truck_id && busyTruck(d.v.truck_id))) return O.toast('มีรายการน้ำมันของคันนี้รอส่งอยู่ — รอระบบยืนยันก่อน');
      var now = formVals(lv), keys = Object.keys(d.touched).filter(function (k) { return d.v[k] !== d.base[k]; });
      var clash = keys.filter(function (k) { return now[k] !== d.base[k]; });
      if (clash.length) { delete F.drafts[f.id]; RENDER.ofuel(); return O.toast('มีคนแก้รายการนี้ระหว่างที่คุณกรอก (' + clash.join(', ') + ') — โหลดค่าล่าสุดแล้ว กรอกใหม่'); }
      if (!keys.length) return O.toast('ยังไม่ได้แก้อะไร');
      var b = { fuel_id: f.id }, v = d.v, today = K.bkkToday(), money = /^\d+(\.\d{1,2})?$/;
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (k === 'truck_id') b.truck_id = v.truck_id;
        else if (k === 'source') b.source = v.source;
        else if (k === 'fuel_date') { if (!validDay(v.fuel_date) || v.fuel_date > today) return O.toast('วันที่ต้องเป็นวันจริง ไม่เกินวันนี้'); b.fuel_date = v.fuel_date; }
        else if (k === 'amount') { if (!money.test(v.amount) || !(parseFloat(v.amount) > 0) || parseFloat(v.amount) > 100000) return O.toast('ยอดเงินต้องมากกว่า 0 ทศนิยมไม่เกิน 2 ตำแหน่ง'); b.amount_st = Math.round(parseFloat(v.amount) * 100); }
        else if (k === 'price') { if (!money.test(v.price) || !(parseFloat(v.price) > 0) || parseFloat(v.price) > 1000) return O.toast('ราคาต่อลิตรต้องมากกว่า 0 ทศนิยมไม่เกิน 2 ตำแหน่ง'); b.price_per_l_st = Math.round(parseFloat(v.price) * 100); }
        else if (k === 'odo') { if (!/^\d{1,7}$/.test(v.odo)) return O.toast('เลขไมล์ต้องเป็นตัวเลขล้วน'); b.odo = +v.odo; }
        else if (k === 'note') b.note = String(v.note).trim();
      }
      try { RC.send('fuel-edit', b, 'แก้น้ำมัน ' + K.plate(f.truck_id) + ' ' + K.thDate(f.fuel_date)); } catch (e) { return O.toast(e.message); }
      delete F.drafts[f.id]; F.mode = null; O.formOpen = false; O.toast('เข้าคิวบันทึกแล้ว — รอระบบยืนยัน'); RENDER.ofuel();
    } } }));
    return c;
  }
  function voidForm(f) {
    var d = F.drafts['void:' + f.id] || (F.drafts['void:' + f.id] = { r: '' }), i = el('input', { type: 'text', cls: 'rc-in', maxlength: '200', placeholder: 'เหตุผล (ต้องใส่) เช่น ลงซ้ำ' });
    i.value = d.r; i.addEventListener('input', function () { d.r = i.value; });
    return el('div', { cls: 'stack', style: 'margin-top:8px' }, [i, el('button', { cls: 'btn block bad', type: 'button', text: 'ยืนยันยกเลิกรายการนี้', on: { click: function () {
      if (!d.r.trim()) return O.toast('ใส่เหตุผลก่อน');
      var lv = live(f.id); if (!lv || lv.void) return O.toast('รายการนี้ถูกยกเลิกไปแล้ว');
      if (busy(f.id) || busyTruck(lv.truck_id)) return O.toast('มีรายการน้ำมันของคันนี้รอส่งอยู่');
      try { RC.send('fuel-void', { fuel_id: f.id, reason: d.r.trim() }, 'ยกเลิกน้ำมัน ' + K.plate(f.truck_id)); } catch (e) { return O.toast(e.message); }
      delete F.drafts['void:' + f.id]; F.mode = null; O.formOpen = false; O.toast('เข้าคิวยกเลิกแล้ว (ระบบไล่เลขไมล์ของคันนี้ใหม่ให้)'); RENDER.ofuel();
    } } })]);
  }
  function loadLog(id) {
    F.logs[id] = null; RENDER.ofuel();
    RC.db().collection('rc_edit_log').where('row_id', '==', id).get().then(function (s) {
      F.logs[id] = s.docs.map(function (d) { return d.data(); }).sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); }); RENDER.ofuel();
    }, function () { F.logs[id] = []; RENDER.ofuel(); });
  }
  var FTH = { truck_id: 'รถ', fuel_date: 'วันที่', amount_st: 'ยอด(สตางค์)', price_per_l_st: 'ราคา/ลิตร(สตางค์)', odo: 'เลขไมล์', source: 'ที่เติม', note: 'หมายเหตุ', prev_odo: 'ไมล์ครั้งก่อน', dist: 'ระยะ', liters_c: 'ลิตร×100', void: 'ยกเลิก' }, ATH = { add: 'สร้าง', edit: 'แก้', del: 'ยกเลิก', restore: 'คืน' };
  function vt(v) { if (v === null || v === undefined) return '–'; if (typeof v === 'object') { try { return JSON.stringify(v).slice(0, 50); } catch (e) { return '…'; } } return String(v).slice(0, 50); }
  function logBox(id) {
    var box = el('div', { cls: 'card pad', style: 'margin-top:8px' }, [el('b', { text: 'ประวัติแก้ไข' })]), L = F.logs[id];
    if (!L) { box.appendChild(el('p', { cls: 'rc-muted', text: L === null ? 'กำลังโหลด…' : '' })); return box; }
    if (!L.length) box.appendChild(el('p', { cls: 'rc-muted', text: 'ไม่มีประวัติ' }));
    L.forEach(function (r) {
      var lines = []; if (r.changed && typeof r.changed === 'object') Object.keys(r.changed).forEach(function (k) { if (k === 'updated_at') return; var c = r.changed[k] || {}; lines.push((FTH[k] || k) + ': ' + vt(c.from) + ' → ' + vt(c.to)); });
      box.appendChild(el('div', { cls: 'rc-row' }, [el('div', {}, [el('div', { text: (ATH[r.action] || r.action) + ' โดย ' + (r.by_emp ? K.empName(r.by_emp) : 'ระบบ') }), el('div', { cls: 'rc-muted', text: new Date(r.at).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) }), lines.length ? el('div', { cls: 'rc-muted', text: lines.join(' · ') }) : null])]));
    });
    return box;
  }
  function twoTap(label, arm, fn) {
    return el('button', { cls: 'btn block', type: 'button', style: 'margin-top:6px', text: label, on: { click: function (ev) {
      var b = ev.currentTarget; if (!b.dataset.arm) { b.dataset.arm = '1'; b.textContent = arm; setTimeout(function () { delete b.dataset.arm; b.textContent = label; }, 5000); return; }
      delete b.dataset.arm; fn();
    } } });
  }
  function card(f) {
    var pend = busy(f.id), open = F.open === f.id;
    var c = el('div', { cls: 'card pad', style: 'margin-top:8px' + (f.void ? '; opacity:.65' : '') }, [el('div', { cls: 'rc-row' }, [
      el('div', {}, [el('b', { text: K.plate(f.truck_id) + ' · ' + (SRC_TH[f.source] || f.source || '') + ' · ' + K.empName(f.emp_id) }),
        el('div', { cls: 'rc-muted', text: K.thDate(f.fuel_date) + ' · ไมล์ ' + num(f.odo || 0, 0) + (f.dist != null ? ' · วิ่ง ' + num(f.dist, 0) + ' กม.' : '') + ' · ' + num(lit(f), 2) + ' ล. × ' + num((f.price_per_l_st || 0) / 100, 2) + (f.void ? ' · ยกเลิก: ' + (f.void.reason || '') : '') + (pend ? ' · มีรายการรอส่ง' : '') })]),
      el('div', { cls: 'num', text: K.baht(f.amount_st) + ' บาท' })])]);
    c.addEventListener('click', function (ev) { if (ev.target.closest('button, input, select, label, img')) return; dropDrafts(F.open); F.open = open ? null : f.id; F.mode = null; O.formOpen = false; RENDER.ofuel(); });
    if (!open) return c;
    c.appendChild(el('div', { cls: 'hint', text: f.source === 'tank' ? 'รูปมิเตอร์ถัง' : 'รูปใบเสร็จ' })); c.appendChild(K.photoStrip(f.photos_receipt));
    c.appendChild(el('div', { cls: 'hint', text: 'รูปเลขไมล์' })); c.appendChild(K.photoStrip(f.photos_odo));
    if (f.note) c.appendChild(el('div', { cls: 'rc-muted', text: 'หมายเหตุ: ' + f.note }));
    var bar = el('div', { cls: 'rc-grid', style: 'margin-top:8px' });
    function btn(t, mode, cls) { bar.appendChild(el('button', { cls: 'btn' + (cls ? ' ' + cls : ''), type: 'button', text: t, disabled: pend && mode !== 'log', on: { click: function () { dropDrafts(f.id); F.mode = F.mode === mode ? null : mode; O.formOpen = !!F.mode && F.mode !== 'log'; if (F.mode === 'log') loadLog(f.id); else RENDER.ofuel(); } } })); }
    if (!f.void) { btn('✏️ แก้', 'edit'); btn('🗑️ ยกเลิก', 'void', 'ghost'); }
    btn('🕘 ประวัติ', 'log', 'ghost');
    c.appendChild(bar);
    if (K.isOwner() && f.void && !pend) c.appendChild(twoTap('↩️ คืนรายการนี้', 'กดอีกครั้งเพื่อยืนยัน (ระบบไล่เลขไมล์ใหม่ · เลขไมล์ชนกัน = ปฏิเสธ)', function () {
      if (busy(f.id) || busyTruck(f.truck_id)) return O.toast('มีรายการน้ำมันของคันนี้รอส่งอยู่');
      try { RC.send('fuel-unvoid', { fuel_id: f.id }, 'คืนน้ำมัน ' + K.plate(f.truck_id)); O.toast('เข้าคิวแล้ว'); } catch (e) { O.toast(e.message); } RENDER.ofuel();
    }));
    if (!pend && F.mode === 'edit' && !f.void) c.appendChild(editForm(f));
    if (!pend && F.mode === 'void' && !f.void) c.appendChild(voidForm(f));
    if (F.mode === 'log') c.appendChild(logBox(f.id));
    return c;
  }
  RENDER.ofuel = function () {
    var v = O.hosts.ofuel; if (!v) return;
    if (!F.ym) { F.ym = K.bkkToday().slice(0, 7); listen(); }
    v.textContent = '';
    var t = K.bkkToday(), ms = el('select', { cls: 'rc-sel' });
    for (var i = 0; i < 13; i++) { var dd = new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 1 - i, 1)).toISOString().slice(0, 7); ms.appendChild(el('option', { value: dd, text: dd })); }
    ms.value = F.ym; ms.addEventListener('change', function () { F.ym = ms.value; dropDrafts(F.open); F.open = null; F.mode = null; O.formOpen = false; listen(); RENDER.ofuel(); });
    var ts = el('select', { cls: 'rc-sel' }); ts.appendChild(el('option', { value: '', text: 'ทุกคัน' })); var seen = {}; O.trucks.forEach(function (x) { seen[x.id] = 1; ts.appendChild(el('option', { value: x.id, text: x.plate || x.id })); });
    (F.list || []).forEach(function (f) { if (f.truck_id && !seen[f.truck_id]) { seen[f.truck_id] = 1; ts.appendChild(el('option', { value: f.truck_id, text: '(รถที่ถูกลบ ' + f.truck_id.slice(0, 8) + ')' })); } }); ts.value = F.truck; ts.addEventListener('change', function () { F.truck = ts.value; RENDER.ofuel(); });
    var ss = el('select', { cls: 'rc-sel' }); [['', 'ทุกที่เติม'], ['pump', 'ปั๊ม'], ['tank', 'ถังท่าทราย'], ['void', 'ที่ยกเลิก']].forEach(function (x) { ss.appendChild(el('option', { value: x[0], text: x[1] })); }); ss.value = F.src; ss.addEventListener('change', function () { F.src = ss.value; RENDER.ofuel(); });
    v.appendChild(el('div', { cls: 'card pad' }, [el('div', { cls: 'rc-grid' }, [ms, ts, ss])]));
    if (F.list === null) { v.appendChild(el('p', { cls: 'hint', text: 'กำลังโหลด…' })); return; }
    var rows = F.list.filter(function (f) { return (!F.truck || f.truck_id === F.truck) && (F.src === 'void' ? !!f.void : (!F.src || f.source === F.src)); });
    var sum = summary(F.list.filter(function (f) { return !F.truck || f.truck_id === F.truck; }));
    var sc = el('div', { cls: 'card pad', style: 'margin-top:8px' }, [el('b', { text: 'สรุปเดือน ' + F.ym }), el('div', { cls: 'rc-muted', text: 'นับทุกที่เติม ไม่นับที่ยกเลิก (ไม่ตามตัวกรองที่เติม) · ระยะ = ระหว่างการเติมครั้งก่อนกับครั้งนี้ (ครั้งแรกของเดือนอาจนับจากเดือนก่อน) · กม./ล. และ บาท/กม. คิดจากใบที่มีระยะเท่านั้น' })]);
    Object.keys(sum).forEach(function (tid) {
      var s = sum[tid];
      var line = el('div', { cls: 'rc-row' }, [el('div', {}, [el('b', { text: K.plate(tid) || '(รถที่ถูกลบจากค่าตั้ง ' + String(tid).slice(0, 8) + ')' }), el('div', { cls: 'rc-muted', text: s.n + ' ครั้ง · ' + num(s.l, 2) + ' ล. · ' + K.baht(s.st) + ' บาท · ' + num(s.km, 0) + ' กม.' + (s.lkm ? ' · ' + num(s.km / s.lkm, 2) + ' กม./ล.' : '') + (s.km ? ' · ' + num(s.kst / 100 / s.km, 2) + ' บาท/กม.' : '') })])]);
      if (K.isOwner()) line.appendChild(twoTap('ไล่เลขไมล์ใหม่', 'กดอีกครั้ง: คิดเลขไมล์ครั้งก่อน/ระยะ ของทั้งคันใหม่', function () {
        if (busyTruck(tid)) return O.toast('มีรายการน้ำมันของคันนี้รอส่งอยู่ — รอระบบยืนยันก่อน');
        var o; try { o = RC.send('fuel-rechain', { truck_id: tid }, 'ไล่เลขไมล์ ' + K.plate(tid)); } catch (e) { return O.toast(e.message); }
        O.toast('เข้าคิวแล้ว'); o.done.then(function (r) { O.toast('ไล่เลขไมล์ ' + K.plate(tid) + ' เสร็จ: ' + r.rows + ' รายการ · เปลี่ยน ' + r.changed); }, function () {});
      }));
      sc.appendChild(line);
    });
    if (!Object.keys(sum).length) sc.appendChild(el('p', { cls: 'rc-muted', text: 'ไม่มีรายการ' }));
    v.appendChild(sc);
    rows.slice(0, 200).forEach(function (f) { v.appendChild(card(f)); });
    if (rows.length > 200) v.appendChild(el('p', { cls: 'rc-muted', text: 'แสดง 200 รายการแรก — กรองเพิ่มเพื่อดูที่เหลือ' }));
  };
  var lastBusy = false;
  RC.on('queue', function () {
    if (!O.hosts.ofuel || !F.list) return;
    var b = !!(F.open && busy(F.open)), ch = b !== lastBusy; lastBusy = b;
    if (!F.mode || ch) RENDER.ofuel();
  });
  window.RCOwnerFuel = { reset: function () { if (F.unsub) F.unsub(); F.unsub = null; F.ym = null; F.list = null; F.open = null; F.mode = null; F.drafts = {}; F.logs = {}; lastBusy = false; } };
})();
