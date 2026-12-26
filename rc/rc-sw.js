// rc-sw.js — service worker ของแอปค่าเที่ยว (scope /rc/ เท่านั้น · 3 ธ.ค. 69) · ทำแค่ "แจ้งเตือนเด้ง" ไม่เก็บแคชหน้าเว็บ (แอปโหลดของใหม่จากเซิร์ฟเวอร์ทุกครั้งเหมือนเดิม)
// ข้อความมาจากตัวกลางแบบเข้ารหัส (Web Push) · บนจอขึ้นแค่หัวข้อ + ชื่อคนขับ/งาน (ไม่มีเงิน/PIN) · กดแล้วเปิดแอปที่ /rc/
'use strict';
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
function clip(s, n) { return String(s == null ? '' : s).slice(0, n); }
// Codex PUSH r13: หน้าเว็บจด "เครื่องที่เปิดแจ้งเตือนอยู่ในเบราว์เซอร์นี้" (dev) ไว้ใน Cache ของแอป · ลบทันทีที่กดปิด/ไม่ใช่ของล็อกอินนี้
// ข้อความที่ dev ไม่ตรง (ค้างจากก่อนปิด / ล็อกอินเดิม / อ่านค่าไม่ได้) = แสดงแบบไม่มีเนื้อหา (ไม่มีชื่อคนขับ) — ยังต้องแสดงอะไรสักอย่างเพราะเบราว์เซอร์บังคับ
var STATE_CACHE = 'rc-push-state', STATE_URL = './__push_dev';
// ค่าที่จด = JSON { u: ผู้ใช้, t: รหัสรอบการเปิด } · Codex PUSH r14: เทียบแค่ t (รหัสสุ่มใหม่ทุกครั้งที่กดเปิด) · rc-core ลบค่านี้ตอนออก/ถูกตัดสิทธิ์/คนอื่นเข้า
function enabledDev() {
  return caches.open(STATE_CACHE).then(function (c) { return c.match(STATE_URL); }).then(function (r) { return r ? r.text() : ''; })
    .then(function (s) { try { var o = JSON.parse(s); return o && typeof o.t === 'string' ? o.t : ''; } catch (x) { return ''; } }).catch(function () { return ''; });
}
// กดแล้วไปถึงเรื่องนั้น (คุณหลิงขอ 10 ธ.ค. 69): ปลายทางมาจาก tag เฉพาะ 4 แบบที่รู้จักเท่านั้น (ไม่รับ URL) · จดลง Cache ให้หน้าเว็บมาอ่านเอง (iPhone อาจเปิดแค่หน้าเดิมค้าง ไม่เปิดลิงก์ให้)
var NAV_RE = /^(?:req_[A-Za-z0-9_-]{20}|job_[0-9a-f]{8}|(?:new|slp)_[0-9a-f]{32})$/, NAV_URL = './__push_nav';
function navSave(tag) {
  return caches.open(STATE_CACHE).then(function (c) { return tag ? c.put(NAV_URL, new Response(JSON.stringify({ t: tag, at: Date.now() }))) : c.delete(NAV_URL); }).catch(function () {});
}
self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = {}; }
  if (!d || typeof d !== 'object') d = {};
  // ต้องแสดงแจ้งเตือนทุกครั้งที่ได้รับ (iPhone/Chrome บังคับ)
  e.waitUntil(enabledDev().then(function (dev) {
    var mine = typeof d.dev === 'string' && d.dev.length >= 16 && d.dev === dev;
    var title = mine ? clip(d.title || 'แอปค่าเที่ยว', 80) : 'แอปค่าเที่ยว';
    var body = mine ? clip(d.body, 200) : 'มีการแจ้งเตือน — เปิดแอปเพื่อดู';
    return self.registration.showNotification(title, { body: body, tag: mine ? clip(d.tag || 'rc', 40) : 'rc-hidden', icon: 'icon-192.png', badge: 'icon-192.png', data: { nav: mine && NAV_RE.test(String(d.tag || '')) ? String(d.tag) : '' } });
  }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var target = new URL('./', self.registration.scope).href;   // เปิดได้เฉพาะหน้าแอปนี้ (ไม่รับ URL จากข้อความ)
  var nav = e.notification.data && e.notification.data.nav, saved = navSave(typeof nav === 'string' && NAV_RE.test(nav) ? nav : '');
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].url.indexOf(target) === 0 && 'focus' in list[i]) {
        var w = list[i], tell = function () { return saved.then(function () { w.postMessage({ rcNav: 1 }); }); };
        return w.focus().then(tell, tell);
      }
    }
    return Promise.all([saved, self.clients.openWindow ? self.clients.openWindow(target) : null]);
  }));
});
