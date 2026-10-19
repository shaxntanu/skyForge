# SkyForge Hardware — Iteration 2

Iteration 2 prepares the existing ESP32 DevKit V1 controller for the browser simulator. It keeps the proven component set and signal routing, adds explicit USB/serial and pinout notes to the schematic, adds connector IDs to the PCB silkscreen, and supplies matching firmware.

## Files

- `SkyForge-Iteration-2.kicad_sch` — KiCad 9 schematic with the controller interface notes.
- `SkyForge-Iteration-2.kicad_pcb` — KiCad 9 board with serial and connector silkscreen labels.
- `SkyForge-Iteration-2.kicad_pro`, `sym-lib-table`, and `fp-lib-table` — project settings plus repo-local ESP32 symbol and footprint libraries.
- `skyforge_controller/skyforge_controller.ino` — ESP32 Arduino firmware; no third-party Arduino libraries.

The electrical netlist is unchanged from the previous revision. The PCB stays four-layer: the routed board has 29 track segments on `In1.Cu` and 16 on `In2.Cu`, in addition to the outer-layer routing. Removing those inner layers would break the route and require a new placement and routing pass.

## Board contents

| Ref. | Part | Notes |
| --- | --- | --- |
| U1 | ESP32 DevKit V1 | Plugs into the two board socket rows; its USB connector provides USB-to-UART for the laptop. Confirm the module clone matches the board footprint. |
| J1 | GY-521 / MPU-6050 header | I²C on GPIO 21/22; the schematic supplies this header from 3.3 V. |
| J2 | 0.96-inch I²C SSD1306 OLED | Pin 1–4 are **GND, VCC (3.3 V), SCL, SDA**. This revision targets the common hobby breakout layout; the PCB silkscreen labels every pin. |
| J3 | PS2-style analog joystick | `JOY_X`, `JOY_Y`, 3.3 V, ground, and push switch. |
| RV1 | Throttle potentiometer | Wiper goes to GPIO 34 / ADC1. |
| SW1–SW4 | Push buttons | SW1 boost, SW2 re-center, SW3 brake, SW4 pause in the simulator. |
| D1, R1–R3 | RGB status LED and 220 Ω resistors | Green indicates an MPU-6050 was calibrated; red indicates stick-only operation. |

## Signal map

| Control | ESP32 GPIO | Firmware pin |
| --- | ---: | --- |
| Joystick X | 32 | ADC1 |
| Joystick Y | 33 | ADC1 |
| Throttle | 34 | ADC1, input-only |
| MPU-6050 SDA / SCL | 21 / 22 | I²C |
| BTN_1 / BTN_2 | 18 / 19 | Boost / brake |
| BTN_3 / BTN_4 | 13 / 14 | Re-center / pause |
| Joystick switch | 23 | Button bit 4 |
| RGB LED R / G / B | 25 / 26 / 27 | Status |

The joystick and throttle use ADC1 pins, so their readings remain available if the ESP32's Wi-Fi is enabled later. This simulator does not enable Wi-Fi.

## Build and connect

1. Flash `skyforge_controller/skyforge_controller.ino` using the Arduino IDE with the ESP32 Arduino core installed.
2. Leave the joystick centered and the MPU-6050 level while the controller starts. It samples the stick center and gyro bias before sending input.
3. Connect the ESP32 DevKit's USB port to the laptop with a data-capable cable.
4. Open the simulator in Chrome or Edge over HTTPS (or localhost), choose **Connect controller**, and select the ESP32's USB-to-UART port.

The serial link runs at **115200 baud**, sends one JSON line every 20 ms, and reports axes, throttle, button bits, and normalized MPU-6050 roll/pitch. The MPU-6050 has no magnetometer, so firmware does not report absolute yaw.

## Electrical checks before fabrication

- The GY-521 header's VCC pin is connected to the ESP32's 3.3 V rail. Use a breakout that explicitly accepts 3.3 V at VCC and has 3.3 V I²C pull-ups. GY-521 clones differ; do not connect a module that pulls SDA/SCL to 5 V.
- J2 is intentionally wired for a **GND / VCC / SCL / SDA** OLED header. Some SSD1306 boards use a different order, so compare the module's printed labels with the PCB silkscreen before plugging it in.
- The DevKit module itself is powered by its USB connector. Do not feed 5 V into the board's 3.3 V rail.
- D1 uses 0.80 mm drilled pads sized for the usual 0.5–0.6 mm leads on a 5 mm common-cathode RGB LED. Confirm the chosen LED's lead diameter and R/G/B/K pin order before ordering.
- Check the exact ESP32 DevKit V1 clone, switch footprint, potentiometer footprint, and connector orientation against the physical parts before ordering a board.
- Run KiCad ERC and PCB DRC, refill the copper zones, and review the Gerber files against the selected board house's four-layer rules before fabrication. These are source design files, not a fabrication sign-off.

## Iteration 2 validation

KiCad 10.0.7 ERC reports zero electrical errors. PCB DRC reports zero errors and zero unconnected items after refilling zones. The remaining library-version and datasheet-field warnings do not change the electrical connectivity; inspect the final Gerbers against the exact parts and board-house capabilities before ordering.
