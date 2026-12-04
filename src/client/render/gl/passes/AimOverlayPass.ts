/**
 * AimOverlayPass — aiming aids while a cruise missile is the
 * build ghost:
 *
 * - a ring round each of the player's launchers showing how far it reaches
 *   (solid when it can fire now, dashed while it reloads);
 * - for cruise missiles, red dashed rings for the enemy SAM guns the missile
 *   steers around;
 * - the route the strike will fly, as a marching dashed line from the
 *   launcher that would fire to the cursor (red when a gun covers the target
 *   and the missile will be shot down).
 *
 * Rings are instanced SDF quads; the route is one instanced quad per segment.
 * Widths are in screen pixels, so the overlay reads at every zoom.
 */

import type { AimOverlayData } from "../../types";
import { createProgram } from "../utils/GlUtils";

import lineFragSrc from "../shaders/aim-overlay/line.frag.glsl?raw";
import lineVertSrc from "../shaders/aim-overlay/line.vert.glsl?raw";
import ringFragSrc from "../shaders/aim-overlay/ring.frag.glsl?raw";
import ringVertSrc from "../shaders/aim-overlay/ring.vert.glsl?raw";

const COLORS = {
  cruise: [1.0, 0.72, 0.25],
  zone: [1.0, 0.3, 0.25],
  doomed: [1.0, 0.25, 0.2],
} as const;

const LINE_HALF_WIDTH_PX = 2;

export class AimOverlayPass {
  private gl: WebGL2RenderingContext;
  private ringProgram: WebGLProgram;
  private lineProgram: WebGLProgram;
  private ringVao: WebGLVertexArrayObject;
  private lineVao: WebGLVertexArrayObject;
  private ringBuf: WebGLBuffer;
  private segBuf: WebGLBuffer;
  private quadBuf: WebGLBuffer;
  private lineQuadBuf: WebGLBuffer;

  private ringU: Record<string, WebGLUniformLocation | null>;
  private lineU: Record<string, WebGLUniformLocation | null>;

  private data: AimOverlayData | null = null;
  private ringCount = 0;
  private segCount = 0;
  private routeLength = 0;
  private readonly start = performance.now();

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.ringProgram = createProgram(
      gl,
      ringVertSrc,
      ringFragSrc,
      "AimOverlayPass.ring",
    );
    this.lineProgram = createProgram(
      gl,
      lineVertSrc,
      lineFragSrc,
      "AimOverlayPass.line",
    );
    const u = (p: WebGLProgram, names: string[]) =>
      Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(p, n)]));
    this.ringU = u(this.ringProgram, [
      "uCamera",
      "uTilesPerPx",
      "uTime",
      "uColor",
      "uZoneColor",
    ]);
    this.lineU = u(this.lineProgram, [
      "uCamera",
      "uTilesPerPx",
      "uHalfWidthPx",
      "uTime",
      "uTotal",
      "uColor",
    ]);

    // Rings: [0,1] quad + per-instance vec4.
    this.ringVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.ringVao);
    this.quadBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.ringBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ringBuf);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 16, 0);
    gl.vertexAttribDivisor(1, 1);

    // Segments: x along [0,1], y across [-1,1] + per-instance vec4 + float.
    this.lineVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.lineVao);
    this.lineQuadBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineQuadBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, -1, 1, -1, 0, 1, 1, -1, 1, 1, 0, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.segBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.segBuf);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 20, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 20, 16);
    gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);
  }

  update(data: AimOverlayData | null): void {
    this.data = data;
    const gl = this.gl;
    if (data === null) {
      this.ringCount = 0;
      this.segCount = 0;
      return;
    }

    const rings = new Float32Array(
      (data.launchers.length + data.zones.length) * 4,
    );
    let o = 0;
    for (const z of data.zones) {
      rings.set([z.x, z.y, z.r, 2], o);
      o += 4;
    }
    for (const l of data.launchers) {
      rings.set([l.x, l.y, l.r, l.ready ? 0 : 1], o);
      o += 4;
    }
    this.ringCount = rings.length / 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ringBuf);
    gl.bufferData(gl.ARRAY_BUFFER, rings, gl.DYNAMIC_DRAW);

    const route = data.route ?? [];
    const segs = new Float32Array(Math.max(0, route.length - 1) * 5);
    let along = 0;
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1];
      const b = route[i];
      segs.set([a.x, a.y, b.x, b.y, along], (i - 1) * 5);
      along += Math.hypot(b.x - a.x, b.y - a.y);
    }
    this.segCount = route.length > 1 ? route.length - 1 : 0;
    this.routeLength = along;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.segBuf);
    gl.bufferData(gl.ARRAY_BUFFER, segs, gl.DYNAMIC_DRAW);
  }

  draw(cameraMatrix: Float32Array): void {
    const data = this.data;
    if (data === null || (this.ringCount === 0 && this.segCount === 0)) return;
    const gl = this.gl;
    // Camera maps tiles to clip space: clip x per tile = m[0].
    const pxPerTile = Math.abs(cameraMatrix[0]) * gl.drawingBufferWidth * 0.5;
    const tilesPerPx = pxPerTile > 0 ? 1 / pxPerTile : 1;
    const time = (performance.now() - this.start) / 1000;
    const color = COLORS[data.kind];

    if (this.ringCount > 0) {
      gl.useProgram(this.ringProgram);
      gl.uniformMatrix3fv(this.ringU.uCamera, false, cameraMatrix);
      gl.uniform1f(this.ringU.uTilesPerPx, tilesPerPx);
      gl.uniform1f(this.ringU.uTime, time);
      gl.uniform3f(this.ringU.uColor, color[0], color[1], color[2]);
      gl.uniform3f(
        this.ringU.uZoneColor,
        COLORS.zone[0],
        COLORS.zone[1],
        COLORS.zone[2],
      );
      gl.bindVertexArray(this.ringVao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.ringCount);
    }

    if (this.segCount > 0) {
      const lineColor = data.doomed ? COLORS.doomed : color;
      gl.useProgram(this.lineProgram);
      gl.uniformMatrix3fv(this.lineU.uCamera, false, cameraMatrix);
      gl.uniform1f(this.lineU.uTilesPerPx, tilesPerPx);
      gl.uniform1f(this.lineU.uHalfWidthPx, LINE_HALF_WIDTH_PX);
      gl.uniform1f(this.lineU.uTime, time);
      gl.uniform1f(this.lineU.uTotal, this.routeLength);
      gl.uniform3f(this.lineU.uColor, lineColor[0], lineColor[1], lineColor[2]);
      gl.bindVertexArray(this.lineVao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.segCount);
    }
    gl.bindVertexArray(null);
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteProgram(this.ringProgram);
    gl.deleteProgram(this.lineProgram);
    gl.deleteVertexArray(this.ringVao);
    gl.deleteVertexArray(this.lineVao);
    for (const b of [this.ringBuf, this.segBuf, this.quadBuf, this.lineQuadBuf])
      gl.deleteBuffer(b);
  }
}
