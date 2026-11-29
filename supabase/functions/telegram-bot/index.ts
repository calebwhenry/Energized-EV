// Energized-EV listing bot (Telegram proof of concept; the same core will later sit behind Quo).
//
// The owner texts the bot about incoming cars in plain words ("got 2 in: 2017 X P100D black/white 37k FSD
// $41,900 and a 2014 S 85 red/tan 91k $12.5k"). Claude turns that into structured listings, the bot replies
// with a summary and Publish / Cancel buttons, and on Publish the cars go live on the website (Supabase
// `cars` table) and are posted to the Facebook Page. Photos sent to the bot attach to the newest car.
//
// Secrets (Supabase > Edge Functions > Secrets):
//   TELEGRAM_BOT_TOKEN        from @BotFather
//   TELEGRAM_WEBHOOK_SECRET   any long random string; also passed to setWebhook as secret_token
//   ALLOWED_CHAT_IDS          comma-separated Telegram chat ids allowed to use the bot (send /start to see yours)
//   ANTHROPIC_API_KEY         for reading the messages
//   SITE_URL                  e.g. https://energized-ev.com (used in replies and Facebook links)
//   FB_PAGE_ID, FB_PAGE_TOKEN optional; when set, published cars are posted to the Facebook Page
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const env = (k: string) => Deno.env.get(k) ?? "";
const TG = `https://api.telegram.org/bot${env("TELEGRAM_BOT_TOKEN")}`;
const SITE = env("SITE_URL").replace(/\/$/, "") || "https://energized-ev.com";
const MODEL_ID = "claude-sonnet-5-5";
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

// Factory colours of the cars he sells; the website paints the 3D car with paintHex.
const PAINTS: Record<string, string> = {
  "Pearl White Multi-Coat": "#e9e8e3", "Solid White": "#f1f1ee", "Solid Black": "#0b0b0c",
  "Obsidian Black Metallic": "#15171b", "Midnight Silver Metallic": "#43474d", "Steel Grey Metallic": "#5b5f63",
  "Silver Metallic": "#a6aaaf", "Titanium Metallic": "#6e6858", "Deep Blue Metallic": "#1d376b",
  "Blue Metallic": "#2b4e8c", "Red Multi-Coat": "#9a1018", "Signature Red": "#a3141d",
  "Green Metallic": "#2f4a3b", "Brown Metallic": "#5a4636",
};

type Car = {
  id?: string; status?: string; year?: number; model?: string; trim?: string; paint?: string; paintHex?: string;
  interior?: string; miles?: number; price?: number; wheels?: string; calipers?: string; mcu?: string;
  autopilot?: string; fsd?: boolean; fusc?: boolean; title?: string; notes?: string; photos?: string[];
};

