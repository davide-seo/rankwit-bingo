// RankWit Bingo di Natale: server di gioco.
// Un Durable Object per stanza tiene la partita, fa le estrazioni (anche automatiche, con un alarm)
// e controlla i bingo. I browser parlano con lui via WebSocket.
import { DurableObject } from "cloudflare:workers";

const MAX_PLAYERS = 120;
const MAX_MSG = 16 * 1024;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
  });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const room = (url.searchParams.get("stanza") || "natale-2026").replace(/[^a-z0-9-]/gi, "").slice(0, 40) || "natale-2026";
    if (url.pathname === "/ws") {
      if (req.headers.get("Upgrade") !== "websocket") return json({ error: "serve una connessione websocket" }, 426);
      return env.GAME.get(env.GAME.idFromName(room)).fetch(req);
    }
    if (url.pathname === "/") return json({ ok: true, gioco: "RankWit Bingo di Natale" });
    return json({ error: "non trovato" }, 404);
  },
};

function rint(n) { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; }
const cleanName = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 24);

function validCard(c) {
  if (!c || typeof c !== "object" || !Array.isArray(c.cells) || c.cells.length !== 27) return false;
  const nums = c.cells.filter((n) => n !== 0);
  if (nums.length !== 15) return false;
  if (!nums.every((n) => Number.isInteger(n) && n >= 1 && n <= 90)) return false;
  for (let r = 0; r < 3; r++) if (c.cells.slice(r * 9, r * 9 + 9).filter((n) => n !== 0).length !== 5) return false;
  for (let i = 0; i < 27; i++) { const n = c.cells[i]; if (n && (n === 90 ? 8 : Math.floor(n / 10)) !== i % 9) return false; }
  return new Set(nums).size === 15;
}
function cleanCard(c) {
  return {
    title: String(c.title || "Cartella").slice(0, 40),
    tag: String(c.tag || "").slice(0, 90),
    cells: c.cells.slice(0, 27),
    lucky: Array.isArray(c.lucky) ? c.lucky.filter((n) => Number.isInteger(n) && n >= 1 && n <= 90).slice(0, 4) : [],
  };
}
const newRound = () => "r" + Date.now().toString(36) + rint(1296).toString(36);
const freshGame = (v = 0) => ({ round: newRound(), phase: "lobby", drawn: [], winners: [], auto: false, sec: 8, v: v + 1, updatedAt: Date.now() });

