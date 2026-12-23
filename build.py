# Monta le due versioni dalla stessa sorgente:
#   dist/index.html  -> GitHub Pages, parla con il server di gioco (WS_URL)
#   artifact.html    -> claude.ai, usa il database dell'Artifact
import sys, pathlib
here = pathlib.Path(__file__).parent
ws = sys.argv[1] if len(sys.argv) > 1 else ""
src = (here / "src.html").read_text()
logo = (here / "logo.svg").read_text()
page = src.replace("%%LOGO%%", logo)
head = '<!doctype html>\n<html lang="it">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n'
(here / "dist").mkdir(exist_ok=True)
gh = page.replace("%%WS%%", ws)
i = gh.index("</style>") + len("</style>")
gh = head + gh[:i] + "\n</head>\n<body>\n" + gh[i:] + "\n</body>\n</html>\n"
(here / "dist" / "index.html").write_text(gh)
(here / "artifact.html").write_text(page.replace("%%WS%%", ""))
print("ok", len(gh))
