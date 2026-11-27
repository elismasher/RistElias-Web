// WebGL renderer for the galaxy background: stars, orbits and the asteroid belt.
// It draws exactly what render/stars.js and render/belt.js draw with Canvas 2D,
// but twinkle, parallax and anti-aliasing run in shaders, so a frame costs a
// handful of draw calls instead of hundreds of path and image operations.
import { BELT, RENDER, COLORS, STARS } from '../config.js';
import { TAU } from '../math.js';
import { projectX, projectY } from '../camera.js';

const HEADER = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;
const STAR_VS = `${HEADER}
attribute vec2 a_pos;
attribute vec4 a_info; // depth, radius (CSS px), twinkle offset, alpha
attribute vec3 a_color;
uniform vec2 u_view;
uniform float u_dpr, u_expand, u_expansion, u_still, u_twinkleBase, u_twinkleAmplitude;
uniform vec2 u_shift;
uniform vec3 u_phase;
varying vec4 v_color;
varying float v_radius, v_size;
void main() {
  float depth = a_info.x;
  vec2 p = u_view * 0.5 + a_pos * pow(u_expand, u_expansion * depth) - u_shift * depth;
  gl_Position = vec4(p.x / u_view.x * 2.0 - 1.0, 1.0 - p.y / u_view.y * 2.0, 0.0, 1.0);
  float phase = depth < 1.5 ? u_phase.x : depth < 2.5 ? u_phase.y : u_phase.z;
  float alpha = a_info.w * mix(u_twinkleBase + u_twinkleAmplitude * sin(phase + a_info.z), 1.0, u_still);
  // Sub-pixel stars are drawn as half-pixel discs with their area preserved.
  float radius = a_info.y * u_dpr;
  float drawn = max(radius, 0.5);
  v_radius = drawn;
  v_size = 2.0 * (drawn + 1.0);
  gl_PointSize = v_size;
  v_color = vec4(a_color, alpha * min(1.0, radius * radius / (drawn * drawn)));
}`;
const STAR_FS = `${HEADER}
varying vec4 v_color;
varying float v_radius, v_size;
void main() {
  float d = length(gl_PointCoord - 0.5) * v_size;
  float a = v_color.a * clamp(v_radius + 0.5 - d, 0.0, 1.0);
  gl_FragColor = vec4(v_color.rgb * a, a);
}`;
const ORBIT_VS = `${HEADER}
attribute vec2 a_t; // ellipse parameter, side of the line (-1 or 1)
attribute float a_s; // arc length in CSS px
uniform vec2 u_view, u_center, u_radii;
uniform float u_dpr;
varying float v_d, v_s;
void main() {
  float c = cos(a_t.x), s = sin(a_t.x);
  vec2 normal = normalize(vec2(u_radii.y * c, u_radii.x * s));
  float extent = 0.5 + 1.0 / u_dpr; // half the 1px line plus one device pixel of feathering
  vec2 p = u_center + u_radii * vec2(c, s) + normal * a_t.y * extent;
  gl_Position = vec4(p.x / u_view.x * 2.0 - 1.0, 1.0 - p.y / u_view.y * 2.0, 0.0, 1.0);
  v_d = a_t.y * extent * u_dpr;
  v_s = a_s;
}`;
const ORBIT_FS = `${HEADER}
uniform vec4 u_color;
uniform vec2 u_dash; // on length, period (CSS px); 0 = solid
uniform float u_dpr;
varying float v_d, v_s;
void main() {
  float a = clamp(0.5 * u_dpr + 0.5 - abs(v_d), 0.0, 1.0);
  if (u_dash.y > 0.0) {
    float m = mod(v_s, u_dash.y);
    a *= clamp(min(m, u_dash.x - m) * u_dpr + 0.5, 0.0, 1.0);
  }
  a *= u_color.a;
  gl_FragColor = vec4(u_color.rgb * a, a);
}`;
const BELT_VS = `${HEADER}
attribute vec2 a_pos, a_uv, a_kind; // kind: 0 glow / 1 sprite, alpha
uniform vec2 u_view;
varying vec2 v_uv, v_kind;
void main() {
  gl_Position = vec4(a_pos.x / u_view.x * 2.0 - 1.0, 1.0 - a_pos.y / u_view.y * 2.0, 0.0, 1.0);
  v_uv = a_uv; v_kind = a_kind;
}`;
const BELT_FS = `${HEADER}
uniform sampler2D u_texture;
uniform vec3 u_glow;
varying vec2 v_uv, v_kind;
void main() {
  if (v_kind.x < 0.5) {
    float a = v_kind.y * max(0.0, 1.0 - length(v_uv));
    gl_FragColor = vec4(u_glow * a, a);
  } else gl_FragColor = texture2D(u_texture, v_uv, -0.75) * v_kind.y; // bias: as crisp as Canvas 2D drawImage
}`;

