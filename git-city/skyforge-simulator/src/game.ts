import * as THREE from "three";
import type { ControllerInput } from "./controller";

export type ControlMode = "controller" | "keyboard";

export interface FlightReadout {
  altitude: number;
  speed: number;
  heading: number;
}

type KeyMap = Record<string, boolean>;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const lerp = (from: number, to: number, amount: number) => from + (to - from) * amount;

function seededRandom(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let next = value;
    next = Math.imul(next ^ (next >>> 15), next | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

export class FlightGame {
  readonly canvas: HTMLCanvasElement;
  private readonly onReadout: (readout: FlightReadout) => void;
  private readonly onPause: (paused: boolean) => void;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(63, 1, 0.1, 8000);
  private readonly plane = new THREE.Group();
  private readonly propeller = new THREE.Group();
  private readonly keys: KeyMap = {};
  private lastFrameTime = performance.now();
  private readonly tmpPosition = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly cameraOffset = new THREE.Vector3(0, 9, -28);
  private readonly lookTarget = new THREE.Vector3();
  private controllerInput: ControllerInput | null = null;
  private mode: ControlMode = "keyboard";
  private active = false;
  private paused = false;
  private destroyed = false;
  private mouseX = 0;
  private mouseY = 0;
  private keyboardThrottle = 0.54;
  private bank = 0;
  private pitch = 0;
  private speed = 72;
  private verticalSpeed = 0;
  private heading = 0;
  private altitude = 92;
  private x = 0;
  private z = 0;
  private previousButtons = 0;
  private frame = 0;
  private readonly onKeyDown = (event: KeyboardEvent) => this.handleKey(event, true);
  private readonly onKeyUp = (event: KeyboardEvent) => this.handleKey(event, false);
  private readonly onMouseMove = (event: MouseEvent) => this.handleMouseMove(event);
  private readonly onPointerLock = () => {
    this.canvas.classList.toggle("pointer-locked", document.pointerLockElement === this.canvas);
  };
  private readonly onResize = () => this.resize();

  constructor(
    mount: HTMLElement,
    onReadout: (readout: FlightReadout) => void,
    onPause: (paused: boolean) => void,
  ) {
    this.onReadout = onReadout;
    this.onPause = onPause;
    this.canvas = document.createElement("canvas");
    this.canvas.className = "flight-canvas";
    this.canvas.setAttribute("aria-label", "Fly a plane over a low-poly city");
    mount.append(this.canvas);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: "high-performance",
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.22;
    this.renderer.setClearColor(0x98c6c5, 1);
    this.scene.background = new THREE.Color(0x98c6c5);
    this.scene.fog = new THREE.Fog(0x98c6c5, 850, 3800);
    this.camera.position.set(0, 110, -200);
    this.camera.lookAt(0, 80, 0);

    this.buildLighting();
    this.buildCity();
    this.buildSky();
    this.buildPlane();
    this.resize();
    this.attachEvents();
    this.renderer.setAnimationLoop(this.animate);
  }

  private buildLighting() {
    this.scene.add(new THREE.HemisphereLight(0xe0f4ec, 0x354348, 2.2));
    const sun = new THREE.DirectionalLight(0xffe2b4, 3.2);
    sun.position.set(-280, 460, -160);
    this.scene.add(sun);

    const coolFill = new THREE.DirectionalLight(0x83d9df, 1.2);
    coolFill.position.set(250, 140, 220);
    this.scene.add(coolFill);
  }

  private buildCity() {
    const citySize = 5040;
    const half = citySize / 2;
    const count = 56;
    const step = citySize / count;
    const random = seededRandom(0x534b5946);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(citySize + 400, citySize + 400),
      new THREE.MeshStandardMaterial({ color: 0x5d7773, roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.28;
    this.scene.add(ground);

    const streetLines = count;
    const streetGeo = new THREE.BoxGeometry(1, 1, citySize + 110);
    const streetMat = new THREE.MeshStandardMaterial({ color: 0x26383d, roughness: 0.96 });
    const eastWestRoads = new THREE.InstancedMesh(streetGeo, streetMat, streetLines);
    const northSouthRoads = new THREE.InstancedMesh(streetGeo, streetMat, streetLines);
    const roadMatrix = new THREE.Matrix4();
    const roadCenter = new THREE.Vector3();
    const roadScale = new THREE.Vector3();
    const noRotation = new THREE.Quaternion();
    for (let i = 0; i < count; i += 1) {
      const lane = (i - (count - 1) / 2) * step;
      const width = i % 8 === 0 ? 24 : 13;
      roadCenter.set(0, 0, lane);
      roadScale.set(citySize + 110, 0.05, width);
      roadMatrix.compose(roadCenter, noRotation, roadScale);
      eastWestRoads.setMatrixAt(i, roadMatrix);

      roadCenter.set(lane, 0, 0);
      roadScale.set(width, 0.05, citySize + 110);
      roadMatrix.compose(roadCenter, noRotation, roadScale);
      northSouthRoads.setMatrixAt(i, roadMatrix);
    }
    eastWestRoads.instanceMatrix.needsUpdate = true;
    northSouthRoads.instanceMatrix.needsUpdate = true;
    this.scene.add(eastWestRoads, northSouthRoads);

    const dashGeo = new THREE.BoxGeometry(0.65, 0.04, 10);
    const dashMat = new THREE.MeshBasicMaterial({ color: 0xcbbd95, transparent: true, opacity: 0.58 });
    const dashesPerRoad = 28;
    const dashCount = count * dashesPerRoad * 2;
    const dashes = new THREE.InstancedMesh(dashGeo, dashMat, dashCount);
    const dashPosition = new THREE.Vector3();
    const dashScale = new THREE.Vector3(1, 1, 1);
    let dashIndex = 0;
    for (let road = 0; road < count; road += 1) {
      const lane = (road - (count - 1) / 2) * step;
      for (let dash = 0; dash < dashesPerRoad; dash += 1) {
        const along = (dash - (dashesPerRoad - 1) / 2) * (citySize / dashesPerRoad);
        dashPosition.set(lane, 0.08, along);
        roadMatrix.compose(dashPosition, noRotation, dashScale);
        dashes.setMatrixAt(dashIndex++, roadMatrix);

        dashPosition.set(along, 0.08, lane);
        roadMatrix.compose(dashPosition, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2), dashScale);
        dashes.setMatrixAt(dashIndex++, roadMatrix);
      }
    }
    dashes.instanceMatrix.needsUpdate = true;
    this.scene.add(dashes);

    const buildingGeometry = new THREE.BoxGeometry(1, 1, 1);
    const buildingMaterial = new THREE.MeshStandardMaterial({
      roughness: 0.82,
      metalness: 0.04,
      vertexColors: false,
    });
    const buildings = new THREE.InstancedMesh(buildingGeometry, buildingMaterial, count * count);
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const buildingQuaternion = new THREE.Quaternion();
    const color = new THREE.Color();
    const palette = [0x879f9c, 0x778d92, 0x718c8c, 0x9aa39a, 0xb39a80, 0x647d82, 0x809291, 0xaeb3a5];
    const landmarks = [
      { x: 0, z: 0 },
      { x: 900, z: 630 },
      { x: -1080, z: -850 },
      { x: 1530, z: -1350 },
    ];
    let buildingIndex = 0;
    for (let ix = 0; ix < count; ix += 1) {
      for (let iz = 0; iz < count; iz += 1) {
        const bx = (ix - (count - 1) / 2) * step;
        const bz = (iz - (count - 1) / 2) * step;
        if (landmarks.some((landmark) => Math.abs(bx - landmark.x) < 150 && Math.abs(bz - landmark.z) < 150)) continue;

        const width = 20 + random() * 33;
        const depth = 20 + random() * 32;
        const height = 12 + Math.pow(random(), 1.75) * 82;
        position.set(bx + (random() - 0.5) * 13, height / 2, bz + (random() - 0.5) * 13);
        scale.set(width, height, depth);
        matrix.compose(position, buildingQuaternion, scale);
        buildings.setMatrixAt(buildingIndex, matrix);
        color.setHex(palette[Math.floor(random() * palette.length)]);
        buildings.setColorAt(buildingIndex, color);
        buildingIndex += 1;
      }
    }
    buildings.count = buildingIndex;
    buildings.instanceMatrix.needsUpdate = true;
    if (buildings.instanceColor) buildings.instanceColor.needsUpdate = true;
    buildings.computeBoundingSphere();
    this.scene.add(buildings);

    this.addLandmark(0, 0, 150, 0x3f6f70, 0xd3b579);
    this.addLandmark(900, 630, 194, 0x4f737b, 0x7ed5cf);
    this.addLandmark(-1080, -850, 166, 0x7d675e, 0xf0bf88);
    this.addLandmark(1530, -1350, 134, 0x5f7274, 0xa4cdbc);

    const perimeter = new THREE.Mesh(
      new THREE.BoxGeometry(citySize, 1.6, citySize),
      new THREE.MeshBasicMaterial({ color: 0x688a82 }),
    );
    perimeter.position.set(0, -1.1, 0);
    perimeter.scale.set(1, 1, 1);
    perimeter.visible = false;
    this.scene.add(perimeter);
    void half;
  }

  private addLandmark(x: number, z: number, height: number, bodyColor: number, lightColor: number) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(48, height, 44),
      new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.65, metalness: 0.1 }),
    );
    body.position.y = height / 2;
    group.add(body);

    const crown = new THREE.Mesh(
      new THREE.BoxGeometry(30, 7, 28),
      new THREE.MeshStandardMaterial({ color: lightColor, emissive: lightColor, emissiveIntensity: 0.24 }),
    );
    crown.position.y = height + 4;
    group.add(crown);

    const antenna = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 1.2, 35, 6),
      new THREE.MeshStandardMaterial({ color: 0xe8d9b2, emissive: 0x7c7657, emissiveIntensity: 0.2 }),
    );
    antenna.position.y = height + 24;
    group.add(antenna);

    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(2.2, 8, 6),
      new THREE.MeshBasicMaterial({ color: lightColor }),
    );
    beacon.position.y = height + 43;
    group.add(beacon);
    group.position.set(x, 0, z);
    this.scene.add(group);
  }

  private buildSky() {
    const sun = new THREE.Mesh(
      new THREE.SphereGeometry(46, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0xffdaa1, fog: false }),
    );
    sun.position.set(-900, 1250, 2100);
    this.scene.add(sun);

    const cloudGeometry = new THREE.SphereGeometry(1, 7, 5);
    const cloudMaterial = new THREE.MeshBasicMaterial({ color: 0xe1eeeb, transparent: true, opacity: 0.38, fog: false });
    const clouds = new THREE.InstancedMesh(cloudGeometry, cloudMaterial, 84);
    const random = seededRandom(0x434c4f55);
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    for (let i = 0; i < clouds.count; i += 1) {
      position.set((random() - 0.5) * 4500, 250 + random() * 300, (random() - 0.5) * 4500);
      scale.set(16 + random() * 28, 4 + random() * 8, 10 + random() * 24);
      matrix.compose(position, rotation, scale);
      clouds.setMatrixAt(i, matrix);
    }
    clouds.instanceMatrix.needsUpdate = true;
    this.scene.add(clouds);
  }

  private buildPlane() {
    const ivory = new THREE.MeshStandardMaterial({ color: 0xf1eee1, roughness: 0.55, metalness: 0.08 });
    const teal = new THREE.MeshStandardMaterial({ color: 0x31aaa6, roughness: 0.5, metalness: 0.1 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x253d43, roughness: 0.45, metalness: 0.08 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x8de0de, roughness: 0.2, metalness: 0.15, transparent: true, opacity: 0.84 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xf3be70, emissive: 0x805020, emissiveIntensity: 0.2 });

    const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(0.67, 0.75, 8.3, 10), ivory);
    fuselage.rotation.x = Math.PI / 2;
    this.plane.add(fuselage);

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.67, 1.9, 10), teal);
    nose.rotation.x = Math.PI / 2;
    nose.position.z = 5.05;
    this.plane.add(nose);

    const wing = new THREE.Mesh(new THREE.BoxGeometry(15, 0.24, 2.1), teal);
    wing.position.set(0, -0.08, -0.15);
    this.plane.add(wing);

    const wingStripe = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.26, 2.15), gold);
    wingStripe.position.set(0, 0.015, -0.15);
    this.plane.add(wingStripe);

    const tailWing = new THREE.Mesh(new THREE.BoxGeometry(5.3, 0.2, 1.05), ivory);
    tailWing.position.set(0, 0.15, -3.45);
    this.plane.add(tailWing);

    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.7, 1.7), teal);
    fin.position.set(0, 0.82, -3.28);
    this.plane.add(fin);

    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.8, 10, 8), glass);
    canopy.scale.set(0.88, 0.72, 1.52);
    canopy.position.set(0, 0.62, 1.3);
    this.plane.add(canopy);

    const engineStripe = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.06, 3.6), dark);
    engineStripe.position.set(0, 0.42, 0);
    this.plane.add(engineStripe);

    const gearMaterial = new THREE.MeshStandardMaterial({ color: 0x33454a, roughness: 0.8 });
    const gearBar = new THREE.Mesh(new THREE.BoxGeometry(0.17, 1.05, 0.17), gearMaterial);
    gearBar.position.set(0, -0.72, -0.7);
    this.plane.add(gearBar);
    for (const side of [-1, 1]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.37, 0.2, 10), dark);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(side * 1.02, -1.18, -0.7);
      this.plane.add(wheel);
    }

    this.propeller.position.z = 6.05;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.23, 3.7, 0.2), dark);
    const bladeCross = new THREE.Mesh(new THREE.BoxGeometry(3.7, 0.23, 0.2), dark);
    this.propeller.add(blade, bladeCross);
    this.plane.add(this.propeller);

    const pointLight = new THREE.PointLight(0x5fe1d7, 3.5, 26);
    pointLight.position.set(0, 0.4, -5.5);
    this.plane.add(pointLight);

    this.plane.position.set(0, this.altitude, 0);
    this.scene.add(this.plane);
  }

  private attachEvents() {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("mousemove", this.onMouseMove);
    window.addEventListener("resize", this.onResize);
    document.addEventListener("pointerlockchange", this.onPointerLock);
    this.canvas.addEventListener("click", this.requestMouseCapture);
    this.canvas.addEventListener("webglcontextlost", this.onContextLost);
  }

  private readonly requestMouseCapture = () => {
    if (this.active && this.mode === "keyboard" && document.pointerLockElement !== this.canvas) {
      try {
        void Promise.resolve(this.canvas.requestPointerLock?.()).catch(() => {
          // Mouse steering remains available without pointer lock.
          this.canvas.classList.remove("pointer-locked");
        });
      } catch {
        // Mouse steering remains available without pointer lock.
      }
    }
  };

  private readonly onContextLost = (event: Event) => {
    event.preventDefault();
    this.pause(true);
  };

  private handleKey(event: KeyboardEvent, down: boolean) {
    const code = event.code;
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(code)) event.preventDefault();
    this.keys[code] = down;
    if (down && !event.repeat) {
      if (code === "Space" || code === "Escape") this.pause(!this.paused);
      if (code === "KeyR") this.reset();
    }
  }

  private handleMouseMove(event: MouseEvent) {
    if (!this.active || this.mode !== "keyboard") return;
    if (document.pointerLockElement === this.canvas) {
      this.mouseX = clamp(this.mouseX + event.movementX * 0.0026, -1, 1);
      this.mouseY = clamp(this.mouseY + event.movementY * 0.0026, -1, 1);
    } else if (event.target === this.canvas) {
      const bounds = this.canvas.getBoundingClientRect();
      this.mouseX = clamp(((event.clientX - bounds.left) / bounds.width - 0.5) * 2, -1, 1);
      this.mouseY = clamp(((event.clientY - bounds.top) / bounds.height - 0.5) * 2, -1, 1);
    }
  }

  private resize() {
    if (this.destroyed) return;
    const width = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const height = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  setMode(mode: ControlMode) {
    this.mode = mode;
    this.keyboardThrottle = 0.54;
    this.mouseX = 0;
    this.mouseY = 0;
  }

  captureMouse() {
    this.requestMouseCapture();
  }

  setActive(active: boolean) {
    this.active = active;
    if (!active) {
      this.controllerInput = null;
      if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    }
  }

  setControllerInput(input: ControllerInput | null) {
    this.controllerInput = input;
  }

  pause(paused: boolean) {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused && document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.onPause(paused);
  }

  togglePause() {
    this.pause(!this.paused);
  }

  reset() {
    this.x = 0;
    this.z = 0;
    this.altitude = 92;
    this.heading = 0;
    this.speed = 72;
    this.verticalSpeed = 0;
    this.bank = 0;
    this.pitch = 0;
    this.keyboardThrottle = 0.54;
  }

  dispose() {
    this.destroyed = true;
    this.renderer.setAnimationLoop(null);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("mousemove", this.onMouseMove);
    window.removeEventListener("resize", this.onResize);
    document.removeEventListener("pointerlockchange", this.onPointerLock);
    this.canvas.removeEventListener("click", this.requestMouseCapture);
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.renderer.dispose();
  }

  private getControls(delta: number) {
    if (this.mode === "controller") {
      const input = this.controllerInput;
      if (!input || performance.now() - input.receivedAt > 500) {
        return { roll: 0, pitch: 0, throttle: this.speed / 135, boost: false, brake: false, mask: 0 };
      }
      const roll = clamp(input.x * 0.78 + (input.imu ? input.roll * 0.32 : 0), -1, 1);
      const pitch = clamp(input.y * 0.78 + (input.imu ? input.pitch * 0.32 : 0), -1, 1);
      return {
        roll,
        pitch,
        throttle: input.throttle,
        boost: (input.buttonMask & 1) !== 0,
        brake: (input.buttonMask & 2) !== 0,
        mask: input.buttonMask,
      };
    }

    if (this.keys.KeyW) this.keyboardThrottle = clamp(this.keyboardThrottle + delta * 0.32, 0, 1);
    if (this.keys.KeyS) this.keyboardThrottle = clamp(this.keyboardThrottle - delta * 0.32, 0, 1);
    const keyRoll = Number(Boolean(this.keys.KeyD || this.keys.ArrowRight)) - Number(Boolean(this.keys.KeyA || this.keys.ArrowLeft));
    const keyPitch = Number(Boolean(this.keys.ArrowUp)) - Number(Boolean(this.keys.ArrowDown));
    return {
      roll: clamp(keyRoll * 0.82 + this.mouseX * 0.65, -1, 1),
      pitch: clamp(keyPitch * 0.8 - this.mouseY * 0.55, -1, 1),
      throttle: this.keyboardThrottle,
      boost: Boolean(this.keys.ShiftLeft || this.keys.ShiftRight),
      brake: Boolean(this.keys.AltLeft || this.keys.AltRight),
      mask: 0,
    };
  }

  private readonly animate = () => {
    if (this.destroyed) return;
    const now = performance.now();
    const delta = Math.min((now - this.lastFrameTime) / 1000, 0.045);
    this.lastFrameTime = now;
    const controls = this.getControls(delta);
    const pressed = controls.mask & ~this.previousButtons;
    this.previousButtons = controls.mask;
    if (this.mode === "controller" && (pressed & 8) !== 0) this.togglePause();
    if (this.mode === "controller" && (pressed & 4) !== 0) this.reset();

    if (!this.paused && this.active) {
      const throttle = clamp(controls.throttle, 0, 1);
      const targetSpeed = 30 + throttle * 112;
      const speedMultiplier = controls.boost ? 1.25 : controls.brake ? 0.58 : 1;
      this.speed = lerp(this.speed, targetSpeed * speedMultiplier, Math.min(1, delta * 1.9));
      const targetBank = controls.roll * 0.66;
      const targetPitch = controls.pitch * 0.3;
      this.bank = lerp(this.bank, targetBank, Math.min(1, delta * 4.2));
      this.pitch = lerp(this.pitch, targetPitch, Math.min(1, delta * 3.8));
      this.heading += Math.tan(this.bank) * (this.speed * 0.0076) * delta;
      const targetVerticalSpeed = Math.sin(this.pitch) * this.speed * 0.72;
      this.verticalSpeed = lerp(this.verticalSpeed, targetVerticalSpeed, Math.min(1, delta * 2.5));
      this.altitude = clamp(this.altitude + this.verticalSpeed * delta, 22, 520);
      this.x += Math.sin(this.heading) * this.speed * delta;
      this.z += Math.cos(this.heading) * this.speed * delta;

      const cityEdge = 2520;
      if (this.x > cityEdge) this.x -= cityEdge * 2;
      if (this.x < -cityEdge) this.x += cityEdge * 2;
      if (this.z > cityEdge) this.z -= cityEdge * 2;
      if (this.z < -cityEdge) this.z += cityEdge * 2;
    }

    this.plane.position.set(this.x, this.altitude, this.z);
    this.plane.rotation.set(-this.pitch, this.heading, -this.bank);
    this.propeller.rotation.z += delta * (this.active && !this.paused ? 30 + this.speed * 0.22 : 0);

    this.tmpForward.set(Math.sin(this.heading), 0, Math.cos(this.heading));
    this.tmpPosition.copy(this.cameraOffset).applyEuler(this.plane.rotation).add(this.plane.position);
    this.camera.position.lerp(this.tmpPosition, Math.min(1, delta * 3.6));
    this.lookTarget.copy(this.plane.position).addScaledVector(this.tmpForward, 23);
    this.lookTarget.y += this.pitch * 8;
    this.camera.lookAt(this.lookTarget);

    this.renderer.render(this.scene, this.camera);
    this.frame += 1;
    if (this.frame % 8 === 0) {
      this.onReadout({
        altitude: this.altitude,
        speed: this.speed * 3.6,
        heading: ((THREE.MathUtils.radToDeg(this.heading) % 360) + 360) % 360,
      });
    }
  };
}
