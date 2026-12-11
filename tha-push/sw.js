// sw.js — ตัวรับแจ้งเตือนของโปรแกรมท่าทราย (11 ธ.ค. 69) · scope /tha-push/ เท่านั้น: ไม่คุมหน้าเว็บ ไม่เก็บแคช โปรแกรมโหลดของใหม่เหมือนเดิม
'use strict';
self.addEventListener('install', function () { self.skipWaiting(); });
function clip(s, n) { return String(s == null ? '' : s).slice(0, n); }
self.addEventListener('push', function (e) {
  var d = {}; try { d = e.data ? e.data.json() : {}; } catch (x) { d = {}; }
  if (!d || typeof d !== 'object') d = {};
  e.waitUntil(self.registration.showNotification(clip(d.title || 'ท่าทราย ธนเศรษฐ์ศิริ', 100), { body: clip(d.body || 'เปิดโปรแกรมเพื่อดู', 200), tag: clip(d.tag || 'tha', 60), icon: '/rc/icon-192.png', data: { id: typeof d.id === 'string' ? d.id.slice(0, 200) : '' } }));
});
// เปิดได้เฉพาะหน้าโปรแกรมนี้ · ส่งไปแค่เลขใบจ่าย (หน้าเว็บตรวจกับใบจ่ายในฐานอีกที)
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var id = (e.notification.data && e.notification.data.id) || '', url = '/' + (id ? '?slip=' + encodeURIComponent(id) : '');
  // จดไว้ให้หน้าเว็บอ่านเองด้วย: iPhone บางครั้งเปิดแค่หน้าเดิมที่ค้างอยู่ ไม่ส่งข้อความ/ลิงก์ให้ · แยกช่องต่อใบ = ล้างใบเก่าไม่โดนใบใหม่
  var saved = id ? caches.open('tha-push-nav').then(function (c) { return c.put('/tha-push/__nav/' + encodeURIComponent(id), new Response(JSON.stringify({ id: id, at: Date.now() }))); }).catch(function () {}) : Promise.resolve();
  e.waitUntil(saved.then(function () { return self.clients.matchAll({ type: 'window', includeUncontrolled: true }); }).then(function (list) {
    var w = list.filter(function (c) { var p = new URL(c.url).pathname; return (p === '/' || p === '/index.html') && 'focus' in c; })[0];
    if (!w) return self.clients.openWindow(url);
    var tell = function () { if (id) w.postMessage({ thaSlip: id }); };
    return w.focus().then(tell, function () { tell(); });
  }));
});
