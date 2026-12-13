CARL FITCH INDIA - NEW WEBSITE (static HTML)

Open it
  In PowerShell, from this folder:
    python -m http.server 8766
  then visit http://127.0.0.1:8766/index.html
  (Opening index.html directly also works; a local server is closer to real hosting.)

What is in it
  - 592 pages: home, all solutions, 5 product groups, 24 solution areas,
    113 product ranges, 451 product pages, projects, catalogues, about, contact, 404.
  - Every text and picture comes from the Carl Fitch catalogue PDFs in the
    Google Drive folder 1YN5XT6hcEjvtPdbpEHlSztNucYNnT2kT. Each range and product page
    names the catalogue and page it came from.
  - The "Catalogue (PDF)" links open the original PDFs on Google Drive.
  - No search bot, no chatbot, no booking/order system, no city explorer, no prices.

Rebuild it (tools are in ..\carl-fitch-build)
  python -I extract.py <folder with the catalogue PDFs> <this folder>   (text + images -> data.json)
  python -I build.py <this folder>                                      (writes the HTML pages)
  python -I check.py <this folder>                                      (checks links and images)
  Page structure, groups, areas and ranges are set in carl-fitch-build\content.py.
