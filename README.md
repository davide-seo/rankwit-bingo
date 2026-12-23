# RankWit Bingo di Natale

Tombola di Natale per il team RankWit: tre domande su SEO e GEO assegnano tre cartelle, l'host estrae, primo e secondo posto. Ogni numero ha il suo significato nella «smorfia SEO», con qualche easter egg.

- `index.html`: la pagina pubblicata su GitHub Pages (generata, non modificarla a mano)
- `src.html`: la sorgente della pagina; `python3 build.py wss://…/ws` rigenera `index.html` (via `dist/`) e `artifact.html`
- `worker/`: il server di gioco su Cloudflare (Worker + Durable Object). Tiene la partita, estrae i numeri, controlla i bingo. Segreti: `HOST_KEY` e `GAME_PASS`
- `worker/prova-multigiocatore.js`: prova automatica con host e quattro giocatori

L'host entra con il link che finisce con `#host=<chiave>`; la chiave sparisce dall'indirizzo appena la pagina la legge.
