// Draws one paper hand on a see-through page as large as the screen. The app tells it where to go
// (`go`), it answers when it has arrived, presses, and leaves by itself after a rest.
import * as THREE from "three";

import { Hand } from "./vendor/hand";
import { PAPER_GLOW, paperMaterial, STOCK } from "./vendor/paper";

const HAND_PX = 62;
/** The same for the hand on the screen now; a film may want a big one. */
let px = HAND_PX;
/** How far behind the glass the shadow falls, in pixels. */
const WALL = 26;
const REST = 1000;
/** Width of a letter in a usual text field, in pixels. */
const LETTER = 6.8;
/** Milliseconds for one letter. */
const BEAT = 78;
/** One of the three beats before a throw, in milliseconds. */
const THROW = 440;
/** How far one push moves the hand when it scrolls a page, in pixels. */
const SWING = 260;
/** Where thumb and finger meet when they pinch, seen from the tip of the stretched finger. */
const NIP = { x: 0.89, y: -0.52 };
/** The other three fingers of a pinching hand: loose, one more than the next. */
const PINCH = [0.12, 0.3, 0.5] as const;

type Act = "press" | "toggle" | "type" | "scroll" | "look" | "grab" | "slide" | "hover" | "throw" | "wait" | "win" | "lose" | "call" | "pinch" | "bye";
type Side = "left" | "right" | "top" | "bottom";
interface Go {
  seq: number;
  x: number;
  y: number;
  /** size of the control, so that typing can wander along it */
  w: number;
  act: Act;
  /** what is typed counts letters only; scrolling counts pixels */
  amount: number;
  /** milliseconds the app will wait for the hand */
  ms: number;
  colour: keyof typeof STOCK;
  /** where the arm comes from; the nearest side when missing */
  side?: Side;
  /** where on that side, from 0 to 1 */
  along?: number;
  /** comes down with the fist, from 0 to 1 */
  smash?: number;
  /** the sign it leaves with */
  sign?: Sign;
  /** what the sticker on the sleeve says */
  name?: string;
  /** width of one letter in pixels when the text is spelled out in full */
  letter?: number;
  /** stays down until `lift`: the page has not answered yet */
  hold?: boolean;
  /** waits for the next act, however long that takes, until `free` */
  stay?: boolean;
  /** it moves so many times slower, for a film that is played back faster; `ms` stays what it takes */
  slow?: number;
  /** milliseconds for one letter, when it is not our own beat */
  beat?: number;
  /** scrolls a page of its own: milliseconds of the push */
  push?: number;
  /** and pixels to the side */
  across?: number;
  /** a throw: 1 beats the other one, -1 is beaten */
  won?: number;
  /** how big the hand is, where 1 is a hand at work */
  size?: number;
  /** how much of the line was written when the hand was lifted, from 0 to 1 */
  far?: number;
}

const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
renderer.setClearAlpha(0);
/** Without a graphics card the processor draws. Fewer points and a plain shadow leave it time for the rest. */
const card = renderer.getContext().getExtension("WEBGL_debug_renderer_info");
const slow = !!card && /SwiftShader|llvmpipe|Basic Render/i.test(renderer.getContext().getParameter(card.UNMASKED_RENDERER_WEBGL));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = slow ? THREE.PCFShadowMap : THREE.VSMShadowMap;
document.body.append(renderer.domElement);
/** The sticker with the agent's name, on the sleeve right behind the cuff. */
const sticker = document.createElement("div");
sticker.style.cssText =
  "position:absolute;left:0;top:0;padding:5px 13px 7px;border-radius:7px;background:#fffdf8;color:#26262b;font:700 25px/1 'SF Pro Rounded',ui-rounded,system-ui;box-shadow:0 1px 0 #d9d4c8,3px 7px 9px rgba(0,0,0,.3);visibility:hidden;white-space:nowrap;will-change:transform";
