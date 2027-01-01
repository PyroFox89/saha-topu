import { thinkBot, thinkKeeper } from "./bot.ts";
import { playBounceSound, playGoalSound, playKickSound, playNetSound, playWhistleSound, setSoundEnabled, soundEnabled, stopCheer, unlockAudio } from "./audio.ts";
import { confineInGoal } from "./goalbox.ts";
import { connectGame, type GameLink, type NetMessage } from "./net.ts";

type Vec = { x: number; y: number };

type Body = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
};

type Actor = Body & {
  facing: number;
  color: string;
  trim: string;
  label: string;
  kickCooldown: number;
  jump: number;
  isKeeper: boolean;
  team: "home" | "away";
};

type MatchState = "menu" | "play" | "goal" | "restart" | "ended";

type NetNode = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  restX: number;
  restY: number;
  pinned: boolean;
};

const BASE_PITCH = {
  w: 2100,
  h: 1360,
  margin: 92,
  goalW: 296,
  goalD: 84,
};

const PITCH = { ...BASE_PITCH };

const MINUTES = [1, 2, 4, 6, 8, 10];

// a ve b: tribün renkleri, roof: dış çatı halkası, light: projektör rengi
const STADIUMS = {
  sb: { a: "#1a1b1f", b: "#eeeeee", roof: "#8d969e", light: "#ffffff", checker: false },
  sl: { a: "#f5c518", b: "#1b3277", roof: "#b98f2a", light: "#fff2b0", checker: true },
  ks: { a: "#c01c2e", b: "#f5b31a", roof: "#6e1420", light: "#ffd9a0", checker: false },
};
type StadiumId = keyof typeof STADIUMS;
const SHOT_MIN = 460;
const SHOT_MAX = 920;
const SHOT_CHARGE = 0.85;
const PASS_POWER = 250;
const DRIBBLE_POWER = 150;
const TAP_SHOT = 0.22;
const SHOT_REACH = 8; // sadece top değerken vurulur
const NET_COLS = 5;
const NET_ROWS = 8;
const BALL_FRICTION = 1.45;
const SHOT_FRICTION = 0.42;
const PLAYER_ACCEL = 1200;
const PLAYER_MAX = 168;
const SPRINT_MAX = 248;
const BOT_MAX = 185;
const KEEPER_MAX = 135;
const PUSH = 1.12;

