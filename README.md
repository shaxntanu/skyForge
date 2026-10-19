# SkyForge

SkyForge is an ESP32 flight controller and a small browser flight simulator. The controller uses a joystick, throttle potentiometer, buttons, and an optional MPU-6050; a USB cable connects the ESP32 to the laptop.

## Iteration 2 hardware

The KiCad revision, controller firmware, and assembly notes are in [`SkyForge Hardware/Iteration 2`](SkyForge%20Hardware/Iteration%202/README.md). Iteration 2 adds USB serial and sensor pinout notes to the schematic and clear connector labels to the PCB silkscreen. The existing 4-layer routing is retained because it uses the two inner copper layers.

Open `SkyForge-Iteration-2.kicad_sch` and `SkyForge-Iteration-2.kicad_pcb` with KiCad 9. Flash `skyforge_controller/skyforge_controller.ino` to an ESP32 DevKit V1. Keep the joystick centered and the controller level during startup so the firmware can calibrate its stick center and gyro bias.

## Flight simulator

The standalone Vite and Three.js app is in [`git-city/skyforge-simulator`](git-city/skyforge-simulator/README.md). It generates an open, dark pixel city locally, with no GitHub user lookup or backend dependency. Fly a 90-second run, collect 40 common, rare, and epic drops, chain combos, and beat the personal best saved on your device. On launch it asks to connect the ESP32 over USB; keyboard and mouse controls are available if the controller or browser serial support is unavailable.

Run it locally:

```bash
cd git-city/skyforge-simulator
npm install
npm run dev
```

To deploy on Vercel, import this repository and set the project root directory to `git-city/skyforge-simulator`. Vercel will use `npm run build` and the `dist` output directory. USB serial needs HTTPS in production and a browser that supports Web Serial, such as Chrome or Edge.

## Git City credit

The flight simulator is adapted from the city flight experience in [Git City](https://github.com/srizzon/git-city), created by Samuel Rizzon. The SkyForge simulator keeps its city empty and procedural, with no GitHub profile data. Git City's upstream source and [AGPL-3.0 license](git-city/LICENSE) are retained in this repository.
