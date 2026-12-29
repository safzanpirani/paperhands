import * as THREE from "three";

type Piece = { kind: string; text: string };
import { createDart, FLAT, sheetUvs, writePose, type DartPose, type FoldedSheet } from "./paper-fold";

export interface Stock {
  base: string;
  /** dashed fold lines and light prints */
  line: string;
  ink: string;
}

export const STOCK = {
  white: { base: "#fdfcf8", line: "rgba(27,102,219,.42)", ink: "#222222" },
  blue: { base: "#4c8df6", line: "rgba(255,255,255,.62)", ink: "#0d2a5e" },
  yellow: { base: "#f6bf45", line: "rgba(255,255,255,.72)", ink: "#4d3200" },
  green: { base: "#6cc095", line: "rgba(255,255,255,.7)", ink: "#0e3d27" },
  coral: { base: "#f0684a", line: "rgba(255,255,255,.7)", ink: "#ffffff" },
  kraft: { base: "#d8b98d", line: "rgba(255,255,255,.55)", ink: "#4a3418" },
} satisfies Record<string, Stock>;

/** Shared by every sheet: how much light comes through the paper. */
export const PAPER_GLOW = { value: 0.09 };
/** The same for sheets that stand for a lit screen; they stay readable in the dark. */
export const SCREEN_GLOW = { value: 0.14 };

const PX = 230;
let fibres: HTMLCanvasElement | null = null;

function fibreTile(): HTMLCanvasElement {
  if (fibres) return fibres;
  fibres = document.createElement("canvas");
  fibres.width = fibres.height = 320;
  const ctx = fibres.getContext("2d")!;
  for (let i = 0; i < 900; i++) {
    const x = Math.random() * 320;
    const y = Math.random() * 320;
    const turn = Math.random() * Math.PI * 2;
    const length = 3 + Math.random() * 12;
    ctx.strokeStyle = Math.random() > 0.5 ? "rgba(70,50,20,.045)" : "rgba(255,255,255,.12)";
    ctx.lineWidth = 0.5 + Math.random();
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + Math.cos(turn) * length, y + Math.sin(turn) * length, x + Math.cos(turn + 0.7) * length, y + Math.sin(turn + 0.7) * length);
    ctx.stroke();
  }
  return fibres;
}

export type Draw = (ctx: CanvasRenderingContext2D, width: number, height: number, unit: number) => void;

function finish(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** A printed piece of paper, `width` by `height` world units. */
export function printed(width: number, height: number, stock: Stock, draw?: Draw, creases = true): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(8, Math.round(width * PX));
  canvas.height = Math.max(8, Math.round(height * PX));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = stock.base;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = ctx.createPattern(fibreTile(), "repeat")!;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (creases) {
    // The dashed line of a cut-out sheet, just inside every edge.
    ctx.strokeStyle = stock.line;
    ctx.lineWidth = 2.4;
    ctx.setLineDash([11, 8]);
    ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);
    ctx.setLineDash([]);
  }
  draw?.(ctx, canvas.width, canvas.height, PX);
  return finish(canvas);
}

export function paperMaterial(map: THREE.Texture | null, side: THREE.Side = THREE.DoubleSide, glow = PAPER_GLOW): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ map, side, roughness: 0.96, metalness: 0 });
  // Thin paper glows a little from the light behind it, which keeps white sheets white.
  material.onBeforeCompile = (shader) => {
    shader.uniforms.paperGlow = glow;
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", "uniform float paperGlow;\nvoid main() {")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * paperGlow;");
  };
  return material;
}

export function label(text: string, stock: Stock, font: string, size = 0.6): Draw {
  return (ctx, width, height) => {
    ctx.fillStyle = stock.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `600 ${height * size}px ${font}`;
    const wide = ctx.measureText(text).width;
    if (wide > width * 0.86) ctx.font = `600 ${(height * size * width * 0.86) / wide}px ${font}`;
    ctx.fillText(text, width / 2, height * 0.53);
  };
}

export const SHEET = { width: 1.75, height: 2.3 };
const LOST = "#e4502f";

/** One letter: a sheet with text on the inside that folds into a dart. */
export class Letter {
  readonly group = new THREE.Group();
  private readonly sheet: FoldedSheet = createDart(SHEET.width, SHEET.height);
  private readonly geometry = new THREE.BufferGeometry();
  private readonly canvas = document.createElement("canvas");
  private readonly texture: THREE.CanvasTexture;
  private readonly inside: THREE.MeshStandardMaterial;
  private readonly outside: THREE.MeshStandardMaterial;

