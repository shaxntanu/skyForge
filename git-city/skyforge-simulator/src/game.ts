import * as THREE from "three";
import type { ControllerInput } from "./controller";

export type ControlMode = "controller" | "keyboard";

export interface FlightReadout {
  altitude: number;
  speed: number;
  heading: number;
  score: number;
  collected: number;
  combo: number;
  bestCombo: number;
  timeRemaining: number;
}

export interface FlightResult {
  score: number;
  bonus: number;
  collected: number;
  bestCombo: number;
}

type CollectibleTier = "common" | "rare" | "epic";

interface Collectible {
  x: number;
  y: number;
  z: number;
  points: number;
  radius: number;
  tier: CollectibleTier;
  meshIndex: number;
  collected: boolean;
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
  private readonly onComplete: (result: FlightResult) => void;
  private readonly onCollect: (earned: number, multiplier: number) => void;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(63, 1, 0.1, 8000);
  private readonly plane = new THREE.Group();
  private readonly propeller = new THREE.Group();
  private readonly propellerBlades = new THREE.Group();
  private readonly propellerDisc = new THREE.Mesh(
    new THREE.CircleGeometry(1.9, 16),
    new THREE.MeshBasicMaterial({
      color: 0x54737a,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  private readonly collectibleMeshes: Record<CollectibleTier, THREE.InstancedMesh | null> = {
    common: null,
    rare: null,
    epic: null,
  };
  private readonly collectibles: Collectible[] = [];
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
  private altitude = 220;
  private x = 0;
  private z = 0;
  private previousButtons = 0;
  private frame = 0;
  private elapsed = 0;
  private score = 0;
  private collectedCount = 0;
  private comboCount = 0;
  private comboElapsed = 0;
  private bestCombo = 1;
  private finalized = false;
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
    onComplete: (result: FlightResult) => void,
    onCollect: (earned: number, multiplier: number) => void,
  ) {
    this.onReadout = onReadout;
    this.onPause = onPause;
    this.onComplete = onComplete;
    this.onCollect = onCollect;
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
    this.renderer.toneMappingExposure = 1.38;
    this.renderer.setClearColor(0x10111a, 1);
    this.scene.background = new THREE.Color(0x10111a);
    this.scene.fog = new THREE.Fog(0x10111a, 950, 3900);
    this.camera.position.set(0, 110, -200);
    this.camera.lookAt(0, 80, 0);

    this.buildLighting();
    this.buildCity();
    this.buildSky();
    this.buildCollectibles();
    this.buildPlane();
    this.resize();
    this.attachEvents();
    this.renderer.setAnimationLoop(this.animate);
  }

  private buildLighting() {
    this.scene.add(new THREE.HemisphereLight(0xb0b9ff, 0x111019, 1.45));
    const moon = new THREE.DirectionalLight(0x9fa8ff, 1.8);
    moon.position.set(-320, 520, -220);
    this.scene.add(moon);
    const cityGlow = new THREE.DirectionalLight(0xffbc74, 0.52);
    cityGlow.position.set(260, 180, 300);
    this.scene.add(cityGlow);
  }

  private buildCity() {
    const citySize = 5040;
    const count = 56;
    const step = citySize / count;
    const random = seededRandom(0x534b5946);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(citySize + 400, citySize + 400),
      new THREE.MeshStandardMaterial({ color: 0x13151a, roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.28;
    this.scene.add(ground);

    const streetLines = count;
    const streetGeo = new THREE.BoxGeometry(1, 1, citySize + 110);
    const streetMat = new THREE.MeshStandardMaterial({ color: 0x24252c, roughness: 0.94, metalness: 0.08 });
    const eastWestRoads = new THREE.InstancedMesh(streetGeo, streetMat, streetLines);
    const northSouthRoads = new THREE.InstancedMesh(streetGeo, streetMat, streetLines);
    const roadMatrix = new THREE.Matrix4();
    const roadCenter = new THREE.Vector3();
    const roadScale = new THREE.Vector3();
    const noRotation = new THREE.Quaternion();
    for (let i = 0; i < count; i += 1) {
      const lane = (i - (count - 1) / 2) * step;
      const width = i % 8 === 0 ? 24 : 13;
      // The two road grids cross. Keep their faces on separate levels to avoid
      // coplanar depth fighting, which caused the thin flickering lines.
      roadCenter.set(0, -0.04, lane);
      roadScale.set(citySize + 110, 0.05, width);
      roadMatrix.compose(roadCenter, noRotation, roadScale);
      eastWestRoads.setMatrixAt(i, roadMatrix);

      roadCenter.set(lane, 0.04, 0);
      roadScale.set(width, 0.05, citySize + 110);
      roadMatrix.compose(roadCenter, noRotation, roadScale);
      northSouthRoads.setMatrixAt(i, roadMatrix);
    }
    eastWestRoads.instanceMatrix.needsUpdate = true;
    northSouthRoads.instanceMatrix.needsUpdate = true;
    this.scene.add(eastWestRoads, northSouthRoads);

    const buildingGeometry = new THREE.BoxGeometry(1, 1, 1);
    const buildingMaterial = new THREE.MeshStandardMaterial({
      roughness: 0.74,
      metalness: 0.12,
      vertexColors: true,
    });
    const buildings = new THREE.InstancedMesh(buildingGeometry, buildingMaterial, count * count);
    const rooftops = new THREE.InstancedMesh(buildingGeometry, buildingMaterial, count * count);
    const windowsMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const frontWindowGeometry = new THREE.BoxGeometry(2.5, 2.7, 0.45);
    const sideWindowGeometry = new THREE.BoxGeometry(0.45, 2.7, 2.5);
    const maxWindows = count * count * 28;
    const frontWindows = new THREE.InstancedMesh(frontWindowGeometry, windowsMaterial, maxWindows);
    const sideWindows = new THREE.InstancedMesh(sideWindowGeometry, windowsMaterial, maxWindows);
    const windowColors = [0xffd36f, 0xb8d9ff, 0x91e8c5, 0xffa56c, 0xb8a7ff];
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const buildingQuaternion = new THREE.Quaternion();
    const color = new THREE.Color();
    const palette = [0x29303b, 0x30303b, 0x26343a, 0x383340, 0x27303d, 0x34343d, 0x2d3940, 0x3a3434];
    const landmarks = [
      { x: 0, z: 0 },
      { x: 900, z: 630 },
      { x: -1080, z: -850 },
      { x: 1530, z: -1350 },
    ];
    let buildingIndex = 0;
    let rooftopIndex = 0;
    let frontWindowIndex = 0;
    let sideWindowIndex = 0;
    const windowQuaternion = new THREE.Quaternion();
    const windowColor = new THREE.Color();
    for (let ix = 0; ix < count; ix += 1) {
      for (let iz = 0; iz < count; iz += 1) {
        const bx = (ix - (count - 1) / 2) * step;
        const bz = (iz - (count - 1) / 2) * step;
        if (landmarks.some((landmark) => Math.abs(bx - landmark.x) < 150 && Math.abs(bz - landmark.z) < 150)) continue;

        const width = 23 + random() * 30;
        const depth = 23 + random() * 30;
        const height = 15 + Math.pow(random(), 1.65) * 145;
        const buildingX = bx + (random() - 0.5) * 11;
        const buildingZ = bz + (random() - 0.5) * 11;
        position.set(buildingX, height / 2, buildingZ);
        scale.set(width, height, depth);
        matrix.compose(position, buildingQuaternion, scale);
        buildings.setMatrixAt(buildingIndex, matrix);
        color.setHex(palette[Math.floor(random() * palette.length)]);
        buildings.setColorAt(buildingIndex, color);
        if (height > 70 && random() > 0.24) {
          position.set(buildingX, height + 3, buildingZ);
          scale.set(width * (0.52 + random() * 0.26), 6, depth * (0.52 + random() * 0.26));
          matrix.compose(position, buildingQuaternion, scale);
          rooftops.setMatrixAt(rooftopIndex, matrix);
          color.setHex(palette[Math.floor(random() * palette.length)]);
          rooftops.setColorAt(rooftopIndex++, color);
        }

        const floors = Math.floor(height / 12);
        const columnsX = Math.max(1, Math.floor(width / 9));
        const columnsZ = Math.max(1, Math.floor(depth / 9));
        const lightColor = windowColors[Math.floor(random() * windowColors.length)];
        windowColor.setHex(lightColor);
        for (let floor = 0; floor < floors; floor += 1) {
          const windowY = 6 + floor * 10;
          for (let column = 0; column < columnsX; column += 1) {
            const windowX = buildingX + (column - (columnsX - 1) / 2) * 8;
            if (random() > 0.42 && frontWindowIndex < maxWindows) {
              position.set(windowX, windowY, buildingZ + depth / 2 + 0.28);
              scale.set(1, 1, 1);
              matrix.compose(position, windowQuaternion, scale);
              frontWindows.setMatrixAt(frontWindowIndex, matrix);
              frontWindows.setColorAt(frontWindowIndex++, windowColor);
            }
            if (random() > 0.42 && frontWindowIndex < maxWindows) {
              position.set(windowX, windowY, buildingZ - depth / 2 - 0.28);
              matrix.compose(position, windowQuaternion, scale);
              frontWindows.setMatrixAt(frontWindowIndex, matrix);
              frontWindows.setColorAt(frontWindowIndex++, windowColor);
            }
          }
          for (let column = 0; column < columnsZ; column += 1) {
            const windowZ = buildingZ + (column - (columnsZ - 1) / 2) * 8;
            if (random() > 0.42 && sideWindowIndex < maxWindows) {
              position.set(buildingX + width / 2 + 0.28, windowY, windowZ);
              matrix.compose(position, windowQuaternion, scale);
              sideWindows.setMatrixAt(sideWindowIndex, matrix);
              sideWindows.setColorAt(sideWindowIndex++, windowColor);
            }
            if (random() > 0.42 && sideWindowIndex < maxWindows) {
              position.set(buildingX - width / 2 - 0.28, windowY, windowZ);
              matrix.compose(position, windowQuaternion, scale);
              sideWindows.setMatrixAt(sideWindowIndex, matrix);
              sideWindows.setColorAt(sideWindowIndex++, windowColor);
            }
          }
        }
        buildingIndex += 1;
      }
    }
    buildings.count = buildingIndex;
    rooftops.count = rooftopIndex;
    frontWindows.count = frontWindowIndex;
    sideWindows.count = sideWindowIndex;
    buildings.instanceMatrix.needsUpdate = true;
    rooftops.instanceMatrix.needsUpdate = true;
    frontWindows.instanceMatrix.needsUpdate = true;
    sideWindows.instanceMatrix.needsUpdate = true;
    if (buildings.instanceColor) buildings.instanceColor.needsUpdate = true;
    if (rooftops.instanceColor) rooftops.instanceColor.needsUpdate = true;
    if (frontWindows.instanceColor) frontWindows.instanceColor.needsUpdate = true;
    if (sideWindows.instanceColor) sideWindows.instanceColor.needsUpdate = true;
    buildings.computeBoundingSphere();
    rooftops.computeBoundingSphere();
    frontWindows.computeBoundingSphere();
    sideWindows.computeBoundingSphere();
    this.scene.add(buildings, rooftops, frontWindows, sideWindows);

    this.addLandmark(0, 0, 150, 0x252b39, 0xc8e64a);
    this.addLandmark(900, 630, 194, 0x29333d, 0x67dce5);
    this.addLandmark(-1080, -850, 166, 0x392f3a, 0xffa56c);
    this.addLandmark(1530, -1350, 134, 0x293138, 0xbd8cff);
  }

  private addLandmark(x: number, z: number, height: number, bodyColor: number, lightColor: number) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(48, height, 44),
      new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.74, metalness: 0.15 }),
    );
    body.position.y = height / 2;
    group.add(body);

    const crown = new THREE.Mesh(
      new THREE.BoxGeometry(30, 7, 28),
      new THREE.MeshStandardMaterial({ color: lightColor, emissive: lightColor, emissiveIntensity: 0.62 }),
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
    const moon = new THREE.Mesh(
      new THREE.SphereGeometry(38, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xd6d3ff, fog: false, toneMapped: false }),
    );
    moon.position.set(-1500, 1320, 2250);
    this.scene.add(moon);

    const starGeometry = new THREE.OctahedronGeometry(1.5, 0);
    const starMaterial = new THREE.MeshBasicMaterial({ color: 0xd4d7ff, fog: false, toneMapped: false });
    const stars = new THREE.InstancedMesh(starGeometry, starMaterial, 900);
    const random = seededRandom(0x53544152);
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    for (let i = 0; i < stars.count; i += 1) {
      position.set((random() - 0.5) * 7600, 520 + random() * 1700, (random() - 0.5) * 7600);
      scale.setScalar(0.7 + random() * 1.7);
      matrix.compose(position, rotation, scale);
      stars.setMatrixAt(i, matrix);
    }
    stars.instanceMatrix.needsUpdate = true;
    this.scene.add(stars);
  }

