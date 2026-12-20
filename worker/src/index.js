// Match Live Today — Telegram bot on Cloudflare Workers (webhook, one route only).
// Secrets (set in Cloudflare, never in code/chat): BOT_TOKEN, WEBHOOK_SECRET
// Vars: APP_URL (Mini App / page URL), STORE_URL (subscriptions store)

/* القناة الناقلة: صاحب حقوق البث في منطقتنا (MENA/الجزائر) لكل بطولة،
   تحققنا منو في ديسمبر 2026. ESPN يعطي قنوات أمريكية برك (Peacock, ESPN+,
   Paramount+...) ما تهمش المتفرج هنا، فما نعرضوهاش. رقم القناة (beIN 2
   مثلاً) ما عندناش مصدر موثوق ليه لكل ماتش، فما نخترعوهش: اسم الشبكة برك. */
const LEAGUES = [
  { name: "الدوري الإنجليزي", code: "eng.1", channel: "beIN Sports" },
  { name: "الدوري الإسباني", code: "esp.1", channel: "beIN Sports" },
  { name: "الدوري الإيطالي", code: "ita.1", channel: "STARZPLAY" },
  { name: "الدوري الألماني", code: "ger.1", channel: "MBC / Shahid" },
  { name: "الدوري الفرنسي", code: "fra.1", channel: "beIN Sports" },
  { name: "كأس إفريقيا", code: "caf.nations", channel: "beIN Sports" },
  { name: "دوري أبطال إفريقيا", code: "caf.champions", channel: "beIN Sports" },
  { name: "الدوري السعودي", code: "ksa.1", channel: "ثمانية" },
  // الدوري القطري والدوري الجزائري: ما عندهمش مصدر في ESPN، فمصدرهم
  // TheSportsDB بالمفتاح المجاني العام 123 (تحقق حي 2026-12-20)
  { name: "الدوري القطري", code: null, tsdb: 4663, channel: "الكأس / beIN Sports" },
  { name: "الدوري الجزائري", code: null, tsdb: 4753, channel: "التلفزيون الجزائري" },
];
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/soccer/";
const TSDB = "https://www.thesportsdb.com/api/v1/json/123/";
const TZ = "Africa/Algiers";

function algiersDateKey(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const [y, m, d] = parts.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays, 12));
  return dt.toISOString().slice(0, 10).replace(/-/g, "");
}

function kickoffTime(iso) {
  return new Intl.DateTimeFormat("ar-DZ", {
    timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date(iso));
}

async function tg(env, method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.json().catch(() => ({}));
}

function mainKeyboard(env) {
  return {
    inline_keyboard: [
      [{ text: "📱 افتح Match Live Today", web_app: { url: env.APP_URL } }],
      [
        { text: "⚽ مباريات اليوم", callback_data: "today" },
        { text: "📅 مباريات غدوة", callback_data: "tomorrow" },
      ],
      [
        { text: "⭐ فرقي", callback_data: "teams" },
        { text: "🛍️ المتجر", url: env.STORE_URL },
      ],
    ],
  };
}

function algiersKeyOf(iso) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(iso)).replace(/-/g, "");
}

/* TheSportsDB بالجولات (eventsday المجاني يقصّ في 3 مباريات في النهار):
   آخر/أول ماتش يعطي الموسم والجولة، ونجيبو الجولات اللي حواليها كاملة. */