export function startGame(canvas: HTMLCanvasElement): void {
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Canvas 2D bağlamı açılamadı");
  let ctx = context;

  const scoreEl = must("#score");
  const clockEl = must("#clock");
  const overlay = must("#overlay");
  const endOverlay = must("#end-overlay");
  const endTitle = must("#end-title");
  const endScore = must("#end-score");
  const stick = must("#stick");
  const stickKnob = must("#stick-knob");
  const btnStart = must<HTMLButtonElement>("#btn-start");
  const btnBegin = must<HTMLButtonElement>("#btn-begin");
  const barBegin = must<HTMLButtonElement>("#bar-begin");
  const btnPractice = must<HTMLButtonElement>("#btn-practice");
  const lobbyBar = must("#lobby-bar");
  const barCode = must("#bar-code");
  const roomBig = must("#room-big");
  const btnHost = must<HTMLButtonElement>("#btn-host");
  const btnJoin = must<HTMLButtonElement>("#btn-join");
  const btnAgain = must<HTMLButtonElement>("#btn-again");
  const teamHomeBtn = must<HTMLButtonElement>("#team-home");
  const teamAwayBtn = must<HTMLButtonElement>("#team-away");
  const roomInput = must<HTMLInputElement>("#room-code");
  const lobbyStatus = must("#lobby-status");
  const homeName = must("#home-name");
  const btnShoot = must<HTMLButtonElement>("#btn-shoot");
  const btnPass = must<HTMLButtonElement>("#btn-pass");
  const btnMenu = must<HTMLButtonElement>("#btn-menu");
  const menuPanel = must("#menu-panel");
  const btnSprint = must<HTMLButtonElement>("#btn-sprint");
  const shotMeter = must("#shot-meter");
  const sprintMeter = must("#sprint-meter");
  const soundToggle = must<HTMLInputElement>("#sound-toggle-menu");
  const btnRemoveBot = must<HTMLButtonElement>("#btn-remove-bot");
  const btnRemoveKeepers = must<HTMLButtonElement>("#btn-remove-keepers");
  const botToggle = must<HTMLInputElement>("#bot-toggle");
  const botToggleEnd = must<HTMLInputElement>("#bot-toggle-end");
  const botToggleMenu = must<HTMLInputElement>("#bot-toggle-menu");
  const keeperToggle = must<HTMLInputElement>("#keeper-toggle");
  const keeperToggleEnd = must<HTMLInputElement>("#keeper-toggle-end");
  const keeperToggleMenu = must<HTMLInputElement>("#keeper-toggle-menu");
  const awayLabel = must("#away-name");
  const app = must("#app");

  const keys = new Set<string>();
  const stickVec = { x: 0, y: 0 };
  let stickPointer: number | null = null;
  let shotHeld = false;
  let shotCharge = 0;
  let shotHold = 0;
  let shotReleased = false;
  let sprintHeld = false;
  let sprint = 1;
  let shotRoll = 0;
  let wantPass = false;
  let bounceCool = 0;
  let netGoal: "left" | "right" | null = null;
  let netGoalTimer = 0;

  const ball: Body = { x: 0, y: 0, vx: 0, vy: 0, r: 16 };
  const home = makeActor("home", false, "Sen", "#3d8bff", "#d7e7ff");
  const bot = makeActor("away", false, "Bot", "#ef4d4d", "#ffd6d6");
  const keeper = makeActor("away", true, "Kaleci", "#b43333", "#ffe3e3");
  const homeKeeper = makeActor("home", true, "Kaleci", "#1f5fbf", "#d7e7ff");
  let homeMates: Actor[] = [];
  let awayMates: Actor[] = [];
  let botEnabled = localStorage.getItem("saha-bot") !== "0";
  let keepersEnabled = localStorage.getItem("saha-keepers") !== "0";
  let squadSize = clampSize(Number(localStorage.getItem("saha-size") || "1"));
  let myTeam: "home" | "away" = "home";
  let lastTouch: "home" | "away" | null = null;
  let restartTimer = 0;
  let online = false;
  let role: "host" | "guest" | null = null; // lobideki yerimiz
  let friendHere = false;
  let practice = false;
  let onlineScreen = false;
  let minutes = Number(localStorage.getItem("saha-minutes") || "4");
  if (!MINUTES.includes(minutes)) minutes = 4;
  const savedStadium = localStorage.getItem("saha-stadium") || "";
  let stadium: StadiumId = savedStadium in STADIUMS ? (savedStadium as StadiumId) : "sb";
  let link: GameLink | null = null;
  let lastFx = "";
  let predictedKickAt = -Infinity; // yerelde çalınan son vuruş sesi
  let guestSnap: {
    ball: { x: number; y: number; vx: number; vy: number };
    actors: ReturnType<typeof packActor>[];
  } | null = null;
  let guestSnaps: {
    at: number;
    ball: { x: number; y: number; vx: number; vy: number };
    actors: ReturnType<typeof packActor>[];
  }[] = [];
  let remoteInput = { ax: 0, ay: 0, face: 0, sprint: false, kick: null as "pass" | "shot" | "dribble" | null, power: 0 };
  let helloTimer = 0;
  let lastHostTime = 0;
  let clockOffset = Infinity;
  let lastInputAt = 0;
  let lastPacketAt = 0;
  let worstGap = 0;
  let gapResetAt = 0;
  let pendingKick: { kick: "pass" | "shot" | "dribble"; power: number; until: number } | null = null;
  let remoteSeen = false;
  let shotIgnore: Actor | null = null;
  let shotIgnoreTimer = 0;
  let cornerTime = 0;
  let actors = [home, bot, keeper, homeKeeper];
  let pitchScale = 1;
  let leftNet = makeNet(true);
  let rightNet = makeNet(false);
  let sideways = false;

  let state: MatchState = "menu";
  let homeScore = 0;
  let awayScore = 0;
  let timeLeft = 0;
  let goalTimer = 0;
  let lastTs = 0;
  let stepCarry = 0;
  let banner = "";
  let bannerTimer = 0;
  let view = { scale: 1, ox: 0, oy: 0, dpr: 1, width: 1, height: 1 };
  let shownScore = "";
  let shownClock = "";
  let shownShot = -1;
  let shownSprint = -1;
  const live: Actor[] = [];
  const fanSprites = new Map<string, HTMLCanvasElement>();
  let cheerUntil = 0;
  const STEP = 1 / 60;
  const layers: HTMLCanvasElement[] = [];
  let layerKey = "";
  let before: Vec[] = [];
  const fpsEl = must("#fps");
  let frames = 0;
  let fpsAt = 0;

  buildSquad();
  selectSize(squadSize);
  applyPitch();
  resetKickoff();
  setBotEnabled(botEnabled);
  setKeepersEnabled(keepersEnabled);
  resize();
  updateHud();

  window.addEventListener("resize", resize);
  // Telefonlar sesi parmak kalkınca (touchend/click) açar; pointerdown yetmez.
  for (const type of ["pointerdown", "pointerup", "touchend", "click"]) {
    window.addEventListener(type, unlockAudio, { capture: true, passive: true });
  }
  window.addEventListener("keydown", (event) => {
    unlockAudio();
    keys.add(event.key.toLowerCase());
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " ", "shift"].includes(event.key.toLowerCase())) {
      event.preventDefault();
    }
    if (event.key === " " && !event.repeat) shotHeld = true;
    if (event.key === "shift") sprintHeld = true;
    if (event.key.toLowerCase() === "q") wantPass = true;
  });
  window.addEventListener("keyup", (event) => {
    keys.delete(event.key.toLowerCase());
    if (event.key === " " && shotHeld) releaseShot();
    if (event.key === "shift") sprintHeld = false;
  });
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  canvas.addEventListener("mousedown", (event) => {
    if (state === "play" && event.button === 0) {
      shotHeld = true;
      shotCharge = 0;
      shotHold = 0;
    }
  });
  window.addEventListener("mouseup", (event) => {
    if (event.button === 0 && shotHeld) releaseShot();
  });

  soundToggle.checked = soundEnabled();
  soundToggle.addEventListener("change", () => setSoundEnabled(soundToggle.checked));
  must("#btn-home").addEventListener("click", goMenu);
  must("#btn-home-end").addEventListener("click", goMenu);
  teamHomeBtn.addEventListener("click", () => selectTeam("home"));
  teamAwayBtn.addEventListener("click", () => selectTeam("away"));
  for (const button of document.querySelectorAll<HTMLButtonElement>(".size-pick")) {
    button.addEventListener("click", () => selectSize(Number(button.dataset.size)));
  }
  btnStart.addEventListener("click", () => {
    closeNet();
    online = false;
    beginMatch();
  });
  must("#btn-solo").addEventListener("click", () => openSetup(false));
  must("#btn-online").addEventListener("click", () => openSetup(true));
  must("#btn-cosmetics").addEventListener("click", () => showScreen("cosmetics"));
  must("#btn-stadiums").addEventListener("click", () => showScreen("stadiums"));
  must("#btn-back-cosmetics").addEventListener("click", () => showScreen("home"));
  must("#btn-back-stadiums").addEventListener("click", () => showScreen("cosmetics"));
  must("#btn-back-setup").addEventListener("click", () => {
    closeNet();
    showScreen("home");
  });
  for (const button of document.querySelectorAll<HTMLButtonElement>(".minute-pick")) {
    button.addEventListener("click", () => selectMinutes(Number(button.dataset.min)));
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>(".stadium-pick")) {
    button.addEventListener("click", () => selectStadium(button.dataset.stadium as StadiumId));
  }
  btnBegin.addEventListener("click", requestStart);
  barBegin.addEventListener("click", requestStart);
  btnPractice.addEventListener("click", () => {
    practice = true;
    beginMatch();
    refreshLobby();
  });
  must("#bar-lobby").addEventListener("click", () => {
    practice = false;
    state = "menu";
    overlay.classList.remove("hidden");
    showScreen("setup");
    refreshLobby();
  });
  selectMinutes(minutes);
  timeLeft = minutes * 60;
  updateHud();
  selectStadium(stadium);
  btnHost.addEventListener("click", openRoom);
  btnJoin.addEventListener("click", enterRoom);
  btnAgain.addEventListener("click", () => {
    if (online) {
      link?.send({ t: "again" });
      return;
    }
    beginMatch();
  });
  botToggle.addEventListener("change", () => setBotEnabled(botToggle.checked));
  botToggleEnd.addEventListener("change", () => setBotEnabled(botToggleEnd.checked));
  botToggleMenu.addEventListener("change", () => setBotEnabled(botToggleMenu.checked));
  keeperToggle.addEventListener("change", () => setKeepersEnabled(keeperToggle.checked));
  keeperToggleEnd.addEventListener("change", () => setKeepersEnabled(keeperToggleEnd.checked));
  keeperToggleMenu.addEventListener("change", () => setKeepersEnabled(keeperToggleMenu.checked));
  btnMenu.addEventListener("click", () => {
    const open = menuPanel.classList.toggle("hidden") === false;
    btnMenu.setAttribute("aria-expanded", open ? "true" : "false");
  });
  btnRemoveBot.addEventListener("click", () => setBotEnabled(false));
  btnRemoveKeepers.addEventListener("click", () => setKeepersEnabled(false));
  btnShoot.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    btnShoot.setPointerCapture(event.pointerId);
    shotHeld = true;
    shotCharge = 0;
    shotHold = 0;
  });
  btnShoot.addEventListener("pointerup", (event) => {
    event.preventDefault();
    if (shotHeld) releaseShot();
  });
  btnShoot.addEventListener("pointercancel", () => {
    shotHeld = false;
    shotCharge = 0;
    showShot(0);
  });
  btnSprint.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    btnSprint.setPointerCapture(event.pointerId);
    sprintHeld = true;
  });
  btnSprint.addEventListener("pointerup", () => {
    sprintHeld = false;
  });
  btnSprint.addEventListener("pointercancel", () => {
    sprintHeld = false;
  });
  btnPass.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    wantPass = true;
  });
  bindStick();

  requestAnimationFrame(loop);

  // Maçtan çıkar; online odadaysa bağlantı da kapanır.
  function goMenu(): void {
    closeNet();
    online = false;
    state = "menu";
    banner = "";
    shotHeld = false;
    shotReleased = false;
    sprintHeld = false;
    wantPass = false;
    showShot(0);
    stopCheer();
    resetKickoff();
    refreshNames();
    lobbyStatus.textContent = "";
    menuPanel.classList.add("hidden");
    btnMenu.setAttribute("aria-expanded", "false");
    endOverlay.classList.add("hidden");
    overlay.classList.remove("hidden");
    showScreen("home");
  }

  function showScreen(name: "home" | "setup" | "cosmetics" | "stadiums"): void {
    for (const screen of document.querySelectorAll<HTMLElement>(".screen")) {
      screen.classList.toggle("hidden", screen.id !== `screen-${name}`);
    }
  }

  function openSetup(forOnline: boolean): void {
    onlineScreen = forOnline;
    must("#setup-title").textContent = forOnline ? "Çevrim içi" : "Tek başına";
    must("#online-box").classList.toggle("hidden", !forOnline);
    btnStart.classList.toggle("hidden", forOnline);
    lobbyStatus.textContent = "";
    refreshLobby();
    showScreen("setup");
  }

  function selectMinutes(value: number): void {
    minutes = value;
    localStorage.setItem("saha-minutes", String(value));
    for (const button of document.querySelectorAll<HTMLButtonElement>(".minute-pick")) {
      button.classList.toggle("selected", Number(button.dataset.min) === value);
    }
  }

  function selectStadium(id: StadiumId): void {
    stadium = id;
    localStorage.setItem("saha-stadium", id);
    for (const button of document.querySelectorAll<HTMLButtonElement>(".stadium-pick")) {
      button.classList.toggle("selected", button.dataset.stadium === id);
    }
  }

  function requestStart(): void {
    if (role !== "host" || !friendHere) return;
    link?.send({ t: "begin", size: squadSize, keepers: keepersEnabled, bots: botEnabled, minutes });
  }

  // Lobideki düğmeler, kod ve üstteki şerit.
  function refreshLobby(): void {
    const inRoom = role !== null;
    const canStart = role === "host" && friendHere;
    btnBegin.classList.toggle("hidden", !onlineScreen);
    btnBegin.disabled = barBegin.disabled = !canStart;
    barBegin.classList.toggle("hidden", role === "guest");
    btnPractice.classList.toggle("hidden", !inRoom);
    roomBig.classList.toggle("hidden", !inRoom || !roomBig.textContent);
    lobbyBar.classList.toggle("hidden", !inRoom || !practice);
    barCode.textContent = `Oda: ${roomBig.textContent}${friendHere ? " · arkadaşın hazır" : ""}`;
    must<HTMLButtonElement>("#btn-host").disabled = inRoom;
    must<HTMLButtonElement>("#btn-join").disabled = inRoom;
    teamHomeBtn.disabled = teamAwayBtn.disabled = inRoom;
    // Maç ayarlarını oda kurucusu belirler.
    for (const el of document.querySelectorAll<HTMLButtonElement>(".size-pick, .minute-pick")) el.disabled = role === "guest";
    botToggle.disabled = keeperToggle.disabled = role === "guest";
  }

  function selectTeam(team: "home" | "away"): void {
    myTeam = team;
    teamHomeBtn.classList.toggle("selected", team === "home");
    teamAwayBtn.classList.toggle("selected", team === "away");
    refreshNames();
  }

  function selectSize(size: number): void {
    squadSize = clampSize(size);
    localStorage.setItem("saha-size", String(squadSize));
    for (const button of document.querySelectorAll<HTMLButtonElement>(".size-pick")) {
      button.classList.toggle("selected", Number(button.dataset.size) === squadSize);
    }
  }

  function buildSquad(): void {
    homeMates = [];
    awayMates = [];
    for (let i = 1; i < squadSize; i += 1) {
      homeMates.push(makeActor("home", false, "", "#3d8bff", "#d7e7ff"));
      awayMates.push(makeActor("away", false, "", "#ef4d4d", "#ffd6d6"));
    }
    actors = [home, bot, ...homeMates, ...awayMates, homeKeeper, keeper];
    sizeBodies();
  }

  function applyPitch(): void {
    pitchScale = 1 + (squadSize - 1) * 0.2;
    PITCH.w = BASE_PITCH.w * pitchScale;
    PITCH.h = BASE_PITCH.h * pitchScale;
    PITCH.margin = BASE_PITCH.margin * pitchScale;
    PITCH.goalW = BASE_PITCH.goalW * pitchScale;
    PITCH.goalD = BASE_PITCH.goalD * pitchScale;
    leftNet = makeNet(true);
    rightNet = makeNet(false);
    sizeBodies();
    resize();
  }

  function sizeBodies(): void {
    const bodyScale = Math.sqrt(pitchScale);
    ball.r = 16 * bodyScale;
    for (const actor of actors) actor.r = 26 * bodyScale;
  }

  function pace(value: number): number {
    return value * pitchScale;
  }

  function reachScale(): number {
    return Math.sqrt(pitchScale);
  }

  function refreshNames(): void {
    home.label = myTeam === "home" ? "Sen" : online ? "Rakip" : "Bot";
    bot.label = myTeam === "away" ? "Sen" : online ? "Rakip" : "Bot";
    homeName.textContent = !online && !botEnabled && myTeam !== "home" ? "Yok" : home.label;
    awayLabel.textContent = !online && !botEnabled && myTeam !== "away" ? "Yok" : bot.label;
  }

  function closeNet(): void {
    window.clearInterval(helloTimer);
    helloTimer = 0;
    const old = link;
    link = null;
    guestSnap = null;
    guestSnaps = [];
    pendingKick = null;
    remoteSeen = false;
    lastHostTime = 0;
    clockOffset = Infinity;
    lastFx = "";
    old?.close();
    role = null;
    friendHere = false;
    practice = false;
    roomBig.textContent = "";
    refreshLobby();
  }

  function onLinkClosed(): void {
    const playing = online || practice;
    online = false;
    link = null;
    closeNet();
    lobbyStatus.textContent = "Bağlantı koptu. Yeni oda kur veya koda tekrar katıl.";
    if (!playing) return;
    banner = "Bağlantı koptu";
    bannerTimer = 2;
    state = "menu";
    overlay.classList.remove("hidden");
    endOverlay.classList.add("hidden");
    showScreen("setup");
  }

  function openRoom(): void {
    closeNet();
    online = false;
    lobbyStatus.textContent = "Sunucuya bağlanıyor. İlk açılış bir dakika sürebilir.";
    link = connectGame((message) => onServerMessage(message), () => {
      link?.send({
        t: "host",
        team: myTeam,
        size: squadSize,
        keepers: keepersEnabled,
        bots: botEnabled,
      });
    }, () => {
      if (link) onLinkClosed();
    }, (message) => {
      lobbyStatus.textContent = message;
    });
  }

  function enterRoom(): void {
    const code = roomInput.value.trim().toUpperCase();
    if (code.length !== 4) {
      lobbyStatus.textContent = "4 haneli oda kodunu yaz.";
      return;
    }
    closeNet();
    online = false;
    lobbyStatus.textContent = "Sunucuya bağlanıyor. İlk açılış bir dakika sürebilir.";
    link = connectGame((message) => onServerMessage(message), () => {
      link?.send({ t: "join", code, team: myTeam });
      lobbyStatus.textContent = "Odaya bağlanıyor.";
    }, () => {
      if (link) onLinkClosed();
    }, (message) => {
      lobbyStatus.textContent = message;
    });
  }

  function onServerMessage(message: NetMessage): void {
    if (message.t === "room") {
      role = "host";
      roomBig.textContent = message.code;
      lobbyStatus.textContent = "Kodu arkadaşına söyle. Gelince sağ üstten maçı başlat.";
      refreshLobby();
      return;
    }
    if (message.t === "joined") {
      friendHere = true;
      lobbyStatus.textContent = "Arkadaşın geldi. Maçı başlatabilirsin.";
      refreshLobby();
      return;
    }
    if (message.t === "waiting") {
      role = "guest";
      friendHere = true;
      myTeam = message.team;
      selectTeam(myTeam);
      roomBig.textContent = roomInput.value.trim().toUpperCase();
      lobbyStatus.textContent = message.reassigned
        ? "Aynı takım seçildi, diğer takıma geçtin. Kurucu maçı başlatacak."
        : "Odadasın. Kurucu maçı başlatacak.";
      refreshLobby();
      return;
    }
    if (message.t === "guest-left") {
      friendHere = false;
      lobbyStatus.textContent = "Arkadaşın ayrıldı. Kod hâlâ geçerli.";
      refreshLobby();
      return;
    }
    if (message.t === "start") {
      online = true;
      practice = false;
      refreshLobby();
      selectMinutes(message.minutes);
      myTeam = message.team;
      keepersEnabled = message.keepers;
      botEnabled = message.bots;
      selectSize(message.size);
      selectTeam(myTeam);
      syncBotControls();
      syncKeeperControls();
      beginMatch();
      return;
    }
    if (message.t === "state") {
      applyState(message.payload);
      return;
    }
    if (message.t === "error") {
      lobbyStatus.textContent = message.message;
      return;
    }
    if (message.t === "left") {
      banner = "Rakip ayrıldı";
      bannerTimer = 2;
      lobbyStatus.textContent = "Rakip ayrıldı. Yeni oda kur veya koda tekrar katıl.";
      state = "menu";
      overlay.classList.remove("hidden");
      endOverlay.classList.add("hidden");
      online = false;
      closeNet();
      showScreen("setup");
    }
  }

  function packActor(actor: Actor) {
    return { x: actor.x, y: actor.y, vx: actor.vx, vy: actor.vy, facing: actor.facing, jump: actor.jump };
  }

  function applyState(payload: unknown): void {
    const data = payload as {
      ball: { x: number; y: number; vx: number; vy: number };
      actors: ReturnType<typeof packActor>[];
      homeScore: number;
      awayScore: number;
      timeLeft: number;
      state: MatchState;
      banner: string;
      bannerTimer: number;
      keepersEnabled: boolean;
      botEnabled: boolean;
      size: number;
      time: number;
      scored: "home" | "away" | null;
      fx: "kick" | "bounce" | "net" | null;
      fxPower: number;
      fxBy: "home" | "away" | null;
    };
    if (data.time <= lastHostTime) return;
    lastHostTime = data.time;
    const t = performance.now();
    if (t - gapResetAt > 3000) { worstGap = 0; gapResetAt = t; }
    if (lastPacketAt) worstGap = Math.max(worstGap, t - lastPacketAt);
    lastPacketAt = t;
    clockOffset = Math.min(clockOffset, performance.now() - data.time);
    const oldState = state;
    if (data.size !== squadSize || actors.length !== data.actors.length) {
      selectSize(data.size);
      buildSquad();
      applyPitch();
    }
    const firstSnap = !guestSnap;
    guestSnap = { ball: data.ball, actors: data.actors };
    if (firstSnap) guestSnaps = [];
    guestSnaps.push({ at: data.time + clockOffset, ball: data.ball, actors: data.actors });
    if (guestSnaps.length > 12) guestSnaps.shift();
    if (firstSnap) {
      ball.x = data.ball.x;
      ball.y = data.ball.y;
      ball.vx = data.ball.vx;
      ball.vy = data.ball.vy;
      data.actors.forEach((packed, index) => unpackActor(actors[index], packed));
    }
    homeScore = data.homeScore;
    awayScore = data.awayScore;
    timeLeft = data.timeLeft;
    state = data.state;
    if (state === "goal" && oldState !== "goal") playGoalSound();
    if (state === "play" && oldState === "goal") playWhistleSound();
    banner = data.scored ? (data.scored === myTeam ? "Gol!" : "Gol yedin") : data.banner;
    bannerTimer = data.bannerTimer;
    if (data.fx) {
      const key = `${data.time}:${data.fx}`;
      if (key !== lastFx) {
        lastFx = key;
        if (data.fx === "kick") {
          // Kendi vuruşumuzun sesi zaten çaldıysa sunucudan gelince tekrar çalma.
          const heard = data.fxBy === myTeam && performance.now() - predictedKickAt < 1000;
          if (heard) predictedKickAt = -Infinity;
          else playKickSound(data.fxPower || 0.4);
        }
        else if (data.fx === "bounce") playBounceSound(data.fxPower || 0.4);
        else netImpact(data.fxPower || 0.6);
      }
    }
    keepersEnabled = data.keepersEnabled;
    botEnabled = data.botEnabled;
    syncBotControls();
    syncKeeperControls();
    refreshNames();
    refreshLive();
    updateHud();
    if (state === "play" || state === "goal" || state === "restart") {
      overlay.classList.add("hidden");
      endOverlay.classList.add("hidden");
    }
    if (state === "ended" && oldState !== "ended") finishMatch();
  }

  function unpackActor(actor: Actor, data: ReturnType<typeof packActor>): void {
    actor.x = data.x;
    actor.y = data.y;
    actor.vx = data.vx;
    actor.vy = data.vy;
    actor.facing = data.facing;
    actor.jump = data.jump;
  }

  function beginMatch(): void {
    homeScore = 0;
    awayScore = 0;
    timeLeft = minutes * 60;
    banner = "";
    shotHeld = false;
    shotCharge = 0;
    shotHold = 0;
    shotReleased = false;
    sprintHeld = false;
    sprint = 1;
    shotRoll = 0;
    showShot(0);
    showSprint(100);
    wantPass = false;
    pendingKick = null;
    netGoal = null;
    netGoalTimer = 0;
    lastTouch = null;
    restartTimer = 0;
    buildSquad();
    applyPitch();
    resetKickoff();
    refreshNames();
    state = "play";
    stopCheer();
    playWhistleSound();
    overlay.classList.add("hidden");
    endOverlay.classList.add("hidden");
    lobbyStatus.textContent = "";
    updateHud();
  }

  function loop(ts: number): void {
    if (!lastTs) lastTs = ts;
    let frameDt = (ts - lastTs) / 1000;
    lastTs = ts;
    if (frameDt > 0.1) frameDt = 0.1;
    stepCarry += frameDt;
    let steps = 0;
    while (stepCarry >= STEP && steps < 4) {
      before = [ball, ...actors].map(({ x, y }) => ({ x, y }));
      update(STEP);
      stepCarry -= STEP;
      steps += 1;
    }
    if (steps === 4) stepCarry = 0;
    drawSmooth(stepCarry / STEP);
    frames += 1;
    if (ts - fpsAt >= 500) {
      if (!menuPanel.classList.contains("hidden")) fpsEl.textContent = `FPS: ${Math.round((frames * 1000) / (ts - fpsAt))}`;
      frames = 0;
      fpsAt = ts;
    }
    if (state === "menu") stopCheer();
    requestAnimationFrame(loop);
  }

  // 90/120 Hz ekranlarda takılma olmasın: iki fizik adımı arası yumuşatılır.
  function drawSmooth(alpha: number): void {
    const bodies = [ball, ...actors];
    const now = bodies.map(({ x, y }) => ({ x, y }));
    bodies.forEach((body, i) => {
      const from = before[i];
      if (!from || Math.hypot(body.x - from.x, body.y - from.y) > 80 * pitchScale) return;
      body.x = from.x + (body.x - from.x) * alpha;
      body.y = from.y + (body.y - from.y) * alpha;
    });
    draw();
    bodies.forEach((body, i) => Object.assign(body, now[i]));
  }

  function update(dt: number): void {
    refreshLive();
    if (bannerTimer > 0) bannerTimer -= dt;
    bounceCool = Math.max(0, bounceCool - dt);
    shotIgnoreTimer = Math.max(0, shotIgnoreTimer - dt);
    if (shotIgnoreTimer <= 0) shotIgnore = null;
    stepNet(leftNet, dt);
    stepNet(rightNet, dt);

    if (online) {
      if (shotHeld) {
        shotHold += dt;
        shotCharge = Math.min(1, Math.max(0, shotHold - TAP_SHOT) / SHOT_CHARGE);
        showShot(Math.round(shotCharge * 100));
      }
      if (sprintHeld && sprint > 0) sprint = Math.max(0, sprint - dt * 0.55);
      else sprint = Math.min(1, sprint + dt * 0.38);
      showSprint(Math.round(sprint * 100));
      sendInput();
      smoothGuest();
      hitNets();
      return;
    }

    if (state === "goal" || state === "restart") {
      if (state === "goal") goalTimer -= dt;
      else restartTimer -= dt;
      stepBall(dt);
      hitNets();
      const waiting = state === "goal" ? goalTimer : restartTimer;
      if (waiting <= 0) {
        if (timeLeft <= 0) finishMatch();
        else if (state === "goal") {
          resetKickoff();
          state = "play";
          playWhistleSound();
        } else {
          state = "play";
        }
      }
      updateHud();
      return;
    }

    if (state !== "play") {
      idleMotion(dt);
      return;
    }

    if (!practice) timeLeft = Math.max(0, timeLeft - dt);
    if (shotHeld) {
      shotHold += dt;
      shotCharge = Math.min(1, Math.max(0, shotHold - TAP_SHOT) / SHOT_CHARGE);
      showShot(Math.round(shotCharge * 100));
    }
    if (sprintHeld && sprint > 0) sprint = Math.max(0, sprint - dt * 0.55);
    else sprint = Math.min(1, sprint + dt * 0.38);
    showSprint(Math.round(sprint * 100));
    shotRoll = Math.max(0, shotRoll - dt);
    updateHud();

    driveHuman(dt);
    if (online) driveRemote(dt);
    driveBot(dt);
    if (keepersEnabled) {
      driveKeeper(keeper, dt, "right");
      driveKeeper(homeKeeper, dt, "left");
    }

    for (const actor of liveActors()) {
      actor.kickCooldown = Math.max(0, actor.kickCooldown - dt);
      actor.jump = Math.max(0, actor.jump - dt);
      integrate(actor, dt);
    }

    separateActors();
    for (const actor of liveActors()) pushBall(actor);
    stepBall(dt);
    hitNets();
    checkGoal(dt);
    checkCorner(dt);

    if (timeLeft <= 0) finishMatch();
  }

  function me(): Actor {
    return myTeam === "home" ? home : bot;
  }

  function rival(): Actor {
    return myTeam === "home" ? bot : home;
  }

  function driveHuman(dt: number): void {
    const actor = me();
    const axis = readMoveAxis();
    const sprinting = sprintHeld && sprint > 0.02;
    accelerate(actor, axis.x, axis.y, pace(sprinting ? SPRINT_MAX : PLAYER_MAX), dt);
    if (axis.x !== 0 || axis.y !== 0) actor.facing = Math.atan2(axis.y, axis.x);
    if (shotReleased) {
      const tapped = shotHold < TAP_SHOT;
      const power = pace(SHOT_MIN + (SHOT_MAX - SHOT_MIN) * shotCharge);
      shotReleased = false;
      shotCharge = 0;
      shotHold = 0;
      showShot(0);
      if (tapped) tryPass(actor);
      else tryShot(actor, power);
    }
    if (wantPass) {
      tryDribble(actor);
      wantPass = false;
    }
  }

  function driveRemote(dt: number): void {
    const actor = rival();
    accelerate(actor, remoteInput.ax, remoteInput.ay, pace(remoteInput.sprint ? SPRINT_MAX : PLAYER_MAX), dt);
    if (remoteSeen) actor.facing = remoteInput.face;
    if (!pendingKick) return;
    if (performance.now() > pendingKick.until) {
      pendingKick = null;
      return;
    }
    const kick = pendingKick.kick;
    const power = pendingKick.power;
    const hit = kick === "pass" ? tryPass(actor) : kick === "dribble" ? tryDribble(actor) : tryShot(actor, power);
    if (hit || actor.kickCooldown > 0) pendingKick = null;
  }

  function sendInput(): void {
    if (!link) return;
    const axis = readMoveAxis();
    const actor = me();
    if (axis.x !== 0 || axis.y !== 0) actor.facing = Math.atan2(axis.y, axis.x);
    let kick: "pass" | "shot" | "dribble" | null = null;
    let power = 0;
    if (shotReleased) {
      const tapped = shotHold < TAP_SHOT;
      power = pace(SHOT_MIN + (SHOT_MAX - SHOT_MIN) * shotCharge);
      shotReleased = false;
      shotCharge = 0;
      shotHold = 0;
      showShot(0);
      kick = tapped ? "pass" : "shot";
    }
    if (wantPass) {
      kick = "dribble";
      wantPass = false;
    }
    const now = performance.now();
    // Top menzildeyse vuruş sesini sunucuyu beklemeden çal.
    if (kick && state === "play" && now - predictedKickAt > 300 &&
        Math.hypot(ball.x - actor.x, ball.y - actor.y) <= actor.r + ball.r + SHOT_REACH * reachScale()) {
      predictedKickAt = now;
      playKickSound(kick === "shot" ? power / pace(SHOT_MAX) : kick === "pass" ? 0.35 : 0.22);
    }
    if (!kick && now - lastInputAt < 33) return;
    lastInputAt = now;
    link.send({
      t: "input",
      ax: axis.x,
      ay: axis.y,
      face: actor.facing,
      sprint: sprintHeld && sprint > 0.02,
      kick,
      power,
    });
  }

  function smoothGuest(): void {
    if (guestSnaps.length === 0) return;
    const renderAt = performance.now() - 70;
    let older = guestSnaps[0];
    let newer = guestSnaps[guestSnaps.length - 1];
    for (let i = 1; i < guestSnaps.length; i += 1) {
      if (guestSnaps[i].at >= renderAt) {
        older = guestSnaps[i - 1];
        newer = guestSnaps[i];
        break;
      }
      older = guestSnaps[i];
      newer = guestSnaps[i];
    }
    const span = Math.max(1, newer.at - older.at);
    const mix = older === newer ? 1 : clamp((renderAt - older.at) / span, 0, 1);
    const extra = older === newer ? Math.min(0.08, Math.max(0, (renderAt - newer.at) / 1000)) : 0;
    const ballTargetX = older.ball.x + (newer.ball.x - older.ball.x) * mix + newer.ball.vx * extra;
    const ballTargetY = older.ball.y + (newer.ball.y - older.ball.y) * mix + newer.ball.vy * extra;
    ball.x = ballTargetX;
    ball.y = ballTargetY;
    ball.vx = newer.ball.vx;
    ball.vy = newer.ball.vy;
    newer.actors.forEach((packed, index) => {
      const actor = actors[index];
      if (!actor) return;
      const from = older.actors[index] ?? packed;
      actor.x = from.x + (packed.x - from.x) * mix + packed.vx * extra;
      actor.y = from.y + (packed.y - from.y) * mix + packed.vy * extra;
      actor.vx = packed.vx;
      actor.vy = packed.vy;
      actor.facing = packed.facing;
      actor.jump = packed.jump;
    });
  }

  function releaseShot(): void {
    shotHeld = false;
    if (state === "play") shotReleased = true;
    else {
      shotCharge = 0;
      showShot(0);
    }
  }

  function driveBot(dt: number): void {
    const field = liveActors().filter((actor) => !actor.isKeeper);
    for (const team of ["home", "away"] as const) {
      const mates = field.filter((actor) => actor.team === team && !isHuman(actor));
      if (mates.length === 0) continue;
      const chaser = mates.reduce((best, actor) => (
        Math.hypot(actor.x - ball.x, actor.y - ball.y) < Math.hypot(best.x - ball.x, best.y - ball.y) ? actor : best
      ));
      const humanCloser = field.some((actor) => actor.team === team && isHuman(actor) && Math.hypot(actor.x - ball.x, actor.y - ball.y) + 36 < Math.hypot(chaser.x - ball.x, chaser.y - ball.y));
      for (const actor of mates) {
        if (actor === chaser && !humanCloser) {
          const foe = field.find((other) => other.team !== team) ?? me();
          const goalX = actor.team === "away" ? PITCH.margin : PITCH.w - PITCH.margin;
          const intent = thinkBot(actor, ball, foe, goalX, PITCH.h / 2);
          accelerate(actor, intent.ax, intent.ay, pace(BOT_MAX), dt);
          actor.facing = intent.face;
          if (intent.shoot) tryShot(actor, pace(760));
        } else {
          holdShape(actor, dt);
        }
      }
    }
  }

  function holdShape(actor: Actor, dt: number): void {
    const mates = actor.team === "home" ? [home, ...homeMates] : [bot, ...awayMates];
    const index = Math.max(0, mates.indexOf(actor));
    const slot = formation(actor.team, index, mates.length);
    const tx = slot.x * 0.62 + ball.x * 0.38;
    const ty = slot.y * 0.7 + ball.y * 0.3;
    const dx = tx - actor.x;
    const dy = ty - actor.y;
    const len = Math.hypot(dx, dy) || 1;
    accelerate(actor, dx / len, dy / len, pace(BOT_MAX) * 0.86, dt);
    actor.facing = Math.atan2(ball.y - actor.y, ball.x - actor.x);
  }

  function isHuman(actor: Actor): boolean {
    if (actor === me()) return true;
    return online && actor === rival();
  }

  function driveKeeper(guard: Actor, dt: number, side: "left" | "right"): void {
    const lineX = side === "right" ? PITCH.w - PITCH.margin - pace(28) : PITCH.margin + pace(28);
    const goalTop = (PITCH.h - PITCH.goalW) / 2 + pace(26);
    const goalBot = (PITCH.h + PITCH.goalW) / 2 - pace(26);
    const plan = thinkKeeper(guard, ball, lineX, goalTop, goalBot, side);
    const dx = lineX - guard.x;
    accelerate(guard, Math.sign(dx) * Math.min(1, Math.abs(dx) / pace(40)), plan.ay, pace(KEEPER_MAX), dt);
    guard.facing = side === "right" ? Math.PI : 0;
    if (plan.jump) jumpKeeper(guard);
  }

  function jumpKeeper(guard: Actor): boolean {
    if (guard.kickCooldown > 0 && guard.jump <= 0) return false;
    if (guard.jump > 0) return false;
    const dx = ball.x - guard.x;
    const dy = ball.y - guard.y;
    const len = Math.hypot(dx, dy) || 1;
    guard.vx += (dx / len) * pace(240);
    guard.vy += (dy / len) * pace(240);
    guard.jump = 0.42;
    guard.kickCooldown = 0.85;
    return true;
  }

  function tryShot(actor: Actor, power = pace(SHOT_MAX)): boolean {
    if (actor.kickCooldown > 0) return false;
    const dist = Math.hypot(ball.x - actor.x, ball.y - actor.y);
    if (dist > actor.r + ball.r + SHOT_REACH * reachScale()) return false;
    const dirX = Math.cos(actor.facing);
    const dirY = Math.sin(actor.facing);
    shotIgnore = actor;
    shotIgnoreTimer = 1.2;
    lastTouch = actor.team;
    ball.vx = dirX * power + actor.vx * 0.15;
    ball.vy = dirY * power + actor.vy * 0.15;
    shotRoll = 1.6;
    playKickSound(power / pace(SHOT_MAX));
    actor.kickCooldown = actor === bot ? 0.45 : 0.38;
    return true;
  }

  function tryPass(actor: Actor): boolean {
    if (actor.kickCooldown > 0) return false;
    const dist = Math.hypot(ball.x - actor.x, ball.y - actor.y);
    if (dist > actor.r + ball.r + SHOT_REACH * reachScale()) return false;
    const dirX = Math.cos(actor.facing);
    const dirY = Math.sin(actor.facing);
    shotIgnore = actor;
    shotIgnoreTimer = 1.2;
    lastTouch = actor.team;
    ball.vx = dirX * pace(PASS_POWER) + actor.vx * 0.35;
    ball.vy = dirY * pace(PASS_POWER) + actor.vy * 0.35;
    playKickSound(0.35);
    actor.kickCooldown = 0.28;
    return true;
  }

  function tryDribble(actor: Actor): boolean {
    if (actor.kickCooldown > 0) return false;
    const dist = Math.hypot(ball.x - actor.x, ball.y - actor.y);
    if (dist > actor.r + ball.r + SHOT_REACH * reachScale()) return false;
    const dirX = Math.cos(actor.facing);
    const dirY = Math.sin(actor.facing);
    shotIgnore = actor;
    shotIgnoreTimer = 1.2;
    lastTouch = actor.team;
    ball.vx = dirX * pace(DRIBBLE_POWER) + actor.vx * 0.45;
    ball.vy = dirY * pace(DRIBBLE_POWER) + actor.vy * 0.45;
    playKickSound(0.22);
    actor.kickCooldown = 0.18;
    return true;
  }

  function pushBall(actor: Actor): void {
        const dx = ball.x - actor.x;
    const dy = ball.y - actor.y;
    const dist = Math.hypot(dx, dy) || 0.0001;
    const reach = actor.r + ball.r + (actor.jump > 0 ? 14 : 0);
    if (actor === shotIgnore) {
      // Top vuran oyuncudan ayrılana kadar çarpışma yok.
      const leaving = dx * ball.vx + dy * ball.vy >= 0;
      if (shotIgnoreTimer > 0 && (dist < reach || !leaving)) return;
      shotIgnore = null;
    }
    if (dist >= reach) return;
    const nx = dx / dist;
    const ny = dy / dist;
    const overlap = reach - dist;
    ball.x += nx * overlap;
    ball.y += ny * overlap;
    lastTouch = actor.team;
    const rel = (ball.vx - actor.vx) * nx + (ball.vy - actor.vy) * ny;
    if (rel < 0) {
      const boost = actor.jump > 0 ? PUSH + 0.35 : PUSH;
      const impulse = -rel * boost;
      ball.vx += nx * impulse;
      ball.vy += ny * impulse;
    }
  }

  function spawnBall(): void {
    ball.x = PITCH.w / 2;
    ball.y = PITCH.h / 2;
    ball.vx = 0;
    ball.vy = 0;
    banner = "Top ortaya geldi";
    bannerTimer = 0.5;
  }

  function stepBall(dt: number): void {
    const prevX = ball.x;
    const prevY = ball.y;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    const damp = Math.exp(-(shotRoll > 0 ? SHOT_FRICTION : BALL_FRICTION) * dt);
    ball.vx *= damp;
    ball.vy *= damp;
    if (Math.hypot(ball.vx, ball.vy) < 8) {
      ball.vx = 0;
      ball.vy = 0;
    }
    const impact = confineInGoal(ball, PITCH, prevX, prevY, dt);
    if (impact) netImpact(Math.min(1, impact / 700));
    bounceBall();
  }

  function bounceBall(): void {
    const left = PITCH.margin;
    const right = PITCH.w - PITCH.margin;
    const top = PITCH.margin;
    const bot = PITCH.h - PITCH.margin;
    const goalTop = (PITCH.h - PITCH.goalW) / 2;
    const goalBot = (PITCH.h + PITCH.goalW) / 2;
    const inMouth = ball.y > goalTop && ball.y < goalBot;
    if (squadSize === 6 && state === "play") {
      const outTouch = ball.y + ball.r < top || ball.y - ball.r > bot;
      const outGoal = !inMouth && (ball.x + ball.r < left || ball.x - ball.r > right);
      if (outTouch || outGoal) {
        if (online) {
          ball.x = clamp(ball.x, left + ball.r, right - ball.r);
          ball.y = clamp(ball.y, top + ball.r, bot - ball.r);
          ball.vx = 0;
          ball.vy = 0;
          return;
        }
        awardRestart(outTouch ? "touch" : ball.x < PITCH.w / 2 ? "left" : "right");
        return;
      }
    }

    if (ball.y - ball.r < top) {
      ball.y = top + ball.r;
      ball.vy = Math.abs(ball.vy) * 0.72;
    } else if (ball.y + ball.r > bot) {
      ball.y = bot - ball.r;
      ball.vy = -Math.abs(ball.vy) * 0.72;
    }

    if (ball.x - ball.r < left) {
      if (!inMouth) {
        ball.x = left + ball.r;
        ball.vx = Math.abs(ball.vx) * 0.72;
      }
    } else if (ball.x + ball.r > right) {
      if (!inMouth) {
        ball.x = right - ball.r;
        ball.vx = -Math.abs(ball.vx) * 0.72;
      }
    }

    hitPost(left, goalTop);
    hitPost(left, goalBot);
    hitPost(right, goalTop);
    hitPost(right, goalBot);
  }

  function hitPost(px: number, py: number): void {
    const dx = ball.x - px;
    const dy = ball.y - py;
    const dist = Math.hypot(dx, dy) || 0.0001;
    const min = ball.r + 6;
    if (dist >= min) return;
    const nx = dx / dist;
    const ny = dy / dist;
    ball.x = px + nx * min;
    ball.y = py + ny * min;
    const rel = ball.vx * nx + ball.vy * ny;
    if (rel < 0) {
      noteBounce(rel);
      ball.vx -= 1.7 * rel * nx;
      ball.vy -= 1.7 * rel * ny;
    }
  }

  function noteBounce(speed: number): void {
    if (bounceCool > 0 || Math.abs(speed) < 70) return;
    bounceCool = 0.08;
    playBounceSound(Math.min(1, Math.abs(speed) / 700));
  }

  function checkCorner(dt: number): void {
    const near = pace(75);
    const atX = ball.x < PITCH.margin + near || ball.x > PITCH.w - PITCH.margin - near;
    const atY = ball.y < PITCH.margin + near || ball.y > PITCH.h - PITCH.margin - near;
    if (state !== "play" || !atX || !atY) {
      cornerTime = 0;
      return;
    }
    cornerTime += dt;
    if (cornerTime < 2.5) return;
    cornerTime = 0;
    resetKickoff();
    banner = "Top sıkıştı, ortadan başla";
    bannerTimer = 1.2;
  }

  function checkGoal(dt: number): void {
    if (state !== "play") return;
    const left = PITCH.margin;
    const right = PITCH.w - PITCH.margin;
    const goalTop = (PITCH.h - PITCH.goalW) / 2;
    const goalBot = (PITCH.h + PITCH.goalW) / 2;
    const inMouth = ball.y > goalTop && ball.y < goalBot;
    const insideLeft = inMouth && ball.x < left - ball.r * 0.2;
    const insideRight = inMouth && ball.x > right + ball.r * 0.2;
    if (!netGoal && !insideLeft && !insideRight) {
      netGoalTimer = 0;
      return;
    }
    if (netGoal && !insideLeft && !insideRight) {
      netGoalTimer += dt;
      if (netGoalTimer >= 0.2) awardGoal(netGoal);
      return;
    }
    const side = insideLeft ? "left" : "right";
    const hitBack = side === "left"
      ? ball.x - ball.r < left - PITCH.goalD * 0.42
      : ball.x + ball.r > right + PITCH.goalD * 0.42;
    if (!netGoal) netGoalTimer += dt;
    if (!netGoal && (hitBack || netGoalTimer > 0.7)) {
      netGoal = side;
      netGoalTimer = 0;
    }
    if (netGoal) {
      netGoalTimer += dt;
      if (netGoalTimer >= 0.28) awardGoal(netGoal);
    }
  }

  function awardGoal(side: "left" | "right"): void {
    if (side === "left") {
      awayScore += 1;
      onGoal(myTeam === "away" ? "Gol!" : "Gol yedin");
    } else {
      homeScore += 1;
      onGoal(myTeam === "home" ? "Gol!" : "Gol yedin");
    }
    netGoal = null;
    netGoalTimer = 0;
  }

  function onGoal(text: string): void {
    state = "goal";
    playGoalSound();
    goalTimer = 2.6;
    banner = text;
    bannerTimer = 1.5;
    updateHud();
  }

  function finishMatch(): void {
    state = "ended";
    playWhistleSound();
    const mine = myTeam === "home" ? homeScore : awayScore;
    const theirs = myTeam === "home" ? awayScore : homeScore;
    if (mine > theirs) endTitle.textContent = "Kazandın";
    else if (mine < theirs) endTitle.textContent = online ? "Rakip kazandı" : "Bot kazandı";
    else endTitle.textContent = "Berabere";
    endScore.textContent = `${homeScore} – ${awayScore}`;
    endOverlay.classList.remove("hidden");
    updateHud();
  }

  function awardRestart(kind: "touch" | "left" | "right"): void {
    const awarded = lastTouch === "home" ? "away" : "home";
    state = "restart";
    restartTimer = 0.85;
    ball.vx = 0;
    ball.vy = 0;
    if (kind === "touch") {
      ball.y = ball.y < PITCH.h / 2 ? PITCH.margin + ball.r : PITCH.h - PITCH.margin - ball.r;
      ball.x = clamp(ball.x, PITCH.margin + pace(40), PITCH.w - PITCH.margin - pace(40));
      banner = "Taç";
    } else {
      const defending = kind === "left" ? "home" : "away";
      const corner = lastTouch === defending;
      if (corner) {
        ball.x = kind === "left" ? PITCH.margin + ball.r : PITCH.w - PITCH.margin - ball.r;
        ball.y = ball.y < PITCH.h / 2 ? PITCH.margin + ball.r : PITCH.h - PITCH.margin - ball.r;
        banner = "Korner";
      } else {
        ball.x = kind === "left" ? PITCH.margin + pace(150) : PITCH.w - PITCH.margin - pace(150);
        ball.y = PITCH.h / 2;
        banner = "Kale vuruşu";
      }
    }
    bannerTimer = 0.9;
    const takerTeam = banner === "Kale vuruşu" ? (kind === "left" ? "home" : "away") : awarded;
    const taker = nearestField(takerTeam);
    if (taker) place(taker, ball.x + (takerTeam === "home" ? -pace(36) : pace(36)), ball.y, takerTeam === "home" ? 0 : Math.PI);
  }

  function nearestField(team: "home" | "away"): Actor | null {
    const field = liveActors().filter((actor) => !actor.isKeeper && actor.team === team);
    if (field.length === 0) return null;
    return field.reduce((best, actor) => (
      Math.hypot(actor.x - ball.x, actor.y - ball.y) < Math.hypot(best.x - ball.x, best.y - ball.y) ? actor : best
    ));
  }

  function formation(team: "home" | "away", index: number, count: number): Vec {
    const x = team === "home" ? PITCH.w * (0.22 + (index % 3) * 0.08) : PITCH.w * (0.78 - (index % 3) * 0.08);
    const y = PITCH.h * ((index + 1) / (count + 1));
    return { x, y };
  }

  function kickoffSlot(team: "home" | "away", index: number, count: number): Vec {
    if (index === 0) return { x: team === "home" ? PITCH.w * 0.32 : PITCH.w * 0.68, y: PITCH.h * 0.5 };
    const lane = index / count;
    const y = PITCH.h * (0.18 + lane * 0.64);
    const x = team === "home" ? PITCH.w * (index % 2 === 0 ? 0.2 : 0.3) : PITCH.w * (index % 2 === 0 ? 0.8 : 0.7);
    return { x, y: y < PITCH.h * 0.46 || y > PITCH.h * 0.54 ? y : y + PITCH.h * 0.12 };
  }

  function resetKickoff(): void {
    spawnBall();
    banner = "";
    const homeField = [home, ...homeMates];
    const awayField = [bot, ...awayMates];
    homeField.forEach((actor, index) => {
      const slot = kickoffSlot("home", index, homeField.length);
      place(actor, slot.x, slot.y, 0);
    });
    awayField.forEach((actor, index) => {
      const slot = kickoffSlot("away", index, awayField.length);
      place(actor, slot.x, slot.y, Math.PI);
    });
    place(keeper, PITCH.w - PITCH.margin - pace(28), PITCH.h / 2, Math.PI);
    place(homeKeeper, PITCH.margin + pace(28), PITCH.h / 2, 0);
  }

  function idleMotion(dt: number): void {
    for (const actor of liveActors()) {
      actor.vx *= Math.exp(-6 * dt);
      actor.vy *= Math.exp(-6 * dt);
      integrate(actor, dt);
    }
    stepBall(dt);
  }

  function integrate(actor: Actor, dt: number): void {
    actor.x += actor.vx * dt;
    actor.y += actor.vy * dt;
    if (actor.isKeeper) {
      const line = actor.team === "away" ? PITCH.w - PITCH.margin - pace(28) : PITCH.margin + pace(28);
      const slack = actor.jump > 0 ? pace(70) : pace(28);
      actor.x = clamp(actor.x, line - slack, line + slack);
      actor.y = clamp(
        actor.y,
        (PITCH.h - PITCH.goalW) / 2 + pace(6),
        (PITCH.h + PITCH.goalW) / 2 - pace(6),
      );
      return;
    }
    actor.x = clamp(actor.x, PITCH.margin + actor.r, PITCH.w - PITCH.margin - actor.r);
    actor.y = clamp(actor.y, PITCH.margin + actor.r, PITCH.h - PITCH.margin - actor.r);
  }

  function separateActors(): void {
    const live = liveActors();
    for (let i = 0; i < live.length; i += 1) {
      for (let j = i + 1; j < live.length; j += 1) {
        const a = live[i];
        const b = live[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.0001;
        const min = a.r + b.r;
        if (dist >= min) continue;
        const nx = dx / dist;
        const ny = dy / dist;
        const overlap = (min - dist) / 2;
        a.x -= nx * overlap;
        a.y -= ny * overlap;
        b.x += nx * overlap;
        b.y += ny * overlap;
      }
    }
  }

  function accelerate(actor: Actor, ax: number, ay: number, maxSpeed: number, dt: number): void {
    actor.vx += ax * pace(PLAYER_ACCEL) * dt;
    actor.vy += ay * pace(PLAYER_ACCEL) * dt;
    const speed = Math.hypot(actor.vx, actor.vy);
    if (speed > maxSpeed) {
      actor.vx = (actor.vx / speed) * maxSpeed;
      actor.vy = (actor.vy / speed) * maxSpeed;
    }
    if (ax === 0 && ay === 0) {
      actor.vx *= Math.exp(-8 * dt);
      actor.vy *= Math.exp(-8 * dt);
    }
  }

  function readMoveAxis(): Vec {
    let x = 0;
    let y = 0;
    if (keys.has("a") || keys.has("arrowleft")) x -= 1;
    if (keys.has("d") || keys.has("arrowright")) x += 1;
    if (keys.has("w") || keys.has("arrowup")) y -= 1;
    if (keys.has("s") || keys.has("arrowdown")) y += 1;
    x += stickVec.x;
    y += stickVec.y;
    const len = Math.hypot(x, y);
    if (len > 1) return { x: x / len, y: y / len };
    return { x, y };
  }

  function stadiumPad(): number {
    return 280 * pitchScale;
  }

  function followCamera(): void {
    const { width, height, scale } = view;
    const viewW = width / scale;
    const viewH = height / scale;
    const pad = stadiumPad();
    const minX = -pad;
    const minY = -pad;
    const maxX = PITCH.w + pad;
    const maxY = PITCH.h + pad;
    const focus = me();
    let camX = focus.x - viewW / 2;
    let camY = focus.y - viewH / 2;
    if (viewW >= maxX - minX) camX = minX + (maxX - minX - viewW) / 2;
    else camX = clamp(camX, minX, maxX - viewW);
    if (viewH >= maxY - minY) camY = minY + (maxY - minY - viewH) / 2;
    else camY = clamp(camY, minY, maxY - viewH);
    view.ox = Math.round(-camX * scale * view.dpr) / view.dpr;
    view.oy = Math.round(-camY * scale * view.dpr) / view.dpr;
  }

  function draw(): void {
    refreshLive();
    followCamera();
    const { dpr, scale, ox, oy, width, height } = view;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#1b2126";
    ctx.fillRect(0, 0, width, height);
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);
    drawBackground();
    drawBall();
    for (const actor of liveActors()) drawActor(actor);
    // Kaleler en son çizilir; içine giren top filenin arkasında görünür.
    drawGoal(true);
    drawGoal(false);
    ctx.restore();
    drawBanner();
    if (online) {
      ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
      ctx.font = "14px sans-serif";
      ctx.textAlign = "left";
      ctx.fillStyle = "#fff";
      ctx.fillText(`Gecikme boşluğu: ${Math.round(worstGap)} ms`, 10, view.height / view.dpr - 10);
    }
  }

  function visibleRect(): { left: number; top: number; right: number; bottom: number } {
    const left = -view.ox / view.scale;
    const top = -view.oy / view.scale;
    return {
      left,
      top,
      right: left + view.width / view.scale,
      bottom: top + view.height / view.scale,
    };
  }

  // Saha ve tribün bir kez resme çizilir; her karede sadece o resim basılır.
  function drawBackground(): void {
    const pad = stadiumPad();
    const w = PITCH.w + pad * 2;
    const h = PITCH.h + pad * 2;
    const scale = Math.min(view.scale * view.dpr, Math.sqrt(5_000_000 / (w * h)));
    const key = `${pitchScale}:${scale}:${stadium}`;
    if (key !== layerKey) {
      layerKey = key;
      const screen = ctx;
      const camera = view;
      for (let frame = 0; frame < 3; frame += 1) {
        const layer = layers[frame] ?? document.createElement("canvas");
        const sharp = frame === 0 ? scale : scale * 0.6;
        layer.width = Math.ceil(w * sharp);
        layer.height = Math.ceil(h * sharp);
        ctx = layer.getContext("2d", { alpha: false })!;
        view = { scale: sharp, ox: pad * sharp, oy: pad * sharp, dpr: 1, width: layer.width, height: layer.height };
        ctx.setTransform(sharp, 0, 0, sharp, pad * sharp, pad * sharp);
        drawStadium(frame);
        drawPitch();
        layers[frame] = layer;
      }
      ctx = screen;
      view = camera;
    }
    const now = performance.now();
    if (state === "goal") cheerUntil = now + 2200;
    const frame = now < cheerUntil ? 1 + (Math.floor(now / 150) % 2) : 0;
    ctx.drawImage(layers[frame], -pad, -pad, w, h);
  }

  function drawStadium(frame: number): void {
    const pad = stadiumPad();
    const viewBox = visibleRect();
    const outerLeft = -pad;
    const outerTop = -pad;
    const outerRight = PITCH.w + pad;
    const outerBottom = PITCH.h + pad;
    const theme = STADIUMS[stadium];
    ctx.fillStyle = theme.roof;
    ctx.fillRect(outerLeft, outerTop, outerRight - outerLeft, outerBottom - outerTop);
    ctx.fillStyle = "#3d474e";
    ctx.fillRect(outerLeft + 18 * pitchScale, outerTop + 18 * pitchScale, outerRight - outerLeft - 36 * pitchScale, outerBottom - outerTop - 36 * pitchScale);

    // Tribün: üst üste binen sıralar, merdiven boşlukları ve farklı farklı insanlar.
    const cell = 22 * pitchScale;
    const row = 20 * pitchScale;
    const cheering = frame > 0;
    const stand = 18 * pitchScale;
    const fanLeft = Math.max(outerLeft + stand, viewBox.left - cell * 2);
    const fanTop = Math.max(outerTop + stand, viewBox.top - cell * 2);
    const fanRight = Math.min(outerRight - stand, viewBox.right + cell);
    const fanBottom = Math.min(outerBottom - stand, viewBox.bottom + cell);
    const apron = 14 * pitchScale;
    for (let iy = Math.floor(fanTop / row); iy * row < fanBottom; iy += 1) {
      const y = iy * row;
      const shift = (iy & 1) * cell * 0.5;
      // Basamak: açık kenar ve altındaki gölge derinlik verir.
      ctx.fillStyle = "#56616a";
      ctx.fillRect(fanLeft, y + row - 5 * pitchScale, fanRight - fanLeft, 2 * pitchScale);
      ctx.fillStyle = "#252c31";
      ctx.fillRect(fanLeft, y + row - 3 * pitchScale, fanRight - fanLeft, 3 * pitchScale);
      for (let ix = Math.floor(fanLeft / cell) - 1; ix * cell < fanRight; ix += 1) {
        const x = ix * cell + shift;
        const cx = x + cell * 0.5;
        const cy = y + cell * 0.5;
        if (cx > -apron && cx < PITCH.w + apron && cy > -apron && cy < PITCH.h + apron) continue;
        if (((ix % 11) + 11) % 11 === 0) {
          ctx.fillStyle = "#6b757d";
          ctx.fillRect(x + cell * 0.2, y + row * 0.45, cell * 0.6, 3 * pitchScale);
          continue;
        }
        // Bazı koltuklar boş.
        if (fanRandom(ix, iy, 1) < 0.05) {
          ctx.fillStyle = Math.floor(ix / 11) % 2 === 0 ? theme.a : theme.b;
          ctx.fillRect(x + cell * 0.25, y + row * 0.4, cell * 0.5, row * 0.45);
          continue;
        }
        const excited = cheering && fanRandom(ix, iy, 2) < 0.85;
        const jump = excited ? Math.abs(Math.sin(frame * 1.6 + ix * 1.7 + iy * 2.3)) * cell * 0.35 : 0;
        const dx = (fanRandom(ix, iy, 3) - 0.5) * cell * 0.18;
        const size = cell * (1.12 + fanRandom(ix, iy, 4) * 0.2);
        ctx.drawImage(fanSprite(ix, iy, cx, excited), x + dx - (size - cell) / 2, y - jump - (size - cell), size, size);
        // Arada bir dalgalanan takım bayrağı.
        if (fanRandom(ix, iy, 5) < 0.025) drawFlag(x + cell * 0.8, y - jump, cell, cx, cheering ? frame : 0);
      }
    }

    // Çatıdaki projektörler.
    ctx.fillStyle = theme.light;
    for (let x = outerLeft + 40 * pitchScale; x < outerRight; x += 120 * pitchScale) {
      for (const y of [outerTop + 5 * pitchScale, outerBottom - 13 * pitchScale]) ctx.fillRect(x, y, 30 * pitchScale, 8 * pitchScale);
    }

    ctx.strokeStyle = "#d5ddd8";
    ctx.lineWidth = 6 * pitchScale;
    ctx.strokeRect(-10 * pitchScale, -10 * pitchScale, PITCH.w + 20 * pitchScale, PITCH.h + 20 * pitchScale);
  }

  function fanRandom(ix: number, iy: number, salt: number): number {
    const n = Math.sin(ix * 12.9898 + iy * 78.233 + salt * 37.719) * 43758.5453;
    return n - Math.floor(n);
  }

  // Merdivenler arasındaki bloklar sırayla iki stad rengini giyer.
  function teamColors(x: number): string[] {
    const { a, b } = STADIUMS[stadium];
    const block = Math.floor(x / (22 * pitchScale * 11));
    return Math.abs(block) % 2 === 0 ? [a, a, a, b] : [b, b, b, a];
  }

  function drawFlag(x: number, y: number, cell: number, cx: number, frame: number): void {
    const colors = teamColors(cx);
    const wave = (frame === 2 ? -1 : 1) * cell * 0.16;
    ctx.strokeStyle = "#cfd6da";
    ctx.lineWidth = cell * 0.07;
    ctx.beginPath();
    ctx.moveTo(x, y + cell * 0.6);
    ctx.lineTo(x, y - cell * 0.55);
    ctx.stroke();
    ctx.fillStyle = colors[0];
    ctx.beginPath();
    ctx.moveTo(x, y - cell * 0.55);
    ctx.quadraticCurveTo(x + cell * 0.4, y - cell * 0.55 + wave, x + cell * 0.85, y - cell * 0.5);
    ctx.lineTo(x + cell * 0.85, y - cell * 0.1);
    ctx.quadraticCurveTo(x + cell * 0.4, y - cell * 0.15 + wave, x, y - cell * 0.15);
    ctx.fill();
  }

  // Her görünüm bir kez çizilip saklanır; binlerce taraftar oyunu kasmasın.
  function fanSprite(ix: number, iy: number, x: number, armsUp: boolean): HTMLCanvasElement {
    const pick = (list: string[], salt: number) => list[Math.floor(fanRandom(ix, iy, salt) * list.length)];
    const plain = fanRandom(ix, iy, 6) < 0.12;
    const shirt = pick(plain ? ["#3b4046", "#8a8f94", "#55504a"] : teamColors(x), 7);
    const skin = pick(["#f1c7a0", "#e0a87e", "#c68a62", "#9a6544"], 8);
    const hair = pick(["#171310", "#171310", "#3a2417", "#6b4423", "#c9a15a", "#8d8d8d"], 9);
    // 0 kısa saç, 1 uzun saç, 2 şapka, 3 kel
    const style = Math.floor(fanRandom(ix, iy, 10) * 4);
    const scarf = !plain && fanRandom(ix, iy, 11) < 0.25 ? teamColors(x)[3] : "";
    const key = `${shirt}${skin}${hair}${style}${scarf}${armsUp}`;
    const cached = fanSprites.get(key);
    if (cached) return cached;
    const sprite = document.createElement("canvas");
    sprite.width = 48;
    sprite.height = 48;
    const g = sprite.getContext("2d")!;
    g.lineCap = "round";
    const oval = (color: string, cx: number, cy: number, rx: number, ry: number, from = 0, to = Math.PI * 2) => {
      g.fillStyle = color;
      g.beginPath();
      g.ellipse(cx, cy, rx, ry, 0, from, to);
      g.fill();
    };
    const line = (color: string, width: number, points: number[]) => {
      g.strokeStyle = color;
      g.lineWidth = width;
      g.beginPath();
      g.moveTo(points[0], points[1]);
      for (let i = 2; i < points.length; i += 2) g.lineTo(points[i], points[i + 1]);
      g.stroke();
    };
    if (style === 1) oval(hair, 24, 20, 10, 12);
    // Gövde: yuvarlak omuzlar ve bir yanda gölge.
    g.fillStyle = shirt;
    g.beginPath();
    g.moveTo(11, 48);
    g.quadraticCurveTo(10, 27, 24, 26);
    g.quadraticCurveTo(38, 27, 37, 48);
    g.fill();
    g.fillStyle = "rgba(0,0,0,0.22)";
    g.beginPath();
    g.moveTo(26, 27);
    g.quadraticCurveTo(38, 28, 37, 48);
    g.lineTo(29, 48);
    g.fill();
    // Kollar: sevinirken havada, otururken yanda.
    for (const side of [-1, 1]) {
      const arm = armsUp ? [24 + side * 10, 31, 24 + side * 17, 24, 24 + side * 15, 10] : [24 + side * 11, 32, 24 + side * 14, 40, 24 + side * 7, 45];
      line(shirt, 6, arm.slice(0, 4));
      line(skin, 4, arm.slice(2));
    }
    oval(skin, 24, 24, 3.5, 4);
    oval(skin, 24, 17, 8, 9);
    if (style === 0 || style === 1) oval(hair, 24, 14, 8.6, 7, Math.PI, Math.PI * 2);
    if (style === 2) {
      oval(teamColors(x)[0], 24, 13, 9, 7.5, Math.PI, Math.PI * 2);
      line(teamColors(x)[2], 2.5, [15, 13, 33, 13]);
    }
    oval("#241a14", 21, 17, 1.2, 1.5);
    oval("#241a14", 27, 17, 1.2, 1.5);
    if (armsUp) oval("#5a231d", 24, 22, 2.4, 2.2);
    else line("#8a4b3c", 1.2, [22, 22, 26, 22]);
    if (scarf) {
      if (armsUp) {
        line(scarf, 5, [9, 9, 39, 9]);
        line(shirt, 5, [18, 9, 22, 9]);
        line(shirt, 5, [28, 9, 32, 9]);
      } else {
        line(scarf, 4, [17, 27, 24, 30, 31, 27]);
        line(scarf, 4, [29, 29, 30, 40]);
      }
    }
    fanSprites.set(key, sprite);
    return sprite;
  }

  function drawPitch(): void {
    const stripeW = 140 * pitchScale;
    const viewBox = visibleRect();
    const stripeStart = Math.max(0, Math.floor(viewBox.left / stripeW) * stripeW);
    const stripeEnd = Math.min(PITCH.w, viewBox.right + stripeW);
    for (let x = stripeStart; x < stripeEnd; x += stripeW) {
      ctx.fillStyle = x / stripeW % 2 === 0 ? "#218242" : "#1c7538";
      ctx.fillRect(x, 0, stripeW, PITCH.h);
      const checker = STADIUMS[stadium].checker;
      ctx.fillStyle = checker ? "rgba(255,255,255,0.09)" : "rgba(255,255,255,0.035)";
      const first = checker && (x / stripeW) % 2 !== 0 ? stripeW : 0;
      for (let y = first; y < PITCH.h; y += stripeW * 2) ctx.fillRect(x, y, stripeW, Math.min(stripeW, PITCH.h - y));
    }
    ctx.strokeStyle = "rgba(244,247,242,0.9)";
    ctx.lineWidth = 4 * pitchScale;
    ctx.strokeRect(PITCH.margin, PITCH.margin, PITCH.w - PITCH.margin * 2, PITCH.h - PITCH.margin * 2);
    ctx.beginPath();
    ctx.moveTo(PITCH.w / 2, PITCH.margin);
    ctx.lineTo(PITCH.w / 2, PITCH.h - PITCH.margin);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(PITCH.w / 2, PITCH.h / 2, 148 * pitchScale, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "rgba(244,247,242,0.9)";
    ctx.beginPath();
    ctx.arc(PITCH.w / 2, PITCH.h / 2, 5 * pitchScale, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeRect(PITCH.margin, (PITCH.h - 336 * pitchScale) / 2, 236 * pitchScale, 336 * pitchScale);
    ctx.strokeRect(PITCH.w - PITCH.margin - 236 * pitchScale, (PITCH.h - 336 * pitchScale) / 2, 236 * pitchScale, 336 * pitchScale);
    drawGoalFloor(true);
    drawGoalFloor(false);
  }

  function drawGoalFloor(left: boolean): void {
    const x = left ? PITCH.margin - PITCH.goalD : PITCH.w - PITCH.margin;
    const y = (PITCH.h - PITCH.goalW) / 2;
    ctx.fillStyle = "rgba(4, 14, 8, 0.38)";
    ctx.fillRect(x, y, PITCH.goalD, PITCH.goalW);
  }

  // 2.5D: z yüksekliği ekranda yukarı kayar ve kameraya göre hafifçe büyür.
  function project(box: ReturnType<typeof visibleRect>, x: number, y: number, z: number): Vec {
    const cx = (box.left + box.right) / 2;
    const cy = (box.top + box.bottom) / 2;
    const k = 1 + z / (900 * pitchScale);
    return { x: cx + (x - cx) * k, y: cy + (y - cy) * k - z * 0.75 };
  }

  function strokeGrid(grid: Vec[][]): void {
    ctx.beginPath();
    for (const line of grid) {
      line.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    }
    for (let i = 0; i < grid[0].length; i += 1) {
      grid.forEach((line, j) => (j === 0 ? ctx.moveTo(line[i].x, line[i].y) : ctx.lineTo(line[i].x, line[i].y)));
    }
    ctx.stroke();
  }

  function fillFace(grid: Vec[][], color: string): void {
    const first = grid[0];
    const last = grid[grid.length - 1];
    ctx.beginPath();
    for (const p of first) ctx.lineTo(p.x, p.y);
    for (const line of grid) ctx.lineTo(line[line.length - 1].x, line[line.length - 1].y);
    for (let i = last.length - 1; i >= 0; i -= 1) ctx.lineTo(last[i].x, last[i].y);
    for (let j = grid.length - 1; j >= 0; j -= 1) ctx.lineTo(grid[j][0].x, grid[j][0].y);
    ctx.fillStyle = color;
    ctx.fill();
    strokeGrid(grid);
  }

  function drawGoal(left: boolean): void {
    const net = left ? leftNet : rightNet;
    const mouthX = left ? PITCH.margin : PITCH.w - PITCH.margin;
    const top = (PITCH.h - PITCH.goalW) / 2;
    const bot = top + PITCH.goalW;
    const front = 135 * pitchScale;
    const back = 88 * pitchScale;
    const levels = 5;
    const seen = visibleRect();
    const reachX = PITCH.goalD + 90 * pitchScale;
    if (mouthX < seen.left - reachX || mouthX > seen.right + reachX) return;
    const heightAt = (col: number) => front + (back - front) * (col / NET_COLS);
    const nodeAt = (row: number, col: number) => net[row * (NET_COLS + 1) + col];

    // Filenin fiziği yerdeki düğümlerden gelir; yükseklikte ortası en çok şişer.
    const point = (row: number, col: number, level: number): Vec => {
      const node = nodeAt(row, col);
      const t = level / levels;
      const bulge = (0.5 + Math.sin(Math.PI * t) * 1.3) * (col / NET_COLS);
      const dx = (node.x - node.restX) * bulge;
      const dy = (node.y - node.restY) * bulge;
      const sag = Math.sin(Math.PI * (col / NET_COLS)) * 8 * pitchScale * t;
      return project(seen, node.restX + dx, node.restY + dy, heightAt(col) * t - sag);
    };

    const backFace: Vec[][] = [];
    for (let row = 0; row <= NET_ROWS; row += 1) {
      backFace.push(Array.from({ length: levels + 1 }, (_, level) => point(row, NET_COLS, level)));
    }
    const side = (row: number): Vec[][] => Array.from({ length: NET_COLS + 1 }, (_, col) =>
      Array.from({ length: levels + 1 }, (_, level) => point(row, col, level)));
    const roof: Vec[][] = [];
    for (let row = 0; row <= NET_ROWS; row += 1) {
      roof.push(Array.from({ length: NET_COLS + 1 }, (_, col) => point(row, col, levels)));
    }

    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(1.3 * pitchScale, 0.8 / view.scale);
    ctx.strokeStyle = "rgba(244,247,242,0.72)";
    fillFace(backFace, "rgba(8,18,14,0.55)");
    fillFace(side(0), "rgba(8,18,14,0.38)");
    fillFace(side(NET_ROWS), "rgba(8,18,14,0.34)");
    ctx.strokeStyle = "rgba(244,247,242,0.55)";
    fillFace(roof, "rgba(8,18,14,0.22)");

    const line = (points: Vec[], width: number, color: string) => {
      ctx.beginPath();
      for (const p of points) ctx.lineTo(p.x, p.y);
      ctx.lineWidth = width * pitchScale;
      ctx.strokeStyle = color;
      ctx.stroke();
    };
    const backTop = roof.map((r) => r[NET_COLS]);
    line(backTop, 4, "#aeb8b2");
    for (const y of [top, bot]) {
      const row = y === top ? 0 : NET_ROWS;
      const backX = nodeAt(row, NET_COLS).restX;
      line([project(seen, backX, y, 0), project(seen, backX, y, back)], 4, "#aeb8b2");
      line([project(seen, mouthX, y, front), project(seen, backX, y, back)], 4, "#c9d1cc");
      line([project(seen, mouthX, y, 0), project(seen, backX, y, 0)], 4, "#c9d1cc");
    }
    const frame = [project(seen, mouthX, top, 0), project(seen, mouthX, top, front), project(seen, mouthX, bot, front), project(seen, mouthX, bot, 0)];
    line(frame, 12, "#8d9891");
    line(frame, 7, "#ffffff");
    ctx.lineCap = "butt";
    ctx.lineJoin = "miter";
  }

  function makeNet(left: boolean): NetNode[] {
    const nodes: NetNode[] = [];
    const goalTop = (PITCH.h - PITCH.goalW) / 2;
    for (let row = 0; row <= NET_ROWS; row += 1) {
      for (let col = 0; col <= NET_COLS; col += 1) {
        const depth = (PITCH.goalD * col) / NET_COLS;
        const x = left ? PITCH.margin - depth : PITCH.w - PITCH.margin + depth;
        const y = goalTop + (PITCH.goalW * row) / NET_ROWS;
        nodes.push({
          x,
          y,
          vx: 0,
          vy: 0,
          restX: x,
          restY: y,
          pinned: col === 0 || (col === NET_COLS && (row === 0 || row === NET_ROWS)),
        });
      }
    }
    return nodes;
  }

  function netSettled(net: NetNode[]): boolean {
    for (const node of net) {
      if (node.pinned) continue;
      if (Math.abs(node.x - node.restX) > 0.2 || Math.abs(node.y - node.restY) > 0.2) return false;
      if (Math.abs(node.vx) > 0.5 || Math.abs(node.vy) > 0.5) return false;
    }
    return true;
  }

  function stepNet(net: NetNode[], dt: number): void {
    if (netSettled(net)) {
      for (const node of net) {
        node.x = node.restX;
        node.y = node.restY;
        node.vx = 0;
        node.vy = 0;
      }
      return;
    }
    for (const node of net) {
      if (node.pinned) {
        node.x = node.restX;
        node.y = node.restY;
        node.vx = 0;
        node.vy = 0;
        continue;
      }
      node.vx += (node.restX - node.x) * 28 * dt;
      node.vy += (node.restY - node.y) * 28 * dt;
      node.vx *= Math.exp(-6 * dt);
      node.vy *= Math.exp(-6 * dt);
      node.x += node.vx * dt;
      node.y += node.vy * dt;
    }
    for (let row = 0; row <= NET_ROWS; row += 1) {
      for (let col = 0; col <= NET_COLS; col += 1) {
        const node = net[row * (NET_COLS + 1) + col];
        if (col < NET_COLS) pullPair(node, net[row * (NET_COLS + 1) + col + 1], dt);
        if (row < NET_ROWS) pullPair(node, net[(row + 1) * (NET_COLS + 1) + col], dt);
      }
    }
  }

  function pullPair(a: NetNode, b: NetNode, dt: number): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 0.0001;
    const rest = Math.hypot(b.restX - a.restX, b.restY - a.restY);
    const pull = (dist - rest) * 18 * dt;
    const nx = dx / dist;
    const ny = dy / dist;
    if (!a.pinned) {
      a.x += nx * pull;
      a.y += ny * pull;
    }
    if (!b.pinned) {
      b.x -= nx * pull;
      b.y -= ny * pull;
    }
  }

  // Topun çarptığı ağ (arka ya da yan) dışarı doğru savrulur.
  function netImpact(power: number): void {
    playNetSound(power);
    const left = ball.x < PITCH.w / 2;
    const out = left ? -1 : 1;
    const dy = ball.y - PITCH.h / 2;
    const side = Math.abs(dy) > PITCH.goalW / 2 - ball.r * 1.2 ? Math.sign(dy) : 0;
    for (const node of left ? leftNet : rightNet) {
      if (node.pinned) continue;
      const distance = Math.hypot(node.restX - ball.x, node.restY - ball.y);
      const push = 520 * pitchScale * power * Math.max(0, 1 - distance / (PITCH.goalW * 0.55));
      if (side) node.vy += side * push;
      else node.vx += out * push;
    }
  }

  function hitNets(): void {
    hitNet(leftNet, true);
    hitNet(rightNet, false);
  }

  function hitNet(net: NetNode[], left: boolean): void {
    const goalTop = (PITCH.h - PITCH.goalW) / 2;
    const goalBot = goalTop + PITCH.goalW;
    const inGoal = ball.y > goalTop - ball.r && ball.y < goalBot + ball.r &&
      (left ? ball.x < PITCH.margin + ball.r : ball.x > PITCH.w - PITCH.margin - ball.r);
    if (!inGoal) return;
    for (const node of net) {
      if (node.pinned) continue;
      const dx = node.x - ball.x;
      const dy = node.y - ball.y;
      const dist = Math.hypot(dx, dy) || 0.0001;
      const reach = ball.r + 16;
      if (dist >= reach) continue;
      const nx = dx / dist;
      const ny = dy / dist;
      const push = (reach - dist) * 0.85;
      node.x += nx * push;
      node.y += ny * push;
      node.vx += ball.vx * 0.08 + nx * 40;
      node.vy += ball.vy * 0.08 + ny * 18;
    }
  }

  function drawActor(actor: Actor): void {
    const { x, y, r, facing } = actor;
    const stretch = actor.jump > 0 ? 1.18 : 1;
    const nx = Math.cos(facing);
    const ny = Math.sin(facing);
    ctx.beginPath();
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.ellipse(x + r * 0.15, y + r * 0.7, r, r * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();
    const shine = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r * 1.15);
    shine.addColorStop(0, actor.trim);
    shine.addColorStop(0.45, actor.color);
    shine.addColorStop(1, "#101820");
    ctx.beginPath();
    ctx.fillStyle = shine;
    ctx.ellipse(x, y, r * stretch, r / stretch, facing, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = actor === me() ? "#f0c14b" : actor.trim;
    ctx.stroke();
    ctx.beginPath();
    ctx.fillStyle = "#e0ac7e";
    ctx.arc(x + nx * r * 0.18, y + ny * r * 0.18, r * 0.44, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.fillStyle = "#3a2417";
    ctx.arc(x + nx * r * 0.18, y + ny * r * 0.18, r * 0.44, facing + Math.PI * 0.45, facing + Math.PI * 1.55);
    ctx.fill();
    ctx.beginPath();
    ctx.fillStyle = actor.trim;
    ctx.moveTo(x + nx * (r + 12), y + ny * (r + 12));
    ctx.lineTo(x + nx * r - ny * 7, y + ny * r + nx * 7);
    ctx.lineTo(x + nx * r + ny * 7, y + ny * r - nx * 7);
    ctx.fill();
    if (actor.label) {
      ctx.font = `700 ${Math.max(26 * pitchScale, 11 / view.scale)}px Trebuchet MS, sans-serif`;
      ctx.textAlign = "center";
      ctx.lineWidth = 5;
      ctx.strokeStyle = "rgba(0,0,0,0.55)";
      ctx.strokeText(actor.label, x, y - r - 12 * pitchScale);
      ctx.fillStyle = "#f4f7f2";
      ctx.fillText(actor.label, x, y - r - 12 * pitchScale);
    }
  }

  function drawBall(): void {
    const { x, y, r } = ball;
    ctx.beginPath();
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.ellipse(x + r * 0.2, y + r * 0.7, r, r * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    const shine = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    shine.addColorStop(0, "#ffffff");
    shine.addColorStop(1, "#b9bfc4");
    ctx.beginPath();
    ctx.fillStyle = shine;
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#1b1f1c";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    const spin = (x + y) / r;
    ctx.fillStyle = "#1b1f1c";
    ctx.beginPath();
    for (let i = 0; i < 5; i += 1) {
      const a = spin + (i * Math.PI * 2) / 5;
      ctx.lineTo(x + Math.cos(a) * r * 0.36, y + Math.sin(a) * r * 0.36);
    }
    ctx.fill();
    for (let i = 0; i < 5; i += 1) {
      const a = spin + (i * Math.PI * 2) / 5 + Math.PI / 5;
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * r * 0.76, y + Math.sin(a) * r * 0.76, r * 0.17, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawBanner(): void {
    if (bannerTimer <= 0 || !banner) return;
    const { dpr } = view;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = "700 36px Trebuchet MS, sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = "#f4f7f2";
    ctx.fillText(banner, canvas.width / dpr / 2, canvas.height / dpr / 2 - 64);
  }

  function resize(): void {
    sideways = window.innerHeight > window.innerWidth;
    app.classList.toggle("sideways", sideways);
    const width = sideways ? window.innerHeight : window.innerWidth;
    const height = sideways ? window.innerWidth : window.innerHeight;
    // Telefonda net görüntü için 2x; büyük ekranlarda piksel sayısı sınırlanır.
    const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.max(1, Math.sqrt(2_600_000 / (width * height))));
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const seen = 0.92 - (pitchScale - 1) * 0.37;
    // Telefon ekranında her şey minicik kalmasın diye kamera yaklaşır.
    const scale = height / (PITCH.h * (height < 500 ? Math.min(seen, 0.65) : seen));
    view = {
      dpr,
      scale,
      ox: 0,
      oy: 0,
      width,
      height,
    };
  }

  function refreshLive(): void {
    live.length = 0;
    for (const actor of actors) {
      if (actor.isKeeper && !keepersEnabled) continue;
      if (!actor.isKeeper && !isHuman(actor) && !botEnabled) continue;
      live.push(actor);
    }
  }

  function liveActors(): Actor[] {
    return live;
  }

  function syncBotControls(): void {
    botToggle.checked = botEnabled;
    botToggleEnd.checked = botEnabled;
    botToggleMenu.checked = botEnabled;
  }

  function syncKeeperControls(): void {
    keeperToggle.checked = keepersEnabled;
    keeperToggleEnd.checked = keepersEnabled;
    keeperToggleMenu.checked = keepersEnabled;
  }

  function setBotEnabled(enabled: boolean): void {
    botEnabled = enabled;
    syncBotControls();
    localStorage.setItem("saha-bot", enabled ? "1" : "0");
    refreshNames();
    refreshLive();
    if (online) link?.send({ t: "bots", enabled });
    if (!enabled) {
      for (const actor of [home, bot, ...homeMates, ...awayMates]) {
        if (isHuman(actor)) continue;
        actor.vx = 0;
        actor.vy = 0;
      }
      if (state === "play") {
        banner = "Botlar kalktı";
        bannerTimer = 0.45;
      }
    } else if (state === "play") {
      banner = "Botlar geldi";
      bannerTimer = 0.45;
    }
  }

  function setKeepersEnabled(enabled: boolean): void {
    keepersEnabled = enabled;
    syncKeeperControls();
    localStorage.setItem("saha-keepers", enabled ? "1" : "0");
    refreshLive();
    if (online) link?.send({ t: "keepers", enabled });
    if (!enabled) {
      keeper.vx = 0;
      keeper.vy = 0;
      homeKeeper.vx = 0;
      homeKeeper.vy = 0;
      if (state === "play") {
        banner = "Kaleciler kalktı";
        bannerTimer = 0.45;
      }
    }
  }

  function updateHud(): void {
    const score = `${homeScore} – ${awayScore}`;
    if (score !== shownScore) {
      shownScore = score;
      scoreEl.textContent = score;
    }
    const whole = Math.ceil(timeLeft);
    const clock = `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
    if (clock !== shownClock) {
      shownClock = clock;
      clockEl.textContent = clock;
    }
  }

  function showShot(value: number): void {
    if (value === shownShot) return;
    shownShot = value;
    shotMeter.style.width = `${value}%`;
  }

  function showSprint(value: number): void {
    if (value === shownSprint) return;
    shownSprint = value;
    sprintMeter.style.width = `${value}%`;
  }

  function bindStick(): void {
    const setFromEvent = (event: PointerEvent) => {
      const rect = stick.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = event.clientX - cx;
      let dy = event.clientY - cy;
      if (sideways) {
        const screenX = dx;
        dx = dy;
        dy = -screenX;
      }
      const max = rect.width * 0.36;
      const len = Math.hypot(dx, dy);
      if (len > max) {
        dx = (dx / len) * max;
        dy = (dy / len) * max;
      }
      stickVec.x = dx / max;
      stickVec.y = dy / max;
      stickKnob.style.transform = `translate(${dx}px, ${dy}px)`;
    };
    stick.addEventListener("pointerdown", (event) => {
      stickPointer = event.pointerId;
      stick.setPointerCapture(event.pointerId);
      setFromEvent(event);
    });
    stick.addEventListener("pointermove", (event) => {
      if (stickPointer !== event.pointerId) return;
      setFromEvent(event);
    });
    const end = (event: PointerEvent) => {
      if (stickPointer !== event.pointerId) return;
      stickPointer = null;
      stickVec.x = 0;
      stickVec.y = 0;
      stickKnob.style.transform = "translate(0px, 0px)";
    };
    stick.addEventListener("pointerup", end);
    stick.addEventListener("pointercancel", end);
  }
}

function makeActor(
  team: "home" | "away",
  isKeeper: boolean,
  label: string,
  color: string,
  trim: string,
): Actor {
  return {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    r: isKeeper ? 26 : 26,
    facing: team === "home" ? 0 : Math.PI,
    color,
    trim,
    label,
    kickCooldown: 0,
    jump: 0,
    isKeeper,
    team,
  };
}

function place(actor: Actor, x: number, y: number, facing: number): void {
  actor.x = x;
  actor.y = y;
  actor.vx = 0;
  actor.vy = 0;
  actor.facing = facing;
  actor.kickCooldown = 0;
  actor.jump = 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clampSize(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(1, Math.min(6, Math.round(value)));
}

function must<T extends HTMLElement = HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`Eksik öğe: ${selector}`);
  return el;
}
