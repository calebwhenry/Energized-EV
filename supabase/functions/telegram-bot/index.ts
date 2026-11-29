// Energized-EV listing bot (Telegram proof of concept; the same core can later sit behind Quo).
//
// The owner texts the bot in plain English: "got 2 in: 2017 X P100D black/white 37k FSD $41,900 and a
// 2014 S 85 red/tan 91k $12.5k", "the red 85 sold", "drop the X to 39,900", "take the last one down".
// OpenAI reads the message and the bot updates the website's inventory (Supabase `cars`) straight away,
// then replies with what it did. Photos go on the car being discussed (else the newest).
//
// Secrets (Supabase > Edge Functions > Secrets):
//   TELEGRAM_BOT_TOKEN        from @BotFather
//   TELEGRAM_WEBHOOK_SECRET   any long random string; also passed to setWebhook as secret_token
//   ALLOWED_CHAT_IDS          comma-separated Telegram chat ids allowed to use the bot (send /start to see yours)
//   OPENAI_API_KEY            for reading the messages
//   OPENAI_MODEL              optional, defaults to gpt-4.1
//   OPENAI_REASONING          optional reasoning effort, defaults to medium
//   SITE_URL                  optional, defaults to https://energized-ev.com (used for links in replies)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const env = (k: string) => Deno.env.get(k) ?? "";
const TG = `https://api.telegram.org/bot${env("TELEGRAM_BOT_TOKEN")}`;
const SITE = (env("SITE_URL") || "https://energized-ev.com").replace(/\/$/, "");
const MODEL_ID = env("OPENAI_MODEL") || "gpt-4.1";
const REASONING = env("OPENAI_REASONING") || "medium";
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

// Factory colours; the website paints the 3D car with paint_hex.
const PAINTS: Record<string, string> = {
  "Pearl White Multi-Coat": "#e9e8e3", "Solid White": "#f1f1ee", "Solid Black": "#0b0b0c",
  "Obsidian Black Metallic": "#15171b", "Midnight Silver Metallic": "#43474d", "Steel Grey Metallic": "#5b5f63",
  "Silver Metallic": "#a6aaaf", "Titanium Metallic": "#6e6858", "Deep Blue Metallic": "#1d376b",
  "Blue Metallic": "#2b4e8c", "Red Multi-Coat": "#9a1018", "Signature Red": "#a3141d",
  "Green Metallic": "#2f4a3b", "Brown Metallic": "#5a4636",
};
const FIELDS = ["year", "model", "trim", "paint", "interior", "miles", "price", "wheels", "calipers", "mcu", "autopilot", "fsd", "fusc", "title", "notes", "status"] as const;
type Car = Partial<Record<(typeof FIELDS)[number], any>> & { id?: string };