document.body.append(sticker);
function label(text: string | undefined) {
  if (!text || !hand || !hand.shown) return void (sticker.style.visibility = "hidden");
  if (sticker.textContent !== text) sticker.textContent = text;
  const w = hand.wrist();
  const [dx, dy] = [hand.anchor.x - w.x, hand.anchor.y - w.y];
  const far = Math.hypot(dx, dy) || 1;
  const back = Math.min(1.35, far * 0.5);
  const [x, y] = [(w.x + (dx / far) * back) * px + width / 2, height / 2 - (w.y + (dy / far) * back) * px];
  // It leans with the arm, but stays readable.
  const lean = clamp(Math.atan2(dx, Math.abs(dy)) * -Math.sign(dy || 1), -0.5, 0.5) * 0.45;
  sticker.style.visibility = "visible";
  sticker.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%) rotate(${lean}rad) scale(${Math.sqrt(px / HAND_PX)})`;
}
PAPER_GLOW.value = 0.09;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(20, 1, 100, 9000);
const key = new THREE.DirectionalLight("#fff6e8", 2);
key.position.set(-420, 760, 900);
key.castShadow = true;
key.shadow.mapSize.setScalar(slow ? 512 : 2048);
key.shadow.radius = 3;
key.shadow.blurSamples = 8;
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.6;
const wall = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ color: "#101a33", opacity: 0.3 }));
wall.receiveShadow = true;
wall.position.z = -WALL;
const root = new THREE.Group();
root.scale.setScalar(px);
scene.add(key, key.target, new THREE.HemisphereLight("#ffffff", "#e6ebf7", 1.75), wall, root);

let [width, height] = [0, 0];
/** A host that says `paperStrip` gets a picture that is only as large as the arm and goes along with it. One as large as
 *  the screen takes half a gigabyte on the graphics card. */
const strip = Boolean((window as any).paperStrip);
const view = { w: 0, h: 0, x: 0, y: 0 };
/** Room around the arm in the strip, for the hand and its shadow, at the size of a hand at work. */
const ROOM = 200;
function fit() {
  // Another screen may be finer than the one on which the page began.
  renderer.setPixelRatio(slow ? 0.6 : Math.min(2, devicePixelRatio));
  [width, height] = [innerWidth, innerHeight];
  [view.w, view.h] = [0, 0];
  renderer.setSize(...((strip ? [1, 1] : [width, height]) as [number, number]));
  camera.aspect = width / height;
  camera.position.z = height / 2 / Math.tan((camera.fov * Math.PI) / 360);
  camera.far = camera.position.z + 400;
  camera.updateProjectionMatrix();
  wall.scale.set(width * 1.1, height * 1.1, 1);
  Object.assign(key.shadow.camera, { left: -width / 2 - 200, right: width / 2 + 200, top: height / 2 + 300, bottom: -height / 2 - 300, near: 100, far: 2800 });
  key.shadow.camera.updateProjectionMatrix();
}
fit();
addEventListener("resize", fit);

function draw() {
  if (strip && hand) {
    const all = ride.live || quake.mesh.visible || scraps.some((s) => s.mesh.visible);
    // Along the arm it is as long as the screen, so that its size stays while the hand moves.
    const [tip, end] = [hand.tip, hand.anchor];
    const span = (a: number, b: number, most: number) => (all ? most : Math.min(most, Math.ceil((Math.abs(a - b) * px + 2 * ROOM * Math.max(1, px / HAND_PX)) / 128) * 128));
    // A smash temporarily fills both axes. Don't keep that as the minimum strip size.
    const w = edge.x || all ? width : Math.max(span(tip.x, end.x, width), view.h === height && view.w < width ? view.w : 0);
    const h = edge.y || all ? height : Math.max(span(tip.y, end.y, height), view.w === width && view.h < height ? view.h : 0);
    if (w !== view.w || h !== view.h) renderer.setSize(...([view.w, view.h] = [w, h]));
    view.x = w === width ? 0 : Math.round(width / 2 + ((tip.x + end.x) / 2) * px - w / 2);
    view.y = h === height ? 0 : Math.round(height / 2 - ((tip.y + end.y) / 2) * px - h / 2);
    camera.setViewOffset(width, height, view.x, view.y, w, h);
    renderer.domElement.style.transform = `translate(${view.x}px,${view.y}px)`;
  }
  renderer.render(scene, camera);
}

/** The window as it looked just before a smash. It is drawn over the real one for half a second, rippling. */
const quake = {
  mesh: new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { shot: { value: null as THREE.Texture | null }, size: { value: new THREE.Vector2(1, 1) }, hit: { value: new THREE.Vector2() }, t: { value: 0 }, shake: { value: new THREE.Vector2() } },
      vertexShader: "varying vec2 at; void main() { at = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `
        uniform sampler2D shot; uniform vec2 size, hit, shake; uniform float t; varying vec2 at;
        void main() {
          vec2 p = vec2(at.x, 1.0 - at.y) * size;
          vec2 away = p - hit;
          float far = length(away);
          float front = t * 1500.0;
          float ring = exp(-pow((far - front) / 95.0, 2.0)) * exp(-t * 4.2);
          float dent = exp(-far / 85.0) * exp(-t * 9.0);
          vec2 from = p - normalize(away + 0.001) * (ring * 26.0 * sin((far - front) / 24.0) + dent * 30.0) - shake;
          vec2 edge = min(from, size - from);
          if (edge.x < 0.0 || edge.y < 0.0) discard;
          vec4 c = texture2D(shot, vec2(from.x / size.x, 1.0 - from.y / size.y));
          c.rgb += ring * 0.16;
          // round corners, like the window's own
          vec2 q = max(vec2(12.0) - edge, 0.0);
          float a = 1.0 - smoothstep(11.0, 12.5, length(q));
          gl_FragColor = vec4(c.rgb, a * (1.0 - smoothstep(0.42, 0.56, t)));
          #include <colorspace_fragment>
        }`,
    }),
  ),
  since: -1,
  frame: { x: 0, y: 0, w: 1, h: 1 },
};
quake.mesh.visible = false;
quake.mesh.renderOrder = -2;
quake.mesh.position.z = -WALL - 1;
wall.renderOrder = -1;
scene.add(quake.mesh);

/** Takes in the picture of the window; it waits for the blow. */
function shot(url: string, frame: { x: number; y: number; w: number; h: number }) {
  const picture = new Image();
  picture.onload = () => {
    const { uniforms } = quake.mesh.material;
    uniforms.shot.value?.dispose();
    const texture = new THREE.Texture(picture);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    uniforms.shot.value = texture;
    uniforms.size.value.set(frame.w, frame.h);
    quake.frame = frame;
    // Sent to the graphics card now, not in the middle of the blow.
    renderer.initTexture(texture);
  };
  picture.src = url;
}

/** Bits of paper that jump off the table. */
const SCRAPS = 26;
const scraps = Array.from({ length: SCRAPS }, (_, i) => {
  const material = paperMaterial(null);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1 + (i % 3) * 0.5), material);
  mesh.visible = false;
  mesh.castShadow = true;
  scene.add(mesh);
  return { mesh, material, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, spin: 0 };
});

function smash(x: number, y: number, strength: number) {
  const { uniforms } = quake.mesh.material;
  if (uniforms.shot.value) {
    const { frame } = quake;
    uniforms.hit.value.set(x - frame.x, y - frame.y);
    quake.mesh.scale.set(frame.w, frame.h, 1);
    // Behind the glass it would look smaller; bring it to the size of the window.
    const deep = (camera.position.z + WALL + 1) / camera.position.z;
    quake.mesh.position.set((frame.x + frame.w / 2 - width / 2) * deep, (height / 2 - frame.y - frame.h / 2) * deep, -WALL - 1);
    quake.mesh.scale.multiplyScalar(deep);
    quake.since = 0;
    quake.mesh.visible = true;
  }
  scraps.forEach((scrap, i) => {
    if (i / SCRAPS > strength) return;
    const turn = Math.random() * Math.PI * 2;
    const pace = 160 + Math.random() * 420;
    Object.assign(scrap, { x, y, z: 6, vx: Math.cos(turn) * pace, vy: Math.sin(turn) * pace - 260, vz: 120 + Math.random() * 260, spin: (Math.random() - 0.5) * 22 });
    scrap.material.color.set(i % 3 ? STOCK[stock as keyof typeof STOCK].base : STOCK.white.base);
    scrap.mesh.scale.setScalar(5 + Math.random() * 7);
    scrap.mesh.visible = true;
  });
}

/** Returns true while something still flies or ripples. */
function aftermath(dt: number): boolean {
  let busy = false;
  if (quake.since >= 0) {
    quake.since += dt;
    const { uniforms } = quake.mesh.material;
    uniforms.t.value = quake.since;
    const rough = 9 * Math.exp(-quake.since * 9);
    uniforms.shake.value.set(Math.sin(quake.since * 121) * rough, Math.cos(quake.since * 97) * rough * 0.8);
    if (quake.since > 0.56) {
      quake.since = -1;
      quake.mesh.visible = false;
      uniforms.shot.value?.dispose();
      uniforms.shot.value = null;
    } else busy = true;
  }
  for (const scrap of scraps) {
    if (!scrap.mesh.visible) continue;
    scrap.vy += 1500 * dt;
    scrap.vz -= 700 * dt;
    scrap.vx *= Math.exp(-1.4 * dt);
    scrap.x += scrap.vx * dt;
    scrap.y += scrap.vy * dt;
    scrap.z = Math.max(2, scrap.z + scrap.vz * dt);
    scrap.mesh.position.set(scrap.x - width / 2, height / 2 - scrap.y, scrap.z);
    scrap.mesh.rotation.x += scrap.spin * dt;
    scrap.mesh.rotation.y += scrap.spin * 0.7 * dt;
    if (scrap.y > height + 40) scrap.mesh.visible = false;
    else busy = true;
  }
  return busy;
}

let hand: Hand | null = null;
let stock = "";
/** where the arm comes in; a unit vector out of the screen */
let edge = { x: 0, y: -1 };
let job: Go | null = null;
let from = { x: 0, y: 0 };
/** what a grabbing hand holds on to is here now */
let trail: { x: number; y: number } | null = null;
let at = { x: 0, y: 0 };
let begun = 0;
let arrived = 0;
let leaving = 0;
let raf = 0;
let last = 0;
const tell = (message: object) => (window as any).webkit?.messageHandlers?.hand?.postMessage(message);
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Off the screen, on the side the arm comes from. */
const outside = (x: number, y: number) => ({ x: edge.x ? (edge.x < 0 ? -190 : width + 190) : x + edge.x, y: edge.y ? (edge.y < 0 ? -190 : height + 190) : y });

function fold(colour: keyof typeof STOCK) {
  if (hand && stock === colour) return;
  if (hand) hand.setVisible(false);
  hand = new Hand(STOCK[colour]);
  hand.addTo(root);
  hand.follow = 0.9;
  hand.tilt = 0.22;
  stock = colour;
}

/** Folds the hand and draws it once out of sight, so that nothing is left to prepare later. */
function warm(colour: keyof typeof STOCK) {
  fold(colour);
  hand!.tip.set(0, 0, 0.4);
  hand!.anchor.set(0, -9, 1.5);
  hand!.setVisible(true);
  hand!.update(0.016, 0);
  draw();
  hand!.setVisible(false);
  draw();
}

/** Ends a ride where it is. */
function getOff() {
  if (!ride.live) return;
  ride.live = false;
  ride.board!.root.visible = false;
  hand!.setVisible(false);
  hand!.follow = 0.9;
  hand!.curls = null;
  hand!.fan = 0;
  cancelAnimationFrame(raf);
  raf = 0;
  label(undefined);
  draw();
}

function go(next: Go) {
  live(1 / (next.slow ?? 1));
  next = { ...next, ms: next.ms * tempo };
  const now = clock();
  fold(next.colour);
  getOff();
  hand!.curls = null;
  hand!.fan = hand!.ring = 0;
  if (next.act === "bye") {
    // Leaves from where it is.
    tell({ arrived: next.seq });
    if (raf) {
      if (job) {
        job.seq = next.seq;
        if (next.sign || job.act === "throw") job.sign = next.sign;
      }
      from = { ...at };
      leaving = now;
      goodbye = false;
    } else tell({ gone: true, seq: next.seq });
    return;
  }
  px = HAND_PX * (next.size && next.size > 0 ? next.size : 1);
  root.scale.setScalar(px);
  // Words begin at the left end of their field, a little above the fingertip.
  if (next.act === "type") next = { ...next, x: next.x - next.w / 2 + Math.min(14, next.w / 4), y: next.y + 6 };
  // Frames stand still while the window is away. Then the hand comes in anew, not from where it was then.
  if (raf && now - last > 500) {
    cancelAnimationFrame(raf);
    raf = 0;
  }
  if (!raf) {
    // From below, like somebody who sits at the same desk, unless a side is much nearer.
    const gaps0 = [
      { x: -1, y: 0, far: next.x },
      { x: 1, y: 0, far: width - next.x },
      { x: 0, y: 1, far: (height - next.y) * 0.38 },
      { x: 0, y: -1, far: next.y * 1.6 },
    ];
    const gaps = [...gaps0].sort((a, b) => a.far - b.far);
    edge = next.side ? { left: gaps0[0], right: gaps0[1], bottom: gaps0[2], top: gaps0[3] }[next.side] : gaps[0];
    at = outside(next.x, next.y);
    last = now;
    raf = requestAnimationFrame(frame);
  }
  from = { ...at };
  job = next;
  trail = null;
  begun = now;
  arrived = leaving = 0;
}

/** What trails behind the finger: each value is pulled to its aim by a spring and overshoots a little. */
class Loose {
  value = 0;
  private speed = 0;
  constructor(private readonly pull: number, private readonly calm: number) {}
  to(aim: number, dt: number): number {
    const steps = Math.max(1, Math.ceil(dt / 0.008));
    for (let i = 0; i < steps; i++) {
      this.speed += ((aim - this.value) * this.pull - this.speed * this.calm) * (dt / steps);
      this.value += (this.speed * dt) / steps;
    }
    return this.value;
  }
  kick(by: number): void {
    this.speed += by;
  }
}
const roll = new Loose(150, 13);
const twist = new Loose(120, 11);
const height3d = new Loose(620, 34);
const tilt = new Loose(260, 21);
const curl = new Loose(420, 25);
const flopX = new Loose(70, 7);
const flopY = new Loose(70, 7);
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
const part = (t: number, a: number, b: number) => clamp((t - a) / (b - a), 0, 1);
let speed = { x: 0, y: 0 };
let goodbye = false;
const FAREWELLS: Sign[] = ["wave", "ok", "thumb", "peace"];
let leavingSign: Sign = "wave";
let handled = 0;
/** The same as `nip` a moment later: the hand glides into its new place. */
let pinched = 0;

/** How fast the hand lives: a film that is played back three times as fast has it move at a third. */
let tempo = 1;
let since0 = { clock: 0, real: 0 };
const clock = (real = performance.now()) => since0.clock + (real - since0.real) * tempo;
function live(at: number) {
  const real = performance.now();
  since0 = { clock: clock(real), real };
  tempo = at;
}

function frame(due: number) {
  raf = 0;
  const now = clock(due);
  const dt = clamp((now - last) / 1000, 0.001, 0.05);
  last = now;
  if (!hand || !job) return;
  const { act, amount, ms, w } = job;
  const before = at;
  let high = 0.16; // how far the finger stands off the window
  let lean = 0.24; // how steeply the hand stands
  let fist = 0.82;
  let spin = 0;
  let nip = 0; // how far thumb and finger are around something
  let turned = 0;
  let pose: Hand["pose"] = "point";
  hand.taps.fill(0);
  if (leaving) {
    // A short wave when a piece of work is done, then off.
    const farewell = goodbye || job.sign ? (job.sign ?? leavingSign) : null;
    const wave = farewell ? 1250 : 0;
    // A frame's time is when it was due, which may be before the goodbye was said.
    const since = Math.max(0, now - leaving);
    if (since < wave) {
      const up = ease(part(since, 0, 260));
      at = { x: from.x + 10, y: from.y - 34 * up };
      high = 0.2 + 0.7 * up;
      lean = 0.05;
      const { roll: turn, twist: tip, pose: shape } = SIGNS[farewell!];
      pose = shape;
      hand.curls = SIGNS[farewell!].curls;
      hand.fan = SIGNS[farewell!].fan;
      hand.ring = farewell === "ok" ? up : 0;
      turned = tip * up;
      // A wave waves, a call wobbles, the others bounce once so that nobody misses them.
      spin = turn * up + (farewell === "wave" ? Math.sin(since / 62) * 0.36 : farewell === "call" ? Math.sin(since / 48) * 0.13 : 0);
      if (farewell !== "wave") at.y -= Math.sin(Math.PI * part(since, 320, 620)) * 16;
    } else {
      hand.curls = null;
      hand.fan = hand.ring = 0;
      const t = part(since, wave, wave + 430);
      const out = outside(from.x, from.y);
      const k = t * t * (2.2 * t - 1.2); // draws back before it goes
      at = { x: mix(from.x + (wave ? 10 : 0), out.x, k), y: mix(from.y - (wave ? 34 : 0), out.y, k) };
      high = 0.7;
      fist = 0.35;
      if (t === 1) {
        hand.setVisible(false);
        label(undefined);
        draw();
        tell({ gone: true, seq: job.seq });
        job = null;
        handled = 0;
        return;
      }
    }
  } else if (!arrived && act === "slide") {
    // Pushes something along the table: the finger stays down.
    const t = clamp((now - begun) / Math.max(1, ms), 0, 1);
    const k = ease(t);
    at = { x: mix(from.x, job.x, k), y: mix(from.y, job.y, k) };
    high = 0.05 + Math.sin(Math.PI * t) * 0.1;
    lean = 0.34;
    fist = 0.9;
    pose = "pinch";
    if (job.smash) {
      const up = part(t, 0.12, 0.62);
      const fall = part(t, 0.78, 1);
      high = mix(0.05 + ease(up) * 1.5, -0.04, fall * fall * fall);
      lean = 0.2 + up * 0.5 - fall * 0.7;
      fist = 1;
      pose = up > 0.4 ? "fist" : "pinch";
      if (fall > 0) height3d.value = mix(height3d.value, high, 0.8);
    }
    if (t === 1) {
      if (job.smash) smash(job.x, job.y, job.smash);
      arrived = now;
      tell({ arrived: job.seq });
      twist.kick(3.2);
      flopX.kick(speed.x > 0 ? 6 : -6);
    }
  } else if (!arrived) {
    // On its way in a bow, a wind-up above the control, and down. It arrives when it touches.
    const t = clamp((now - begun) / Math.max(1, ms), 0, 1);
    const k = ease(part(t, 0, 0.74));
    const [dx, dy] = [job.x - from.x, job.y - from.y];
    const far = Math.hypot(dx, dy) || 1;
    const bow = Math.sin(Math.PI * k) * Math.min(90, far * 0.16) * (dx >= 0 ? 1 : -1);
    const wind = part(t, 0.6, 0.86);
    const strike = part(t, 0.86, 1);
    at = { x: from.x + dx * k + (dy / far) * bow, y: from.y + dy * k - (dx / far) * bow + Math.sin(Math.PI * wind) * 7 };
    high = Math.sin(Math.PI * part(t, 0, 0.7)) * 0.55 + 0.2 + wind * 0.32;
    lean = 0.2 + wind * 0.34;
    // Flies with an open hand and makes the pointing finger on the way down.
    fist = 0.02 + ease(part(t, 0.5, 0.8)) * 0.98;
    if (job.smash) {
      high += wind * 1.1;
      pose = wind > 0.3 ? "fist" : pose;
    }
    if (act === "call") {
      // Comes with the sign and touches nothing.
      const up = ease(part(t, 0.35, 0.9));
      hand.curls = SIGNS.call.curls;
      hand.fan = SIGNS.call.fan;
      pose = up > 0 ? "call" : pose;
      spin = SIGNS.call.roll * up;
      high = mix(high, 0.8, up);
      lean = mix(lean, 0.05, up);
    } else if (act === "throw") {
      // Comes as a fist and says nothing yet.
      hand.curls = SIGNS.rock.curls;
      hand.fan = 0;
      pose = "fist";
      fist = 1;
      high = 0.5;
      lean = 0.1;
    } else if (act === "pinch") {
      // Comes down with thumb and finger wide open around the thing.
      const open = part(t, 0.35, 0.8);
      pose = open > 0 ? "ok" : pose;
      hand.curls = PINCH;
      hand.fan = 0.22 * open;
      nip = open;
      high = mix(high, 0.02, strike * strike);
      lean = mix(lean, 0.12, open);
    } else if (strike > 0 && act !== "hover") {
      high = mix(job.smash ? 1.6 : 0.52, -0.02, strike ** (job.smash ? 3 : 2));
      lean = mix(0.54, 0.1, strike);
      fist = 1;
      pose = job.smash ? "fist" : "press";
      height3d.value = mix(height3d.value, high, 0.75);
    }
    if (t === 1) {
      arrived = now;
      handled++;
      if (job.smash) smash(job.x, job.y, job.smash);
      tell({ arrived: job.seq });
      twist.kick(act === "toggle" ? -5 : 2.2);
      roll.kick(act === "toggle" ? 5.5 : dx >= 0 ? -1.6 : 1.6);
      flopX.kick(dx >= 0 ? 7 : -7);
    }
  } else {
    const since = now - arrived;
    at = { x: job.x, y: job.y };
    if (act === "call") {
      // Shakes like a receiver, rests a moment, and again, until the ringing ends.
      const ring = (since % 2100) / 1000;
      const shake = part(ring, 0, 0.15) * (1 - part(ring, 1.15, 1.35));
      pose = "call";
      high = 0.8;
      lean = 0.05;
      spin = SIGNS.call.roll + Math.sin(now / 38) * 0.16 * shake;
      at.y -= Math.abs(Math.sin(now / 150)) * 7 * shake;
    } else if (act === "throw") {
      // Three beats with the fist, and on the last one it opens.
      const beat = Math.floor(since / THROW);
      const shape = SIGNS[beat < 3 ? "rock" : (job.sign ?? "rock")];
      const swing = beat < 3 ? Math.sin(Math.PI * ((since % THROW) / THROW)) : 0;
      const inwards = edge.x < 0 ? 1 : -1;
      const snap = beat < 3 ? 0 : Math.exp(-(since - 3 * THROW) / 90);
      hand.curls = shape.curls;
      hand.fan = shape.fan;
      pose = shape.pose;
      fist = beat < 3 || shape === SIGNS.rock ? 1 : 0;
      at.y -= swing * 84;
      at.x += inwards * snap * 26;
      high = 0.5 + swing * 0.5;
      lean = 0.1;
      spin = inwards * swing * 0.12;
      const t = since - 3 * THROW - 620;
      if (t > 0 && job.won === 1) {
        // Goes for the other hand: scissors snip, a rock knocks twice, paper lies down on the rock.
        const near = ease(part(t, 0, 150)) * (1 - ease(part(t, 780, 1150)));
        at.x += inwards * near * 158;
        if (job.sign === "scissors") hand.fan = mix(shape.fan, 0.04 + 0.42 * Math.abs(Math.cos(t / 62)), near);
        else if (job.sign === "rock") at.x += inwards * near * (40 - 80 * Math.abs(Math.sin((Math.PI * Math.min(t, 640)) / 320)));
        else {
          at.x += inwards * near * 60;
          at.y -= Math.sin(Math.PI * part(t, 0, 260)) * 70;
        }
      } else if (t > 130 && job.won === -1) {
        const hit = ease(part(t, 130, 330));
        at.x -= inwards * hit * 30;
        at.y += hit * 26 + Math.sin(now / 16) * 5 * (1 - part(t, 130, 800));
        spin -= inwards * hit * 0.2;
      }
    } else if (act === "wait") {
      // The other one is thinking.
      pose = "rest";
      fist = 0.3;
      high = 0.24;
      at.x += Math.sin(now / 1300) * 5;
      const beat = Math.max(0, Math.sin(now / 1700)) > 0.25 ? 1 : 0.15;
      hand.taps.forEach((_, i) => (hand!.taps[i] = Math.max(0, Math.sin(now / 95 - i * 0.95)) ** 4 * beat));
    } else if (act === "win") {
      // Two pumps of the fist, then a wave to the loser.
      const pump = part(since, 0, 900);
      fist = since < 900 ? 1 : 0;
      pose = since < 900 ? "rest" : "point";
      at.y -= Math.abs(Math.sin(pump * Math.PI * 2)) * 46;
      high = 0.5 + Math.abs(Math.sin(pump * Math.PI * 2)) * 0.5;
      if (since >= 900) spin = Math.sin((since - 900) / 62) * 0.36;
      lean = 0.05;
    } else if (act === "lose") {
      // Bangs the table three times and goes limp.
      const bang = since / 230;
      const up = bang < 3 ? Math.abs(Math.cos((bang % 1) * (Math.PI / 2))) : 0;
      fist = bang < 3 ? 1 : 0.1;
      pose = "rest";
      high = bang < 3 ? 0.04 + up * 1.1 : 0.03;
      at.y -= up * 34;
      if (bang >= 3) {
        spin = 0.42 * ease(part(since, 690, 1200));
        lean = -0.12;
      }
    } else if (act === "pinch") {
      // Closes on it and carries it; let go, the fingers spring open and it waits right there.
      pose = "ok";
      nip = 1;
      hand.curls = PINCH;
      if (job.hold) {
        hand.ring = 1;
        hand.fan = 0.12;
        high = 0.03 + 0.1 * part(since, 90, 260);
        lean = 0.12;
        if (trail) at = { ...trail };
      } else {
        const loose = ease(part(since, 0, 170));
        hand.ring = 0;
        hand.fan = 0.12 + 0.2 * Math.sin(Math.PI * part(since, 0, 340));
        high = 0.1 + 0.3 * loose;
        lean = 0.2;
        if (since > 420) {
          pose = "rest";
          hand.curls = null;
          hand.fan = 0;
          fist = 0.3;
          high = 0.24;
        }
      }
    } else if (act === "hover") {
      high = 0.3;
      fist = 0.95;
    } else if ((since < 95 || job.hold) && act !== "type") {
      if (job.smash) at.y += Math.sin(since / 7) * 3;
      high = 0;
      pose = "press";
      fist = 1;
    }
    if (act === "toggle") {
      // Flicks the tick into its box.
      const flick = Math.sin(Math.PI * part(since, 60, 330));
      at = { x: job.x + flick * 13, y: job.y - flick * 11 };
      fist = 1 - flick * 0.7;
    } else if (act === "type") {
      const taps = clamp(amount, 2, job.letter ? 200 : 12);
      const beat = job.beat ?? BEAT;
      const n = Math.floor(since / beat);
      const along = clamp(amount * (job.letter ?? LETTER), 14, Math.max(14, w - 28));
      if (job.hold || n < taps) {
        // Index and the others take turns, like somebody who types with half a hand.
        const down = Math.sin(((since % beat) / beat) * Math.PI);
        const finger = [0, 2, 1, 3, 2, 0, 1, 3][n % 8];
        if (finger === 0) {
          high = 0.2 - down * 0.24;
          pose = down > 0.5 ? "press" : "point";
        } else hand.taps[finger - 1] = down;
        fist = 0.12;
        lean = 0.42;
        spin = Math.sin(n * 2.1) * 0.05;
        at = { x: job.x + along * Math.min(1, n / taps), y: job.y + Math.sin(n * 1.7) * 2 };
      } else at = { x: job.x + along * (job.far ?? 1), y: job.y + 2 };
    } else if (act === "scroll") {
      const push = ease(part(since, 0, job.push ?? 340));
      const most = job.push ? SWING : 110;
      at.y -= Math.sign(amount || 1) * Math.min(most, Math.abs(amount)) * push;
      if (job.across) at.x -= Math.sign(job.across) * Math.min(most, Math.abs(job.across)) * push;
      high = push < 1 ? 0.02 : 0.2;
      fist = 0.5;
    }
    const idle = job.hold ? 0 : since - (act === "type" ? clamp(amount, 2, job.letter ? 200 : 12) * (job.beat ?? BEAT) : Math.max(330, job.push ?? 0));
    const stays = act === "throw" || act === "call" || act === "wait" || act === "lose" || act === "win" || act === "grab" || act === "pinch";
    if (idle > 260 && !stays) {
      // Waits for the next step: a little back, fingers drumming on the window.
      const away = ease(part(idle, 260, 560));
      at = { x: at.x + away * 14, y: at.y + away * 20 };
      pose = "rest";
      fist = 0.2;
      hand.taps.forEach((_, i) => (hand!.taps[i] = Math.max(0, Math.sin(now / 95 - i * 0.95)) ** 4 * away));
    }
    if (act === "grab" && since > 60) {
      pose = "pinch";
      high = 0.05;
      if (trail) {
        const near = 1 - Math.exp(-dt * 26);
        at = { x: mix(before.x, trail.x, near), y: mix(before.y, trail.y, near) };
      }
    }
    if (!job.stay && idle > (act === "win" ? 2300 : act === "lose" ? 3400 : act === "call" ? Infinity : stays && act !== "pinch" ? 60000 : REST)) {
      from = { ...at };
      leaving = now;
      goodbye = handled > 2 && !stays;
      leavingSign = FAREWELLS[Math.floor(Math.random() * FAREWELLS.length)];
    }
  }
  // The wrist trails the finger, and the arm trails the wrist.
  const pace = 1 - Math.exp(-dt * 22);
  speed = { x: mix(speed.x, (at.x - before.x) / dt, pace), y: mix(speed.y, (at.y - before.y) / dt, pace) };
  hand.roll = roll.to(clamp(speed.x * 0.0005, -0.6, 0.6) + spin, dt);
  hand.twist = twist.to(clamp(-speed.x * 0.00035, -0.45, 0.45) + turned, dt);
  hand.tilt = tilt.to(lean, dt);
  hand.curl = clamp(curl.to(fist, dt), -0.1, 1.1);
  hand.pose = pose;
  hand.flop.set(flopX.to(clamp(-speed.x * 0.0022, -3.4, 3.4) + Math.sin(now / 900) * 0.12, dt), flopY.to(clamp(speed.y * 0.0014, -2, 2), dt));
  const [x, y] = [at.x - width / 2, height / 2 - at.y];
  // What it pinches lies where thumb and finger meet, not under the stretched finger.
  pinched += (nip - pinched) * (1 - Math.exp(-dt * 13));
  const turnedBy = hand.group.rotation.z;
  const [nipX, nipY] = [NIP.x * Math.cos(turnedBy) - NIP.y * Math.sin(turnedBy), NIP.x * Math.sin(turnedBy) + NIP.y * Math.cos(turnedBy)];
  hand.tip.set((x + 2) / px - nipX * pinched, (y - 2) / px - nipY * pinched, height3d.to(high, dt) + 0.02);
  const reach = 560;
  hand.anchor.set(
    (edge.x ? edge.x * (width / 2 + reach) : job.along !== undefined ? (job.along - 0.5) * width : x * 0.72 + 90) / px,
    (edge.y ? -edge.y * (height / 2 + reach) : y * 0.72 - 110) / px,
    1.5,
  );
  hand.inward.set(-edge.x, edge.y);
  aftermath(dt);
  hand.setVisible(true);
  hand.update(dt, now / 1000);
  label(job.name);
  draw();
  raf = requestAnimationFrame(frame);
}

/** The page has done what the finger was down for. */
function lift() {
  if (!job?.hold) return;
  job.hold = false;
  if (!arrived) {
    // The page answered while the hand was still on its way. Don't start a late grab or type.
    job.act = "hover";
    // Nor finish a pinch: its fingers were already on their way.
    hand!.curls = null;
    hand!.fan = 0;
    return;
  }
  const now = clock();
  const beat = job.beat ?? BEAT;
  if (job.act === "type") {
    const taps = clamp(job.amount, 2, job.letter ? 200 : 12);
    job.far = Math.min(1, Math.floor((now - arrived) / beat) / taps);
    arrived = now - taps * beat;
  } else if (job.act === "scroll") arrived = now - Math.max(now - arrived, job.push ?? 340);
  else {
    // What it carried stays where it let go.
    if (job.act === "pinch") {
      // The last place may have come after the last frame.
      Object.assign(job, trail ?? { x: at.x, y: at.y });
      arrived = now;
      return;
    }
    if (job.act === "grab") Object.assign(job, { act: "press", x: at.x, y: at.y });
    arrived = now - (job.act === "toggle" ? 60 : 95);
  }
}

/** Pulls a hand along with what it holds. */
function follow(x: number, y: number) {
  if ((job?.act === "grab" || job?.act === "pinch") && job.hold) trail = { x, y };
}

/** No further act will come: it leaves after its usual rest. */
function free() {
  lift();
  if (job) job.stay = false;
}

/** The signs a hand can make: fingers and how the hand turns. */
const SIGNS = {
  wave: { pose: "point", curls: [0, 0, 0], fan: 0.14, roll: 0, twist: 0 },
  thumb: { pose: "thumb", curls: [1, 1, 1], fan: 0, roll: -1.2, twist: 0 },
  peace: { pose: "peace", curls: [0, 1, 1], fan: 0.34, roll: 0, twist: 0 },
  ok: { pose: "ok", curls: [0, 0, 0], fan: 0.2, roll: 0.12, twist: 0 },
  call: { pose: "call", curls: [1, 1, 0], fan: 0.3, roll: 0.5, twist: 0 },
  fist: { pose: "fist", curls: [1, 1, 1], fan: 0, roll: 0, twist: 0 },
  // What two hands can throw.
  rock: { pose: "fist", curls: [1, 1, 1], fan: 0, roll: 0, twist: 0 },
  paper: { pose: "point", curls: [0, 0, 0], fan: 0.12, roll: 0, twist: 0 },
  scissors: { pose: "peace", curls: [0, 1, 1], fan: 0.42, roll: 0, twist: 0 },
} as const satisfies Record<string, { pose: Hand["pose"]; curls: readonly [number, number, number]; fan: number; roll: number; twist: number }>;
type Sign = keyof typeof SIGNS;

function sign(name: Sign) {
  const { pose, curls, fan } = SIGNS[name];
  hand!.pose = pose;
  hand!.curls = curls;
  hand!.fan = fan;
  hand!.ring = name === "ok" ? 1 : 0;
}

/** One sign as a still picture, to look at while shaping it. */
function still(name: Sign, colour: keyof typeof STOCK) {
  fold(colour);
  hand!.tip.set(0, 2, 0.5);
  hand!.anchor.set(0.6, -9, 1.5);
  hand!.inward.set(0, 1);
  hand!.tilt = 0.15;
  hand!.roll = SIGNS[name].roll;
  hand!.twist = SIGNS[name].twist;
  sign(name);
  for (let i = 0; i < 60; i++) hand!.update(0.05, 0);
  hand!.setVisible(true);
  draw();
}

/* ---------- the fingerskater ---------- */

/** A window's upper edge, or whatever else one can roll along. */
interface Top {
  x: number;
  y: number;
  w: number;
}

const DECK = 74;

/** A paper board under two fingers, seen from the side. Its origin is the middle of the deck. */
function skateboard(colour: string): { root: THREE.Group; wheels: THREE.Mesh[] } {
  const root = new THREE.Group();
  const paper = (base: string) => {
    const material = paperMaterial(null);
    material.color.set(base);
    return material;
  };
  const piece = (geometry: THREE.BufferGeometry, base: string, x: number, y: number, z = 0) => {
    const mesh = new THREE.Mesh(geometry, paper(base));
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  };
  // A bent sheet: flat in the middle, nose and tail turned up.
  const side = new THREE.Shape();
  side.moveTo(-DECK / 2, 9);
  side.quadraticCurveTo(-DECK / 2 + 9, 0, -DECK / 2 + 17, 0);
  side.lineTo(DECK / 2 - 17, 0);
  side.quadraticCurveTo(DECK / 2 - 9, 0, DECK / 2, 9);
  side.lineTo(DECK / 2 + 1, 13);
  side.quadraticCurveTo(DECK / 2 - 8, 4.5, DECK / 2 - 17, 4.5);
  side.lineTo(-DECK / 2 + 17, 4.5);
  side.quadraticCurveTo(-DECK / 2 + 8, 4.5, -DECK / 2 - 1, 13);
  const deck = new THREE.ExtrudeGeometry(side, { depth: 26, bevelEnabled: false, curveSegments: 8 });
  deck.translate(0, 0, -13);
  piece(deck, colour, 0, 0);
  const grip = piece(new THREE.BoxGeometry(DECK - 34, 0.8, 24), "#2b2d33", 0, 5);
  grip.castShadow = false;
  const wheels: THREE.Mesh[] = [];
  for (const x of [-21, 21]) {
    piece(new THREE.BoxGeometry(9, 5, 18), "#c9c4b5", x, -2.5);
    for (const z of [-12, 12]) {
      const wheel = new THREE.CylinderGeometry(6, 6, 6, 9);
      wheel.rotateX(Math.PI / 2);
      wheels.push(piece(wheel, "#fbfaf6", x, -6, z));
    }
  }
  return { root, wheels };
}

/** Distance from the middle of the deck down to what it rolls on. */
const ROLL = 12;
const RIDE = 430; // px per second
const FALL = 2300;

const ride = {
  board: null as ReturnType<typeof skateboard> | null,
  tops: [] as Top[],
  /** which edge it rolls on, or -1 in the air */
  on: -1,
  x: 0,
  y: 0,
  vy: 0,
  way: 1,
  flip: 0,
  flips: 0,
  turn: 0,
  crouch: 0,
  since: 0,
  live: false,
  airborne: 0,
  aim: 0,
  from: 0,
  laps: 0,
  /** stays on its one edge: once there, once back, and up again */
  home: false,
  leaves: 0,
  /** how far behind the arm hangs; it swings over in a kick turn */
  arm: 0,
};

/** Rolls along the upper edges of the windows from one side to the other and hops the gaps. */
function skate(options: { colour: keyof typeof STOCK; tops: Top[]; way?: 1 | -1; home?: boolean }) {
  const way = options.way ?? 1;
  // Only edges that can be reached and that leave room for the arm above them.
  const tops = options.tops.filter((top) => top.w > 120 && top.y > 60 && top.y < height - 40).sort((a, b) => (a.x - b.x) * way);
  if (!tops.length) return;
  px = HAND_PX;
  root.scale.setScalar(px);
  fold(options.colour);
  if (raf) cancelAnimationFrame(raf);
  job = null;
  const board = (ride.board ??= skateboard(options.colour === "coral" ? STOCK.blue.base : STOCK.coral.base));
  if (!board.root.parent) scene.add(board.root);
  const first = tops[0];
  Object.assign(ride, { tops, way, on: 0, x: way > 0 ? first.x + 46 : first.x + first.w - 46, y: first.y - ROLL, vy: 0, flip: 0, flips: 0, turn: 0, crouch: 0, since: 0, live: true, airborne: 0, laps: 0, home: options.home ?? false, leaves: 0, arm: way * 150 });
  leaving = arrived = 0;
  last = performance.now();
  raf = requestAnimationFrame(roll_);
}

/** Jumps from where it is so that it comes down at (x, y). */
function ollie(x: number, y: number) {
  const up = Math.min(ride.y, y) - 74;
  const rise = Math.sqrt(2 * FALL * (ride.y - up));
  const time = rise / FALL + Math.sqrt((2 * (y - up)) / FALL);
  ride.vy = -rise;
  ride.on = -1;
  ride.aim = (x - ride.x) / time;
  ride.airborne = time;
  ride.from = time;
  ride.flips = time > 0.5 ? 1 : 0;
}

function roll_(now: number) {
  raf = 0;
  const dt = clamp((now - last) / 1000, 0.001, 0.034);
  last = now;
  if (!ride.live || !hand || !ride.board) return;
  ride.since += dt;
  const { tops, way } = ride;
  let speed = 0;
  let tilted = 0;
  if (ride.on >= 0) {
    const top = tops[ride.on];
    speed = RIDE * Math.min(1, ride.since * 2.2 + 0.25);
    ride.x += speed * way * dt;
    ride.y = top.y - ROLL;
    const left = way > 0 ? top.x + top.w - ride.x : ride.x - top.x;
    // Goes down on its knees before the edge.
    ride.crouch += ((left < 120 ? 1 : 0) - ride.crouch) * Math.min(1, dt * 11);
    if (ride.home) {
      if (left < 60 && !ride.leaves) {
        // A kick turn at the end of the edge, and after the way back it is lifted off.
        if (++ride.laps < 2) Object.assign(ride, { way: -way, since: 0.12, crouch: 1.2 });
        else ride.leaves = 0.001;
      }
    } else if (left < 26) {
      const next = tops.findIndex((other, i) => i > ride.on && (way > 0 ? other.x + other.w - 60 > ride.x : other.x + 60 < ride.x));
      if (next < 0) {
        // The last edge: off the screen with a big one.
        ollie(ride.x + way * 420, height + 160);
        ride.laps = 1;
      } else {
        const to = tops[next];
        const land = way > 0 ? Math.max(to.x + 44, ride.x + 90) : Math.min(to.x + to.w - 44, ride.x - 90);
        ollie(land, to.y - ROLL);
        ride.laps = 0;
        ride.turn = next;
      }
    }
  } else {
    ride.airborne -= dt;
    const t = 1 - ride.airborne / ride.from;
    ride.vy += FALL * dt;
    ride.x += ride.aim * dt;
    ride.y += ride.vy * dt;
    speed = Math.abs(ride.aim);
    ride.crouch *= Math.exp(-dt * 7);
    // Nose up when it leaves, level when it lands, and once round its long side in between.
    tilted = Math.sin(clamp(t, 0, 1) * Math.PI) * 0.42 * (t < 0.55 ? 1 : 0.35);
    ride.flip = ride.flips * ease(part(t, 0.12, 0.82)) * Math.PI * 2;
    if (ride.airborne <= 0 && !ride.laps) {
      ride.on = ride.turn;
      ride.y = tops[ride.on].y - ROLL;
      ride.flip = 0;
      ride.crouch = 1.25;
      if (quake.since < 0) scraps.slice(0, 7).forEach((scrap) => {
        Object.assign(scrap, { x: ride.x - way * 10, y: ride.y + ROLL, z: 8, vx: -way * (60 + Math.random() * 160), vy: -120 - Math.random() * 160, vz: 60, spin: 14 });
        scrap.material.color.set(STOCK.white.base);
        scrap.mesh.scale.setScalar(3 + Math.random() * 3);
        scrap.mesh.visible = true;
      });
    }
    if (ride.y > height + 120) {
      ride.live = false;
      ride.board.root.visible = false;
      hand.setVisible(false);
      label(undefined);
      hand.curls = null;
      hand.fan = 0;
      draw();
      tell({ gone: true });
      return;
    }
  }
  if (ride.leaves) {
    ride.leaves += dt;
    ride.y = tops[0].y - ROLL - (ride.leaves * 26) ** 2;
    if (ride.y < -260) {
      getOff();
      tell({ gone: true });
      return;
    }
  }
  const { root: deck, wheels } = ride.board;
  deck.visible = true;
  deck.position.set(ride.x - width / 2, height / 2 - ride.y, 10);
  deck.rotation.set(ride.flip, 0.16 * way, tilted * way);
  for (const wheel of wheels) wheel.rotation.z -= (speed * way * dt) / 6;
  // Two fingers stand on the deck: the index in front, the middle one behind. In a flip they lift off and catch it.
  const lifted = ride.on < 0 && ride.flips ? Math.sin(Math.PI * part(1 - ride.airborne / ride.from, 0.1, 0.86)) * 26 : 0;
  const push = ride.on >= 0 && ride.since < 1.1 ? Math.max(0, Math.sin(ride.since * 11)) : 0;
  hand.pose = "peace";
  hand.curls = [push * 0.35 + ride.crouch * 0.1, 1, 1];
  hand.fan = 0.42;
  hand.tilt = tilt.to(0.1 + ride.crouch * 0.42, dt);
  hand.twist = twist.to(-0.25 * way, dt);
  hand.follow = 1;
  hand.roll = roll.to(way * (0.13 - speed * 0.00012) - tilted * way * 0.5, dt);
  ride.arm += (way * 150 - ride.arm) * Math.min(1, dt * 7);
  hand.tip.set((ride.x + ride.arm * 0.08 - width / 2) / px, (height / 2 - ride.y + 7 + lifted - ride.crouch * 3) / px, 0.2);
  // The arm hangs from above and trails behind.
  hand.anchor.set((ride.x - ride.arm - width / 2) / px, (height / 2 + 620) / px, 1.7);
  hand.inward.set(0, -1);
  hand.flop.set(flopX.to(-way * clamp(speed * 0.003, 0, 2), dt), 0);
  aftermath(dt);
  hand.setVisible(true);
  hand.update(dt, now / 1000);
  label(job?.name);
  draw();
  raf = requestAnimationFrame(roll_);
}

/** For a ride that somebody interrupts. */
function stop() {
  if (!ride.live) return;
  getOff();
  tell({ gone: true });
}

Object.assign(window, { paperSkate: skate, paperStop: stop, paperGo: go, paperLift: lift, paperFollow: follow, paperFree: free, paperWarm: warm, paperStill: still, paperShot: shot });
tell({ ready: true });
