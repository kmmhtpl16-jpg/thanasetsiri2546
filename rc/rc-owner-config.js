/* rc-owner-config.js — ตั้งค่าเพิ่มเติม + สมุดราคางาน (ขั้น B4d · 26 พ.ย. 69)
   ตั้งค่า (ต่อท้ายแท็บตั้งค่า): ค่าตั้งระบบ (settings-set · คีย์เงิน = เจ้าของ) · รถ (truck-set · ธงรถบริษัท = เจ้าของ) · สินค้า (materials-set)
     · วันหยุดร้าน (calendar-mark · เจ้าของ) · วันลา (absence-set · เจ้าของ)
   สมุดราคางาน (แท็บแยก · เจ้าของ): rate-set เพิ่ม/แก้/ลบ · ราคาแนะนำโชว์ในฟอร์มใส่ราคา (กดแล้วเติมให้ ไม่คิดเงินเอง)
   ทุกคำสั่งตอบทันที (RC.call) เพราะเป็นการตั้งค่าที่ต้องเห็นผลเลย · ตัวกลางตัดสินสิทธิ์ · ข้อความใส่ด้วย textContent */
(function () {
  'use strict';
  var RC = window.RC, K = window.RCOwnerKit, el = K.el, O = K.O, RENDER = K.RENDER;
  var C = { settings: null, cal: null, abs: null, rates: null, mats: null, freeze: null, unsub: [], busy: false, open: {}, rdraft: null, fzArm: false };
  function start() {
    stop(); var db = RC.db();
    var on = function (doc, key, pick) { C.unsub.push(db.collection('rc_config').doc(doc).onSnapshot(function (s) { C[key] = s.exists ? pick(s.data()) : pick({}); if (C.emb) { if (!C.busy) paintEmb(true); return; } if (!O.formOpen && !C.busy) { if (O.hosts.set) RENDER.set(); if (O.hosts.rates) RENDER.rates(); if (O.hosts.wait && RENDER.wait) RENDER.wait(); } }, function () {})); };   // รอใส่ราคา: ปุ่มราคาตามระยะต้องใช้ค่าตั้ง (โหลดทีหลังงานได้)
    on('settings', 'settings', function (d) { return d.values || {}; });
    on('freeze', 'freeze', function (d) { var f = { on: d.on === true, reason: d.reason || '', at: typeof d.at === 'string' ? d.at : '', rev: typeof d.rev === 'string' ? d.rev : '' }; if (C.fzArm && (!C.fzPlan || C.fzPlan.rev !== f.rev)) { C.fzArm = false; C.fzPlan = null; } return f; });   // สวิตช์เปลี่ยนระหว่างรอยืนยัน = ยกเลิกการยืนยัน
    if (C.emb) return;   // หน้าตั้งค่ารวมใช้แค่สองเอกสารนี้
    on('calendar', 'cal', function (d) { return { holidays: d.holidays || [], work: d.work || [] }; });
    on('absences', 'abs', function (d) { return d.items || []; });
    on('rate_book', 'rates', function (d) { return d.items || []; });
    on('materials', 'mats', function (d) { return d.items || []; });
  }
  function stop() { C.unsub.forEach(function (f) { f(); }); C.unsub = []; }
  function act(cmd, body, okMsg, after) {
    if (C.busy) return; C.busy = true;
    RC.call(cmd, body).then(function (r) { C.busy = false; if (r.ok) { O.formOpen = false; O.toast(okMsg); if (after) after(r); } else O.toast(r.error || 'ทำไม่สำเร็จ'); if (C.emb) { paintEmb(); return; } RENDER.set(); if (O.hosts.rates) RENDER.rates(); },
      function () { C.busy = false; O.toast('ไม่แน่ใจว่าสำเร็จไหม ตรวจค่าแล้วค่อยลองใหม่'); });
  }
  function section(key, title, body) {
    var open = !!C.open[key], c = el('div', { cls: 'card pad', style: 'margin-top:12px' });
    c.appendChild(el('button', { cls: 'btn block ghost', type: 'button', text: (open ? '▾ ' : '▸ ') + title, on: { click: function () { C.open[key] = !open; O.formOpen = false; RENDER.set(); } } }));
    if (open) body(c);
    return c;
  }
  // ทุกช่องในหน้าตั้งค่า: พิมพ์อยู่ = ห้ามวาดหน้าใหม่ทับ (ข้อความที่ยังไม่บันทึกไม่หาย)
  function typing(i) { i.addEventListener('input', function () { O.formOpen = true; }); return i; }
  function row(label, input, btn) { if (input && input.tagName === 'INPUT') typing(input); return el('div', { cls: 'rc-row' }, [el('div', { style: 'flex:1' }, [el('div', { cls: 'hint', text: label }), input]), btn]); }

  // ---------- ค่าตั้งระบบ ----------
  var KEYS = [
    ['general_day_rate', 'ค่าแรงงานทั่วไป (บาท/วัน)', true], ['general_trip_rate', 'เหมาเที่ยว (บาท) เมื่อวันนั้นมีงานทั่วไป', true], ['stop_rate', 'ค่าจุดแวะ (บาท/งาน)', true],
    ['night_rate_default', 'ค่าค้างคืนตั้งต้น (บาท/คืน)', true], ['allowance_per_month', 'เบี้ยเลี้ยงเต็มเดือน (บาท)', true], ['deduct_per_absent_day', 'หักต่อวันลา (บาท)', true],
    ['tank_price', 'ราคาน้ำมันถังท่าทราย (บาท/ลิตร)', true], ['fuel_price_default', 'ราคาน้ำมันปั๊มตั้งต้น (บาท/ลิตร)', true], ['fuel_min_liters', 'ลิตรต่ำสุดที่ถือว่าเติมจริง', false]];
  function settingsBody(c) {
    var v = C.settings || {}, own = K.isOwner();
    c.appendChild(el('p', { cls: 'rc-muted', text: 'ค่าเรื่องเงินแก้ได้เฉพาะเจ้าของ · ราคาอัตโนมัติของวันที่คิดไปแล้วไม่ย้อนเปลี่ยน' + (own ? '' : ' · แอดมินแก้อะไร ระบบแจ้งเจ้าของทาง Telegram') }));
    KEYS.forEach(function (k) {
      var can = own || !k[2], i = el('input', { type: 'text', cls: 'rc-in', inputmode: 'decimal', maxlength: '12', disabled: !can }); i.value = v[k[0]] == null ? '' : String(v[k[0]]);
      c.appendChild(row(k[1], i, can ? el('button', { cls: 'btn sm', type: 'button', text: 'บันทึก', on: { click: function () {
        var s = i.value.trim(); if (!/^\d+(\.\d{1,2})?$/.test(s)) return O.toast('ตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง');
        act('settings-set', { key: k[0], value: s }, 'บันทึก ' + k[1] + ' แล้ว');
      } } }) : null));
    });
    if (own) flatRow(c, v);
    var q = el('select', { cls: 'rc-sel' }); ['ประหยัด', 'ปกติ', 'ชัด'].forEach(function (x) { q.appendChild(el('option', { value: x, text: x })); }); q.value = v.image_quality || 'ประหยัด';
    c.appendChild(row('คุณภาพรูปที่คนขับถ่าย (ชัด = ไฟล์ใหญ่ขึ้น)', q, el('button', { cls: 'btn sm', type: 'button', text: 'บันทึก', on: { click: function () { act('settings-set', { key: 'image_quality', value: q.value }, 'บันทึกคุณภาพรูปแล้ว'); } } })));
  }
  function flatRow(c, v) {
    {   // กติกาเหมาวันงานทั่วไปตามระยะ (4 ธ.ค. 69) · 0 = กติกาเดิม (เหมาทุกระยะ) · มีผลกับวันที่เริ่มคิดหลังบันทึก
      var fk = el('input', { type: 'text', cls: 'rc-in', inputmode: 'numeric', maxlength: '4', 'data-k': 'flat' }); fk.value = v.flat_km == null ? '0' : String(v.flat_km);
      c.appendChild(row('วันงานทั่วไป: งานส่ง/รับไม่เกินกี่ กม. นับเป็นงานเหมา (0 = ทุกระยะแบบเดิม)', fk, el('button', { cls: 'btn sm', type: 'button', text: 'บันทึก', on: { click: function () {
        var s = fk.value.trim(); if (!/^\d{1,4}$/.test(s) || Number(s) > 1000) return O.toast('จำนวนเต็ม 0–1000 กม.');
        act('settings-set', { key: 'flat_km', value: Number(s) }, 'บันทึกระยะงานเหมาแล้ว');
      } } })));
    }
  }
  // ---------- รถ ----------
  function trucksBody(c) {
    var own = K.isOwner();
    O.trucks.forEach(function (t) {
      var p = typing(el('input', { type: 'text', cls: 'rc-in', maxlength: '20' })); p.value = t.plate || '';
      var sz = typing(el('input', { type: 'text', cls: 'rc-in', maxlength: '30', placeholder: 'ขนาด' })); sz.value = t.size || '';
      var box = el('div', { cls: 'card pad', style: 'margin-top:6px' + (t.active === false ? '; opacity:.6' : '') }, [el('div', { cls: 'rc-grid' }, [p, sz])]);
      var bar = el('div', { cls: 'rc-grid', style: 'margin-top:6px' });
      bar.appendChild(el('button', { cls: 'btn sm', type: 'button', text: 'บันทึกทะเบียน/ขนาด', on: { click: function () {
        var b = { id: t.id }; if (p.value.trim() !== (t.plate || '')) b.plate = p.value.trim(); if (sz.value.trim() !== (t.size || '')) b.size = sz.value.trim();
        if (Object.keys(b).length < 2) return O.toast('ยังไม่ได้แก้'); act('truck-set', b, 'บันทึกรถแล้ว');
      } } }));
      bar.appendChild(el('button', { cls: 'btn sm ghost', type: 'button', text: t.active === false ? 'เปิดใช้' : 'ปิดใช้', on: { click: function () { act('truck-set', { id: t.id, active: t.active === false }, t.active === false ? 'เปิดใช้รถแล้ว' : 'ปิดใช้รถแล้ว (คนขับเลือกคันนี้ไม่ได้)'); } } }));
      if (own) bar.appendChild(el('button', { cls: 'btn sm ghost', type: 'button', text: t.company ? '🏢 รถบริษัท (กดเพื่อยกเลิก)' : 'ตั้งเป็นรถบริษัท', on: { click: function (ev) {
        var b2 = ev.currentTarget; if (!b2.dataset.arm) { b2.dataset.arm = '1'; b2.textContent = 'รถบริษัท = งานส่ง/รับไม่มีค่าเที่ยว (มีผลกับวันใหม่) · กดอีกครั้ง'; setTimeout(function () { delete b2.dataset.arm; RENDER.set(); }, 5000); return; }
        act('truck-set', { id: t.id, company: !t.company }, 'บันทึกธงรถบริษัทแล้ว');
      } } }));
      else if (t.company) bar.appendChild(el('span', { cls: 'rc-muted', text: '🏢 รถบริษัท' }));
      box.appendChild(bar); c.appendChild(box);
    });
    var np = typing(el('input', { type: 'text', cls: 'rc-in', maxlength: '20', placeholder: 'ทะเบียนรถใหม่' })), ns = typing(el('input', { type: 'text', cls: 'rc-in', maxlength: '30', placeholder: 'ขนาด (ถ้ามี)' }));
    c.appendChild(el('div', { cls: 'card pad stack', style: 'margin-top:8px' }, [el('b', { text: '+ เพิ่มรถ' }), np, ns, el('button', { cls: 'btn block', type: 'button', text: 'เพิ่มรถ', on: { click: function () {
      if (!np.value.trim()) return O.toast('ใส่ทะเบียนก่อน'); var b = { plate: np.value.trim() }; if (ns.value.trim()) b.size = ns.value.trim(); act('truck-set', b, 'เพิ่มรถแล้ว');
    } } })]));
  }
  // ---------- สินค้า ----------
  function matsBody(c) {
    var ta = typing(el('textarea', { cls: 'rc-in', rows: '6', placeholder: 'หนึ่งบรรทัดต่อหนึ่งชื่อ' })); ta.value = (C.mats || []).join('\n');
    c.appendChild(el('p', { cls: 'rc-muted', text: 'ชื่อสินค้าที่คนขับกดเลือกได้ (เรียงตามบรรทัด · ไม่เกิน 50 ชื่อ)' })); c.appendChild(ta);
    c.appendChild(el('button', { cls: 'btn block', type: 'button', text: 'บันทึกรายการสินค้า', on: { click: function () {
      var list = ta.value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean); act('materials-set', { items: list }, 'บันทึกรายการสินค้าแล้ว');
    } } }));
  }
  // ---------- วันหยุดร้าน + วันลา ----------
  function calBody(c) {
    if (!K.isOwner()) { c.appendChild(el('p', { cls: 'rc-muted', text: 'วันหยุด/วันลามีผลกับเบี้ยเลี้ยง — แก้ได้เฉพาะเจ้าของ' })); }
    var hol = (C.cal && C.cal.holidays) || [], ym = K.bkkToday().slice(0, 7);
    c.appendChild(el('b', { text: 'วันหยุดทั้งร้าน (ไม่นับเป็นวันลา)' }));
    var since = new Date(Date.now() - 62 * 864e5).toISOString().slice(0, 10), recent = hol.filter(function (d) { return d >= since; });   // แสดงตั้งแต่ 2 เดือนก่อน
    var hl = el('div', { cls: 'chips' }); recent.forEach(function (d) { hl.appendChild(el('button', { cls: 'chip', type: 'button', text: d + (K.isOwner() ? ' ✕' : ''), on: { click: function () { if (K.isOwner()) act('calendar-mark', { kind: 'holiday', d: d, on: false }, 'ลบวันหยุด ' + d + ' แล้ว'); } } })); });
    c.appendChild(hl);
    if (K.isOwner()) {
      var hd = el('input', { type: 'date', cls: 'rc-in' });
      c.appendChild(row('เพิ่มวันหยุด', hd, el('button', { cls: 'btn sm', type: 'button', text: 'เพิ่ม', on: { click: function () { if (!hd.value) return O.toast('เลือกวันก่อน'); act('calendar-mark', { kind: 'holiday', d: hd.value, on: true }, 'เพิ่มวันหยุด ' + hd.value + ' แล้ว'); } } })));
      c.appendChild(el('b', { text: 'วันลา (หักเบี้ยเลี้ยง) — เดือน ' + ym, style: 'display:block; margin-top:10px' }));
      O.emps.filter(function (e) { return e.role === 'driver' && e.status === 'active'; }).forEach(function (e) {
        var cur = (C.abs || []).find(function (a) { return a.emp_id === e.id && a.ym === ym; });
        var i = el('input', { type: 'text', cls: 'rc-in', inputmode: 'numeric', maxlength: '2', style: 'width:70px' }); i.value = cur ? String(cur.days) : '0';
        c.appendChild(row(e.nickname || e.name, i, el('button', { cls: 'btn sm', type: 'button', text: 'บันทึก', on: { click: function () {
          if (!/^\d{1,2}$/.test(i.value) || +i.value > 31) return O.toast('วันลา 0–31'); act('absence-set', { emp_id: e.id, ym: ym, days: +i.value }, 'บันทึกวันลา ' + (e.nickname || e.name) + ' แล้ว');
        } } })));
      });
    }
  }
  // สวิตช์ปิดรับข้อมูลทั้งระบบ (ใช้ตอนถอยกลับระหว่างขั้น D · เจ้าของ · กดสองครั้ง) — ตัวกลาง freeze-set
  function freezeBody(c) {
    var f = C.freeze || { on: false };
    c.appendChild(el('p', { cls: f.on ? 'hint' : 'rc-muted', text: f.on ? '⛔ ตอนนี้ปิดรับข้อมูลอยู่ · ' + (f.reason || '') + (f.at ? ' · ตั้งแต่ ' + new Date(f.at).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : '') : 'ตอนนี้เปิดรับข้อมูลตามปกติ · ใช้เมื่อต้องถอยกลับไประบบเดิมเท่านั้น (ทุกคนลงงาน/แก้ข้อมูลไม่ได้ ดูและส่งออก CSV ได้)' }));
    var why = el('input', { cls: 'rc-sel', type: 'text', maxlength: '200', 'data-k': 'why', placeholder: 'เหตุผล (ต้องใส่เมื่อปิดรับข้อมูล)' });
    if (C.fzArm && C.fzPlan) c.appendChild(el('p', { cls: 'hint', text: 'จะ' + (C.fzPlan.on ? 'ปิดรับข้อมูล · เหตุผล: ' + C.fzPlan.reason : 'เปิดรับข้อมูลอีกครั้ง') + ' (แก้เหตุผล = กดยกเลิกแล้วเริ่มใหม่)' }));   // ขั้นยืนยัน: แสดงค่าที่จะส่งจริง ไม่มีช่องให้พิมพ์ใหม่
    else if (!f.on) c.appendChild(why);
    c.appendChild(el('button', { cls: 'btn block ' + (C.fzArm ? 'primary' : ''), type: 'button', style: 'margin-top:8px', text: C.fzArm ? 'ยืนยัน: ' + (f.on ? 'เปิดรับข้อมูลอีกครั้ง' : 'ปิดรับข้อมูลทั้งระบบ') : (f.on ? 'เปิดรับข้อมูลอีกครั้ง' : 'ปิดรับข้อมูลทั้งระบบ'), on: { click: function () {
      if (!C.fzArm) { if (!f.on && !why.value.trim()) return O.toast('ใส่เหตุผลก่อน'); C.fzPlan = { on: !f.on, rev: f.rev || '', reason: why.value.trim() }; C.fzArm = true; redraw(); return; }
      var plan = C.fzPlan; C.fzArm = false; C.fzPlan = null;
      if (!plan || plan.rev !== (f.rev || '') || plan.on === f.on) { O.toast('สถานะสวิตช์เพิ่งเปลี่ยน ดูอีกครั้งแล้วค่อยกด'); redraw(); return; }   // ใช้ค่าที่จำตอนกดครั้งแรกเท่านั้น
      var b = { on: plan.on, rev: plan.rev }; if (plan.on) b.reason = plan.reason;
      act('freeze-set', b, f.on ? 'เปิดรับข้อมูลแล้ว' : 'ปิดรับข้อมูลแล้ว');
    } } }));
    if (C.fzArm) c.appendChild(el('button', { cls: 'btn ghost block', type: 'button', text: 'ยกเลิก', on: { click: function () { C.fzArm = false; C.fzPlan = null; redraw(); } } }));
  }
  function extra(v) {
    v.appendChild(section('cfg', '⚙️ ค่าตั้งระบบ (ราคา/เบี้ยเลี้ยง/น้ำมัน/รูป)', settingsBody));
    v.appendChild(section('trucks', '🚚 รถ', trucksBody));
    v.appendChild(section('mats', '📦 รายการสินค้า', matsBody));
    v.appendChild(section('cal', '📅 วันหยุดร้าน / วันลา', calBody));
    if (K.isOwner()) v.appendChild(section('freeze', (C.freeze && C.freeze.on ? '⛔ ' : '🛑 ') + 'ปิดรับข้อมูลทั้งระบบ (ถอยกลับ)', freezeBody));
  }

  // ================= สมุดราคางาน (เจ้าของ) =================
  var TYPES = ['ส่งสินค้า', 'รับสินค้า', 'ทั่วไป', 'อื่นๆ'];
  RENDER.rates = function () {
    var v = O.hosts.rates; if (!v) return; v.textContent = '';
    if (!K.isOwner()) { v.appendChild(el('p', { cls: 'hint', text: 'สมุดราคาแก้ได้เฉพาะเจ้าของ' })); return; }
    if (C.rates === null) { v.appendChild(el('p', { cls: 'hint', text: 'กำลังโหลด…' })); return; }
    var d = C.rdraft || (C.rdraft = { id: null, job_type: 'ส่งสินค้า', label: '', price: '', unit: 'เที่ยว' });
    var f = el('div', { cls: 'card pad stack' }, [el('b', { text: d.id ? '✏️ แก้ราคา' : '+ เพิ่มราคา' })]);
    var ty = el('select', { cls: 'rc-sel' }); TYPES.forEach(function (t) { ty.appendChild(el('option', { value: t, text: t })); }); ty.value = d.job_type; ty.addEventListener('change', function () { d.job_type = ty.value; });
    var lb = el('input', { type: 'text', cls: 'rc-in', maxlength: '120', placeholder: 'ชื่องาน/ปลายทาง เช่น หนองบัว' }); lb.value = d.label; lb.addEventListener('input', function () { d.label = lb.value; O.formOpen = true; });
    var pr = el('input', { type: 'text', cls: 'rc-in', inputmode: 'decimal', maxlength: '10', placeholder: 'ราคา (บาท)' }); pr.value = d.price; pr.addEventListener('input', function () { d.price = pr.value; O.formOpen = true; });
    var un = el('select', { cls: 'rc-sel' }); ['เที่ยว', 'วัน', 'คิว'].forEach(function (u) { un.appendChild(el('option', { value: u, text: 'ต่อ' + u })); }); un.value = d.unit; un.addEventListener('change', function () { d.unit = un.value; });
    f.appendChild(el('div', { cls: 'rc-grid' }, [ty, un])); f.appendChild(lb); f.appendChild(pr);
    f.appendChild(el('button', { cls: 'btn block primary', type: 'button', text: d.id ? 'บันทึกการแก้ไข' : 'เพิ่มในสมุด', on: { click: function () {
      if (!d.label.trim()) return O.toast('ใส่ชื่องาน'); if (!/^\d+(\.\d{1,2})?$/.test(d.price.trim())) return O.toast('ราคา ตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง');
      var b = { op: d.id ? 'edit' : 'add', job_type: d.job_type, label: d.label.trim(), price_st: Math.round(parseFloat(d.price) * 100), unit: d.unit }; if (d.id) b.id = d.id;
      act('rate-set', b, d.id ? 'แก้ราคาแล้ว' : 'เพิ่มราคาแล้ว', function () { C.rdraft = null; O.formOpen = false; });
    } } }));
    if (d.id) f.appendChild(el('button', { cls: 'btn block ghost', type: 'button', text: 'ยกเลิกการแก้', on: { click: function () { C.rdraft = null; O.formOpen = false; RENDER.rates(); } } }));
    v.appendChild(f);
    TYPES.forEach(function (t) {
      var L = C.rates.filter(function (r) { return r.job_type === t; }).sort(function (a, b) { return String(a.label).localeCompare(String(b.label), 'th'); });
      if (!L.length) return;
      var c = el('div', { cls: 'card pad', style: 'margin-top:10px' }, [el('b', { text: t + ' (' + L.length + ')' })]);
      L.forEach(function (r) {
        c.appendChild(el('div', { cls: 'rc-row' }, [el('div', {}, [el('div', { text: r.label }), el('div', { cls: 'rc-muted', text: K.baht(r.price_st) + ' บาท/' + (r.unit || 'เที่ยว') })]),
          el('div', { cls: 'stack' }, [el('button', { cls: 'btn sm', type: 'button', text: 'แก้', on: { click: function () { C.rdraft = { id: r.id, job_type: r.job_type, label: r.label, price: String(r.price_st / 100), unit: r.unit || 'เที่ยว' }; RENDER.rates(); window.scrollTo(0, 0); } } }),
            el('button', { cls: 'btn sm ghost', type: 'button', text: 'ลบ', on: { click: function (ev) { var b = ev.currentTarget; if (!b.dataset.arm) { b.dataset.arm = '1'; b.textContent = 'กดอีกครั้ง'; setTimeout(function () { delete b.dataset.arm; b.textContent = 'ลบ'; }, 4000); return; } act('rate-set', { op: 'del', id: r.id }, 'ลบแล้ว'); } } })])]));
      });
      v.appendChild(c);
    });
    if (!C.rates.length) v.appendChild(el('p', { cls: 'hint', text: 'ยังไม่มีราคาในสมุด' }));
  };
  // ราคาแนะนำในฟอร์มใส่ราคา: ประเภทเดียวกัน และชื่อตรงกับ ปลายทาง/ชื่องาน/สินค้า ของงาน (มีคำร่วม)
  function suggest(j) {
    var keys = [j.dest, j.label, j.material].filter(Boolean).map(function (s) { return String(s).toLowerCase(); });
    return (C.rates || []).filter(function (r) { if (r.job_type !== j.job_type) return false; var l = String(r.label).toLowerCase(); return !keys.length || keys.some(function (k) { return k.indexOf(l) >= 0 || l.indexOf(k) >= 0; }); }).slice(0, 6);
  }
  // ราคาตามตารางระยะทาง (ประกาศเรต 1 พ.ย. 69 · ค่าตั้ง rate_v2.bands) · ระยะถนน road_km_t · ช่วง = กม. ≤ to (แบบแอปเดิม rvBand)
  //   ส่งอิฐบล็อก สูงสุด 500 (คุณหลิง 4 ธ.ค. 69 · เฉพาะบล็อก) · เกินตาราง = เจ้าของตั้งเอง · ไม่มีระยะถนน = ยังเสนอไม่ได้
  //   คืน { kind: 'band'|'far'|'nokm'|'off', price_st?, km?, note? } — เสนอเท่านั้น เจ้าของกดเติมแล้วตรวจก่อนยืนยัน
  var BLOCK_CAP_ST = 50000;
  function distSuggest(j) {
    var rv = (C.settings || {}).rate_v2;
    if (!rv || !Array.isArray(rv.bands) || !rv.bands.length || rv.mode === 'off') return { kind: 'off' };
    if (typeof rv.from === 'string' && String(j.job_date || '') < rv.from) return { kind: 'off' };   // งานก่อนวันเริ่มเรต = ไม่เสนอ
    if (['ส่งสินค้า', 'รับสินค้า'].indexOf(j.job_type) < 0 || j.flat_trip) return { kind: 'off' };
    if (j.road_km_t == null || !(j.road_km_t >= 0)) return { kind: 'nokm' };
    var km = j.road_km_t / 10, b = null;
    for (var i = 0; i < rv.bands.length; i++) if (km <= rv.bands[i].to) { b = rv.bands[i]; break; }
    if (!b) return { kind: 'far', km: km };
    var st = b.price * 100, note = '';
    if (/บล[็๊]อ[กค]/.test(String(j.material || '') + ' ' + String(j.label || '')) && st > BLOCK_CAP_ST) { st = BLOCK_CAP_ST; note = ' (อิฐบล็อกสูงสุด 500)'; }
    return { kind: 'band', price_st: st, km: km, note: note };
  }
  // ---------- ฝังในหน้าตั้งค่าของ owner.html: เฉพาะค่าที่หน้านั้นไม่มี (ระยะงานเหมา · ลิตรต่ำสุด) + สวิตช์ปิดรับข้อมูล ----------
  function redraw() { if (C.emb) paintEmb(); else RENDER.set(); }
  // bg = ข้อมูลใหม่จากระบบ (ไม่ใช่ผู้ใช้กด) · ช่องที่กำลังพิมพ์อยู่ = รอบหน้าค่อยวาด · ช่องที่พิมพ์ค้าง = เก็บข้อความไว้เสมอ (Codex SET r1)
  function paintEmb(bg) {
    var h = C.emb; if (!h) return;
    var hosts = [h.more, h.freeze].filter(Boolean), keep = [];
    if (bg && hosts.some(function (x) { return x.contains(document.activeElement) && document.activeElement.tagName === 'INPUT'; })) {
      document.activeElement.addEventListener('blur', function () { setTimeout(function () { paintEmb(true); }, 400); }, { once: true }); return; }   // เลิกพิมพ์แล้วค่อยวาดสถานะล่าสุด (หน่วงให้ปุ่มที่กดต่อทำงานก่อน · สวิตช์ตรวจ rev ซ้ำตอนยืนยันอยู่แล้ว)
    hosts.forEach(function (x) { x.querySelectorAll('input').forEach(function (i) { if (i.value !== i.defaultValue) keep.push([x, i.dataset.k, i.value]); }); });
    paintEmb2(h);
    hosts.forEach(function (x) { x.querySelectorAll('input').forEach(function (i) { var v = i.value; i.defaultValue = v; i.value = v; }); });
    keep.forEach(function (k) { var i = k[1] && k[0].querySelector('input[data-k="' + k[1] + '"]'); if (i) i.value = k[2]; });
  }
  function paintEmb2(h) {
    if (h.more) {
      h.more.textContent = '';
      if (C.settings) {
        var v = C.settings, i = el('input', { type: 'text', cls: 'rc-in', inputmode: 'decimal', maxlength: '12', 'data-k': 'min' }); i.value = v.fuel_min_liters == null ? '' : String(v.fuel_min_liters);
        if (K.isOwner()) flatRow(h.more, v);
        h.more.appendChild(row('ลิตรต่ำสุดที่ถือว่าเติมจริง', i, el('button', { cls: 'btn sm', type: 'button', text: 'บันทึก', on: { click: function () {
          var s = i.value.trim(); if (!/^\d+(\.\d{1,2})?$/.test(s)) return O.toast('ตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง');
          act('settings-set', { key: 'fuel_min_liters', value: s }, 'บันทึกลิตรต่ำสุดแล้ว');
        } } })));
      } else h.more.appendChild(el('p', { cls: 'hint', text: 'กำลังโหลด…' }));
    }
    if (h.freeze) { h.freeze.textContent = ''; if (K.isOwner()) { if (C.freeze) freezeBody(h.freeze); else h.freeze.appendChild(el('p', { cls: 'hint', text: 'กำลังโหลด…' })); } }
  }
  function embed(h) { var first = !C.emb; C.emb = h; O.formOpen = false; if (first) start(); paintEmb(); }
  function embedLeave() { C.fzArm = false; C.fzPlan = null; O.formOpen = false; if (C.emb) { if (C.emb.more) C.emb.more.textContent = ''; if (C.emb.freeze) C.emb.freeze.textContent = ''; C.emb = { }; } }
  window.RCOwnerConfig = { embed: embed, embedLeave: embedLeave, start: start, stop: stop, extra: extra, suggest: suggest, distSuggest: distSuggest, reset: function () { stop(); C.rdraft = null; C.open = {}; C.settings = C.cal = C.abs = C.rates = C.mats = null; } };
})();