/* ---------------- Telegram helpers ---------------- */
async function tg(method: string, body: unknown) {
  const r = await fetch(`${TG}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
}
const say = (chat: number, text: string, extra: Record<string, unknown> = {}) =>
  tg("sendMessage", { chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
const money = (n?: number) => (n ? "$" + n.toLocaleString("en-US") : "price TBD");
const miles = (n?: number) => (n != null ? n.toLocaleString("en-US") + " mi" : "miles TBD");
const titleOf = (c: Car) => `${c.year ?? ""} Model ${c.model ?? "?"} ${c.trim ?? ""}`.replace(/\s+/g, " ").trim();
const line = (c: Car, i?: number) =>
  `${i != null ? `<b>${i + 1}.</b> ` : ""}<b>${esc(titleOf(c))}</b>, ${esc(money(c.price))}\n   ${esc(c.paint ?? "paint?")} over ${esc(c.interior ?? "?")}, ${esc(miles(c.miles))}` +
  `${c.fsd ? ", FSD" : ""}${c.fusc ? ", free supercharging" : ""}${c.mcu ? ", " + esc(c.mcu) : ""}${c.photos?.length ? `, ${c.photos.length} photo${c.photos.length > 1 ? "s" : ""}` : ""}`;

/* ---------------- drafts + inventory ---------------- */
async function getDraft(chat: number): Promise<Car[]> {
  const { data } = await db.from("bot_drafts").select("cars").eq("chat_id", chat).maybeSingle();
  return (data?.cars as Car[]) ?? [];
}
const setDraft = (chat: number, cars: Car[]) => db.from("bot_drafts").upsert({ chat_id: chat, cars, updated_at: new Date().toISOString() });
async function listed() {
  const { data } = await db.from("cars").select("id,status,year,model,trim,paint,price,miles").order("listed_at", { ascending: false }).limit(60);
  return data ?? [];
}
const slug = (c: Car) => `${c.year ?? ""}-model-${c.model ?? ""}-${c.trim ?? ""}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
async function uniqueId(base: string) {
  for (let n = 1; n < 50; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    const { data } = await db.from("cars").select("id").eq("id", id).maybeSingle();
    if (!data) return id;
  }
  return `${base}-${Date.now()}`;
}
const toRow = (c: Car, id: string) => ({
  id, status: "available", year: c.year ?? null, model: c.model ?? null, trim: c.trim ?? null, paint: c.paint ?? null,
  paint_hex: c.paintHex ?? (c.paint ? PAINTS[c.paint] : null) ?? null, interior: c.interior ?? null, miles: c.miles ?? null,
  price: c.price ?? null, wheels: c.wheels ?? null, calipers: c.calipers ?? null, mcu: c.mcu ?? null, autopilot: c.autopilot ?? null,
  fsd: !!c.fsd, fusc: !!c.fusc, title: c.title ?? null, notes: c.notes ?? null, photos: c.photos ?? [], listed_at: new Date().toISOString(),
});

/* ---------------- Claude: words -> listings ---------------- */
const SYSTEM = `You run the listing desk for Energized-EV, a used Tesla dealer and repair shop in Pomona, CA.
The owner texts you about cars. Keep the pending draft (cars parsed but not yet published) up to date and handle requests about cars already listed.
Rules:
- One message can describe several cars ("a fleet"). Each becomes its own draft entry.
- Shorthand: "37k" = 37000 miles; "$12.5k" or "12.5" for a price = 12500; "P100D", "90D", "85" are trims; "Performance 100D" = P100D; Model X trims always end in D.
- "black on white" / "black/white" = black paint, white interior. Interior is one of Black, White, Tan, Grey, Cream.
- Paint must be one of: ${Object.keys(PAINTS).join(", ")}. Map loose names ("white" -> Pearl White Multi-Coat, "grey"/"gray" -> Midnight Silver Metallic, "blue" -> Deep Blue Metallic, "red" -> Red Multi-Coat, "black" -> Solid Black unless he says metallic/obsidian).
- MCU1 for Model S/X built before about March 2018 unless he says upgraded/MCU2. FSD and free supercharging (FUSC) only if he says so.
- Never invent a price, mileage or option he didn't give. Leave unknown fields out, and mention what's missing in your reply.
- If he corrects something ("price on the red one is 13k", "make the second one 41k miles"), return the whole updated draft.
- If he's talking about a car that is already listed (sold, pending, price change, take it down), use listing_updates with that car's id. Status values: available, pending, sold, hidden.
- Keep "reply" short and friendly, like a text from a sharp assistant. Do not restate every field; the bot shows the summary itself.`;

const TOOL = {
  name: "update_inventory",
  description: "Return the new pending draft and any changes to cars already listed.",
  input_schema: {
    type: "object",
    properties: {
      reply: { type: "string" },
      draft: {
        type: "array", items: {
          type: "object", properties: {
            year: { type: "integer" }, model: { type: "string", enum: ["S", "X", "3", "Y"] }, trim: { type: "string" },
            paint: { type: "string", enum: Object.keys(PAINTS) }, interior: { type: "string" }, miles: { type: "integer" },
            price: { type: "integer" }, wheels: { type: "string" }, calipers: { type: "string" }, mcu: { type: "string", enum: ["MCU1", "MCU2"] },
            autopilot: { type: "string" }, fsd: { type: "boolean" }, fusc: { type: "boolean" }, title: { type: "string" }, notes: { type: "string" },
          },
        },
      },
      listing_updates: {
        type: "array", items: {
          type: "object", required: ["id"], properties: {
            id: { type: "string" }, status: { type: "string", enum: ["available", "pending", "sold", "hidden"] },
            price: { type: "integer" }, miles: { type: "integer" }, notes: { type: "string" },
          },
        },
      },
    },
    required: ["reply", "draft"],
  },
};

async function think(text: string, draft: Car[], inventory: unknown[]) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": env("ANTHROPIC_API_KEY"), "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL_ID, max_tokens: 2000, system: SYSTEM, tools: [TOOL], tool_choice: { type: "tool", name: "update_inventory" },
      messages: [{
        role: "user",
        content: `Pending draft (JSON, photos omitted):\n${JSON.stringify(draft.map(({ photos, ...c }) => c))}\n\nCars already listed:\n${JSON.stringify(inventory)}\n\nOwner's message:\n${text}`,
      }],
    }),
  });
  if (!r.ok) throw new Error(`Claude ${r.status}: ${await r.text()}`);
  const out = await r.json();
  const use = out.content?.find((b: { type: string }) => b.type === "tool_use");
  if (!use) throw new Error("no structured reply");
  return use.input as { reply: string; draft: Car[]; listing_updates?: { id: string; status?: string; price?: number; miles?: number; notes?: string }[] };
}

