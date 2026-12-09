/* rc-owner-match.js — แท็บ "เทียบบิลจิราวัฒน์" (ขั้น B6c-2 · 30 พ.ย. 69) · เจ้าของ + แอดมิน
   ถามตัวกลาง match-jr (อ่านอย่างเดียว · ไม่มีเงิน) → ตาราง 3 กลุ่ม: จับคู่ได้ / บิลที่ไม่มีงานรุ่งชัย / งานรุ่งชัยที่ไม่มีบิล
   ใช้ดูเท่านั้น ยังไม่ผูกกับการจ่ายเงิน (แบบข้อ 10.4) · งานรุ่งชัยไม่มีน้ำหนัก/เลขบิล → ทุกคู่เป็นการจับหลวม ต้องมีคนดู
   ข้อความใส่ด้วย textContent · คำตอบเก่า (เปลี่ยนช่วงวัน/ออกจากระบบ) = ทิ้ง */
(function () {
  'use strict';
  var RC = window.RC, K = window.RCOwnerKit, el = K.el, O = K.O, RENDER = K.RENDER;
  var X = { from: null, to: null, kw: 'ทราย', res: null, err: null, loading: false, gen: 0 };
  function addD(d, n) { return new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
  function hm(iso) { if (!iso) return ''; var t = Date.parse(iso); return Number.isFinite(t) ? new Date(t + 7 * 3600e3).toISOString().slice(11, 16) : ''; }
  // เวลาเริ่ม/ปิดงาน: ถ้าไม่ใช่วันเดียวกับวันที่ของงาน (เช่น ลงงานย้อนหลังวันรุ่งขึ้น) ใส่วันที่กำกับ
  function when(iso, day) { if (!iso) return ''; var t = Date.parse(iso); if (!Number.isFinite(t)) return ''; var d = new Date(t + 7 * 3600e3).toISOString().slice(0, 10); return (d !== day ? K.thDate(d) + ' ' : '') + hm(iso); }
  function td(t, cls) { return el('td', { cls: cls || '', text: t == null ? '' : String(t) }); }
  function th(t, cls) { return el('th', { cls: cls || '', text: t }); }
  function tons(n) { return Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  var KIND = { bill: 'ตรงเลขบิลที่คนขับพิมพ์', day: 'วันเดียวกัน', next: 'งานวันถัดไป', prev: 'งานวันก่อน' };
  function tags(x) {
    var t = [KIND[x.kind] || x.kind];
    if (x.multi) t.push('มีหลายตัวเลือก ต้องตรวจเอง');
    if (x.outside) t.push('บิลอยู่นอกช่วงวันที่เลือก');
    return t.join(' · ');
  }
  function jobText(j) { return K.thDate(j.date) + ' ' + when(j.start, j.date) + (j.end ? '–' + when(j.end, j.date) : ' (ยังไม่ปิด)') + ' · ' + j.plate + (j.what ? ' · ' + j.what : ''); }

  function run() {
    if (!X.from || !X.to) return;
    var g = ++X.gen, body = { from: X.from, to: X.to }; if (X.kw.trim()) body.kw = X.kw.trim();
    X.loading = true; X.err = null; X.res = null; RENDER.jr();   // ล้างผลเดิมทันที (กันอ่านตารางเก่าระหว่างรอ)
    RC.read('match-jr', body).then(function (r) {
      if (g !== X.gen) return;   // คำตอบเก่า
      X.loading = false;
      if (r && r.ok) { X.res = r; X.err = null; } else { X.res = null; X.err = (r && r.error) || 'เทียบไม่ได้'; }
      RENDER.jr();
    }, function () { if (g !== X.gen) return; X.loading = false; X.res = null; X.err = 'การเชื่อมต่อขัดข้อง'; RENDER.jr(); });
  }
  // ---------- CSV (BOM + กันสูตร Excel แบบเดียวกับหน้าสรุปสิ้นเดือน) ----------
  function csvCell(v) {
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    var s = v == null ? '' : String(v); if (/^[\s\u0000-\u001f]*[=+\-@]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function csv() {
    var r = X.res; if (!r) return;
    var rows = [['กลุ่ม', 'เลขบิล', 'วันที่บิล', 'ทะเบียนในบิล', 'ตัน', 'วันที่งาน', 'เวลาเริ่ม', 'เวลาปิด', 'ทะเบียนงาน', 'งาน', 'หมายเหตุ']];
    r.matched.forEach(function (x) { rows.push(['จับคู่ได้', x.bill, x.date, x.plate, x.tons, x.job.date, when(x.job.start, x.job.date), when(x.job.end, x.job.date), x.job.plate, x.job.what, tags(x)]); });
    r.billsNoJob.forEach(function (x) { rows.push(['บิลไม่มีงาน', x.bill, x.date, x.plate, x.tons, '', '', '', '', '', 'ไม่พบงานที่เข้าเงื่อนไข (รถคันนี้ ±1 วัน และตรงคำกรอง)']); });
    r.jobsNoBill.forEach(function (j) { rows.push(['งานไม่มีบิล', '', '', '', '', j.date, when(j.start, j.date), when(j.end, j.date), j.plate, j.what, j.status === 'active' ? 'ยังไม่ปิดงาน' : '']); });
    var blob = new Blob(['﻿' + rows.map(function (x) { return x.map(csvCell).join(','); }).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = el('a', { href: URL.createObjectURL(blob), download: 'rc-jr-match-' + r.from + '_' + r.to + '.csv' }); document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function table(head, rows) {
    var t = el('table', { cls: 'rc-table' });
    t.appendChild(el('thead', {}, [el('tr', {}, head.map(function (h) { return th(h[0], h[1]); }))]));
    var tb = el('tbody'); rows.forEach(function (r) { tb.appendChild(r); }); t.appendChild(tb);
    return el('div', { style: 'overflow-x:auto' }, [t]);
  }

  RENDER.jr = function () {
    var v = O.hosts.jr; if (!v) return;
    if (!X.from) { X.to = K.bkkToday(); X.from = addD(X.to, -6); }
    v.textContent = '';
    var fi = el('input', { type: 'date', cls: 'rc-sel', value: X.from, max: K.bkkToday() });
    var ti = el('input', { type: 'date', cls: 'rc-sel', value: X.to, max: K.bkkToday() });
    var ki = el('input', { type: 'text', cls: 'rc-sel', value: X.kw, maxlength: '40', placeholder: 'คำกรองงาน เช่น ทราย (ว่าง = ทุกงาน)' });
    var resBox = el('div');
    function stale() { X.gen++; X.res = null; X.err = null; X.loading = false; drawRes(resBox); btn.disabled = false; btn.textContent = '🔍 เทียบ'; csvB.disabled = true; }
    fi.addEventListener('change', function () { X.from = fi.value; stale(); });
    ti.addEventListener('change', function () { X.to = ti.value; stale(); });
    ki.addEventListener('input', function () { X.kw = ki.value; stale(); });
    var btn = el('button', { cls: 'btn primary', type: 'button', text: X.loading ? 'กำลังเทียบ…' : '🔍 เทียบ', disabled: X.loading, on: { click: run } });
    var csvB = el('button', { cls: 'btn', type: 'button', text: '⬇️ CSV', disabled: !X.res, on: { click: csv } });
    v.appendChild(el('div', { cls: 'card pad' }, [
      el('b', { text: 'เทียบบิลจิราวัฒน์กับงานรุ่งชัย' }),
      el('p', { cls: 'rc-muted', text: 'ใช้ดูอย่างเดียว ยังไม่กระทบค่าเที่ยว · งานรุ่งชัยไม่มีน้ำหนักและเลขบิล ระบบจึงจับคู่จากวันที่ + ทะเบียนรถ (บิลวันหนึ่งจับกับงานวันเดียวกันก่อน ไม่มีจึงดูงานวันถัดไป แล้ววันก่อน) ทุกคู่ต้องมีคนดู · เทียบได้ครั้งละไม่เกิน 31 วัน' }),
      el('div', { cls: 'rc-grid' }, [el('label', { cls: 'rc-field' }, [el('span', { cls: 'hint', text: 'ตั้งแต่' }), fi]), el('label', { cls: 'rc-field' }, [el('span', { cls: 'hint', text: 'ถึง' }), ti])]),
      el('label', { cls: 'rc-field' }, [el('span', { cls: 'hint', text: 'คำกรองงานรุ่งชัย (สินค้า/ปลายทาง/ชื่องาน)' }), ki]),
      el('div', { cls: 'rc-grid' }, [btn, csvB])]));
    v.appendChild(resBox); drawRes(resBox);
  };
  function drawRes(v) {
    v.textContent = '';
    if (X.err) { v.appendChild(el('p', { cls: 'hint', text: '⚠️ ' + X.err })); return; }
    var r = X.res; if (!r) { if (!X.loading) v.appendChild(el('p', { cls: 'hint', text: 'เลือกช่วงวันแล้วกด "เทียบ"' })); return; }
    var c = r.counts;
    var perDay = function (o) { return Object.keys(o || {}).sort().map(function (d) { return K.thDate(d) + ' ' + o[d]; }).join(' · '); };
    var oth = perDay(r.other), uns = perDay(r.unsure);
    v.appendChild(el('div', { cls: 'card pad' }, [
      el('b', { text: 'ช่วง ' + K.thDate(r.from) + '–' + K.thDate(r.to) + (r.kw ? ' · คำกรอง "' + r.kw + '"' : ' · ทุกงาน') }),
      el('p', { text: 'บิลจิราวัฒน์ ' + c.bills + ' เที่ยว: รถรุ่งชัย ' + c.rcBills + ' · รถอื่น ' + c.otherBills + (c.unsureBills ? ' · ทะเบียนไม่ชัด ' + c.unsureBills : '') }),
      uns ? el('p', { cls: 'hint', text: '⚠️ ทะเบียนไม่ชัด อาจเป็นรถรุ่งชัย (เช่น เขียนแค่เลขท้าย) — แอปนี้แสดงแค่จำนวน ให้ดูรายละเอียดในแอปท่าทราย: ' + uns }) : null,
      el('p', { text: '✅ จับคู่ได้ ' + c.matched + ' · ⚠️ บิลที่ไม่มีงานรุ่งชัย ' + c.billsNoJob + ' · ⚠️ งานรุ่งชัยที่ไม่มีบิล ' + c.jobsNoBill }),
      c.jobsHiddenByKw ? el('p', { cls: 'rc-muted', text: 'งานรุ่งชัยอีก ' + c.jobsHiddenByKw + ' งานไม่ตรงคำกรอง จึงไม่นำมาจับและไม่แสดง (ลบคำกรองเพื่อดูทั้งหมด)' }) : null,
      oth ? el('p', { cls: 'rc-muted', text: 'รถอื่นในบิล (แสดงแค่จำนวนต่อวัน): ' + oth }) : null,
      el('p', { cls: 'rc-muted', text: 'ข้อมูล ณ ' + new Date(r.asOf || Date.now()).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) })]));
    v.appendChild(el('div', { cls: 'card pad' }, [el('b', { text: '✅ จับคู่ได้ (' + r.matched.length + ')' }),
      r.matched.length ? table([['บิล'], ['วันที่บิล'], ['ทะเบียน'], ['ตัน', 'r'], ['งานรุ่งชัย'], ['วิธีจับ']], r.matched.map(function (x) {
        return el('tr', {}, [td(x.bill), td(K.thDate(x.date)), td(x.plate), td(tons(x.tons), 'r num'), td(jobText(x.job)), td(tags(x))]); })) : el('p', { cls: 'rc-muted', text: 'ไม่มี' })]));
    v.appendChild(el('div', { cls: 'card pad' }, [el('b', { text: '⚠️ บิลรถรุ่งชัยที่ไม่มีงานในแอป (' + r.billsNoJob.length + ')' }),
      r.billsNoJob.length ? table([['บิล'], ['วันที่'], ['ทะเบียน'], ['ตัน', 'r'], ['เหตุ']], r.billsNoJob.map(function (x) {
        return el('tr', {}, [td(x.bill), td(K.thDate(x.date)), td(x.plate), td(tons(x.tons), 'r num'), td('ไม่พบงานที่เข้าเงื่อนไข (รถคันนี้ ±1 วัน และตรงคำกรอง)')]); })) : el('p', { cls: 'rc-muted', text: 'ไม่มี' })]));
    v.appendChild(el('div', { cls: 'card pad' }, [el('b', { text: '⚠️ งานรุ่งชัยที่ไม่มีบิลจิราวัฒน์ (' + r.jobsNoBill.length + ')' }),
      el('p', { cls: 'rc-muted', text: 'อาจเป็นเที่ยวที่ไปซื้อท่าอื่น หรือบิลยังไม่ได้นำเข้าในแอปท่าทราย — ยังไม่สรุปว่าผิด' }),
      r.jobsNoBill.length ? table([['วันที่'], ['เวลา'], ['ทะเบียน'], ['งาน'], ['สถานะ']], r.jobsNoBill.map(function (j) {
        return el('tr', {}, [td(K.thDate(j.date)), td(when(j.start, j.date) + (j.end ? '–' + when(j.end, j.date) : '')), td(j.plate), td(j.what), td(j.status === 'active' ? 'ยังไม่ปิด' : 'ปิดแล้ว')]); })) : el('p', { cls: 'rc-muted', text: 'ไม่มี' })]));
  }
  window.RCOwnerMatch = { reset: function () { X.gen++; X.from = null; X.to = null; X.kw = 'ทราย'; X.res = null; X.err = null; X.loading = false; } };
})();
