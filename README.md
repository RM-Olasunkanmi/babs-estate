# SC-EST01 web platform (BABS Estate)

Static site: 2D plan and 3D model on MapLibre GL 4.7.1, with attributes on every plot and element.

- Regenerate the data after any design change: `python 04_work/web/export_web.py`
  (reads 04_work/concepts/concept_a.json, the Civil 3D export and the Revit item builder in 04_work/revit/site_revit.py).
- Any static host works (Netlify, GitHub Pages, IIS): upload this folder as it is.
  Off claude.ai the "Live satellite" and "Street map" basemaps switch on automatically.
- Local preview: `python -m http.server 18766 --bind 127.0.0.1` in this folder, then open http://127.0.0.1:18766/

Coordinates: Minna / UTM 31N grid from the survey plan, converted to WGS84. The survey plan
position does not match satellite imagery; absolute position stays provisional until GNSS.