/* ---------------- Facebook Page ---------------- */
async function postToFacebook(c: Car, id: string): Promise<string | null> {
  const page = env("FB_PAGE_ID"), token = env("FB_PAGE_TOKEN");
  if (!page || !token) return null;
  const link = `${SITE}/inventory.html#${id}`;
  const message = `Just in: ${titleOf(c)}\n${c.paint ?? ""} over ${c.interior ?? ""} interior, ${miles(c.miles)}\n` +
    `${c.fsd ? "Full Self-Driving\n" : ""}${c.fusc ? "Free Supercharging\n" : ""}${money(c.price)}\n\nSee it in 3D: ${link}\nCall or text (951) 732-8697`;
  const photo = c.photos?.[0];
  const url = photo ? `https://graph.facebook.com/v21.0/${page}/photos` : `https://graph.facebook.com/v21.0/${page}/feed`;
  const body = new URLSearchParams(photo ? { url: photo, caption: message, access_token: token } : { message, link, access_token: token });
  const r = await fetch(url, { method: "POST", body });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message ?? `Facebook ${r.status}`);
  return j.post_id ?? j.id ?? null;
}

/* ---------------- handlers ---------------- */
const BUTTONS = { inline_keyboard: [[{ text: "Publish", callback_data: "publish" }, { text: "Cancel", callback_data: "cancel" }]] };

async function showDraft(chat: number, draft: Car[], lead = "") {
  if (!draft.length) return say(chat, lead || "Nothing pending.");
  return say(chat, `${lead ? esc(lead) + "\n\n" : ""}${draft.map(line).join("\n")}\n\nPublish ${draft.length > 1 ? `these ${draft.length} cars` : "this car"} to the website and Facebook?`, { reply_markup: BUTTONS });
}

async function onText(chat: number, text: string) {
  if (/^\/(list|inventory)\b/i.test(text)) {
    const inv = await listed();
    return say(chat, inv.length ? inv.map((c: any) => `${esc(titleOf(c))}, ${esc(money(c.price))} (${esc(c.status)})`).join("\n") : "No cars listed yet.");
  }
  if (/^\/(draft|pending)\b/i.test(text)) return showDraft(chat, await getDraft(chat));
  if (/^\/(help|start)\b/i.test(text)) {
    return say(chat, "Text me the cars you just got, in your own words (one or many). I'll show you what I understood, then tap Publish.\nSend photos any time; they go on the newest car.\nYou can also say things like \"the red 85 sold\" or \"drop the X to 39,900\".\n/list shows what's live, /pending shows the draft.");
  }
  await tg("sendChatAction", { chat_id: chat, action: "typing" });
  const draft = await getDraft(chat);
  const result = await think(text, draft, await listed());
  // Keep photos attached to the cars they were sent for (matched by position, since edits keep order).
  const next = (result.draft ?? []).map((c, i) => ({ ...c, paintHex: c.paint ? PAINTS[c.paint] : undefined, photos: draft[i]?.photos ?? [] }));
  await setDraft(chat, next);
  const changed: string[] = [];
  for (const u of result.listing_updates ?? []) {
    const patch: Record<string, unknown> = {};
    for (const k of ["status", "price", "miles", "notes"] as const) if (u[k] != null) patch[k] = u[k];
    if (!Object.keys(patch).length) continue;
    const { error } = await db.from("cars").update(patch).eq("id", u.id);
    changed.push(error ? `Couldn't update ${u.id}: ${error.message}` : `Updated ${u.id}: ${Object.entries(patch).map(([k, v]) => `${k} → ${v}`).join(", ")}`);
  }
  if (changed.length) await say(chat, esc(changed.join("\n")));
  return next.length ? showDraft(chat, next, result.reply) : say(chat, esc(result.reply));
}

