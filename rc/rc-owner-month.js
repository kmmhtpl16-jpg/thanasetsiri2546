/* rc-owner-month.js — แท็บ "สรุปสิ้นเดือน" (ขั้น B4e · 26 พ.ย. 69)
   เจ้าของ: ยอดต่อคนจากตัวกลาง (tha-earnings · สูตรเดียวกับหน้าเงินเดือน: ค่าเที่ยว + เบี้ยเลี้ยง − หักวันลา) · ใบสรุปรายคน (รายการงาน) พิมพ์ได้ · ดาวน์โหลด CSV
   แอดมิน: เห็นจำนวนงาน/ค่าเที่ยวจากงาน (ไม่มีเบี้ยเลี้ยง/ยอดรวม — ยอดเงินเดือนเป็นของเจ้าของ แบบข้อ 13.13)
   ตัวเลขเงินในตารางมาจากตัวกลางเท่านั้น · รายการงานในใบสรุปอ่านจาก Firestore (total_u ที่ตัวกลางคิด) · ข้อความใส่ด้วย textContent */
(function () {
  'use strict';
  var RC = window.RC, K = window.RCOwnerKit, el = K.el, O = K.O, RENDER = K.RENDER;
  var M = { ym: null, earn: null, jobs: null, jobsErr: null, unsub: null, slip: null, loading: false, at: 0, gen: 0 };
  function endDay(ym) { var t = K.bkkToday(); return t.slice(0, 7) === ym ? t : ym + '-31'; }   // เดือนปัจจุบัน = ถึงวันนี้ (ตรงกับ upTo ของตัวกลาง)
  function listen() {
    if (M.unsub) M.unsub(); M.jobs = null; M.jobsErr = null;
    var g = M.gen;
    M.unsub = RC.db().collection('rc_jobs').where('job_date', '>=', M.ym + '-01').where('job_date', '<=', endDay(M.ym)).onSnapshot(function (s) {
      if (g !== M.gen) return;
      M.jobs = s.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }).filter(function (j) { return !j.void && j.status === 'done'; })
        .sort(function (a, b) { return (a.job_date + (a.created_at || '')).localeCompare(b.job_date + (b.created_at || '')); });
      RENDER.month();
    }, function (e) { if (g !== M.gen) return; M.jobs = null; M.jobsErr = 'อ่านรายการงานไม่ได้ (' + (e && e.code || '') + ')'; RENDER.month(); });
  }
  function load(force) {
    if (!K.isOwner()) return;
    if (!force && M.earn && M.earn.ym === M.ym && Date.now() - M.at < 30000) return;
    var ym = M.ym, g = M.gen; M.loading = true; RENDER.month();
    RC.read('tha-earnings', { ym: ym }).then(function (r) {
      if (M.ym !== ym || g !== M.gen || !K.isOwner()) return;   // คำตอบเก่า (เปลี่ยนเดือน/ออก/สิทธิ์เปลี่ยน) = ทิ้ง
      M.loading = false; M.at = Date.now(); M.earn = r.ok ? r : { ym: ym, error: r.error || 'ดึงยอดไม่ได้' }; RENDER.month();
    }, function () { if (g !== M.gen) return; M.loading = false; M.earn = { ym: ym, error: 'การเชื่อมต่อขัดข้อง' }; RENDER.month(); });
  }
  function u2st(u) { return Math.round(Number(u || 0) / 1000); }   // total_u (1/100000 บาท) → สตางค์
  function bahtN(n) { return Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }   // ค่าจากตัวกลางเป็นบาท
  function td(t, cls) { return el('td', { cls: cls || '', text: t }); }
  function th(t, cls) { return el('th', { cls: cls || '', text: t }); }
  // ---------- CSV (Excel อ่านภาษาไทยได้: ใส่ BOM) · กันสูตร Excel (ค่าที่ขึ้นต้นด้วย = + - @ ใส่ ' นำหน้า) ----------
  function csvCell(v) {
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);   // ตัวเลขที่ระบบคำนวณเอง = ไม่ใส่เครื่องหมาย (Excel คำนวณต่อได้)
    var s = v == null ? '' : String(v); if (/^[\s\u0000-\u001f]*[=+\-@]/.test(s)) s = "'" + s;   // ช่องข้อความ: กันสูตร (รวม space/อักขระควบคุมนำหน้า)
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function download(name, rows) {
    var blob = new Blob(['﻿' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = el('a', { href: URL.createObjectURL(blob), download: name }); document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function csvSummary() {
    var rows = [['เดือน', 'รหัสพนักงาน', 'ชื่อ', 'ชื่อเล่น', 'จำนวนงาน', 'ค่าเที่ยว(บาท)', 'เบี้ยเลี้ยง(บาท)', 'วันลา', 'หัก(บาท)', 'รวม(บาท)']];
    shown().forEach(function (x) { rows.push([M.ym, x.rcEmpId, x.name, x.nickname || '', x.jobCount, +x.jobPay.toFixed(2), +x.allowance.toFixed(2), x.leaveDays, +x.deduct.toFixed(2), +x.total.toFixed(2)]); });
    download('rc-summary-' + M.ym + '.csv', rows);
  }
  function csvJobs(emp) {
    var rows = [['วันที่', 'ประเภท', 'สินค้า', 'ปลายทาง/ชื่องาน', 'ทะเบียน', 'เลขบิล', 'กม.', 'คืน', 'มีราคา', 'ยอด(บาท)']];
    (M.jobs || []).filter(function (j) { return !emp || j.emp_id === emp; }).forEach(function (j) {
      rows.push([j.job_date, j.job_type, j.material || '', j.dest || j.label || '', K.plate(j.truck_id), j.bill_no || '', K.kmOf(j) ? +K.kmOf(j).toFixed(1) : '', j.nights || 0, j.priced ? 'ใช่' : 'รอราคา', j.priced ? +(u2st(j.total_u) / 100).toFixed(2) : '']);
    });
    download('rc-jobs-' + M.ym + (emp ? '-' + K.empName(emp) : '') + '.csv', rows);
  }
  function shown() { return ((M.earn && M.earn.drivers) || []).filter(function (x) { return x.jobCount > 0 || x.total !== 0 || x.allowance !== 0 || x.deduct !== 0 || x.leaveDays > 0; }); }   // ไม่แสดงเฉพาะคนที่ไม่มีงาน ยอด และวันลาเลย

  // ---------- ใบสรุปรายคน (พิมพ์) ----------
  function slipView(v, emp) {
    var x = shown().find(function (r) { return r.rcEmpId === emp; });
    var L = (M.jobs || []).filter(function (j) { return j.emp_id === emp; });
    var wait = L.filter(function (j) { return !j.priced; }).length;
    var box = el('div', { cls: 'card pad rc-slip' }, [
      el('div', { cls: 'rc-no-print rc-grid' }, [
        el('button', { cls: 'btn', type: 'button', text: '← กลับตารางสรุป', on: { click: function () { M.slip = null; RENDER.month(); } } }),
        el('button', { cls: 'btn primary', type: 'button', text: '🖨️ พิมพ์ใบสรุป', on: { click: function () {
          var done = function () { document.body.classList.remove('rc-printing'); window.removeEventListener('afterprint', done); };
          document.body.classList.add('rc-printing'); window.addEventListener('afterprint', done); window.print(); setTimeout(done, 60000);   // สำรองถ้าเบราว์เซอร์ไม่ส่ง afterprint
        } } }),
        el('button', { cls: 'btn', type: 'button', text: '⬇️ CSV งานของคนนี้', on: { click: function () { csvJobs(emp); } } })]),
      el('h3', { text: 'ใบสรุปค่าเที่ยว · ' + K.empName(emp) + ' · เดือน ' + M.ym }),
      el('div', { cls: 'rc-muted', text: 'รุ่งชัย น้ำโสม · พิมพ์เมื่อ ' + new Date().toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) + (wait ? ' · ⚠️ ยังมีงานรอใส่ราคา ' + wait + ' งาน (ไม่นับในยอด)' : '') })]);
    var t = el('table', { cls: 'rc-table' });
    t.appendChild(el('thead', {}, [el('tr', {}, [th('วันที่'), th('งาน'), th('ทะเบียน'), th('ยอด (บาท)', 'r')])]));
    var tb = el('tbody'); L.forEach(function (j) { tb.appendChild(el('tr', {}, [td(K.thDate(j.job_date)), td([j.job_type, j.material, j.dest || j.label].filter(Boolean).join(' · ') + (j.nights ? ' · ค้าง ' + j.nights + ' คืน' : '')), td(K.plate(j.truck_id)), td(j.priced ? K.baht(u2st(j.total_u)) : 'รอราคา', 'r num')])); });
    t.appendChild(tb); box.appendChild(t);
    if (x) {
      var s = el('table', { cls: 'rc-table', style: 'margin-top:10px' });
      [['ค่าเที่ยว (' + x.jobCount + ' งานที่มีราคา)', x.jobPay], ['เบี้ยเลี้ยง', x.allowance], ['หักวันลา ' + x.leaveDays + ' วัน', -x.deduct], ['รวมรับ', x.total]].forEach(function (r, i) {
        s.appendChild(el('tr', { style: i === 3 ? 'font-weight:700' : '' }, [td(r[0]), td(bahtN(r[1]), 'r num')]));
      });
      box.appendChild(s);
      box.appendChild(el('p', { cls: 'rc-muted', text: 'ยอดจากระบบกลาง (สูตรเดียวกับหน้าเงินเดือน) ณ ' + new Date(M.earn.asOf || Date.now()).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) + ' · ผลรวมรายการด้านบนอาจต่างจากค่าเที่ยวเพราะการปัดเศษต่อใบ' }));
      box.appendChild(el('div', { cls: 'rc-sign', text: 'ลงชื่อผู้รับเงิน ............................................   ลงชื่อผู้จ่าย ............................................' }));
    }
    v.appendChild(box);
  }

  RENDER.month = function () {
    var v = O.hosts.month; if (!v) return;
    if (!M.ym) { M.ym = K.bkkToday().slice(0, 7); listen(); load(true); }
    v.textContent = '';
    if (M.slip && K.isOwner() && M.earn && M.earn.ym === M.ym) { slipView(v, M.slip); return; }
    M.slip = null;
    var t0 = K.bkkToday(), ms = el('select', { cls: 'rc-sel' });
    for (var i = 0; i < 13; i++) { var dd = new Date(Date.UTC(+t0.slice(0, 4), +t0.slice(5, 7) - 1 - i, 1)).toISOString().slice(0, 7); ms.appendChild(el('option', { value: dd, text: dd })); }
    ms.value = M.ym; ms.addEventListener('change', function () { M.ym = ms.value; M.earn = null; listen(); load(true); RENDER.month(); });
    var bar = el('div', { cls: 'rc-grid' }, [ms]);
    if (K.isOwner()) {
      bar.appendChild(el('button', { cls: 'btn', type: 'button', text: '🔄 ดึงยอดใหม่', on: { click: function () { load(true); } } }));
      bar.appendChild(el('button', { cls: 'btn', type: 'button', text: '⬇️ CSV สรุป', disabled: !(M.earn && M.earn.drivers), on: { click: csvSummary } }));
      bar.appendChild(el('button', { cls: 'btn', type: 'button', text: '⬇️ CSV งานทั้งเดือน', disabled: !M.jobs || !!M.jobsErr, on: { click: function () { csvJobs(null); } } }));
    }
    v.appendChild(el('div', { cls: 'card pad' }, [bar]));
    if (M.jobsErr) v.appendChild(el('p', { cls: 'hint', text: '⚠️ ' + M.jobsErr + ' — รายการงาน/CSV งานใช้ไม่ได้ตอนนี้' }));
    var waitN = (M.jobs || []).filter(function (j) { return !j.priced; }).length;
    if (waitN) v.appendChild(el('p', { cls: 'hint', text: '⚠️ เดือนนี้ยังมีงานรอใส่ราคา ' + waitN + ' งาน — ยอดยังไม่รวมงานเหล่านี้' }));
    if (K.isOwner()) {
      if (M.loading && !M.earn) { v.appendChild(el('p', { cls: 'hint', text: 'กำลังดึงยอดจากระบบกลาง…' })); return; }
      if (!M.earn || M.earn.error) { v.appendChild(el('p', { cls: 'hint', text: 'ดึงยอดไม่ได้: ' + ((M.earn && M.earn.error) || '') })); return; }
      var rows = shown(), tot = { n: 0, p: 0, a: 0, d: 0, t: 0 };
      var t = el('table', { cls: 'rc-table' });
      t.appendChild(el('thead', {}, [el('tr', {}, [th('พนักงาน'), th('งาน', 'r'), th('ค่าเที่ยว', 'r'), th('เบี้ยเลี้ยง', 'r'), th('ลา', 'r'), th('หัก', 'r'), th('รวม', 'r'), th('', 'rc-no-print')])]));
      var tb = el('tbody');
      rows.forEach(function (x) {
        tot.n += x.jobCount; tot.p += x.jobPay; tot.a += x.allowance; tot.d += x.deduct; tot.t += x.total;
        tb.appendChild(el('tr', {}, [td(x.nickname || x.name), td(String(x.jobCount), 'r num'), td(bahtN(x.jobPay), 'r num'), td(bahtN(x.allowance), 'r num'), td(String(x.leaveDays), 'r num'), td(bahtN(x.deduct), 'r num'), td(bahtN(x.total), 'r num b'),
          el('td', { cls: 'rc-no-print' }, [el('button', { cls: 'btn sm', type: 'button', text: 'ใบสรุป', on: { click: function () { M.slip = x.rcEmpId; RENDER.month(); window.scrollTo(0, 0); } } })])]));
      });
      t.appendChild(tb);
      t.appendChild(el('tfoot', {}, [el('tr', {}, [td('รวม'), td(String(tot.n), 'r num'), td(bahtN(tot.p), 'r num'), td(bahtN(tot.a), 'r num'), td(''), td(bahtN(tot.d), 'r num'), td(bahtN(tot.t), 'r num b'), td('', 'rc-no-print')])]));
      v.appendChild(el('div', { cls: 'card pad', style: 'overflow-x:auto' }, [el('b', { text: 'ต้นทุนคนขับ เดือน ' + M.ym }), t,
        el('p', { cls: 'rc-muted', text: 'ยอดจากระบบกลาง ณ ' + new Date(M.earn.asOf || Date.now()).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) + ' · นับถึง ' + (M.earn.upTo || '') + ' · ไม่แสดงคนที่ไม่มีงาน ยอด และวันลาในเดือนนี้' })]));
      if (!rows.length) v.appendChild(el('p', { cls: 'hint', text: 'เดือนนี้ยังไม่มีงานที่มีราคา' }));
    } else {
      // แอดมิน: ไม่มีสิทธิ์ดูยอดเงินเดือน — แสดงจำนวนงาน/ค่าเที่ยวที่มีราคาแล้วจากรายการงาน
      var by = {}; (M.jobs || []).forEach(function (j) { var b = by[j.emp_id] || (by[j.emp_id] = { n: 0, p: 0, w: 0 }); b.n++; if (j.priced) b.p += Number(j.total_u || 0); else b.w++; });   // รวมหน่วยละเอียดก่อน ปัดครั้งเดียวตอนแสดง
      var ta = el('table', { cls: 'rc-table' }); ta.appendChild(el('thead', {}, [el('tr', {}, [th('พนักงาน'), th('งาน', 'r'), th('รอราคา', 'r'), th('ค่าเที่ยวที่มีราคาแล้ว', 'r')])]));
      var tba = el('tbody'); Object.keys(by).forEach(function (id) { tba.appendChild(el('tr', {}, [td(K.empName(id)), td(String(by[id].n), 'r num'), td(String(by[id].w), 'r num'), td(K.baht(u2st(by[id].p)), 'r num')])); }); ta.appendChild(tba);
      v.appendChild(el('div', { cls: 'card pad' }, [el('p', { cls: 'rc-muted', text: 'ยอดเบี้ยเลี้ยง/ยอดเงินเดือนดูได้เฉพาะเจ้าของ' }), ta]));
    }
  };
  window.RCOwnerMonth = { reset: function () { M.gen++; if (M.unsub) M.unsub(); M.unsub = null; M.ym = null; M.earn = null; M.jobs = null; M.slip = null; }, refresh: function () { if (O.hosts.month && M.ym) load(false); } };
})();
