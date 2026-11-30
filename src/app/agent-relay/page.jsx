"use client";
// 11.11: служебная страница-ретранслятор для агента. WhatsApp Web не пускает запросы на наш домен (CSP),
// поэтому вкладка WhatsApp открывает эту страницу через window.open и передаёт файл через postMessage;
// страница (уже с нашей админ-сессией) загружает его на сайт и возвращает ответ обратно.
//   голосовое: {blob, name}                        → /api/agent-audio → ответ {agentAudio}
//   фото (T-20261130-01): {photos: [Blob…], crm_id?} или {blob: картинка, crm_id?}
//                                                  → /api/agent-photo → ответ {agentPhoto}
// Повтор того же сообщения (агент шлёт его каждые 3 с до ответа) не загружает файл второй раз: возвращаем прежний ответ
// (после ошибки повтор загружает заново).
import { useEffect, useRef, useState } from "react";

const ORIGINS = ["https://web.whatsapp.com", "https://web.telegram.org"];
const isImg = (b) => b instanceof Blob && /^image\//.test(b.type || "");

export default function AgentRelay() {
  const [state, setState] = useState("ready");
  const job = useRef(null); // {promise, key}
  useEffect(() => {
    const onMsg = async (e) => {
      if (!ORIGINS.includes(e.origin) || !e.data) return;
      const d = e.data;
      const photos = Array.isArray(d.photos) ? d.photos.filter(isImg).slice(0, 5) : isImg(d.blob) ? [d.blob] : [];
      const isPhoto = photos.length > 0;
      if (!isPhoto && !(d.blob instanceof Blob)) return;
      if (!job.current) {
        setState("uploading");
        job.current = (async () => {
          try {
            const fd = new FormData();
            if (isPhoto) {
              photos.forEach((b, i) => fd.append("photo", b, `photo${i + 1}.${(b.type.split("/")[1] || "jpg").replace("jpeg", "jpg")}`));
              if (d.crm_id) fd.append("crm_id", String(d.crm_id));
              return await fetch("/api/agent-photo", { method: "POST", body: fd }).then((r) => r.json());
            }
            fd.append("audio", d.blob, d.name || "voice.ogg");
            return await fetch("/api/agent-audio", { method: "POST", body: fd }).then((r) => r.json());
          } catch (err) {
            return { ok: false, error: String((err && err.message) || err) };
          }
        })();
      }
      const res = await job.current;
      if (!res || !res.ok) job.current = null; // ошибка: следующий повтор пробует загрузить заново
      setState(res && res.ok ? "done" : "error");
      try { e.source.postMessage(isPhoto ? { agentPhoto: res } : { agentAudio: res }, e.origin); } catch {}
    };
    window.addEventListener("message", onMsg);
    try { window.opener && ORIGINS.forEach((o) => window.opener.postMessage({ agentRelayReady: true }, o)); } catch {}
    return () => window.removeEventListener("message", onMsg);
  }, []);
  return <div style={{ padding: 24, fontFamily: "sans-serif" }} data-relay-state={state}>agent relay: {state}</div>;
}
