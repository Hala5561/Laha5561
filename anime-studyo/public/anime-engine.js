(function (global) {
  "use strict";

  const STYLE_PRESETS = {
    "cizgi-sinema": {
      id: "cizgi-sinema",
      name: "Çizgi Sinema HD",
      lineStrength: 0.78,
      saturation: 1.28,
      smoothing: 0.74,
      celLevels: 7,
      brightness: 1.05,
      contrast: 1.12,
      bloom: 0.18,
      sharpen: 0.38,
      inkSoft: 0.58,
      skinProtect: 0.74,
      warmth: 0.18,
    },
    ghibli: {
      id: "ghibli",
      name: "Studio Ghibli",
      lineStrength: 0.42,
      saturation: 0.94,
      smoothing: 0.86,
      celLevels: 9,
      brightness: 1.1,
      contrast: 0.96,
      bloom: 0.12,
      sharpen: 0.16,
      inkSoft: 0.72,
      skinProtect: 0.8,
      warmth: 0.34,
    },
    shinkai: {
      id: "shinkai",
      name: "Makoto Shinkai",
      lineStrength: 0.7,
      saturation: 1.42,
      smoothing: 0.62,
      celLevels: 8,
      brightness: 1.08,
      contrast: 1.18,
      bloom: 0.28,
      sharpen: 0.42,
      inkSoft: 0.5,
      skinProtect: 0.7,
      warmth: 0.08,
    },
    modern: {
      id: "modern",
      name: "Modern Anime",
      lineStrength: 0.96,
      saturation: 1.34,
      smoothing: 0.58,
      celLevels: 6,
      brightness: 1.06,
      contrast: 1.16,
      bloom: 0.14,
      sharpen: 0.36,
      inkSoft: 0.42,
      skinProtect: 0.66,
      warmth: 0.1,
    },
    suluboya: {
      id: "suluboya",
      name: "Suluboya Masal",
      lineStrength: 0.34,
      saturation: 1.08,
      smoothing: 0.92,
      celLevels: 10,
      brightness: 1.12,
      contrast: 0.92,
      bloom: 0.14,
      sharpen: 0.1,
      inkSoft: 0.8,
      skinProtect: 0.78,
      warmth: 0.28,
    },
    cyberpunk: {
      id: "cyberpunk",
      name: "Cyberpunk Neon",
      lineStrength: 1.08,
      saturation: 1.5,
      smoothing: 0.5,
      celLevels: 5,
      brightness: 1.02,
      contrast: 1.3,
      bloom: 0.32,
      sharpen: 0.4,
      inkSoft: 0.36,
      skinProtect: 0.4,
      warmth: -0.12,
    },
    klasik: {
      id: "klasik",
      name: "Klasik Anime",
      lineStrength: 0.92,
      saturation: 1.22,
      smoothing: 0.64,
      celLevels: 6,
      brightness: 1.04,
      contrast: 1.14,
      bloom: 0.12,
      sharpen: 0.28,
      inkSoft: 0.48,
      skinProtect: 0.6,
      warmth: 0.12,
    },
    manga: {
      id: "manga",
      name: "Manga Siyah-Beyaz",
      lineStrength: 1.25,
      saturation: 0,
      smoothing: 0.42,
      celLevels: 4,
      brightness: 1.06,
      contrast: 1.38,
      bloom: 0.04,
      sharpen: 0.32,
      inkSoft: 0.3,
      skinProtect: 0.2,
      warmth: 0,
    },
    shonen: {
      id: "shonen",
      name: "Shonen Canlı",
      lineStrength: 1.18,
      saturation: 1.55,
      smoothing: 0.46,
      celLevels: 5,
      brightness: 1.08,
      contrast: 1.22,
      bloom: 0.16,
      sharpen: 0.34,
      inkSoft: 0.4,
      skinProtect: 0.55,
      warmth: 0.16,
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
  };

  const VERT = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() {
      vUv = aPos * 0.5 + 0.5;
      gl_Position = vec4(aPos, 0.0, 1.0);
    }
  `;

  // 5-tap separable Gaussian. Two cheap passes replace the old 11-tap bilateral + 7x3 aniso loops.
  const FRAG_SMOOTH = `
    precision mediump float;
    varying vec2 vUv;
    uniform sampler2D uTex;
    uniform vec2 uTexel;
    uniform vec2 uDir;
    uniform float uSmooth;
    void main() {
      vec2 stepv = uDir * uTexel * mix(0.85, 1.55, clamp(uSmooth, 0.0, 1.0));
      vec3 c0 = texture2D(uTex, vUv).rgb;
      vec3 c1 = texture2D(uTex, clamp(vUv + stepv, vec2(0.001), vec2(0.999))).rgb;
      vec3 c2 = texture2D(uTex, clamp(vUv - stepv, vec2(0.001), vec2(0.999))).rgb;
      vec3 c3 = texture2D(uTex, clamp(vUv + stepv * 2.0, vec2(0.001), vec2(0.999))).rgb;
      vec3 c4 = texture2D(uTex, clamp(vUv - stepv * 2.0, vec2(0.001), vec2(0.999))).rgb;
      vec3 blur = c0 * 0.375 + (c1 + c2) * 0.25 + (c3 + c4) * 0.0625;
      gl_FragColor = vec4(mix(c0, blur, clamp(uSmooth, 0.0, 1.0)), 1.0);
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
    void main() {
      vec3 src = samp(uTex, vUv);
      vec3 soft = samp(uSmooth, vUv);
      float skin = skinMask(soft) * uSkin;
      vec3 c = softCel(soft, max(uLevels, 2.0), skin);
      c = (c - 0.5) * uContrast + 0.5;
      c *= uBright;
      c = adjustSat(c, uSat);
      float y = luma(c);
      vec3 shadowTint = vec3(0.92, 0.96, 1.08);
      vec3 highlightTint = vec3(1.08, 1.02, 0.94);
      c *= mix(shadowTint, highlightTint, smoothstep(0.18, 0.82, y));
      c = mix(c, c * vec3(1.04, 1.01, 0.97), clamp(uWarm, 0.0, 1.0));
      if (uStyle == 1) {
        c = mix(c, vec3(0.98, 0.91, 0.80), 0.18);
        c = mix(c, vec3(luma(c)), 0.10);
        c.r = pow(max(c.r, 0.0), 0.92);
        c.b = pow(max(c.b, 0.0), 1.08);
      } else if (uStyle == 2) {
        c = adjustSat(c, 1.12);
        c.b = min(1.0, c.b * 1.08 + 0.03 * smoothstep(0.35, 0.9, y));
        c.r = min(1.0, c.r * 1.04);
        c += vec3(0.04, 0.05, 0.08) * smoothstep(0.62, 1.0, y);
      } else if (uStyle == 4) {
        float paper = 0.96 + 0.04 * sin(vUv.x * 48.0) * sin(vUv.y * 42.0);
        c = mix(c, vec3(luma(c)), 0.08) * paper;
        c = mix(c, vec3(0.97, 0.93, 0.86), 0.10);
      } else if (uStyle == 5) {
        vec3 neon = mix(vec3(0.55, 0.08, 0.88), vec3(0.05, 0.95, 0.98), smoothstep(0.22, 0.86, y));
        c = mix(c * vec3(0.82, 0.58, 1.18), neon, 0.48);
        c += vec3(0.16, 0.02, 0.26) * smoothstep(0.5, 1.0, y);
      } else if (uStyle == 6) {
        float g = luma(c);
        c = vec3(smoothstep(0.08, 0.94, g));
      }
      float tl = luma(samp(uSmooth, vUv + vec2(-1.0, -1.0) * uTexel));
      float tc = luma(samp(uSmooth, vUv + vec2( 0.0, -1.0) * uTexel));
      float tr = luma(samp(uSmooth, vUv + vec2( 1.0, -1.0) * uTexel));
      float ml = luma(samp(uSmooth, vUv + vec2(-1.0,  0.0) * uTexel));
      float mr = luma(samp(uSmooth, vUv + vec2( 1.0,  0.0) * uTexel));
      float bl = luma(samp(uSmooth, vUv + vec2(-1.0,  1.0) * uTexel));
      float bc = luma(samp(uSmooth, vUv + vec2( 0.0,  1.0) * uTexel));
      float br = luma(samp(uSmooth, vUv + vec2( 1.0,  1.0) * uTexel));
      float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
      float gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
      float sobel = length(vec2(gx, gy));
      float lo = mix(0.06, 0.13, uSoft);
      float hi = mix(0.20, 0.40, uSoft);
      float ink = smoothstep(lo, hi, sobel * uLine);
      vec3 sharp = clamp(c + (c - soft) * uSharpen, 0.0, 1.0);
      float glow = smoothstep(0.62, 1.0, luma(sharp));
      vec3 color = sharp + sharp * glow * uBloom;
      vec3 inkColor = vec3(0.07, 0.06, 0.08);
      if (uStyle == 5) inkColor = vec3(0.08, 0.02, 0.16);
      if (uStyle == 6) inkColor = vec3(0.03);
      color = mix(color, inkColor, ink);
      color = (color - 0.5) * 1.04 + 0.5;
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
    const longSide = global.innerWidth < 700 ? 640 : 720;
    const srcLong = Math.max(srcW, srcH, 1);
    const scale = Math.min(1, longSide / srcLong);
    return { width: even(srcW * scale), height: even(srcH * scale) };
  }

  function styleExtras(styleId) {
    return STYLE_PRESETS[styleId] || STYLE_PRESETS["cizgi-sinema"];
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
          uStyle: { i: STYLE_INDEX[styleId] || 0 },
        }
      );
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
      const maxW = 280;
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
      const idx = (x, y) => (clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)) * 4;
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const i0 = idx(x, y);
          let rf = s[i0] / 255;
          let gf = s[i0 + 1] / 255;
          let bf = s[i0 + 2] / 255;
          const yv = Math.max(luma(rf, gf, bf), 0.001);
          const stepped = Math.round(yv * levels) / levels;
          const scaleY = (stepped * (1 - extras.skinProtect * 0.35) + yv * extras.skinProtect * 0.35) / yv;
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
            rf = rf * 0.92 + 0.08;
            gf = gf * 0.94 + 0.07;
            bf = bf * 0.88 + 0.05;
          } else if (styleId === "cyberpunk") {
            rf = rf * 0.85 + y2 * 0.18;
            gf = gf * 0.7 + 0.12;
            bf = Math.min(1, bf * 1.16 + 0.08);
          } else if (styleId === "manga") {
            rf = gf = bf = y2;
          } else if (styleId === "shinkai") {
            bf = Math.min(1, bf * 1.08);
            rf = Math.min(1, rf * 1.04);
          }
          const sampleL = (ox, oy) => {
            const q = idx(x + ox, y + oy);
            return luma(s[q] / 255, s[q + 1] / 255, s[q + 2] / 255);
          };
          const gx = -sampleL(-1, 0) + sampleL(1, 0);
          const gy = -sampleL(0, -1) + sampleL(0, 1);
          const edge = Math.hypot(gx, gy) * settings.lineStrength;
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
  global.ANIME_DEFAULT_STYLE = "cizgi-sinema";
  global.AnimeSize = { exportSize, previewSize, fitInside, even };
})(window);
