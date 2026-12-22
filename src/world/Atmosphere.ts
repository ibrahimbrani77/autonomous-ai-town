import {
  AbstractMesh,
  Camera,
  Color3,
  Color4,
  ColorCurves,
  DefaultRenderingPipeline,
  DirectionalLight,
  DynamicTexture,
  Effect,
  GlowLayer,
  HemisphericLight,
  ImageProcessingConfiguration,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  ParticleSystem,
  PointLight,
  Scene,
  ShaderMaterial,
  Vector3,
} from "@babylonjs/core";

/** How the world looks at one hour of the day. Colours are linear. */
interface Look {
  hour: number;
  zenith: number[];
  horizon: number[];
  fill: number[];
  fillPower: number;
  sun: number[];
  sunPower: number;
  /** 0 = lamps off, 1 = full night glow */
  lamps: number;
}

const NIGHT = { zenith: [0.006, 0.012, 0.045], horizon: [0.045, 0.075, 0.16], fill: [0.42, 0.56, 1], fillPower: 0.6, sun: [0.6, 0.74, 1], sunPower: 1.3, lamps: 1 };
const DAY = { zenith: [0.075, 0.24, 0.62], horizon: [0.52, 0.7, 0.86], fill: [0.82, 0.92, 1], fillPower: 0.8, sun: [1, 0.9, 0.72], sunPower: 3.5, lamps: 0.08 };
const LOOKS: Look[] = [
  { hour: 0, ...NIGHT },
  { hour: 5.3, ...NIGHT },
  { hour: 6.7, zenith: [0.06, 0.09, 0.25], horizon: [0.62, 0.38, 0.36], fill: [0.9, 0.72, 0.8], fillPower: 0.75, sun: [1, 0.62, 0.4], sunPower: 2, lamps: 0.6 },
  { hour: 8.5, ...DAY },
  { hour: 15.5, ...DAY },
  { hour: 17.3, zenith: [0.09, 0.16, 0.42], horizon: [0.72, 0.42, 0.32], fill: [1, 0.8, 0.68], fillPower: 0.55, sun: [1, 0.66, 0.4], sunPower: 2.9, lamps: 0.45 },
  { hour: 18.8, zenith: [0.035, 0.035, 0.15], horizon: [0.42, 0.16, 0.24], fill: [0.66, 0.6, 1], fillPower: 0.65, sun: [0.8, 0.62, 0.8], sunPower: 1.3, lamps: 0.95 },
  { hour: 20.2, ...NIGHT },
  { hour: 24, ...NIGHT },
];

const MOODS: Array<{ name: string; hour: number | null; aurora: number }> = [
  { name: "Town Time", hour: null, aurora: 0 },
  { name: "Bright Day", hour: 12, aurora: 0 },
  { name: "Golden Hour", hour: 17.3, aurora: 0 },
  { name: "Starry Night", hour: 23, aurora: 0 },
  { name: "Aurora", hour: 23.5, aurora: 1 },
];

Effect.ShadersStore.townSkyVertexShader = `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 vDir;
void main() { vDir = position; gl_Position = worldViewProjection * vec4(position, 1.0); }`;

