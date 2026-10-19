export interface ControllerInput {
  x: number;
  y: number;
  throttle: number;
  roll: number;
  pitch: number;
  buttonMask: number;
  imu: boolean;
  receivedAt: number;
}

export interface SerialController {
  close: () => Promise<void>;
}

interface SerialPortLike extends EventTarget {
  readable: ReadableStream<Uint8Array> | null;
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
}

interface WebSerialLike {
  requestPort: () => Promise<SerialPortLike>;
}

declare global {
  interface Navigator {
    serial?: WebSerialLike;
  }
}

const clamp = (value: unknown, min: number, max: number, fallback = 0) => {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
};

export function supportsUsbSerial(): boolean {
  return typeof navigator !== "undefined" && "serial" in navigator;
}

function parseControllerLine(line: string): ControllerInput | null {
  try {
    const parsed = JSON.parse(line) as Record<string, unknown>;
    if (parsed.type !== undefined && parsed.type !== "skyforge") return null;

    return {
      x: clamp(parsed.x, -1, 1),
      y: clamp(parsed.y, -1, 1),
      throttle: clamp(parsed.throttle, 0, 1, 0.55),
      roll: clamp(parsed.roll, -1, 1),
      pitch: clamp(parsed.pitch, -1, 1),
      buttonMask: Math.round(clamp(parsed.buttonMask, 0, 31)),
      imu: parsed.imu === true,
      receivedAt: performance.now(),
    };
  } catch {
    return null;
  }
}

export async function connectUsbController(
  onInput: (input: ControllerInput) => void,
  onDisconnect: () => void,
): Promise<SerialController> {
  if (!supportsUsbSerial() || !navigator.serial) {
    throw new Error("USB serial is unavailable in this browser. Use Chrome or Edge over HTTPS, or continue with keyboard and mouse.");
  }

  const port = await navigator.serial.requestPort();
  await port.open({ baudRate: 115200 });

  let closed = false;
  let lineBuffer = "";
  const decoder = new TextDecoder();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let readTask: Promise<void>;
  let disconnectNotified = false;
  const handleDisconnect = () => {
    if (!closed && !disconnectNotified) {
      disconnectNotified = true;
      onDisconnect();
    }
  };
  port.addEventListener("disconnect", handleDisconnect);

  const read = async () => {
    try {
      if (!port.readable) throw new Error("The controller serial stream is unavailable.");
      reader = port.readable.getReader();
      while (!closed) {
        const { value, done } = await reader.read();
        if (done) break;
        lineBuffer += decoder.decode(value, { stream: true });
        if (lineBuffer.length > 8192) lineBuffer = lineBuffer.slice(-4096);

        let newline = lineBuffer.indexOf("\n");
        while (newline !== -1) {
          const line = lineBuffer.slice(0, newline).trim();
          lineBuffer = lineBuffer.slice(newline + 1);
          const input = parseControllerLine(line);
          if (input) onInput(input);
          newline = lineBuffer.indexOf("\n");
        }
      }
    } catch (error) {
      if (!closed && !(error instanceof DOMException && error.name === "AbortError")) {
        console.warn("SkyForge controller serial stream stopped", error);
      }
    } finally {
      if (!closed) handleDisconnect();
      reader?.releaseLock();
    }
  };

  readTask = read();

  return {
    close: async () => {
      if (closed) return;
      closed = true;
      port.removeEventListener("disconnect", handleDisconnect);
      try {
        await reader?.cancel();
      } catch {
        // A removed USB device may already have closed its reader.
      }
      await readTask;
      try {
        await port.close();
      } catch {
        // The browser closes the port when its cable is removed.
      }
    },
  };
}