export class Game extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
    ctx.blockConcurrencyWhile(async () => {
      this.g = (await ctx.storage.get("g")) || freshGame();
      this.players = (await ctx.storage.get("p")) || {};
    });
  }

  async fetch(req) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ pid: null, host: false });
    return new Response(null, { status: 101, webSocket: client });
  }

  roundPlayers() {
    return Object.entries(this.players).filter(([, p]) => p.round === this.g.round);
  }

  snapshot(host) {
    return {
      t: "state",
      g: this.g,
      players: Object.entries(this.players).map(([id, p]) => ({ id, name: p.name, round: p.round, cards: p.cards })),
      you: { host },
    };
  }

  broadcast() {
    const plain = JSON.stringify(this.snapshot(false));
    const forHost = JSON.stringify(this.snapshot(true));
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() || {};
      try { ws.send(a.host ? forHost : plain); } catch (e) {}
    }
  }

  async save() {
    this.g.v = (this.g.v || 0) + 1;
    this.g.updatedAt = Date.now();
    await this.ctx.storage.put({ g: this.g, p: this.players });
    this.broadcast();
  }

  computeWinners(drawn) {
    const set = new Set(drawn);
    const prev = this.g.winners;
    const done = new Set(prev.map((w) => w.pid));
    const fresh = [];
    for (const [id, p] of this.roundPlayers()) {
      if (done.has(id)) continue;
      const full = p.cards.find((c) => c.cells.every((n) => n === 0 || set.has(n)));
      if (full) fresh.push({ pid: id, name: p.name, card: full.title, at: drawn.length });
    }
    if (!fresh.length) return prev;
    const place = prev.length ? 2 : 1;
    return prev.concat(fresh.map((w) => ({ ...w, place })));
  }

  async drawOne() {
    if (this.g.phase !== "playing") return;
    const left = [];
    for (let n = 1; n <= 90; n++) if (!this.g.drawn.includes(n)) left.push(n);
    if (!left.length) return;
    const n = left[rint(left.length)];
    const drawn = this.g.drawn.concat(n);
    const winners = this.computeWinners(drawn);
    const ended = winners.some((w) => w.place === 2) || left.length === 1;
    this.g = { ...this.g, drawn, winners, phase: ended ? "ended" : "playing", auto: ended ? false : this.g.auto };
    await this.save();
    await this.armAlarm();
  }

  async armAlarm() {
    if (this.g.auto && this.g.phase === "playing") await this.ctx.storage.setAlarm(Date.now() + this.g.sec * 1000);
    else await this.ctx.storage.deleteAlarm();
  }

  async alarm() {
    if (this.g.auto && this.g.phase === "playing") await this.drawOne();
  }

  send(ws, obj) { try { ws.send(JSON.stringify(obj)); } catch (e) {} }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== "string" || raw.length > MAX_MSG) return;
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== "object") return;
    const a = ws.deserializeAttachment() || {};

    if (m.t === "hello") {
      const pid = String(m.pid || "").replace(/[^a-z0-9]/gi, "").slice(0, 40);
      if (!pid) return;
      const host = !!(this.env.HOST_KEY && m.host && m.host === this.env.HOST_KEY);
      const pass = String(m.pass || "").trim().toLowerCase();
      if (!host && this.env.GAME_PASS && pass !== String(this.env.GAME_PASS).trim().toLowerCase()) {
        ws.serializeAttachment({ pid: null, host: false });
        this.send(ws, { t: "auth", ok: false });
        return;
      }
      ws.serializeAttachment({ pid, host });
      this.send(ws, this.snapshot(host));
      return;
    }
    if (!a.pid) return;

    if (m.t === "join") {
      if (this.g.phase === "ended") return this.send(ws, { t: "error", msg: "La partita è finita: aspetta che l'host ne apra una nuova." });
      const name = cleanName(m.name);
      const cards = Array.isArray(m.cards) ? m.cards.slice(0, 3) : [];
      if (!name) return this.send(ws, { t: "error", msg: "Scrivi un nome." });
      if (cards.length !== 3 || !cards.every(validCard)) return this.send(ws, { t: "error", msg: "Le cartelle non sono valide: rifai il quiz." });
      if (!this.players[a.pid] && Object.keys(this.players).length >= MAX_PLAYERS) return this.send(ws, { t: "error", msg: "La partita è piena." });
      this.players[a.pid] = { name, round: this.g.round, cards: cards.map(cleanCard), joinedAt: Date.now() };
      await this.save();
      return;
    }
    if (m.t === "rejoin") {
      const p = this.players[a.pid];
      if (!p || this.g.phase === "ended") return;
      p.round = this.g.round;
      await this.save();
      return;
    }

    if (!a.host) return this.send(ws, { t: "error", msg: "Solo l'host può farlo." });
    switch (m.t) {
      case "start":
        if (this.g.phase !== "lobby") return;
        this.g.phase = "playing";
        await this.save();
        return this.armAlarm();
      case "draw":
        return this.drawOne();
      case "auto": {
        const sec = [5, 8, 12, 20].includes(m.sec) ? m.sec : this.g.sec;
        this.g.auto = !!m.on && this.g.phase === "playing";
        this.g.sec = sec;
        await this.save();
        return this.armAlarm();
      }
      case "reset":
        this.g = freshGame(this.g.v);
        await this.save();
        return this.armAlarm();
      case "kick": {
        const id = String(m.pid || "");
        if (this.players[id]) { delete this.players[id]; await this.save(); }
        return;
      }
      case "wipe":
        this.players = {};
        this.g = freshGame(this.g.v);
        await this.save();
        return this.armAlarm();
    }
  }

  async webSocketClose(ws, code) { try { ws.close(code, "ciao"); } catch (e) {} }
  async webSocketError() {}
}
