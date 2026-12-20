// القرآن الكريم — بوت تيليغرام على Cloudflare Workers (webhook فقط).
// تحويل نفس بوت الماتشات: نفس أسماء المتغيرات والأسرار، بلا إعلانات وبلا متجر.
// الأسرار (في Cloudflare فقط، أبداً في الكود أو الشات): BOT_TOKEN, WEBHOOK_SECRET
// المتغيرات: APP_URL (رابط التطبيق المصغّر)
// كل النصوص الدينية تُجلب حرفياً من مصادرها وقت الرد، ولا تُولّد ولا تُعدّل هنا.

const QP = "https://api.quranpedia.net/v1"; // مصحف ورش id=4 + كتب التفسير
const HADITH = "https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/ara-malik";
const ADHKAR = "https://cdn.jsdelivr.net/gh/Seen-Arabic/Morning-And-Evening-Adhkar-DB@39d422fb3e3a6608b47a8f4e1040543220bfd215/ar.json";
const WARSH_MUSHAF_ID = 4;
/* التفسير المعتمد: الثعالبي الجزائري «الجواهر الحسان» أساسي لكل آية،
   والقرطبي طبقة ثانية للأحكام والفقه بزر «أحكام القرطبي». */
const TAFSIR_SOURCES = [
  { id: 339, label: "📚 تفسير الثعالبي" },
  { id: 366, label: "⚖️ أحكام القرطبي" },
];

