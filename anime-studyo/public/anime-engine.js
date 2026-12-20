(function (global) {
  "use strict";

  const STYLE_PRESETS = {
    klasik: {
      id: "klasik",
      name: "Klasik Anime",
      lineStrength: 0.92,
      saturation: 1.22,
      smoothing: 0.64,
      celLevels: 6,
      brightness: 1.04,
      contrast: 1.14,
    },
    ghibli: {
      id: "ghibli",
      name: "Ghibli Pastel",
      lineStrength: 0.48,
      saturation: 0.92,
      smoothing: 0.82,
      celLevels: 8,
      brightness: 1.1,
      contrast: 0.96,
    },
    cyberpunk: {
      id: "cyberpunk",
      name: "Cyberpunk Neon",
      lineStrength: 1.05,
      saturation: 1.45,
      smoothing: 0.5,
      celLevels: 5,
      brightness: 1.02,
      contrast: 1.28,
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
    },
  };

  const VERT = `#version 300 es
    in vec2 aPos;
    out vec2 vUv;
    void main() {
      vUv = aPos * 0.5 + 0.5;
      gl_Position = vec4(aPos, 0.0, 1.0);
    }
  `;

  const FRAG = `#version 300 es
    precision highp float;
    in vec2 vUv;
    out vec4 fragColor;
    uniform sampler2D uTex;
    uniform vec2 uTexel;
    uniform float uLine;
    uniform float uSat;
    uniform float uSmooth;
    uniform float uLevels;
    uniform float uBright;
    uniform float uContrast;
    uniform int uStyle;

    float luma(vec3 c) {
      return dot(c, vec3(0.299, 0.587, 0.114));
    }

    vec3 sampleRgb(vec2 uv) {
      return texture(uTex, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
    }

    vec3 kuwahara(vec2 uv, float radius) {
      vec3 mean[4];
      float varSum[4];
      for (int q = 0; q < 4; q++) {
        mean[q] = vec3(0.0);
        varSum[q] = 0.0;
      }
      int r = int(clamp(radius, 1.0, 4.0));
      for (int q = 0; q < 4; q++) {
        vec3 sum = vec3(0.0);
        vec3 sumSq = vec3(0.0);
        float count = 0.0;
        int x0 = (q == 0 || q == 2) ? -r : 0;
        int x1 = (q == 0 || q == 2) ? 0 : r;
        int y0 = (q == 0 || q == 1) ? -r : 0;
        int y1 = (q == 0 || q == 1) ? 0 : r;
        for (int y = -4; y <= 4; y++) {
          for (int x = -4; x <= 4; x++) {
            if (x < x0 || x > x1 || y < y0 || y > y1) continue;
            vec3 c = sampleRgb(uv + vec2(float(x), float(y)) * uTexel);
            sum += c;
            sumSq += c * c;
            count += 1.0;
          }
        }
        mean[q] = sum / max(count, 1.0);
        vec3 variance = abs(sumSq / max(count, 1.0) - mean[q] * mean[q]);
        varSum[q] = variance.r + variance.g + variance.b;
      }
      int best = 0;
      float bestVar = varSum[0];
      for (int q = 1; q < 4; q++) {
        if (varSum[q] < bestVar) {
          bestVar = varSum[q];
          best = q;
        }
      }
      return mean[best];
    }

    vec3 bilateral(vec2 uv, vec3 center, float radius) {
      vec3 sum = vec3(0.0);
      float wsum = 0.0;
      float sigmaS = mix(1.1, 2.6, radius);
      float sigmaR = mix(0.08, 0.22, radius);
      for (int y = -3; y <= 3; y++) {
        for (int x = -3; x <= 3; x++) {
          vec3 c = sampleRgb(uv + vec2(float(x), float(y)) * uTexel);
          float ds = float(x * x + y * y);
          float dc = dot(c - center, c - center);
          float w = exp(-ds / (2.0 * sigmaS * sigmaS)) * exp(-dc / (2.0 * sigmaR * sigmaR));
          sum += c * w;
          wsum += w;
        }
      }
      return sum / max(wsum, 0.0001);
    }

    float sobel(vec2 uv) {
      float tl = luma(sampleRgb(uv + vec2(-1.0, -1.0) * uTexel));
      float tc = luma(sampleRgb(uv + vec2( 0.0, -1.0) * uTexel));
      float tr = luma(sampleRgb(uv + vec2( 1.0, -1.0) * uTexel));
      float ml = luma(sampleRgb(uv + vec2(-1.0,  0.0) * uTexel));
      float mr = luma(sampleRgb(uv + vec2( 1.0,  0.0) * uTexel));
      float bl = luma(sampleRgb(uv + vec2(-1.0,  1.0) * uTexel));
      float bc = luma(sampleRgb(uv + vec2( 0.0,  1.0) * uTexel));
      float br = luma(sampleRgb(uv + vec2( 1.0,  1.0) * uTexel));
      float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
      float gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
      return length(vec2(gx, gy));
    }

    vec3 adjustSat(vec3 c, float sat) {
      float y = luma(c);
      return mix(vec3(y), c, sat);
    }

    vec3 grade(vec3 c) {
      c = (c - 0.5) * uContrast + 0.5;
      c *= uBright;
      c = adjustSat(c, uSat);
      if (uStyle == 1) {
        c = mix(c, vec3(0.98, 0.90, 0.78), 0.22);
        c.r = pow(max(c.r, 0.0), 0.90);
        c.g = pow(max(c.g, 0.0), 0.96);
        c.b = pow(max(c.b, 0.0), 1.10);
        c = mix(c, vec3(luma(c)), 0.16);
        c = mix(c, vec3(0.93, 0.86, 0.78), 0.08);
      } else if (uStyle == 2) {
        float y = luma(c);
        vec3 neon = mix(vec3(0.55, 0.08, 0.85), vec3(0.05, 0.95, 0.98), smoothstep(0.25, 0.85, y));
        c = mix(c * vec3(0.85, 0.55, 1.15), neon, 0.55);
        c += vec3(0.18, 0.02, 0.28) * smoothstep(0.45, 1.0, y);
        c.r *= 0.92;
      } else if (uStyle == 3) {
        float y = luma(c);
        float dots = step(0.55, fract(gl_FragCoord.x * 0.42) * fract(gl_FragCoord.y * 0.42) + y * 0.5);
        y = mix(smoothstep(0.18, 0.86, y), dots, 0.28);
        c = vec3(y);
      } else if (uStyle == 4) {
        c.r = min(1.0, c.r * 1.16 + 0.04);
        c.g = min(1.0, c.g * 1.06);
        c.b = min(1.0, c.b * 0.90);
        c = adjustSat(c, 1.18);
      } else {
        c = mix(c, vec3(c.r * 1.04, c.g * 1.01, c.b * 0.98), 0.35);
      }
      return clamp(c, 0.0, 1.0);
    }

    void main() {
      vec3 src = sampleRgb(vUv);
      float radius = mix(1.0, 4.0, uSmooth);
      vec3 painted = kuwahara(vUv, radius);
      painted = mix(src, painted, clamp(uSmooth, 0.0, 1.0));
      painted = mix(painted, bilateral(vUv, painted, uSmooth), 0.55 * uSmooth);
      float levels = max(uLevels, 2.0);
      vec3 cel = floor(painted * levels + 0.5) / levels;
      cel = grade(cel);
      float edge = sobel(vUv);
      float ink = smoothstep(0.08, 0.28, edge * uLine * 1.8);
      vec3 inkColor = (uStyle == 2) ? vec3(0.08, 0.02, 0.16) : vec3(0.05, 0.04, 0.07);
      if (uStyle == 3) inkColor = vec3(0.02);
      vec3 color = mix(cel, inkColor, ink);
      float glow = smoothstep(0.62, 1.0, luma(cel)) * (uStyle == 2 ? 0.22 : 0.08);
      color += glow * (uStyle == 2 ? vec3(0.35, 0.15, 0.55) : vec3(0.12, 0.08, 0.04));
      fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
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

  function styleIndex(styleId) {
    return { klasik: 0, ghibli: 1, cyberpunk: 2, manga: 3, shonen: 4 }[styleId] || 0;
  }

  function luma(r, g, b) {
    return 0.299 * r + 0.587 * g + 0.114 * b;
  }

  function clamp(v, a, b) {
    return Math.min(b, Math.max(a, v));
  }

  class AnimeEngine {
    constructor(canvas) {
      this.canvas = canvas;
      this.mode = "2d";
      this.gl = canvas.getContext("webgl2", {
        preserveDrawingBuffer: true,
        premultipliedAlpha: false,
        antialias: false,
      });
      if (this.gl) {
        try {
          this.initGl();
          this.mode = "webgl2";
        } catch (error) {
          console.warn("WebGL2 başlatılamadı, 2D yedek kullanılacak.", error);
          this.gl = null;
        }
      }
      if (!this.gl) {
        this.ctx = canvas.getContext("2d", { willReadFrequently: true });
        this.mode = "2d";
      }
      this.srcCanvas = document.createElement("canvas");
      this.srcCtx = this.srcCanvas.getContext("2d", { willReadFrequently: true });
    }

    initGl() {
      const gl = this.gl;
      const vs = compile(gl, gl.VERTEX_SHADER, VERT);
      const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
      const program = gl.createProgram();
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(program) || "Program bağlanamadı");
      }
      this.program = program;
      this.buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      this.texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.locs = {
        aPos: gl.getAttribLocation(program, "aPos"),
        uTex: gl.getUniformLocation(program, "uTex"),
        uTexel: gl.getUniformLocation(program, "uTexel"),
        uLine: gl.getUniformLocation(program, "uLine"),
        uSat: gl.getUniformLocation(program, "uSat"),
        uSmooth: gl.getUniformLocation(program, "uSmooth"),
        uLevels: gl.getUniformLocation(program, "uLevels"),
        uBright: gl.getUniformLocation(program, "uBright"),
        uContrast: gl.getUniformLocation(program, "uContrast"),
        uStyle: gl.getUniformLocation(program, "uStyle"),
      };
    }

    resize(width, height) {
      const w = Math.max(2, Math.round(width));
      const h = Math.max(2, Math.round(height));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      if (this.srcCanvas.width !== w || this.srcCanvas.height !== h) {
        this.srcCanvas.width = w;
        this.srcCanvas.height = h;
      }
    }

    drawSource(source, width, height) {
      this.resize(width, height);
      this.srcCtx.drawImage(source, 0, 0, width, height);
    }

    render(source, settings, styleId) {
      const width = this.canvas.width;
      const height = this.canvas.height;
      this.drawSource(source, width, height);
      if (this.mode === "webgl2") this.renderGl(settings, styleId);
      else this.render2d(settings, styleId);
    }

    renderGl(settings, styleId) {
      const gl = this.gl;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.useProgram(this.program);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      gl.enableVertexAttribArray(this.locs.aPos);
      gl.vertexAttribPointer(this.locs.aPos, 2, gl.FLOAT, false, 0, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.srcCanvas);
      gl.uniform1i(this.locs.uTex, 0);
      gl.uniform2f(this.locs.uTexel, 1 / this.canvas.width, 1 / this.canvas.height);
      gl.uniform1f(this.locs.uLine, settings.lineStrength);
      gl.uniform1f(this.locs.uSat, settings.saturation);
      gl.uniform1f(this.locs.uSmooth, settings.smoothing);
      gl.uniform1f(this.locs.uLevels, settings.celLevels);
      gl.uniform1f(this.locs.uBright, settings.brightness);
      gl.uniform1f(this.locs.uContrast, settings.contrast);
      gl.uniform1i(this.locs.uStyle, styleIndex(styleId));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    render2d(settings, styleId) {
      const w = this.canvas.width;
      const h = this.canvas.height;
      const src = this.srcCtx.getImageData(0, 0, w, h);
      const out = this.ctx.createImageData(w, h);
      const s = src.data;
      const d = out.data;
      const radius = Math.max(1, Math.round(1 + settings.smoothing * 2));
      const levels = Math.max(2, settings.celLevels);
      const idx = (x, y) => (clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)) * 4;

      const smooth = new Float32Array(w * h * 3);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          let bestVar = Infinity;
          let br = 0;
          let bg = 0;
          let bb = 0;
          for (let q = 0; q < 4; q += 1) {
            const x0 = q === 0 || q === 2 ? -radius : 0;
            const x1 = q === 0 || q === 2 ? 0 : radius;
            const y0 = q === 0 || q === 1 ? -radius : 0;
            const y1 = q === 0 || q === 1 ? 0 : radius;
            let sr = 0;
            let sg = 0;
            let sb = 0;
            let count = 0;
            let vr = 0;
            for (let oy = y0; oy <= y1; oy += 1) {
              for (let ox = x0; ox <= x1; ox += 1) {
                const i = idx(x + ox, y + oy);
                sr += s[i];
                sg += s[i + 1];
                sb += s[i + 2];
                count += 1;
              }
            }
            const mr = sr / count;
            const mg = sg / count;
            const mb = sb / count;
            for (let oy = y0; oy <= y1; oy += 1) {
              for (let ox = x0; ox <= x1; ox += 1) {
                const i = idx(x + ox, y + oy);
                vr += (s[i] - mr) ** 2 + (s[i + 1] - mg) ** 2 + (s[i + 2] - mb) ** 2;
              }
            }
            if (vr < bestVar) {
              bestVar = vr;
              br = mr;
              bg = mg;
              bb = mb;
            }
          }
          const p = (y * w + x) * 3;
          const mix = settings.smoothing;
          const i = idx(x, y);
          smooth[p] = s[i] * (1 - mix) + br * mix;
          smooth[p + 1] = s[i + 1] * (1 - mix) + bg * mix;
          smooth[p + 2] = s[i + 2] * (1 - mix) + bb * mix;
        }
      }

      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const p = (y * w + x) * 3;
          let r = Math.round((smooth[p] / 255) * levels) / levels;
          let g = Math.round((smooth[p + 1] / 255) * levels) / levels;
          let b = Math.round((smooth[p + 2] / 255) * levels) / levels;
          r = clamp((r - 0.5) * settings.contrast + 0.5, 0, 1) * settings.brightness;
          g = clamp((g - 0.5) * settings.contrast + 0.5, 0, 1) * settings.brightness;
          b = clamp((b - 0.5) * settings.contrast + 0.5, 0, 1) * settings.brightness;
          const yv = luma(r, g, b);
          r = yv + (r - yv) * settings.saturation;
          g = yv + (g - yv) * settings.saturation;
          b = yv + (b - yv) * settings.saturation;
          if (styleId === "ghibli") {
            r = r * 0.92 + 0.1;
            g = g * 0.94 + 0.08;
            b = b * 0.88 + 0.06;
          } else if (styleId === "cyberpunk") {
            r = r * 0.85 + yv * 0.2;
            g = g * 0.7 + 0.15;
            b = Math.min(1, b * 1.15 + 0.08);
          } else if (styleId === "manga") {
            const tone = ((x * 0.35) % 1) * ((y * 0.35) % 1) + yv * 0.55 > 0.62 ? 1 : yv;
            r = g = b = yv * 0.82 + tone * 0.18;
          } else if (styleId === "shonen") {
            r = Math.min(1, r * 1.08 + 0.03);
            b *= 0.96;
          }
          const sampleL = (ox, oy) => {
            const q = ((clamp(y + oy, 0, h - 1) * w + clamp(x + ox, 0, w - 1)) * 3);
            return luma(smooth[q] / 255, smooth[q + 1] / 255, smooth[q + 2] / 255);
          };
          const gx =
            -sampleL(-1, -1) - 2 * sampleL(-1, 0) - sampleL(-1, 1) +
            sampleL(1, -1) + 2 * sampleL(1, 0) + sampleL(1, 1);
          const gy =
            -sampleL(-1, -1) - 2 * sampleL(0, -1) - sampleL(1, -1) +
            sampleL(-1, 1) + 2 * sampleL(0, 1) + sampleL(1, 1);
          const edge = Math.hypot(gx, gy) * settings.lineStrength;
          const ink = clamp((edge - 0.08) / 0.2, 0, 1);
          const inkRgb = styleId === "manga" ? 8 : 14;
          const i = (y * w + x) * 4;
          d[i] = Math.round(clamp(r * 255 * (1 - ink) + inkRgb * ink, 0, 255));
          d[i + 1] = Math.round(clamp(g * 255 * (1 - ink) + inkRgb * ink, 0, 255));
          d[i + 2] = Math.round(clamp(b * 255 * (1 - ink) + inkRgb * ink, 0, 255));
          d[i + 3] = 255;
        }
      }
      this.ctx.putImageData(out, 0, 0);
    }
  }

  global.AnimeEngine = AnimeEngine;
  global.ANIME_STYLES = STYLE_PRESETS;
})(window);
