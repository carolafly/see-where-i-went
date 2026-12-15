# See Where I Went

Drop in your Google location history and see every place you went on one map.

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

## Licence

MIT
