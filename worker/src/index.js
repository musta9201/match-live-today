// Match Live Today — Telegram bot on Cloudflare Workers (webhook, one route only).
// Secrets (set in Cloudflare, never in code/chat): BOT_TOKEN, WEBHOOK_SECRET
// Vars: APP_URL (Mini App / page URL), STORE_URL (subscriptions store)

const LEAGUES = [
  { name: "الدوري الإنجليزي", code: "eng.1" },
  { name: "الدوري الإسباني", code: "esp.1" },
  { name: "الدوري الإيطالي", code: "ita.1" },
  { name: "الدوري الألماني", code: "ger.1" },
  { name: "الدوري الفرنسي", code: "fra.1" },
  { name: "كأس إفريقيا", code: "caf.nations" },
  { name: "دوري أبطال إفريقيا", code: "caf.champions" },
  { name: "الدوري السعودي", code: "ksa.1" },
  // الدوري القطري والدوري الجزائري: ما عندهمش مصدر في ESPN، فمصدرهم
  // TheSportsDB بالمفتاح المجاني العام 123 (تحقق حي 2026-12-20)
  { name: "الدوري القطري", code: null, tsdb: 4663 },
  { name: "الدوري الجزائري", code: null, tsdb: 4753 },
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
        { text: "🎯 التوقعات", callback_data: "predictions" },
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
      date: `${String(ev.strTimestamp || "").replace(" ", "T")}Z`,
      home: ev.strHomeTeam || "—", away: ev.strAwayTeam || "—",
      homeScore: ev.intHomeScore ?? "", awayScore: ev.intAwayScore ?? "",
      state: ["FT", "AET", "PEN"].includes(status) ? "post"
           : ["NS", "PST", "CANC", "ABD", "TBD", ""].includes(status) ? "pre" : "in",
      clock: status, postponed: status === "PST",
    };
  }).sort((a, b) => a.date.localeCompare(b.date));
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
  const dateKey = algiersDateKey(offsetDays);
  const espnJobs = LEAGUES.filter((l) => l.code).map(async (league) => {
    try {
      const res = await fetch(`${ESPN}${league.code}/scoreboard?dates=${dateKey}`, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) return null;
      const data = await res.json();
      const matches = (Array.isArray(data.events) ? data.events : []).map((ev) => {
        const comp = (ev.competitions || [])[0] || {};
        const cs = comp.competitors || [];
        const home = cs.find((c) => c.homeAway === "home") || cs[0] || {};
        const away = cs.find((c) => c.homeAway === "away") || cs[1] || {};
        return {
          date: ev.date,
          home: home.team?.shortDisplayName || home.team?.displayName || "—",
          away: away.team?.shortDisplayName || away.team?.displayName || "—",
          homeScore: home.score ?? "", awayScore: away.score ?? "",
          state: ev.status?.type?.state || "pre",
          clock: ev.status?.displayClock || "",
        };
      }).sort((a, b) => String(a.date).localeCompare(String(b.date)));
      return { league, matches };
    } catch {
      return null;
    }
  });
  const tsdbJobs = LEAGUES.filter((l) => l.tsdb).map(async (league) => {
    try {
      const all = await tsdbMatches(league);
      return { league, matches: all.filter((m) => algiersKeyOf(m.date) === dateKey) };
    } catch {
      return null;
    }
  });
  const results = await Promise.all([...espnJobs, ...tsdbJobs]);
  // نرجعو ترتيب البطولات كيما في القائمة
  results.sort((a, b) => LEAGUES.indexOf(a?.league) - LEAGUES.indexOf(b?.league));
  if (results.every((r) => r === null)) {
    return "ما قدرناش نجيبو المباريات درك، عاود جرّب بعد شوية.";
  }
  const title = offsetDays === 0 ? "⚽ مباريات اليوم" : "📅 مباريات غدوة";
  let text = `${title} — بتوقيت الجزائر\n`;
  let any = false;
  for (const r of results) {
    if (!r || !r.matches.length) continue;
    any = true;
    text += `\n🏆 ${r.league.name}\n`;
    for (const m of r.matches) {
      if (m.state === "in") {
        text += `🔴 ${m.clock || "مباشر"} | ${m.home} ${m.homeScore} - ${m.awayScore} ${m.away}\n`;
      } else if (m.state === "post") {
        text += `✅ ${m.home} ${m.homeScore} - ${m.awayScore} ${m.away}\n`;
      } else {
        text += `🕘 ${kickoffTime(m.date)} | ${m.home} × ${m.away}${m.postponed ? " (تأجلت)" : ""}\n`;
      }
    }
  }
  if (!any) text += "\nما كاش مباريات في البطولات المختارة في هذا اليوم.\n";
  text += "\nافتح التطبيق للتوقعات والتذكيرات والمتجر 👇";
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
    } else if (cb.data === "predictions") {
      await tg(env, "sendMessage", {
        chat_id: chatId,
        text: "🎯 التوقعات:\nافتح التطبيق، اختر ماتش ما زال ما بداش، وتوقّع 1 (فوز الأول) ولا X (تعادل) ولا 2 (فوز الثاني).\nالنقاط والترتيب يتحسبو هنا في البوت بعد الربط.",
        reply_markup: mainKeyboard(env),
      });
    }
    return;
  }

  if (!msg || !msg.chat) return;
  const chatId = msg.chat.id;
  const text = (msg.text || "").trim();

  if (text.startsWith("/start") || text.startsWith("/menu")) {
    await tg(env, "sendMessage", {
      chat_id: chatId,
      text: "أهلاً بيك في Match Live Today ⚽\nمباريات الدوريات الخمسة الكبرى، كأس إفريقيا، دوري أبطال إفريقيا، السعودية، قطر والجزائر — بتوقيت الجزائر، بلا خلطة.\n\nاختر من تحت 👇",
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({ ok: true, app: "match-live-today" });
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
};