async function onPhoto(chat: number, photos: { file_id: string; width: number }[]) {
  const best = photos.reduce((a, b) => (b.width > a.width ? b : a));
  const f = await tg("getFile", { file_id: best.file_id });
  const bin = await (await fetch(`https://api.telegram.org/file/bot${env("TELEGRAM_BOT_TOKEN")}/${f.result.file_path}`)).arrayBuffer();
  const path = `${chat}/${Date.now()}-${best.file_id.slice(-8)}.jpg`;
  const up = await db.storage.from("car-photos").upload(path, bin, { contentType: "image/jpeg" });
  if (up.error) return say(chat, `Couldn't save that photo: ${esc(up.error.message)}`);
  const url = db.storage.from("car-photos").getPublicUrl(path).data.publicUrl;
  const { data: onDraft } = await db.rpc("append_draft_photo", { p_chat: chat, p_url: url });
  if (onDraft) return say(chat, `Photo added to the ${esc(titleOf(onDraft as Car))} (draft).`);
  const { data } = await db.from("cars").select("id,year,model,trim").order("listed_at", { ascending: false }).limit(1).maybeSingle();
  if (!data) return say(chat, "Got the photo, but there's no car to put it on yet. Text me the car first.");
  await db.rpc("append_car_photo", { p_id: data.id, p_url: url });
  return say(chat, `Photo added to the ${esc(titleOf(data))} on the website.`);
}

async function onButton(chat: number, msgId: number, data: string, cbId: string) {
  await tg("answerCallbackQuery", { callback_query_id: cbId });
  await tg("editMessageReplyMarkup", { chat_id: chat, message_id: msgId, reply_markup: { inline_keyboard: [] } });
  const draft = await getDraft(chat);
  if (data === "cancel") { await setDraft(chat, []); return say(chat, "Cancelled. Nothing was published."); }
  if (!draft.length) return say(chat, "There's nothing pending to publish.");
  const out: string[] = [];
  for (const c of draft) {
    const id = await uniqueId(slug(c) || "car");
    const { error } = await db.from("cars").insert(toRow(c, id));
    if (error) { out.push(`✗ ${esc(titleOf(c))}: ${esc(error.message)}`); continue; }
    let fb = "";
    try {
      const post = await postToFacebook(c, id);
      if (post) { await db.from("cars").update({ fb_post_id: post }).eq("id", id); fb = ", posted to Facebook"; }
      else fb = ", Facebook not connected yet";
    } catch (e) { fb = `, Facebook failed: ${esc((e as Error).message)}`; }
    out.push(`✓ <a href="${SITE}/inventory.html#${id}">${esc(titleOf(c))}</a> is live${fb}`);
  }
  await setDraft(chat, []);
  return say(chat, out.join("\n"));
}

Deno.serve(async req => {
  if (req.method !== "POST") return new Response("ok");
  if (req.headers.get("x-telegram-bot-api-secret-token") !== env("TELEGRAM_WEBHOOK_SECRET")) return new Response("forbidden", { status: 403 });
  const update = await req.json().catch(() => null);
  const msg = update?.message ?? update?.edited_message;
  const cb = update?.callback_query;
  const chat: number | undefined = msg?.chat?.id ?? cb?.message?.chat?.id;
  if (!chat) return new Response("ok");
  const allowed = env("ALLOWED_CHAT_IDS").split(",").map(s => s.trim()).filter(Boolean);
  if (!allowed.includes(String(chat))) {
    // Only reveal the chat id, so the owner can add it to ALLOWED_CHAT_IDS during setup.
    if (msg?.text?.startsWith("/start")) await say(chat, `This bot is private. Your chat id is <code>${chat}</code>.`);
    return new Response("ok");
  }
  const work = (async () => {
    try {
      if (cb) await onButton(chat, cb.message.message_id, cb.data, cb.id);
      else if (msg?.photo) { if (msg.caption) await onText(chat, msg.caption); await onPhoto(chat, msg.photo); }
      else if (msg?.text) await onText(chat, msg.text);
    } catch (e) {
      console.error(e);
      await say(chat, `Something went wrong: ${esc((e as Error).message)}`);
    }
  })();
  // Answer Telegram right away (so it never retries) and finish the work in the background.
  // @ts-ignore EdgeRuntime is provided by Supabase
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work); else await work;
  return new Response("ok");
});
