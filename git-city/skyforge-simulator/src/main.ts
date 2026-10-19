import { connectUsbController, supportsUsbSerial, type ControllerInput, type SerialController } from "./controller";
import type { FlightGame, ControlMode, FlightReadout, FlightResult } from "./game";
import "./style.css";

const element = <T extends HTMLElement>(id: string) => {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing required page element: #${id}`);
  return found as T;
};

const welcomePanel = element<HTMLElement>("welcome-panel");
const flightHud = element<HTMLElement>("flight-hud");
const resultsPanel = element<HTMLElement>("results-panel");
const pausePanel = element<HTMLElement>("pause-panel");
const controlGuide = element<HTMLElement>("control-guide");
const message = element<HTMLElement>("connection-message");
const pill = element<HTMLElement>("connection-pill");
const pillLabel = element<HTMLElement>("connection-label");
const connectButton = element<HTMLButtonElement>("connect-button");
const keyboardButton = element<HTMLButtonElement>("keyboard-button");
const serialCompatibility = element<HTMLElement>("serial-compatibility");
const toast = element<HTMLElement>("toast");
const altitudeValue = element<HTMLElement>("altitude-value");
const speedValue = element<HTMLElement>("speed-value");
const headingValue = element<HTMLElement>("heading-value");
const modeLabel = element<HTMLElement>("run-status-label");
const controlHint = element<HTMLElement>("control-hint");
const scoreValue = element<HTMLElement>("score-value");
const comboValue = element<HTMLElement>("combo-value");
const collectedValue = element<HTMLElement>("collected-value");
const timeValue = element<HTMLElement>("time-value");
const bestValue = element<HTMLElement>("best-value");
const bestLabel = element<HTMLElement>("best-label");
const bestDivider = element<HTMLElement>("best-divider");
const collectionFloat = element<HTMLElement>("collection-float");
const resultsScore = element<HTMLElement>("results-score");
const resultsCollected = element<HTMLElement>("results-collected");
const resultsCombo = element<HTMLElement>("results-combo");
const resultsBonus = element<HTMLElement>("results-bonus");
const newBestBadge = element<HTMLElement>("new-best-badge");
const world = element<HTMLElement>("world");

const BEST_SCORE_KEY = "skyforge_fly_pb";
let storedBest = 0;
try {
  storedBest = Number(localStorage.getItem(BEST_SCORE_KEY));
} catch {
  // Storage may be disabled by the browser; the current run still works.
}
let bestScore = Number.isFinite(storedBest) && storedBest > 0 ? storedBest : 0;
let game: FlightGame | null = null;
let controller: SerialController | null = null;
let controllerSeen = false;
let latestControllerInput: ControllerInput | null = null;
let activeMode: ControlMode = "keyboard";
let startingFlight = false;
let closeInProgress = false;
let toastTimer = 0;
let collectionTimer = 0;
bestValue.textContent = String(bestScore);
bestLabel.hidden = bestScore === 0;
bestDivider.hidden = bestScore === 0;

function setMessage(text: string, isError = false) {
  message.textContent = text;
  message.classList.toggle("is-error", isError);
  message.classList.toggle("is-visible", Boolean(text));
}

function setConnectionStatus(connected: boolean, imu = false) {
  pill.classList.toggle("is-connected", connected);
  pillLabel.textContent = connected ? (imu ? "ESP32 · MPU6050 ONLINE" : "ESP32 CONTROLLER ONLINE") : "CONTROLLER NOT CONNECTED";
}

