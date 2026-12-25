# Cycle prediction web app

Run locally from this folder:

    python3 -m http.server 8000 --bind 127.0.0.1

then open http://localhost:8000. Import `../data/data.csv` to load the existing log.

To install on a phone, host this folder on any static HTTPS host
(without any data files), open it, and choose "Add to Home Screen".
Data is stored only in the browser on the device.

`model.js` is a port of the models in `../notebooks/baseline.ipynb`; keep them in sync.
`plotly.min.js` is a copy of Plotly (MIT license), so the app works offline.
