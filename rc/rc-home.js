/* rc-home.js — แท็บ "หน้าหลัก" ของคนขับ (ขั้น B3b · 26 พ.ย. 69)
   เปิดงาน (ส่ง/รับ = 2 ขั้น · ทั่วไป/อื่นๆ = บันทึกจบในครั้งเดียว) · จุดแวะ · ปิดงาน · ยกเลิกภายใน 30 นาที
   กติกาตามแอปเดิม: ส่ง/รับ ต้องมีรูปตอนเริ่ม ≥1 และตอนปิด ≥1 · จุดแวะต้องมีรูป ≥1 · ปิดงานส่ง/รับที่ยังไม่มีจุดแวะ = ถามก่อนว่าแวะรับของต่อไหม
   เขียนผ่านคิว RC.send เท่านั้น (ตัวกลางตรวจสิทธิ์/คิดเงิน) · งานที่บันทึกตอนออฟไลน์โชว์จากคิว (RC.pending) จนตัวกลางยืนยัน
   ทุกข้อความใส่ด้วย textContent (ไม่ใช้ innerHTML กับข้อมูล) */
(function () {
  'use strict';
  var RC = window.RC;
  var TWO = { 'ส่งสินค้า': 1, 'รับสินค้า': 1 };
  var DESTS = ['โรงงาน', 'ส่งลูกค้า'];   // ปลายทางแบบเดิม (ตัวกลาง rc-jobs DESTS)
  var TYPES = [['ส่งสินค้า', '🚚 ส่งสินค้า'], ['รับสินค้า', '📦 รับสินค้า'], ['ทั่วไป', '🛠️ งานทั่วไป'], ['อื่นๆ', '✏️ งานอื่นๆ']];
  var S = { jobs: [], open: [], stops: {}, cfg: { trucks: [], mats: [] }, mode: null, draft: null, busy: false };
  var unsub = [], host = null, toast = function () {};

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
  function addDays(d, n) { return new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
  function thDate(d) { var p = d.split('-'); return Number(p[2]) + '/' + Number(p[1]); }
  function baht(st) { return (Number(st || 0) / 100).toLocaleString('th-TH', { maximumFractionDigits: 2 }); }
  function truckPlate(id) { var t = S.cfg.trucks.find(function (x) { return x.id === id; }); return t ? t.plate : ''; }
  function geo() {   // พิกัดปัจจุบัน (รอไม่เกิน 10 วิ · ไม่ได้ = ไม่มีพิกัด ค่อยไปปักทีหลัง)
    return new Promise(function (res) {
      if (!navigator.geolocation) return res(null);
      var done = false, t = setTimeout(function () { if (!done) { done = true; res(null); } }, 10000);
      navigator.geolocation.getCurrentPosition(function (p) { if (done) return; done = true; clearTimeout(t); res({ lat: Math.round(p.coords.latitude * 1e6) / 1e6, lng: Math.round(p.coords.longitude * 1e6) / 1e6 }); },
        function () { if (done) return; done = true; clearTimeout(t); res(null); }, { enableHighAccuracy: true, timeout: 9000, maximumAge: 60000 });
    });
  }

  // ---------- อ่านค่าตั้ง + จุดแวะของงานเปิด ----------
  function start(cb) {
    stop();
    var db = RC.db();
    unsub.push(db.collection('rc_config').doc('driver_trucks').onSnapshot(function (s) { S.cfg.trucks = ((s.exists && s.data().items) || []).filter(function (t) { return t && t.active !== false; }); cb(); }, function () {}));
    unsub.push(db.collection('rc_config').doc('materials').onSnapshot(function (s) { S.cfg.mats = (s.exists && s.data().items) || []; cb(); }, function () {}));
    unsub.push(db.collection('rc_config').doc('driver_cfg').onSnapshot(function (s) { if (s.exists && s.data().image_quality) RC.imgq = s.data().image_quality; }, function () {}));
  }
  var stopUnsub = null, stopFor = null;
  function watchStops(jobId, cb) {
    if (stopFor === jobId) return;
    if (stopUnsub) stopUnsub(); stopUnsub = null; stopFor = jobId;
    if (!jobId || RC.isRef(jobId)) return;
    stopUnsub = RC.db().collection('rc_job_stops').where('emp_id', '==', RC.me.emp).where('job_id', '==', jobId).onSnapshot(function (s) {
      S.stops[jobId] = s.docs.map(function (d) { return d.data(); }).filter(function (x) { return !x.void; }); cb();
    }, function () {});
  }
  function stop() { unsub.forEach(function (f) { f(); }); unsub = []; if (stopUnsub) stopUnsub(); stopUnsub = null; stopFor = null; }

  // ---------- งานจากคิว (ยังไม่ส่ง) ----------
  // งานส่ง/รับที่เปิดตอนออฟไลน์ และยังไม่มีคำสั่งปิด/ยกเลิกในคิว = งานที่กำลังวิ่ง (job_id = @ref)
  function pendingView() {
    var P = RC.pending(), out = { open: null, rows: [], stopsByRef: {} };
    P.forEach(function (it) {
      if (it.cmd === 'job-open') {
        var ref = RC.ref(it.opId, 'job_id');
        var closed = P.some(function (x) { return (x.cmd === 'job-close' || x.cmd === 'job-void') && x.body.job_id === ref; });
        var row = { id: ref, job_type: it.body.job_type, material: it.body.material, label: it.body.label, job_date: it.body.job_date || bkkToday(), truck_id: it.body.truck_id, status: TWO[it.body.job_type] && !closed ? 'active' : 'done', _pending: true, _fail: it.state === 'fail' };
        out.rows.push(row);
        if (row.status === 'active') out.open = row;
      }
      if (it.cmd === 'stop-add') out.stopsByRef[it.body.job_id] = (out.stopsByRef[it.body.job_id] || 0) + 1;
    });
    return out;
  }
  function pendingCloseOf(jobId) { return RC.pending().some(function (x) { return (x.cmd === 'job-close' || x.cmd === 'job-void') && x.body.job_id === jobId; }); }

  // ---------- ส่วนประกอบ ----------
  function photoPicker(d, key, label) {
    var box = el('div', { cls: 'rc-photos' });
    var list = el('div', { cls: 'rc-thumbs' });
    function paint() {
      list.textContent = '';
      d[key].forEach(function (p, i) {
        list.appendChild(el('div', { cls: 'rc-thumb' }, [el('img', { src: p.url, alt: 'รูปที่ ' + (i + 1) }),
          el('button', { cls: 'rc-x', 'aria-label': 'ลบรูป', text: '×', on: { click: function () { RC.dropPhoto(p.id); d[key].splice(i, 1); paint(); } } })]));
      });
    }
    var inp = el('input', { type: 'file', accept: 'image/*', capture: 'environment', multiple: 'multiple', cls: 'hidden' });
    inp.addEventListener('change', function () {
      var files = Array.prototype.slice.call(inp.files || []); inp.value = '';
      // ระหว่างย่อ/เก็บรูป ปุ่มบันทึกถูกล็อก (d._adding) · ร่างถูกทิ้งระหว่างนั้น = ลบรูปที่เพิ่งเก็บ
      d._adding = (d._adding || 0) + 1; render();
      files.reduce(function (p, f) { return p.then(function () { if (d[key].length >= 12) return; return RC.addPhoto(f).then(function (x) { if (S.draft !== d && !isNested(d)) { RC.dropPhoto(x.id); return; } d[key].push(x); paint(); }, function (e) { toast(e.message || 'เพิ่มรูปไม่ได้'); }); }); }, Promise.resolve())
        .then(function () { d._adding--; if (S.draft === d) render(); });
    });
    box.appendChild(el('div', { cls: 'hint', text: label }));
    box.appendChild(list);
    box.appendChild(el('button', { cls: 'btn block', type: 'button', text: '📷 ถ่ายรูป / เลือกรูป', on: { click: function () { inp.click(); } } }));
    box.appendChild(inp);
    paint();
    return box;
  }
  function field(label, input) { return el('label', { cls: 'rc-field' }, [el('span', { cls: 'hint', text: label }), input]); }
  function textIn(d, key, ph, max) { var i = el('input', { type: 'text', maxlength: String(max || 100), placeholder: ph || '', cls: 'rc-in' }); i.value = d[key] || ''; i.addEventListener('input', function () { d[key] = i.value; }); return i; }
  function matChips(d) {
    var wrap = el('div', { cls: 'chips' });
    S.cfg.mats.forEach(function (m) {
      wrap.appendChild(el('button', { type: 'button', cls: 'chip' + (d.material === m ? ' on' : ''), text: m, on: { click: function () { d.material = d.material === m ? '' : m; render(); } } }));
    });
    return el('div', {}, [wrap, field('หรือพิมพ์ชื่อสินค้า', textIn(d, 'material', 'เช่น ทรายหยาบ', 100))]);
  }
  function truckSel(d, optional) {
    var s = el('select', { cls: 'rc-sel' });
    s.appendChild(el('option', { value: '', text: optional ? '— ไม่ใช้รถ —' : '— เลือกรถ —' }));
    S.cfg.trucks.forEach(function (t) { s.appendChild(el('option', { value: t.id, text: t.plate || t.id })); });
    s.value = d.truck_id || ''; s.addEventListener('change', function () { d.truck_id = s.value; try { localStorage.setItem('rc.lasttruck', s.value); } catch (e) {} });
    return s;
  }
  function dateSel(d) {
    var s = el('select', { cls: 'rc-sel' }), t = bkkToday();
    [0, 1, 2, 3].forEach(function (n) { var v = addDays(t, -n); s.appendChild(el('option', { value: v, text: n === 0 ? 'วันนี้ (' + thDate(v) + ')' : n === 1 ? 'เมื่อวาน (' + thDate(v) + ')' : thDate(v) })); });
    s.value = d.job_date; s.addEventListener('change', function () { d.job_date = s.value; });
    return s;
  }
  function isNested(d) { return !!(S.draft && S.draft._close === d); }
  function actionBtn(text, fn, cls) {
    var adding = S.draft && S.draft._adding > 0, off = S.busy || adding;
    return el('button', { cls: 'btn big block ' + (cls || 'primary'), type: 'button', text: S.busy ? 'กำลังบันทึก…' : adding ? 'รอเก็บรูปสักครู่…' : text, disabled: off, on: { click: function () { if (!(S.busy || (S.draft && S.draft._adding > 0))) fn(); } } });
  }
  // ยกเลิก: จากจุดแวะที่เปิดมาจากหน้าปิดงาน = กลับไปหน้าปิดงานเดิม (ร่างปิดงานยังอยู่) · อื่น ๆ = ทิ้งร่าง กลับหน้าหลัก
  function cancelBtn() {
    var back = S.mode === 'stop' && S.draft && S.draft._close;
    return el('button', { cls: 'btn ghost block', type: 'button', disabled: S.busy, text: back ? 'ย้อนกลับไปหน้าปิดงาน' : 'ยกเลิก กลับหน้าหลัก', on: { click: function () {
      if (S.busy) return;   // กำลังบันทึก (รอพิกัด) → ห้ามทิ้งร่าง (รูปในร่างกำลังจะเข้าคิว)
      if (back) { dropPhotos(S.draft); S.draft = back; S.mode = 'close'; render(); return; }
      discardDraft(); S.mode = null; S.target = null; render();
    } } });
  }
  function dropPhotos(d) { ['photos', 'photos_end'].forEach(function (k) { (d[k] || []).forEach(function (p) { RC.dropPhoto(p.id); }); }); }
  function discardDraft() { var d = S.draft; if (!d) return; dropPhotos(d); if (d._close) dropPhotos(d._close); S.draft = null; }
  // ส่งคำสั่งเข้าคิว · ปุ่มล็อกระหว่างทำ (กันกดซ้ำสร้างรายการซ้ำ) · รูปในร่างกลายเป็นของคิวแล้ว ไม่ลบ
  // บันทึกจุดแวะที่เปิดจากหน้าปิดงาน → กลับหน้าปิดงานเดิมทันที (ร่างปิดงานอ้างอยู่ตลอด ไม่มีช่วงที่หลุด)
  function commit(fn) {
    if (S.busy) return;
    var back = S.mode === 'stop' && S.draft && S.draft._close, tgt = S.target;
    S.busy = true; render();
    Promise.resolve().then(fn).then(function (msg) {
      S.busy = false;
      if (back) { S.draft = back; S.target = tgt; S.mode = 'close'; } else { S.draft = null; S.mode = null; S.target = null; }
      toast(msg || 'บันทึกแล้ว'); render();
    }, function (e) { S.busy = false; toast(e && e.message || 'บันทึกไม่ได้'); render(); });
  }

  // ---------- ฟอร์ม ----------
  function newDraft(type) {
    var last = null; try { last = localStorage.getItem('rc.lasttruck'); } catch (e) {}
    S.draft = { type: type, job_date: bkkToday(), truck_id: S.cfg.trucks.some(function (t) { return t.id === last; }) ? last : '', material: '', label: '', photos: [] };
    S.mode = 'new'; render();
  }
  function formNew() {
    var d = S.draft, two = !!TWO[d.type];
    var c = el('div', { cls: 'card pad stack' }, [el('h3', { text: (TYPES.find(function (t) { return t[0] === d.type; }) || [0, d.type])[1] })]);
    c.appendChild(field('วันที่ทำงาน', dateSel(d)));
    c.appendChild(field(d.type === 'ทั่วไป' ? 'รถที่ใช้ (ถ้ามี)' : 'รถที่ใช้', truckSel(d, d.type === 'ทั่วไป')));
    if (two) c.appendChild(field('สินค้า', matChips(d)));
    if (d.type === 'อื่นๆ') c.appendChild(field('ทำอะไร (ต้องใส่)', textIn(d, 'label', 'เช่น ขนเศษปูนไปทิ้ง', 200)));
    if (d.type === 'ทั่วไป') c.appendChild(field('รายละเอียด (ถ้ามี)', textIn(d, 'label', 'เช่น ช่วยงานที่ท่า', 200)));
    if (two) c.appendChild(photoPicker(d, 'photos', d.type === 'รับสินค้า' ? 'รูปใบชั่ง/บิล (ต้องมีอย่างน้อย 1 รูป)' : 'รูปบิล/ใบส่งของ (ต้องมีอย่างน้อย 1 รูป)'));
    else c.appendChild(photoPicker(d, 'photos', 'รูป (ถ้ามี)'));
    c.appendChild(actionBtn(two ? '▶ เริ่มงาน' : '✓ บันทึก', submitNew));
    c.appendChild(cancelBtn());
    return c;
  }
  function submitNew() {
    var d = S.draft, two = !!TWO[d.type];
    if (S.open.length || pendingView().open) { toast('ยังมีงานค้างอยู่ ปิดงานนั้นก่อนถึงจะเปิดงานใหม่ได้'); return; }
    if (d.type !== 'ทั่วไป' && !d.truck_id) { toast('เลือกรถที่ใช้ก่อน'); return; }
    if (d.type === 'อื่นๆ' && !String(d.label || '').trim()) { toast('งานอื่นๆ ต้องระบุก่อนว่าทำอะไร'); return; }
    if (two && !d.photos.length) { toast(d.type === 'รับสินค้า' ? 'ต้องแนบรูปใบชั่ง/บิลอย่างน้อย 1 รูปก่อน' : 'ต้องแนบรูปบิล/ใบส่งของอย่างน้อย 1 รูปก่อน'); return; }
    commit(function () {
      return (two ? geo() : Promise.resolve(null)).then(function (pos) {
        var b = { job_type: d.type, job_date: d.job_date };
        if (d.truck_id) b.truck_id = d.truck_id;
        if (two && d.material.trim()) b.material = d.material.trim();
        if (!two && String(d.label || '').trim()) b.label = d.label.trim();
        if (pos) { b.start_lat = pos.lat; b.start_lng = pos.lng; }
        if (d.photos.length) b.photos_start = d.photos.map(function (p) { return p.ref; });
        // งานอื่นๆ: ตัวกลางให้คนขับเปิดแล้วปิด (ไม่สร้างแบบปิดแล้วทันที) → ส่งเปิด+ปิดเป็นชุดเดียว (ได้ทั้งคู่หรือไม่ได้เลย)
        if (d.type === 'อื่นๆ') RC.sendMany(2, function (ids) { return [{ cmd: 'job-open', body: b, label: 'บันทึกงานอื่นๆ' }, { cmd: 'job-close', body: { job_id: RC.ref(ids[0], 'job_id') }, label: 'ปิดงานอื่นๆ' }]; });
        else RC.send('job-open', b, (two ? 'เปิดงาน' : 'บันทึก') + d.type);
        return two ? (pos ? 'เริ่มงานแล้ว ปักจุดเริ่มต้นเรียบร้อย' : 'เริ่มงานแล้ว (ปักพิกัดไม่ได้)') : 'บันทึกแล้ว — ส่งให้เจ้าของดูค่าเที่ยว';
      });
    });
  }
  function formStop(job) {
    var d = S.draft;
    var c = el('div', { cls: 'card pad stack' }, [el('h3', { text: '📍 แวะรับ/ส่งสินค้า (จุดแวะ)' }), el('p', { cls: 'hint', text: 'ของงาน: ' + jobWhat(job) })]);
    c.appendChild(field('สินค้า', matChips(d)));
    c.appendChild(field('หมายเหตุ (ถ้ามี)', textIn(d, 'note', '', 500)));
    c.appendChild(photoPicker(d, 'photos', 'รูปบิลรับสินค้า (ต้องมีอย่างน้อย 1 รูป)'));
    c.appendChild(actionBtn('✓ บันทึกจุดแวะ', function () {
      if (!d.photos.length) { toast('ต้องแนบรูปบิลรับสินค้าอย่างน้อย 1 รูป'); return; }
      commit(function () {
        return geo().then(function (pos) {
          var b = { job_id: RC.resolveRef(job.id), photos: d.photos.map(function (p) { return p.ref; }) };
          if (d.material.trim()) b.material = d.material.trim();
          if (String(d.note || '').trim()) b.note = d.note.trim();
          if (pos) { b.lat = pos.lat; b.lng = pos.lng; }
          RC.send('stop-add', b, 'จุดแวะ');
          return 'บันทึกจุดแวะแล้ว';
        });
      });
    }));
    c.appendChild(cancelBtn());
    return c;
  }
  function formClose(job) {
    var d = S.draft, two = !!TWO[job.job_type];
    var c = el('div', { cls: 'card pad stack' }, [el('h3', { text: '✅ ปิดงาน' }), el('p', { cls: 'hint', text: jobWhat(job) })]);
    // ปลายทาง = ปุ่ม 2 แบบ เฉพาะงานรับสินค้า (แบบแอปเดิม · ค่าเริ่ม โรงงาน) — มีผลว่าใครออกค่าแรงเมื่อไม่มีพิกัดปลายทาง · 2 ธ.ค. 69
    if (job.job_type === 'รับสินค้า') {
      var dw = el('div', { cls: 'chips' });
      DESTS.forEach(function (x) { dw.appendChild(el('button', { type: 'button', cls: 'chip' + (d.dest === x ? ' on' : ''), text: x, 'aria-pressed': d.dest === x ? 'true' : 'false', on: { click: function () { d.dest = x; render(); } } })); });
      c.appendChild(field('ปลายทาง', dw));
    }
    c.appendChild(field('เลขที่บิล (ถ้ามี)', textIn(d, 'bill_no', '', 60)));
    c.appendChild(field('หมายเหตุ (ถ้ามี)', textIn(d, 'note', '', 500)));
    c.appendChild(photoPicker(d, 'photos_end', two ? 'รูปบิลที่ลูกค้าเซ็นรับ (ต้องมีอย่างน้อย 1 รูป)' : 'รูป (ถ้ามี)'));
    if (d.askStop) {
      c.appendChild(el('div', { cls: 'card pad rc-ask' }, [
        el('b', { text: 'วันนี้แวะรับของต่อไหม?' }),
        el('p', { cls: 'hint', text: 'แวะรับสินค้าได้เหมาจ่ายต่องาน ไม่จำกัดจุด ถ้าแวะแล้วไม่บันทึก จะไม่ได้ค่าจุดแวะ · ไม่ได้แวะก็กด "จบงานเลย"' }),
        actionBtn('✓ จบงานเลย ไม่ได้แวะรับของ', function () { d.askStop = false; d.asked = true; submitClose(job); }),
        el('button', { cls: 'btn block', type: 'button', disabled: S.busy || d._adding > 0, text: '🛑 ยังต้องแวะ — บันทึกจุดแวะก่อน', on: { click: function () { if (S.busy || d._adding > 0) return; d.askStop = false; d.asked = true; var keep = S.draft; S.draft = { material: '', note: '', photos: [], _close: keep }; S.mode = 'stop'; render(); } } })
      ]));
    } else c.appendChild(actionBtn('✓ ปิดงาน', function () { submitClose(job); }));
    c.appendChild(cancelBtn());
    return c;
  }
  function stopCount(job) { return RC.isRef(job.id) ? (pendingView().stopsByRef[job.id] || 0) : (S.stops[job.id] || []).length + (pendingView().stopsByRef[job.id] || 0); }
  function submitClose(job) {
    var d = S.draft, two = !!TWO[job.job_type];
    if (two && !d.photos_end.length) { toast('ต้องแนบรูปบิลที่ลูกค้าเซ็นรับ อย่างน้อย 1 รูป ถึงจะปิดงานได้'); return; }
    if (two && !d.asked && !stopCount(job)) { d.askStop = true; render(); return; }
    commit(function () {
      return geo().then(function (pos) {
        var b = { job_id: RC.resolveRef(job.id) };
        if (pos) { b.end_lat = pos.lat; b.end_lng = pos.lng; }
        if (d.photos_end.length) b.photos_end = d.photos_end.map(function (p) { return p.ref; });
        if (String(d.bill_no || '').trim()) b.bill_no = d.bill_no.trim();
        if (String(d.note || '').trim()) b.note = d.note.trim();
        // ปลายทาง: ส่งไปกับปิดงาน (งานรับสินค้าเท่านั้น · ตัวกลางรับแค่ โรงงาน/ส่งลูกค้า)
        if (job.job_type === 'รับสินค้า' && DESTS.indexOf(d.dest) >= 0) b.dest = d.dest;
        RC.send('job-close', b, 'ปิดงาน' + job.job_type);
        return 'ปิดงานแล้ว — ส่งให้เจ้าของใส่ค่าเที่ยว';
      });
    });
  }
  function formVoid(job) {
    var d = S.draft;
    var c = el('div', { cls: 'card pad stack' }, [el('h3', { text: 'ยกเลิกงานนี้?' }), el('p', { cls: 'hint', text: jobWhat(job) + ' · ยกเลิกแล้วงานนี้ไม่นับเงิน (เจ้าของคืนให้ได้)' })]);
    c.appendChild(field('เหตุผล (ต้องใส่)', textIn(d, 'reason', 'เช่น กดผิด เปิดซ้ำ', 200)));
    c.appendChild(actionBtn('ยืนยันยกเลิกงาน', function () {
      if (!String(d.reason || '').trim()) { toast('ใส่เหตุผลก่อน'); return; }
      commit(function () { RC.send('job-void', { job_id: RC.resolveRef(job.id), reason: d.reason.trim() }, 'ยกเลิกงาน'); return 'ส่งคำขอยกเลิกแล้ว'; });
    }, 'bad'));
    c.appendChild(cancelBtn());
    return c;
  }

  // ---------- หน้าหลัก ----------
  function jobWhat(j) { return [j.job_type, j.material, j.dest || j.label, truckPlate(j.truck_id)].filter(Boolean).join(' · ') || '(ไม่มีรายละเอียด)'; }
  function canVoid(j) {   // ตามกติกาตัวกลาง: งานตัวเองวันนี้ ภายใน 30 นาที · ส่ง/รับ ต้องยังไม่ปิด · ไม่มีราคาแล้ว (ยกเว้นงานทั่วไป) — ตัวกลางตรวจซ้ำตอนส่ง (รวมข้อยกเว้นรถบริษัท)
    if (j._pending) return !j._fail && TWO[j.job_type] && j.status === 'active' && j.job_date === bkkToday();   // เปิดตอนออฟไลน์ ยังไม่ส่ง → ยกเลิกด้วย @ref ได้
    if (j.void || j.job_date !== bkkToday()) return false;
    if (!(Date.parse(j.created_at || '') > Date.now() - 30 * 60e3)) return false;
    if (TWO[j.job_type] && j.status !== 'active') return false;
    return j.priced !== true || j.job_type === 'ทั่วไป';
  }
  function row(j) {
    var money = j._pending ? (j._fail ? 'ส่งไม่ผ่าน' : 'รอส่ง') : j.void ? 'ยกเลิก' : (j.priced ? baht((j.price_st || 0) + (j.stops_pay_st || 0) + (j.wait_pay_st || 0)) + ' บาท' : 'รอใส่ราคา');
    var right = el('div', { cls: 'num', text: money });
    var r = el('div', { cls: 'rc-row' }, [
      el('div', {}, [el('div', { text: jobWhat(j) }), el('div', { cls: 'rc-muted', text: thDate(j.job_date) + (j.status === 'active' ? ' · กำลังวิ่ง' : '') })]), right]);
    if (canVoid(j) && j.status !== 'active' && !pendingCloseOf(j.id)) r.appendChild(el('button', { cls: 'btn sm ghost', text: 'ยกเลิก', on: { click: function () { S.draft = { reason: '' }; S.mode = 'void'; S.target = j; render(); } } }));
    return r;
  }
  function render() {
    if (!host) return;
    var v = host; v.textContent = '';
    var pv = pendingView();
    // งานที่กำลังวิ่ง: จากฐาน (ยังไม่มีคำสั่งปิดในคิว) หรือจากคิว (เปิดตอนออฟไลน์)
    var open = S.open.filter(function (j) { return !pendingCloseOf(j.id); })[0] || pv.open;
    if (open) watchStops(open.id, render);
    if (S.mode === 'new') { v.appendChild(formNew()); return; }
    // ฟอร์มจุดแวะ/ปิดงานผูกกับงานที่ตรึงไว้ตอนเปิดฟอร์ม (S.target) — ข้อมูลงานเปลี่ยนระหว่างกรอก (เช่น งานออฟไลน์ได้ id จริง) ไม่ทำให้ส่งผิดใบ
    // id แบบ @ref ยังใช้ได้หลังรายการเปิดส่งสำเร็จ (คิวเก็บผลที่ถูกอ้างไว้)
    if (S.mode === 'stop' && S.target) { v.appendChild(formStop(S.target)); return; }
    if (S.mode === 'close' && S.target) { v.appendChild(formClose(S.target)); return; }
    if (S.mode === 'void' && S.target) { v.appendChild(formVoid(S.target)); return; }
    S.mode = null;
    if (open) {
      var n = stopCount(open);
      var c = el('div', { cls: 'card pad stack rc-live' }, [el('h3', { text: '🚚 กำลังวิ่ง' + (open._pending ? ' (รอส่ง)' : '') }), el('div', { text: jobWhat(open) }),
        el('div', { cls: 'rc-muted', text: 'วันที่ ' + thDate(open.job_date) + (n ? ' · จุดแวะ ' + n + ' จุด' : '') })]);
      c.appendChild(el('button', { cls: 'btn big block', type: 'button', text: '📍 แวะรับ/ส่งสินค้า (จุดแวะ)', on: { click: function () { S.target = open; S.draft = { material: '', note: '', photos: [] }; S.mode = 'stop'; render(); } } }));
      c.appendChild(el('button', { cls: 'btn big block primary', type: 'button', text: '✅ ปิดงาน', on: { click: function () { S.target = open; S.draft = { dest: DESTS.indexOf(open.dest) >= 0 ? open.dest : (open.job_type === 'รับสินค้า' ? 'โรงงาน' : ''), bill_no: '', note: '', photos_end: [] }; S.mode = 'close'; render(); } } }));
      if (canVoid(open)) c.appendChild(el('button', { cls: 'btn ghost block', type: 'button', text: 'ยกเลิกงานนี้ (ภายใน 30 นาที)', on: { click: function () { S.draft = { reason: '' }; S.mode = 'void'; S.target = open; render(); } } }));
      v.appendChild(c);
    } else {
      var g = el('div', { cls: 'rc-grid' });
      TYPES.forEach(function (t) { g.appendChild(el('button', { cls: 'btn big', type: 'button', text: t[1], on: { click: function () { newDraft(t[0]); } } })); });
      v.appendChild(el('div', { cls: 'card pad stack' }, [el('h3', { text: 'เริ่มงานใหม่' }), g]));
    }
    var today = bkkToday();
    var list = S.jobs.filter(function (j) { return j.job_date === today; }).concat(pv.rows.filter(function (r) { return r.job_date === today && !(open && r.id === open.id); }));
    var c2 = el('div', { cls: 'card pad', style: 'margin-top:12px' }, [el('h3', { text: 'งานวันนี้ (' + list.length + ' ใบ)' })]);
    list.forEach(function (j) { c2.appendChild(row(j)); });
    if (!list.length) c2.appendChild(el('p', { cls: 'hint', text: 'ยังไม่มีงานวันนี้' }));
    v.appendChild(c2);
  }

  // บอกแกนว่าร่างที่เปิดอยู่ถือรูป/งาน @ref อะไร (กันงานล้างรูปเก่าลบ และกันผลเปิดงานที่ฟอร์มตรึงไว้ถูกล้าง)
  RC.holdFn = function () {
    var ph = [], refs = [], d = S.draft;
    [d, d && d._close].forEach(function (x) { if (!x) return; ['photos', 'photos_end'].forEach(function (k) { (x[k] || []).forEach(function (p) { ph.push(p.id); }); }); });
    if (S.target && RC.isRef(S.target.id)) refs.push(S.target.id);
    return { photos: ph, refs: refs };
  };
  window.RCHome = {
    attach: function (el0, toastFn) {
      host = el0; toast = toastFn; start(function () { render(); });
      if (!window.RCHome._hooked) { window.RCHome._hooked = true; RC.on('queue', function () { if (host && !S.mode) render(); }); }
    },
    // ออกจากหน้าจอระหว่างกำลังบันทึก = ไม่ทิ้งร่าง/รูป (รูปกำลังเข้าคิว · ร่างค้างจะถูกล้างโดยงานล้างรูปเก่าในเครื่อง)
    detach: function () { stop(); host = null; if (!S.busy) { S.mode = null; S.target = null; discardDraft(); } },
    data: function (jobs, open) { S.jobs = jobs || []; S.open = open || []; if (!S.mode) render(); },
    render: render
  };
})();