const ORBIT_SEGMENTS = 720;
const rgb = value => value.split(',').map(channel => Number(channel) / 255);

export function createGLBackground(canvas, state) {
  const options = { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false,
    preserveDrawingBuffer: false, powerPreference: 'low-power' };
  const gl = canvas.getContext('webgl', options) || canvas.getContext('experimental-webgl', options);
  if (!gl) return null;
  let programs, buffers, texture = null, textureReady = false, starCount = 0, lost = false;
  const enabled = new Set();
  const beltData = new Float32Array((BELT.count + BELT.marked.angles.length) * 2 * 6 * 6);
  const orbitLength = new Float32Array((ORBIT_SEGMENTS + 1) * 2);

  function compile(vs, fs) {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program));
    const info = { program, attributes: {}, uniforms: {} };
    for (let i = gl.getProgramParameter(program, gl.ACTIVE_ATTRIBUTES); i--;) {
      const { name } = gl.getActiveAttrib(program, i); info.attributes[name] = gl.getAttribLocation(program, name);
    }
    for (let i = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i--;) {
      const { name } = gl.getActiveUniform(program, i); info.uniforms[name] = gl.getUniformLocation(program, name);
    }
    return info;
  }
  // Points a program's attributes into interleaved buffers: [name, size, offset, buffer?, stride?] in floats.
  function attributes(program, buffer, stride, layout) {
    const used = new Set();
    for (const [name, size, offset, own = buffer, ownStride = stride] of layout) {
      const location = program.attributes[name];
      if (location == null) continue;
      used.add(location);
      gl.bindBuffer(gl.ARRAY_BUFFER, own);
      if (!enabled.has(location)) { gl.enableVertexAttribArray(location); enabled.add(location); }
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, ownStride * 4, offset * 4);
    }
    for (const location of enabled) if (!used.has(location)) { gl.disableVertexAttribArray(location); enabled.delete(location); }
  }
  function init() {
    enabled.clear();
    programs = { stars: compile(STAR_VS, STAR_FS), orbit: compile(ORBIT_VS, ORBIT_FS), belt: compile(BELT_VS, BELT_FS) };
    buffers = { stars: gl.createBuffer(), orbit: gl.createBuffer(), orbitLength: gl.createBuffer(), belt: gl.createBuffer() };
    const orbit = new Float32Array((ORBIT_SEGMENTS + 1) * 2 * 2);
    for (let i = 0; i <= ORBIT_SEGMENTS; i++) {
      const t = i / ORBIT_SEGMENTS * TAU;
      orbit.set([t, -1, t, 1], i * 4);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.orbit); gl.bufferData(gl.ARRAY_BUFFER, orbit, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.orbitLength); gl.bufferData(gl.ARRAY_BUFFER, orbitLength, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.belt); gl.bufferData(gl.ARRAY_BUFFER, beltData.byteLength, gl.DYNAMIC_DRAW);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    texture = gl.createTexture(); textureReady = false;
    uploadTexture();
    uploadStars();
  }
  function uploadTexture() {
    const image = state.beltImage;
    if (!image.complete || !image.naturalWidth || lost) return;
    // A power-of-two copy allows mipmaps, which keep the small sprites smooth.
    const copy = document.createElement('canvas'); copy.width = copy.height = 256;
    const context = copy.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, 256, 256);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, copy);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    textureReady = true;
  }
  function uploadStars() {
    if (!state.stars || lost) return;
    const colors = { stars: rgb(COLORS.stars), warm: rgb(COLORS.warmStars), cool: rgb(COLORS.coolStars) };
    const data = new Float32Array(state.stars.length * 9);
    state.stars.forEach((star, i) => {
      const color = star.warm ? colors.warm : star.cool ? colors.cool : colors.stars;
      data.set([star.x, star.y, star.depth, star.radius, star.twinkle, star.alpha, ...color], i * 9);
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.stars); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    starCount = state.stars.length;
  }

  canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); lost = true; });
  canvas.addEventListener('webglcontextrestored', () => { lost = false; init(); state.backgroundHeld = false; });
  try { init(); } catch (error) { console.warn(error); return null; }

  function renderStars() {
    const { width: vw, height: vh, dpr } = state.viewport;
    const camera = state.camera, mouse = state.mouse, p = programs.stars;
    gl.useProgram(p.program);
    attributes(p, buffers.stars, 9, [['a_pos', 2, 0], ['a_info', 4, 2], ['a_color', 3, 6]]);
    const u = p.uniforms;
    gl.uniform2f(u.u_view, vw, vh);
    gl.uniform1f(u.u_dpr, dpr);
    gl.uniform1f(u.u_expand, camera.z / camera.fz);
    gl.uniform1f(u.u_expansion, STARS.expansion);
    gl.uniform1f(u.u_still, state.reducedMotion ? 1 : 0);
    gl.uniform1f(u.u_twinkleBase, STARS.twinkleBase);
    gl.uniform1f(u.u_twinkleAmplitude, STARS.twinkleAmplitude);
    const camX = (camera.x - camera.galaxyX) * camera.z * STARS.cameraParallax;
    const camY = (camera.y - camera.galaxyY) * camera.z * STARS.cameraParallax;
    gl.uniform2f(u.u_shift, mouse.mx * STARS.parallaxX + camX, mouse.my * STARS.parallaxY + camY);
    // Phases are wrapped on the CPU so the shader never sees huge time values.
    const phase = depth => (state.sceneTime * STARS.twinkleFrequency * (1 + depth * STARS.twinkleDepth)) % TAU;
    gl.uniform3f(u.u_phase, phase(1), phase(2), phase(3));
    gl.drawArrays(gl.POINTS, 0, starCount);
  }
  function renderOrbits(opacity) {
    const { width: vw, height: vh, dpr } = state.viewport;
    const { z, tilt } = state.camera, p = programs.orbit, u = p.uniforms;
    gl.useProgram(p.program);
    gl.uniform2f(u.u_view, vw, vh);
    gl.uniform2f(u.u_center, projectX(0, state), projectY(0, state));
    gl.uniform1f(u.u_dpr, dpr);
    const [r, g, b] = rgb(COLORS.stars);
    for (const body of state.world.planets) {
      const rx = body.orbit.a * z, ry = body.orbit.a * tilt * z;
      gl.uniform2f(u.u_radii, rx, ry);
      gl.uniform4f(u.u_color, r, g, b, (RENDER.orbitAlpha + body.hover * RENDER.orbitHoverAlpha) * opacity);
      if (body.orbit.dashed) {
        // Dashes follow the arc length, as with Canvas 2D setLineDash().
        let length = 0, px = rx, py = 0;
        for (let i = 0; i <= ORBIT_SEGMENTS; i++) {
          const t = i / ORBIT_SEGMENTS * TAU, x = rx * Math.cos(t), y = ry * Math.sin(t);
          length += Math.hypot(x - px, y - py); px = x; py = y;
          orbitLength[i * 2] = orbitLength[i * 2 + 1] = length;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, buffers.orbitLength);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, orbitLength);
        gl.uniform2f(u.u_dash, RENDER.orbitDash[0], RENDER.orbitDash[0] + RENDER.orbitDash[1]);
      } else gl.uniform2f(u.u_dash, 0, 0);
      attributes(p, buffers.orbit, 2, [['a_t', 2, 0], ['a_s', 1, 0, buffers.orbitLength, 1]]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, (ORBIT_SEGMENTS + 1) * 2);
    }
  }
  function renderBelt(opacity) {
    const { width: vw, height: vh } = state.viewport;
    const { amount: E } = state.world;
    const { z, tilt, dim } = state.camera;
    const mouse = state.mouse;
    let n = 0;
    const quad = (x, y, cos, sin, half, u0, v0, u1, v1, kind, alpha) => {
      const corners = [[-1, -1, u0, v0], [1, -1, u1, v0], [1, 1, u1, v1], [-1, -1, u0, v0], [1, 1, u1, v1], [-1, 1, u0, v1]];
      for (const [cx, cy, u, v] of corners) {
        const dx = cx * half, dy = cy * half;
        beltData[n++] = x + cos * dx - sin * dy; beltData[n++] = y + sin * dx + cos * dy;
        beltData[n++] = u; beltData[n++] = v; beltData[n++] = kind; beltData[n++] = alpha;
      }
    };
    for (const asteroid of state.world.belt) {
      const sin = Math.sin(asteroid.angle);
      const x = projectX(asteroid.radius * Math.cos(asteroid.angle), state);
      const y = projectY(asteroid.radius * tilt * sin, state);
      const size = asteroid.size * z * (1 + BELT.depthScale * sin);
      if (x < -size || y < -size || x > vw + size || y > vh + size) continue;
      const depthAlpha = BELT.depthAlpha + (1 - BELT.depthAlpha) * (sin + 1) / 2;
      const wave = state.values.beltWave * (0.5 + 0.5 * Math.sin(state.sceneTime * BELT.waveFrequency - asteroid.angle * BELT.waveAngle));
      let glow = wave * BELT.waveGlow;
      if (asteroid.marked) {
        glow = Math.max(glow, BELT.markedGlow + BELT.markedPulse * Math.sin(state.sceneTime * BELT.markedFrequency + asteroid.angle * BELT.markedAngle));
        const distance = Math.hypot(mouse.x - x, mouse.y - y);
        if (mouse.inside && E < RENDER.hoverFocus && dim > BELT.hoverDim && distance < Math.max(BELT.hitRadius, size * BELT.hitSize) && !mouse.interactive) {
          state.hoverAsteroid = { x, y, size }; glow = 1;
        }
      }
      if (glow > BELT.glowThreshold) quad(x, y, 1, 0, size * BELT.glowRadius, -1, -1, 1, 1, 0, BELT.glowAlpha * glow * opacity);
      quad(x, y, Math.cos(asteroid.rotation), Math.sin(asteroid.rotation), size / 2, 0, 0, 1, 1, 1,
        opacity * Math.min(1, depthAlpha + glow * BELT.alphaGlow));
    }
    if (!n) return;
    const p = programs.belt;
    gl.useProgram(p.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.belt);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, beltData.subarray(0, n));
    attributes(p, buffers.belt, 6, [['a_pos', 2, 0], ['a_uv', 2, 2], ['a_kind', 2, 4]]);
    gl.uniform2f(p.uniforms.u_view, vw, vh);
    gl.uniform3f(p.uniforms.u_glow, ...rgb(COLORS.belt));
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(p.uniforms.u_texture, 0);
    gl.drawArrays(gl.TRIANGLES, 0, n / 6);
  }

  return {
    resize() {
      const { width, height, dpr } = state.viewport;
      canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
      uploadStars();
    },
    imageReady() { uploadTexture(); },
    render() {
      state.hoverAsteroid = null;
      if (lost || gl.isContextLost()) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      renderStars();
      const opacity = (1 - state.world.amount) * state.camera.dim;
      if (opacity > RENDER.orbitThreshold) {
        renderOrbits(opacity);
        if (textureReady) renderBelt(opacity);
      }
    },
  };
}
