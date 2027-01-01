import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { Match, clampMinutes, clampSize, type PlayerInput, type Team } from "../src/match.ts";

type ClientMessage =
  | { t: "host"; team: Team; size: number; keepers: boolean; bots: boolean }
  | { t: "join"; code: string; team: Team }
  | { t: "input"; ax: number; ay: number; face: number; sprint: boolean; kick: PlayerInput["kick"]; power: number }
  | { t: "begin"; size: number; keepers: boolean; bots: boolean; minutes: number }
  | { t: "again" }
  | { t: "bots"; enabled: boolean }
  | { t: "keepers"; enabled: boolean };

type Seat = {
  socket: WebSocket;
  team: Team;
};

type Room = {
  code: string;
  size: number;
  keepers: boolean;
  bots: boolean;
  minutes: number;
  host: Seat | null;
  guest: Seat | null;
  match: Match | null;
  tick: number;
};

const PORT = Number(process.env.PORT || 8787);
const MAX_ROOMS = 40;
const rooms = new Map<string, Room>();
const seats = new WeakMap<WebSocket, { room: Room; team: Team }>();

const DIST = fileURLToPath(new URL("../dist", import.meta.url));
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};

const server = createServer(async (req, res) => {
  const path = (req.url || "/").split("?")[0];
  if (path === "/health") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("saha-topu");
    return;
  }
  const file = join(DIST, normalize(path === "/" ? "/index.html" : path));
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
});

const wss = new WebSocketServer({ server, maxPayload: 4096 });

wss.on("connection", (socket) => {
  socket.on("message", (raw) => {
    let message: ClientMessage;
    try {
      message = JSON.parse(String(raw)) as ClientMessage;
    } catch {
      return;
    }
    if (!message || typeof message !== "object" || typeof message.t !== "string") return;
    handle(socket, message);
  });
  socket.on("close", () => leave(socket));
  socket.on("error", () => leave(socket));
});

function handle(socket: WebSocket, message: ClientMessage): void {
  if (message.t === "host") {
    if (seats.has(socket)) return;
    if (rooms.size >= MAX_ROOMS) {
      send(socket, { t: "error", message: "Sunucu dolu. Biraz sonra tekrar dene." });
      return;
    }
    const team = message.team === "away" ? "away" : "home";
    const room: Room = {
      code: freshCode(),
      size: clampSize(Number(message.size)),
      keepers: message.keepers !== false,
      bots: message.bots !== false,
      minutes: 4,
      host: { socket, team },
      guest: null,
      match: null,
      tick: 0,
    };
    rooms.set(room.code, room);
    seats.set(socket, { room, team });
    send(socket, { t: "room", code: room.code });
    return;
  }

  if (message.t === "join") {
    if (seats.has(socket)) return;
    const code = String(message.code || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room || !room.host || room.guest) {
      send(socket, { t: "error", message: room?.guest ? "Oda dolu." : "Oda bulunamadı." });
      return;
    }
    const wanted = message.team === "away" ? "away" : "home";
    const team = wanted === room.host.team ? (room.host.team === "home" ? "away" : "home") : wanted;
    room.guest = { socket, team };
    seats.set(socket, { room, team });
    // Maç hemen başlamaz; kurucu "Maçı başlat" deyince başlar.
    send(room.host.socket, { t: "joined", team: room.host.team });
    send(socket, { t: "waiting", team, reassigned: team !== wanted });
    return;
  }

  const seat = seats.get(socket);
  if (!seat) return;
  const { room, team } = seat;

  if (message.t === "begin") {
    if (room.match || room.host?.socket !== socket || !room.guest) return;
    room.size = clampSize(Number(message.size));
    room.keepers = message.keepers !== false;
    room.bots = message.bots !== false;
    room.minutes = clampMinutes(Number(message.minutes));
    room.match = new Match(room.size, room.keepers, room.bots, room.minutes);
    const start = { t: "start" as const, size: room.size, keepers: room.keepers, bots: room.bots, minutes: room.minutes, reassigned: false };
    send(room.host.socket, { ...start, team: room.host.team });
    send(room.guest.socket, { ...start, team: room.guest.team });
    broadcast(room);
    return;
  }

  if (message.t === "input" && room.match) {
    room.match.setInput(team, {
      ax: Number(message.ax) || 0,
      ay: Number(message.ay) || 0,
      face: Number(message.face) || 0,
      sprint: Boolean(message.sprint),
      kick: message.kick === "pass" || message.kick === "shot" || message.kick === "dribble" ? message.kick : null,
      power: Number(message.power) || 0,
    });
    return;
  }
  if (message.t === "again" && room.match) {
    room.match.restart();
    broadcast(room);
    return;
  }
  if (message.t === "bots" && room.match) {
    room.match.setBots(Boolean(message.enabled));
    broadcast(room);
    return;
  }
  if (message.t === "keepers" && room.match) {
    room.match.setKeepers(Boolean(message.enabled));
    broadcast(room);
  }
}

function leave(socket: WebSocket): void {
  const seat = seats.get(socket);
  if (!seat) return;
  seats.delete(socket);
  const { room } = seat;
  // Maç başlamadan arkadaş ayrılırsa oda açık kalır.
  if (!room.match && room.guest?.socket === socket && room.host) {
    room.guest = null;
    send(room.host.socket, { t: "guest-left" });
    return;
  }
  const other = room.host?.socket === socket ? room.guest : room.host;
  if (room.host?.socket === socket) room.host = null;
  if (room.guest?.socket === socket) room.guest = null;
  room.match = null;
  if (other && other.socket.readyState === other.socket.OPEN) {
    send(other.socket, { t: "left" });
    seats.delete(other.socket);
  }
  rooms.delete(room.code);
}

function broadcast(room: Room): void {
  if (!room.match) return;
  const payload = { ...room.match.snapshot(), time: Date.now() };
  room.match.consumeEvents();
  const message = { t: "state" as const, payload };
  if (room.host) send(room.host.socket, message);
  if (room.guest) send(room.guest.socket, message);
}

function send(socket: WebSocket, message: unknown): void {
  if (socket.readyState !== socket.OPEN) return;
  socket.send(JSON.stringify(message));
}

function freshCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (let attempt = 0; attempt < 20; attempt += 1) {
    let code = "";
    for (let i = 0; i < 4; i += 1) code += alphabet[Math.floor(Math.random() * alphabet.length)];
    if (!rooms.has(code)) return code;
  }
  return `${Date.now().toString(36).slice(-4)}`.toUpperCase();
}

let last = Date.now();
let carry = 0;
setInterval(() => {
  const now = Date.now();
  carry += Math.min(0.1, (now - last) / 1000);
  last = now;
  const step = 1 / 60;
  let steps = 0;
  while (carry >= step && steps < 4) {
    for (const room of rooms.values()) {
      if (!room.match) continue;
      room.match.step(step);
      room.tick += 1;
      if (room.tick % 2 === 0) broadcast(room);
    }
    carry -= step;
    steps += 1;
  }
  if (steps === 4) carry = 0;
}, 8);

setInterval(() => {
  for (const socket of wss.clients) {
    if (socket.readyState === socket.OPEN) socket.ping();
  }
}, 25000);

server.listen(PORT, "0.0.0.0", () => {
  console.log(`saha-topu ${PORT}`);
});