  constructor(private readonly font: string, private readonly stock: Stock = STOCK.white) {
    const size = this.sheet.triangles * 9;
    this.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(size), 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(size), 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("uv", new THREE.BufferAttribute(sheetUvs(this.sheet), 2));
    this.canvas.width = 560;
    this.canvas.height = Math.round((560 * SHEET.height) / SHEET.width);
    this.texture = finish(this.canvas);
    // The left half of the net winds the other way round, so both sides draw and the shader picks.
    this.inside = paperMaterial(this.texture);
    this.outside = paperMaterial(printed(SHEET.width, SHEET.height, stock, undefined, false));
    this.splitSides();
    this.write([]);
    this.pose(FLAT);
  }

  /** Two draw groups: facets whose corners run counter-clockwise on the sheet, then the others. */
  private splitSides(): void {
    let vertex = 0;
    for (const { flat } of this.sheet.facets) {
      const [a, b, c] = flat;
      const forward = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]) > 0;
      const count = (flat.length - 2) * 3;
      this.geometry.addGroup(vertex, count, forward ? 0 : 1);
      this.geometry.addGroup(vertex, count, forward ? 2 : 3);
      vertex += count;
    }
    const variant = (material: THREE.MeshStandardMaterial, side: THREE.Side) => {
      const copy = paperMaterial(material.map, side);
      return copy;
    };
    const mesh = new THREE.Mesh(this.geometry, [
      variant(this.inside, THREE.FrontSide),
      variant(this.inside, THREE.BackSide),
      variant(this.outside, THREE.BackSide),
      variant(this.outside, THREE.FrontSide),
    ]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.group.add(mesh);
  }

  pose(pose: DartPose): void {
    const position = this.geometry.getAttribute("position") as THREE.BufferAttribute;
    const normal = this.geometry.getAttribute("normal") as THREE.BufferAttribute;
    writePose(this.sheet, pose, position.array as Float32Array, normal.array as Float32Array);
    position.needsUpdate = true;
    normal.needsUpdate = true;
  }

  /** Print the command. `arrived` prints what is left: gaps where a mark was, swapped words in red. */
  write(pieces: Piece[], arrived = false): void {
    const ctx = this.canvas.getContext("2d")!;
    const { width, height } = this.canvas;
    ctx.fillStyle = this.stock === STOCK.white ? STOCK.white.base : "#fdfcf8";
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = ctx.createPattern(fibreTile(), "repeat")!;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = "rgba(76,148,252,.2)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = 40; x < width; x += 40) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = 40; y < height; y += 40) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();

    const shown = pieces.filter((piece) => !(arrived && piece.kind === "home"));
    const text = (piece: Piece) => (arrived && piece.kind === "swapped" ? (piece.value ?? "") : piece.text);
    const total = shown.reduce((sum, piece) => sum + text(piece).length, 0);
    const columns = total <= 44 ? 11 : total <= 90 ? 15 : 21;
    const advance = (width - 64) / columns;
    const line = advance * 2;
    ctx.font = `600 ${advance / 0.6}px ${this.font}`;
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    let column = 0;
    let row = 0;
    const whole = shown.map(text).join("");
    let index = 0;
    for (const piece of shown) {
      for (const char of text(piece)) {
        // Break between words where a word fits on the next line, inside it where it does not.
        const word = whole[index - 1] === " " ? (/^\S*/.exec(whole.slice(index))?.[0].length ?? 0) : 0;
        index++;
        if (column === columns || (word <= columns && column > 0 && column + word > columns)) {
          column = 0;
          row++;
        }
        if (char === " " && column === 0) continue;
        const x = 32 + column * advance;
        const y = 40 + line * (row + 0.82);
        if (arrived && piece.kind === "stripped") {
          ctx.strokeStyle = LOST;
          ctx.lineWidth = 4;
          ctx.setLineDash([7, 6]);
          ctx.strokeRect(x + advance * 0.12, y - advance * 1.15, advance * 0.76, advance * 1.3);
          ctx.setLineDash([]);
        } else {
          ctx.fillStyle = arrived && piece.kind === "swapped" ? LOST : STOCK.white.ink;
          ctx.fillText(char, x, y);
        }
        column++;
      }
    }
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.texture.dispose();
    this.outside.map?.dispose();
    const mesh = this.group.children[0] as THREE.Mesh;
    for (const material of mesh.material as THREE.Material[]) material.dispose();
    this.inside.dispose();
    this.outside.dispose();
    this.group.removeFromParent();
  }
}
