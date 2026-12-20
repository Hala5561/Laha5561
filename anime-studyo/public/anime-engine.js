(function (global) {
  "use strict";

  const STYLE_PRESETS = {
    "3d-sinema": {
      id: "3d-sinema",
      name: "3D Sinema HD",
      lineStrength: 0.16,
      saturation: 1.28,
      smoothing: 0.18,
      celLevels: 12,
      brightness: 1.04,
      contrast: 1.1,
      bloom: 0.08,
      sharpen: 0.78,
      inkSoft: 0.78,
      skinProtect: 0.92,
      warmth: 0.14,
      sharpness: 0.82,
      depth3d: 0.86,
    },
    "cizgi-sinema": {
      id: "cizgi-sinema",
      name: "Çizgi Sinema HD",
      lineStrength: 0.72,
      saturation: 1.28,
      smoothing: 0.28,
      celLevels: 8,
      brightness: 1.05,
      contrast: 1.14,
      bloom: 0.12,
      sharpen: 0.62,
      inkSoft: 0.5,
      skinProtect: 0.78,
      warmth: 0.18,
      sharpness: 0.7,
      depth3d: 0.52,
    },
    ghibli: {
      id: "ghibli",
      name: "Studio Ghibli",
      lineStrength: 0.38,
      saturation: 0.96,
      smoothing: 0.34,
      celLevels: 10,
      brightness: 1.08,
      contrast: 1.02,
      bloom: 0.1,
      sharpen: 0.48,
      inkSoft: 0.64,
      skinProtect: 0.84,
      warmth: 0.32,
      sharpness: 0.52,
      depth3d: 0.4,
    },
    shinkai: {
      id: "shinkai",
      name: "Makoto Shinkai",
      lineStrength: 0.64,
      saturation: 1.42,
      smoothing: 0.24,
      celLevels: 9,
      brightness: 1.08,
      contrast: 1.2,
      bloom: 0.22,
      sharpen: 0.66,
      inkSoft: 0.46,
      skinProtect: 0.74,
      warmth: 0.08,
      sharpness: 0.74,
      depth3d: 0.58,
    },
    modern: {
      id: "modern",
      name: "Modern Anime",
      lineStrength: 0.9,
      saturation: 1.34,
      smoothing: 0.22,
      celLevels: 7,
      brightness: 1.06,
      contrast: 1.18,
      bloom: 0.1,
      sharpen: 0.64,
      inkSoft: 0.38,
      skinProtect: 0.7,
      warmth: 0.1,
      sharpness: 0.72,
      depth3d: 0.5,
    },
    suluboya: {
      id: "suluboya",
      name: "Suluboya Masal",
      lineStrength: 0.3,
      saturation: 1.1,
      smoothing: 0.4,
      celLevels: 11,
      brightness: 1.1,
      contrast: 0.98,
      bloom: 0.1,
      sharpen: 0.4,
      inkSoft: 0.72,
      skinProtect: 0.82,
      warmth: 0.26,
      sharpness: 0.46,
      depth3d: 0.36,
    },
    cyberpunk: {
      id: "cyberpunk",
      name: "Cyberpunk Neon",
      lineStrength: 1.02,
      saturation: 1.5,
      smoothing: 0.2,
      celLevels: 6,
      brightness: 1.02,
      contrast: 1.3,
      bloom: 0.26,
      sharpen: 0.68,
      inkSoft: 0.32,
      skinProtect: 0.44,
      warmth: -0.12,
      sharpness: 0.76,
      depth3d: 0.62,
    },
    klasik: {
      id: "klasik",
      name: "Klasik Anime",
      lineStrength: 0.88,
      saturation: 1.22,
      smoothing: 0.26,
      celLevels: 7,
      brightness: 1.04,
      contrast: 1.16,
      bloom: 0.1,
      sharpen: 0.56,
      inkSoft: 0.44,
      skinProtect: 0.64,
      warmth: 0.12,
      sharpness: 0.64,
      depth3d: 0.46,
    },
    manga: {
      id: "manga",
      name: "Manga Siyah-Beyaz",
      lineStrength: 1.22,
      saturation: 0,
      smoothing: 0.18,
      celLevels: 5,
      brightness: 1.06,
      contrast: 1.38,
      bloom: 0.03,
      sharpen: 0.6,
      inkSoft: 0.26,
      skinProtect: 0.22,
      warmth: 0,
      sharpness: 0.7,
      depth3d: 0.34,
    },
    shonen: {
      id: "shonen",
      name: "Shonen Canlı",
      lineStrength: 1.12,
      saturation: 1.55,
      smoothing: 0.2,
      celLevels: 6,
      brightness: 1.08,
      contrast: 1.24,
      bloom: 0.12,
      sharpen: 0.62,
      inkSoft: 0.36,
      skinProtect: 0.58,
      warmth: 0.16,
      sharpness: 0.7,
      depth3d: 0.5,
    },
  };

  const STYLE_INDEX = {
    "cizgi-sinema": 0,
    ghibli: 1,
    shinkai: 2,
    modern: 3,
    suluboya: 4,
    cyberpunk: 5,
    klasik: 3,
    manga: 6,
    shonen: 3,
    "3d-sinema": 7,
  };

  const VERT = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() {
      vUv = aPos * 0.5 + 0.5;
      gl_Position = vec4(aPos, 0.0, 1.0);
    }
  `;

  // Tight 5-tap edge-preserving micro-smooth. Removes tiny noise, keeps eyes and hair.
  const FRAG_SMOOTH = `
    precision mediump float;
    varying vec2 vUv;
    uniform sampler2D uTex;
    uniform vec2 uTexel;
    uniform vec2 uDir;
    uniform float uSmooth;
    void main() {
      vec3 center = texture2D(uTex, vUv).rgb;
      float amount = clamp(uSmooth, 0.0, 1.0);
      float sigmaR = mix(0.016, 0.048, amount);
      vec3 sum = center;
      float wsum = 1.0;
      for (int i = 1; i <= 2; i++) {
        float fi = float(i);
        vec2 off = uDir * uTexel * fi;
        vec3 c1 = texture2D(uTex, clamp(vUv + off, vec2(0.001), vec2(0.999))).rgb;
        vec3 c2 = texture2D(uTex, clamp(vUv - off, vec2(0.001), vec2(0.999))).rgb;
        float gs = exp(-(fi * fi) / 2.4);
        float d1 = dot(c1 - center, c1 - center);
        float d2 = dot(c2 - center, c2 - center);
        float w1 = gs * exp(-d1 / (2.0 * sigmaR * sigmaR));
        float w2 = gs * exp(-d2 / (2.0 * sigmaR * sigmaR));
        sum += c1 * w1 + c2 * w2;
        wsum += w1 + w2;
      }
      vec3 filtered = sum / max(wsum, 0.0001);
      gl_FragColor = vec4(mix(center, filtered, amount * 0.42), 1.0);
    }
  `;

  const FRAG_LOOK = `
    precision mediump float;
    varying vec2 vUv;
    uniform sampler2D uTex;
    uniform sampler2D uSmooth;
    uniform vec2 uTexel;
    uniform float uSat;
    uniform float uLevels;
    uniform float uBright;
    uniform float uContrast;
    uniform float uLine;
    uniform float uSoft;
    uniform float uSkin;
    uniform float uWarm;
    uniform float uBloom;
    uniform float uSharpen;
    uniform float uSharpness;
    uniform float uDepth3d;
    uniform int uStyle;
    float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
    vec3 samp(sampler2D tex, vec2 uv) {
      return texture2D(tex, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
    }
    vec3 adjustSat(vec3 c, float sat) {
      float y = luma(c);
      return mix(vec3(y), c, sat);
    }
    float skinMask(vec3 c) {
      float y = luma(c);
      float cb = 0.5 + (c.b - y) * 0.564;
      float cr = 0.5 + (c.r - y) * 0.713;
      float m = smoothstep(0.33, 0.42, cr) * (1.0 - smoothstep(0.52, 0.62, cr));
      m *= smoothstep(0.28, 0.38, cb) * (1.0 - smoothstep(0.50, 0.60, cb));
      m *= smoothstep(0.18, 0.32, y) * (1.0 - smoothstep(0.86, 0.96, y));
      return clamp(m, 0.0, 1.0);
    }
    vec3 softCel(vec3 c, float levels, float protect) {
      float y = max(luma(c), 0.0008);
      float scaled = y * levels;
      float band = floor(scaled);
      float f = fract(scaled);
      float stepped = (band + smoothstep(0.28, 0.72, f)) / levels;
      float mixedY = mix(stepped, y, protect);
      return clamp(c * (mixedY / y), 0.0, 1.0);
    }
    vec3 casSharpen(vec3 c, vec3 n, vec3 s, vec3 e, vec3 w, float amount) {
      vec3 mn = min(c, min(min(n, s), min(e, w)));
      vec3 mx = max(c, max(max(n, s), max(e, w)));
      vec3 amp = clamp(min(mn, 1.0 - mx) / max(mx, vec3(0.0008)), 0.0, 1.0);
      amp = sqrt(amp);
      float peak = mix(-0.125, -0.2, clamp(amount, 0.0, 1.0));
      vec3 wv = amp * peak * mix(0.55, 1.15, clamp(amount, 0.0, 1.0));
      return clamp((c + (n + s + e + w) * wv) / (1.0 + 4.0 * wv), 0.0, 1.0);
    }
    void main() {
      vec3 src = samp(uTex, vUv);
      vec3 soft = samp(uSmooth, vUv);
      float skin = skinMask(src) * uSkin;
      float protect = uStyle == 7 ? max(skin, 0.9) : skin;
      vec3 c = softCel(mix(src, soft, 0.18), max(uLevels, 2.0), protect);
      c = (c - 0.5) * uContrast + 0.5;
      c *= uBright;
      c = adjustSat(c, uSat);
      float y = luma(c);
      vec3 shadowTint = vec3(0.92, 0.96, 1.08);
      vec3 highlightTint = vec3(1.08, 1.02, 0.94);
      c *= mix(shadowTint, highlightTint, smoothstep(0.18, 0.82, y));
      c = mix(c, c * vec3(1.04, 1.01, 0.97), clamp(uWarm, 0.0, 1.0));
      if (uStyle == 1) {
        c = mix(c, vec3(0.98, 0.91, 0.80), 0.12);
        c = mix(c, vec3(luma(c)), 0.06);
        c.r = pow(max(c.r, 0.0), 0.94);
        c.b = pow(max(c.b, 0.0), 1.06);
      } else if (uStyle == 2) {
        c = adjustSat(c, 1.12);
        c.b = min(1.0, c.b * 1.08 + 0.03 * smoothstep(0.35, 0.9, y));
        c.r = min(1.0, c.r * 1.04);
        c += vec3(0.04, 0.05, 0.08) * smoothstep(0.62, 1.0, y);
      } else if (uStyle == 4) {
        float paper = 0.97 + 0.03 * sin(vUv.x * 48.0) * sin(vUv.y * 42.0);
        c = mix(c, vec3(luma(c)), 0.05) * paper;
        c = mix(c, vec3(0.97, 0.93, 0.86), 0.07);
      } else if (uStyle == 5) {
        vec3 neon = mix(vec3(0.55, 0.08, 0.88), vec3(0.05, 0.95, 0.98), smoothstep(0.22, 0.86, y));
        c = mix(c * vec3(0.82, 0.58, 1.18), neon, 0.42);
        c += vec3(0.16, 0.02, 0.26) * smoothstep(0.5, 1.0, y);
      } else if (uStyle == 6) {
        float g = luma(c);
        c = vec3(smoothstep(0.08, 0.94, g));
      } else if (uStyle == 7) {
        c = adjustSat(c, 1.06);
        c = mix(c, c * vec3(1.05, 1.01, 0.96), 0.35);
        c += vec3(0.03, 0.025, 0.015) * smoothstep(0.58, 1.0, y);
      }
      float yC = luma(src);
      float yL = luma(samp(uTex, vUv - vec2(uTexel.x, 0.0)));
      float yR = luma(samp(uTex, vUv + vec2(uTexel.x, 0.0)));
      float yD = luma(samp(uTex, vUv - vec2(0.0, uTexel.y)));
      float yU = luma(samp(uTex, vUv + vec2(0.0, uTexel.y)));
      float dLdx = (yR - yL) * 0.5;
      float dLdy = (yU - yD) * 0.5;
      float depth = clamp(uDepth3d, 0.0, 1.5);
      float bump = mix(1.6, 5.2, clamp(depth, 0.0, 1.0));
      vec3 N = normalize(vec3(-dLdx * bump, -dLdy * bump, 1.0));
      vec3 L = normalize(vec3(0.42, 0.58, 0.70));
      vec3 V = vec3(0.0, 0.0, 1.0);
      vec3 H = normalize(L + V);
      float ndotl = max(dot(N, L), 0.0);
      float spec = pow(max(dot(N, H), 0.0), mix(16.0, 40.0, clamp(depth, 0.0, 1.0)));
      float rim = pow(1.0 - max(dot(N, V), 0.0), 2.2);
      float ao = clamp(1.0 - length(vec2(dLdx, dLdy)) * mix(1.1, 3.2, clamp(depth, 0.0, 1.0)), 0.64, 1.0);
      c *= mix(1.0, 0.80 + 0.32 * ndotl, depth);
      c *= mix(1.0, ao, depth * 0.8);
      c += vec3(1.0, 0.97, 0.90) * spec * mix(0.06, 0.30, clamp(depth, 0.0, 1.0));
      vec3 rimTint = mix(vec3(0.55, 0.74, 1.0), vec3(1.0, 0.84, 0.64), clamp(uWarm, 0.0, 1.0));
      c += rimTint * rim * mix(0.03, 0.16, clamp(depth, 0.0, 1.0));
      float tl = luma(samp(uTex, vUv + vec2(-1.0, -1.0) * uTexel));
      float tc = luma(samp(uTex, vUv + vec2( 0.0, -1.0) * uTexel));
      float tr = luma(samp(uTex, vUv + vec2( 1.0, -1.0) * uTexel));
      float ml = luma(samp(uTex, vUv + vec2(-1.0,  0.0) * uTexel));
      float mr = luma(samp(uTex, vUv + vec2( 1.0,  0.0) * uTexel));
      float bl = luma(samp(uTex, vUv + vec2(-1.0,  1.0) * uTexel));
      float bc = luma(samp(uTex, vUv + vec2( 0.0,  1.0) * uTexel));
      float br = luma(samp(uTex, vUv + vec2( 1.0,  1.0) * uTexel));
      float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
      float gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
      float sobel = length(vec2(gx, gy));
      float lo = mix(0.07, 0.14, uSoft);
      float hi = mix(0.22, 0.42, uSoft);
      float ink = smoothstep(lo, hi, sobel * uLine);
      if (uStyle == 7) ink *= 0.18;
      vec3 sharp = clamp(c + (src - soft) * uSharpen, 0.0, 1.0);
      float glow = smoothstep(0.68, 1.0, luma(sharp));
      vec3 color = sharp + sharp * glow * uBloom;
      vec3 inkColor = vec3(0.07, 0.06, 0.08);
      if (uStyle == 5) inkColor = vec3(0.08, 0.02, 0.16);
      if (uStyle == 6) inkColor = vec3(0.03);
      color = mix(color, inkColor, ink);
      color = (color - 0.5) * 1.06 + 0.5;
      vec3 n = samp(uTex, vUv + vec2(0.0, -uTexel.y));
      vec3 s = samp(uTex, vUv + vec2(0.0, uTexel.y));
      vec3 e = samp(uTex, vUv + vec2(uTexel.x, 0.0));
      vec3 w = samp(uTex, vUv + vec2(-uTexel.x, 0.0));
      color = casSharpen(color, n, s, e, w, clamp(uSharpness, 0.0, 1.0));
      gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
    }
  `;

  function compile(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const info = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(info || "Shader derlenemedi");
    }
    return shader;
  }

  function createProgram(gl, fragSource) {
    const vs = compile(gl, gl.VERTEX_SHADER, VERT);
    const fs = compile(gl, gl.FRAGMENT_SHADER, fragSource);
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, "aPos");
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(info || "Program bağlanamadı");
    }
    return program;
  }

  function clamp(v, a, b) {
    return Math.min(b, Math.max(a, v));
  }

  function luma(r, g, b) {
    return 0.299 * r + 0.587 * g + 0.114 * b;
  }

  function even(value) {
    const n = Math.max(2, Math.round(value));
    return n % 2 === 0 ? n : n + 1;
  }

  function fitInside(srcW, srcH, maxW, maxH) {
    const scale = Math.min(maxW / Math.max(srcW, 1), maxH / Math.max(srcH, 1), 1);
    return { width: even(srcW * scale), height: even(srcH * scale) };
  }

  function fitBox(srcW, srcH, maxW, maxH) {
    const scale = Math.min(maxW / Math.max(srcW, 1), maxH / Math.max(srcH, 1));
    return { width: even(srcW * scale), height: even(srcH * scale) };
  }

  function exportSize(srcW, srcH, mode) {
    if (mode === "fullhd") return fitBox(srcW, srcH, 1920, 1080);
    if (mode === "original") {
      if (srcW <= 1920 && srcH <= 1080) return { width: even(srcW), height: even(srcH) };
      return fitInside(srcW, srcH, 1920, 1080);
    }
    return fitBox(srcW, srcH, 1280, 720);
  }

  function previewSize(srcW, srcH) {
    const mobile = (global.innerWidth || 1280) < 700;
    const cap = mobile ? 720 : 960;
    const dpr = Math.min(Math.max(Number(global.devicePixelRatio) || 1, 1), 2);
    const longSide = Math.min(cap, Math.round(cap * Math.min(dpr, 1)));
    const srcLong = Math.max(srcW, srcH, 1);
    const scale = Math.min(1, longSide / srcLong);
    return { width: even(srcW * scale), height: even(srcH * scale) };
  }

  function styleExtras(styleId) {
    return STYLE_PRESETS[styleId] || STYLE_PRESETS["3d-sinema"];
  }

  class AnimeEngine {
    constructor(canvas) {
      this.canvas = canvas;
      this.displayCtx = canvas.getContext("2d", { alpha: false, desynchronized: true });
      this.mode = "cpu";
      this.glVersion = 0;
      this.lost = false;
      this.cpuBusy = false;
      this.cpuReady = false;
      this.width = 2;
      this.height = 2;
      this.lastFrameMs = 0;
      this.glCanvas = document.createElement("canvas");
      this.cpuCanvas = document.createElement("canvas");
      this.cpuCtx = this.cpuCanvas.getContext("2d", { willReadFrequently: true });
      this.srcCanvas = document.createElement("canvas");
      this.srcCtx = this.srcCanvas.getContext("2d", { alpha: false });
      this.targets = null;
      this.programs = null;
      this.quad = null;
      this.sourceTex = null;
      this.lastSource = null;

      this.onLost = (event) => {
        event.preventDefault();
        this.lost = true;
        this.mode = this.glVersion ? "webgl-lost" : this.mode;
      };
      this.onRestored = () => {
        this.lost = false;
        try {
          this.initGl();
          this.resize(this.width, this.height, true);
        } catch (error) {
          console.warn("WebGL geri yüklenemedi, CPU yedek kullanılacak.", error);
          this.useCpuFallback();
        }
      };
      this.glCanvas.addEventListener("webglcontextlost", this.onLost, false);
      this.glCanvas.addEventListener("webglcontextrestored", this.onRestored, false);

      const opts = {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: true,
        powerPreference: "low-power",
        desynchronized: true,
      };
      let gl = this.glCanvas.getContext("webgl2", opts);
      let version = 2;
      if (!gl) {
        gl = this.glCanvas.getContext("webgl", opts) || this.glCanvas.getContext("experimental-webgl", opts);
        version = gl ? 1 : 0;
      }
      if (gl) {
        this.gl = gl;
        this.glVersion = version;
        try {
          this.initGl();
          this.mode = version === 2 ? "webgl2" : "webgl1";
        } catch (error) {
          console.warn("WebGL hattı kurulamadı, CPU yedek kullanılacak.", error);
          this.useCpuFallback();
        }
      } else {
        this.useCpuFallback();
      }
    }

    get hardwareAccelerated() {
      return this.mode === "webgl2" || this.mode === "webgl1";
    }

    get backendLabel() {
      if (this.mode === "webgl2") return "GPU WebGL Aktif";
      if (this.mode === "webgl1") return "GPU WebGL Aktif";
      if (this.mode === "webgl-lost") return "GPU bağlamı yenileniyor";
      return "CPU yedek hat";
    }

    useCpuFallback() {
      this.releaseGpu();
      this.gl = null;
      this.glVersion = 0;
      this.mode = "cpu";
    }

    initGl() {
      const gl = this.gl;
      this.programs = {
        smooth: createProgram(gl, FRAG_SMOOTH),
        look: createProgram(gl, FRAG_LOOK),
      };
      this.quad = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      this.sourceTex = this.makeTexture();
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
    }

    makeTexture() {
      const gl = this.gl;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return tex;
    }

    makeTarget(width, height) {
      const gl = this.gl;
      const tex = this.makeTexture();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (status !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error("Framebuffer oluşturulamadı");
      }
      return { tex, fbo, width, height };
    }

    destroyTarget(target) {
      if (!target || !this.gl) return;
      this.gl.deleteFramebuffer(target.fbo);
      this.gl.deleteTexture(target.tex);
    }

    releaseTargets() {
      if (!this.targets) return;
      Object.keys(this.targets).forEach((key) => this.destroyTarget(this.targets[key]));
      this.targets = null;
    }

    releaseGpu() {
      if (!this.gl) {
        this.releaseTargets();
        return;
      }
      this.releaseTargets();
      if (this.programs) {
        Object.keys(this.programs).forEach((key) => this.gl.deleteProgram(this.programs[key]));
        this.programs = null;
      }
      if (this.quad) this.gl.deleteBuffer(this.quad);
      if (this.sourceTex) this.gl.deleteTexture(this.sourceTex);
      this.quad = null;
      this.sourceTex = null;
    }

    reset() {
      this.lastSource = null;
      this.cpuBusy = false;
      if (this.gl && !this.lost) {
        this.releaseTargets();
        this.gl.bindTexture(this.gl.TEXTURE_2D, this.sourceTex);
        this.gl.texImage2D(this.gl.TEXTURE_2D, 0, this.gl.RGBA, 1, 1, 0, this.gl.RGBA, this.gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      }
    }

    resize(width, height, force) {
      const w = even(width);
      const h = even(height);
      if (!force && this.width === w && this.height === h && this.canvas.width === w && this.canvas.height === h) {
        return;
      }
      this.width = w;
      this.height = h;
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      if (this.glCanvas.width !== w || this.glCanvas.height !== h) {
        this.glCanvas.width = w;
        this.glCanvas.height = h;
      }
      if (this.srcCanvas.width !== w || this.srcCanvas.height !== h) {
        this.srcCanvas.width = w;
        this.srcCanvas.height = h;
      }
      if (this.gl && !this.lost) {
        this.releaseTargets();
        this.targets = {
          ping: this.makeTarget(w, h),
          pong: this.makeTarget(w, h),
        };
        this.gl.viewport(0, 0, w, h);
      }
    }

    uploadSource(source) {
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.sourceTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      } catch {
        this.srcCtx.drawImage(source, 0, 0, this.width, this.height);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.srcCanvas);
      }
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    }

    drawQuad(program) {
      const gl = this.gl;
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    bindTarget(target) {
      const gl = this.gl;
      if (target) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
        gl.viewport(0, 0, target.width, target.height);
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.width, this.height);
      }
    }

    pass(program, target, textures, uniforms) {
      const gl = this.gl;
      this.bindTarget(target);
      gl.useProgram(program);
      textures.forEach((entry, index) => {
        gl.activeTexture(gl.TEXTURE0 + index);
        gl.bindTexture(gl.TEXTURE_2D, entry.tex);
        const loc = gl.getUniformLocation(program, entry.name);
        if (loc) gl.uniform1i(loc, index);
      });
      Object.keys(uniforms || {}).forEach((name) => {
        const loc = gl.getUniformLocation(program, name);
        if (!loc) return;
        const value = uniforms[name];
        if (typeof value === "number") gl.uniform1f(loc, value);
        else if (Array.isArray(value) && value.length === 2) gl.uniform2f(loc, value[0], value[1]);
        else if (value && value.i != null) gl.uniform1i(loc, value.i);
      });
      this.drawQuad(program);
    }

    renderGl(source, settings, styleId) {
      const extras = styleExtras(styleId);
      const texel = [1 / this.width, 1 / this.height];
      const smooth = clamp(settings.smoothing, 0, 1);
      const sharpness = clamp(settings.sharpness == null ? extras.sharpness : settings.sharpness, 0, 1.5);
      const depth3d = clamp(settings.depth3d == null ? extras.depth3d : settings.depth3d, 0, 1.5);
      this.uploadSource(source);
      const t = this.targets;
      this.pass(this.programs.smooth, t.ping, [{ name: "uTex", tex: this.sourceTex }], {
        uTexel: texel,
        uDir: [1, 0],
        uSmooth: smooth,
      });
      this.pass(this.programs.smooth, t.pong, [{ name: "uTex", tex: t.ping.tex }], {
        uTexel: texel,
        uDir: [0, 1],
        uSmooth: smooth,
      });
      this.pass(
        this.programs.look,
        null,
        [
          { name: "uTex", tex: this.sourceTex },
          { name: "uSmooth", tex: t.pong.tex },
        ],
        {
          uTexel: texel,
          uSat: settings.saturation,
          uLevels: settings.celLevels,
          uBright: settings.brightness,
          uContrast: settings.contrast,
          uLine: settings.lineStrength,
          uSoft: extras.inkSoft,
          uSkin: extras.skinProtect,
          uWarm: extras.warmth,
          uBloom: extras.bloom,
          uSharpen: extras.sharpen,
          uSharpness: sharpness,
          uDepth3d: depth3d,
          uStyle: { i: STYLE_INDEX[styleId] == null ? 7 : STYLE_INDEX[styleId] },
        }
      );
      this.displayCtx.imageSmoothingEnabled = false;
      this.displayCtx.drawImage(this.glCanvas, 0, 0, this.width, this.height);
    }

    renderCpu(source, settings, styleId) {
      if (this.cpuBusy) return;
      this.cpuBusy = true;
      const work = () => {
        try {
          this.processCpu(source, settings, styleId);
        } finally {
          this.cpuBusy = false;
        }
      };
      global.setTimeout(work, 0);
    }

    processCpu(source, settings, styleId) {
      const maxW = 420;
      const scale = Math.min(1, maxW / this.width);
      const w = Math.max(2, Math.round(this.width * scale));
      const h = Math.max(2, Math.round(this.height * scale));
      if (this.cpuCanvas.width !== w || this.cpuCanvas.height !== h) {
        this.cpuCanvas.width = w;
        this.cpuCanvas.height = h;
      }
      this.cpuCtx.drawImage(source, 0, 0, w, h);
      const src = this.cpuCtx.getImageData(0, 0, w, h);
      const out = this.cpuCtx.createImageData(w, h);
      const s = src.data;
      const d = out.data;
      const extras = styleExtras(styleId);
      const levels = Math.max(2, settings.celLevels);
      const sharpness = clamp(settings.sharpness == null ? extras.sharpness : settings.sharpness, 0, 1.5);
      const depth3d = clamp(settings.depth3d == null ? extras.depth3d : settings.depth3d, 0, 1.5);
      const idx = (x, y) => (clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)) * 4;
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const i0 = idx(x, y);
          let rf = s[i0] / 255;
          let gf = s[i0 + 1] / 255;
          let bf = s[i0 + 2] / 255;
          const yv = Math.max(luma(rf, gf, bf), 0.001);
          const stepped = Math.round(yv * levels) / levels;
          const protect = styleId === "3d-sinema" ? 0.9 : extras.skinProtect * 0.35;
          const scaleY = (stepped * (1 - protect) + yv * protect) / yv;
          rf = clamp(rf * scaleY, 0, 1);
          gf = clamp(gf * scaleY, 0, 1);
          bf = clamp(bf * scaleY, 0, 1);
          rf = clamp((rf - 0.5) * settings.contrast + 0.5, 0, 1) * settings.brightness;
          gf = clamp((gf - 0.5) * settings.contrast + 0.5, 0, 1) * settings.brightness;
          bf = clamp((bf - 0.5) * settings.contrast + 0.5, 0, 1) * settings.brightness;
          const y2 = luma(rf, gf, bf);
          rf = y2 + (rf - y2) * settings.saturation;
          gf = y2 + (gf - y2) * settings.saturation;
          bf = y2 + (bf - y2) * settings.saturation;
          if (styleId === "ghibli") {
            rf = rf * 0.94 + 0.05;
            gf = gf * 0.96 + 0.04;
            bf = bf * 0.9 + 0.04;
          } else if (styleId === "cyberpunk") {
            rf = rf * 0.85 + y2 * 0.18;
            gf = gf * 0.7 + 0.12;
            bf = Math.min(1, bf * 1.16 + 0.08);
          } else if (styleId === "manga") {
            rf = gf = bf = y2;
          } else if (styleId === "shinkai") {
            bf = Math.min(1, bf * 1.08);
            rf = Math.min(1, rf * 1.04);
          } else if (styleId === "3d-sinema") {
            rf = Math.min(1, rf * 1.04);
            bf = bf * 0.98;
          }
          const sampleL = (ox, oy) => {
            const q = idx(x + ox, y + oy);
            return luma(s[q] / 255, s[q + 1] / 255, s[q + 2] / 255);
          };
          const gx = -sampleL(-1, 0) + sampleL(1, 0);
          const gy = -sampleL(0, -1) + sampleL(0, 1);
          const ndotl = clamp(0.55 + (-gx * 0.7 - gy * 0.9) * depth3d, 0.35, 1.15);
          rf = clamp(rf * ndotl, 0, 1);
          gf = clamp(gf * ndotl, 0, 1);
          bf = clamp(bf * ndotl, 0, 1);
          const detail = yv - (sampleL(-1, 0) + sampleL(1, 0) + sampleL(0, -1) + sampleL(0, 1)) * 0.25;
          rf = clamp(rf + detail * sharpness, 0, 1);
          gf = clamp(gf + detail * sharpness, 0, 1);
          bf = clamp(bf + detail * sharpness, 0, 1);
          const edge = Math.hypot(gx, gy) * settings.lineStrength * (styleId === "3d-sinema" ? 0.2 : 1);
          const ink = clamp((edge - 0.08) / 0.22, 0, 1);
          const inkRgb = styleId === "manga" ? 8 : 16;
          const o = (y * w + x) * 4;
          d[o] = Math.round(clamp(rf * 255 * (1 - ink) + inkRgb * ink, 0, 255));
          d[o + 1] = Math.round(clamp(gf * 255 * (1 - ink) + inkRgb * ink, 0, 255));
          d[o + 2] = Math.round(clamp(bf * 255 * (1 - ink) + inkRgb * ink, 0, 255));
          d[o + 3] = 255;
        }
      }
      this.cpuCtx.putImageData(out, 0, 0);
      this.displayCtx.imageSmoothingEnabled = true;
      this.displayCtx.imageSmoothingQuality = "high";
      this.displayCtx.drawImage(this.cpuCanvas, 0, 0, this.width, this.height);
    }

    render(source, settings, styleId, width, height) {
      const started = typeof performance !== "undefined" ? performance.now() : Date.now();
      this.resize(width, height);
      if (this.lost) return;
      if (this.hardwareAccelerated && this.gl && this.targets) {
        try {
          this.renderGl(source, settings, styleId);
          this.lastFrameMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - started;
          return;
        } catch (error) {
          console.warn("WebGL kare işlenemedi, CPU yedek denenecek.", error);
          this.useCpuFallback();
        }
      }
      this.renderCpu(source, settings, styleId);
      this.lastFrameMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - started;
    }

    dispose() {
      this.releaseGpu();
      this.glCanvas.removeEventListener("webglcontextlost", this.onLost, false);
      this.glCanvas.removeEventListener("webglcontextrestored", this.onRestored, false);
    }
  }

  global.AnimeEngine = AnimeEngine;
  global.ANIME_STYLES = STYLE_PRESETS;
  global.ANIME_DEFAULT_STYLE = "3d-sinema";
  global.AnimeSize = { exportSize, previewSize, fitInside, even };
})(window);
