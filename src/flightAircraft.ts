/** Rear chase camera, slightly above the jet: a foreshortened fuselage,
 *  broad swept wings and two rear-facing circular nozzles. */
export function drawAircraft(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  bank: number,
  time: number,
  reduced: boolean,
) {
  ctx.save();
  ctx.translate(w * 0.5, h * 0.72);
  ctx.rotate(reduced ? 0 : bank * 0.56);
  const scale = Math.min(w / 960, h / 700, 1.3);
  ctx.scale(scale, scale);
  const shape = (
    points: number[][],
    fill: string | CanvasGradient,
    edge = "#b4c8c035",
  ) => {
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 0.7;
    ctx.strokeStyle = edge;
    ctx.stroke();
  };
  // The far nose is short and partly occluded by the dorsal fuselage.
  const wing = ctx.createLinearGradient(0, -40, 0, 60);
  wing.addColorStop(0, "#4f6668");
  wing.addColorStop(0.6, "#2b4249");
  wing.addColorStop(1, "#152a33");
  shape(
    [
      [-19, -56],
      [-56, -24],
      [-170, 26],
      [-184, 39],
      [-94, 31],
      [-44, 40],
      [0, 20],
      [44, 40],
      [94, 31],
      [184, 39],
      [170, 26],
      [56, -24],
      [19, -56],
      [0, -74],
    ],
    wing,
  );
  shape(
    [
      [-46, 17],
      [-144, 52],
      [-156, 62],
      [-64, 55],
      [-24, 34],
    ],
    "#243b44",
  );
  shape(
    [
      [46, 17],
      [144, 52],
      [156, 62],
      [64, 55],
      [24, 34],
    ],
    "#1a303b",
  );
  const body = ctx.createLinearGradient(-55, 0, 55, 0);
  body.addColorStop(0, "#1c3039");
  body.addColorStop(0.42, "#4c6569");
  body.addColorStop(0.51, "#536f70");
  body.addColorStop(0.65, "#3b525a");
  body.addColorStop(1, "#142a36");
  ctx.beginPath();
  ctx.moveTo(0, -77);
  ctx.bezierCurveTo(-15, -70, -21, -30, -45, 3);
  ctx.bezierCurveTo(-57, 25, -56, 52, -42, 67);
  ctx.lineTo(-16, 60);
  ctx.lineTo(0, 68);
  ctx.lineTo(16, 60);
  ctx.lineTo(42, 67);
  ctx.bezierCurveTo(56, 52, 57, 25, 45, 3);
  ctx.bezierCurveTo(21, -30, 15, -70, 0, -77);
  ctx.fillStyle = body;
  ctx.fill();
  // Tiny distant canopy, rather than a top-down cockpit panel.
  ctx.beginPath();
  ctx.ellipse(0, -62, 7, 4, 0, Math.PI, Math.PI * 2);
  ctx.lineTo(7, -59);
  ctx.lineTo(-7, -59);
  ctx.closePath();
  ctx.fillStyle = "#aec3b87a";
  ctx.fill();
  ctx.strokeStyle = "#afc6c125";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, -51);
  ctx.lineTo(0, 32);
  ctx.moveTo(-48, -12);
  ctx.lineTo(-145, 30);
  ctx.moveTo(48, -12);
  ctx.lineTo(145, 30);
  ctx.stroke();
  // Each nacelle and nozzle shares one origin. Blend the forward housing into
  // the fuselage before drawing the tail roots; only the exhaust lip is in front.
  const engineCenters = [-29, 29];
  const exhaustY = 47;
  for (const x of engineCenters) {
    ctx.save();
    ctx.translate(x, exhaustY);
    const cowl = ctx.createLinearGradient(-25, 0, 25, 0);
    cowl.addColorStop(0, "#20353e");
    cowl.addColorStop(0.32, "#40585e");
    cowl.addColorStop(0.52, "#52696b");
    cowl.addColorStop(0.72, "#344b54");
    cowl.addColorStop(1, "#172d38");
    ctx.beginPath();
    ctx.moveTo(0, -87);
    ctx.bezierCurveTo(-12, -82, -19, -53, -22, -26);
    ctx.quadraticCurveTo(-25, -11, -24, 0);
    ctx.ellipse(0, 0, 24, 22, 0, Math.PI, 0, true);
    ctx.quadraticCurveTo(25, -11, 22, -26);
    ctx.bezierCurveTo(19, -53, 12, -82, 0, -87);
    ctx.closePath();
    ctx.fillStyle = cowl;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-3, -77);
    ctx.bezierCurveTo(-13, -53, -17, -28, -17, -13);
    ctx.strokeStyle = "#a6bab51b";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }
  // The central boat-tail ends between the engines, behind their exhaust lips.
  shape(
    [
      [-11, 5],
      [0, -11],
      [11, 5],
      [7, 43],
      [0, 57],
      [-7, 43],
    ],
    "#354c55",
    "#8da39c20",
  );
  // Canted vertical tails rise behind the wings in the rear camera.
  shape(
    [
      [-53, 22],
      [-82, -85],
      [-94, -97],
      [-81, -24],
      [-73, 44],
    ],
    "#203943",
    "#78938a66",
  );
  shape(
    [
      [53, 22],
      [82, -85],
      [94, -97],
      [81, -24],
      [73, 44],
    ],
    "#172e3b",
    "#78938a55",
  );
  shape(
    [
      [-53, 22],
      [-82, -85],
      [-75, -48],
      [-61, 38],
    ],
    "#546d702e",
  );
  for (const x of engineCenters) {
    ctx.save();
    ctx.translate(x, exhaustY);
    ctx.scale(1, 22 / 24);
    // Concentric rings use the same projected exhaust plane as the housing.
    ctx.beginPath();
    ctx.arc(0, 0, 24, 0, Math.PI * 2);
    ctx.fillStyle = "#0b1922";
    ctx.fill();
    const lip = ctx.createLinearGradient(0, -24, 0, 24);
    lip.addColorStop(0, "#8fa39a99");
    lip.addColorStop(0.45, "#526a7380");
    lip.addColorStop(1, "#233b4690");
    ctx.strokeStyle = lip;
    ctx.lineWidth = 2;
    ctx.stroke();
    const nozzle = ctx.createRadialGradient(0, 0, 4, 0, 0, 21);
    nozzle.addColorStop(0, "#09131b");
    nozzle.addColorStop(0.66, "#101d28");
    nozzle.addColorStop(0.86, "#344a53");
    nozzle.addColorStop(1, "#101e28");
    ctx.beginPath();
    ctx.arc(0, 0, 21, 0, Math.PI * 2);
    ctx.fillStyle = nozzle;
    ctx.fill();
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 21, Math.sin(a) * 21);
      ctx.lineTo(Math.cos(a) * 17, Math.sin(a) * 17);
      ctx.strokeStyle = "#71857e50";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    const heat = ctx.createRadialGradient(0, 0, 0, 0, 0, 18);
    heat.addColorStop(0, "#80c6ed24");
    heat.addColorStop(0.6, "#5eafff0c");
    heat.addColorStop(1, "#5eafff00");
    ctx.globalAlpha = reduced ? 0.7 : 0.7 + Math.sin(time * 7) * 0.12;
    ctx.fillStyle = heat;
    ctx.fillRect(-18, -18, 36, 36);
    ctx.restore();
  }
  ctx.restore();
}
