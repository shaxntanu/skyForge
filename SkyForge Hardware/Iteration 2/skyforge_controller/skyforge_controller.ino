#include <Arduino.h>
#include <Wire.h>

// SkyForge Iteration 2 USB flight-controller firmware.
// Built for the ESP32 DevKit V1 footprint used by the KiCad board.
// The browser reads one JSON telemetry packet per line at 115200 baud.

namespace Pins {
constexpr uint8_t joyX = 32;       // ADC1, JOY_X
constexpr uint8_t joyY = 33;       // ADC1, JOY_Y
constexpr uint8_t throttle = 34;   // ADC1 input-only, THROTTLE
constexpr uint8_t button1 = 18;    // BTN_1: boost
constexpr uint8_t button2 = 19;    // BTN_2: brake
constexpr uint8_t button3 = 13;    // BTN_3: re-center flight
constexpr uint8_t button4 = 14;    // BTN_4: pause / resume
constexpr uint8_t joystickSwitch = 23;
constexpr uint8_t rgbRed = 25;
constexpr uint8_t rgbGreen = 26;
constexpr uint8_t rgbBlue = 27;
constexpr int sda = 21;
constexpr int scl = 22;
}  // namespace Pins

namespace Mpu6050 {
constexpr uint8_t address = 0x68;  // AD0 low on the GY-521 header
constexpr uint8_t altAddress = 0x69;
constexpr uint8_t regPowerManagement1 = 0x6B;
constexpr uint8_t regConfig = 0x1A;
constexpr uint8_t regSampleRate = 0x19;
constexpr uint8_t regGyroConfig = 0x1B;
constexpr uint8_t regAccelConfig = 0x1C;
constexpr uint8_t regAccelXHigh = 0x3B;
}  // namespace Mpu6050

constexpr uint32_t serialBaud = 115200;
constexpr uint32_t packetPeriodMicros = 20000;  // 50 Hz
constexpr float radiansToDegrees = 57.2957795f;
constexpr float gyroScale = 131.0f;              // +/-250 degrees/second
constexpr float accelScale = 16384.0f;           // +/-2 g
constexpr float complementaryGyroWeight = 0.985f;
constexpr float stickDeadZone = 0.07f;
constexpr bool throttleReversed = false;

uint8_t imuAddress = Mpu6050::address;
bool imuReady = false;
float centerX = 2048.0f;
float centerY = 2048.0f;
float gyroBiasX = 0.0f;
float gyroBiasY = 0.0f;
float rollZero = 0.0f;
float pitchZero = 0.0f;
float rollEstimate = 0.0f;
float pitchEstimate = 0.0f;
float smoothedX = 0.0f;
float smoothedY = 0.0f;
float smoothedThrottle = 0.55f;
uint32_t previousSampleMicros = 0;
uint32_t nextPacketMicros = 0;
uint32_t sequenceNumber = 0;

struct ImuSample {
  float accelX;
  float accelY;
  float accelZ;
  float gyroX;
  float gyroY;
};

