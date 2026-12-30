import {
  VIEW_W,
  FIELD_H,
  SKY_PAD,
  MAX_FLUID,
  type EndohFluid,
  type FluidPose,
} from "../../shared/endohFluid";
export type FluidPalette = {
  main: number[];
  deep: number[];
  light: number[];
  mainHex: string;
  deepHex: string;
};
export type FluidFrame = {
  fluid: EndohFluid;
  colors: FluidPalette;
  motionObj: FluidPose;
  isLight: boolean;
};
export function createFluidContext(canvas: HTMLCanvasElement) {
  const opts: WebGLContextAttributes = {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    powerPreference: "high-performance",
  };
  const modern = canvas.getContext("webgl2", opts);
  const gl = modern ?? canvas.getContext("webgl", opts);
  return gl && { gl, modern };
}

export function createWebGLRenderer(
  context: ReturnType<typeof createFluidContext>,
) {
  if (!context) return null;
  const { gl, modern } = context;
  const isWebGL2 = !!modern;
  function compile(type: number, src: string) {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return sh;
    gl.deleteShader(sh);
    return null;
  }
  function link(vertex: string, fragment: string) {
    const vs = compile(gl.VERTEX_SHADER, vertex),
      fs = compile(gl.FRAGMENT_SHADER, fragment);
    const p = gl.createProgram();
    try {
      if (vs && fs && p) {
        gl.attachShader(p, vs);
        gl.attachShader(p, fs);
        gl.linkProgram(p);
        if (gl.getProgramParameter(p, gl.LINK_STATUS)) return p;
      }
      gl.deleteProgram(p);
      return null;
    } finally {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    }
  }

  const splatVS = `
      precision highp float;
      attribute vec2 a_pos;
      attribute vec2 a_local;
      attribute float a_heat;
      attribute float a_spill;
      attribute float a_fade;
      uniform vec3 u_viewInfo;
      varying vec2 v_local;
      varying float v_heat;
      varying float v_spill;
      varying float v_fade;
      void main() {
        v_local = a_local;
        v_heat = a_heat;
        v_spill = a_spill;
        v_fade = a_fade;
        vec2 clip = vec2(
          (a_pos.x / u_viewInfo.x) * 2.0 - 1.0,
          1.0 - ((a_pos.y + u_viewInfo.z) / u_viewInfo.y) * 2.0
        );
        gl_Position = vec4(clip, 0.0, 1.0);
      }
    `;
  const splatFS = `
      precision highp float;
      varying vec2 v_local;
      varying float v_heat;
      varying float v_spill;
      varying float v_fade;
      void main() {
        float r2 = dot(v_local, v_local);
        if (r2 >= 1.0) discard;
        float q = 1.0 - r2;
        float field = q * q * q * 0.44 * v_fade;
        gl_FragColor = vec4(field, field * v_heat, field * v_spill, 1.0);
      }
    `;

  const resolveVS = `
      precision highp float;
      attribute vec2 a_quad;
      varying vec2 v_screenUv;
      void main() {
        v_screenUv = a_quad * 0.5 + 0.5;
        gl_Position = vec4(a_quad, 0.0, 1.0);
      }
    `;
  const resolveFS = `
      precision highp float;
      varying vec2 v_screenUv;
      uniform sampler2D u_fieldTex;
      uniform sampler2D u_maskTex;
      uniform vec2 u_texel;
      uniform float u_dpr;
      uniform float u_thresh;
      uniform vec3 u_colorMain;
      uniform vec3 u_colorDeep;
      uniform vec3 u_colorLight;
      uniform vec2 u_motionOffset;
      uniform vec2 u_motionRot;
      uniform vec2 u_vesselBoundsY;
      uniform float u_isLightTheme;
      uniform float u_viscosity;
      uniform vec3 u_bubbles[14];

      float sampleF(vec2 uv) {
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
        return texture2D(u_fieldTex, uv).r;
      }

      void main() {

        vec2 screenPos = vec2(v_screenUv.x * 500.0, (1.0 - v_screenUv.y) * 630.0 - 110.0);

        vec2 pivot = vec2(250.0, 270.0);
        vec2 rel = screenPos - u_motionOffset - pivot;
        float c = u_motionRot.x;
        float s = u_motionRot.y;
        vec2 localPos = pivot + vec2(rel.x * c + rel.y * s, -rel.x * s + rel.y * c);
        vec2 maskUv = vec2(localPos.x / 500.0, 1.0 - (localPos.y + 110.0) / 630.0);

        float maskAlpha = (maskUv.x >= 0.0 && maskUv.x <= 1.0 && maskUv.y >= 0.0 && maskUv.y <= 1.0)
          ? texture2D(u_maskTex, maskUv).a
          : 0.0;




        vec2 uv = v_screenUv;
        vec4 centerSample = texture2D(u_fieldTex, uv);
        float spillFrac = clamp(centerSample.b / max(centerSample.r, 0.001), 0.0, 1.0);

        float effectiveMask = max(maskAlpha, smoothstep(0.12, 0.50, spillFrac));
        if (effectiveMask < 0.002) {
          gl_FragColor = vec4(0.0);
          return;
        }


        vec2 e = u_texel * 1.35;
        float s00 = sampleF(uv + vec2(-e.x, -e.y));
        float s10 = sampleF(uv + vec2( 0.0, -e.y));
        float s20 = sampleF(uv + vec2( e.x, -e.y));
        float s01 = sampleF(uv + vec2(-e.x,  0.0));
        float s11 = centerSample.r;
        float s21 = sampleF(uv + vec2( e.x,  0.0));
        float s02 = sampleF(uv + vec2(-e.x,  e.y));
        float s12 = sampleF(uv + vec2( 0.0,  e.y));
        float s22 = sampleF(uv + vec2( e.x,  e.y));

        float v = (s11 * 4.0 + (s10 + s01 + s21 + s12) * 2.0 + (s00 + s20 + s02 + s22)) / 16.0;
        vec2 gradStep = vec2(
          (s20 + 2.0 * s21 + s22) - (s00 + 2.0 * s01 + s02),
          (s02 + 2.0 * s12 + s22) - (s00 + 2.0 * s10 + s20)
        ) / 8.0;
        vec2 gradPx = gradStep / 1.35;
        float gradLen = max(length(gradPx), 0.0018);


        float distPx = (v - u_thresh) / gradLen;

        float liquidAlpha = smoothstep(-0.78, 0.78, distPx);
        if (liquidAlpha < 0.002) {
          gl_FragColor = vec4(0.0);
          return;
        }


        vec2 outNScreen = -gradPx / gradLen;


        float viscNorm = clamp((u_viscosity - 0.20) / 1.80, 0.0, 1.0);
        float densityDepth = smoothstep(u_thresh, u_thresh + mix(0.95, 0.72, viscNorm), v);
        float vertFrac = clamp((localPos.y - u_vesselBoundsY.x) / max(u_vesselBoundsY.y - u_vesselBoundsY.x, 1.0), 0.0, 1.0);
        float depthMix = clamp(densityDepth * mix(0.38, 0.60, viscNorm) + vertFrac * 0.48, 0.0, 1.0);


        vec3 shallowWater = mix(u_colorMain, u_colorLight, (u_isLightTheme > 0.5 ? 0.18 : 0.26) * (1.0 - viscNorm * 0.55));
        vec3 deepWater = mix(u_colorMain, u_colorDeep, mix(u_isLightTheme > 0.5 ? 0.66 : 0.74, 0.96, viscNorm));
        vec3 bodyCol = mix(shallowWater, deepWater, smoothstep(0.14, 0.96, depthMix));


        float clarityBoost = 1.0 - viscNorm * 0.62;
        float innerCrystal = (1.0 - vertFrac * 0.85) * smoothstep(u_thresh + 0.04, u_thresh + 0.48, v) * 0.24 * clarityBoost;
        float coreRefract = (1.0 - clamp(abs(localPos.x - 250.0) / 165.0, 0.0, 1.0)) * smoothstep(0.28, 0.92, vertFrac) * 0.14 * clarityBoost;
        bodyCol = mix(bodyCol, u_colorLight, clamp(innerCrystal + coreRefract, 0.0, 0.36));


        float edgeConfidence = smoothstep(0.005, 0.022, gradLen);
        float topAlign = clamp(dot(outNScreen, normalize(vec2(-0.18, 0.98))), 0.0, 1.0);
        float sparkleAlign = clamp(dot(outNScreen, normalize(vec2(0.42, 0.90))), 0.0, 1.0);
        float upperRim = (1.0-smoothstep(0.0,mix(3.2, 4.6, viscNorm)*u_dpr,distPx)) * smoothstep(0.26, 0.88, outNScreen.y) * edgeConfidence;
        float crispSpec = (1.0-smoothstep(0.08*u_dpr,mix(1.45, 2.0, viscNorm)*u_dpr,distPx)) * pow(topAlign, mix(3.6, 2.2, viscNorm)) * edgeConfidence;
        float dewSparkle = (1.0-smoothstep(0.1*u_dpr,1.9*u_dpr,distPx)) * pow(sparkleAlign, 6.5) * edgeConfidence * (1.0 - viscNorm * 0.45);
        float sideRim = (1.0-smoothstep(0.0,2.1*u_dpr,distPx)) * (1.0 - smoothstep(0.22, 0.78, outNScreen.y)) * edgeConfidence;

        vec3 warmHighlight = mix(u_colorLight, vec3(1.0, 0.99, 0.97), mix(0.72, 0.54, viscNorm));
        vec3 col = bodyCol;
        col = mix(col, u_colorLight, sideRim * (u_isLightTheme > 0.5 ? 0.16 : 0.24));
        col = mix(col, u_colorLight, upperRim * (u_isLightTheme > 0.5 ? 0.44 : 0.54));
        col = mix(col, warmHighlight, clamp(crispSpec * (u_isLightTheme > 0.5 ? 0.82 : 0.96) + dewSparkle * 0.65, 0.0, 1.0));


        float heatRatio = clamp(centerSample.g / max(centerSample.r, 0.001), 0.0, 1.0);
        col = mix(col, warmHighlight, heatRatio * 0.34);


        float bubbleGate = smoothstep(u_thresh + 0.26, u_thresh + 0.62, v) * (1.0 - smoothstep(0.25, 0.65, spillFrac));
        if (bubbleGate > 0.01) {
          float bLight = 0.0;
          for (int k = 0; k < 14; k++) {
            vec3 b = u_bubbles[k];
            float d = length(localPos - b.xy);
            float aa = 0.72 / max(u_dpr, 1.0);
            float fillB = 1.0 - smoothstep(b.z - aa, b.z + aa, d);
            float ringB = (1.0 - smoothstep(0.0, 0.75, abs(d - b.z + 0.30))) * 0.75;
            bLight += (fillB * 0.14 + ringB * 0.28);
          }
          col = mix(col, warmHighlight, clamp(bLight * bubbleGate, 0.0, 0.52));
        }


        float alphaLow = mix(0.57, 0.82, viscNorm);
        float alphaHigh = mix(0.85, 0.96, viscNorm);
        // Beer-Lambert attenuation through the density field.
        float depth = densityDepth * 0.52 + vertFrac * 0.48;
        float absorption = mix(1.2, 2.6, viscNorm);
        float bodyOpacity = mix(alphaLow,alphaHigh,(1.0-exp(-depth*absorption))/(1.0-exp(-absorption)));
        float specAlphaBoost = clamp(crispSpec * 0.92 + dewSparkle * 0.65, 0.0, 0.95);
        float finalAlpha = clamp(liquidAlpha * effectiveMask * max(bodyOpacity, specAlphaBoost), 0.0, 1.0);
        gl_FragColor = vec4(col * finalAlpha, finalAlpha);
      }
    `;
  const splatProg = link(splatVS, splatFS);
  const resolveProg = link(resolveVS, resolveFS);
  if (!splatProg || !resolveProg) {
    gl.deleteProgram(splatProg);
    gl.deleteProgram(resolveProg);
    return null;
  }

  let fboInternalFormat: number = gl.RGBA;
  let fboType: number = gl.UNSIGNED_BYTE;
  let precisionTag = "RGBA8";
  if (modern) {
    const extFloat = gl.getExtension("EXT_color_buffer_float");
    const extHalf = gl.getExtension("EXT_color_buffer_half_float");
    if (extFloat || extHalf) {
      fboInternalFormat = modern.RGBA16F;
      fboType = modern.HALF_FLOAT;
      precisionTag = "RGBA16F";
    }
  } else {
    const extHalf = gl.getExtension("OES_texture_half_float");
    const extHalfLin = gl.getExtension("OES_texture_half_float_linear");
    if (extHalf && extHalfLin) {
      fboInternalFormat = gl.RGBA;
      fboType = extHalf.HALF_FLOAT_OES;
      precisionTag = "HalfFloat";
    }
  }

  const fieldTex = gl.createTexture();
  const maskTex = gl.createTexture();
  const fbo = gl.createFramebuffer();

  // Dynamic vertex buffer for particle quads (6 verts * 7 floats per particle: x, y, lx, ly, heat, spill, fade)
  const corners = [-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1];
  const quadVerts = new Float32Array(MAX_FLUID * 6 * 7);
  const particleVbo = gl.createBuffer();
  const screenVbo = gl.createBuffer();
  function dispose() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(null);
    gl.deleteProgram(splatProg);
    gl.deleteProgram(resolveProg);
    gl.deleteBuffer(screenVbo);
    gl.deleteBuffer(particleVbo);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(fieldTex);
    gl.deleteTexture(maskTex);
  }
  if (!fieldTex || !maskTex || !fbo || !particleVbo || !screenVbo) {
    dispose();
    return null;
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, screenVbo);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
    gl.STATIC_DRAW,
  );

  const splatLoc = {
    a_pos: gl.getAttribLocation(splatProg, "a_pos"),
    a_local: gl.getAttribLocation(splatProg, "a_local"),
    a_heat: gl.getAttribLocation(splatProg, "a_heat"),
    a_spill: gl.getAttribLocation(splatProg, "a_spill"),
    a_fade: gl.getAttribLocation(splatProg, "a_fade"),
    u_viewInfo: gl.getUniformLocation(splatProg, "u_viewInfo"),
  };
  const resolveLoc = {
    a_quad: gl.getAttribLocation(resolveProg, "a_quad"),
    u_fieldTex: gl.getUniformLocation(resolveProg, "u_fieldTex"),
    u_maskTex: gl.getUniformLocation(resolveProg, "u_maskTex"),
    u_texel: gl.getUniformLocation(resolveProg, "u_texel"),
    u_dpr: gl.getUniformLocation(resolveProg, "u_dpr"),
    u_thresh: gl.getUniformLocation(resolveProg, "u_thresh"),
    u_colorMain: gl.getUniformLocation(resolveProg, "u_colorMain"),
    u_colorDeep: gl.getUniformLocation(resolveProg, "u_colorDeep"),
    u_colorLight: gl.getUniformLocation(resolveProg, "u_colorLight"),
    u_motionOffset: gl.getUniformLocation(resolveProg, "u_motionOffset"),
    u_motionRot: gl.getUniformLocation(resolveProg, "u_motionRot"),
    u_vesselBoundsY: gl.getUniformLocation(resolveProg, "u_vesselBoundsY"),
    u_isLightTheme: gl.getUniformLocation(resolveProg, "u_isLightTheme"),
    u_viscosity: gl.getUniformLocation(resolveProg, "u_viscosity"),
    u_bubbles: gl.getUniformLocation(resolveProg, "u_bubbles"),
  };

  const bubbleFlat = new Float32Array(14 * 3);

  function allocateFbo(w: number, h: number) {
    gl.bindTexture(gl.TEXTURE_2D, fieldTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      fboInternalFormat,
      w,
      h,
      0,
      gl.RGBA,
      fboType,
      null,
    );

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      fieldTex,
      0,
    );
    if (
      gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE &&
      fboType !== gl.UNSIGNED_BYTE
    ) {
      // Fallback cleanly to UNSIGNED_BYTE FBO if float render target not supported
      fboInternalFormat = gl.RGBA;
      fboType = gl.UNSIGNED_BYTE;
      precisionTag = "RGBA8";
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        w,
        h,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      );
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        fieldTex,
        0,
      );
    }
    const ok =
      gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return ok;
  }

  function uploadMask(srcCanvas: HTMLCanvasElement) {
    gl.bindTexture(gl.TEXTURE_2D, maskTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      srcCanvas,
    );
  }

  function render(
    w: number,
    h: number,
    dpr: number,
    { fluid, colors, motionObj, isLight }: FluidFrame,
  ) {
    const {
      vessel,
      activeTier,
      totalCount,
      wallCount,
      px,
      py,
      pHeat,
      pState,
      pFade,
      pAirborneStream,
      bubbles,
      viscosity: viscosityMult,
    } = fluid;
    const SMOOTH_H = activeTier.h;

    const fluidN = totalCount - wallCount;
    gl.viewport(0, 0, w, h);

    if (fluidN <= 0) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }

    // The stream and spills are already in world space. Transform only local fluid.

    const R = SMOOTH_H * activeTier.renderRMult;
    const rad = (motionObj.angle * Math.PI) / 180;
    const c = Math.cos(rad),
      s = Math.sin(rad);
    const mx = motionObj.x,
      my = motionObj.y;
    let ptr = 0;
    let activeDrawCount = 0;
    for (let i = wallCount; i < totalCount; i++) {
      if (pState[i] === 2) continue; // Parked in overhead return spout queue
      const fd = pFade[i];
      if (fd <= 0.02) continue;
      const isWorld = pState[i] === 1 || pAirborneStream[i] !== 0;
      let x, y;
      if (isWorld) {
        x = px[i];
        y = py[i];
      } else {
        const dx = px[i] - 250,
          dy = py[i] - 270;
        x = 250 + mx + dx * c - dy * s;
        y = 270 + my + dx * s + dy * c;
      }
      const ht = pHeat[i],
        sp = isWorld ? 1.0 : 0.0;
      const rEff = R * (0.56 + 0.44 * fd);
      const x0 = x - rEff,
        x1 = x + rEff,
        y0 = y - rEff,
        y1 = y + rEff;
      for (let k = 0; k < 12; k += 2) {
        const u = corners[k],
          v = corners[k + 1];
        quadVerts[ptr++] = u < 0 ? x0 : x1;
        quadVerts[ptr++] = v < 0 ? y0 : y1;
        quadVerts[ptr++] = u;
        quadVerts[ptr++] = v;
        quadVerts[ptr++] = ht;
        quadVerts[ptr++] = sp;
        quadVerts[ptr++] = fd;
      }
      activeDrawCount++;
    }

    if (activeDrawCount <= 0) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }

    // Pass 1: Render additive C² density field into Full HiDPI FBO
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);

    gl.useProgram(splatProg);
    gl.uniform3f(splatLoc.u_viewInfo, VIEW_W, FIELD_H, SKY_PAD);
    gl.bindBuffer(gl.ARRAY_BUFFER, particleVbo);
    gl.bufferData(gl.ARRAY_BUFFER, quadVerts.subarray(0, ptr), gl.DYNAMIC_DRAW);
    const stride = 7 * 4;
    gl.enableVertexAttribArray(splatLoc.a_pos);
    gl.vertexAttribPointer(splatLoc.a_pos, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(splatLoc.a_local);
    gl.vertexAttribPointer(splatLoc.a_local, 2, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(splatLoc.a_heat);
    gl.vertexAttribPointer(splatLoc.a_heat, 1, gl.FLOAT, false, stride, 16);
    gl.enableVertexAttribArray(splatLoc.a_spill);
    gl.vertexAttribPointer(splatLoc.a_spill, 1, gl.FLOAT, false, stride, 20);
    gl.enableVertexAttribArray(splatLoc.a_fade);
    gl.vertexAttribPointer(splatLoc.a_fade, 1, gl.FLOAT, false, stride, 24);
    gl.drawArrays(gl.TRIANGLES, 0, activeDrawCount * 6);

    // Pass 2: Fullscreen Signed-Distance Gradient Smoothstep AA Shader
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(resolveProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, fieldTex);
    gl.uniform1i(resolveLoc.u_fieldTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, maskTex);
    gl.uniform1i(resolveLoc.u_maskTex, 1);

    const viscNorm = Math.max(0, Math.min(1, (viscosityMult - 0.2) / 1.8));
    gl.uniform2f(resolveLoc.u_texel, 1.0 / w, 1.0 / h);
    gl.uniform1f(resolveLoc.u_dpr, dpr);
    gl.uniform1f(
      resolveLoc.u_thresh,
      activeTier.renderThresh - viscNorm * 0.032,
    );
    gl.uniform3fv(resolveLoc.u_colorMain, colors.main);
    gl.uniform3fv(resolveLoc.u_colorDeep, colors.deep);
    gl.uniform3fv(resolveLoc.u_colorLight, colors.light);
    gl.uniform2f(resolveLoc.u_motionOffset, motionObj.x, motionObj.y);
    gl.uniform2f(resolveLoc.u_motionRot, c, s);
    gl.uniform2f(resolveLoc.u_vesselBoundsY, vessel.top, vessel.bottom);
    gl.uniform1f(resolveLoc.u_isLightTheme, isLight ? 1.0 : 0.0);
    gl.uniform1f(resolveLoc.u_viscosity, viscosityMult);

    for (let k = 0; k < 14; k++) {
      bubbleFlat[k * 3] = bubbles[k].x;
      bubbleFlat[k * 3 + 1] = bubbles[k].y;
      bubbleFlat[k * 3 + 2] = bubbles[k].r;
    }
    gl.uniform3fv(resolveLoc.u_bubbles, bubbleFlat);

    gl.bindBuffer(gl.ARRAY_BUFFER, screenVbo);
    gl.enableVertexAttribArray(resolveLoc.a_quad);
    gl.vertexAttribPointer(resolveLoc.a_quad, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  return {
    get label() {
      return `${isWebGL2 ? "WebGL2" : "WebGL1"} HiDPI · ${precisionTag}`;
    },
    allocateFbo,
    uploadMask,
    dispose,
    render,
  };
}