/* ---------------- Telegram ---------------- */
async function tg(method: string, body: unknown) {
  const r = await fetch(`${TG}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
}
const say = (chat: number, text: string) => tg("sendMessage", { chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
const money = (n?: number) => (n ? "$" + n.toLocaleString("en-US") : "no price yet");
const miles = (n?: number) => (n != null ? n.toLocaleString("en-US") + " mi" : "miles?");
const titleOf = (c: Car) => `${c.year ?? ""} Model ${c.model ?? "?"} ${c.trim ?? ""}`.replace(/\s+/g, " ").trim();
const link = (c: Car) => `<a href="${SITE}/inventory.html#${c.id}">${esc(titleOf(c))}</a>`;

/* ---------------- inventory ---------------- */
async function inventory() {
  const { data } = await db.from("cars")
    .select("id,status,year,model,trim,paint,interior,miles,price,mcu,fsd,fusc,listed_at")
    .neq("status", "hidden").order("listed_at", { ascending: false }).limit(80);
  return data ?? [];
}
const slug = (c: Car) => `${c.year ?? ""}-model-${c.model ?? ""}-${c.trim ?? ""}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "car";
async function uniqueId(base: string) {
  for (let n = 1; n < 50; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    const { data } = await db.from("cars").select("id").eq("id", id).maybeSingle();
    if (!data) return id;
  }
  return `${base}-${Date.now()}`;
}
function clean(c: Car) {
  const row: Record<string, unknown> = {};
  for (const k of FIELDS) if (c[k] !== undefined && c[k] !== null && c[k] !== "") row[k] = c[k];
  if (typeof row.paint === "string" && PAINTS[row.paint as string]) row.paint_hex = PAINTS[row.paint as string];
  return row;
}

/* ---------------- conversation memory ---------------- */
const HISTORY_TURNS = 16;            // last messages sent to the model
const HISTORY_HOURS = 12;            // older than this is a new conversation
async function history(chat: number) {
  const since = new Date(Date.now() - HISTORY_HOURS * 3600e3).toISOString();
  const { data } = await db.from("bot_messages").select("role,content,car_ids,created_at")
    .eq("chat_id", chat).gte("created_at", since).order("created_at", { ascending: false }).limit(HISTORY_TURNS);
  return (data ?? []).reverse();
}
async function remember(chat: number, role: "user" | "assistant", content: string, car_ids: string[] = []) {
  await db.from("bot_messages").insert({ chat_id: chat, role, content, car_ids });
}
const plain = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/* ---------------- OpenAI: plain English -> inventory changes ---------------- */
const SYSTEM = `You manage the online inventory for Energized-EV, a used Tesla dealer and repair shop in Pomona, CA.
The owner texts you in plain English. Work out what he wants and return it with the update_inventory function. Changes go live on the website immediately, so be accurate.

Adding cars:
- A message can describe one car or several ("a fleet"); each becomes its own entry in new_cars.
- Shorthand: "37k" miles = 37000; "$12.5k", "12.5k" or "12,500" for a price = 12500; "P100D", "90D", "85" are trims; "Performance 100D" = P100D; Model X trims always end in D.
- "black on white" / "black/white" = black paint, white interior. Interior is one of: Black, White, Tan, Grey, Cream.
- paint must be exactly one of: ${Object.keys(PAINTS).join(", ")}. Map loose names: white -> Pearl White Multi-Coat; grey/gray -> Midnight Silver Metallic; silver -> Silver Metallic; blue -> Deep Blue Metallic; red -> Red Multi-Coat; black -> Solid Black unless he says metallic/obsidian.
- mcu: "MCU2" if he says upgraded/MCU2, otherwise "MCU1" for Model S/X built before about March 2018, "MCU2" after.
- fsd / fusc (free unlimited supercharging) only true if he says so.
- Never invent a price, mileage or option. Leave unknown fields out.

Changing cars already listed (use their id from the inventory list):
- "sold", "pending", "back on the market" -> status sold / pending / available.
- "take it down", "remove", "delete", "undo that" -> status hidden. "the last one" means the most recently listed.
- Price, mileage or any other correction -> include just the fields that change.
- Use the conversation so far. If he gives details without naming a car ("price is 24k", "it has white seats", "actually it's 68k miles"), they're for the car you were just talking about: the car_ids on your most recent turn, or the car he just added. Update that car; don't ask.
- If your last turn says a car failed to save, and he now adds details, list the car again in new_cars with everything known so far.
- Only if it's genuinely unclear which listed car he means, change nothing and ask in reply.

reply: written before the changes are saved, so describe what you're doing, not what is done. One or two short sentences, like a text from a sharp assistant. Mention anything important that's missing (for example no price). Don't list every field; the bot adds a summary.
If the message isn't about inventory, just answer briefly in reply and change nothing.`;

const TOOL = {
  type: "function",
  name: "update_inventory",
  description: "Cars to add to the website and changes to cars already listed.",
  strict: false,
  parameters: {
    type: "object",
    properties: {
      reply: { type: "string" },
      new_cars: {
        type: "array",
        items: {
          type: "object",
          properties: {
            year: { type: "integer" }, model: { type: "string", enum: ["S", "X", "3", "Y"] }, trim: { type: "string" },
            paint: { type: "string", enum: Object.keys(PAINTS) }, interior: { type: "string" }, miles: { type: "integer" },
            price: { type: "integer" }, wheels: { type: "string" }, calipers: { type: "string" }, mcu: { type: "string", enum: ["MCU1", "MCU2"] },
            autopilot: { type: "string" }, fsd: { type: "boolean" }, fusc: { type: "boolean" }, title: { type: "string" }, notes: { type: "string" },
          },
        },
      },
      updates: {
        type: "array",
        items: {
          type: "object",
          required: ["id"],
          properties: {
            id: { type: "string" }, status: { type: "string", enum: ["available", "pending", "sold", "hidden"] },
            price: { type: "integer" }, miles: { type: "integer" }, paint: { type: "string", enum: Object.keys(PAINTS) },
            interior: { type: "string" }, trim: { type: "string" }, year: { type: "integer" }, fsd: { type: "boolean" }, fusc: { type: "boolean" },
            mcu: { type: "string", enum: ["MCU1", "MCU2"] }, notes: { type: "string" }, title: { type: "string" },
          },
        },
      },
    },
    required: ["reply"],
  },
};

async function interpret(text: string, inv: unknown[], past: { role: string; content: string; car_ids: string[] }[]) {
  // Responses API: needed for function tools together with reasoning effort on newer models.
  const r = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { authorization: `Bearer ${env("OPENAI_API_KEY")}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL_ID,
      reasoning: { effort: REASONING },
      instructions: SYSTEM,
      tools: [TOOL],
      tool_choice: "required",
      input: [
        ...past.map(m => ({ role: m.role, content: m.car_ids.length ? `${m.content}\n[car_ids: ${m.car_ids.join(", ")}]` : m.content })),
        { role: "user", content: `Today: ${new Date().toISOString().slice(0, 10)}\nCurrently listed (newest first):\n${JSON.stringify(inv)}\n\nOwner's message:\n${text}` },
      ],
    }),
  });
  if (!r.ok) throw new Error(`OpenAI ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const out = await r.json();
  const call = (out.output || []).find((o: { type: string; name?: string }) => o.type === "function_call" && o.name === "update_inventory");
  if (!call) throw new Error("OpenAI didn't return a structured answer");
  return JSON.parse(call.arguments) as { reply: string; new_cars?: Car[]; updates?: Car[] };
}

/* ---------------- handlers ---------------- */
async function onText(chat: number, text: string) {
  if (/^\/(list|inventory)\b/i.test(text)) {
    const inv = await inventory();
    return say(chat, inv.length ? inv.map((c: any) => `${link(c)}, ${esc(money(c.price))} (${esc(c.status)})`).join("\n") : "No cars listed yet.");
  }
  if (/^\/(new|reset)\b/i.test(text)) {
    await db.from("bot_messages").delete().eq("chat_id", chat);
    return say(chat, "Fresh start. I've forgotten our conversation (the listings are unchanged).");
  }
  if (/^\/(help|start)\b/i.test(text)) {
    return say(chat, "Text me about cars in plain English and I'll update the website.\n\n" +
      "• <i>Just got a 2017 X P100D, black on white, 37k, FSD, $41,900</i>\n" +
      "• <i>Two more: 2014 S 85 red/tan 91k 12.5k and a 2016 S 90D grey 63k</i>\n" +
      "• <i>The red 85 sold</i>  • <i>Drop the X to 39,900</i>  • <i>Take the last one down</i>\n\n" +
      "Send photos any time; they go on the car we're talking about. /list shows what's live, /new starts a fresh conversation.");
  }
  await tg("sendChatAction", { chat_id: chat, action: "typing" });
  const [inv, past] = await Promise.all([inventory(), history(chat)]);
  const result = await interpret(text, inv, past);
  const done: string[] = [];
  const touched: string[] = [];
  let failed = false;

  for (const c of result.new_cars ?? []) {
    const row = clean(c);
    const id = await uniqueId(slug(c));
    const { error } = await db.from("cars").insert({ ...row, id, status: "available", listed_at: new Date().toISOString() });
    if (error) { failed = true; console.error(error); } else touched.push(id);
    done.push(error ? `✗ Couldn't add ${esc(titleOf(c))}: ${esc(error.message)}`
      : `✓ Listed ${link({ ...c, id })}: ${esc(c.paint ?? "paint?")} over ${esc(c.interior ?? "?")}, ${esc(miles(c.miles))}, ${esc(money(c.price))}${c.fsd ? ", FSD" : ""}${c.fusc ? ", free supercharging" : ""}`);
  }
  for (const u of result.updates ?? []) {
    const { id, ...rest } = u;
    const patch = clean(rest as Car);
    if (!id || !Object.keys(patch).length) continue;
    const { data, error } = await db.from("cars").update(patch).eq("id", id).select("id,year,model,trim").maybeSingle();
    if (error || !data) { failed = true; if (error) console.error(error); } else touched.push(id);
    const what = Object.entries(patch).filter(([k]) => k !== "paint_hex").map(([k, v]) => k === "status" ? (v === "hidden" ? "taken down" : `marked ${v}`) : `${k} → ${k === "price" ? money(v as number) : k === "miles" ? miles(v as number) : v}`).join(", ");
    done.push(error || !data ? `✗ Couldn't update ${esc(id)}${error ? ": " + esc(error.message) : " (not found)"}` : `✓ ${link(data)}: ${esc(what)}`);
  }
  // If anything failed to save, don't let the model's "added it" stand; show only what actually happened.
  const out = [failed ? "" : esc(result.reply), done.join("\n")].filter(Boolean).join("\n\n") || esc(result.reply);
  await remember(chat, "user", text);
  await remember(chat, "assistant", plain(out), touched);
  return say(chat, out);
}