bool writeRegister(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(imuAddress);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

bool readImu(ImuSample& sample) {
  Wire.beginTransmission(imuAddress);
  Wire.write(Mpu6050::regAccelXHigh);
  if (Wire.endTransmission(false) != 0) return false;

  const uint8_t bytesToRead = 14;
  const uint8_t received = Wire.requestFrom(imuAddress, bytesToRead, true);
  if (received != bytesToRead) {
    while (Wire.available()) Wire.read();
    return false;
  }

  auto readSigned = []() -> int16_t {
    const uint16_t high = static_cast<uint8_t>(Wire.read());
    const uint16_t low = static_cast<uint8_t>(Wire.read());
    return static_cast<int16_t>((high << 8) | low);
  };

  const int16_t rawAccelX = readSigned();
  const int16_t rawAccelY = readSigned();
  const int16_t rawAccelZ = readSigned();
  (void)readSigned();  // Temperature
  const int16_t rawGyroX = readSigned();
  const int16_t rawGyroY = readSigned();
  (void)readSigned();  // Yaw is not used: the MPU-6050 has no magnetometer.

  sample.accelX = rawAccelX / accelScale;
  sample.accelY = rawAccelY / accelScale;
  sample.accelZ = rawAccelZ / accelScale;
  sample.gyroX = rawGyroX / gyroScale;
  sample.gyroY = rawGyroY / gyroScale;
  return true;
}

bool startMpu() {
  Wire.beginTransmission(Mpu6050::address);
  if (Wire.endTransmission() == 0) {
    imuAddress = Mpu6050::address;
  } else {
    Wire.beginTransmission(Mpu6050::altAddress);
    if (Wire.endTransmission() != 0) return false;
    imuAddress = Mpu6050::altAddress;
  }

  const bool woke = writeRegister(Mpu6050::regPowerManagement1, 0x00);
  delay(80);
  const bool configured = writeRegister(Mpu6050::regConfig, 0x03) &&
                          writeRegister(Mpu6050::regSampleRate, 0x04) &&
                          writeRegister(Mpu6050::regGyroConfig, 0x00) &&
                          writeRegister(Mpu6050::regAccelConfig, 0x00);
  return woke && configured;
}

float accelRollDegrees(const ImuSample& sample) {
  return atan2f(sample.accelY, sample.accelZ) * radiansToDegrees;
}

float accelPitchDegrees(const ImuSample& sample) {
  return atan2f(-sample.accelX, sqrtf(sample.accelY * sample.accelY + sample.accelZ * sample.accelZ)) * radiansToDegrees;
}

void calibrateImu() {
  constexpr uint16_t sampleCount = 160;
  double sumGyroX = 0.0;
  double sumGyroY = 0.0;
  double sumRoll = 0.0;
  double sumPitch = 0.0;
  uint16_t validSamples = 0;

  Serial.println("# Hold the controller still and level: calibrating MPU-6050");
  for (uint16_t i = 0; i < sampleCount; ++i) {
    ImuSample sample{};
    if (readImu(sample)) {
      sumGyroX += sample.gyroX;
      sumGyroY += sample.gyroY;
      sumRoll += accelRollDegrees(sample);
      sumPitch += accelPitchDegrees(sample);
      ++validSamples;
    }
    delay(5);
  }

  if (validSamples < sampleCount / 2) {
    imuReady = false;
    Serial.println("# MPU-6050 was detected but calibration reads failed; stick controls remain available");
    return;
  }

  const float divisor = static_cast<float>(validSamples);
  gyroBiasX = static_cast<float>(sumGyroX / divisor);
  gyroBiasY = static_cast<float>(sumGyroY / divisor);
  rollZero = static_cast<float>(sumRoll / divisor);
  pitchZero = static_cast<float>(sumPitch / divisor);
  rollEstimate = 0.0f;
  pitchEstimate = 0.0f;
  imuReady = true;
  Serial.println("# MPU-6050 calibrated");
}

float normalizeAxis(int raw, float center, bool invert) {
  float value = raw >= center
                    ? (raw - center) / max(1.0f, 4095.0f - center)
                    : (raw - center) / max(1.0f, center);
  if (invert) value = -value;
  const float magnitude = fabsf(value);
  if (magnitude <= stickDeadZone) return 0.0f;
  return copysignf((magnitude - stickDeadZone) / (1.0f - stickDeadZone), value);
}

void calibrateStickCenter() {
  constexpr uint8_t samples = 48;
  uint32_t sumX = 0;
  uint32_t sumY = 0;
  for (uint8_t i = 0; i < samples; ++i) {
    sumX += analogRead(Pins::joyX);
    sumY += analogRead(Pins::joyY);
    delay(4);
  }
  centerX = static_cast<float>(sumX) / samples;
  centerY = static_cast<float>(sumY) / samples;
}

uint8_t readButtons() {
  uint8_t mask = 0;
  if (digitalRead(Pins::button1) == LOW) mask |= 1 << 0;
  if (digitalRead(Pins::button2) == LOW) mask |= 1 << 1;
  if (digitalRead(Pins::button3) == LOW) mask |= 1 << 2;
  if (digitalRead(Pins::button4) == LOW) mask |= 1 << 3;
  if (digitalRead(Pins::joystickSwitch) == LOW) mask |= 1 << 4;
  return mask;
}

void updateStatusLed() {
  // The RGB LED uses a common-cathode footprint with one 220-ohm resistor per color.
  digitalWrite(Pins::rgbRed, imuReady ? LOW : HIGH);
  digitalWrite(Pins::rgbGreen, imuReady ? HIGH : LOW);
  digitalWrite(Pins::rgbBlue, HIGH);
}

void updateImu(float deltaSeconds) {
  if (!imuReady || deltaSeconds <= 0.0f || deltaSeconds > 0.15f) return;

  ImuSample sample{};
  if (!readImu(sample)) {
    imuReady = false;
    updateStatusLed();
    Serial.println("# MPU-6050 read lost; returning to stick-only control");
    return;
  }

  const float accelRoll = accelRollDegrees(sample) - rollZero;
  const float accelPitch = accelPitchDegrees(sample) - pitchZero;
  const float gyroRoll = sample.gyroX - gyroBiasX;
  const float gyroPitch = sample.gyroY - gyroBiasY;
  rollEstimate = complementaryGyroWeight * (rollEstimate + gyroRoll * deltaSeconds) +
                 (1.0f - complementaryGyroWeight) * accelRoll;
  pitchEstimate = complementaryGyroWeight * (pitchEstimate + gyroPitch * deltaSeconds) +
                  (1.0f - complementaryGyroWeight) * accelPitch;
}

void emitTelemetry() {
  constexpr float maxTiltDegrees = 45.0f;
  float x = normalizeAxis(analogRead(Pins::joyX), centerX, false);
  float y = normalizeAxis(analogRead(Pins::joyY), centerY, true);
  float throttle = analogRead(Pins::throttle) / 4095.0f;
  if (throttleReversed) throttle = 1.0f - throttle;

  smoothedX = 0.55f * smoothedX + 0.45f * x;
  smoothedY = 0.55f * smoothedY + 0.45f * y;
  smoothedThrottle = 0.72f * smoothedThrottle + 0.28f * throttle;

  const float roll = imuReady ? constrain(rollEstimate / maxTiltDegrees, -1.0f, 1.0f) : 0.0f;
  const float pitch = imuReady ? constrain(pitchEstimate / maxTiltDegrees, -1.0f, 1.0f) : 0.0f;
  const uint8_t buttons = readButtons();

  Serial.printf(
      "{\"type\":\"skyforge\",\"version\":1,\"seq\":%lu,\"x\":%.3f,\"y\":%.3f,\"throttle\":%.3f,\"roll\":%.3f,\"pitch\":%.3f,\"buttonMask\":%u,\"imu\":%s}\n",
      static_cast<unsigned long>(sequenceNumber++), smoothedX, smoothedY,
      constrain(smoothedThrottle, 0.0f, 1.0f), roll, pitch, buttons,
      imuReady ? "true" : "false");
}

void setup() {
  Serial.begin(serialBaud);
  Serial.setDebugOutput(false);
  analogReadResolution(12);

  pinMode(Pins::button1, INPUT_PULLUP);
  pinMode(Pins::button2, INPUT_PULLUP);
  pinMode(Pins::button3, INPUT_PULLUP);
  pinMode(Pins::button4, INPUT_PULLUP);
  pinMode(Pins::joystickSwitch, INPUT_PULLUP);
  pinMode(Pins::rgbRed, OUTPUT);
  pinMode(Pins::rgbGreen, OUTPUT);
  pinMode(Pins::rgbBlue, OUTPUT);

  calibrateStickCenter();
  Wire.begin(Pins::sda, Pins::scl, 100000);
  if (startMpu()) {
    imuReady = true;
    calibrateImu();
  } else {
    Serial.println("# MPU-6050 not found; analog joystick and throttle are still usable");
  }

  updateStatusLed();
  previousSampleMicros = micros();
  nextPacketMicros = micros();
}

void loop() {
  const uint32_t now = micros();
  const float deltaSeconds = (now - previousSampleMicros) / 1000000.0f;
  previousSampleMicros = now;
  updateImu(deltaSeconds);

  if (static_cast<int32_t>(now - nextPacketMicros) >= 0) {
    nextPacketMicros = now + packetPeriodMicros;
    emitTelemetry();
  }
}