async function tsdbMatches(league) {
  const get = async (path) => {
    const res = await fetch(TSDB + path, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  };
  const [next, past] = await Promise.all([
    get(`eventsnextleague.php?id=${league.tsdb}`).catch(() => ({})),
    get(`eventspastleague.php?id=${league.tsdb}`).catch(() => ({})),
  ]);
  const anchorEv = (next.events || [])[0] || (past.events || [])[0];
  if (!anchorEv) return [];
  const rounds = new Set();
  [next, past].forEach((d) => (d.events || []).forEach((ev) => {
    const r = Number(ev.intRound);
    if (r) [r - 1, r, r + 1].forEach((x) => { if (x > 0) rounds.add(x); });
  }));
  const byId = new Map();
  await Promise.all([...rounds].map((r) =>
    get(`eventsround.php?id=${league.tsdb}&r=${r}&s=${encodeURIComponent(anchorEv.strSeason)}`)
      .then((d) => (d.events || []).forEach((ev) => byId.set(ev.idEvent, ev)))
      .catch(() => {})
  ));
  return [...byId.values()].map((ev) => {
    const status = String(ev.strStatus || "NS").toUpperCase();
    return {
      id: "tsdb-" + ev.idEvent,
      date: `${String(ev.strTimestamp || "").replace(" ", "T")}Z`,
      home: { name: ev.strHomeTeam || "—", id: ev.idHomeTeam ? String(ev.idHomeTeam) : "", source: "tsdb" },
      away: { name: ev.strAwayTeam || "—", id: ev.idAwayTeam ? String(ev.idAwayTeam) : "", source: "tsdb" },
      homeScore: ev.intHomeScore ?? "", awayScore: ev.intAwayScore ?? "",
      state: ["FT", "AET", "PEN"].includes(status) ? "post"
           : ["NS", "PST", "CANC", "ABD", "TBD", ""].includes(status) ? "pre" : "in",
      clock: status, postponed: status === "PST",
      channel: league.channel, leagueName: league.name,
      highlights: /^https?:\/\//.test(ev.strVideo || "") ? ev.strVideo : "",
    };
  }).sort((a, b) => a.date.localeCompare(b.date));
}

/* تطبيع اسم الفريق للمطابقة بين المصادر والبطولات */
function normalizeTeamName(name) {
  return String(name || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/&/g, " and ")
    .replace(/[^a-z0-9\u0600-\u06ff ]+/g, " ")
    .split(/\s+/).filter((w) => w && !["fc", "cf", "sc", "ac", "the"].includes(w))
    .join(" ").trim();
}
function teamKeyOf(team) {
  if (team && team.id) return `${team.source || "espn"}:${team.id}`;
  return "name:" + normalizeTeamName(team?.name);
}

const fixturesCache = new Map();
async function getMatches(offsetDays) {
  const dateKey = algiersDateKey(offsetDays);
  const hit = fixturesCache.get(dateKey);
  if (hit && Date.now() - hit.at < 120000) return hit.matches;
  const espnJobs = LEAGUES.filter((l) => l.code).map(async (league) => {
    try {
      const res = await fetch(`${ESPN}${league.code}/scoreboard?dates=${dateKey}`, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) return null;
      const data = await res.json();
      return (Array.isArray(data.events) ? data.events : []).map((ev) => {
        const comp = (ev.competitions || [])[0] || {};
        const cs = comp.competitors || [];
        const home = cs.find((c) => c.homeAway === "home") || cs[0] || {};
        const away = cs.find((c) => c.homeAway === "away") || cs[1] || {};
        const team = (c) => ({
          name: c.team?.shortDisplayName || c.team?.displayName || "—",
          id: c.team?.id ? String(c.team.id) : "", source: "espn",
        });
        return {
          id: String(ev.id), date: ev.date,
          home: team(home), away: team(away),
          homeScore: home.score ?? "", awayScore: away.score ?? "",
          state: ev.status?.type?.state || "pre",
          clock: ev.status?.displayClock || "",
          channel: league.channel, leagueName: league.name,
          highlights: (ev.links || []).find((l) => (l.rel || []).includes("highlights"))?.href || "",
        };
      });
    } catch { return null; }
  });
  const tsdbJobs = LEAGUES.filter((l) => l.tsdb).map(async (league) => {
    try {
      const all = await tsdbMatches(league);
      return all.filter((m) => algiersKeyOf(m.date) === dateKey);
    } catch { return null; }
  });
  const results = await Promise.all([...espnJobs, ...tsdbJobs]);
  if (results.every((r) => r === null)) return null;
  const matches = results.flatMap((r) => r || [])
    .sort((a, b) => LEAGUES.findIndex((l) => l.name === a.leagueName) -
                    LEAGUES.findIndex((l) => l.name === b.leagueName) ||
                    String(a.date).localeCompare(String(b.date)));
  fixturesCache.set(dateKey, { at: Date.now(), matches });
  return matches;
}

const textCache = new Map();
async function matchesText(offsetDays) {
  const cacheKey = offsetDays + ":" + algiersDateKey(offsetDays);
  const hit = textCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 45000) return hit.text;
  const text = await buildMatchesText(offsetDays);
  textCache.set(cacheKey, { at: Date.now(), text });
  return text;
}
async function buildMatchesText(offsetDays) {
  const matches = await getMatches(offsetDays);
  if (!matches) return "ما قدرناش نجيبو المباريات درك، عاود جرّب بعد شوية.";
  const title = offsetDays === 0 ? "⚽ مباريات اليوم" : "📅 مباريات غدوة";
  let text = `${title} — بتوقيت الجزائر\n`;
  let any = false, lastLeague = "";
  const ordered = [...matches].sort((a, b) =>
    (a.state === "in" ? 0 : 1) - (b.state === "in" ? 0 : 1));
  for (const m of ordered) {
    any = true;
    if (m.leagueName !== lastLeague) { text += `\n🏆 ${m.leagueName}\n`; lastLeague = m.leagueName; }
    const ch = m.channel ? ` | 📺 ${m.channel}` : "";
    if (m.state === "in") {
      text += `🔴 LIVE ${m.clock || ""} | ${m.home.name} ${m.homeScore} - ${m.awayScore} ${m.away.name}${ch}\n`;
    } else if (m.state === "post") {
      text += `✅ ${m.home.name} ${m.homeScore} - ${m.awayScore} ${m.away.name}${ch}\n`;
      if (m.highlights) text += `   ▶ الملخص: ${m.highlights}\n`;
    } else {
      text += `🕘 ${kickoffTime(m.date)} | ${m.home.name} × ${m.away.name}${m.postponed ? " (تأجلت)" : ""}${ch}\n`;
    }
  }
  if (!any) text += "\nما كاش مباريات في البطولات المختارة في هذا اليوم.\n";
  text += "\nافتح التطبيق واضغط «ذكّرني» واختر فريقك، ويوصلك تنبيه هنا قبل كل ماتش تاعو وكي يبدأ 👇";
  return text;
}