async function onPhoto(chat: number, photos: { file_id: string; width: number }[]) {
  const best = photos.reduce((a, b) => (b.width > a.width ? b : a));
  const f = await tg("getFile", { file_id: best.file_id });
  const bin = await (await fetch(`https://api.telegram.org/file/bot${env("TELEGRAM_BOT_TOKEN")}/${f.result.file_path}`)).arrayBuffer();
  // The car we were just talking about, otherwise the newest listing.
  const recent = (await history(chat)).reverse().find(m => m.car_ids?.length)?.car_ids?.[0];
  let car: Car | null = null;
  if (recent) car = (await db.from("cars").select("id,year,model,trim").eq("id", recent).neq("status", "hidden").maybeSingle()).data;
  if (!car) car = (await db.from("cars").select("id,year,model,trim").neq("status", "hidden").order("listed_at", { ascending: false }).limit(1).maybeSingle()).data;
  if (!car) return say(chat, "Got the photo, but there's no car to put it on yet. Text me the car first.");
  const path = `${car.id!}/${Date.now()}-${best.file_id.slice(-8)}.jpg`;
  const up = await db.storage.from("car-photos").upload(path, bin, { contentType: "image/jpeg" });
  if (up.error) return say(chat, `Couldn't save that photo: ${esc(up.error.message)}`);
  await db.rpc("append_car_photo", { p_id: car.id!, p_url: db.storage.from("car-photos").getPublicUrl(path).data.publicUrl });
  await remember(chat, "assistant", `Photo added to the ${titleOf(car)}.`, [car.id!]);
  return say(chat, `Photo added to the ${link(car)}.`);
}

