export type Team = "home" | "away";

export type NetMessage =
  | { t: "room"; code: string }
  | { t: "start"; team: Team; size: number; keepers: boolean; bots: boolean; reassigned: boolean; minutes: number }
  | { t: "joined"; team: Team }
  | { t: "waiting"; team: Team; reassigned: boolean }
  | { t: "guest-left" }
  | { t: "state"; payload: unknown }
  | { t: "error"; message: string }
  | { t: "left" };

export type GameLink = {
  send: (message: unknown) => void;
  close: () => void;
};

export function gameServerUrl(): string {
  const configured = import.meta.env.VITE_GAME_SERVER;
  if (typeof configured === "string" && configured.length > 0) return configured;
  const host = location.hostname;
  if (host === "127.0.0.1" || host === "localhost") return `ws://${host}:8787`;
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`;
}

export function connectGame(
  onMessage: (message: NetMessage) => void,
  onOpen: () => void,
  onClose: () => void,
  onError: (message: string) => void,
): GameLink | null {
  const url = gameServerUrl();
  if (!url) {
    onError("Oyun sunucusu henüz bağlı değil.");
    return null;
  }
  const socket = new WebSocket(url);
  let opened = false;
  const timer = window.setTimeout(() => {
    if (!opened) {
      socket.close();
      onError("Sunucu yanıt vermedi. Bir dakika bekleyip tekrar dene.");
    }
  }, 70000);
  socket.addEventListener("open", () => {
    opened = true;
    window.clearTimeout(timer);
    onOpen();
  });
  socket.addEventListener("message", (event) => {
    try {
      onMessage(JSON.parse(String(event.data)) as NetMessage);
    } catch {
      onError("Sunucudan bozuk veri geldi.");
    }
  });
  socket.addEventListener("close", () => {
    window.clearTimeout(timer);
    onClose();
  });
  socket.addEventListener("error", () => {
    if (!opened) onError("Sunucuya bağlanılamadı.");
  });
  return {
    send(message) {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    },
    close() {
      socket.close();
    },
  };
}