Effect.ShadersStore.townSkyFragmentShader = `
precision highp float;
varying vec3 vDir;
uniform vec3 zenith, horizon, sunColor, sunDir;
uniform float night, aurora, time;
float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float hash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) { return noise(p) * 0.5 + noise(p * 2.1 + 3.7) * 0.27 + noise(p * 4.3 + 9.1) * 0.15 + noise(p * 8.7) * 0.08; }
void main() {
  vec3 d = normalize(vDir);
  float up = max(d.y, 0.0);
  vec3 c = mix(horizon, zenith, pow(smoothstep(0.0, 0.75, up), 0.6));
  float s = max(dot(d, sunDir), 0.0);
  c += sunColor * (pow(s, 8.0) * 0.12 + pow(s, 90.0) * 0.35) * (1.0 - night * 0.7);
  float disc = smoothstep(0.9987, 0.9991, s);
  float crater = 0.82 + 0.18 * noise(d.xy * 90.0);
  c = mix(c, mix(sunColor * 6.0, vec3(1.25, 1.2, 1.05) * crater, night), disc);
  vec3 cell = floor(d * 170.0);
  float star = step(0.9972, hash(cell)) * smoothstep(0.55, 0.1, length(fract(d * 170.0) - 0.5));
  c += vec3(0.85, 0.92, 1.0) * star * night * smoothstep(0.04, 0.3, up) * (0.65 + 0.35 * sin(time * 2.0 + hash(cell + 7.0) * 40.0)) * 1.8;
  if (d.y > 0.02) {
    vec2 uv = d.xz / (d.y + 0.22);
    float cloud = smoothstep(0.5, 0.82, fbm(uv * 1.5 + time * 0.006)) * smoothstep(0.02, 0.22, up);
    vec3 cloudColor = mix(horizon * 0.75 + sunColor * 0.42, horizon * 0.7 + 0.012, night);
    c = mix(c, cloudColor, cloud * mix(0.75, 0.4, night));
    if (aurora > 0.01) {
      float w = fbm(vec2(d.x * 3.0 + time * 0.03, d.z * 1.4));
      float band = exp(-pow((up - 0.32 - (w - 0.5) * 0.45) * 7.0, 2.0));
      float ray = 0.55 + 0.45 * noise(vec2(d.x * 26.0 + d.z * 9.0, time * 0.25));
      c += mix(vec3(0.05, 0.85, 0.45), vec3(0.45, 0.2, 0.9), smoothstep(0.25, 0.6, up)) * band * ray * aurora * 0.75;
    }
  }
  gl_FragColor = vec4(c, 1.0);
}`;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const toColor = (v: number[]) => new Color3(v[0], v[1], v[2]);

function lookAt(hour: number): Look {
  const i = Math.max(1, LOOKS.findIndex((l) => l.hour >= hour));
  const a = LOOKS[i - 1];
  const b = LOOKS[i];
  const t = (hour - a.hour) / (b.hour - a.hour);
  const v = (x: number[], y: number[]) => x.map((n, k) => mix(n, y[k], t));
  return {
    hour,
    zenith: v(a.zenith, b.zenith),
    horizon: v(a.horizon, b.horizon),
    fill: v(a.fill, b.fill),
    fillPower: mix(a.fillPower, b.fillPower, t),
    sun: v(a.sun, b.sun),
    sunPower: mix(a.sunPower, b.sunPower, t),
    lamps: mix(a.lamps, b.lamps, t),
  };
}

