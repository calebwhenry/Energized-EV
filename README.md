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

The inventory page shows the cars in a 3D lot (`assets/js/lot.js`): a gallery garage at night with a polished concrete floor that really reflects the cars (blurred more the higher the reflected object, like real concrete), a board-formed concrete wall with a downlight over every bay, columns, an LED cove and a halo-lit sign, plus soft bloom and a vignette. Floor and wall lighting is computed in their shaders, so more bays cost nothing extra. Cars in the lot and on the car page share one studio lighting setup and a ground shadow baked from the model itself.

Per listing, `paintHex` sets the paint (finish inferred from the paint name), `calipers` or a `P` trim sets caliper colour, and `interior` or `interiorHex` sets the seats.

**Current model:** placeholder "Tesla 2018 Model 3" by Ameer Studio ([Sketchfab](https://sketchfab.com/3d-models/tesla-2018-model-3-5ef9b845aaf44203b6d04e2c677e444f)), licensed CC BY 4.0. The credit is shown in the listing view and must stay while this model is used. The file was optimised from 22.7 MB to 5 MB (meshopt geometry, WebP textures, light simplification).

**Swapping in purchased Model S / Model X files:** optimise the GLB (`gltf-transform` with meshopt + WebP), put it in `assets/models/`, then update `MODEL` at the top of `car3d.js`: `url`, `length`, `yaw` (so the nose points at +Z), and the material-name patterns for `paint`, `calipers`, `seats` and `lights`. Using separate S and X files means adding a second `MODEL` entry chosen by each listing's `model` (a small change in `car3d.js`).

## Notes
- Photos load from the current GoDaddy image CDN (`img1.wsimg.com`). Download them into `assets/img/` before cancelling the GoDaddy site.
- Contact and booking forms open the visitor's email app addressed to steve@energized-ev.com (no backend yet).
- The online booking calendar and customer accounts from the GoDaddy site are not carried over.

## Listing bot (Telegram proof of concept)
The owner texts a Telegram bot in plain English ("just got a 2017 X P100D black on white 37k FSD $41,900", "the red 85 sold", "drop the X to 39,900"). OpenAI works out what he means and the bot updates the website right away, then replies with what it did. Photos sent to the bot go on the newest car. Later the same backend can sit behind Quo instead of Telegram; Facebook posting comes later.

- Database: Supabase project `fdkympgphxqxunhxsrhe` (`supabase/migrations/20261129_inventory.sql`). The public can only read listed cars.
- Bot: `supabase/functions/telegram-bot/index.ts`, deployed with JWT verification off (it checks Telegram's secret header itself).
- Website: `assets/js/config.js` points at the project; until the first real car is listed the site keeps showing the samples from `data/inventory.json`.

Secrets (Supabase > Edge Functions > Secrets): `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `OPENAI_API_KEY`, `ALLOWED_CHAT_IDS`, optional `OPENAI_MODEL` (default gpt-4.1), `OPENAI_REASONING` (default medium) and `SITE_URL`.
Webhook (run once): `curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://fdkympgphxqxunhxsrhe.supabase.co/functions/v1/telegram-bot&secret_token=<WEBHOOK_SECRET>"`
