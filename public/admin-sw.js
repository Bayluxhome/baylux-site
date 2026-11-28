// Service worker приложения Baylux (T-20261129-06, этап 2: одно приложение для всех). Только уведомления:
// показать, открыть нужную страницу по нажатию, обновить подписку. Ничего не кэширует и не перехватывает
// запросы (обработчика fetch нет): офлайн-режима нет, на выдачу страниц и поисковики не влияет.
// Регистрируется только в установленном приложении, при включении уведомлений и в админке.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { try { d = { body: e.data.text() }; } catch (e2) { d = {}; } }
  const opts = { body: d.body || "", icon: "/admin-app/icon-192.png", badge: "/admin-app/badge-96.png", data: { url: d.url || "/" } };
  if (d.image && /^https:\/\//.test(d.image)) opts.image = d.image;
  if (d.tag) { opts.tag = d.tag; opts.renotify = true; }
  // Уведомление показываем всегда: iPhone отзывает подписку, если на сообщение не показано уведомление.
  e.waitUntil(self.registration.showNotification(d.title || "Baylux", opts));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "/", self.location.origin).href;
  const isAdmin = (u) => { try { return /\/admin(\/|$)/.test(new URL(u).pathname); } catch (err) { return false; } };
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    // Сначала окно того же раздела (админка к админке), иначе любое открытое окно приложения.
    const win = list.find((c) => isAdmin(c.url) === isAdmin(url)) || list[0] || null;
    if (win) {
      try { if (win.url !== url && win.navigate) await win.navigate(url); } catch (err) { /* окно не под управлением: откроем новое */ return self.clients.openWindow(url); }
      try { return await win.focus(); } catch (err) { /* откроем новое */ }
    }
    return self.clients.openWindow(url);
  })());
});

// Браузер сменил подписку: подписываемся заново и сообщаем серверу (cookie входа уходит с запросом;
// без входа сервер узнаёт устройство по прежнему адресу подписки).
self.addEventListener("pushsubscriptionchange", (e) => {
  e.waitUntil((async () => {
    try {
      const old = e.oldSubscription;
      let sub = e.newSubscription;
      if (!sub && old && old.options && old.options.applicationServerKey) sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: old.options.applicationServerKey });
      if (!sub) return;
      await fetch("/api/push", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "subscribe", sub: sub.toJSON(), old: old ? old.endpoint : "" }) });
    } catch (err) { /* подписку восстановит приложение при следующем открытии */ }
  })());
});