function showToast(text: string) {
  toast.textContent = text;
  toast.classList.add("is-visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), 2800);
}

function formatTime(seconds: number) {
  const remaining = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;
}

function renderReadout(readout: FlightReadout) {
  altitudeValue.textContent = String(Math.round(readout.altitude)).padStart(3, "0");
  speedValue.textContent = String(Math.round(readout.speed)).padStart(3, "0");
  headingValue.textContent = String(Math.round(readout.heading)).padStart(3, "0");
  scoreValue.textContent = String(readout.score);
  collectedValue.textContent = String(readout.collected);
  timeValue.textContent = formatTime(readout.timeRemaining);
  timeValue.classList.toggle("is-critical", readout.timeRemaining <= 10);
  const combo = readout.timeRemaining > 0 ? readout.combo : 1;
  comboValue.hidden = combo < 1.5;
  comboValue.textContent = `×${combo}`;
  bestValue.textContent = String(bestScore);
  bestLabel.hidden = bestScore === 0;
  bestDivider.hidden = bestScore === 0;
}

function showWelcome(text = "", isError = false) {
  game?.setActive(false);
  game?.pause(false);
  welcomePanel.hidden = false;
  flightHud.hidden = true;
  resultsPanel.hidden = true;
  pausePanel.hidden = true;
  controlGuide.hidden = true;
  setMessage(text, isError);
}

function showCollection(earned: number, multiplier: number) {
  collectionFloat.textContent = `+${earned} PX${multiplier > 1 ? `  ·  ×${multiplier} COMBO` : ""}`;
  collectionFloat.classList.add("is-visible");
  window.clearTimeout(collectionTimer);
  collectionTimer = window.setTimeout(() => collectionFloat.classList.remove("is-visible"), 800);
}

function finishRun(result: FlightResult) {
  const isNewBest = result.score > bestScore;
  if (isNewBest) {
    bestScore = result.score;
    try {
      localStorage.setItem(BEST_SCORE_KEY, String(bestScore));
    } catch {
      // The run remains playable when local storage is disabled.
    }
  }
  bestValue.textContent = String(bestScore);
  bestLabel.hidden = bestScore === 0;
  bestDivider.hidden = bestScore === 0;
  resultsScore.textContent = String(result.score);
  resultsCollected.textContent = `${result.collected}/40`;
  resultsCombo.textContent = `${result.bestCombo}×`;
  resultsBonus.textContent = `+${result.bonus}`;
  newBestBadge.hidden = !isNewBest;
  pausePanel.hidden = true;
  resultsPanel.hidden = false;
  timeValue.textContent = "0:00";
  showToast("Run complete · your score is saved on this device");
}

async function startFlight(mode: ControlMode): Promise<boolean> {
  if (startingFlight) return false;
  startingFlight = true;
  connectButton.disabled = true;
  keyboardButton.disabled = true;
  setMessage("Preparing your city…");

  try {
    if (!game) {
      const { FlightGame } = await import("./game");
      game = new FlightGame(
        world,
        renderReadout,
        (paused) => {
          pausePanel.hidden = !paused;
          element<HTMLButtonElement>("pause-button").classList.toggle("is-active", paused);
        },
        finishRun,
        showCollection,
      );
      if (latestControllerInput) game.setControllerInput(latestControllerInput);
    }

    activeMode = mode;
    game.setMode(mode);
    game.startRun();
    welcomePanel.hidden = true;
    flightHud.hidden = false;
    resultsPanel.hidden = true;
    pausePanel.hidden = true;
    controlGuide.hidden = false;
    setMessage("");

    if (mode === "controller") {
      modeLabel.textContent = "USB CONTROLLER";
      controlHint.innerHTML = "Stick: bank &amp; pitch&nbsp; · &nbsp;Dial: throttle&nbsp; · &nbsp;BTN 1: boost";
    } else {
      modeLabel.textContent = "KEYBOARD + MOUSE";
      controlHint.innerHTML = "W / S throttle&nbsp; · &nbsp;A / D bank&nbsp; · &nbsp;Arrows or mouse: pitch";
      game.captureMouse();
    }
    return true;
  } catch (error) {
    console.error("SkyForge flight renderer failed", error);
    world.classList.add("renderer-unavailable");
    setMessage("The 3D renderer could not start. Reload with WebGL enabled, or check your browser’s graphics settings.", true);
    showToast("3D graphics are unavailable");
    return false;
  } finally {
    startingFlight = false;
    connectButton.disabled = false;
    keyboardButton.disabled = false;
  }
}

function updateInput(input: ControllerInput) {
  controllerSeen = true;
  latestControllerInput = input;
  game?.setControllerInput(input);
  setConnectionStatus(true, input.imu);
}

async function closeController() {
  if (!controller || closeInProgress) return;
  closeInProgress = true;
  const active = controller;
  controller = null;
  try {
    await active.close();
  } finally {
    closeInProgress = false;
  }
}

async function handleDisconnect() {
  if (closeInProgress || !controller) return;
  controller = null;
  latestControllerInput = null;
  game?.setControllerInput(null);
  setConnectionStatus(false);
  showWelcome("Controller disconnected. Reconnect it or choose keyboard and mouse.", true);
  showToast("USB controller disconnected");
}

if (!supportsUsbSerial()) {
  serialCompatibility.textContent = "USB serial needs Chrome or Edge on a secure HTTPS connection.";
  connectButton.title = "Connect using Chrome or Edge over HTTPS";
  connectButton.classList.add("browser-limited");
}

connectButton.addEventListener("click", async () => {
  connectButton.disabled = true;
  connectButton.innerHTML = "<span>Waiting for USB device…</span><span aria-hidden=\"true\">⌁</span>";
  setMessage("Choose your ESP32 in the browser’s USB serial picker. If it does not appear, check that the cable supports data.");

  try {
    controller = await connectUsbController(updateInput, () => void handleDisconnect());
    setConnectionStatus(true, latestControllerInput?.imu ?? false);
    if (await startFlight("controller")) showToast("Controller connected · 115200 baud");
  } catch (error) {
    const text = error instanceof Error ? error.message : "Could not connect to the controller.";
    const cancelled = error instanceof DOMException && error.name === "NotFoundError";
    const help = cancelled
      ? "No controller was selected. Connect the ESP32 with a USB data cable, or start with keyboard and mouse."
      : `${text} You can still play with keyboard and mouse.`;
    setMessage(help, !cancelled);
  } finally {
    connectButton.disabled = false;
    connectButton.innerHTML = "<span>CONNECT ESP32</span><span aria-hidden=\"true\">↗</span>";
  }
});

keyboardButton.addEventListener("click", async () => {
  if (await startFlight("keyboard")) showToast("Keyboard and mouse controls ready");
});

element<HTMLButtonElement>("pause-button").addEventListener("click", () => game?.togglePause());
element<HTMLButtonElement>("help-button").addEventListener("click", () => {
  controlGuide.hidden = !controlGuide.hidden;
});
element<HTMLButtonElement>("resume-button").addEventListener("click", () => game?.pause(false));
element<HTMLButtonElement>("reset-button").addEventListener("click", () => {
  game?.reset();
  game?.pause(false);
  showToast("Back on the runway");
});
element<HTMLButtonElement>("exit-button").addEventListener("click", async () => {
  const hadController = Boolean(controller);
  showWelcome();
  setConnectionStatus(hadController, false);
  if (hadController) {
    await closeController();
    setConnectionStatus(false);
  }
});

element<HTMLButtonElement>("fly-again-button").addEventListener("click", async () => {
  await startFlight(activeMode);
});
element<HTMLButtonElement>("results-menu-button").addEventListener("click", () => showWelcome());
element<HTMLButtonElement>("results-exit-button").addEventListener("click", () => showWelcome());

element<HTMLButtonElement>("menu-button").addEventListener("click", () => {
  if (welcomePanel.hidden) {
    game?.togglePause();
    return;
  }
  setMessage("Choose your flight controls. The city is ready when you are.");
});

window.addEventListener("beforeunload", () => {
  void closeController();
  game?.dispose();
});

window.addEventListener("keydown", (event) => {
  if (event.code === "KeyF" && !event.repeat && welcomePanel.hidden) {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  }
});

window.addEventListener("blur", () => {
  if (welcomePanel.hidden) game?.pause(true);
});

window.addEventListener("focus", () => {
  if (controllerSeen && controller) showToast("Welcome back, pilot");
});

keyboardButton.addEventListener("pointerdown", () => keyboardButton.classList.add("is-pressed"));
keyboardButton.addEventListener("pointerup", () => keyboardButton.classList.remove("is-pressed"));
