// Service worker приложения админки Baylux (T-20261129-06). Только уведомления: показать, открыть
// нужную страницу по нажатию, обновить подписку. Ничего не кэширует и не перехватывает запросы
// (обработчика fetch нет): офлайн-режима нет, сайт для посетителей не затронут.
// Регистрируется только со страниц админки (components/AdminApp.jsx).
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { try { d = { body: e.data.text() }; } catch (e2) { d = {}; } }
  const opts = { body: d.body || "", icon: "/admin-app/icon-192.png", badge: "/admin-app/badge-96.png", data: { url: d.url || "/ru/admin/day" } };
  if (d.tag) { opts.tag = d.tag; opts.renotify = true; }
  // Уведомление показываем всегда: iPhone отзывает подписку, если на сообщение не показано уведомление.
  e.waitUntil(self.registration.showNotification(d.title || "Baylux", opts));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "/ru/admin/day", self.location.origin).href;
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const admin = list.find((c) => /\/admin(\/|$|\?)/.test(new URL(c.url).pathname)) || null;
    if (admin) {
      try { if (admin.url !== url && admin.navigate) await admin.navigate(url); } catch (err) { /* окно не под управлением: просто покажем его */ }
      try { return await admin.focus(); } catch (err) { /* откроем новое */ }
    }
    return self.clients.openWindow(url);
  })());
});

// Браузер сменил подписку: подписываемся заново и сообщаем серверу (cookie сотрудника уходит с запросом).
self.addEventListener("pushsubscriptionchange", (e) => {
  e.waitUntil((async () => {
    try {
      const old = e.oldSubscription;
      let sub = e.newSubscription;
      if (!sub && old && old.options && old.options.applicationServerKey) sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: old.options.applicationServerKey });
      if (!sub) return;
      await fetch("/api/admin/push", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "subscribe", sub: sub.toJSON() }) });
    } catch (err) { /* подписку восстановит страница админки при следующем открытии */ }
  })());
});
