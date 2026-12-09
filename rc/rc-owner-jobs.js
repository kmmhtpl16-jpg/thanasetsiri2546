/* rc-owner-jobs.js — แท็บ "งานทั้งหมด" ของเจ้าของ/แอดมิน (ขั้น B4b · 26 พ.ย. 69)
   เลือกเดือน (ช่วง job_date) · กรองคน/สถานะ/คำค้น · กดการ์ด = ดูรูป + ปุ่ม: แก้งาน (job-edit ช่องของ staff · ส่งเฉพาะช่องที่เปลี่ยน)
   · ใส่/แก้ราคา (เจ้าของ) · ยกเลิก (ต้องมีเหตุผล) · คืนงาน / คืนให้ระบบคิดราคา (เจ้าของ · กดสองครั้ง) · ประวัติแก้ไข (rc_edit_log)
   สิทธิ์ทั้งหมดตัดสินที่ตัวกลาง · เขียนผ่านคิว · งานที่มีรายการค้างในคิวล็อกปุ่มแก้ (กันส่งทับกัน) · ข้อความใส่ด้วย textContent */
(function () {
  'use strict';
  var RC = window.RC, K = window.RCOwnerKit;
  var el = K.el, O = K.O, RENDER = K.RENDER;
  var J = { ym: null, emp: '', st: '', q: '', list: null, unsub: null, open: null, mode: null, drafts: {}, logs: {} };
  function jListen() {
    if (J.unsub) J.unsub(); J.list = null;
    J.unsub = RC.db().collection('rc_jobs').where('job_date', '>=', J.ym + '-01').where('job_date', '<=', J.ym + '-31').onSnapshot(function (s) {
      J.list = s.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }).sort(function (a, b) { return (b.job_date + (b.created_at || '')).localeCompare(a.job_date + (a.created_at || '')); });
      if (!J.mode || J.mode === 'log') RENDER.jobs();
    }, function (e) { J.list = []; O.toast('อ่านงานไม่ได้ (' + (e && e.code || '') + ')'); RENDER.jobs(); });
  }
  function jFilter() {
    var q = J.q.trim().toLowerCase();
    return (J.list || []).filter(function (j) {
      if (J.emp && j.emp_id !== J.emp) return false;
      if (J.st === 'wait' && (j.void || j.priced || j.status !== 'done')) return false;
      if (J.st === 'priced' && (j.void || !j.priced)) return false;
      if (J.st === 'active' && (j.void || j.status !== 'active')) return false;
      if (J.st === 'void' && !j.void) return false;
      if (q && [j.material, j.dest, j.label, j.bill_no, j.note, j.job_type, K.plate(j.truck_id), K.empName(j.emp_id)].join(' ').toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  var FIELD_TH = { material: 'สินค้า', dest: 'ปลายทาง', label: 'ชื่องาน', note: 'หมายเหตุ', bill_no: 'เลขบิล', truck_id: 'รถ', km_t: 'กม.×10', job_type: 'ประเภท', job_date: 'วันที่', nights: 'คืน', price_st: 'ราคา(สตางค์)', priced: 'มีราคา', void: 'ยกเลิก', status: 'สถานะ', pay_mode: 'วิธีคิด', days: 'วัน', stops_pay_st: 'ค่าจุดแวะ', wait_pay_st: 'ค่ารอ', photos_start: 'รูปเริ่ม', photos_end: 'รูปปิด', total_u: 'ยอดรวม', rate_snap: 'ที่มาราคา' };
  var ACT_TH = { add: 'สร้าง', edit: 'แก้', del: 'ยกเลิก', restore: 'คืน' };
  function valTxt(v) { if (v === null || v === undefined) return '–'; if (typeof v === 'object') { try { return JSON.stringify(v).slice(0, 60); } catch (e) { return '…'; } } return String(v).slice(0, 60); }
  function loadLog(id) {
    J.logs[id] = null; RENDER.jobs();
    RC.db().collection('rc_edit_log').where('row_id', '==', id).get().then(function (s) {
      J.logs[id] = s.docs.map(function (d) { return d.data(); }).sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); }); RENDER.jobs();
    }, function () { J.logs[id] = []; O.toast('อ่านประวัติไม่ได้'); RENDER.jobs(); });
  }
  function logBox(id) {
    var box = el('div', { cls: 'card pad', style: 'margin-top:8px' }, [el('b', { text: 'ประวัติแก้ไข' })]), L = J.logs[id];
    if (L === null || L === undefined) { box.appendChild(el('p', { cls: 'rc-muted', text: 'กำลังโหลด…' })); return box; }
    if (!L.length) box.appendChild(el('p', { cls: 'rc-muted', text: 'ไม่มีประวัติ' }));
    L.forEach(function (r) {
      var lines = [];
      if (r.changed && typeof r.changed === 'object') Object.keys(r.changed).forEach(function (k) { if (k === 'updated_at') return; var c = r.changed[k] || {}; lines.push((FIELD_TH[k] || k) + ': ' + valTxt(c.from) + ' → ' + valTxt(c.to)); });
      box.appendChild(el('div', { cls: 'rc-row' }, [el('div', {}, [
        el('div', { text: (ACT_TH[r.action] || r.action) + ' โดย ' + (r.by_emp ? K.empName(r.by_emp) : 'ระบบ') }),
        el('div', { cls: 'rc-muted', text: new Date(r.at).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) }),
        lines.length ? el('div', { cls: 'rc-muted', text: lines.join(' · ') }) : null])]));
    });
    return box;
  }
  // ค่าในฐานของงาน แปลงเป็นค่าแบบฟอร์ม (ใช้ทั้งตอนเปิดร่าง และตอนตรวจว่ามีคนแก้ระหว่างกรอก)
  function formVals(j) { return { job_type: j.job_type, job_date: j.job_date, truck_id: j.truck_id || '', material: j.material || '', dest: j.dest || '', label: j.label || '', bill_no: j.bill_no || '', note: j.note || '', km: j.km_t ? String(j.km_t / 10) : '', nights: String(j.nights || 0) }; }
  function dropDrafts(id) { if (!id) return; delete J.drafts[id]; delete J.drafts['void:' + id]; }
  function liveJob(id) { return (J.list || []).find(function (x) { return x.id === id; }) || null; }
  function busyJob(id) { return RC.pending().some(function (p) { return p.body && p.body.job_id === id; }); }   // มีคำสั่งใดของงานนี้ค้างในคิว
  function validDay(s) { if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; var t = Date.parse(s + 'T00:00:00Z'); return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s; }
  function editForm(j) {
    // ร่าง = ค่าตอนเปิด (base) + ช่องที่ผู้ใช้แตะจริง (touched) — ส่งเฉพาะช่องที่แตะ · ตอนส่งเทียบ base กับข้อมูลล่าสุด ถ้ามีคนแก้ช่องเดียวกัน = หยุดให้ตรวจใหม่
    var d = J.drafts[j.id] || (J.drafts[j.id] = { v: formVals(j), base: formVals(j), touched: {} });
    var c = el('div', { cls: 'stack', style: 'margin-top:8px' });
    function lab(t, x) { return el('label', { cls: 'rc-field' }, [el('span', { cls: 'hint', text: t }), x]); }
    function txt(key, label, max) { var i = el('input', { type: 'text', cls: 'rc-in', maxlength: String(max || 200) }); i.value = d.v[key]; i.addEventListener('input', function () { d.v[key] = i.value; d.touched[key] = 1; }); return lab(label, i); }
    var ty = el('select', { cls: 'rc-sel' }); ['ส่งสินค้า', 'รับสินค้า', 'ทั่วไป', 'อื่นๆ'].forEach(function (t) { ty.appendChild(el('option', { value: t, text: t })); }); ty.value = d.v.job_type; ty.addEventListener('change', function () { d.v.job_type = ty.value; d.touched.job_type = 1; });
    var tr = el('select', { cls: 'rc-sel' }); tr.appendChild(el('option', { value: '', text: '— ไม่ใช้รถ —' })); O.trucks.forEach(function (t) { tr.appendChild(el('option', { value: t.id, text: (t.plate || t.id) + (t.active === false ? ' (ปิดใช้)' : '') })); }); tr.value = d.v.truck_id; tr.addEventListener('change', function () { d.v.truck_id = tr.value; d.touched.truck_id = 1; });
    var dt = el('input', { type: 'date', cls: 'rc-in', max: K.bkkToday() }); dt.value = d.v.job_date; dt.addEventListener('change', function () { d.v.job_date = dt.value; d.touched.job_date = 1; });
    c.appendChild(lab('ประเภท', ty));
    c.appendChild(lab('วันที่งาน (ย้ายวัน = ระบบคิดราคาอัตโนมัติของทั้งสองวันใหม่)', dt));
    c.appendChild(lab('รถ', tr));
    // ปลายทาง = หมวด (ว่าง/โรงงาน/ส่งลูกค้า แบบระบบเดิม · ตัวกลางรับแค่นี้) — ค่าเก่านอกหมวดแสดงให้เห็น · ไม่แตะช่องนี้ = ค่าเดิมคงอยู่ (ตอนปิดงานถือว่าว่าง) · เลือกค่าเก่ากลับไปบันทึก = ตัวกลางปฏิเสธ · 2 ธ.ค. 69
    var ds = el('select', { cls: 'rc-sel' }); [['', '— ไม่ระบุ —'], ['โรงงาน', 'โรงงาน'], ['ส่งลูกค้า', 'ส่งลูกค้า']].concat(['', 'โรงงาน', 'ส่งลูกค้า'].indexOf(d.v.dest) < 0 ? [[d.v.dest, d.v.dest + ' (ค่าเก่า เลือกใหม่)']] : []).forEach(function (o) { ds.appendChild(el('option', { value: o[0], text: o[1] })); }); ds.value = d.v.dest; ds.addEventListener('change', function () { d.v.dest = ds.value; d.touched.dest = 1; });
    c.appendChild(txt('material', 'สินค้า', 100)); c.appendChild(lab('ปลายทาง (งานรับสินค้าที่ไม่มีพิกัดปลายทาง + โรงงาน = รุ่งชัยออกค่าแรง)', ds)); c.appendChild(txt('label', 'ชื่องาน/รายละเอียด')); c.appendChild(txt('bill_no', 'เลขบิล', 60)); c.appendChild(txt('note', 'หมายเหตุ', 1000));
    c.appendChild(txt('km', 'ระยะทาง (กม. ทศนิยม 1 ตำแหน่ง)', 8)); c.appendChild(txt('nights', 'ค้างคืน (คืน)', 2));
    c.appendChild(el('button', { cls: 'btn big block primary', type: 'button', text: '✓ บันทึกการแก้ไข', on: { click: function () {
      if (busyJob(j.id)) return O.toast('มีรายการของงานนี้รอส่งอยู่ — รอระบบยืนยันก่อน');
      var live = liveJob(j.id);
      if (!live || live.void) return O.toast('งานนี้ถูกยกเลิก/หายไปแล้ว');
      var now = formVals(live), keys = Object.keys(d.touched).filter(function (k) { return d.v[k] !== d.base[k]; });
      var clash = keys.filter(function (k) { return now[k] !== d.base[k]; });
      if (clash.length) { delete J.drafts[j.id]; RENDER.jobs(); return O.toast('มีคนแก้งานนี้ระหว่างที่คุณกรอก (' + clash.join(', ') + ') — โหลดค่าล่าสุดแล้ว กรอกใหม่อีกครั้ง'); }
      if (!keys.length) return O.toast('ยังไม่ได้แก้อะไร');
      var b = { job_id: j.id }, v = d.v, today = K.bkkToday();
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (k === 'job_date') { if (!validDay(v.job_date) || v.job_date > today || v.job_date < new Date(Date.parse(today + 'T00:00:00Z') - 400 * 864e5).toISOString().slice(0, 10)) return O.toast('วันที่ต้องเป็นวันจริง ไม่เกินวันนี้ ไม่เก่ากว่า 400 วัน'); b.job_date = v.job_date; }
        else if (k === 'job_type') b.job_type = v.job_type;
        else if (k === 'truck_id') b.truck_id = v.truck_id || null;
        else if (k === 'material' || k === 'dest' || k === 'bill_no') b[k] = String(v[k]).trim() || null;   // ว่าง = ลบค่า (ตัวกลางเก็บ null)
        else if (k === 'label' || k === 'note') b[k] = String(v[k]).trim();                                  // ว่าง = '' (ตัวกลางเก็บ '')
        else if (k === 'km') { if (v.km !== '' && !/^\d{1,5}(\.\d)?$/.test(v.km)) return O.toast('ระยะทางต้องเป็นตัวเลข ทศนิยม 1 ตำแหน่ง'); b.km_t = v.km === '' ? 0 : Math.round(parseFloat(v.km) * 10); }
        else if (k === 'nights') { if (!/^\d{1,2}$/.test(v.nights) || +v.nights > 60) return O.toast('จำนวนคืน 0–60'); b.nights = +v.nights; }
      }
      try { RC.send('job-edit', b, 'แก้งาน ' + K.empName(j.emp_id) + ' ' + K.thDate(j.job_date)); } catch (e) { return O.toast(e.message); }
      delete J.drafts[j.id]; J.mode = null; O.formOpen = false; O.toast('เข้าคิวบันทึกแล้ว — รอระบบยืนยัน'); RENDER.jobs();
    } } }));
    return c;
  }
  function reasonForm(j) {
    var d = J.drafts['void:' + j.id] || (J.drafts['void:' + j.id] = { r: '' }), i = el('input', { type: 'text', cls: 'rc-in', maxlength: '200', placeholder: 'เหตุผล (ต้องใส่) เช่น ลงซ้ำ' });
    i.value = d.r; i.addEventListener('input', function () { d.r = i.value; });
    return el('div', { cls: 'stack', style: 'margin-top:8px' }, [i, el('button', { cls: 'btn block bad', type: 'button', text: 'ยืนยันยกเลิกงานนี้', on: { click: function () {
      if (!d.r.trim()) return O.toast('ใส่เหตุผลก่อน');
      if (busyJob(j.id)) return O.toast('มีรายการของงานนี้รอส่งอยู่ — รอระบบยืนยันก่อน');
      var live = liveJob(j.id);
      if (!live || live.void) return O.toast('งานนี้ถูกยกเลิกไปแล้ว');
      if (!K.isOwner() && live.priced) return O.toast('งานนี้มีราคาแล้ว แอดมินยกเลิกไม่ได้ ต้องให้เจ้าของ');
      try { RC.send('job-void', { job_id: j.id, reason: d.r.trim() }, 'ยกเลิกงาน ' + K.empName(j.emp_id)); } catch (e) { return O.toast(e.message); }
      delete J.drafts['void:' + j.id];
      J.mode = null; O.formOpen = false; O.toast('เข้าคิวยกเลิกแล้ว'); RENDER.jobs();
    } } })]);
  }
  function twoTap(label, armLabel, fn) {
    return el('button', { cls: 'btn block', type: 'button', style: 'margin-top:6px', text: label, on: { click: function (ev) {
      var b = ev.currentTarget; if (!b.dataset.arm) { b.dataset.arm = '1'; b.textContent = armLabel; setTimeout(function () { delete b.dataset.arm; b.textContent = label; }, 5000); return; }
      delete b.dataset.arm; fn();
    } } });
  }
  function jobsCard(j) {
    var pend = RC.pending().some(function (p) { return p.body && p.body.job_id === j.id; });
    var c = el('div', { cls: 'card pad', style: 'margin-top:8px' + (j.void ? '; opacity:.65' : '') }, [el('div', { cls: 'rc-row' }, [
      el('div', {}, [el('b', { text: K.empName(j.emp_id) }), el('div', { text: K.jobWhat(j) }),
        el('div', { cls: 'rc-muted', text: K.thDate(j.job_date) + (j.status === 'active' ? ' · กำลังวิ่ง' : '') + (K.kmText(j) ? ' · ' + K.kmText(j) : '') + (j.void ? ' · ยกเลิก: ' + (j.void.reason || '') : '') + (pend ? ' · มีรายการรอส่ง' : '') })]),
      el('div', { cls: 'num', text: K.money(j) })])]);
    var open = J.open === j.id;
    c.addEventListener('click', function (ev) { if (ev.target.closest('button, input, select, label, img')) return; dropDrafts(J.open); J.open = open ? null : j.id; J.mode = null; O.formOpen = false; RENDER.jobs(); });
    if (!open) return c;
    c.appendChild(el('div', { cls: 'hint', text: 'รูปตอนเริ่ม' })); c.appendChild(K.photoStrip(j.photos_start));
    c.appendChild(el('div', { cls: 'hint', text: 'รูปตอนปิด' })); c.appendChild(K.photoStrip(j.photos_end));
    var own = K.isOwner(), auto = !j.rate_snap || ['ทั่วไป', 'เหมา50', 'รถบริษัท'].indexOf(j.rate_snap.source) >= 0;
    var bar = el('div', { cls: 'rc-grid', style: 'margin-top:8px' });
    function btn(t, mode, cls) { bar.appendChild(el('button', { cls: 'btn' + (cls ? ' ' + cls : ''), type: 'button', text: t, disabled: pend && mode !== 'log', on: { click: function () { J.mode = J.mode === mode ? null : mode; if (!J.mode) { delete J.drafts[j.id]; delete J.drafts['void:' + j.id]; } O.formOpen = !!J.mode && J.mode !== 'log'; if (J.mode === 'log') loadLog(j.id); else RENDER.jobs(); } } })); }
    if (!j.void) {
      btn('✏️ แก้งาน', 'edit');
      if (own && j.status === 'done') btn('💰 ' + (j.priced ? 'แก้ราคา' : 'ใส่ราคา'), 'price');
      if (own || !j.priced) btn('🗑️ ยกเลิกงาน', 'void', 'ghost');
    }
    btn('🕘 ประวัติ', 'log', 'ghost');
    c.appendChild(bar);
    if (pend) c.appendChild(el('p', { cls: 'rc-muted', text: 'มีรายการของงานนี้รอส่งอยู่ — รอระบบยืนยันก่อนแก้ต่อ' }));
    if (own && !j.void && j.priced && !auto && !pend) c.appendChild(twoTap('คืนให้ระบบคิดราคาเอง (ลบราคาเจ้าของ)', 'กดอีกครั้งเพื่อยืนยัน (งานกลับไปรอราคา/ราคาอัตโนมัติ)', function () {
      if (busyJob(j.id)) return O.toast('มีรายการของงานนี้รอส่งอยู่');
      try { RC.send('job-unprice', { job_id: j.id }, 'คืนราคาให้ระบบ ' + K.empName(j.emp_id)); O.toast('เข้าคิวแล้ว'); } catch (e) { O.toast(e.message); } RENDER.jobs();
    }));
    if (own && j.void && !pend) c.appendChild(twoTap('↩️ คืนงานนี้ (ยกเลิกการยกเลิก)', 'กดอีกครั้งเพื่อยืนยัน · ถ้าชนสิทธิ์ 300/เหมาของใบอื่น ระบบจะปฏิเสธ', function () {
      if (busyJob(j.id)) return O.toast('มีรายการของงานนี้รอส่งอยู่');
      try { RC.send('job-unvoid', { job_id: j.id }, 'คืนงาน ' + K.empName(j.emp_id)); O.toast('เข้าคิวแล้ว'); } catch (e) { O.toast(e.message); } RENDER.jobs();
    }));
    if (!pend && J.mode === 'edit' && !j.void) c.appendChild(editForm(j));
    if (!pend && J.mode === 'price' && own && !j.void) c.appendChild(K.priceForm(j));
    if (!pend && J.mode === 'void' && !j.void) c.appendChild(reasonForm(j));
    if (J.mode === 'log') c.appendChild(logBox(j.id));
    return c;
  }
  RENDER.jobs = function () {
    var v = O.hosts.jobs; if (!v) return;
    if (!J.ym) { J.ym = K.bkkToday().slice(0, 7); jListen(); }
    v.textContent = '';
    var t = K.bkkToday(), ms = el('select', { cls: 'rc-sel' });
    for (var i = 0; i < 13; i++) { var dd = new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 1 - i, 1)).toISOString().slice(0, 7); ms.appendChild(el('option', { value: dd, text: dd })); }
    ms.value = J.ym; ms.addEventListener('change', function () { J.ym = ms.value; dropDrafts(J.open); J.open = null; J.mode = null; jListen(); RENDER.jobs(); });
    var es = el('select', { cls: 'rc-sel' }); es.appendChild(el('option', { value: '', text: 'ทุกคน' })); O.emps.forEach(function (e) { es.appendChild(el('option', { value: e.id, text: e.nickname || e.name })); }); es.value = J.emp; es.addEventListener('change', function () { J.emp = es.value; RENDER.jobs(); });
    var ss = el('select', { cls: 'rc-sel' }); [['', 'ทุกสถานะ'], ['wait', 'รอใส่ราคา'], ['priced', 'มีราคาแล้ว'], ['active', 'กำลังวิ่ง'], ['void', 'ยกเลิกแล้ว']].forEach(function (x) { ss.appendChild(el('option', { value: x[0], text: x[1] })); }); ss.value = J.st; ss.addEventListener('change', function () { J.st = ss.value; RENDER.jobs(); });
    var qi = el('input', { type: 'search', cls: 'rc-in', placeholder: 'ค้น: สินค้า ปลายทาง บิล ทะเบียน', maxlength: '60' }); qi.value = J.q; qi.addEventListener('change', function () { J.q = qi.value; RENDER.jobs(); });
    v.appendChild(el('div', { cls: 'card pad' }, [el('div', { cls: 'rc-grid' }, [ms, es, ss, qi])]));
    if (J.list === null) { v.appendChild(el('p', { cls: 'hint', text: 'กำลังโหลด…' })); return; }
    var L = jFilter(), sum = 0; L.forEach(function (j) { if (!j.void && j.priced) sum += Math.round(Number(j.total_u || 0) / 1000); });
    v.appendChild(el('p', { cls: 'hint', text: L.length + ' งาน · รวมที่มีราคา ' + K.baht(sum) + ' บาท' }));
    L.slice(0, 200).forEach(function (j) { v.appendChild(jobsCard(j)); });
    if (L.length > 200) v.appendChild(el('p', { cls: 'rc-muted', text: 'แสดง 200 รายการแรก — กรองเพิ่มเพื่อดูที่เหลือ' }));
  };
  // คิวเปลี่ยน: วาดใหม่ถ้าไม่ได้กรอกอยู่ · กำลังกรอกแต่มีรายการของงานนั้นเข้าคิว = วาดเพื่อล็อกฟอร์ม (ร่างเก็บไว้)
  var lastBusy = false;
  RC.on('queue', function () {
    if (!O.hosts.jobs || !J.list) return;
    var b = !!(J.open && busyJob(J.open)), changed = b !== lastBusy; lastBusy = b;
    if (!J.mode || changed) RENDER.jobs();
  });
  window.RCOwnerJobs = { reset: function () { lastBusy = false; if (J.unsub) J.unsub(); J.unsub = null; J.ym = null; J.list = null; J.open = null; J.mode = null; J.drafts = {}; J.logs = {}; } };
})();
