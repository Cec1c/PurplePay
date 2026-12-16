export type SkinId = "orchid" | "tide" | "amber" | "aurora";
export type VesselId =
  | "cup"
  | "bottle"
  | "reservoir"
  | "cola"
  | "klein"
  | "wine"
  | "coffee"
  | "bowl"
  | "birdbath";
type Ellipse = { cx: number; cy: number; rx: number; ry: number };
export type GlassDetail = {
  path: string;
  outline?: string;
  highlight?: string;
  opening?: Ellipse;
};
export type VesselDefinition = {
  id: VesselId;
  name: string;
  caption: string;
  capacity: number;
  path: string;
  top: number;
  bottom: number;
  left: number;
  right: number;
  scaleOffset?: number;
  rim?: Ellipse;
  chamber: [number, number][];
  automatic?: boolean;
  spawn?: { x: number; y: number; spread: number; gap: number };
  shell?: GlassDetail;
  backGlass?: GlassDetail[];
  frontGlass?: GlassDetail[];
  supports?: GlassDetail[];
  birds?: {
    x: number;
    y: number;
    scale: number;
    mirror?: boolean;
    delay: number;
  }[];
  ribs?: string[];
};
// A new vessel only needs one definition. No payment or ledger logic belongs here.
const vesselDefinitions: VesselDefinition[] = [
  {
    id: "cup",
    name: "微光之杯",
    caption: "从一滴微光开始",
    capacity: 1000000,
    path: "M145 105 C145 78 355 78 355 105 L335 390 Q330 430 250 430 Q170 430 165 390 Z",
    top: 110,
    bottom: 425,
    left: 145,
    right: 355,
    rim: { cx: 250, cy: 105, rx: 105, ry: 22 },
    chamber: [
      [153, 115],
      [347, 115],
      [328, 386],
      [315, 407],
      [285, 419],
      [250, 423],
      [215, 419],
      [185, 407],
      [172, 386],
    ],
  },
  {
    id: "bottle",
    name: "共鸣之瓶",
    caption: "每一份心意，都有回响",
    capacity: 5000000,
    path: "M174 86 Q250 65 326 86 L326 126 Q378 167 378 220 L378 370 Q378 432 250 438 Q122 432 122 370 L122 220 Q122 167 174 126 Z",
    top: 92,
    bottom: 430,
    left: 122,
    right: 378,
    rim: { cx: 250, cy: 86, rx: 76, ry: 17 },
    chamber: [
      [182, 100],
      [318, 100],
      [318, 132],
      [354, 172],
      [370, 220],
      [370, 366],
      [359, 398],
      [320, 419],
      [250, 430],
      [180, 419],
      [141, 398],
      [130, 366],
      [130, 220],
      [146, 172],
      [182, 132],
    ],
  },
  {
    id: "cola",
    name: "可乐瓶",
    caption: "把快乐，装进熟悉的曲线",
    capacity: 5000000,
    automatic: false,
    path: "M224 64 Q250 57 276 64 L276 123 C276 155 314 169 327 208 C342 250 311 284 316 315 C320 345 341 368 336 404 Q334 438 250 441 Q166 438 164 404 C159 368 180 345 184 315 C189 284 158 250 173 208 C186 169 224 155 224 123 Z",
    top: 73,
    bottom: 430,
    left: 163,
    right: 337,
    rim: { cx: 250, cy: 64, rx: 28, ry: 8 },
    spawn: { x: 250, y: 223, spread: 62, gap: 48 },
    chamber: [
      [232, 78],
      [268, 78],
      [268, 126],
      [284, 160],
      [312, 192],
      [323, 225],
      [318, 256],
      [307, 289],
      [308, 319],
      [319, 353],
      [329, 383],
      [326, 407],
      [305, 421],
      [278, 428],
      [250, 432],
      [222, 428],
      [195, 421],
      [174, 407],
      [171, 383],
      [181, 353],
      [192, 319],
      [193, 289],
      [182, 256],
      [177, 225],
      [188, 192],
      [216, 160],
      [232, 126],
    ],
    ribs: [
      "M225 89 Q250 95 275 89",
      "M225 103 Q250 109 275 103",
      "M185 212 Q180 242 191 266",
      "M212 192 Q201 232 210 265",
      "M288 192 Q299 232 290 265",
      "M315 212 Q320 242 309 266",
      "M193 342 Q178 378 187 402",
      "M216 346 Q205 383 213 418",
      "M284 346 Q295 383 287 418",
      "M307 342 Q322 378 313 402",
      "M185 288 Q250 301 315 288",
      "M184 316 Q250 329 316 316",
    ],
  },
  {
    id: "klein",
    name: "克莱因瓶",
    caption: "心意回环，没有终点",
    capacity: 5000000,
    automatic: false,
    path: "M191 198 C146 208 119 254 119 326 C119 398 151 438 242 442 C325 446 359 407 355 341 C353 300 335 276 333 246 L337 201 C300 181 228 180 191 198 Z",
    top: 202,
    bottom: 432,
    left: 119,
    right: 355,
    // One continuous glass shell: the liquid chamber remains independent of
    // the looped neck. Open stroke segments hide the shoulder behind the tube.
    shell: {
      path: "M211 382 Q238 363 238 345 L244 278 C247 252 223 229 201 211 C175 182 167 159 172 128 C174 96 189 72 216 56 C270 23 344 39 371 87 C403 146 390 233 351 287 C351 304 355 321 355 341 C359 407 325 446 242 442 C151 438 119 398 119 326 C119 254 146 208 191 198 C228 180 300 181 337 201 C352 171 359 147 347 118 C336 80 294 67 256 81 C219 95 211 129 230 160 C243 181 257 193 269 215 C281 234 281 255 278 279 L272 352 Q273 366 293 380 C275 398 228 398 211 382 Z",
      outline:
        "M211 382 Q238 363 238 345 L244 278 C247 252 223 229 201 211 C175 182 167 159 172 128 C174 96 189 72 216 56 C270 23 344 39 371 87 C403 146 390 233 351 287 C351 304 355 321 355 341 C359 407 325 446 242 442 C151 438 119 398 119 326 C119 254 146 208 191 198 M259 186 C291 185 319 191 337 201 C352 171 359 147 347 118 C336 80 294 67 256 81 C219 95 211 129 230 160 C243 181 257 193 269 215 C281 234 281 255 278 279 L272 352 Q273 366 293 380",
    },
    spawn: { x: 237, y: 265, spread: 64, gap: 43 },
    chamber: [
      [197, 210],
      [328, 212],
      [325, 247],
      [335, 291],
      [347, 341],
      [345, 377],
      [330, 402],
      [298, 422],
      [242, 434],
      [191, 425],
      [156, 405],
      [138, 375],
      [127, 326],
      [133, 270],
      [157, 229],
    ],
    frontGlass: [
      {
        path: "M201 211 C175 182 167 159 172 128 C174 96 189 72 216 56 C270 23 344 39 371 87 C403 146 390 233 351 287 L333 246 C352 200 362 160 347 118 C336 80 294 67 256 81 C219 95 211 129 230 160 C243 181 257 193 269 215 C281 234 281 255 278 279 L272 352 Q273 366 293 380 C275 398 228 398 211 382 Q238 363 238 345 L244 278 C247 252 223 229 201 211 Z",
        outline:
          "M201 211 C223 229 247 252 244 278 L238 345 Q238 363 211 382 M269 215 C281 234 281 255 278 279 L272 352 Q273 366 293 380",
        highlight:
          "M342 254 C367 207 376 157 360 111 C343 62 279 46 233 72 C195 94 190 132 211 164 C223 187 248 210 258 235 C265 251 263 267 261 278 L254 347 Q254 370 237 379",
        opening: { cx: 252, cy: 382, rx: 40, ry: 12 },
      },
    ],
  },
  {
    id: "wine",
    name: "酒瓶",
    caption: "为每一次相聚，留一点微醺",
    capacity: 5000000,
    automatic: false,
    path: "M217 56 Q250 48 283 56 L283 159 C283 179 331 185 337 220 L337 384 Q337 435 250 438 Q163 435 163 384 L163 220 C169 185 217 179 217 159 Z",
    top: 65,
    bottom: 428,
    left: 163,
    right: 337,
    rim: { cx: 250, cy: 56, rx: 33, ry: 8 },
    spawn: { x: 250, y: 235, spread: 68, gap: 43 },
    chamber: [
      [225, 70],
      [275, 70],
      [275, 160],
      [285, 180],
      [317, 198],
      [329, 223],
      [329, 384],
      [319, 408],
      [290, 424],
      [250, 431],
      [210, 424],
      [181, 408],
      [171, 384],
      [171, 223],
      [183, 198],
      [215, 180],
      [225, 160],
    ],
    ribs: [
      "M218 76 Q250 83 282 76",
      "M218 88 Q250 95 282 88",
      "M181 241 L181 379 Q184 408 213 412",
    ],
  },
  {
    id: "coffee",
    name: "咖啡杯",
    caption: "一杯温暖，留给同行的人",
    capacity: 5000000,
    automatic: false,
    path: "M119 179 Q250 148 381 179 L361 373 Q357 425 250 432 Q143 425 139 373 Z",
    top: 184,
    bottom: 423,
    left: 119,
    right: 381,
    scaleOffset: 70,
    rim: { cx: 250, cy: 179, rx: 131, ry: 27 },
    chamber: [
      [128, 190],
      [372, 190],
      [353, 372],
      [341, 398],
      [306, 415],
      [250, 424],
      [194, 415],
      [159, 398],
      [147, 372],
    ],
    backGlass: [
      {
        path: "M370 211 C464 193 470 357 364 369 L368 335 C425 330 437 244 376 245 Z",
        highlight: "M391 225 C450 225 451 335 383 353",
      },
    ],
    ribs: ["M159 387 Q250 424 341 387"],
  },
  {
    id: "bowl",
    name: "微光大碗",
    caption: "敞开怀抱，接住每一份心意",
    capacity: 5000000,
    automatic: true,
    path: "M72 146 Q250 87 428 146 C408 260 362 360 312 409 Q250 446 188 409 C138 360 92 260 72 146 Z",
    top: 151,
    bottom: 425,
    left: 72,
    right: 428,
    rim: { cx: 250, cy: 146, rx: 178, ry: 35 },
    spawn: { x: 250, y: 225, spread: 90, gap: 43 },
    chamber: [
      [82, 157],
      [418, 157],
      [399, 236],
      [370, 308],
      [338, 365],
      [306, 402],
      [278, 417],
      [250, 425],
      [222, 417],
      [194, 402],
      [162, 365],
      [130, 308],
      [101, 236],
    ],
    ribs: ["M184 411 Q250 444 316 411"],
  },
  {
    id: "birdbath",
    name: "庭院鸟浴池",
    caption: "一池微光，也为小鸟停留",
    capacity: 20000000,
    automatic: true,
    path: "M75 170 Q250 115 425 170 C403 249 357 319 302 345 Q250 368 198 345 C143 319 97 249 75 170 Z",
    top: 176,
    bottom: 354,
    left: 75,
    right: 425,
    rim: { cx: 250, cy: 170, rx: 175, ry: 33 },
    spawn: { x: 250, y: 224, spread: 75, gap: 32 },
    chamber: [
      [85, 181],
      [415, 181],
      [391, 242],
      [352, 298],
      [300, 337],
      [273, 349],
      [250, 355],
      [227, 349],
      [200, 337],
      [148, 298],
      [109, 242],
    ],
    supports: [
      {
        path: "M226 342 Q250 349 274 342 C266 376 266 413 281 439 L219 439 C234 413 234 376 226 342 Z",
        highlight: "M243 364 L243 418",
      },
      {
        path: "M219 431 Q250 443 281 431 C296 448 319 448 328 460 Q250 487 172 460 C181 448 204 448 219 431 Z",
        highlight: "M190 459 Q250 477 310 459",
      },
    ],
    birds: [
      { x: 98, y: 166, scale: 0.94, delay: 0 },
      { x: 402, y: 166, scale: 0.78, mirror: true, delay: -4.7 },
    ],
    ribs: ["M129 274 Q250 356 371 274"],
  },
  {
    id: "reservoir",
    name: "星海之池",
    caption: "汇聚成一片星海",
    capacity: 20000000,
    path: "M75 180 Q250 118 425 180 L425 355 Q425 429 250 438 Q75 429 75 355 Z",
    top: 180,
    bottom: 430,
    left: 75,
    right: 425,
    rim: { cx: 250, cy: 180, rx: 175, ry: 40 },
    chamber: [
      [84, 192],
      [416, 192],
      [416, 351],
      [407, 381],
      [381, 403],
      [330, 420],
      [250, 430],
      [170, 420],
      [119, 403],
      [93, 381],
      [84, 351],
    ],
  },
];
export const skins: {
  id: SkinId;
  name: string;
  color: string;
  deep: string;
  light: string;
  description: string;
  animated?: boolean;
}[] = [
  {
    id: "aurora",
    name: "极光流彩",
    color: "#42cfff",
    deep: "#1169ce",
    light: "#c5f8ff",
    description: "青蓝、粉紫、橙绿，缓缓流转的荧光",
    animated: true,
  },
  {
    id: "orchid",
    name: "兰紫星雾",
    color: "#b38ae8",
    deep: "#50308e",
    light: "#e7c7ff",
    description: "熟悉的兰紫，温柔而坚定",
  },
  {
    id: "tide",
    name: "月下潮汐",
    color: "#61c6d9",
    deep: "#1d657d",
    light: "#c3f8ff",
    description: "像月光落在安静的海面",
  },
  {
    id: "amber",
    name: "琥珀晨曦",
    color: "#e8b876",
    deep: "#8b5030",
    light: "#ffedc5",
    description: "把每一份温暖妥善收藏",
  },
];
// Retired shapes stay in source as references, but are excluded from both
// the chooser and automatic growth. Old saved selections fall back to auto.
export const vessels = vesselDefinitions.filter(
  (v) => !["bottle", "klein", "wine", "reservoir"].includes(v.id),
);
export function chooseVessel(
  goal: number,
  balance: number,
  style: VesselId | "auto" = "auto",
): VesselDefinition {
  const capacity = Math.max(goal, balance, 1);
  const automatic = vessels.filter((v) => v.automatic !== false);
  const found = automatic.find((v) => v.capacity >= capacity);
  const last = automatic[automatic.length - 1];
  const expanded = found || {
    ...last,
    capacity:
      last.capacity * 2 ** Math.ceil(Math.log2(capacity / last.capacity)),
    name: `${last.name} · 扩容`,
  };
  const selected = style !== "auto" && vessels.find((v) => v.id === style);
  return selected
    ? { ...selected, capacity: Math.max(selected.capacity, expanded.capacity) }
    : expanded;
}