async function tg(env, method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.json().catch(() => ({}));
}
async function getJSON(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}
/* نص التفسير فيه وسوم تنسيق: نحذف الوسوم ونبقي الكلمات كما هي. */
function plainText(html) {
  return String(html ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n").trim();
}
async function send(env, chatId, text, keyboard) {
  // تيليغرام يقبل 4096 حرفاً في الرسالة: نقصّ على حدود الأسطر بلا تغيير النص.
  const chunks = [];
  let rest = text;
  while (rest.length > 3900) {
    let cut = rest.lastIndexOf("\n", 3900);
    if (cut < 500) cut = 3900;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  chunks.push(rest);
  for (let i = 0; i < chunks.length; i++) {
    await tg(env, "sendMessage", {
      chat_id: chatId,
      text: chunks[i],
      ...(i === chunks.length - 1 && keyboard ? { reply_markup: keyboard } : {}),
    });
  }
}
function mainKeyboard(env) {
  return {
    inline_keyboard: [
      [{ text: "📱 افتح القرآن الكريم", web_app: { url: env.APP_URL } }],
      [
        { text: "📖 المصحف ورش", callback_data: "quran" },
        { text: "📚 التفسير المالكي", callback_data: "tafsir" },
      ],
      [
        { text: "🕌 موطأ الإمام مالك", callback_data: "muwatta" },
        { text: "🤲 أذكار الصباح والمساء", callback_data: "adhkar" },
      ],
      [{ text: "ℹ️ المصادر", callback_data: "sources" }],
    ],
  };
}
const WELCOME =
  "القرآن الكريم\n" +
  "رواية ورش عن نافع · تفسير على المذهب المالكي · موطأ الإمام مالك · أذكار الصباح والمساء\n\n" +
  "تطبيق مجاني بالكامل، بلا إعلانات. افتح التطبيق للقراءة والاستماع، أو اختر قسماً من هنا.";
const SOURCES_TEXT =
  "المصادر:\n" +
  "• نص مصحف ورش والتفسير: Quranpedia (quranpedia.net) — مصحف ورش id=4، يُجلب حياً من عندهم.\n" +
  "• التفسير الأساسي: الثعالبي الجزائري «الجواهر الحسان»، و«أحكام القرطبي» طبقة للأحكام والفقه.\n" +
  "• الصوت في التطبيق: mp3quran.net — تلاوة ورش من طريق الأزرق مع نسبة القارئ.\n" +
  "• الموطأ: hadith-api طبعة ara-malik، بالمرجع والدرجة كما هي عندهم.\n" +
  "• الأذكار: Morning-And-Evening-Adhkar-DB برخصة MIT، بالنص والتخريج.\n\n" +
  "لا فتاوى هنا، والنصوص تُعرض كما هي عند مصادرها.";

async function sendFatiha(env, chatId) {
  const ayahs = await getJSON(`${QP}/mushafs/${WARSH_MUSHAF_ID}/1`);
  const text = ayahs.map((a) => `${a.text} ﴿${a.number}﴾`).join(" ");
  await send(env, chatId,
    `سورة الفاتحة — رواية ورش عن نافع\n\n${text}\n\n` +
    "لقراءة باقي السور والاستماع افتح التطبيق من الزر أسفله.\nالمصدر: Quranpedia — مصحف ورش.",
    mainKeyboard(env));
}
async function sendTafsir(env, chatId, bookId) {
  const src = TAFSIR_SOURCES.find((s) => s.id === bookId) || TAFSIR_SOURCES[0];
  // مثال: الآية 1 عند ورش في الفاتحة رقمها عند حفص [1,2]، والتفسير يُطلب بعدّ حفص.
  const ayahs = await getJSON(`${QP}/mushafs/${WARSH_MUSHAF_ID}/1`);
  const hafsNumbers = [...new Set(ayahs[0].number_in_hafs || [])];
  const keyboard = {
    inline_keyboard: [
      ...TAFSIR_SOURCES.map((s) => [{ text: (s.id === src.id ? "✓ " : "") + s.label, callback_data: "tafsir:" + s.id }]),
      [{ text: "📱 افتح التطبيق لاختيار أي آية", web_app: { url: env.APP_URL } }],
    ],
  };
  let out = `${src.id === 366 ? "أحكام القرطبي — الجامع لأحكام القرآن" : "تفسير الثعالبي الجزائري — الجواهر الحسان"}\nمثال: تفسير أول الفاتحة (الآية 1 عند ورش، رقمها عند حفص ${hafsNumbers.join("، ")}):\n`;
  for (const h of hafsNumbers) {
    const data = await getJSON(`${QP}/ayah/1/${h}/book/${src.id}`);
    const body = (data.content || []).map((c) => plainText(c.text)).join("\n\n");
    out += `\n— عند الآية ${h} بعدّ حفص:\n${body || "لا يوجد نص عند المصدر لهذه الآية."}\n`;
  }
  out += "\nالمصدر: Quranpedia. لاختيار سورة وآية أخرى افتح التطبيق.";
  await send(env, chatId, out, keyboard);
}
async function sendMuwatta(env, chatId) {
  // حديث اليوم من الكتاب الأول (وقوت الصلاة) بالتناوب، بلا اختراع ترقيم.
  const section = await getJSON(`${HADITH}/sections/1.json`);
  const hadiths = section.hadiths || [];
  if (!hadiths.length) throw new Error("empty section");
  const day = Math.floor(Date.now() / 86400000);
  const h = hadiths[day % hadiths.length];
  const grades = (h.grades || []).map((g) => `الدرجة عند ${g.name}: ${g.grade}`).join("\n");
  await send(env, chatId,
    `موطأ الإمام مالك — الكتاب ${h.reference?.book}، الحديث ${h.reference?.hadith}\n\n${h.text}\n\n${grades}\n` +
    "الموطأ فيه المرفوع والموقوف والمرسل والبلاغات، فلا يُقال إن كله صحيح.\n" +
    "لتصفح الموطأ كاملاً والبحث فيه افتح التطبيق.\nالمصدر: hadith-api (ara-malik).",
    mainKeyboard(env));
}
async function sendAdhkar(env, chatId, kind) {
  const all = await getJSON(ADHKAR);
  const rows = all.filter((d) => d.type === 0 || d.type === (kind === "morning" ? 1 : 2))
                  .sort((a, b) => a.order - b.order).slice(0, 5);
  const keyboard = {
    inline_keyboard: [
      [
        { text: "🌅 أذكار الصباح", callback_data: "adhkar:morning" },
        { text: "🌙 أذكار المساء", callback_data: "adhkar:evening" },
      ],
      [{ text: "📱 افتح التطبيق للأذكار كاملة مع العدّاد", web_app: { url: env.APP_URL } }],
    ],
  };
  const body = rows.map((d) =>
    `${d.content}\n(${d.count_description || d.count})${d.source ? "\nالتخريج: " + d.source : ""}`).join("\n\n");
  await send(env, chatId,
    `أذكار ${kind === "morning" ? "الصباح" : "المساء"} — أول ${rows.length}:\n\n${body}\n\n` +
    "الأذكار كاملة مع العدّاد في التطبيق.\nالمصدر: Morning-And-Evening-Adhkar-DB (MIT).",
    keyboard);
}

async function handleUpdate(env, update) {
  const msg = update.message;
  const cb = update.callback_query;
  const chatId = msg?.chat?.id || cb?.message?.chat?.id;
  if (!chatId) return;
  try {
    if (cb) {
      await tg(env, "answerCallbackQuery", { callback_query_id: cb.id });
      const data = cb.data || "";
      if (data === "quran") return sendFatiha(env, chatId);
      if (data === "tafsir") return sendTafsir(env, chatId, TAFSIR_SOURCES[0].id);
      if (data.startsWith("tafsir:")) return sendTafsir(env, chatId, Number(data.slice(7)));
      if (data === "muwatta") return sendMuwatta(env, chatId);
      if (data === "adhkar") return sendAdhkar(env, chatId, "morning");
      if (data.startsWith("adhkar:")) return sendAdhkar(env, chatId, data.slice(7));
      if (data === "sources") return send(env, chatId, SOURCES_TEXT, mainKeyboard(env));
      return send(env, chatId, WELCOME, mainKeyboard(env));
    }
    const text = (msg.text || "").trim();
    if (text.startsWith("/quran")) return sendFatiha(env, chatId);
    if (text.startsWith("/tafsir")) return sendTafsir(env, chatId, TAFSIR_SOURCES[0].id);
    if (text.startsWith("/muwatta")) return sendMuwatta(env, chatId);
    if (text.startsWith("/adhkar")) return sendAdhkar(env, chatId, "morning");
    if (text.startsWith("/sources")) return send(env, chatId, SOURCES_TEXT, mainKeyboard(env));
    return send(env, chatId, WELCOME, mainKeyboard(env));
  } catch (e) {
    await send(env, chatId,
      "تعذّر جلب المحتوى من مصدره الآن، ولا نعرض نصاً بديلاً من عندنا. أعد المحاولة بعد قليل.",
      mainKeyboard(env)).catch(() => {});
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({ ok: true, app: "quran-karim", riwaya: "warsh", tafsir: TAFSIR_SOURCES.map((s) => s.id) });
    }

    // مرة واحدة بعد النشر: افتح /setup باش يتربط البوت ويتضبط الاسم والأوامر.
    // ما يحتاجش مفتاح: التفعيل يربط البوت بهذا الـWorker برك،
    // والسر يبقى داخل Cloudflare وما يخرجش.
    if (url.pathname === "/setup") {
      if (!env.WEBHOOK_SECRET) return new Response("missing secret", { status: 500 });
      const hook = `${url.origin}/webhook/${env.WEBHOOK_SECRET}`;
      const set = await tg(env, "setWebhook", { url: hook, allowed_updates: ["message", "callback_query"] });
      await tg(env, "setMyName", { name: "القرآن الكريم" });
      await tg(env, "setMyDescription", {
        description: "القرآن الكريم برواية ورش عن نافع، تفسير على المذهب المالكي، موطأ الإمام مالك، وأذكار الصباح والمساء. مجاني بالكامل.",
      });
      await tg(env, "setMyShortDescription", { short_description: "مصحف ورش · تفسير مالكي · الموطأ · الأذكار" });
      await tg(env, "setMyCommands", {
        commands: [
          { command: "start", description: "القائمة الرئيسية" },
          { command: "quran", description: "المصحف برواية ورش" },
          { command: "tafsir", description: "التفسير المالكي" },
          { command: "muwatta", description: "موطأ الإمام مالك" },
          { command: "adhkar", description: "أذكار الصباح والمساء" },
          { command: "sources", description: "المصادر" },
        ],
      });
      const me = await tg(env, "getMe", {});
      return Response.json({ ok: Boolean(set.ok), bot: me.result?.username || null, name: me.result?.first_name || null });
    }

    if (url.pathname === `/webhook/${env.WEBHOOK_SECRET}` && request.method === "POST") {
      let update;
      try { update = await request.json(); } catch { return new Response("bad json", { status: 400 }); }
      const work = handleUpdate(env, update).catch(() => {});
      if (typeof request.waitUntil === "function") request.waitUntil(work);
      else await work;
      return Response.json({ ok: true });
    }

    return new Response("القرآن الكريم", { status: 200 });
  },
};