/** A soft round dot used for snow and smoke. */
function softDot(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture("softDot", 64, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.4, "rgba(255,255,255,0.55)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  tex.hasAlpha = true;
  tex.update();
  return tex;
}

/** Sky, sunlight, lamps, weather and the final picture finish. Follows the town clock. */
export class Atmosphere {
  public readonly sun: DirectionalLight;
  private readonly fill: HemisphericLight;
  private readonly sky: Mesh;
  private readonly skyMat: ShaderMaterial;
  private readonly glow: GlowLayer;
  private readonly pipeline: DefaultRenderingPipeline;
  private readonly smoke: ParticleSystem[] = [];
  private readonly lampLights = new Map<PointLight, number>();
  private readonly glowing = new Map<PBRMaterial, Color3>();
  private readonly scene: Scene;
  private fireflies: AbstractMesh[] = [];
  private mood = 0;
  private townHour = 12;
  private hour = 12;
  private aurora = 0;
  private time = 0;
  private dirty = true;
  private materialsSeen = 0;
  private slowFor = 0;
  private quality = 2;

  constructor(scene: Scene, camera: Camera, winter: boolean, mobile: boolean) {
    this.scene = scene;
    this.skyMat = new ShaderMaterial("townSky", scene, "townSky", {
      attributes: ["position"],
      uniforms: ["worldViewProjection", "zenith", "horizon", "sunColor", "sunDir", "night", "aurora", "time"],
    });
    this.skyMat.backFaceCulling = false;
    this.skyMat.disableDepthWrite = true;
    this.sky = MeshBuilder.CreateSphere("skyDome", { diameter: 340, segments: 24 }, scene);
    this.sky.material = this.skyMat;
    this.sky.infiniteDistance = true;
    this.sky.isPickable = false;
    this.sky.applyFog = false;

    scene.fogMode = Scene.FOGMODE_LINEAR;
    scene.fogStart = 34;
    scene.fogEnd = 110;

    this.fill = new HemisphericLight("skyFill", new Vector3(0, 1, 0), scene);
    this.sun = new DirectionalLight("sunLight", new Vector3(-0.55, -1, -0.45), scene);
    this.sun.autoCalcShadowZBounds = true;

    this.glow = new GlowLayer("townGlow", scene, { blurKernelSize: mobile ? 24 : 40, mainTextureRatio: 0.25 });
    this.glow.addExcludedMesh(this.sky);

    this.pipeline = new DefaultRenderingPipeline("finish", true, scene, [camera]);
    this.pipeline.samples = mobile ? 2 : 4;
    this.pipeline.bloomEnabled = !mobile;
    this.pipeline.bloomThreshold = 0.85;
    this.pipeline.bloomWeight = 0.22;
    this.pipeline.bloomScale = 0.5;
    const ip = this.pipeline.imageProcessing;
    ip.toneMappingEnabled = true;
    ip.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL;
    ip.contrast = 1.22;
    ip.exposure = 1.15;
    const curves = new ColorCurves();
    curves.globalSaturation = 18;
    ip.colorCurvesEnabled = true;
    ip.colorCurves = curves;
    ip.vignetteEnabled = true;
    ip.vignetteWeight = 1.4;
    ip.vignetteColor = new Color4(0, 0, 0.04, 0);

    const dot = softDot(scene);
    if (winter) this.addSnow(dot, mobile);
    this.addSmoke(dot, new Vector3(-7.2, 5.1, -7.5));
    this.addSmoke(dot, new Vector3(-12, 4.05, -1));
  }

  /** Call once the town exists, so its lamps and windows can follow the light. */
  public adopt(fireflies: AbstractMesh[]): void {
    this.fireflies = fireflies;
    for (const l of this.scene.lights) if (l instanceof PointLight) this.lampLights.set(l, l.intensity);
    this.dirty = true;
  }

  public setTownTime(label?: string): void {
    const [h, m] = String(label || "").split(":").map(Number);
    if (Number.isFinite(h) && Number.isFinite(m)) this.townHour = (h % 24) + m / 60;
  }

  public nextMood(): string {
    this.mood = (this.mood + 1) % MOODS.length;
    return MOODS[this.mood].name;
  }

  public update(dt: number): void {
    this.time += dt;
    this.skyMat.setFloat("time", this.time);

    const mood = MOODS[this.mood];
    const target = mood.hour ?? this.townHour;
    let gap = target - this.hour;
    if (gap > 12) gap -= 24;
    if (gap < -12) gap += 24;
    if (Math.abs(gap) > 0.01 || Math.abs(mood.aurora - this.aurora) > 0.01) {
      this.hour = (this.hour + gap * Math.min(1, dt * 1.6) + 24) % 24;
      this.aurora += (mood.aurora - this.aurora) * Math.min(1, dt * 1.6);
      this.dirty = true;
    }
    // places Kiwi builds later bring new windows
    if (this.dirty || this.scene.materials.length !== this.materialsSeen) this.apply();
    this.guardSpeed(dt);
  }

  private apply(): void {
    this.dirty = false;
    this.materialsSeen = this.scene.materials.length;
    const look = lookAt(this.hour);
    const night = Math.max(0, Math.min(1, (look.lamps - 0.5) / 0.5));

    // the sun crosses from east to west by day; at night the moon keeps a fixed, flattering angle
    const day = Math.max(0, Math.min(1, (this.hour - 5.5) / 13));
    const a = Math.PI * (0.12 + day * 0.76);
    const sunPos = new Vector3(Math.cos(a) * 0.95 - 0.35, 0.2 + Math.sin(a) * 0.6, 0.55);
    const lightFrom = Vector3.Lerp(sunPos, new Vector3(-0.5, 0.62, 0.72), night).normalize();
    this.sun.direction = lightFrom.scale(-1);
    this.sun.position = lightFrom.scale(45);
    this.sun.diffuse = toColor(look.sun);
    this.sun.specular = toColor(look.sun);
    this.sun.intensity = look.sunPower;
    this.fill.diffuse = toColor(look.fill);
    this.fill.groundColor = new Color3(look.horizon[0] * 0.28 + 0.05, look.horizon[1] * 0.28 + 0.05, look.horizon[2] * 0.24 + 0.05);
    this.fill.intensity = look.fillPower;

    this.skyMat.setColor3("zenith", toColor(look.zenith));
    this.skyMat.setColor3("horizon", toColor(look.horizon));
    this.skyMat.setColor3("sunColor", toColor(look.sun));
    this.skyMat.setVector3("sunDir", lightFrom);
    this.skyMat.setFloat("night", night);
    this.skyMat.setFloat("aurora", this.aurora);
    this.scene.fogColor = toColor(look.horizon);
    this.scene.clearColor = new Color4(look.horizon[0], look.horizon[1], look.horizon[2], 1);

    for (const m of this.scene.materials) {
      if (m instanceof PBRMaterial && !this.glowing.has(m) && /Lantern|Screen|Glow|-glow|-sign|firefly|shopArtifact|Halo/i.test(m.name)) {
        this.glowing.set(m, m.emissiveColor.clone());
      }
    }
    for (const [m, base] of this.glowing) m.emissiveColor = base.scale(0.22 + look.lamps * 0.95);
    for (const [l, base] of this.lampLights) l.intensity = base * look.lamps * 2.2;
    this.glow.intensity = 0.12 + look.lamps * 0.5;
    for (const f of this.fireflies) f.setEnabled(look.lamps > 0.55);
    const s = mix(0.95, 0.3, night);
    for (const p of this.smoke) {
      p.color1 = new Color4(s, s, s, 0.2);
      p.color2 = new Color4(s * 0.9, s * 0.92, s, 0.12);
    }
  }

  private addSnow(dot: DynamicTexture, mobile: boolean): void {
    const snow = new ParticleSystem("snow", mobile ? 500 : 1300, this.scene);
    snow.particleTexture = dot;
    snow.emitter = new Vector3(0, 15, 0);
    snow.minEmitBox = new Vector3(-16, 0, -16);
    snow.maxEmitBox = new Vector3(16, 2, 16);
    snow.direction1 = new Vector3(-0.5, -1.4, -0.3);
    snow.direction2 = new Vector3(0.7, -1.9, 0.5);
    snow.minEmitPower = snow.maxEmitPower = 1;
    snow.gravity = Vector3.Zero();
    snow.minSize = 0.05;
    snow.maxSize = 0.13;
    snow.minLifeTime = 8;
    snow.maxLifeTime = 10;
    snow.emitRate = mobile ? 55 : 140;
    snow.color1 = new Color4(1, 1, 1, 0.85);
    snow.color2 = new Color4(0.85, 0.92, 1, 0.6);
    snow.colorDead = new Color4(1, 1, 1, 0);
    snow.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    snow.preWarmCycles = 300;
    snow.preWarmStepOffset = 2;
    snow.start();
  }

  private addSmoke(dot: DynamicTexture, at: Vector3): void {
    const p = new ParticleSystem("chimneySmoke", 40, this.scene);
    p.particleTexture = dot;
    p.emitter = at;
    p.minEmitBox = p.maxEmitBox = Vector3.Zero();
    p.direction1 = new Vector3(0.1, 0.7, 0);
    p.direction2 = new Vector3(0.4, 1, 0.2);
    p.minEmitPower = 0.5;
    p.maxEmitPower = 0.8;
    p.gravity = new Vector3(0.05, 0.05, 0);
    p.minLifeTime = 3;
    p.maxLifeTime = 5;
    p.emitRate = 7;
    p.addSizeGradient(0, 0.3);
    p.addSizeGradient(1, 1.7);
    p.colorDead = new Color4(0.8, 0.8, 0.85, 0);
    p.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    p.start();
    this.smoke.push(p);
  }

  /** Slow device: give up sharpness and effects before giving up smoothness. */
  private guardSpeed(dt: number): void {
    if (this.time < 4 || this.quality === 0 || document.hidden) return;
    if (dt >= 0.1) return; // a throttled background tab, not a slow device
    this.slowFor = dt > 1 / 28 ? this.slowFor + dt : Math.max(0, this.slowFor - dt * 2);
    if (this.slowFor < 3) return;
    this.slowFor = 0;
    this.quality -= 1;
    const engine = this.scene.getEngine();
    if (this.quality === 1) {
      engine.setHardwareScalingLevel(Math.max(1, engine.getHardwareScalingLevel()));
      this.pipeline.bloomEnabled = false;
      this.pipeline.samples = 1;
    } else {
      engine.setHardwareScalingLevel(1.4);
    }
  }

  public dispose(): void {
    this.pipeline.dispose();
    this.glow.dispose();
  }
}
