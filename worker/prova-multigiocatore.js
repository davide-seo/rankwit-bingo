// Prova multigiocatore: host + 4 giocatori via WebSocket contro il server di gioco.
// Uso: GAME_PASS=... node prova-multigiocatore.js wss://<worker>/ws <stanza> <chiave host>
// Serve cards-lib.js accanto: le funzioni delle cartelle estratte da src.html (da SMORFIA a buildCards).
const { buildCards, SMORFIA, EGGS } = require("./cards-lib.js");
const BASE = process.argv[2] || "ws://127.0.0.1:8799/ws";
const STANZA = process.argv[3] || ("prova" + Date.now().toString(36));
const HOSTKEY = process.argv[4] || process.env.HOST_KEY || "";
const PASS = process.env.GAME_PASS || "";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FAIL ") + msg); if (!cond) fails++; };

function client(name, opts = {}) {
  return new Promise((resolve) => {
    const ws = new WebSocket(BASE + "?stanza=" + STANZA);
    const c = { name, ws, last: null, errors: [], auth: null, msgs: 0, send: (o) => ws.send(JSON.stringify(o)) };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data); c.msgs++;
      if (m.t === "state") c.last = m;
      if (m.t === "error") c.errors.push(m.msg);
      if (m.t === "auth") c.auth = m.ok;
    };
    ws.onopen = () => { c.send({ t: "hello", pid: opts.pid || ("p" + name + Math.random().toString(36).slice(2, 8)), host: opts.host || "", pass: opts.pass ?? PASS }); setTimeout(() => resolve(c), 1200); };
    ws.onerror = (e) => console.log("  errore ws", name, e.message || e.type);
  });
}

(async () => {
  console.log("Stanza di prova:", STANZA);
  console.log("1. Parola d'ordine");
  const intruso = await client("Intruso", { pass: "panettone" });
  ok(intruso.auth === false && !intruso.last, "parola sbagliata: nessun dato della partita");
  const maiuscole = await client("Maiu", { pass: "Telefonino " });
  ok(!!maiuscole.last, "«Telefonino » con maiuscola e spazio funziona");
  maiuscole.ws.close(); intruso.ws.close();

  console.log("2. Ingresso di host e quattro giocatori");
  const host = await client("Host", { host: HOSTKEY, pass: "" });
  ok(host.last && host.last.you.host === true, "l'host è riconosciuto dalla chiave anche senza parola d'ordine");
  const names = ["Andrea", "Elvio", "Marta", "Gherardo"];
  const ps = [];
  for (const n of names) ps.push(await client(n));
  ok(ps.every((p) => p.last && p.last.you.host === false), "i giocatori non sono host");
  for (const p of ps) { p.cards = buildCards([0, 1, 2].map(() => Math.floor(Math.random() * 4))); p.send({ t: "join", name: p.name, cards: p.cards }); }
  await sleep(800);
  const rp = host.last.players.filter((x) => x.round === host.last.g.round);
  ok(rp.length === 4, "il server ha 4 giocatori con le cartelle (" + rp.length + ")");
  ok(ps.every((p) => p.last.players.length === 4), "ogni giocatore vede gli altri 3");

  console.log("3. Controlli di sicurezza");
  const furbo = await client("Furbo");
  furbo.send({ t: "join", name: "Furbo", cards: [{ title: "x", cells: Array(27).fill(1) }, {}, {}] });
  furbo.send({ t: "draw" });
  await sleep(500);
  ok(furbo.errors.length === 2, "cartelle finte rifiutate e estrazione negata a chi non è host");
  furbo.ws.close();

  console.log("4. Partita completa a mano");
  host.send({ t: "start" }); await sleep(300);
  ok(ps[0].last.g.phase === "playing", "tutti vedono l'estrazione partita");
  let guard = 0;
  while (host.last.g.phase === "playing" && guard++ < 95) { host.send({ t: "draw" }); await sleep(350); }
  await sleep(500);
  const g = host.last.g;
  ok(g.phase === "ended", "partita finita dopo " + g.drawn.length + " numeri");
  ok(ps.every((p) => p.last.g.v === g.v && p.last.g.drawn.join() === g.drawn.join()), "tutti i giocatori hanno lo stesso tabellone dell'host");
  ok(new Set(g.drawn).size === g.drawn.length, "nessun numero estratto due volte");
  // ricalcolo indipendente del podio
  const doneAt = (p) => Math.min(...p.cards.map((c) => { const nums = c.cells.filter(Boolean); return Math.max(...nums.map((n) => g.drawn.indexOf(n) + 1 || 999)); }));
  const order = ps.map((p) => ({ name: p.name, at: doneAt(p) })).sort((a, b) => a.at - b.at);
  const firstAt = order[0].at, firsts = order.filter((o) => o.at === firstAt).map((o) => o.name).sort();
  const rest = order.filter((o) => o.at > firstAt); const secondAt = rest.length ? rest[0].at : null;
  const seconds = rest.filter((o) => o.at === secondAt).map((o) => o.name).sort();
  const w1 = g.winners.filter((w) => w.place === 1).map((w) => w.name).sort();
  const w2 = g.winners.filter((w) => w.place === 2).map((w) => w.name).sort();
  ok(w1.join() === firsts.join() && g.winners.find((w) => w.place === 1).at === firstAt, "1° posto giusto: " + w1.join(", ") + " al " + firstAt + "° numero");
  ok(w2.join() === seconds.join() && g.drawn.length === secondAt, "2° posto giusto: " + w2.join(", ") + " al " + secondAt + "° numero, e lì si chiude");
  const eggs = g.drawn.filter((n) => EGGS.has(n));
  console.log("     easter egg usciti: " + eggs.map((n) => n + " " + SMORFIA[n]).join(" | "));

  console.log("5. Nuova partita ed estrazione automatica senza host collegato");
  host.send({ t: "reset" }); await sleep(300);
  ok(ps[1].last.g.phase === "lobby" && ps[1].last.g.drawn.length === 0, "nuova partita: tabellone vuoto per tutti");
  ps[0].send({ t: "rejoin" }); ps[1].send({ t: "rejoin" }); await sleep(400);
  ok(host.last.players.filter((x) => x.round === host.last.g.round).length === 2, "due giocatori rientrano con le stesse cartelle");
  host.send({ t: "start" }); await sleep(200);
  host.send({ t: "auto", on: true, sec: 5 }); await sleep(300);
  host.ws.close();
  const before = ps[2].last.g.drawn.length;
  await sleep(11500);
  const after = ps[2].last.g.drawn.length;
  ok(after - before >= 2, "con l'host disconnesso il server ha estratto " + (after - before) + " numeri da solo");

  console.log("6. Riconnessione di un giocatore");
  const back = await client("Andrea", { pid: null });
  ok(back.last && back.last.g.drawn.length === ps[2].last.g.drawn.length, "chi entra adesso riceve subito il tabellone aggiornato");
  const host2 = await client("Host2", { host: HOSTKEY, pass: "" });
  host2.send({ t: "auto", on: false, sec: 5 }); await sleep(300);
  ok(host2.last.g.auto === false, "l'host rientra e ferma l'automatico");

  for (const c of [...ps, back, host2]) c.ws.close();
  console.log(fails ? "\n" + fails + " PROVE FALLITE" : "\nTUTTE LE PROVE PASSATE");
  process.exit(fails ? 1 : 0);
})();
