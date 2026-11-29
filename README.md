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

Cars without photos show a paint-coloured side profile. Sold cars are hidden from the home page preview.

## 3D cars
Each listing is shown on a 3D model embedded from Sketchfab (`MODELS` in `assets/js/inventory.js`) and recoloured per car through the Sketchfab Viewer API: `paintHex` sets the body paint, `calipers` (or a `P` trim) sets caliper colour, `interior` or `interiorHex` sets the seats. Card images are rendered from the same model when the page loads, and selecting a car flies it into the detail view and spins it.

The current model is a placeholder Model X used for every car (Model S listings say so on screen). It can't be downloaded, so it stays a Sketchfab embed with their small logo. Once licensed Model S and Model X files are bought, either put their Sketchfab IDs in `MODELS` (and update the material names in `applyCar`) or switch the viewer to a self-hosted GLB with Three.js.

## Notes
- Photos load from the current GoDaddy image CDN (`img1.wsimg.com`). Download them into `assets/img/` before cancelling the GoDaddy site.
- Contact and booking forms open the visitor's email app addressed to steve@energized-ev.com (no backend yet).
- The online booking calendar and customer accounts from the GoDaddy site are not carried over.