async function handleUpdate(env, update) {
  const msg = update.message;
  const cb = update.callback_query;

  if (cb) {
    const chatId = cb.message?.chat?.id;
    await tg(env, "answerCallbackQuery", { callback_query_id: cb.id });
    if (!chatId) return;
    if (cb.data === "today" || cb.data === "tomorrow") {
      const text = await matchesText(cb.data === "today" ? 0 : 1);
      await tg(env, "sendMessage", { chat_id: chatId, text, reply_markup: mainKeyboard(env) });
    } else if (cb.data === "teams") {
      const teams = await listFollows(env, cb.from?.id).catch(() => []);
      const text = teams.length
        ? "⭐ الفرق اللي تتابعها:\n" + teams.map((t) => "• " + t.team_name).join("\n") +
          "\n\nيوصلك تنبيه هنا قبل كل ماتش تاعهم وكي يبدأ. باه تزيد ولا تنحي فريق، افتح التطبيق واضغط «ذكّرني» على أي ماتش."
        : "⭐ ما زال ما تتابع حتى فريق.\nافتح التطبيق، اضغط «ذكّرني» على أي ماتش، واختر النادي ولا المنتخب اللي تحب يذكّرك بماتشاتو.";
      await tg(env, "sendMessage", { chat_id: chatId, text, reply_markup: mainKeyboard(env) });
    }
    return;
  }

  if (!msg || !msg.chat) return;
  const chatId = msg.chat.id;
  const text = (msg.text || "").trim();

  if (text.startsWith("/start") || text.startsWith("/menu")) {
    await tg(env, "sendMessage", {
      chat_id: chatId,
      text: "أهلاً بيك في Match Live Today ⚽\nمباريات الدوريات الخمسة الكبرى، كأس إفريقيا، دوري أبطال إفريقيا، السعودية، قطر والجزائر — بتوقيت الجزائر، مع القناة الناقلة لكل ماتش.\n\nافتح التطبيق واضغط «ذكّرني» على أي ماتش واختر فريقك: يوصلك تنبيه هنا قبل كل ماتش تاعو وكي يبدأ، حتى إذا نسيت.\n\nاختر من تحت 👇",
      reply_markup: mainKeyboard(env),
    });
  } else if (text.startsWith("/today")) {
    await tg(env, "sendMessage", {
      chat_id: chatId, text: await matchesText(0), reply_markup: mainKeyboard(env),
    });
  } else if (text.startsWith("/tomorrow")) {
    await tg(env, "sendMessage", {
      chat_id: chatId, text: await matchesText(1), reply_markup: mainKeyboard(env),
    });
  } else if (text.startsWith("/store")) {
    await tg(env, "sendMessage", {
      chat_id: chatId,
      text: "🛍️ متجر الاشتراكات: عروض رياضية وأفلام بأسعار واضحة.",
      reply_markup: { inline_keyboard: [[{ text: "افتح المتجر", url: env.STORE_URL }]] },
    });
  } else {
    await tg(env, "sendMessage", {
      chat_id: chatId,
      text: "اختر من القائمة 👇",
      reply_markup: mainKeyboard(env),
    });
  }
}


