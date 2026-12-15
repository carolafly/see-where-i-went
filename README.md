# See Where I Went

Drop in your Google location history and see every place you went on one map.

**Use it at [carolafly.github.io/see-where-i-went](https://carolafly.github.io/see-where-i-went/).**

Pan and zoom a survey-style map of your stays (contours), raw positions (points) or trips (journeys), narrow it to any stretch of time and to one country or city, and see the countries, towns, nights away, farthest place and longest journey for that time and place. Picking a city also turns the timeline into a record of every visit there.

Replay plays your movements back over time, with a line for the last three days and a note of what you were doing ("Driving near Coimbra"). For the selected time you can download a poster (PNG) to share, every position as CSV, or your stays and journeys as GeoJSON.

Your home is hidden until you choose to show it, and always on the poster: nothing is drawn inside a circle around it, and the circle is shifted at random so its centre doesn't give the address away.

Your file is read in your browser and never uploaded. See [Privacy](#privacy).

## Getting your file

| Where | File | How |
|---|---|---|
| Android | `Timeline.json` | Phone Settings app, Location, Location services, Timeline, then Export Timeline data. Needs Google Maps 11.106 or newer; not on Android Go |
| iPhone | `location-history.json` | Google Maps, your profile picture, Settings, Location & Privacy, Export Timeline data, then Save to Files. Needs Google Maps 6.93 or newer |
| Google Takeout (before 2024) | `Records.json`, Semantic Location History, or the whole zip | [takeout.google.com](https://takeout.google.com) |

Since 2024 Google keeps Timeline on your phone, so a new Takeout zip holds only Timeline settings, not your history: export from the phone instead. If you drop a newer Takeout, the page says which steps to follow for the phone it names.

Drop the file (or the zip, or the folder) on the page. Or press **Try the sample** to see a made-up year.

## Privacy

- **Nothing leaves your device.** The file is read by a background worker in your browser tab, and every place, town and figure is worked out there. The site is static files on GitHub Pages, with no server, account, cookies, storage or analytics. Closing the tab, or pressing Start over, clears everything.
- **The page can't send anything.** Its Content-Security-Policy sets `connect-src 'none'` and `form-action 'none'`, so the browser blocks every request the page might make, even through a bug. The fonts, world map and town list ship with the site, so looking around the map makes no requests either.
- **Home is hidden by default.** It's the place where you spend the most nights, found for each year. Nothing is drawn inside a 1.5 km circle around it, and the circle is moved at random each time a file is opened, so its centre isn't your address. Journeys stop at the circle. The poster always hides home; the CSV and GeoJSON downloads include it, because they are your own data.
- **What others can still see.** GitHub sees that someone loaded the site, as with any website. A browser extension that can read pages can read this one too.

## Limits

- **Town names** come from the town or city of 10,000 people or more that a place falls in, so a small village takes the name of the nearest bigger town.
- **Nights** count where you were at 3 am, with the time zone guessed from longitude, so a night near a time-zone border can land on the wrong side.
- **Stays and journeys in Records.json** are worked out from raw positions: a stay is 15 minutes or more within 150 m. Google's own Timeline exports name them directly and are more exact.
- **The map has no streets.** Zoomed in, it shows coasts, lakes, rivers, built-up areas and neighbourhood names, all shipped with the site. Each place card links to OpenStreetMap or Google Maps for the streets, and only a click opens them.
- **Big files**: a 194 MB Records.json with 2 million positions opens in about 3 seconds in a desktop browser. Phones have less memory, so very large files may not open there.

## Develop

Needs Node 20 or newer.

```sh
npm install
npm run dev      # local site at http://localhost:5173
npm test         # tests
npm run check    # type check
npm run build    # production build in dist/
```

Pushes to `master` build and deploy to GitHub Pages (`.github/workflows/deploy.yml`). In the repo settings, set Pages to deploy from GitHub Actions.

## The original notebook

The Python notebook that started this project is in [`notebook/`](notebook/). It reads an old-style `Location History.json` and writes a Kepler.gl HTML map and a parquet file:

1. Download your location data: https://support.google.com/accounts/answer/3024190
2. Copy `Location History.json` into `notebook/`.
3. Run the notebook.

## Data

- World map: [Natural Earth](https://www.naturalearthdata.com/) 1:10m countries (public domain), via [world-atlas](https://github.com/topojson/world-atlas).
- Lakes, rivers and built-up areas: Natural Earth 1:10m (public domain), simplified into `src/data/areas.json` and `src/data/rivers.json`.
- Neighbourhood names: GeoNames (CC BY 4.0), the parts of towns it lists near towns of 10,000 people or more, in `src/data/neighbourhoods.json`.
- `npm run map` rebuilds both files. It first downloads about 470 MB of sources into `.map-sources/` (left out of git).
- Town names: [GeoNames](https://www.geonames.org/) (CC BY 4.0), towns of 10,000 people or more with city districts left out, via [all-the-cities](https://github.com/zeke/all-the-cities). `npm run cities` rebuilds `src/data/cities.json`.

## Licence

MIT
