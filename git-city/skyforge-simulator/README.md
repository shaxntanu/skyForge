# SkyForge Flight Simulator

A small, static Three.js flight game built for the SkyForge ESP32 controller. The city is generated locally in the browser; it does not request GitHub profiles, accounts, city data, or a backend service. Each 90-second flight has 40 pickups across three rarities, a three-second combo window, a time bonus, and a personal best saved locally on the device.

## Run locally

```bash
npm install
npm run dev
```

Open the local URL printed by Vite. For USB serial, use a Chromium browser such as Chrome or Edge. Localhost is treated as a secure context; deployed sites must use HTTPS.

## Deploy on Vercel

Import the SkyForge repository and set **Root Directory** to `git-city/skyforge-simulator`. Vercel detects Vite automatically. The build command is `npm run build`, the output directory is `dist`, and no environment variables or server services are needed.

## Controls

With the ESP32 controller, the joystick steers, the throttle potentiometer sets power, BTN_1 boosts, BTN_2 brakes, BTN_3 re-centers the plane, and BTN_4 pauses. The MPU-6050 adds tilt input when present.

Keyboard and mouse mode uses **W/S** for throttle, **A/D** or **←/→** to bank, **↑/↓** and mouse movement for pitch, **Shift** to boost, **Alt** to brake, **Space** to pause, and **R** to re-center. Click the flight view to capture the mouse; press Escape to release it.

## ESP32 serial protocol

The page opens the selected serial port at **115200 baud** and reads newline-delimited UTF-8 JSON. Iteration 2 firmware emits packets in this shape:

```json
{"type":"skyforge","version":1,"seq":24,"x":-0.1,"y":0.2,"throttle":0.7,"roll":0.0,"pitch":0.0,"buttonMask":0,"imu":true}
```

Axes are normalized to `-1..1`; throttle is `0..1`. `buttonMask` uses bits 0 through 4 for BTN_1, BTN_2, BTN_3, BTN_4, and the joystick switch. The MPU-6050 does not provide an absolute heading, so yaw is intentionally not transmitted.

## Attribution

This is a lightweight adaptation of the city flight experience in [Git City](https://github.com/srizzon/git-city), by Samuel Rizzon. Git City's source and [AGPL-3.0 license](../LICENSE) are retained in the repository. SkyForge's controller interface, procedural flight scene, and firmware are maintained in this repository.