  private buildCollectibles() {
    const plan: Array<{ tier: CollectibleTier; points: number; count: number; radius: number; size: number }> = [
      { tier: "common", points: 1, count: 30, radius: 25, size: 8 },
      { tier: "rare", points: 5, count: 8, radius: 32, size: 12 },
      { tier: "epic", points: 25, count: 2, radius: 40, size: 17 },
    ];
    const tierColors: Record<CollectibleTier, number> = { common: 0xc8e64a, rare: 0x67dce5, epic: 0xffbf58 };
    const random = seededRandom(0x47454d53);
    const total = plan.reduce((sum, entry) => sum + entry.count, 0);
    for (const entry of plan) {
      // Instance matrices carry the per-tier size, so keep the shared geometry unit-sized.
      const geometry = new THREE.OctahedronGeometry(1, 0);
      const material = new THREE.MeshBasicMaterial({ color: tierColors[entry.tier], toneMapped: false });
      const mesh = new THREE.InstancedMesh(geometry, material, entry.count);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.collectibleMeshes[entry.tier] = mesh;
      this.scene.add(mesh);
    }
    const pointsByTier = Object.fromEntries(plan.map((entry) => [entry.tier, entry])) as Record<CollectibleTier, (typeof plan)[number]>;
    const routeOrder = plan.flatMap((entry) => Array.from({ length: entry.count }, () => entry.tier));
    for (let i = routeOrder.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [routeOrder[i], routeOrder[j]] = [routeOrder[j], routeOrder[i]];
    }
    const firstCommonIndex = routeOrder.indexOf("common");
    [routeOrder[0], routeOrder[firstCommonIndex]] = [routeOrder[firstCommonIndex], routeOrder[0]];
    const nextMeshIndex: Record<CollectibleTier, number> = { common: 0, rare: 0, epic: 0 };
    for (let routeIndex = 0; routeIndex < routeOrder.length; routeIndex += 1) {
      const tier = routeOrder[routeIndex];
      const entry = pointsByTier[tier];
      const t = routeIndex / total;
      const angle = -Math.PI / 2 + t * Math.PI * 4;
      const radius = 260 + t * 640 + (random() - 0.5) * 70;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      const y = 165 + (routeIndex % 6) * 42 + random() * 15;
      const item: Collectible = {
        x,
        y,
        z,
        points: entry.points,
        radius: entry.radius,
        tier,
        meshIndex: nextMeshIndex[tier]++,
        collected: false,
      };
      this.collectibles.push(item);
      const mesh = this.collectibleMeshes[tier];
      if (mesh) {
        const size = entry.size;
        const matrix = new THREE.Matrix4().compose(
          new THREE.Vector3(x, y, z),
          new THREE.Quaternion(),
          new THREE.Vector3(size, size, size),
        );
        mesh.setMatrixAt(item.meshIndex, matrix);
      }
    }
    for (const mesh of Object.values(this.collectibleMeshes)) {
      if (mesh) mesh.instanceMatrix.needsUpdate = true;
    }

    // Put the first common pickup in the opening flight path for a welcoming start.
    const first = this.collectibles[0];
    if (first) {
      first.x = 0;
      first.y = 226;
      first.z = 240;
      const mesh = this.collectibleMeshes[first.tier];
      if (mesh) {
        const firstSize = pointsByTier[first.tier].size;
        const matrix = new THREE.Matrix4().compose(
          new THREE.Vector3(first.x, first.y, first.z),
          new THREE.Quaternion(),
          new THREE.Vector3(firstSize, firstSize, firstSize),
        );
        mesh.setMatrixAt(first.meshIndex, matrix);
        mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }

  private syncCollectibleInstances() {
    for (const item of this.collectibles) {
      if (item.collected) continue;
      const mesh = this.collectibleMeshes[item.tier];
      if (!mesh) continue;
      const size = item.tier === "common" ? 8 : item.tier === "rare" ? 12 : 17;
      const pulse = 1 + Math.sin(performance.now() * 0.003 + item.meshIndex) * 0.12;
      this.tmpPosition.set(item.x, item.y, item.z);
      const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), performance.now() * 0.0008);
      mesh.setMatrixAt(item.meshIndex, new THREE.Matrix4().compose(this.tmpPosition, rotation, new THREE.Vector3(size * pulse, size * pulse, size * pulse)));
    }
    for (const mesh of Object.values(this.collectibleMeshes)) {
      if (mesh) mesh.instanceMatrix.needsUpdate = true;
    }
  }

