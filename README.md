# Welfare Scan

Scan a UK barcode for meat, eggs or cheese and see what its welfare labels actually guarantee, and what they don't.

## How it works

1. Barcode is read by the camera, a photo, or typed in (camera uses [html5-qrcode](https://github.com/mebjas/html5-qrcode)).
2. Product is looked up on [Open Food Facts](https://world.openfoodfacts.org) (free, crowd-sourced, no API key).
3. If the labels field is empty, the app reads the text Open Food Facts has already extracted from the product's pack photos (their OCR of each image, at `images.openfoodfacts.org/images/products/<path>/<n>.json`). Generic words such as "organic" or "free range" only count next to the animal ("free range pork"), so ingredients like "free range whole egg" in a sausage don't match.
4. The product type and labels are matched against `standards.js`, a hand-written table of what each UK scheme requires.
5. If data is missing, the user picks the product type and labels on the pack by hand.
6. Egg shell codes (e.g. `1UK12345`) are decoded directly: 0 organic, 1 free range, 2 barn, 3 caged.

## Files

- `standards.js`: the welfare data. Edit it to add or correct labels.
- `app.js`: lookup, matching, rendering and the farm scene.
- `index.html`, `styles.css`: the page.

## Run locally

```bash
python3 -m http.server 5173
```

Then open http://localhost:5173. The camera only works over https or on localhost, so to use it on a phone, host the folder somewhere with https (Netlify Drop, GitHub Pages, Cloudflare Pages).

## Caveats

The standards are simplified summaries and schemes change their rules. Check each linked source before relying on a detail.
