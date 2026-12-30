import {
  chooseVessel as selectCapacity,
  skins,
  vessels,
} from "../shared/vessels.ts";
import type {
  SkinId,
  VesselId as ProjectId,
  VesselDefinition as ProjectVessel,
} from "../shared/vessels";

export { vessels, skins };

// Only the personal picker and renderer know these extra colours. Project
// edits keep using the shared registry and its original wire IDs.
export type PersonalSkinId = SkinId | "latte";
type PersonalSkin = Omit<(typeof skins)[number], "id"> & { id: PersonalSkinId };
export const personalSkins: PersonalSkin[] = [
  ...skins,
  {
    id: "latte",
    name: "深烘拿铁",
    color: "#a35b36",
    deep: "#432117",
    light: "#ffe1b8",
    description: "深烘咖啡棕，浮着一层焦糖奶沫",
  },
];
export type { GlassDetail } from "../shared/vessels";

// A personal shape changes the optics and rigid-body geometry only. Project
// settings, automatic growth and the wire ID stay in the shared registry.
type LocalId = "flask" | "carafe" | "tumbler" | "jar";
export type VesselId = ProjectId | LocalId;
export type VesselDefinition = ProjectVessel & {
  styleId: VesselId;
  lip?: string;
};
type Shape = Omit<VesselDefinition, "id" | "capacity" | "styleId"> & {
  id: LocalId;
};

// Clockwise inner wall. Matter centres its 8-unit rails on these points.
// Keep the rails inside the glass, independent of the smooth visual clip.
function chamber(right: [number, number][]): ProjectVessel["chamber"] {
  const left = right
    .slice(0, -1)
    .map(([x, y]): [number, number] => [500 - x, y]);
  return [left[0], ...right, ...left.slice(1).reverse()];
}
const shapes: Shape[] = [
  {
    id: "flask",
    name: "锥形烧瓶",
    caption: "细长瓶颈，斜壁平底",
    path: "M209 72 Q250 59 291 72 L291 173 Q291 183 300 198 L408 381 Q430 420 386 427 Q250 444 114 427 Q70 420 92 381 L200 198 Q209 183 209 173Z",
    top: 78,
    bottom: 428,
    left: 85,
    right: 415,
    rim: { cx: 250, cy: 72, rx: 41, ry: 9 },
    spawn: { x: 250, y: 241, spread: 56, gap: 49 },
    chamber: chamber([
      [285, 78],
      [285, 174],
      [288, 189],
      [295, 201],
      [402, 383],
      [407, 396],
      [406, 406],
      [397, 416],
      [384, 420],
      [320, 426],
      [250, 428],
    ]),
  },
  {
    id: "carafe",
    name: "手冲分享壶",
    caption: "弧形收腰，微微外撇的壶嘴",
    path: "M147 97 Q169 94 183 88 C225 76 330 82 332 99 C320 139 301 163 301 195 C301 258 407 288 407 363 Q407 412 351 426 Q250 449 149 426 Q93 412 93 363 C93 288 199 258 199 195 C199 159 174 118 147 97Z",
    lip: "M147 97 Q169 94 183 88 C225 76 330 82 332 99 C332 117 216 120 184 108 Q168 100 147 97Z",
    top: 106,
    bottom: 430,
    left: 93,
    right: 407,
    spawn: { x: 250, y: 249, spread: 57, gap: 48 },
    chamber: chamber([
      [322, 106],
      [309, 137],
      [298, 166],
      [295, 193],
      [297, 211],
      [306, 231],
      [324, 253],
      [360, 286],
      [382, 311],
      [396, 338],
      [401, 363],
      [398, 383],
      [388, 399],
      [372, 411],
      [350, 419],
      [306, 427],
      [250, 430],
    ]),
  },
  {
    id: "tumbler",
    name: "厚底直杯",
    caption: "平直杯壁，厚实透亮的杯底",
    path: "M117 157 C117 124 383 124 383 157 L378 389 Q378 414 358 424 C323 442 177 442 142 424 Q122 414 122 389Z",
    top: 163,
    bottom: 410,
    left: 117,
    right: 383,
    rim: { cx: 250, cy: 157, rx: 133, ry: 25 },
    spawn: { x: 250, y: 208, spread: 86, gap: 50 },
    chamber: chamber([
      [376, 163],
      [371, 379],
      [367, 391],
      [355, 399],
      [324, 406],
      [288, 409],
      [250, 410],
    ]),
    ribs: ["M123 382 Q123 413 250 415 Q377 413 377 382"],
  },
  {
    id: "jar",
    name: "圆肩玻璃罐",
    caption: "宽口短颈，圆肩过渡到直壁",
    path: "M146 103 C146 76 354 76 354 103 L354 135 C354 153 394 149 394 201 L394 374 Q394 417 352 427 Q250 447 148 427 Q106 417 106 374 L106 201 C106 149 146 153 146 135Z",
    top: 109,
    bottom: 429,
    left: 106,
    right: 394,
    rim: { cx: 250, cy: 103, rx: 104, ry: 20 },
    spawn: { x: 250, y: 178, spread: 88, gap: 53 },
    chamber: chamber([
      [347, 109],
      [347, 135],
      [351, 145],
      [375, 162],
      [384, 177],
      [387, 201],
      [387, 374],
      [384, 391],
      [377, 404],
      [366, 413],
      [350, 420],
      [300, 427],
      [250, 429],
    ]),
  },
];
export const personalVessels = [...vessels, ...shapes];

// Preview balances may include a fraction of a cent from the level slider.
function safeBalance(balance: number) {
  return Number.isFinite(balance) &&
    balance > 0 &&
    balance <= Number.MAX_SAFE_INTEGER
    ? balance
    : 0;
}
export function levelRatio(balance: number, goal: number) {
  return Number.isSafeInteger(goal) && goal > 0
    ? safeBalance(balance) / goal
    : 0;
}

export function chooseVessel(
  goal: number,
  balance: number,
  style: VesselId | "auto" = "auto",
): VesselDefinition {
  const local = shapes.find((v) => v.id === style);
  const project = selectCapacity(
    Number.isSafeInteger(goal) && goal > 0 ? goal : 1,
    safeBalance(balance),
    vessels.find((v) => v.id === style)?.id,
  );
  if (!local) return { ...project, styleId: project.id };
  const { id, ...geometry } = local;
  return {
    ...geometry,
    styleId: id,
    id: project.id,
    capacity: project.capacity,
  };
}
