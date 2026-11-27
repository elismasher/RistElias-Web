import { createGLBackground } from './gl.js';
import { renderStars } from './stars.js';
import { renderBelt } from './belt.js';

// WebGL draws the galaxy background; Canvas 2D remains as the fallback for
// browsers without WebGL (or with ?canvas2d in the URL, for comparisons).
export function createBackground(canvas, state) {
  const forced2d = new URLSearchParams(location.search).has('canvas2d');
  const gl = forced2d ? null : createGLBackground(canvas, state);
  if (gl) return gl;
  const context = canvas.getContext('2d');
  state.canvas.backgroundContext = context;
  return {
    resize() {
      const { width, height, dpr } = state.viewport;
      canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
    },
    imageReady() {},
    render() { renderStars(state); renderBelt(state); },
  };
}