/* ===== التذكيرات الحقيقية =====
   الصفحة (Mini App) تبعث POST /remind مع initData تاع تيليغرام، نتحققو
   من التوقيع بـ BOT_TOKEN (HMAC) باه حتى واحد ما يقدرش يبعث تنبيهات
   باسم غيره، ونخزنو في D1 (binding اسمو DB). الـcron كل 5 دقائق يبعث
   التنبيه ~15 دقيقة قبل الماتش ويمسح التذكير. */
async function hmacHex(keyBytes, msg) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function validateInitData(env, initData) {
  if (!initData || typeof initData !== "string") return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  const check = [...params.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`).join("\n");
  const secretHex = await hmacHex(new TextEncoder().encode("WebAppData"), env.BOT_TOKEN);
  const secretBytes = new Uint8Array(secretHex.match(/../g).map((h) => parseInt(h, 16)));
  const expected = await hmacHex(secretBytes, check);
  if (expected !== hash) return null;
  const authDate = Number(params.get("auth_date") || 0);
  if (!authDate || Date.now() / 1000 - authDate > 24 * 3600) return null;
  try {
    const user = JSON.parse(params.get("user") || "{}");
    return user && user.id ? user : null;
  } catch { return null; }
}
async function ensureRemindersTable(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS reminders (
       id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, match_id TEXT NOT NULL,
       home TEXT, away TEXT, league_name TEXT, channel TEXT,
       kickoff INTEGER NOT NULL, created_at INTEGER NOT NULL)`
  ).run();
}
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};
function jsonCors(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", ...CORS } });
}
async function handleRemind(request, env) {
  if (!env.DB) return jsonCors({ ok: false, error: "db_not_configured" }, 503);
  let body;
  try { body = await request.json(); } catch { return jsonCors({ ok: false, error: "bad_json" }, 400); }
  const user = await validateInitData(env, body.initData);
  if (!user) return jsonCors({ ok: false, error: "bad_init_data" }, 401);
  const matchId = String(body.matchId || "").slice(0, 64);
  if (!matchId) return jsonCors({ ok: false, error: "no_match" }, 400);
  await ensureRemindersTable(env);
  const id = `${user.id}:${matchId}`;
  if (body.action === "cancel") {
    await env.DB.prepare("DELETE FROM reminders WHERE id = ?").bind(id).run();
    return jsonCors({ ok: true, reminded: false });
  }
  const kickoff = Date.parse(body.kickoff || "");
  if (!kickoff || kickoff < Date.now() || kickoff > Date.now() + 8 * 24 * 3600 * 1000) {
    return jsonCors({ ok: false, error: "bad_kickoff" }, 400);
  }
  const clean = (v) => String(v || "").slice(0, 80);
  await env.DB.prepare(
    `INSERT OR REPLACE INTO reminders (id, user_id, match_id, home, away, league_name, channel, kickoff, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, user.id, matchId, clean(body.home), clean(body.away),
         clean(body.leagueName), clean(body.channel), kickoff, Date.now()).run();
  return jsonCors({ ok: true, reminded: true });
}
async function sendDueReminders(env) {
  if (!env.DB) return;
  await ensureRemindersTable(env);
  const now = Date.now();
  const { results } = await env.DB.prepare(
    "SELECT * FROM reminders WHERE kickoff <= ? ORDER BY kickoff LIMIT 100"
  ).bind(now + 20 * 60 * 1000).all();
  for (const r of results || []) {
    const mins = Math.max(0, Math.round((r.kickoff - now) / 60000));
    const when = mins > 0 ? `يبدأ بعد ${mins} دقيقة` : "راهو يبدأ درك";
    const text = `⏰ تذكير: ${r.home} × ${r.away}\n🏆 ${r.league_name || ""} — ${when} (${kickoffTime(new Date(r.kickoff).toISOString())} بتوقيت الجزائر)` +
      (r.channel ? `\n📺 القناة الناقلة: ${r.channel}` : "");
    const sent = await tg(env, "sendMessage", {
      chat_id: r.user_id, text,
      reply_markup: { inline_keyboard: [[{ text: "📱 افتح Match Live Today", web_app: { url: env.APP_URL } }]] },
    });
    // نمسحو كي يتبعث، ولا كي يفوت الماتش بنص ساعة (ما عادش عندو معنى)
    if (sent.ok || r.kickoff < now - 30 * 60 * 1000) {
      await env.DB.prepare("DELETE FROM reminders WHERE id = ?").bind(r.id).run();
    }
  }
}


/* ===== متابعة الفرق =====
   «ذكّرني» في الصفحة يفتح اختيار الفريق: المتفرج يختار النادي ولا المنتخب،
   ومن تم يوصلو تنبيه في تيليغرام قبل كل ماتش تاع فريقو (~15 دقيقة) وكي
   يبدأ الماتش. التخزين في D1، والـcron يفحص مباريات اليوم وغدوة. */
async function ensureFollowTables(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS follows (
       user_id INTEGER NOT NULL, team_key TEXT NOT NULL, team_name TEXT,
       name_key TEXT, created_at INTEGER NOT NULL,
       PRIMARY KEY (user_id, team_key))`
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS sent_notifications (
       id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, match_id TEXT NOT NULL,
       kind TEXT NOT NULL, sent_at INTEGER NOT NULL)`
  ).run();
}
async function listFollows(env, userId) {
  if (!env.DB || !userId) return [];
  await ensureFollowTables(env);
  const { results } = await env.DB.prepare(
    "SELECT team_key, team_name, name_key FROM follows WHERE user_id = ? ORDER BY created_at"
  ).bind(userId).all();
  return results || [];
}
async function handleFollow(request, env, action) {
  if (!env.DB) return jsonCors({ ok: false, error: "db_not_configured" }, 503);
  let body;
  try { body = await request.json(); } catch { return jsonCors({ ok: false, error: "bad_json" }, 400); }
  const user = await validateInitData(env, body.initData);
  if (!user) return jsonCors({ ok: false, error: "bad_init_data" }, 401);
  await ensureFollowTables(env);
  if (action === "list") {
    const teams = await listFollows(env, user.id);
    return jsonCors({ ok: true, teams: teams.map((t) => ({ teamKey: t.team_key, teamName: t.team_name })) });
  }
  const teamKey = String(body.teamKey || "").slice(0, 80);
  const teamName = String(body.teamName || "").slice(0, 80);
  if (!teamKey || !teamName) return jsonCors({ ok: false, error: "no_team" }, 400);
  if (action === "unfollow") {
    await env.DB.prepare("DELETE FROM follows WHERE user_id = ? AND team_key = ?")
      .bind(user.id, teamKey).run();
    return jsonCors({ ok: true, following: false });
  }
  await env.DB.prepare(
    `INSERT OR REPLACE INTO follows (user_id, team_key, team_name, name_key, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).bind(user.id, teamKey, teamName, normalizeTeamName(teamName), Date.now()).run();
  return jsonCors({ ok: true, following: true });
}

async function sendFollowNotifications(env) {
  if (!env.DB) return;
  await ensureFollowTables(env);
  const { results: follows } = await env.DB.prepare("SELECT * FROM follows").all();
  if (!follows || !follows.length) return;
  const now = Date.now();
  const days = await Promise.all([-1, 0, 1].map((o) => getMatches(o).catch(() => null)));
  const matches = days.flatMap((d) => d || []);
  const byKey = new Map(), byName = new Map();
  for (const f of follows) {
    if (!byKey.has(f.team_key)) byKey.set(f.team_key, []);
    byKey.get(f.team_key).push(f);
    if (f.name_key) {
      if (!byName.has(f.name_key)) byName.set(f.name_key, []);
      byName.get(f.name_key).push(f);
    }
  }
  for (const m of matches) {
    const kickoff = Date.parse(m.date);
    if (!kickoff || m.postponed || m.state === "post") continue;
    const minsTo = (kickoff - now) / 60000;
    let kind = null;
    if (minsTo <= 0 && minsTo >= -10) kind = "kickoff";
    else if (minsTo > 0 && minsTo <= 15) kind = "pre";
    if (!kind) continue;
    const targets = new Map();
    for (const team of [m.home, m.away]) {
      for (const f of byKey.get(teamKeyOf(team)) || []) targets.set(f.user_id, f);
      for (const f of byName.get(normalizeTeamName(team.name)) || []) targets.set(f.user_id, f);
    }
    for (const f of targets.values()) {
      const dedupeId = `${f.user_id}:${m.id}:${kind}`;
      const ins = await env.DB.prepare(
        "INSERT OR IGNORE INTO sent_notifications (id, user_id, match_id, kind, sent_at) VALUES (?, ?, ?, ?, ?)"
      ).bind(dedupeId, f.user_id, String(m.id), kind, now).run();
      if (!ins.meta || ins.meta.changes === 0) continue;
      const text = kind === "kickoff"
        ? `🔴 بدات المباراة: ${m.home.name} × ${m.away.name}\n🏆 ${m.leagueName}` +
          (m.channel ? `\n📺 القناة الناقلة: ${m.channel}` : "")
        : `⏰ بعد شوية يبدا ماتش ${m.home.name} × ${m.away.name} (${kickoffTime(m.date)} بتوقيت الجزائر)\n🏆 ${m.leagueName}` +
          (m.channel ? `\n📺 القناة الناقلة: ${m.channel}` : "");
      const sent = await tg(env, "sendMessage", {
        chat_id: f.user_id, text,
        reply_markup: { inline_keyboard: [[{ text: "📱 افتح Match Live Today", web_app: { url: env.APP_URL } }]] },
      });
      if (!sent.ok) {
        await env.DB.prepare("DELETE FROM sent_notifications WHERE id = ?").bind(dedupeId).run();
      }
    }
  }
  await env.DB.prepare("DELETE FROM sent_notifications WHERE sent_at < ?")
    .bind(now - 2 * 24 * 3600 * 1000).run();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({ ok: true, app: "match-live-today", reminders: Boolean(env.DB), follows: Boolean(env.DB) });
    }

    if (url.pathname === "/remind" && request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }
    if (url.pathname === "/remind" && request.method === "POST") {
      return handleRemind(request, env);
    }
    if (["/follow", "/unfollow", "/follows"].includes(url.pathname)) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
      if (request.method === "POST") {
        return handleFollow(request, env,
          url.pathname === "/follow" ? "follow" : url.pathname === "/unfollow" ? "unfollow" : "list");
      }
    }

    // مرة واحدة بعد النشر: افتح /setup باش يتربط البوت.
    // ما يحتاجش مفتاح: التفعيل يربط البوت بهذا الـWorker برك،
    // والسر يبقى داخل Cloudflare وما يخرجش.
    if (url.pathname === "/setup") {
      if (!env.WEBHOOK_SECRET) {
        return new Response("missing secret", { status: 500 });
      }
      const hook = `${url.origin}/webhook/${env.WEBHOOK_SECRET}`;
      const set = await tg(env, "setWebhook", {
        url: hook,
        allowed_updates: ["message", "callback_query"],
      });
      await tg(env, "setMyCommands", {
        commands: [
          { command: "start", description: "القائمة الرئيسية" },
          { command: "today", description: "مباريات اليوم" },
          { command: "tomorrow", description: "مباريات غدوة" },
          { command: "store", description: "متجر الاشتراكات" },
        ],
      });
      const me = await tg(env, "getMe", {});
      return Response.json({ ok: Boolean(set.ok), bot: me.result?.username || null });
    }

    if (url.pathname === `/webhook/${env.WEBHOOK_SECRET}` && request.method === "POST") {
      let update;
      try { update = await request.json(); } catch { return new Response("bad json", { status: 400 }); }
      // نردو على تيليغرام بسرعة والخدمة تكمل في الخلفية
      const work = handleUpdate(env, update).catch(() => {});
      if (typeof request.waitUntil === "function") request.waitUntil(work);
      else await work;
      return Response.json({ ok: true });
    }

    return new Response("Match Live Today", { status: 200 });
  },

  // cron كل 5 دقائق (wrangler.toml): تنبيهات الفرق المتابَعة قبل الماتش وكي يبدأ
  async scheduled(event, env, ctx) {
    ctx.waitUntil(Promise.all([sendDueReminders(env), sendFollowNotifications(env)]).catch(() => {}));
  },
};
