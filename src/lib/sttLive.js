// Живая расшифровка голоса (T-20261129-10): браузер ↔ ElevenLabs Scribe Realtime по WebSocket.
// Ключа в браузере нет: сервер (/api/tati/stt-token) выдаёт одноразовый токен.
// Протокол сверен с документацией ElevenLabs 29.11.2026:
//   wss://api.elevenlabs.io/v1/speech-to-text/realtime?model_id=…&token=…&audio_format=pcm_16000&commit_strategy=vad
//   → { message_type:"input_audio_chunk", audio_base_64, commit? }
//   ← session_started | partial_transcript { text } | committed_transcript { text } | …ошибки с полем error
// Звук: PCM 16 бит, моно, 16 кГц, порциями около 0,25 с.
const WS_URL = "wss://api.elevenlabs.io/v1/speech-to-text/realtime";
const RATE = 16000;
const CHUNK = 4000;            // 0,25 с
const MAX_BUF = RATE * 15;     // до соединения держим не больше 15 с
const NOISE_RE = /\[[^\]\n]{0,40}\]|\((?:[a-zа-яё ]{2,30})\)|\*[^*\n]{1,30}\*/gi; // пометки звуков: (laughter), [music]

const clean = (s) => String(s || "").replace(NOISE_RE, " ").replace(/\s+/g, " ").trim();

export function liveSupported() {
  return typeof window !== "undefined" && !!window.WebSocket && !!(window.AudioContext || window.webkitAudioContext) && !!navigator.mediaDevices?.getUserMedia;
}

// Создавать прямо в обработчике нажатия (iPhone разрешает звук только по жесту).
export function createAudioCtx() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    const c = new AC();
    c.resume?.().catch?.(() => {});
    return c;
  } catch { return null; }
}

function b64(int16) {
  const u8 = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}

// tokenP: Promise → { token, model, lang } | null. silence — пауза в секундах, после которой фраза считается законченной.
// Запись идёт, пока вызывающий сам не вызовет stop() (Дмитрий 29.11 04:22: паузы в речи запись не обрывают,
// фразы после каждой паузы копятся в final).
// onText(final, partial) — на каждое обновление; onDone(text) — после stop(): весь текст (может быть пустым);
// onFail(code) — живая расшифровка не получилась (вызывающий откатывается на обычную запись).
export function startLive({ stream, ctx, tokenP, lang = "", silence = 1.5, onText, onDone, onFail }) {
  let ws = null, started = false, over = false, stopping = false;
  let fin = "", part = "";
  let buf = [];          // Int16Array-куски, ещё не отправленные
  let bufLen = 0;
  let src = null, proc = null, mute = null, wd = null, stopT = null;
  const ratio = ctx.sampleRate / RATE;
  let acc = 0, cnt = 0, phase = 0;

  function cleanup() {
    clearTimeout(wd); clearTimeout(stopT);
    try { if (proc) proc.onaudioprocess = null; src?.disconnect(); proc?.disconnect(); mute?.disconnect(); } catch { /* уже отключено */ }
    try { if (ws) { ws.onmessage = ws.onerror = ws.onclose = null; ws.close(); } } catch { /* уже закрыт */ }
  }
  function done() { if (over) return; over = true; cleanup(); onDone?.(clean((fin + " " + part).trim())); }
  function fail(code) {
    if (over) return; over = true; cleanup();
    // Если до сбоя уже есть распознанный текст и пользователь сам остановил запись, отдаём его.
    if (stopping && clean(fin + " " + part)) onDone?.(clean((fin + " " + part).trim())); else onFail?.(code);
  }

  function take(max) {
    const n = Math.min(bufLen, max);
    const out = new Int16Array(n);
    let o = 0;
    while (o < n) {
      const a = buf[0], need = n - o;
      if (a.length <= need) { out.set(a, o); o += a.length; buf.shift(); }
      else { out.set(a.subarray(0, need), o); buf[0] = a.subarray(need); o += need; }
    }
    bufLen -= n;
    return out;
  }
  function flush(commit) {
    if (!ws || ws.readyState !== 1 || !started) return;
    while (bufLen >= CHUNK) ws.send(JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: b64(take(RATE)) }));
    if (commit) {
      // Остаток + 0,2 с тишины, чтобы порция не была пустой.
      const rest = take(bufLen), last = new Int16Array(rest.length + RATE / 5);
      last.set(rest, 0);
      ws.send(JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: b64(last), commit: true }));
    }
  }

  if (!(ratio >= 1)) { setTimeout(() => fail("rate"), 0); return { stop() {} }; }
  try {
    src = ctx.createMediaStreamSource(stream);
    proc = ctx.createScriptProcessor(4096, 1, 1);
    mute = ctx.createGain(); mute.gain.value = 0;
    proc.onaudioprocess = (ev) => {
      if (over || stopping) return;
      const inp = ev.inputBuffer.getChannelData(0);
      const out = new Int16Array(Math.ceil(inp.length / ratio) + 1);
      let o = 0;
      for (let i = 0; i < inp.length; i++) {
        acc += inp[i]; cnt++; phase += 1;
        if (phase >= ratio) {
          const v = Math.max(-1, Math.min(1, acc / cnt));
          out[o++] = v < 0 ? v * 32768 : v * 32767;
          acc = 0; cnt = 0; phase -= ratio;
        }
      }
      buf.push(out.subarray(0, o)); bufLen += o;
      while (bufLen > MAX_BUF && buf.length > 1) { bufLen -= buf[0].length; buf.shift(); }
      flush(false);
    };
    src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
  } catch { setTimeout(() => fail("audio"), 0); return { stop() {} }; }

  wd = setTimeout(() => { if (!started) fail("connect"); }, 6000);

  Promise.resolve(tokenP).then((tk) => {
    if (over) return;
    if (!tk || !tk.token) { fail("token"); return; }
    const q = new URLSearchParams({ model_id: tk.model || "scribe_v2_realtime", token: tk.token, audio_format: "pcm_16000", commit_strategy: "vad", vad_silence_threshold_secs: String(silence) });
    if (tk.lang && lang) q.set("language_code", lang);
    try { ws = new WebSocket(WS_URL + "?" + q.toString()); } catch { fail("ws"); return; }
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      const type = String(m.message_type || "");
      if (type === "session_started") { started = true; clearTimeout(wd); flush(stopping); return; }
      if (type === "partial_transcript") { part = clean(m.text); onText?.(fin, part); return; }
      if (type === "committed_transcript" || type === "committed_transcript_with_timestamps") {
        const tx = clean(m.text);
        if (tx) { fin = (fin ? fin + " " : "") + tx; }
        part = ""; onText?.(fin, part);
        if (stopping) done(); // пауза в речи запись не заканчивает: ждём stop()
        return;
      }
      if (type === "warning") return;
      if (m.error || /error|exceeded|limited|throttled|overflow|exhausted|unaccepted/i.test(type)) fail(type || "error");
    };
    ws.onerror = () => fail("ws");
    ws.onclose = () => fail("closed");
  }).catch(() => fail("token"));

  return {
    // Пользователь сам остановил запись: досылаем остаток с commit и ждём окончательный текст не дольше 1,5 с.
    stop() {
      if (over || stopping) return;
      stopping = true;
      if (!started) { fail("early"); return; }
      try { flush(true); } catch { /* сокет уже закрыт */ }
      stopT = setTimeout(done, 1500);
    },
  };
}
