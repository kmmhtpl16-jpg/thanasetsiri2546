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
  var FIELD_TH = { material: 'สินค้า', dest: 'ปลายทาง', label: 'ชื่องาน', note: 'หมายเหตุ', bill_no: 'เลขบิล', truck_id: 'รถ', km_t: 'กม.×10', job_type: 'ประเภท', job_date: 'วันที่', nights: 'คืน', hold_sleep: 'คนขับตอบว่า', hold_ok: 'ยืนยันค้างคืน', hold_ok_at: 'เวลาที่ยืนยัน', hold_ok_by: 'คนยืนยัน', hold_lat: 'พิกัดตอนกดรอลง (lat)', hold_lng: 'พิกัดตอนกดรอลง (lng)', price_st: 'ราคา(สตางค์)', priced: 'มีราคา', void: 'ยกเลิก', status: 'สถานะ', pay_mode: 'วิธีคิด', days: 'วัน', stops_pay_st: 'ค่าจุดแวะ', wait_pay_st: 'ค่ารอ', photos_start: 'รูปเริ่ม', photos_end: 'รูปปิด', total_u: 'ยอดรวม', rate_snap: 'ที่มาราคา' };
  var ACT_TH = { add: 'สร้าง', edit: 'แก้', del: 'ยกเลิก', restore: 'คืน', hold: 'รอลงตอนเช้า', unhold: 'ย้อนกลับ ไม่รอลง', reopen: 'ย้อนกลับ ยังไม่ได้ลง', night_yes: 'ยืนยัน นับค้างคืน', night_no: 'ไม่นับค้างคืน' };
  function valTxt(v) { if (v === null || v === undefined) return '–'; if (typeof v === 'object') { try { return JSON.stringify(v).slice(0, 60); } catch (e) { return '…'; } } return String(v).slice(0, 60); }
  function loadLog(id) {
    J.logs[id] = null; redraw();
    RC.db().collection('rc_edit_log').where('row_id', '==', id).get().then(function (s) {
      J.logs[id] = s.docs.map(function (d) { return d.data(); }).sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); }); redraw();
    }, function () { J.logs[id] = []; O.toast('อ่านประวัติไม่ได้'); redraw(); });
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
  function openId() { return J.open ? J.open.slice(J.open.indexOf(':') + 1) : null; }   // J.open = 'แท็บ:job_id'
  function dropDrafts(id) { if (!id) return; delete J.drafts[id]; delete J.drafts['void:' + id]; Object.keys(J.drafts).forEach(function (k) { if (k.indexOf('stop:' + id + ':') === 0) { (J.drafts[k].add || []).forEach(function (x) { RC.dropPhoto(x.id); }); delete J.drafts[k]; } }); J.stopEdit = null; }   // ร่างจุดแวะ + รูปที่ยังไม่ส่ง ทิ้งด้วย
  function liveJob(id) { var f = function (x) { return x.id === id; }; return (J.list || []).find(f) || (O.waiting || []).find(f) || (O.today || []).find(f) || null; }   // การ์ดอยู่ได้ 3 แท็บ
  function busyJob(id) { return RC.pending().some(function (p) { return p.body && (p.body.job_id === id || (p.body.stop_id && STOP_JOB[p.body.stop_id] === id)); }); }   // รวมคำสั่งจุดแวะของงานนี้ (stop-edit/void ส่งแค่ stop_id)   // มีคำสั่งใดของงานนี้ค้างในคิว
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
      if (clash.length) { delete J.drafts[j.id]; redraw(); return O.toast('มีคนแก้งานนี้ระหว่างที่คุณกรอก (' + clash.join(', ') + ') — โหลดค่าล่าสุดแล้ว กรอกใหม่อีกครั้ง'); }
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
      delete J.drafts[j.id]; J.mode = null; O.formOpen = false; O.toast('เข้าคิวบันทึกแล้ว — รอระบบยืนยัน'); redraw();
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
      J.mode = null; O.formOpen = false; O.toast('เข้าคิวยกเลิกแล้ว'); redraw();
    } } })]);
  }
  function twoTap(label, armLabel, fn) {
    return el('button', { cls: 'btn block', type: 'button', style: 'margin-top:6px', text: label, on: { click: function (ev) {
      var b = ev.currentTarget; if (!b.dataset.arm) { b.dataset.arm = '1'; b.textContent = armLabel; setTimeout(function () { delete b.dataset.arm; b.textContent = label; }, 5000); return; }
      delete b.dataset.arm; fn();
    } } });
  }
  // ================= การ์ดงานแบบแอปเดิม (คุณหลิง 9 ธ.ค. 69 "ฉันต้องการหน้าจอแบบเดิม!") =================
  // ใช้ร่วม 3 แท็บ (รอใส่ราคา / วันนี้ / งานทั้งหมด) · ซ้าย = รูปย่อ (กด = ดูรูปทั้งหมด) · กลาง = ชื่องานแบบเดิม + ป้าย + วันเวลา + ระยะ + เส้นทาง
  // ขวา = ยอดเงิน + ปุ่ม ใส่/แก้ราคา · แก้ไข (รวมจุดแวะ) · แก้พิกัด · ประวัติ · ยกเลิก · ใต้การ์ด = รูปตอนเริ่ม | ตอนปิด คู่กันแนวนอน
  var TH_MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function whenText(j) {   // "9 ธ.ค. 2569 · 11:53 น." — เวลาปิดงาน (งานที่ยังวิ่ง = เวลาเริ่ม)
    var p = String(j.job_date || '').split('-'), t = '', iso = j.end_at || j.created_at;
    if (iso) { var d = new Date(Date.parse(iso) + 7 * 3600e3); if (!isNaN(d.getTime())) t = ' · ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) + ' น.'; }
    return p.length === 3 ? Number(p[2]) + ' ' + TH_MON[Number(p[1]) - 1] + ' ' + (Number(p[0]) + 543) + t : '';
  }
  function destName(j) { return K.placeName(K.ptOf(j, 'end')) || j.dest || ''; }
  function jobTitle(j) {   // แบบแอปเดิม: มีชื่องาน = ชื่องาน · ไม่มี = ประเภท + สินค้า → ชื่อสถานที่ปลายทาง (จากสมุดสถานที่)
    if (j.label) return j.label;
    var t = [j.job_type, j.material].filter(Boolean).join(' '), d = destName(j);
    return (t || 'งาน') + (d ? ' → ' + d : '');
  }
  function routeUrl(j, stops) {
    var pts = [K.ptOf(j, 'start')].concat((stops || []).filter(function (s) { return !s.void && typeof s.lat === 'number' && typeof s.lng === 'number'; }).sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); }).map(function (s) { return { lat: s.lat, lng: s.lng }; }), [K.ptOf(j, 'end')]).filter(Boolean);
    var f = function (p) { return p.lat.toFixed(6) + ',' + p.lng.toFixed(6); };
    if (pts.length < 2) return pts.length ? { u: K.mapsUrl(pts[0]), t: K.ptOf(j, 'end') ? '📍 ปลายทาง' : K.ptOf(j, 'start') ? '📍 ต้นทาง' : '📍 จุดแวะ' } : null;
    return { u: 'https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=' + f(pts[0]) + '&destination=' + f(pts[pts.length - 1]) + (pts.length > 2 ? '&waypoints=' + pts.slice(1, -1).map(f).join('%7C') : ''), t: '🗺️ เส้นทาง' };
  }
  function redraw() { K.rerender(); }
  function thumbOf(j) {   // รูปย่อสี่เหลี่ยมซ้ายมือ · กด = กล่องดูรูปทุกรูปของงาน (เริ่ม + ปิด)
    var pics = (j.photos_start || []).concat(j.photos_end || []);
    if (!pics.length) return el('div', { cls: 'thumb none', text: 'ไม่มีรูป' });
    var items = pics.map(function (p) { return { p: p, u: null }; }), im = el('img', { cls: 'thumb', alt: 'รูปงาน', title: 'ดูรูปทั้งหมด ' + pics.length + ' รูป' });
    var rot = function (d) { im.style.transform = d ? 'rotate(' + d + 'deg)' : ''; };
    if (typeof K.degOf === 'function') K.degOf(pics[0]).then(rot);
    items.forEach(function (it, i) { RC.photoUrl(it.p).then(function (u) { it.u = u; if (i === 0) im.src = u; }, function () {}); });
    im.addEventListener('click', function () { if (!items.some(function (x) { return x.u; })) return O.toast('รูปยังโหลดไม่เสร็จ'); K.lightbox(items, Math.max(0, items.findIndex(function (x) { return x.u; }))); });
    return im;
  }
  function pairPhotos(j) {   // รูปตอนเริ่ม | ตอนปิด คู่กันแนวนอน พอดีจอ (คุณหลิง 9 ธ.ค. 69)
    var grp = [];
    function col(t, list) { return el('div', { cls: 'rc-pcol' }, [el('div', { cls: 'hint', text: t + ((list || []).length > 1 ? ' (' + list.length + ' รูป)' : '') }), (list || []).length ? K.photoStrip(list, grp) : el('div', { cls: 'rc-pnone', text: 'ไม่มีรูป' })]); }
    return el('div', { cls: 'rc-pair' }, [col('📷 ตอนเริ่ม', j.photos_start), col('📷 ตอนปิด', j.photos_end)]);
  }

  // ---------- จุดแวะ (เจ้าของ/แอดมิน เพิ่ม/แก้/ยกเลิก + พิกัด + รูป · คำสั่ง stop-add / stop-edit / stop-void) ----------
  var STOPS = {}, STOP_ERR = {};   // job_id → null (กำลังโหลด) | [จุดแวะ] · STOP_ERR = โหลดไม่ได้ (เปิด 'แก้ไข' = ลองใหม่)
  var STOP_GEN = {}, STOP_JOB = {};   // stop_id → job_id (ไม่ล้างระหว่างโหลดใหม่ — busyJob ต้องรู้ว่าคำสั่ง stop-edit/void ที่ค้างเป็นของงานไหน)
  function loadStops(id) {
    var g = STOP_GEN[id] = (STOP_GEN[id] || 0) + 1;   // คำขอเก่าที่ตอบทีหลังไม่ทับผลใหม่
    STOPS[id] = null; delete STOP_ERR[id];
    RC.db().collection('rc_job_stops').where('job_id', '==', id).get().then(function (s) {
      if (STOP_GEN[id] !== g) return;
      STOPS[id] = s.docs.map(function (d) { var o = d.data(); o.id = d.id; STOP_JOB[o.id] = id; return o; }).sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); }); redraw();
    }, function () { if (STOP_GEN[id] !== g) return; STOPS[id] = []; STOP_ERR[id] = true; O.toast('อ่านจุดแวะไม่ได้'); redraw(); });
  }
  function stopForm(j, s0) {   // s0 = จุดเดิม (แก้) · ไม่มี = เพิ่มใหม่
    K.loadPlaces();
    var key = 'stop:' + j.id + ':' + (s0 ? s0.id : 'new');
    var d = J.drafts[key] || (J.drafts[key] = { material: s0 ? s0.material || '' : '', note: s0 ? s0.note || '' : '', pick: '', ll: '', keep: s0 ? (s0.photos || []).slice() : [], add: [], pay: '', adding: 0 });
    var c = el('div', { cls: 'card pad stack', style: 'margin-top:8px' }, [el('b', { text: s0 ? 'แก้จุดแวะที่ ' + (s0.seq || '') : '+ เพิ่มจุดแวะ' })]);
    function lab(t, x) { return el('label', { cls: 'rc-field' }, [el('span', { cls: 'hint', text: t }), x]); }
    function txt(k, t, max) { var i = el('input', { type: 'text', cls: 'rc-in', maxlength: String(max) }); i.value = d[k]; i.addEventListener('input', function () { d[k] = i.value; }); return lab(t, i); }
    c.appendChild(txt('material', 'สินค้า', 100)); c.appendChild(txt('note', 'หมายเหตุ / ชื่อร้าน', 500));
    var ps = el('select', { cls: 'rc-sel' }); ps.appendChild(el('option', { value: '', text: s0 ? '— พิกัดเดิม (ไม่แก้) —' : '— ยังไม่ใส่พิกัด —' })); ps.appendChild(el('option', { value: 'll', text: '✍️ วางพิกัดเอง (จาก Google Maps)' }));
    if (K.GEO.places && K.GEO.places.length) { var g = el('optgroup', { label: 'สถานที่ในสมุด' }); K.GEO.places.forEach(function (p, i) { g.appendChild(el('option', { value: String(i), text: p.name })); }); ps.appendChild(g); }
    ps.value = d.pick;
    var li = el('input', { type: 'text', cls: 'rc-in', maxlength: '600', placeholder: '17.7659, 102.1627 หรือลิงก์ Google Maps ตัวยาว', autocomplete: 'off' }); li.value = d.ll;
    var llBox = lab('วางพิกัด', li); llBox.style.display = d.pick === 'll' ? '' : 'none';
    var info = el('div', { cls: 'hint' });
    function chosen() { if (d.pick === 'll') return K.parseLL(d.ll); var p = K.GEO.places && K.GEO.places[Number(d.pick)]; return d.pick !== '' && p ? { lat: p.lat, lng: p.lng } : null; }
    function calc() { llBox.style.display = d.pick === 'll' ? '' : 'none'; var p = chosen(); info.textContent = d.pick === '' ? (s0 && typeof s0.lat === 'number' ? 'พิกัดตอนนี้: ' + (K.placeName({ lat: s0.lat, lng: s0.lng }) || s0.lat.toFixed(4) + ', ' + s0.lng.toFixed(4)) : '') : p ? 'จุดที่เลือก: ' + (K.placeName(p) || p.lat.toFixed(4) + ', ' + p.lng.toFixed(4)) : 'วางพิกัดให้ครบ เช่น 17.7659, 102.1627'; }
    ps.addEventListener('change', function () { d.pick = ps.value; calc(); }); li.addEventListener('input', function () { d.ll = li.value; calc(); });
    c.appendChild(lab('พิกัดจุดแวะ', ps)); c.appendChild(llBox); c.appendChild(info); calc();
    // รูป: รูปเดิม (กด × เอาออก) + รูปใหม่ (ถ่าย/เลือก)
    var list = el('div', { cls: 'rc-thumbs' });
    function paint() {
      list.textContent = '';
      d.keep.forEach(function (p, i) { var im = el('img', { alt: 'รูปเดิม' }); RC.photoUrl(p).then(function (u) { im.src = u; }, function () {}); list.appendChild(el('div', { cls: 'rc-thumb' }, [im, el('button', { cls: 'rc-x', type: 'button', 'aria-label': 'เอารูปออก', text: '×', on: { click: function () { d.keep.splice(i, 1); paint(); } } })])); });
      d.add.forEach(function (x, i) { list.appendChild(el('div', { cls: 'rc-thumb' }, [el('img', { src: x.url, alt: 'รูปใหม่' }), el('button', { cls: 'rc-x', type: 'button', 'aria-label': 'ลบรูป', text: '×', on: { click: function () { RC.dropPhoto(x.id); d.add.splice(i, 1); paint(); } } })])); });
    }
    var inp = el('input', { type: 'file', accept: 'image/*', multiple: 'multiple', cls: 'hidden' });
    inp.addEventListener('change', function () {
      var files = Array.prototype.slice.call(inp.files || []); inp.value = ''; d.adding++;
      files.reduce(function (p, f) { return p.then(function () { if (d.keep.length + d.add.length >= 12) return; return RC.addPhoto(f).then(function (x) { if (J.drafts[key] !== d) { RC.dropPhoto(x.id); return; } d.add.push(x); paint(); }, function (e) { O.toast(e.message || 'เพิ่มรูปไม่ได้'); }); }); }, Promise.resolve())
        .then(function () { d.adding--; });
    });
    c.appendChild(el('div', { cls: 'hint', text: 'รูปจุดแวะ (บิลรับ/ส่งสินค้า)' })); c.appendChild(list); paint();
    c.appendChild(el('button', { cls: 'btn block', type: 'button', text: '📷 ถ่ายรูป / เลือกรูป', on: { click: function () { inp.click(); } } })); c.appendChild(inp);
    if (K.isOwner()) c.appendChild(txt('pay', s0 ? 'ค่าจุดแวะ (บาท · ว่าง = เท่าเดิม ' + K.baht(s0.pay_st) + ')' : 'ค่าจุดแวะ (บาท · ว่าง = ค่าตั้งต้น)', 10));
    c.appendChild(el('button', { cls: 'btn big block primary', type: 'button', text: s0 ? '✓ บันทึกจุดแวะ' : '✓ เพิ่มจุดแวะ', on: { click: function () {
      if (d.adding) return O.toast('รอเก็บรูปให้เสร็จก่อน');
      if (busyJob(j.id)) return O.toast('มีรายการของงานนี้รอส่งอยู่ — รอระบบยืนยันก่อน');
      var b = s0 ? { stop_id: s0.id } : { job_id: j.id }, p = chosen();
      if (d.pick !== '' && !p) return O.toast('พิกัดยังไม่ถูกต้อง');
      if (p) { b.lat = p.lat; b.lng = p.lng; }
      var mat = d.material.trim(), note = d.note.trim();
      if (s0 ? mat !== (s0.material || '') : mat) b.material = mat || null;   // เพิ่มใหม่: ส่งเฉพาะช่องที่กรอก · แก้: ส่งเฉพาะที่เปลี่ยน (ลบข้อความ = null)
      if (s0 ? note !== (s0.note || '') : note) b.note = note || null;
      var ph = d.keep.concat(d.add.map(function (x) { return x.ref; }));
      if (!s0 ? ph.length : (d.add.length || d.keep.length !== (s0.photos || []).length)) b.photos = ph;
      if (s0 && b.photos) b.photos_was = { photos: (s0.photos || []).slice() };   // รูปเดิมที่หน้าจอเห็น (ตัวกลางเทียบ กันทับรูปที่คนขับเพิ่งเปลี่ยน)
      if (d.pay !== '') { if (!/^\d+(\.\d{1,2})?$/.test(d.pay) || parseFloat(d.pay) > 100000) return O.toast('ค่าจุดแวะผิดรูป'); b.pay_st = Math.round(parseFloat(d.pay) * 100); }
      if (s0 && Object.keys(b).length === 1) return O.toast('ยังไม่ได้แก้อะไร');
      var o; try { o = RC.send(s0 ? 'stop-edit' : 'stop-add', b, (s0 ? 'แก้จุดแวะ ' : 'เพิ่มจุดแวะ ') + K.empName(j.emp_id) + ' ' + K.thDate(j.job_date)); } catch (e) { return O.toast(e.message); }
      delete J.drafts[key]; J.stopEdit = null; O.toast('เข้าคิวแล้ว — รอระบบยืนยัน');
      o.done.then(function () { O.toast(s0 ? 'แก้จุดแวะแล้ว' : 'เพิ่มจุดแวะแล้ว'); loadStops(j.id); }, function () { loadStops(j.id); });
      redraw();
    } } }));
    c.appendChild(el('button', { cls: 'btn block ghost', type: 'button', text: 'ยกเลิก', on: { click: function () { d.add.forEach(function (x) { RC.dropPhoto(x.id); }); delete J.drafts[key]; J.stopEdit = null; redraw(); } } }));
    return c;
  }
  function stopsBox(j) {
    var c = el('div', { cls: 'card pad', style: 'margin-top:10px' }, [el('b', { text: '🛑 จุดแวะ' })]);
    if (STOPS[j.id] === undefined) loadStops(j.id);
    var L = STOPS[j.id];
    if (L === null || L === undefined) { c.appendChild(el('p', { cls: 'rc-muted', text: 'กำลังโหลด…' })); return c; }
    var live = L.filter(function (s) { return !s.void; });
    if (!live.length) c.appendChild(el('p', { cls: 'rc-muted', text: 'ยังไม่มีจุดแวะ' }));
    live.forEach(function (s) {
      var p = typeof s.lat === 'number' && typeof s.lng === 'number' ? { lat: s.lat, lng: s.lng } : null;
      var r = el('div', { style: 'padding:8px 0; border-top:1px solid var(--line)' }, [
        el('div', {}, [el('b', { text: 'จุดที่ ' + (s.seq || '') + ' ' }), document.createTextNode([s.material, s.note].filter(Boolean).join(' · ') || '(ไม่มีรายละเอียด)')]),
        el('div', { cls: 'meta' }, [p ? el('a', { cls: 'geo', href: K.mapsUrl(p), target: '_blank', rel: 'noopener', text: '📍 ' + (K.placeName(p) || p.lat.toFixed(4) + ', ' + p.lng.toFixed(4)) }) : el('span', { text: 'ไม่มีพิกัด' }), el('span', { text: 'ค่าจุดแวะ ' + K.baht(s.pay_st) + ' บาท' })])]);
      if ((s.photos || []).length) r.appendChild(K.photoStrip(s.photos));
      var ed = J.stopEdit === s.id;
      r.appendChild(el('div', { cls: 'fbar' }, [
        el('button', { cls: 'btn sm ghost', type: 'button', text: ed ? 'ปิด' : '✏️ แก้จุดนี้', on: { click: function () { J.stopEdit = ed ? null : s.id; redraw(); } } }),
        el('button', { cls: 'btn sm ghost', type: 'button', style: 'color:var(--accent)', text: '🗑️ ยกเลิกจุดนี้', on: { click: function (ev) {
          var b = ev.currentTarget; if (!b.dataset.arm) { b.dataset.arm = '1'; b.textContent = 'กดอีกครั้งเพื่อยกเลิกจุดนี้'; setTimeout(function () { delete b.dataset.arm; b.textContent = '🗑️ ยกเลิกจุดนี้'; }, 5000); return; }
          if (busyJob(j.id)) return O.toast('มีรายการของงานนี้รอส่งอยู่');
          var o; try { o = RC.send('stop-void', { stop_id: s.id, reason: 'เจ้าของ/แอดมินยกเลิกจุดแวะ' }, 'ยกเลิกจุดแวะ ' + K.empName(j.emp_id)); } catch (e) { return O.toast(e.message); }
          O.toast('เข้าคิวแล้ว'); o.done.then(function () { loadStops(j.id); }, function () { loadStops(j.id); }); redraw();
        } } })]));
      if (ed) r.appendChild(stopForm(j, s));
      c.appendChild(r);
    });
    if (J.stopEdit === 'new') c.appendChild(stopForm(j, null));
    else c.appendChild(el('button', { cls: 'btn block', type: 'button', style: 'margin-top:8px', text: '+ เพิ่มจุดแวะ', on: { click: function () { J.stopEdit = 'new'; redraw(); } } }));
    return c;
  }

  function row(j, tab) {
    var key = tab + ':' + j.id, open = J.open === key, mode = open ? J.mode : null;
    var pend = busyJob(j.id), own = K.isOwner(), auto = !j.rate_snap || ['ทั่วไป', 'เหมา50', 'รถบริษัท'].indexOf(j.rate_snap.source) >= 0;
    var r = el('div', { cls: 'job', style: j.void ? 'opacity:.6' : '' });
    r.appendChild(thumbOf(j));
    if (j.stops_pay_st > 0 && STOPS[j.id] === undefined) loadStops(j.id);   // มีจุดแวะ = โหลดมาให้ลิงก์เส้นทางผ่านจุดแวะครบ
    var rt = STOPS[j.id] === null ? null : routeUrl(j, STOPS[j.id]);   // กำลังโหลดจุดแวะ = ยังไม่โชว์ลิงก์ (กันเส้นทางข้ามจุดแวะ)
    if (rt && STOP_ERR[j.id]) rt.t += ' (ไม่รวมจุดแวะ)';
    var meta = el('div', { cls: 'meta' }, [
      el('span', { cls: 'pill t2', text: j.job_type || 'งาน' }),
      j.label && j.material ? el('span', { text: j.material }) : null,
      j.label && destName(j) ? el('span', { text: '→ ' + destName(j) }) : null,
      j.bill_no ? el('span', { text: 'บิล ' + j.bill_no }) : null,
      K.plate(j.truck_id) ? el('span', { cls: 'num', text: K.plate(j.truck_id) }) : null,
      el('span', { text: K.empName(j.emp_id) }),
      j.nights ? el('span', { text: '🌙 ค้าง ' + j.nights + ' คืน' }) : null,
      j.stops_pay_st ? el('span', { cls: 'pill t3', text: '🛑 ค่าจุดแวะ ' + K.baht(j.stops_pay_st) }) : null,
      j.status === 'active' ? el('span', { cls: 'pill t3', text: '● กำลังทำงาน' }) : null,
      j.void ? el('span', { cls: 'pill t4', text: 'ยกเลิก: ' + (j.void.reason || '') }) : null]);
    // วันเวลา + ระยะ ตัวใหญ่ชัด (คุณหลิง 9 ธ.ค. 69 ข้อ 4)
    var when = el('div', { cls: 'rc-when' }, [el('span', { text: '🗓️ ' + whenText(j) }), K.kmText(j) ? el('span', { text: '🛣️ ' + K.kmText(j) }) : null, rt ? el('a', { cls: 'geo', href: rt.u, target: '_blank', rel: 'noopener', text: rt.t }) : null]);
    r.appendChild(el('div', { cls: 'body' }, [el('div', { cls: 'jt', text: jobTitle(j) }), j.note ? el('div', { cls: 'jnote', text: j.note }) : null, meta, when, pend ? el('div', { cls: 'rc-muted', text: '⏳ มีรายการของงานนี้รอระบบยืนยัน' }) : null]));
    var side = el('div', { cls: 'rc-side' });
    side.appendChild(el('div', { cls: 'amt' + (!j.void && !j.priced && j.status === 'done' ? ' wait' : ''), text: j.void ? 'ยกเลิก' : j.status === 'active' ? '—' : j.priced ? K.baht(Math.round(Number(j.total_u || 0) / 1000)) : 'รอใส่ราคา' }));
    function sb(t, m, extra) { side.appendChild(el('button', { cls: 'btn sm ' + (mode === m ? 'primary' : 'ghost'), type: 'button', style: extra || '', disabled: pend && m !== 'log', text: mode === m ? 'ปิด' : t, on: { click: function () {
      var was = mode === m; if (J.open) dropDrafts(openId()); J.open = was ? null : key; J.mode = was ? null : m; J.stopEdit = null; O.formOpen = !was && m !== 'log'; if (!was && m === 'log') loadLog(j.id); if (!was && m === 'edit') loadStops(j.id); redraw();
    } } })); }
    if (!j.void) {
      if (own && j.status === 'done' && tab !== 'wait') sb('💰 ' + (j.priced ? 'แก้ราคา' : 'ใส่ราคา'), 'price');
      sb('✏️ แก้ไข', 'edit');
      if (own && j.status === 'done') sb('📍 แก้พิกัด', 'geo');
    }
    sb('🕘 ประวัติ', 'log');
    if (!j.void && (own || !j.priced)) sb('🗑️ ยกเลิก', 'void', 'color:var(--accent)');
    if (j.void && own) sb('↩️ คืนงาน', 'unvoid');
    r.appendChild(side);
    // แผงใต้การ์ด (เต็มความกว้าง)
    var pan = el('div', { cls: 'rc-jpan' });
    if (tab === 'wait' || mode === 'price' || mode === 'edit') pan.appendChild(pairPhotos(j));
    if (!pend && !j.void && own && j.status === 'done' && (tab === 'wait' || mode === 'price')) pan.appendChild(K.priceForm(j));
    if (!pend && !j.void && mode === 'edit') {
      pan.appendChild(editForm(j)); pan.appendChild(stopsBox(j));
      if (own && j.priced && !auto) pan.appendChild(twoTap('คืนให้ระบบคิดราคาเอง (ลบราคาเจ้าของ)', 'กดอีกครั้งเพื่อยืนยัน (งานกลับไปรอราคา/ราคาอัตโนมัติ)', function () {
        if (busyJob(j.id)) return O.toast('มีรายการของงานนี้รอส่งอยู่');
        try { RC.send('job-unprice', { job_id: j.id }, 'คืนราคาให้ระบบ ' + K.empName(j.emp_id)); O.toast('เข้าคิวแล้ว'); } catch (e) { O.toast(e.message); } redraw();
      }));
    }
    if (!pend && !j.void && mode === 'geo') pan.appendChild(K.geoPanel(j));
    if (!pend && !j.void && mode === 'void') pan.appendChild(reasonForm(j));
    if (mode === 'log') pan.appendChild(logBox(j.id));
    if (own && j.void && !pend && mode === 'unvoid') pan.appendChild(twoTap('↩️ คืนงานนี้ (ยกเลิกการยกเลิก)', 'กดอีกครั้งเพื่อยืนยัน · ถ้าชนสิทธิ์ 300/เหมาของใบอื่น ระบบจะปฏิเสธ', function () {
      if (busyJob(j.id)) return O.toast('มีรายการของงานนี้รอส่งอยู่');
      try { RC.send('job-unvoid', { job_id: j.id }, 'คืนงาน ' + K.empName(j.emp_id)); O.toast('เข้าคิวแล้ว'); } catch (e) { O.toast(e.message); } redraw();
    }));
    if (pan.childNodes.length) r.appendChild(pan);
    return r;
  }
  RENDER.jobs = function () {
    var v = O.hosts.jobs; if (!v) return;
    if (!J.ym) { J.ym = K.bkkToday().slice(0, 7); jListen(); }
    v.textContent = '';
    var t = K.bkkToday(), ms = el('select', { cls: 'rc-sel' });
    for (var i = 0; i < 13; i++) { var dd = new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 1 - i, 1)).toISOString().slice(0, 7); ms.appendChild(el('option', { value: dd, text: dd })); }
    ms.value = J.ym; ms.addEventListener('change', function () { J.ym = ms.value; dropDrafts(openId()); J.open = null; J.mode = null; jListen(); RENDER.jobs(); });
    var es = el('select', { cls: 'rc-sel' }); es.appendChild(el('option', { value: '', text: 'ทุกคน' })); O.emps.forEach(function (e) { es.appendChild(el('option', { value: e.id, text: e.nickname || e.name })); }); es.value = J.emp; es.addEventListener('change', function () { J.emp = es.value; RENDER.jobs(); });
    var ss = el('select', { cls: 'rc-sel' }); [['', 'ทุกสถานะ'], ['wait', 'รอใส่ราคา'], ['priced', 'มีราคาแล้ว'], ['active', 'กำลังวิ่ง'], ['void', 'ยกเลิกแล้ว']].forEach(function (x) { ss.appendChild(el('option', { value: x[0], text: x[1] })); }); ss.value = J.st; ss.addEventListener('change', function () { J.st = ss.value; RENDER.jobs(); });
    var qi = el('input', { type: 'search', cls: 'rc-in', placeholder: 'ค้น: สินค้า ปลายทาง บิล ทะเบียน', maxlength: '60' }); qi.value = J.q; qi.addEventListener('change', function () { J.q = qi.value; RENDER.jobs(); });
    v.appendChild(el('div', { cls: 'card pad' }, [el('div', { cls: 'rc-grid' }, [ms, es, ss, qi])]));
    if (J.list === null) { v.appendChild(el('p', { cls: 'hint', text: 'กำลังโหลด…' })); return; }
    var L = jFilter(), sum = 0; L.forEach(function (j) { if (!j.void && j.priced) sum += Math.round(Number(j.total_u || 0) / 1000); });
    v.appendChild(el('p', { cls: 'hint', text: L.length + ' งาน · รวมที่มีราคา ' + K.baht(sum) + ' บาท' }));
    var box = el('div', { cls: 'card' }); L.slice(0, 200).forEach(function (j) { box.appendChild(row(j, 'jobs')); }); if (L.length) v.appendChild(box);
    if (L.length > 200) v.appendChild(el('p', { cls: 'rc-muted', text: 'แสดง 200 รายการแรก — กรองเพิ่มเพื่อดูที่เหลือ' }));
  };
  // คิวเปลี่ยน: วาดใหม่ถ้าไม่ได้กรอกอยู่ · กำลังกรอกแต่มีรายการของงานนั้นเข้าคิว = วาดเพื่อล็อกฟอร์ม (ร่างเก็บไว้)
  var lastBusy = false;
  RC.on('queue', function () {
    if (!O.hosts.jobs) return;   // การ์ดอยู่ 3 แท็บ (รอใส่ราคา/วันนี้/งานทั้งหมด) → วาดทุกแท็บ ให้ป้าย "รอระบบยืนยัน" ตรง
    var b = !!(J.open && busyJob(openId())), changed = b !== lastBusy; lastBusy = b;
    if ((!J.mode && !O.formOpen) || changed) redraw();
  });
  window.RCOwnerJobs = { row: row, closed: function (id) { if (J.open && J.open.slice(J.open.indexOf(':') + 1) === id) { J.open = null; J.mode = null; } },
    reset: function () { STOPS = {}; STOP_ERR = {}; J.stopEdit = null; lastBusy = false; if (J.unsub) J.unsub(); J.unsub = null; J.ym = null; J.list = null; J.open = null; J.mode = null; J.drafts = {}; J.logs = {}; } };
})();
