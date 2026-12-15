# See Where I Went

Drop in your Google location history and see every place you went on one map.

Pan and zoom a survey-style map of your stays (contours), raw positions (points) or trips (journeys), narrow it to any stretch of time, and see the countries, towns, nights away, farthest place and longest journey for that time.

Replay plays your movements back over time, with a line for the last three days and a note of what you were doing ("Driving near Coimbra"). For the selected time you can download a poster (PNG) to share, every position as CSV, or your stays and journeys as GeoJSON.

Your home is hidden until you choose to show it, and always on the poster: nothing is drawn inside a circle around it, and the circle is shifted at random so its centre doesn't give the address away.

Your file is read in your browser and never uploaded. The site has no server, account, cookies or analytics, and its Content-Security-Policy (`connect-src 'none'`) stops the page from sending anything anywhere.

## Getting your file

| Where | File | How |
|---|---|---|
| Android | `Timeline.json` | Settings, Location, Timeline, then Export Timeline data |
| iPhone | `location-history.json` | Google Maps settings, Personal content, then Export Timeline data |
| Google Takeout (before 2024) | `Records.json`, Semantic Location History, or the whole zip | [takeout.google.com](https://takeout.google.com) |

Drop the file (or the zip, or the folder) on the page. Or press **Try the sample** to see a made-up year.

## Develop

Needs Node 20 or newer.

```sh
npm install
npm run dev      # local site at http://localhost:5173
npm test         # parser tests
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

- World map: [Natural Earth](https://www.naturalearthdata.com/) 1:50m countries (public domain), via [world-atlas](https://github.com/topojson/world-atlas).
- Town names: [GeoNames](https://www.geonames.org/) (CC BY 4.0), towns of 10,000 people or more, via [all-the-cities](https://github.com/zeke/all-the-cities). `npm run cities` rebuilds `src/data/cities.json`.

## Licence

MIT
