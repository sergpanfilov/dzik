// Dzik czyta — тренажёр осознанного чтения. Вход, ежедневная сессия из шагов, звёзды, уровни, свободная тренировка.
(() => {
  const C = window.DZIK_CONFIG, B = window.BACZEK, TEXTS = window.DZIK_TEXTS, COMMAS = window.DZIK_COMMAS, FLASH = window.DZIK_FLASH, FACTS = window.DZIK_FACTS;
  const DEMO = !!window.DZIK_DEMO || /[?&]demo/.test(location.search);
  const sb = !DEMO && window.supabase && C ? window.supabase.createClient(C.supabaseUrl, C.supabaseKey) : null;
  const $ = id => document.getElementById(id);
  const stage = $("stage");
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const dayKey = d => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
  const todayKey = () => dayKey(Date.now());
  const addDays = (k, n) => { const [y, m, d] = k.split("-").map(Number); return dayKey(new Date(y, m - 1, d + n)); };
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const seeded = s => { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return () => { h += 0x6D2B79F5; let t = Math.imul(h ^ (h >>> 15), 1 | h); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const words = s => s.split(/\s+/).filter(w => /[\p{L}\d]/u.test(w));
  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;

  // ---------- тексты интерфейса (польский) ----------
  const STEPS = [["pick", "Historia"], ["schulte", "Rozgrzewka"], ["read", "Czytanie"], ["quiz", "Pytania"], ["lead", "Czytanie na głos"], ["marks", "Znaki"], ["comma", "Przecinek"], ["order", "Kolejność"], ["flash", "Błysk słów"], ["done", "Koniec"]];
  const TYPE_PL = { fakt: "fakt", "szczegół": "szczegół", dlaczego: "dlaczego", "słowo": "słowo", znak: "znak" };

  // ---------- состояние ----------
  let user = null, role = null, nick = null, studentEmail = null;
  let sessions = [];      // все сессии ученицы (daily + free), по времени
  let settings = {};      // dzik_settings
  let cur = null;         // текущая сессия (строка) — daily или free
  let pig = null, miniPig = null;
  let readTimer = null, leadTimer = null, schulteTimer = null;

  // ---------- хранилище (Supabase или демо) ----------
  const demoKey = "dzik-demo";
  const db = {
    async loadAll() {
      if (DEMO) { const d = store.get(demoKey, { sessions: [], settings: {} }); sessions = d.sessions; settings = d.settings || {}; return; }
      const r = await sb.from("dzik_sessions").select("*").eq("email", studentEmail).order("created_at").limit(5000);
      sessions = r.error ? [] : r.data;
      const s = await sb.from("dzik_settings").select("*").eq("email", studentEmail).maybeSingle();
      settings = s.data || {};
    },
    async save(row) {
      row.updated_at = new Date().toISOString();
      if (DEMO) {
        const i = sessions.findIndex(s => s.day === row.day); if (i >= 0) sessions[i] = row; else sessions.push(row);
        store.set(demoKey, { sessions, settings }); return "ok";
      }
      const { id, user_id, email, created_at, ...ins } = row;
      const r = await sb.from("dzik_sessions").upsert({ ...ins, email: studentEmail }, { onConflict: "user_id,day" }).select().maybeSingle();
      if (r.error) { console.warn(r.error); setSaved("Nie udało się zapisać. Sprawdź internet."); return "err"; }
      if (r.data) { Object.assign(row, r.data); const i = sessions.findIndex(s => s.day === row.day); if (i >= 0) sessions[i] = row; else sessions.push(row); }
      setSaved("Zapisano ✓"); return "ok";
    }
  };
  function setSaved(t) { const el = document.querySelector(".saved"); if (el) el.textContent = t; }

  // ---------- вычисления: уровень, серия, звёзды ----------
  const daily = () => sessions.filter(s => s.mode === "daily");
  // За день может быть несколько историй: первая хранится с day = «2026-11-16», следующие — «2026-11-16/2», «/3»…
  const dk = s => s.day.slice(0, 10);
  const todays = () => daily().filter(s => dk(s) === todayKey());
  const doneDaily = () => daily().filter(s => s.done);
  const maxLevel = () => Math.max(...TEXTS.map(t => t.level));
  function levelNow() {
    let lvl = 1, up = 0, down = 0, from = null;
    if (settings.level_override) { lvl = settings.level_override; from = settings.level_override_at; }
    for (const s of doneDaily()) {
      if (from && s.updated_at && s.updated_at < from) continue;
      const c = s.comp == null ? 0 : s.comp;
      if (c >= 80) { up++; down = 0; } else if (c < 50) { down++; up = 0; } else { up = 0; down = 0; }
      if (up >= 3) { lvl = Math.min(maxLevel(), lvl + 1); up = 0; }
      if (down >= 2) { lvl = Math.max(1, lvl - 1); down = 0; }
    }
    return lvl;
  }
  // Серия дней: один пропуск в неделю не обнуляет («dzik odpoczywa»).
  function streak(from) {
    const days = new Set(doneDaily().map(dk)); let k = from || todayKey(); let n = 0, rests = [];
    if (!from && !days.has(k)) k = addDays(k, -1);
    while (true) {
      if (days.has(k)) { n++; k = addDays(k, -1); continue; }
      const recent = rests.filter(r => r > addDays(k, -7)).length;
      if (recent >= 1 || n === 0) break;
      rests.push(k); k = addDays(k, -1);
    }
    return { n, rests };
  }
  const totalStars = () => doneDaily().reduce((a, s) => a + (s.stars || 0), 0);
  // Для одёжек — лучшая серия за всё время: заработанная вещь не пропадает, если серия прервалась.
  const bestStreak = () => Math.max(0, ...[...new Set(doneDaily().map(dk))].map(d => streak(d).n));
  const stats = () => ({ stars: totalStars(), streak: bestStreak() });
  // Что сейчас надето: все открытые вещи, кроме снятых (список снятых хранится в этом браузере).
  function worn(st) {
    const off = store.get("dzik-off", []); const on = B.opened(st || stats()).filter(id => !off.includes(id));
    return on.filter(id => !(B.CLASH[id] || []).some(c => on.includes(c) && c > id));
  }
  const daysSince = () => { const d = doneDaily(); if (!d.length) return null; const last = dk(d[d.length - 1]); let n = 0, k = todayKey(); while (k > last && n < 60) { k = addDays(k, -1); n++; } return n; };
  function avgWpm() { const xs = doneDaily().filter(s => s.wpm && !s.too_fast).slice(-10); return xs.length ? Math.round(xs.reduce((a, s) => a + s.wpm, 0) / xs.length) : null; }
  function medianWpm() { const xs = doneDaily().filter(s => s.wpm).map(s => s.wpm).sort((a, b) => a - b); return xs.length ? xs[Math.floor(xs.length / 2)] : null; }

  // ---------- выбор текста дня ----------
  const textById = id => TEXTS.find(t => t.id === id) || (window.DZIK_CUSTOM || []).find(t => t.id === id);
  function candidates(level, day, skip = []) {
    const read = new Set(doneDaily().map(s => s.text_id).concat(skip));
    let pool = TEXTS.filter(t => t.level === level && !read.has(t.id));
    // сначала непрочитанные своего уровня, потом непрочитанные соседних, и только потом — по второму разу
    if (pool.length < 2) pool = pool.concat(TEXTS.filter(t => Math.abs(t.level - level) === 1 && !read.has(t.id)));
    if (pool.length < 2) pool = pool.concat(TEXTS.filter(t => t.level === level && !pool.includes(t) && !skip.includes(t.id)));
    if (!pool.length) pool = TEXTS.filter(t => t.level === level);
    const rnd = seeded(studentEmail + day); const arr = pool.slice().sort(() => rnd() - .5);
    const out = [arr[0]]; const other = arr.find(t => t.topic !== arr[0].topic) || arr[1]; if (other) out.push(other);
    return out;
  }

  // ---------- рендер общих частей ----------
  function render(html, compact) { stage.innerHTML = html; $("mascot").classList.toggle("compact", !!compact); window.scrollTo({ top: 0 }); }
  function say(text, sub) { $("bubble").innerHTML = esc(text) + (sub ? `<small>${esc(sub)}</small>` : ""); }
  function stepsBar(step) {
    if (isFree()) return `<div class="krok"><span class="muted small">Dodatkowe ćwiczenie</span></div>`;
    const chain = ["schulte", "read", "quiz", "lead", "marks", "comma", "order"].concat(flashOn() ? ["flash"] : []);
    const i = chain.indexOf(step); if (i < 0) return "";
    return `<div class="krok"><span class="kn">Krok ${i + 1} z ${chain.length}</span><span class="kt">${STEPS.find(s => s[0] === step)[1]}</span><span class="kbar"><i style="width:${Math.round((i + 1) / chain.length * 100)}%"></i></span></div>`;
  }
  const flashOn = () => settings.flash_on !== false && (doneDaily().length % 2 === 1 || (cur && cur.state.quiz && cur.state.quiz.pct >= 80));
  function renderAuth() {
    $("loginBtn").hidden = !!user || !sb; $("logoutBtn").hidden = true;
    $("who").hidden = !user; $("who").textContent = user ? (nick || "") : "";
  }
  const ICON = {
    sun: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>`,
    moon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg>`,
    sound: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"><path d="M4 9.5v5h3.5L13 19V5L7.5 9.5z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>`,
    mute: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"><path d="M4 9.5v5h3.5L13 19V5L7.5 9.5z"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5"/></svg>`
  };
  function applyFont() { document.documentElement.style.setProperty("--read-size", store.get("dzik-font", 24) + "px"); }
  function applyTheme() { const t = store.get("dzik-theme", null); if (t) document.documentElement.setAttribute("data-theme", t); else document.documentElement.removeAttribute("data-theme"); const dark = (t || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark"; $("themeBtn").innerHTML = dark ? ICON.moon : ICON.sun; }
  function applySound() { const on = store.get("dzik-sound", settings.sound_on !== false); B.setSound(on); $("soundBtn").innerHTML = on ? ICON.sound : ICON.mute; $("soundBtn").classList.toggle("off", !on); $("soundBtn").setAttribute("aria-pressed", on); }

  // ---------- тайная болтовня (talk.js): фразы открываются по звёздам, свежие звучат чаще ----------
  // talk() возвращает текст для облачка; исходная реплика остаётся в lastTalk, по ней speak() находит озвучку.
  let lastTalk = null;
  const MORE = window.DZIK_TALK_MORE || {};
  const fmt = line => nick ? line.replace("{n}", nick) : line.replace(/,? ?\{n\}/, "");
  function pickLine(pool) {
    if (!pool || !pool.length) return null;
    let line = pool[Math.floor(Math.random() * pool.length)];
    if (line === lastTalk && pool.length > 1) line = pool.find(x => x !== lastTalk);
    lastTalk = line; return fmt(line);
  }
  function talk(kind, chance) {
    if (Math.random() > (chance == null ? 1 : chance)) return null;
    const stars = totalStars(); const tiers = (window.DZIK_TALK || []).filter(t => stars >= t.stars && t[kind] && t[kind].length);
    if (!tiers.length) return null;
    return pickLine(Math.random() < .5 ? tiers[tiers.length - 1][kind] : tiers.flatMap(t => t[kind]));
  }
  // произнести последнюю выбранную реплику вслух (если она озвучена)
  function speak() { const a = lastTalk && (window.DZIK_TALK_AUDIO || {})[lastTalk]; if (a) B.speak(a.f, a.oink); }
  // ступень болтовни, перейдённая между двумя суммами звёзд
  const tierCrossed = (a, b) => (window.DZIK_TALK || []).some(t => t.stars > 0 && a < t.stars && b >= t.stars);

  // ---------- потеря темпа: долго без нажатий (кроме чтения и чтения на голос) или чтение затянулось ----------
  const SLOW_FACE = { dad: "wave", bored: "sleep", angry: "angry", stranger: "suspicious" };
  let shownStep = null, lastAct = Date.now(), nudges = 0, readWatch = null;
  ["pointerdown", "keydown"].forEach(ev => document.addEventListener(ev, () => { lastAct = Date.now(); }, true));
  document.addEventListener("visibilitychange", () => { lastAct = Date.now(); });
  function nudge() {
    const moods = Object.keys(MORE.slow || {}); if (!moods.length) return;
    const mood = moods[Math.floor(Math.random() * moods.length)]; const t = pickLine(MORE.slow[mood]); if (!t) return;
    nudges++; lastAct = Date.now(); pig.play(SLOW_FACE[mood]); say(t); speak();
    setTimeout(() => { if (pig) pig.idle(); }, 4500);
  }
  setInterval(() => {
    if (document.hidden || !shownStep || nudges >= 3) return;
    if (shownStep === "read") { if (readWatch && !readWatch.fired && Date.now() - readWatch.t0 > readWatch.limit) { readWatch.fired = true; nudge(); } return; }
    if (shownStep === "lead") return;
    if (Date.now() - lastAct > 40000) nudge();
  }, 5000);

  // ---------- ДОМ ----------
  function greeting() {
    const away = daysSince(); const h = new Date().getHours();
    if (away !== null && away >= 3) return { r: "angry", t: `${away} dni bez czytania?! Czekałem i czekałem.`, s: "Ale już jesteś. Chodź, poczytamy." };
    if (cur && !cur.done) return { r: "wave", t: "Mamy zaczętą sesję. Dokończymy?", s: "Zacząłem czekać na tym samym miejscu." };
    if (cur && cur.done) { const n = todays().filter(s => s.done).length; return { r: "wave", t: n > 1 ? `Już ${n} historie dzisiaj. Jestem dumny!` : "Dzisiejsza historia przeczytana. Jestem dumny!", s: "Chcesz jeszcze jedną? Bączek chętnie posłucha." }; }
    const st = streak().n; const chat = talk("hello", .6);
    if (chat) return { r: "wave", t: chat, speak: true, s: st >= 3 ? `Już ${st} dni z rzędu. Dziś czeka nowa historia.` : "Jedna sesja to około 12 minut." };
    if (st >= 3) return { r: "wave", t: `Cześć${nick ? ", " + nick : ""}! Już ${st} dni z rzędu.`, s: "Dziś czeka nowa historia." };
    return { r: "wave", t: h < 12 ? "Dzień dobry! Co dziś czytamy?" : "Cześć! Co dziś czytamy?", s: "Jedna sesja to około 12 minut." };
  }
  function home() {
    const st = stats(); const sk = streak();
    const todayDone = cur && cur.done, started = cur && !cur.done && cur.step && cur.step !== "pick";
    pig.base = "idle"; pig.wear(worn(st)); const g = greeting(); pig.play(g.r, null); say(g.t, g.s); if (g.speak) speak(); shownStep = null;
    const days = []; for (let i = 13; i >= 0; i--) { const k = addDays(todayKey(), -i); const on = doneDaily().some(s => dk(s) === k); days.push(`<i class="${on ? "on" : sk.rests.includes(k) ? "rest" : ""} ${k === todayKey() ? "today" : ""}" title="${k}"></i>`); }
    const opened = B.opened(st);
    const need = o => { const n = +o.how.match(/(\d+)/)[1]; const byDays = /dni/.test(o.how); const left = Math.max(0, n - (byDays ? sk.n : st.stars)); return byDays ? (left === 1 ? "jeszcze 1 dzień z rzędu" : `jeszcze ${left} dni z rzędu`) : `jeszcze ${left} ★`; };
    const wearing = worn(st);
    const acc = B.OUTFITS.map(o => { const has = opened.includes(o.id), w = wearing.includes(o.id);
      const inner = `<span class="pic"><img src="img/baczek/wear/${o.id}-t.webp" alt=""></span><b>${o.name}</b><span>${has ? (w ? "ma na sobie" : "w szafie") : need(o)}</span>`;
      return has ? `<button class="rew on ${w ? "worn" : "off"}" data-acc="${o.id}" aria-pressed="${w}">${inner}</button>` : `<div class="rew locked" data-acc="${o.id}">${inner}</div>`; }).join("");
    const read = doneDaily().slice().reverse();
    const stories = read.length ? read.slice(0, 12).map(s => { const t = textById(s.text_id); return t ? `<button class="story" data-free="${t.id}"><span class="t">${esc(t.title)}</span><span class="st">poziom ${t.level} · <b>${"★".repeat(s.stars || 0)}</b> ${s.stars || 0}/10</span></button>` : ""; }).join("") : `<p class="muted small">Tu pojawią się przeczytane historie.</p>`;
    render(`
      <section class="card hero">
        <div style="display:flex;flex-direction:column;gap:12px;min-width:0">
          <h2>${todayDone ? "Dziś już przeczytane! Może jeszcze jedna?" : started ? "Dokończmy dzisiejszą historię" : "Dzisiejsza historia czeka"}</h2>
          <div class="stats-row">
            <div class="stat"><b class="star">★ ${st.stars}</b><span>moje gwiazdki</span></div>
            <div class="stat"><b>${sk.n}</b><span>${sk.n === 1 ? "dzień" : "dni"} czytania z rzędu</span></div>
          </div>
          <div><p class="muted small" style="margin-bottom:4px">Moje dni czytania (ostatnie dwa tygodnie):</p><div class="trail" aria-label="Ostatnie 14 dni">${days.join("")}</div></div>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;align-items:stretch">
          <button class="go" id="goBtn">${todayDone ? "Jeszcze jedna historia!" : started ? "Czytamy dalej" : "Czytamy!"}</button>
          ${todayDone ? `<button class="ghost" id="extraBtn">Dodatkowe ćwiczenia</button>` : ""}
        </div>
      </section>
      <section class="card">
        <div class="sec-h"><h3>Rzeczy Bączka</h3><span class="muted small">${opened.length ? "dotknij, żeby założyć albo zdjąć" : "za gwiazdki i dni czytania"}</span></div>
        <div class="rewards">${acc}</div>
      </section>
      <section class="card">
        <div class="sec-h"><h3>Moje historie</h3>${role === "viewer" ? `<a class="small muted" href="rodzice.html">Strona rodzica →</a>` : ""}</div>
        <div class="stories">${stories}</div>
      </section>
      <p class="saved"></p>`);
    $("goBtn").addEventListener("click", startDaily);
    if ($("extraBtn")) $("extraBtn").addEventListener("click", () => freeMenu());
    stage.querySelectorAll("[data-free]").forEach(b => b.addEventListener("click", () => freeMenu(b.dataset.free)));
    stage.querySelectorAll("button.rew").forEach(b => b.addEventListener("click", () => toggleWear(b.dataset.acc)));
  }
  // надеть или снять одну вещь; шапку и венок вместе не носят — надетая вытесняет другую
  function toggleWear(id) {
    let off = store.get("dzik-off", []); const nowOn = worn().includes(id);
    if (nowOn) off = off.concat(id); else { off = off.filter(x => x !== id).concat(B.CLASH[id] || []); }
    store.set("dzik-off", [...new Set(off)]); B.sfx.tap();
    const w = worn(); pig.wear(w); pig.idle();
    const o = B.OUTFITS.find(x => x.id === id);
    const said = pickLine((nowOn ? MORE.wearOff : MORE.wearOn || {})[id]);
    say(said || (nowOn ? `Zdejmuję: ${o.name}.` : `Zakładam: ${o.name}!`), nowOn ? "Poleży w szafie." : "Jak wyglądam?"); if (said) speak();
    stage.querySelectorAll("button.rew").forEach(b => { const on = w.includes(b.dataset.acc); b.classList.toggle("worn", on); b.classList.toggle("off", !on); b.setAttribute("aria-pressed", on); b.querySelector("span:last-child").textContent = on ? "ma na sobie" : "w szafie"; });
  }

  // ---------- СЕССИЯ ----------
  async function startDaily() {
    if (!cur || cur.done) {
      const n = todays().length;
      cur = { day: n ? `${todayKey()}/${n + 1}` : todayKey(), mode: "daily", level: levelNow(), step: "pick", done: false, state: {} };
    }
    goStep(cur.step || "pick");
  }
  async function setStep(step, patch) {
    cur.step = step; if (patch) Object.assign(cur.state, patch);
    await db.save(cur);
    goStep(step);
  }
  function goStep(step) {
    clearInterval(readTimer); clearInterval(leadTimer); clearInterval(schulteTimer);
    pig.base = "idle"; pig.idle(); shownStep = step; lastAct = Date.now(); nudges = 0; readWatch = null;
    const fn = { pick, schulte, read, quiz, lead, marks, comma, order, flash, done: finish, freedone: finishFree }[step];
    if (fn) fn(); else home();
  }
  const text = () => textById(cur.text_id);
  const isFree = () => cur.mode === "free";
  // следующий шаг в ежедневной сессии; в свободной тренировке — только выбранный модуль
  function next(after) {
    if (isFree()) return "freedone";
    const chain = ["pick", "schulte", "read", "quiz", "lead", "marks", "comma", "order", flashOn() ? "flash" : null, "done"].filter(Boolean);
    return chain[chain.indexOf(after) + 1];
  }

  // выбор текста дня
  function pick() {
    const lvl = cur.level || levelNow(); const opts = candidates(lvl, cur.day, cur.state.skip);
    say("Którą historię dziś czytamy?", "Wybierz jedną. Druga poczeka na później.");
    render(`<section class="card">${stepsBar("pick")}<h2>Poziom ${lvl}</h2><div class="choices">${opts.map(t => `<button class="choice" data-id="${t.id}"><span class="t">${esc(t.title)}</span><span class="m">${words(t.body).length} słów · ${esc(t.topic)}</span></button>`).join("")}</div></section>`, true);
    stage.querySelectorAll(".choice").forEach(b => b.addEventListener("click", () => { B.sfx.tap(); cur.text_id = b.dataset.id; cur.level = lvl; setStep(cur.state.schulte ? "read" : next("pick")); }));
  }

  // модуль 1: Шульте
  function schulte() {
    const lvl = cur.level || 1; const letters = lvl >= 3 && Math.random() < .5; const twoColor = lvl >= 5 && Math.random() < .5;
    const L = "AĄBCĆDEĘFGHIJKLŁMNŃOÓPRSŚTUWYZ".slice(0, 25).split("");
    const items = letters ? L : Array.from({ length: 25 }, (_, i) => i + 1);
    const cells = shuffle(items.map((v, i) => ({ v, i })));
    let k = 0, errors = 0, t0 = 0, started = false;
    say(letters ? "Rozgrzewka: klikaj litery w kolejności alfabetu: A, Ą, B, C… aż do końca." : "Rozgrzewka: klikaj liczby po kolei: 1, 2, 3… aż do 25.", "Patrz cały czas na wyróżnioną zieloną kratkę w środku, a liczb szukaj kątem oka. To ćwiczy szerokie pole widzenia.");
    render(`<section class="card schulte-wrap">${stepsBar("schulte")}<div class="row sp" style="width:100%"><span class="timer" id="tm">0.0 s</span><span class="muted small">pomyłki: <b id="er">0</b></span></div>
      <div class="schulte" id="grid">${cells.map((c, p) => `<button data-i="${c.i}" class="${p === 12 ? "center" : ""}">${c.v}</button>`).join("")}</div>
      <button class="go" id="skip" hidden>Dalej</button></section>`, true);
    const tick = () => { $("tm").textContent = ((performance.now() - t0) / 1000).toFixed(1) + " s"; };
    stage.querySelectorAll("#grid button").forEach(b => b.addEventListener("click", () => {
      if (!started) { started = true; t0 = performance.now(); schulteTimer = setInterval(tick, 100); }
      if (+b.dataset.i === k) { b.classList.add("hit"); k++; B.sfx.tap(); if (k === 25) finishS(); }
      else { errors++; $("er").textContent = errors; b.classList.add("miss"); setTimeout(() => b.classList.remove("miss"), 300); }
    }));
    setTimeout(() => { if (k < 25) { $("skip").hidden = false; } }, 90000);
    $("skip").addEventListener("click", finishS);
    function finishS() {
      clearInterval(schulteTimer); const sec = started ? Math.round((performance.now() - t0) / 10) / 100 : 0;
      const best = daily().reduce((m, s) => s.state && s.state.schulte && s.state.schulte.sec && s.state.schulte.done ? Math.min(m, s.state.schulte.sec) : m, Infinity);
      const rec = k === 25 && sec < best;
      pig.play(rec ? "wow" : "smile", "schulte"); say(rec ? `Nowy rekord: ${sec} s!` : `${sec} s, pomyłek: ${errors}.`, "Oczy rozgrzane. Teraz tekst.");
      stage.querySelectorAll("#grid button").forEach(b => b.disabled = true);
      const go = $("skip"); go.hidden = false; go.textContent = "Dalej"; go.replaceWith(go.cloneNode(true));
      $("skip").addEventListener("click", () => setStep(next("schulte"), { schulte: { sec, errors, done: k === 25, letters } }));
    }
  }

  // модуль 2: чтение на время
  function read() {
    const t = text(); const n = words(t.body).length; let t0 = 0, acc = 0, running = false;
    say("Naciśnij Start i przeczytaj uważnie, w swoim tempie.", "Potem schowam tekst i zadam pytania, więc zapamiętuj.");
    render(`<section class="card">${stepsBar("read")}<div class="text-head"><h2>${esc(t.title)}</h2><span class="muted small">${n} słów · poziom ${t.level}</span></div>
      <div class="reading blur" id="rd">${esc(t.body)}</div>
      <div class="btns"><button class="go" id="startBtn">Start</button><button class="go warm" id="doneBtn" hidden>Przeczytałam</button><span class="muted small" id="waitNote" hidden>Przycisk „Przeczytałam” pojawi się za chwilę.</span><span id="tm" hidden></span></div></section>`, true);
    $("startBtn").addEventListener("click", () => { $("rd").classList.remove("blur"); $("startBtn").hidden = true; $("waitNote").hidden = false; t0 = performance.now(); running = true;
      // кнопка появляется не раньше, чем текст можно прочесть на пороге «слишком быстро» (решение родителя 26.12.2026)
      readTimer = setTimeout(() => { if ($("doneBtn")) { $("waitNote").hidden = true; $("doneBtn").hidden = false; } }, Math.ceil(n / (settings.fast_wpm || 400) * 60 + 1) * 1000);
      readWatch = { t0: Date.now(), limit: Math.max(60, 2.2 * n / (avgWpm() || 60) * 60) * 1000, fired: false }; say("Czytam razem z tobą. Kiedy skończysz, naciśnij „Przeczytałam”.", "Nie spiesz się: liczy się to, co zapamiętasz."); });
    $("doneBtn").addEventListener("click", () => {
      acc += performance.now() - t0; running = false; clearInterval(readTimer);
      const sec = Math.max(1, Math.round(acc / 1000)); const wpm = Math.round(n / (sec / 60));
      const thr = settings.fast_wpm || 400; const r = cur.state.read || {};
      if (thr && wpm > thr && !r.asked) {
        cur.state.read = { asked: true, sec, wpm }; pig.play("suspicious"); say("Czy na pewno wszystko przeczytałaś?", `${wpm} słów na minutę to bardzo szybko.`);
        $("rd").classList.add("blur");
        stage.querySelector(".btns").innerHTML = `<button class="ghost" id="yes">Tak, wszystko</button><button class="go" id="again">Przeczytam jeszcze raz</button>`;
        $("yes").addEventListener("click", () => setStep(next("read"), { read: { sec, wpm, tooFast: true, asked: true } }));
        $("again").addEventListener("click", () => { $("rd").classList.remove("blur"); stage.querySelector(".btns").innerHTML = `<button class="go warm" id="doneBtn2">Przeczytałam</button>`; t0 = performance.now(); running = true;
          $("doneBtn2").addEventListener("click", () => { acc += performance.now() - t0; const sec2 = Math.max(1, Math.round(acc / 1000)); setStep(next("read"), { read: { sec: sec2, wpm: Math.round(n / (sec2 / 60)), tooFast: true, reread: true, asked: true } }); }); });
        return;
      }
      pig.play("smile"); setStep(next("read"), { read: { sec, wpm, tooFast: !!(thr && wpm > thr), asked: !!r.asked } });
    });
  }

  // модуль 2: вопросы
  function quiz() {
    const t = text(); const q = cur.state.quiz || { answers: [] }; cur.state.quiz = q;
    const i = q.answers.length;
    if (i >= t.questions.length) return quizDone();
    const Q = t.questions[i]; const opts = shuffle(Q.a.map((a, k) => ({ a, k }))); let peeked = false, answered = false;
    say(i === 0 ? "Teraz pytania. Tekst jest schowany." : ["Następne.", "Dalej!", "Jeszcze jedno.", "Ostatnie?"][i % 4], "Możesz raz podejrzeć tekst, ale wtedy pół gwiazdki.");
    render(`<section class="card">${stepsBar("quiz")}<div class="progress">${t.questions.map((_, k) => `<i class="${k < i ? (q.answers[k].ok ? (q.answers[k].peek ? "half" : "on") : "bad") : ""}"></i>`).join("")}</div>
      <p class="muted small">Pytanie ${i + 1} z ${t.questions.length} · ${TYPE_PL[Q.type] || Q.type}</p>
      <p class="quiz-q">${esc(Q.q)}</p>
      <div class="peek-box" id="peek" hidden><div class="reading" style="font-size:calc(var(--read-size)*.75)">${esc(t.body)}</div></div>
      <div class="opts">${opts.map((o, k) => `<button class="opt" data-k="${o.k}"><span class="k">${"ABC"[k]}</span><span>${esc(o.a)}</span></button>`).join("")}</div>
      <div class="btns sp"><button class="ghost peek" id="peekBtn">Podejrzyj tekst (raz)</button><button class="go" id="nextBtn" hidden>Dalej</button></div></section>`, true);
    $("peekBtn").addEventListener("click", () => { peeked = true; $("peek").hidden = false; $("peekBtn").disabled = true; $("peekBtn").textContent = "Podejrzane: pół gwiazdki"; });
    stage.querySelectorAll(".opt").forEach(b => b.addEventListener("click", () => {
      if (answered) return; answered = true; const ok = b.dataset.k === "0";
      stage.querySelectorAll(".opt").forEach(x => { x.disabled = true; if (x.dataset.k === "0") x.classList.add("right"); });
      if (!ok) b.classList.add("wrong");
      q.answers.push({ i, type: Q.type, ok, peek: peeked, chosen: +b.dataset.k });
      if (ok) { pig.play("happy", "quiz"); const chat = peeked ? null : talk("right", .4); say(peeked ? "Dobrze, choć z podglądem." : chat || ["Dobrze!", "Tak jest!", "Brawo!", "Świetnie!"][i % 4]); if (chat) speak(); }
      else { pig.play("oops", "quiz"); say("Nie tym razem. Prawidłowa odpowiedź jest podświetlona.", "Spróbuj zapamiętać."); }
      $("peek").hidden = true; $("peekBtn").hidden = true; $("nextBtn").hidden = false;
    }));
    $("nextBtn").addEventListener("click", async () => { await db.save(cur); quiz(); });
  }
  function quizDone() {
    const q = cur.state.quiz; const pts = q.answers.reduce((a, x) => a + (x.ok ? (x.peek ? .5 : 1) : 0), 0);
    q.pct = Math.round(pts / q.answers.length * 100);
    if (skipped()) return warning();
    setStep(next("quiz"));
  }
  // Предупреждение (решение родителя 26.12.2026): похоже, что текст не прочитан. Нужны оба признака сразу —
  // чтение быстрее 250 слов в минуту и не больше трёх верных ответов из пяти.
  const skipped = () => !isFree() && cur.state.read && cur.state.read.wpm > 250 && cur.state.quiz.pct <= 60;
  function warning() {
    const r = cur.state.read, q = cur.state.quiz, ok = q.answers.filter(a => a.ok).length;
    const note = choice => (cur.state.warns || []).concat({ text: cur.text_id, sec: r.sec, wpm: r.wpm, pct: q.pct, choice });
    pig.play("suspicious"); say("Hm… Wygląda na to, że oszukujesz.", "Porozmawiaj o tym z tatą albo zrób lekcję od nowa.");
    render(`<section class="card res"><h2>Co robimy?</h2>
      <p>Historia ma ${words(text().body).length} słów, a czytanie trwało ${r.sec} s. Dobre odpowiedzi: ${ok} z ${q.answers.length}.</p>
      <div class="btns"><button class="go" id="againBtn">Zrobię lekcję od nowa</button><button class="ghost" id="dadBtn">Porozmawiam z tatą</button></div>
      <p class="muted small">Od nowa będzie z inną historią, bo odpowiedzi do tej już znasz.</p><p class="saved"></p></section>`, true);
    $("againBtn").addEventListener("click", () => {
      const s = cur.state; cur.state = { schulte: s.schulte, warns: note("again"), skip: (s.skip || []).concat(cur.text_id) }; cur.text_id = null; setStep("pick");
    });
    $("dadBtn").addEventListener("click", () => setStep(next("quiz"), { warns: note("dad") }));
  }

  // модуль 3а: чтение с ведущей подсветкой
  function lead() {
    const t = text(); const wpm = settings.lead_wpm || 90; const iv = 60000 / wpm;
    const toks = t.body.split(/(\s+)/).map(x => x);  // слова и пробелы/переносы
    const html = toks.map((x, i) => /\s/.test(x) ? x : `<span class="w ${/[?]”?$/.test(x) ? "mark q" : /[!]”?$/.test(x) ? "mark e" : ""}" data-i="${i}">${esc(x)}</span>`).join("");
    say("Teraz czytaj na głos razem ze mną.", "Na przecinku krótki oddech, na kropce dłuższy, przy pytajniku głos idzie do góry.");
    render(`<section class="card">${stepsBar("lead")}<div class="text-head"><h2>Czytaj na głos razem ze mną</h2><span class="muted small">${esc(t.title)}</span></div>
      <div class="reading" id="rd">${html}</div>
      <div class="btns"><button class="go" id="startBtn">Start</button><button class="ghost" id="pauseBtn" hidden>Pauza</button><button class="go" id="doneBtn" hidden>Gotowe</button></section>`, true);
    const spans = Array.from(stage.querySelectorAll(".w")); let i = -1, paused = false;
    function stepLead() {
      if (paused) return;
      if (i >= 0) spans[i].classList.remove("lit", "pause");
      i++; if (i >= spans.length) { clearInterval(leadTimer); $("doneBtn").hidden = false; $("pauseBtn").hidden = true; pig.play("smile"); say("Cały tekst z rytmem. Teraz postaw znaki."); return; }
      const w = spans[i]; w.classList.add("lit"); const txt = w.textContent;
      let extra = 0; if (/[,;:]”?$/.test(txt)) extra = .7; else if (/[.!?…]”?$/.test(txt)) extra = 1.5; else if (txt === "–") extra = .6;
      if (extra) w.classList.add("pause");
      clearInterval(leadTimer); leadTimer = setInterval(stepLead, iv * (1 + extra));
      if (i % 12 === 0) w.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    $("startBtn").addEventListener("click", () => { $("startBtn").hidden = true; $("pauseBtn").hidden = false; leadTimer = setInterval(stepLead, iv); });
    $("pauseBtn").addEventListener("click", () => { paused = !paused; $("pauseBtn").textContent = paused ? "Dalej" : "Pauza"; if (!paused) stepLead(); });
    $("doneBtn").addEventListener("click", () => setStep(next("lead"), { lead: { done: true, wpm } }));
  }

  // модуль 3б: «Postaw znak» — пропуски знаков, строится из текста
  function sentencesOf(body) {
    const out = [];
    body.split(/\n+/).forEach(line => {
      line = line.replace(/^–\s*/, "");
      line.split(/(?<=[.!?])\s+(?=[A-ZĄĆĘŁŃÓŚŹŻ„])/).forEach(s => {
        s = s.trim(); const n = words(s).length;
        if (n < 4 || n > 14 || /[„”–…:;]/.test(s) || !/[.!?]$/.test(s)) return; out.push(s);
      });
    });
    return out;
  }
  function makeMarks(body, n, rnd) {
    const ss = sentencesOf(body); const chosen = []; const step = Math.max(1, Math.floor(ss.length / n));
    for (let i = 0; i < ss.length && chosen.length < n; i += step) chosen.push(ss[i]);
    return chosen.map(s => {
      const ws = s.split(" "); const blanks = []; const last = ws.length - 1;
      blanks.push({ after: last, ans: ws[last].slice(-1) }); ws[last] = ws[last].slice(0, -1);
      const commas = ws.map((w, i) => w.endsWith(",") ? i : -1).filter(i => i >= 0);
      if (commas.length) { const i = commas[Math.floor(rnd() * commas.length)]; ws[i] = ws[i].slice(0, -1); blanks.push({ after: i, ans: "," }); }
      if (rnd() < .6 && ws.length > 4) {
        const used = new Set(blanks.map(b => b.after)); let tries = 0;
        while (tries++ < 10) { const i = 1 + Math.floor(rnd() * (ws.length - 3)); if (!used.has(i) && !used.has(i - 1) && !used.has(i + 1) && !ws[i].endsWith(",")) { blanks.push({ after: i, ans: "" }); break; } }
      }
      return { words: ws, blanks: blanks.sort((a, b) => a.after - b.after) };
    });
  }
  function marks() {
    const t = text(); const rnd = seeded(cur.day + t.id); const items = makeMarks(t.body, 4, rnd);
    const total = items.reduce((a, it) => a + it.blanks.length, 0); const fill = {}; let active = null;
    say("W tych zdaniach zgubiły się znaki. Postaw je z powrotem.", "Kliknij puste pole, potem znak na dole: kropkę, przecinek, pytajnik, wykrzyknik albo „nic”.");
    render(`<section class="card">${stepsBar("marks")}${items.map((it, s) => `<p class="marks-s" data-s="${s}">${it.words.map((w, i) => { const b = it.blanks.find(b => b.after === i); return esc(w) + (b ? `<button class="blank" data-b="${s}-${i}" aria-label="znak"></button>` : "") + " "; }).join("")}</p>`).join("")}
      <div class="palette">${[",", ".", "?", "!"].map(m => `<button data-m="${m}">${m}</button>`).join("")}<button data-m="" class="nic">nic</button></div>
      <div class="btns"><button class="go" id="checkBtn">Sprawdź</button><button class="go" id="nextBtn" hidden>Dalej</button></div></section>`, true);
    const blanks = Array.from(stage.querySelectorAll(".blank"));
    const setActive = b => { blanks.forEach(x => x.classList.remove("active")); active = b; if (b) b.classList.add("active"); };
    const firstEmpty = () => blanks.find(b => !(b.dataset.b in fill));
    setActive(firstEmpty());
    blanks.forEach(b => b.addEventListener("click", () => setActive(b)));
    stage.querySelectorAll(".palette button").forEach(p => p.addEventListener("click", () => {
      if (!active) return; const m = p.dataset.m; fill[active.dataset.b] = m; active.textContent = m || "·"; active.classList.add("filled"); B.sfx.tap();
      setActive(firstEmpty() || null);
    }));
    $("checkBtn").addEventListener("click", () => {
      const empty = firstEmpty(); if (empty) { setActive(empty); blanks.filter(b => !(b.dataset.b in fill)).forEach(b => { b.classList.add("wrong"); setTimeout(() => b.classList.remove("wrong"), 900); }); say("Zostały puste pola.", "Kliknij puste pole, a potem znak na dole. Jeśli nic nie pasuje, wybierz „nic”."); return; }
      let ok = 0; const wrongMarks = [];
      items.forEach((it, s) => it.blanks.forEach(b => { const el = stage.querySelector(`[data-b="${s}-${b.after}"]`); const got = fill[`${s}-${b.after}`]; const good = got === b.ans; if (good) ok++; else wrongMarks.push(b.ans || "nic"); el.classList.add(good ? "right" : "wrong"); if (!good) el.textContent = b.ans || "·"; }));
      stage.querySelector(".palette").hidden = true; $("checkBtn").hidden = true; $("nextBtn").hidden = false;
      const p = pct(ok, total); pig.play(p >= 80 ? "happy" : "oops", "marks"); say(p >= 80 ? `Znaki na miejscu: ${ok} z ${total}.` : `${ok} z ${total}. Poprawne znaki są pokazane.`, p >= 80 ? "" : "Kropka kończy myśl, przecinek robi oddech.");
      cur.state.marks = { ok, total, wrong: wrongMarks };
    });
    $("nextBtn").addEventListener("click", () => setStep(next("marks")));
  }

  // модуль 3в: «Przecinek zmienia sens»
  function comma() {
    const rnd = seeded(cur.day + "comma"); const pool = COMMAS.slice().sort(() => rnd() - .5).slice(0, 2);
    const st = cur.state.comma || { done: [], ok: 0 }; cur.state.comma = st; const i = st.done.length;
    if (i >= pool.length) { st.total = pool.length; return setStep(next("comma")); }
    const it = pool[i]; const opts = shuffle(it.a.map((a, k) => ({ a, k })));
    say(i === 0 ? "Przecinek potrafi zmienić wszystko." : "Jeszcze jeden.", "Które zdanie pasuje do znaczenia?");
    render(`<section class="card">${stepsBar("comma")}<p class="muted small">Znaczenie:</p><p class="quiz-q">${esc(it.meaning)}</p>
      <div class="opts">${opts.map((o, k) => `<button class="opt" data-k="${o.k}"><span class="k">${"AB"[k]}</span><span>${esc(o.a)}</span></button>`).join("")}</div>
      <p class="note" id="joke" hidden></p><div class="btns"><button class="go" id="nextBtn" hidden>Dalej</button></div></section>`, true);
    let answered = false;
    stage.querySelectorAll(".opt").forEach(b => b.addEventListener("click", () => {
      if (answered) return; answered = true; const ok = b.dataset.k === "0"; if (ok) st.ok++;
      stage.querySelectorAll(".opt").forEach(x => { x.disabled = true; if (x.dataset.k === "0") x.classList.add("right"); }); if (!ok) b.classList.add("wrong");
      $("joke").hidden = false; $("joke").textContent = it.joke; pig.play(ok ? "happy" : "oops", "comma"); say(ok ? "Dokładnie!" : "Nie tym razem.", it.joke);
      st.done.push({ i, ok }); $("nextBtn").hidden = false;
    }));
    $("nextBtn").addEventListener("click", async () => { await db.save(cur); comma(); });
  }

  // модуль 4: порядок событий
  function order() {
    const t = text(); const ev = t.events.map((e, i) => ({ e, i })); let arr = shuffle(ev);
    if (arr.every((x, i) => x.i === i)) arr = arr.reverse();
    let attempt = 0;
    say("Ułóż wydarzenia po kolei.", "Przeciągnij kartę albo użyj strzałek. Potem Sprawdź.");
    render(`<section class="card">${stepsBar("order")}<div class="cards" id="cards"></div><div class="btns"><button class="go" id="checkBtn">Sprawdź</button><button class="go" id="nextBtn" hidden>Dalej</button></div></section>`, true);
    const box = $("cards");
    function draw() {
      box.innerHTML = arr.map((x, i) => `<div class="ev" data-i="${x.i}"><span class="n">${i + 1}</span><span>${esc(x.e)}</span><span class="mv"><button data-up aria-label="wyżej">▲</button><button data-dn aria-label="niżej">▼</button></span></div>`).join("");
      box.querySelectorAll("[data-up]").forEach((b, i) => b.addEventListener("click", () => { if (i > 0) { [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; draw(); } }));
      box.querySelectorAll("[data-dn]").forEach((b, i) => b.addEventListener("click", () => { if (i < arr.length - 1) { [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]]; draw(); } }));
      box.querySelectorAll(".ev").forEach((el, i) => el.addEventListener("pointerdown", ev0 => {
        if (ev0.target.closest("button")) return; el.setPointerCapture(ev0.pointerId); el.classList.add("drag"); let over = null;
        const move = e => { const tgt = document.elementFromPoint(e.clientX, e.clientY); const card = tgt && tgt.closest(".ev"); box.querySelectorAll(".ev").forEach(c => c.classList.remove("over")); if (card && card !== el) { card.classList.add("over"); over = card; } else over = null; };
        const up = () => { el.releasePointerCapture(ev0.pointerId); el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.classList.remove("drag");
          if (over) { const j = Array.from(box.children).indexOf(over); const [m] = arr.splice(i, 1); arr.splice(j, 0, m); } draw(); };
        el.addEventListener("pointermove", move); el.addEventListener("pointerup", up);
      }));
    }
    draw();
    $("checkBtn").addEventListener("click", () => {
      attempt++; let right = 0; box.querySelectorAll(".ev").forEach((el, i) => { const ok = +el.dataset.i === i; if (ok) right++; el.classList.add(ok ? "right" : "wrong"); });
      const all = right === arr.length;
      if (all || attempt >= 2) {
        const score = all ? (attempt === 1 ? 100 : 50) : Math.round(right / arr.length * 50);
        cur.state.order = { attempts: attempt, firstOk: all && attempt === 1, right, total: arr.length, score };
        box.querySelectorAll("button").forEach(b => b.disabled = true); $("checkBtn").hidden = true; $("nextBtn").hidden = false;
        pig.play(all ? (attempt === 1 ? "proud" : "happy") : "oops", "order"); say(all ? (attempt === 1 ? "Wszystko po kolei za pierwszym razem!" : "Teraz dobrze.") : `${right} z ${arr.length} na miejscu.`, all ? "" : "Jutro będzie lepiej.");
      } else { pig.play("oops", "order"); say(`${right} z ${arr.length} na swoim miejscu. Czerwone są nie na swoim miejscu.`, "Przesuń je i sprawdź jeszcze raz."); }
    });
    $("nextBtn").addEventListener("click", () => setStep(next("order")));
  }

  // модуль 5: Błysk słów
  function flash() {
    const lvl = cur.level || 1; const ms = lvl <= 2 ? 500 : lvl === 3 ? 400 : 300; const pool = lvl <= 2 ? FLASH.short : lvl === 3 ? FLASH.short.concat(FLASH.long) : FLASH.long;
    const st = cur.state.flash || { rounds: [], sets: shuffle(pool).slice(0, 5).map(s => s[0]) }; cur.state.flash = st; const i = st.rounds.length;
    if (i >= 5) { st.ok = st.rounds.filter(r => r.ok).length; st.total = 5; return setStep(next("flash")); }
    const set = pool.find(s => s[0] === st.sets[i]) || pool[0]; const opts = shuffle(set);
    say(i === 0 ? "Bonus: słowo błyśnie na chwilę. Które to było?" : "Patrz uważnie.", `Słowo pokazuje się przez ${ms / 1000} s.`);
    render(`<section class="card">${stepsBar("flash")}<p class="muted small">${i + 1} z 5</p><div class="flash-word" id="fw"></div><div class="flash-opts" id="fo" hidden>${opts.map(o => `<button class="opt" data-w="${esc(o)}">${esc(o)}</button>`).join("")}</div>
      <div class="btns"><button class="go" id="showBtn">Pokaż</button><button class="go" id="nextBtn" hidden>Dalej</button></div></section>`, true);
    $("showBtn").addEventListener("click", () => { $("showBtn").hidden = true; $("fw").textContent = set[0]; setTimeout(() => { $("fw").textContent = "·"; $("fo").hidden = false; }, ms); });
    let answered = false;
    stage.querySelectorAll(".opt").forEach(b => b.addEventListener("click", () => {
      if (answered) return; answered = true; const ok = b.dataset.w === set[0]; st.rounds.push({ w: set[0], ok });
      stage.querySelectorAll(".opt").forEach(x => { x.disabled = true; if (x.dataset.w === set[0]) x.classList.add("right"); }); if (!ok) b.classList.add("wrong");
      pig.play(ok ? "happy" : "oops", "flash"); say(ok ? "Tak!" : `To było: ${set[0]}.`); $("nextBtn").hidden = false;
    }));
    $("nextBtn").addEventListener("click", async () => { await db.save(cur); flash(); });
  }

  // ---------- ИТОГ ----------
  function score() {
    const s = cur.state; const comp = s.quiz ? s.quiz.pct : 0;
    const pm = s.marks ? s.marks.ok : 0, pt = s.marks ? s.marks.total : 0, cm = s.comma ? s.comma.ok * 2 : 0, ct = s.comma ? (s.comma.total || 0) * 2 : 0;
    const punct = pt + ct ? Math.round((pm + cm) / (pt + ct) * 100) : 0;
    const ord = s.order ? s.order.score : 0;
    let speed = 0; const r = s.read || {};
    if (comp >= 80 && !r.tooFast) { const avg = avgWpm(); speed = avg ? Math.round(Math.min(1, Math.max(0, (r.wpm - avg) / avg / .2 + .5)) * 100) : 100; }
    const total = .5 * comp + .2 * punct + .2 * ord + .1 * speed;
    return { comp, punct, ord, speed, stars: Math.round(total / 10), wpm: r.wpm || 0, tooFast: !!r.tooFast };
  }
  // База не принимает скорость больше 2000 слов в минуту: «Przeczytałam» через секунду давало 12 000, и весь итог дня не сохранялся.
  const capWpm = w => w == null || !isFinite(w) ? null : Math.min(2000, w);
  function close(sc) {
    cur.done = true; cur.stars = sc.stars; cur.comp = sc.comp; cur.punct = sc.punct; cur.ord = sc.ord; cur.wpm = capWpm(sc.wpm); cur.too_fast = sc.tooFast;
    cur.seconds = (cur.state.read && cur.state.read.sec) || 0; cur.state.score = sc; cur.step = "done";
  }
  // Занятия, пройденные до итога, но не засчитанные из-за этой ошибки, засчитываем при входе — с теми же звёздами, что были на экране.
  async function healLost() {
    if (role !== "student") return;
    for (const s of daily().filter(s => !s.done && s.step === "done" && s.state && s.state.quiz && s.state.order)) { cur = s; close(score()); if (await db.save(s) !== "ok") s.done = false; }
    cur = null;
  }
  async function finish() {
    const t = text(); const sc = score(); const wasDone = cur.done;
    const before = stats();
    if (!wasDone) { close(sc); await db.save(cur); }
    const after = stats(); const newAcc = B.OUTFITS.filter(o => !o.test(before) && o.test(after));
    const fact = FACTS[(doneDaily().length + t.id.length) % FACTS.length];
    const r = sc.stars >= 8 ? "proud" : sc.stars >= 5 ? "happy" : "smile";
    pig.wear(worn(after)); pig.play(r, "done");
    // голос на итоге: новая ступень звёзд → новая вещь → обычная похвала
    shownStep = null;
    const line = !wasDone && tierCrossed(before.stars, after.stars) ? pickLine(MORE.tierUp) : newAcc.length && MORE.wearOn ? pickLine(MORE.wearOn[newAcc[0].id]) : talk("done");
    say(sc.stars >= 8 ? "To był świetny trening!" : sc.stars >= 5 ? "Dobra robota!" : "Każdy dzień czytania się liczy.", line || ""); if (line) setTimeout(speak, 900);
    const s = cur.state; const q = s.quiz ? s.quiz.answers : []; const qOk = q.filter(x => x.ok).length;
    const rows = [
      ["Pytania", `${qOk} z ${q.length}`], s.marks ? ["Znaki", `${s.marks.ok} z ${s.marks.total}`] : null, s.comma ? ["Przecinek", `${s.comma.ok} z ${s.comma.total || s.comma.done.length}`] : null,
      s.order ? ["Kolejność", s.order.firstOk ? "od razu dobrze!" : s.order.right === s.order.total ? "za drugim razem" : `${s.order.right} z ${s.order.total}`] : null, s.flash ? ["Błysk słów", `${s.flash.ok} z ${s.flash.total}`] : null
    ].filter(Boolean);
    const sk = streak().n;
    render(`<section class="card res">
      <div class="big-stars"><b>${"★".repeat(sc.stars)}</b>${"★".repeat(10 - sc.stars)}</div>
      <h2>${sc.stars} ${sc.stars === 1 ? "gwiazdka" : sc.stars >= 2 && sc.stars <= 4 ? "gwiazdki" : "gwiazdek"}</h2>
      <div class="rows">${rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join("")}</div>
      ${newAcc.length ? `<p class="pill good">Bączek ma nowe: ${newAcc.map(a => esc(a.name)).join(", ")}!</p>` : ""}
      <p class="pill info">${sk === 1 ? "Pierwszy dzień czytania!" : `Czytasz już ${sk} dni z rzędu!`}</p>
      <div class="fact"><b>Bączek opowiada:</b> ${esc(fact)}</div>
      <div class="btns"><button class="go" id="moreBtn">Jeszcze jedna historia</button><button class="ghost" id="homeBtn">Do domu</button></div><p class="saved"></p></section>`);
    if (sc.stars >= 8) confetti();
    $("homeBtn").addEventListener("click", home); $("moreBtn").addEventListener("click", startDaily);
  }

  // ---------- СВОБОДНАЯ ТРЕНИРОВКА ----------
  function freeMenu(textId) {
    const lvl = levelNow(); let sel = textId || null;
    say("Dodatkowe ćwiczenia: wybierz, co chcesz poćwiczyć, i historię.", "To nie liczy się do dni czytania, ale Bączek i tak się cieszy.");
    const byLevel = {}; TEXTS.forEach(t => (byLevel[t.level] = byLevel[t.level] || []).push(t));
    render(`<section class="card"><h2>Dodatkowe ćwiczenia</h2>
      <div class="row"><button class="ghost" data-m="schulte">Rozgrzewka</button><button class="ghost" data-m="read">Czytanie i pytania</button><button class="ghost" data-m="lead">Czytanie na głos</button><button class="ghost" data-m="marks">Znaki</button><button class="ghost" data-m="comma">Przecinek</button><button class="ghost" data-m="order">Kolejność</button><button class="ghost" data-m="flash">Błysk słów</button></div>
      <p class="pill info" id="pickHint" hidden>Teraz wybierz historię ↓</p>
      <h3 id="histH">Historia</h3>${Object.keys(byLevel).map(l => `<p class="muted small">Poziom ${l}${+l > lvl + 1 ? " · trudniejsze" : ""}</p><div class="stories">${byLevel[l].map(t => `<button class="story ${t.id === sel ? "next" : ""}" data-t="${t.id}"><span class="t">${esc(t.title)}</span><span class="st">${words(t.body).length} słów</span></button>`).join("")}</div>`).join("")}
      <div class="btns"><button class="ghost" id="backBtn">← Do domu</button></div></section>`);
    let mod = "read";
    const mark = () => { stage.querySelectorAll("[data-m]").forEach(b => b.style.borderColor = b.dataset.m === mod ? "var(--accent)" : ""); stage.querySelectorAll("[data-t]").forEach(b => b.style.borderColor = b.dataset.t === sel ? "var(--accent)" : ""); };
    stage.querySelectorAll("[data-m]").forEach(b => b.addEventListener("click", () => { mod = b.dataset.m; mark(); if (mod === "schulte" || mod === "comma" || mod === "flash" || sel) return startFree(mod, sel);
      // этим упражнениям нужен текст: подсказываем выбрать историю и прокручиваем к списку
      B.sfx.tap(); $("pickHint").hidden = false; say("Dobrze! Teraz wybierz historię.", "Lista historii jest niżej."); $("histH").scrollIntoView({ behavior: "smooth", block: "start" }); }));
    stage.querySelectorAll("[data-t]").forEach(b => b.addEventListener("click", () => { sel = b.dataset.t; mark(); startFree(mod, sel); }));
    $("backBtn").addEventListener("click", home); mark();
  }
  let dailyBackup = null;
  function startFree(mod, textId) {
    dailyBackup = cur; const t = textId ? textById(textId) : TEXTS[0];
    cur = { day: todayKey() + "/" + Date.now(), mode: "free", level: t.level, text_id: t.id, step: mod, done: false, state: { module: mod } };
    goStep(mod === "read" ? "read" : mod);
  }
  async function finishFree() {
    const s = cur.state; if (s.module === "read" && !s.quiz) { return setStep("quiz"); }
    cur.done = true; cur.comp = s.quiz ? s.quiz.pct : null; cur.wpm = s.read ? capWpm(s.read.wpm) : null; cur.too_fast = !!(s.read && s.read.tooFast);
    cur.punct = s.marks ? pct(s.marks.ok, s.marks.total) : (s.comma ? pct(s.comma.ok, s.comma.total || 1) : null); cur.ord = s.order ? s.order.score : null; cur.seconds = s.read ? s.read.sec : null;
    await db.save(cur); cur = dailyBackup; pig.play("happy", "free"); shownStep = null; say(pickLine(MORE.freeDone) || "Dodatkowe ćwiczenie zrobione.", "Wracamy do domu."); speak();
    render(`<section class="card res"><h2>Gotowe!</h2><p class="muted">Brawo za dodatkową pracę.</p><div class="btns"><button class="go" id="homeBtn">Do domu</button><button class="ghost" id="againBtn">Jeszcze jedno ćwiczenie</button></div><p class="saved"></p></section>`);
    $("homeBtn").addEventListener("click", home); $("againBtn").addEventListener("click", () => freeMenu());
  }
  // В свободной тренировке next() даёт шаг "freedone" → finishFree (после сохранения результата модуля);
  // «Czytanie i pytania» идёт read → quiz → конец.

  // ---------- конфетти ----------
  function confetti() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const cv = $("confetti"); cv.hidden = false; const ctx = cv.getContext("2d"); const dpr = devicePixelRatio || 1;
    cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cols = ["#2E8B57", "#E08A2E", "#F2B705", "#3D82EA", "#FF6B9D"];
    const ps = Array.from({ length: 80 }, () => ({ x: Math.random() * innerWidth, y: -20 - Math.random() * innerHeight * .4, vy: 2 + Math.random() * 3, vx: -1 + Math.random() * 2, r: Math.random() * 6, vr: -.1 + Math.random() * .2, c: cols[Math.floor(Math.random() * cols.length)] }));
    const t0 = performance.now();
    (function frame(now) { ctx.clearRect(0, 0, innerWidth, innerHeight); ps.forEach(p => { p.x += p.vx; p.y += p.vy; p.r += p.vr; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c; ctx.fillRect(-7, -7, 14, 14); ctx.restore(); });
      if (now - t0 < 2400) requestAnimationFrame(frame); else { ctx.clearRect(0, 0, innerWidth, innerHeight); cv.hidden = true; } })(t0);
  }

  // ---------- ВХОД и запуск ----------
  function gate(msg, sub) {
    say(msg, sub); pig.play("suspicious");
    render(`<section class="card center"><p class="muted">${esc(sub || "")}</p>${!user && sb ? `<div class="btns"><button class="go" id="gateLogin">Zaloguj przez Google</button></div>` : ""}</section>`);
    if ($("gateLogin")) $("gateLogin").addEventListener("click", login);
  }
  const login = () => sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname } });
  $("loginBtn").addEventListener("click", login);
  $("brandLink").addEventListener("click", e => { e.preventDefault(); if (user && role && studentEmail) home(); });
  $("who").addEventListener("click", () => { $("logoutBtn").hidden = !$("logoutBtn").hidden; });
  $("logoutBtn").addEventListener("click", async () => { await sb.auth.signOut(); location.reload(); });
  $("fontMinus").addEventListener("click", () => { store.set("dzik-font", Math.max(18, store.get("dzik-font", 24) - 2)); applyFont(); });
  $("fontPlus").addEventListener("click", () => { store.set("dzik-font", Math.min(40, store.get("dzik-font", 24) + 2)); applyFont(); });
  $("themeBtn").addEventListener("click", () => { const curT = document.documentElement.getAttribute("data-theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"); store.set("dzik-theme", curT === "dark" ? "light" : "dark"); applyTheme(); });
  $("soundBtn").addEventListener("click", () => { store.set("dzik-sound", !B.soundOn()); applySound(); if (B.soundOn()) B.sfx.ok(); });

  // После входа через Google Supabase оставляет в адресе пустой «#» — убираем.
  const cleanUrl = () => { if (location.hash === "" || location.hash === "#" || /^#(access_token|error)/.test(location.hash)) { try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {} } };
  if (location.href.endsWith("#")) cleanUrl();
  async function onUser(u) {
    cleanUrl();
    user = u; role = null; nick = null; studentEmail = null;
    if (DEMO) { user = { email: "demo@local" }; role = "student"; nick = "Demo"; studentEmail = "demo@local"; }
    else if (user) {
      const { data } = await sb.from("family").select("nick,role").eq("email", (user.email || "").toLowerCase()).maybeSingle();
      if (data) { role = data.role; nick = data.nick ? data.nick[0].toUpperCase() + data.nick.slice(1) : null; }
      if (role === "student") studentEmail = user.email.toLowerCase();
      else if (role === "viewer") { const st = await sb.from("family").select("email,nick").eq("role", "student").limit(1).maybeSingle(); if (st.data) { studentEmail = st.data.email; } }
    }
    renderAuth(); applySound();
    if (!user) return gate("Cześć! Zaloguj się, żeby trenować.", "Wejście tylko dla rodziny.");
    if (!role) return gate("Hm, nie znam tego konta.", "Ta strona jest tylko dla rodziny. Poproś rodzica o dostęp.");
    if (!studentEmail) return gate("Nie znalazłem ucznia.", "Rodzic: dodaj ucznia w ustawieniach.");
    await db.loadAll(); await healLost();
    cur = todays().find(s => !s.done) || todays().slice(-1)[0] || null;
    home();
  }
  // стартовая обложка: закрывается кнопкой START (это же нажатие разрешает звук)
  $("splashStart").addEventListener("click", () => { $("splash").hidden = true; B.setSound(store.get("dzik-sound", settings.sound_on !== false)); });
  if (/nosplash/.test(location.search)) $("splash").hidden = true;
  pig = B.mount($("boarBox"), "idle");
  // нажатие на Bączka на главной — он что-нибудь говорит (не объявляется)
  let tapAt = 0;
  $("boarBox").addEventListener("click", () => { if (!stage.querySelector(".hero") || Date.now() - tapAt < 1200) return; tapAt = Date.now(); const line = talk("tap"); if (line) { pig.play("smile"); say(line); speak(); } }); B.preload(["wave", "happy1", "happy2", "happy3", "oops", "oops2", "proud0", "proud", "wow0", "wow", "suspicious", "book", "angry1", "angry2"]);
  applyFont(); applyTheme(); applySound(); renderAuth();
  if (DEMO) onUser(null);
  else if (sb) {
    sb.auth.getSession().then(({ data }) => onUser(data.session ? data.session.user : null));
    sb.auth.onAuthStateChange((ev, session) => { cleanUrl(); if (ev === "SIGNED_IN" && (!user || user.id !== session.user.id)) onUser(session.user); });
  } else gate("Brak konfiguracji.", "");
})();
