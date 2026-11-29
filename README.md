# Energized-EV website

Static site for [Energized-EV](https://energized-ev.com), Tesla high-voltage battery and drive unit repair in Pomona, CA. No build step: plain HTML, CSS and JS, ready for GitHub Pages or any static host.

## Pages
| File | Page |
|---|---|
| `index.html` | Home: hero, services, inventory preview, why us, shop gallery, contact |
| `services.html` | Services with price ranges, capabilities |
| `inventory.html` | **New** inventory page (filters, sort, detail dialog) |
| `faq.html` | FAQ |
| `warranty.html` | Warranty terms |
| `book.html` | Booking options and appointment request |

## Inventory
Cars are rendered by `assets/js/inventory.js` from `data/inventory.json`. Every listing in that file is currently a **sample** (`"sample": true`), and the inventory page shows a banner while any sample remains.

To go live, replace the file (or point `DATA_URL` in `inventory.js` at an API returning the same shape):

```json
{ "id": "2015-model-s-p90d", "status": "available|pending|sold", "listed": "2026-11-26",
  "year": 2015, "model": "S|X", "trim": "P90D", "paint": "Pearl White", "paintHex": "#e9e8e3",
  "interior": "Black", "miles": 41200, "price": 21900, "wheels": "21\" Arachnid",
  "mcu": "MCU1", "autopilot": "AP1", "fsd": false, "fusc": true, "title": "Clean",
  "notes": "…", "photos": ["https://…/front.jpg"] }
```

Card images are 3D renders of each car; a paint-coloured side profile shows until they finish loading. Sold cars are hidden from the home page preview.

## 3D cars
`assets/js/car3d.js` is a Three.js engine (loaded only on pages with inventory). It renders every card image from the real model, and when a car is selected it flies the live model out of its card into the listing view: the car spins, its reflections update every frame and its lights switch on as it reaches full size. The same canvas then becomes the orbit viewer (drag, zoom, Front/Side/Rear/Spin).

Per listing, `paintHex` sets the paint (finish inferred from the paint name), `calipers` or a `P` trim sets caliper colour, and `interior` or `interiorHex` sets the seats.

**Current model:** placeholder "Tesla 2018 Model 3" by Ameer Studio ([Sketchfab](https://sketchfab.com/3d-models/tesla-2018-model-3-5ef9b845aaf44203b6d04e2c677e444f)), licensed CC BY 4.0. The credit is shown in the listing view and must stay while this model is used. The file was optimised from 22.7 MB to 5 MB (meshopt geometry, WebP textures, light simplification).

**Swapping in purchased Model S / Model X files:** optimise the GLB (`gltf-transform` with meshopt + WebP), put it in `assets/models/`, then update `MODEL` at the top of `car3d.js`: `url`, `length`, `yaw` (so the nose points at +Z), and the material-name patterns for `paint`, `calipers`, `seats` and `lights`. Using separate S and X files means adding a second `MODEL` entry chosen by each listing's `model` (a small change in `car3d.js`).

## Notes
- Photos load from the current GoDaddy image CDN (`img1.wsimg.com`). Download them into `assets/img/` before cancelling the GoDaddy site.
- Contact and booking forms open the visitor's email app addressed to steve@energized-ev.com (no backend yet).
- The online booking calendar and customer accounts from the GoDaddy site are not carried over.

## Listing bot (Telegram proof of concept)
The owner texts a Telegram bot about incoming cars in plain words; it replies with what it understood and **Publish / Cancel** buttons. Publishing puts the cars on the website (Supabase `cars` table, which the site reads live) and posts each one to the Facebook Page. Photos sent to the bot attach to the newest car. Later the same backend can sit behind Quo instead of Telegram.

Pieces:
- `supabase/migrations/20261129_inventory.sql`: `cars` table (public can only read listed cars), `bot_drafts`, `car-photos` storage bucket.
- `supabase/functions/telegram-bot/index.ts`: the bot (Claude reads the messages; deploy with JWT verification off, it checks Telegram's secret header itself).
- `assets/js/config.js`: set `window.EEV_SUPABASE = { url, key }` (the publishable key) to make the site read the live table. Without it the site uses `data/inventory.json`.

Setup:
1. In Telegram, message **@BotFather**, send `/newbot`, and copy the bot token.
2. In Supabase > Edge Functions > Secrets, add `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` (any long random string), `ANTHROPIC_API_KEY`, `SITE_URL`, and later `FB_PAGE_ID` / `FB_PAGE_TOKEN`.
3. Point Telegram at the function (run once, filling in your values):
   `curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<project>.supabase.co/functions/v1/telegram-bot&secret_token=<WEBHOOK_SECRET>"`
4. Send `/start` to the bot. It replies with your chat id; add it to the `ALLOWED_CHAT_IDS` secret. Only those chats can use the bot.

Facebook: needs a Facebook Page, a Meta developer app with `pages_manage_posts`, and a long-lived Page access token. Until those are set, publishing skips Facebook and says so.
