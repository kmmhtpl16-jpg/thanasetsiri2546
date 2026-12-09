/* rc-fuel.js — แท็บ "เติมน้ำมัน" + "ยอดของฉัน" ของคนขับ (ขั้น B3c · 26 พ.ย. 69)
   เติมน้ำมัน (กติกาแอปเดิม): เลือกที่เติม (ปั๊ม/ถังท่าทราย) ก่อน · กรอกลิตร + ราคาต่อลิตร → คิดยอดเงินให้ · ลิตร ≤ 600
     · ต้องมีเลขไมล์ · รูปใบเสร็จ/มิเตอร์ถัง ≥1 + รูปเลขไมล์ ≥1 · เลขไมล์น้อยกว่าครั้งก่อน = ตัวกลางตีกลับ (หน้าจอเตือนจากรายการของตัวเองก่อน)
   ยอดของฉัน: ค่าเที่ยว + เบี้ยเลี้ยง − หักวันลา จากตัวกลาง (my-earnings · สูตรเดียวกับหน้าเงินเดือน) + รายการงานของเดือน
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
  function addDays(d, n) { return new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
  function thDate(d) { var p = String(d || '').split('-'); return p.length === 3 ? Number(p[2]) + '/' + Number(p[1]) : ''; }
  function baht(st) { return (Number(st || 0) / 100).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  var TH_M = ['', 'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  function thMonth(ym) { var p = ym.split('-'); return TH_M[Number(p[1])] + ' ' + String(Number(p[0]) + 543).slice(2); }
  function geo() {
    return new Promise(function (res) {
      if (!navigator.geolocation) return res(null);
      var done = false, t = setTimeout(function () { if (!done) { done = true; res(null); } }, 10000);
      navigator.geolocation.getCurrentPosition(function (p) { if (done) return; done = true; clearTimeout(t); res({ lat: Math.round(p.coords.latitude * 1e6) / 1e6, lng: Math.round(p.coords.longitude * 1e6) / 1e6 }); },
        function () { if (done) return; done = true; clearTimeout(t); res(null); }, { enableHighAccuracy: true, timeout: 9000, maximumAge: 60000 });
    });
  }

  // ================= เติมน้ำมัน =================
  var F = { host: null, toast: function () {}, trucks: [], cfg: {}, fuels: [], draft: null, busy: false, unsub: [] };
  function fNewDraft() {
    var last = null; try { last = localStorage.getItem('rc.lasttruck'); } catch (e) {}
    F.draft = { source: '', truck_id: F.trucks.some(function (t) { return t.id === last; }) ? last : '', liters: '', price: '', odo: '', note: '', photos: [], photos_odo: [] };
  }
  function fStart() {
    fStop();
    var db = RC.db(), me = RC.me.emp;
    F.unsub.push(db.collection('rc_config').doc('driver_trucks').onSnapshot(function (s) { F.trucks = ((s.exists && s.data().items) || []).filter(function (t) { return t && t.active !== false; });
      // รายชื่อรถมา/เปลี่ยน: เติมเฉพาะรถตั้งต้นให้ร่างที่ยังไม่ได้เลือก (ไม่ล้างช่องอื่น/รูป)
      if (F.draft && !F.draft.truck_id) { var last = null; try { last = localStorage.getItem('rc.lasttruck'); } catch (e) {} if (F.trucks.some(function (t) { return t.id === last; })) F.draft.truck_id = last; }
      if (!F.busy && !(F.draft && F.draft._adding)) fRender(); }, function () {}));
    // ราคาตั้งต้น (ถ้าเจ้าของเปิดให้คนขับเห็น): driver_cfg.tank_price / fuel_price_latest (บาท) — ไม่มีก็ให้กรอกเอง
    F.unsub.push(db.collection('rc_config').doc('driver_cfg').onSnapshot(function (s) { F.cfg = s.exists ? s.data() : {}; }, function () {}));
    // รายการเติมของตัวเอง 30 วันล่าสุด (rules: คนขับอ่านได้เฉพาะ emp_id ตัวเอง)
    F.unsub.push(db.collection('rc_fuel').where('emp_id', '==', me).where('fuel_date', '>=', addDays(bkkToday(), -30)).onSnapshot(function (s) {
      F.fuels = s.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }).sort(function (a, b) { return (b.fuel_date + (b.created_at || '')).localeCompare(a.fuel_date + (a.created_at || '')); });
      if (!F.busy && !(F.draft && F.draft._adding)) fRender();
    }, function () {}));
  }
  function fStop() { F.unsub.forEach(function (f) { f(); }); F.unsub = []; }
  function lastOdo(truckId) {   // จากรายการของตัวเอง (ทั้งที่ส่งแล้วและที่ยังอยู่ในคิว) — ตัวกลางตรวจกับทุกคนอีกครั้ง
    var best = 0;
    F.fuels.forEach(function (f) { if (f.truck_id === truckId && !f.void && f.odo > best) best = f.odo; });
    RC.pending().forEach(function (p) { if (p.cmd === 'fuel-add' && p.body.truck_id === truckId && p.body.odo > best) best = p.body.odo; });
    return best;
  }
  function photoBox(d, key, label) {
    var list = el('div', { cls: 'rc-thumbs' });
    function paint() {
      list.textContent = '';
      d[key].forEach(function (p, i) { list.appendChild(el('div', { cls: 'rc-thumb' }, [el('img', { src: p.url, alt: 'รูปที่ ' + (i + 1) }), el('button', { cls: 'rc-x', text: '×', 'aria-label': 'ลบรูป', on: { click: function () { if (F.busy) return; RC.dropPhoto(p.id); d[key].splice(i, 1); paint(); } } })])); });
    }
    var inp = el('input', { type: 'file', accept: 'image/*', capture: 'environment', multiple: 'multiple', cls: 'hidden' });
    inp.addEventListener('change', function () {
      var files = Array.prototype.slice.call(inp.files || []); inp.value = '';
      d._adding = (d._adding || 0) + 1; fRender();
      files.reduce(function (p, f) { return p.then(function () { if (d[key].length >= 12) return; return RC.addPhoto(f).then(function (x) { if (F.draft !== d) { RC.dropPhoto(x.id); return; } d[key].push(x); paint(); }, function (e) { F.toast(e.message || 'เพิ่มรูปไม่ได้'); }); }); }, Promise.resolve())
        .then(function () { d._adding--; if (F.draft === d) fRender(); });
    });
    paint();
    return el('div', { cls: 'rc-photos' }, [el('div', { cls: 'hint', text: label }), list, el('button', { cls: 'btn block', type: 'button', text: '📷 ถ่ายรูป / เลือกรูป', disabled: F.busy, on: { click: function () { inp.click(); } } }), inp]);
  }
  function numIn(d, key, ph, mode) {
    var i = el('input', { type: 'text', inputmode: mode || 'decimal', placeholder: ph || '', cls: 'rc-in', maxlength: '12' });
    i.value = d[key] || ''; i.addEventListener('input', function () { d[key] = i.value.replace(/[^\d.]/g, ''); if (i.value !== d[key]) i.value = d[key]; paintCalc(); });
    return i;
  }
  var calcEl = null, odoEl = null;
  function money(d) {   // สตางค์ (จำนวนเต็ม) · ลิตรปัด 2 ตำแหน่ง ราคาปัด 2 ตำแหน่ง ยอด = ลิตร × ราคา ปัดเป็นสตางค์ (แบบแอปเดิม)
    var lit = Math.round((parseFloat(d.liters) || 0) * 100), pr = Math.round((parseFloat(d.price) || 0) * 100);
    return { lit100: lit, price_st: pr, amount_st: Math.round(lit * pr / 100) };
  }
  function paintCalc() {
    var d = F.draft; if (!d) return;
    if (calcEl) { var m = money(d); calcEl.textContent = m.amount_st > 0 ? 'ยอดรวม ' + baht(m.amount_st) + ' บาท' : 'ยอดรวม –'; }
    if (odoEl) {
      var prev = d.truck_id ? lastOdo(d.truck_id) : 0, cur = parseInt(d.odo, 10) || 0;
      odoEl.textContent = !d.truck_id ? 'เลือกรถก่อน' : prev ? 'ครั้งก่อน (ของคุณ) ' + prev.toLocaleString('th-TH') + (cur > prev ? ' · วิ่งมา ' + (cur - prev).toLocaleString('th-TH') + ' กม.' : '') : 'ยังไม่เคยบันทึกของคันนี้';
    }
  }
  function fRender() {
    var v = F.host; if (!v) return;
    if (!F.draft) fNewDraft();
    var d = F.draft; v.textContent = '';
    var c = el('div', { cls: 'card pad stack' }, [el('h3', { text: '⛽ บันทึกเติมน้ำมัน' })]);
    var chips = el('div', { cls: 'rc-grid' });
    [['pump', '⛽ ปั๊ม'], ['tank', '🛢️ ถังท่าทราย']].forEach(function (s) {
      chips.appendChild(el('button', { type: 'button', cls: 'btn big' + (d.source === s[0] ? ' primary' : ''), text: s[1], 'aria-pressed': d.source === s[0] ? 'true' : 'false', on: { click: function () {
        if (F.busy || d.source === s[0]) return;
        d.source = s[0];
        var p = s[0] === 'tank' ? F.cfg.tank_price : (F.cfg.fuel_price_latest != null ? F.cfg.fuel_price_latest : F.cfg.fuel_price_default);   // fuel_price_default = ค่าที่ตัวกลางเขียนลง driver_cfg
        if (p !== undefined && p !== null && p !== '' && !isNaN(parseFloat(p))) d.price = String(p);
        fRender();
      } } }));
    });
    c.appendChild(el('div', {}, [el('div', { cls: 'hint', text: 'เติมที่ไหน (ต้องเลือก)' }), chips]));
    var ts = el('select', { cls: 'rc-sel' }); ts.appendChild(el('option', { value: '', text: '— เลือกรถ —' }));
    F.trucks.forEach(function (t) { ts.appendChild(el('option', { value: t.id, text: t.plate || t.id })); });
    ts.value = d.truck_id || ''; ts.addEventListener('change', function () { d.truck_id = ts.value; try { localStorage.setItem('rc.lasttruck', ts.value); } catch (e) {} paintCalc(); });
    c.appendChild(el('label', { cls: 'rc-field' }, [el('span', { cls: 'hint', text: 'รถที่เติม' }), ts]));
    c.appendChild(el('label', { cls: 'rc-field' }, [el('span', { cls: 'hint', text: d.source === 'tank' ? 'จำนวนลิตร ตามมิเตอร์ถัง' : 'จำนวนลิตร ตามใบเสร็จ' }), numIn(d, 'liters', 'เช่น 45.5')]));
    c.appendChild(el('label', { cls: 'rc-field' }, [el('span', { cls: 'hint', text: 'ราคาต่อลิตร (บาท)' + (d.source === 'tank' ? ' — ราคาถังท่าทราย' : '') }), numIn(d, 'price', 'เช่น 31.94')]));
    calcEl = el('div', { cls: 'num', style: 'font-size:18px; font-weight:700' }); c.appendChild(calcEl);
    c.appendChild(el('label', { cls: 'rc-field' }, [el('span', { cls: 'hint', text: 'เลขไมล์ตอนเติม (ต้องใส่)' }), numIn(d, 'odo', 'เช่น 123456', 'numeric')]));
    odoEl = el('div', { cls: 'rc-muted' }); c.appendChild(odoEl);
    c.appendChild(photoBox(d, 'photos', (d.source === 'tank' ? 'รูปมิเตอร์ที่ถัง' : 'รูปใบเสร็จ / หน้าปั๊ม') + ' (ต้องมีอย่างน้อย 1 รูป)'));
    c.appendChild(photoBox(d, 'photos_odo', 'รูปเลขไมล์ (ต้องมีอย่างน้อย 1 รูป)'));
    var note = el('input', { type: 'text', cls: 'rc-in', maxlength: '500', placeholder: '' }); note.value = d.note || ''; note.addEventListener('input', function () { d.note = note.value; });
    c.appendChild(el('label', { cls: 'rc-field' }, [el('span', { cls: 'hint', text: 'หมายเหตุ (ถ้ามี)' }), note]));
    var adding = d._adding > 0;
    c.appendChild(el('button', { cls: 'btn big block primary', type: 'button', disabled: F.busy || adding, text: F.busy ? 'กำลังบันทึก…' : adding ? 'รอเก็บรูปสักครู่…' : '✓ บันทึกเติมน้ำมัน', on: { click: fSave } }));
    v.appendChild(c);
    paintCalc();
    // รายการล่าสุด (รวมที่ยังรอส่ง)
    var list = el('div', { cls: 'card pad', style: 'margin-top:12px' }, [el('h3', { text: 'เติมล่าสุดของฉัน (30 วัน)' })]);
    var rows = RC.pending().filter(function (p) { return p.cmd === 'fuel-add'; }).map(function (p) { return { fuel_date: bkkToday(), truck_id: p.body.truck_id, amount_st: p.body.amount_st, odo: p.body.odo, source: p.body.source, _pending: p.state === 'fail' ? 'ส่งไม่ผ่าน' : 'รอส่ง' }; }).concat(F.fuels);
    rows.slice(0, 30).forEach(function (f) {
      var t = F.trucks.find(function (x) { return x.id === f.truck_id; });
      list.appendChild(el('div', { cls: 'rc-row' }, [
        el('div', {}, [el('div', { text: (f.source === 'tank' ? '🛢️ ถัง' : '⛽ ปั๊ม') + ' · ' + (t ? t.plate : '') + ' · ไมล์ ' + Number(f.odo || 0).toLocaleString('th-TH') }), el('div', { cls: 'rc-muted', text: thDate(f.fuel_date) + (f.void ? ' · ยกเลิกแล้ว' : '') })]),
        el('div', { cls: 'num', text: f._pending || (baht(f.amount_st) + ' บาท') })]));
    });
    if (!rows.length) list.appendChild(el('p', { cls: 'hint', text: 'ยังไม่มีรายการ' }));
    v.appendChild(list);
  }
  function fSave() {
    var d = F.draft;
    if (F.busy || d._adding > 0) return;
    if (d.source !== 'pump' && d.source !== 'tank') return F.toast('เลือกก่อนว่าเติมที่ปั๊ม หรือถังท่าทราย');
    if (!d.truck_id) return F.toast('เลือกรถที่เติมก่อน');
    // ตัวเลขต้องเป็นทศนิยมไม่เกิน 2 ตำแหน่งทั้งข้อความ (กัน "45.5.9" ถูกอ่านเป็น 45.5 เงียบ ๆ)
    if (!/^\d+(\.\d{1,2})?$/.test(String(d.liters || ''))) return F.toast('จำนวนลิตรต้องเป็นตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง');
    if (!/^\d+(\.\d{1,2})?$/.test(String(d.price || ''))) return F.toast('ราคาต่อลิตรต้องเป็นตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง');
    var lit = parseFloat(d.liters), pr = parseFloat(d.price);
    if (!(lit > 0)) return F.toast('ใส่จำนวนลิตร' + (d.source === 'tank' ? 'ตามมิเตอร์ถัง' : 'ตามใบเสร็จ') + 'ก่อน');
    if (lit > 600) return F.toast('ลิตรเยอะผิดปกติ (' + lit + ') ช่องนี้กรอกลิตร ไม่ใช่ยอดเงิน');
    if (!(pr > 0) || pr > 1000) return F.toast('ใส่ราคาต่อลิตรก่อน');
    var odo = parseInt(d.odo, 10);
    if (!(odo > 0) || !/^\d+$/.test(String(d.odo))) return F.toast('ต้องกรอกเลขไมล์ (ตัวเลขล้วน)');
    var prev = lastOdo(d.truck_id);
    if (prev && odo < prev) return F.toast('เลขไมล์น้อยกว่าครั้งก่อน (' + prev.toLocaleString('th-TH') + ') ตรวจอีกที');
    if (!d.photos.length) return F.toast('ต้องแนบรูป' + (d.source === 'tank' ? 'มิเตอร์ถัง' : 'ใบเสร็จ') + 'อย่างน้อย 1 รูป');
    if (!d.photos_odo.length) return F.toast('ต้องแนบรูปเลขไมล์อย่างน้อย 1 รูป');
    var m = money(d);
    if (m.amount_st < 1) return F.toast('ยอดเงินคำนวณไม่ได้ ตรวจลิตร/ราคา');
    F.busy = true; fRender();
    geo().then(function (pos) {
      var b = { truck_id: d.truck_id, source: d.source, amount_st: m.amount_st, price_per_l_st: m.price_st, odo: odo,
        photos_receipt: d.photos.map(function (p) { return p.ref; }), photos_odo: d.photos_odo.map(function (p) { return p.ref; }) };
      if (String(d.note || '').trim()) b.note = d.note.trim();
      if (pos) { b.lat = pos.lat; b.lng = pos.lng; }
      RC.send('fuel-add', b, 'เติมน้ำมัน ' + (m.lit100 / 100) + ' ลิตร');
      F.busy = false; F.draft = null;
      F.toast('บันทึกแล้ว ' + (d.source === 'tank' ? (m.lit100 / 100) + ' ลิตร จากถังท่าทราย' : baht(m.amount_st) + ' บาท · ' + (m.lit100 / 100).toFixed(2) + ' ลิตร'));
      fRender();
    }).catch(function (e) { F.busy = false; F.toast(e && e.message || 'บันทึกไม่ได้'); fRender(); });
  }
  RC.on('sent', function (x) { if (x && x.item && x.item.cmd === 'fuel-add' && x.result && x.result.warn) F.toast('⚠️ ' + x.result.warn, 6000); });
  RC.on('queue', function () { if (F.host && !F.busy && !(F.draft && (F.draft._adding || F.draft.photos.length || F.draft.photos_odo.length || F.draft.liters))) fRender(); });

  window.RCFuel = {
    attach: function (host, toast) { F.host = host; F.toast = toast; fStart(); fRender(); },
    detach: function () { fStop(); F.host = null; if (F.draft && !F.busy) { F.draft.photos.concat(F.draft.photos_odo).forEach(function (p) { RC.dropPhoto(p.id); }); F.draft = null; } },
    render: fRender
  };
  // ร่างที่ถือรูปอยู่ — รวมกับของหน้าหลัก (กันงานล้างรูปเก่าในเครื่องลบ)
  var prevHold = RC.holdFn;
  RC.holdFn = function () {
    var h = prevHold ? prevHold() : { photos: [], refs: [] };
    if (F.draft) F.draft.photos.concat(F.draft.photos_odo).forEach(function (p) { h.photos.push(p.id); });
    return h;
  };

  // ================= ยอดของฉัน =================
  var Y = { host: null, ym: null, earn: {}, jobs: [], unsub: null, loading: false };
  function yListen() {
    if (Y.unsub) Y.unsub(); Y.unsub = null; Y.jobs = null;
    // ช่วงวันที่ของเดือน (แบบเดียวกับตัวกลางที่คิดยอดตาม job_date ไม่ใช่ช่อง ym)
    var m0 = Y.ym + '-01', m1 = Y.ym + '-31';
    Y.unsub = RC.db().collection('rc_jobs').where('emp_id', '==', RC.me.emp).where('job_date', '>=', m0).where('job_date', '<=', m1).onSnapshot(function (s) {
      Y.jobs = s.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }).filter(function (j) { return !j.void && j.status === 'done'; })
        .sort(function (a, b) { return (b.job_date + (b.created_at || '')).localeCompare(a.job_date + (a.created_at || '')); });
      yRender();
    }, function () { Y.jobs = []; yRender(); });
  }
  var lastLoad = {};
  function yLoad() {
    var ym = Y.ym;
    if (Y.earn[ym] && Y.earn[ym].ok && Date.now() - (lastLoad[ym] || 0) < 30000) { yRender(); return; }   // ไม่ดึงซ้ำถี่กว่า 30 วิ (ลดการอ่านที่ตัวกลาง)
    lastLoad[ym] = Date.now();
    Y.loading = true; yRender();
    RC.read('my-earnings', { ym: ym }).then(function (r) { if (Y.ym !== ym) return; Y.loading = false; Y.earn[ym] = r; yRender(); });
  }
  function tile(k, v, s, hero) { return el('div', { cls: 'tile' + (hero ? ' hero' : '') }, [el('div', { cls: 'k', text: k }), el('div', { cls: 'v num', text: v }), s ? el('div', { cls: 's', text: s }) : null]); }
  function yRender() {
    var v = Y.host; if (!v) return; v.textContent = '';
    var sel = el('select', { cls: 'rc-sel' }), t = bkkToday().slice(0, 7);
    for (var i = 0; i < 3; i++) { var d = new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 1 - i, 1)).toISOString().slice(0, 7); sel.appendChild(el('option', { value: d, text: thMonth(d) + (i === 0 ? ' (เดือนนี้)' : '') })); }
    sel.value = Y.ym; sel.addEventListener('change', function () { Y.ym = sel.value; yListen(); yLoad(); });
    v.appendChild(el('div', { cls: 'card pad' }, [el('label', { cls: 'rc-field' }, [el('span', { cls: 'hint', text: 'เดือน' }), sel])]));
    var r = Y.earn[Y.ym], tiles = el('div', { cls: 'tiles' });
    if (Y.loading && !r) tiles.appendChild(el('p', { cls: 'hint', text: 'กำลังโหลดยอด…' }));
    else if (!r || !r.ok) tiles.appendChild(el('div', {}, [el('p', { cls: 'hint', text: r && r.code === 'offline' ? 'ต้องต่อเน็ตเพื่อดูยอดเงิน' : 'ดูยอดไม่ได้ (' + ((r && r.error) || '') + ')' }), el('button', { cls: 'btn', text: 'ลองใหม่', on: { click: yLoad } })]));
    else {
      // เบี้ยเลี้ยงสุทธิ = เต็มตามวัน − หักวันลา (ให้ ค่าเที่ยว + เบี้ยเลี้ยงสุทธิ = รวมรับ ตรงกันบนจอ)
      var allowNet = Math.max(0, (r.allowanceSt || 0) - (r.deductSt || 0));
      tiles.appendChild(tile('รวมรับเดือนนี้', baht(r.totalSt), 'ค่าเที่ยว + เบี้ยเลี้ยง (ยอดจากระบบกลาง มีการปัดเศษ)', true));
      // ยอดที่เบิกแล้วของเดือนนี้ (จากหน้าเบิกเงินเดือนท่าทราย) แยก 2 บรรทัด · คุณหลิงเลือก 4 ธ.ค. 69
      var w = r.wd;
      if (w && w.linked) {
        tiles.appendChild(tile('เบิกกลางเดือน', baht(w.advanceSt), w.advanceN ? 'เบิกแล้ว ' + w.advanceN + ' ครั้งในเดือนนี้' : 'ยังไม่ได้เบิกเดือนนี้'));
        // จ่ายปิดงวด แยกงวดวันที่ 15 / งวดสิ้นเดือน (คุณหลิงขอ 4 ธ.ค. 69) · งวดที่ยังไม่จ่าย = บอกว่ายังไม่ปิด
        var s15 = w.settle15St || 0, sEnd = w.settleEndSt || 0, sOther = (w.settleSt || 0) - s15 - sEnd;
        tiles.appendChild(tile('จ่ายปิดงวด วันที่ 15', baht(s15), w.settle15N ? 'จ่ายแล้ว (งวด 1–15)' : 'ยังไม่ปิดงวดนี้'));
        tiles.appendChild(tile('จ่ายปิดงวด สิ้นเดือน', baht(sEnd), w.settleEndN ? 'จ่ายแล้ว (งวด 16–สิ้นเดือน)' : 'ยังไม่ปิดงวดนี้'));
        if (sOther > 0) tiles.appendChild(tile('จ่ายปิดงวด (ไม่ระบุงวด)', baht(sOther), 'สอบถามเจ้าของ'));
      } else tiles.appendChild(el('p', { cls: 'hint', text: w && w.linked === false ? 'ยอดเบิก: ยังไม่ได้จับคู่ชื่อกับหน้าเงินเดือน (แจ้งเจ้าของ)' : 'ยอดเบิก: ดูไม่ได้ตอนนี้ ลองใหม่ภายหลัง' }));
      tiles.appendChild(tile('ค่าเที่ยว', baht(r.jobPaySt), r.jobCount + ' งาน (ที่ใส่ราคาแล้ว)'));
      tiles.appendChild(tile('เบี้ยเลี้ยง', baht(allowNet), r.leaveDays ? 'เต็ม ' + baht(r.allowanceSt) + ' · ลา ' + r.leaveDays + ' วัน หัก ' + baht(r.deductSt) : 'ไม่มีวันลา'));
      var days = {}; (Y.jobs || []).forEach(function (j) { days[j.job_date] = 1; });
      tiles.appendChild(tile('วันที่ออกงาน', String(Object.keys(days).length), 'วันในเดือนนี้'));
    }
    v.appendChild(el('div', { cls: 'card pad', style: 'margin-top:12px' }, [tiles, el('p', { cls: 'rc-muted', text: 'ยอดคิดที่ระบบกลาง สูตรเดียวกับหน้าเงินเดือน · งานที่ยังรอใส่ราคายังไม่นับในค่าเที่ยว · ยอดเบิกมาจากหน้าเบิกเงินเดือนท่าทราย'})]));
    var list = el('div', { cls: 'card pad', style: 'margin-top:12px' }, [el('h3', { text: 'งานของเดือนนี้' })]);
    if (Y.jobs === null) list.appendChild(el('p', { cls: 'hint', text: 'กำลังโหลด…' }));
    else if (!Y.jobs.length) list.appendChild(el('p', { cls: 'hint', text: 'ยังไม่มีงานที่ปิดแล้ว' }));
    else Y.jobs.forEach(function (j) {
      var pay = j.priced ? baht((j.price_st || 0) + (j.stops_pay_st || 0) + (j.wait_pay_st || 0)) + ' บาท' : 'รอใส่ราคา';
      list.appendChild(el('div', { cls: 'rc-row' }, [el('div', {}, [el('div', { text: [j.job_type, j.material, j.dest || j.label].filter(Boolean).join(' · ') }), el('div', { cls: 'rc-muted', text: thDate(j.job_date) })]), el('div', { cls: 'num', text: pay })]));
    });
    v.appendChild(list);
  }
  window.RCMine = {
    attach: function (host) { Y.host = host; Y.ym = Y.ym || bkkToday().slice(0, 7); yListen(); yLoad(); },
    detach: function () { if (Y.unsub) Y.unsub(); Y.unsub = null; Y.host = null; Y.earn = {}; },
    refresh: function () { if (Y.host) yLoad(); }
  };
})();