  private buildCollectibleMatrices() {
    const used: Record<CollectibleTier, number> = { common: 0, rare: 0, epic: 0 };
    for (const item of this.collectibles) {
      const mesh = this.collectibleMeshes[item.tier];
      if (!mesh) continue;
      item.meshIndex = used[item.tier]++;
      const size = item.tier === "common" ? 8 : item.tier === "rare" ? 12 : 17;
      const scale = item.collected ? new THREE.Vector3(0, 0, 0) : new THREE.Vector3(size, size, size);
      const matrix = new THREE.Matrix4().compose(
        new THREE.Vector3(item.x, item.y, item.z),
        new THREE.Quaternion(),
        scale,
      );
      mesh.setMatrixAt(item.meshIndex, matrix);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  private checkCollectibles() {
    const planePosition = new THREE.Vector3(this.x, this.altitude, this.z);
    for (const item of this.collectibles) {
      if (item.collected) continue;
      const dx = this.x - item.x;
      const dy = this.altitude - item.y;
      const dz = this.z - item.z;
      if (dx * dx + dy * dy + dz * dz > item.radius * item.radius) continue;

      item.collected = true;
      const mesh = this.collectibleMeshes[item.tier];
      if (mesh) {
        mesh.setMatrixAt(item.meshIndex, new THREE.Matrix4().compose(planePosition, new THREE.Quaternion(), new THREE.Vector3(0, 0, 0)));
        mesh.instanceMatrix.needsUpdate = true;
      }
      if (this.comboElapsed > 0 && this.comboElapsed <= 3) this.comboCount += 1;
      else this.comboCount = 1;
      this.comboElapsed = 0.001;
      const multiplier = this.comboCount >= 4 ? 3 : this.comboCount === 3 ? 2 : this.comboCount === 2 ? 1.5 : 1;
      const earned = Math.round(item.points * multiplier);
      this.score += earned;
      this.collectedCount += 1;
      this.bestCombo = Math.max(this.bestCombo, multiplier);
      this.onCollect(earned, multiplier);
    }
  }

  private completeRun() {
    if (this.finalized) return;
    this.finalized = true;
    this.active = false;
    const remaining = Math.max(0, 90 - this.elapsed);
    const bonus = Math.floor((this.score * 0.5 * remaining) / 90);
    this.onComplete({ score: this.score + bonus, bonus, collected: this.collectedCount, bestCombo: this.bestCombo });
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
    this.propellerBlades.add(blade, bladeCross);
    this.propellerDisc.position.z = 0.12;
    this.propellerDisc.visible = false;
    this.propeller.add(this.propellerBlades, this.propellerDisc);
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
    this.lastFrameTime = performance.now();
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
    this.altitude = 220;
    this.heading = 0;
    this.speed = 72;
    this.verticalSpeed = 0;
    this.bank = 0;
    this.pitch = 0;
    this.keyboardThrottle = 0.54;
  }

  startRun() {
    this.reset();
    this.elapsed = 0;
    this.score = 0;
    this.collectedCount = 0;
    this.comboCount = 0;
    this.comboElapsed = 0;
    this.bestCombo = 1;
    this.finalized = false;
    for (const item of this.collectibles) item.collected = false;
    this.buildCollectibleMatrices();
    this.lastFrameTime = performance.now();
    if (this.paused) this.onPause(false);
    this.paused = false;
    this.active = true;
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
      this.elapsed += delta;
      if (this.comboCount > 0) this.comboElapsed += delta;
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
      this.checkCollectibles();
      if (this.elapsed >= 90) this.completeRun();
    }

    // Freeze pickup motion with the game so a paused frame stays truly static.
    if (this.active && !this.paused) this.syncCollectibleInstances();

    this.plane.position.set(this.x, this.altitude, this.z);
    this.plane.rotation.set(-this.pitch, this.heading, -this.bank);
    // Two thin crossed blades rotating at flight speed alias into moving screen lines.
    // Use a stable low-poly blur while flying and retain physical blades at rest.
    const propellerSpinning = this.active && !this.paused;
    this.propellerBlades.visible = !propellerSpinning;
    this.propellerDisc.visible = propellerSpinning;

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
        score: this.score,
        collected: this.collectedCount,
        combo: this.comboElapsed <= 3
          ? this.comboCount >= 4 ? 3 : this.comboCount === 3 ? 2 : this.comboCount === 2 ? 1.5 : 1
          : 1,
        bestCombo: this.bestCombo,
        timeRemaining: Math.max(0, 90 - this.elapsed),
      });
    }
  };
}