Deno.serve(async req => {
  if (req.method !== "POST") return new Response("ok");
  if (req.headers.get("x-telegram-bot-api-secret-token") !== env("TELEGRAM_WEBHOOK_SECRET")) return new Response("forbidden", { status: 403 });
  const update = await req.json().catch(() => null);
  const msg = update?.message ?? update?.edited_message;
  const chat: number | undefined = msg?.chat?.id;
  if (!chat) return new Response("ok");
  const allowed = env("ALLOWED_CHAT_IDS").split(",").map(s => s.trim()).filter(Boolean);
  if (!allowed.includes(String(chat))) {
    // Only reveal the chat id, so the owner can add it to ALLOWED_CHAT_IDS during setup.
    if (msg?.text?.startsWith("/start")) await say(chat, `This bot is private. Your chat id is <code>${chat}</code>.`);
    return new Response("ok");
  }
  const work = (async () => {
    try {
      if (msg.photo) { if (msg.caption) await onText(chat, msg.caption); await onPhoto(chat, msg.photo); }
      else if (msg.text) await onText(chat, msg.text);
    } catch (e) {
      console.error(e);
      await say(chat, `Something went wrong: ${esc((e as Error).message)}`);
    }
  })();
  // Answer Telegram immediately (so it never retries a slow update) and finish in the background.
  // @ts-ignore EdgeRuntime is provided by Supabase
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work); else await work;
  return new Response("ok");
});
