/**
 * TerrainPass — renders the terrain map as a textured quad.
 *
 * Initial upload happens once; incremental updates flow through
 * applyTerrainRects() so water-nuke conversions (land → water) are reflected
 * live. Vertex shader transforms the map quad by the camera mat3; fragment
 * shader samples the RGBA8 terrain texture with nearest-neighbour filtering
 * so each terrain cell stays pixel-crisp at every zoom level.
 */

import type { OilPocket } from "@openfront/engine-api/game/GameMap";
import type { TerrainRect } from "../../types";
import terrainFragSrc from "../shaders/terrain/terrain.frag.glsl?raw";
import terrainVertSrc from "../shaders/terrain/terrain.vert.glsl?raw";
import {
  buildTerrainRGBA,
  encodeTerrainTile,
  TerrainColorOverrides,
} from "../utils/ColorUtils";
import {
  createMapQuad,
  createProgram,
  createTexture2D,
  shaderSrc,
} from "../utils/GlUtils";

// ---------------------------------------------------------------------------
// TerrainPass
// ---------------------------------------------------------------------------

export class TerrainPass {
  private program: WebGLProgram;
  private tex: WebGLTexture;
  private vao: WebGLVertexArrayObject;
  private uCamera: WebGLUniformLocation;
  private mapW: number;
  private mapH: number;
  // Base ocean (deep water) color; reused by applyTerrainRects and rebuilds.
  private terrainColors: TerrainColorOverrides | undefined;
  // Scratch RGBA buffer for rect sub-uploads; grown as needed and reused
  // across applyTerrainRects calls.
  private rgbaScratch = new Uint8Array(0);
  /** Every tile inside an oil pocket's disc (drawn as oil while land). */
  private readonly oilTiles: ReadonlySet<number>;

  private withOil(terrainColors?: TerrainColorOverrides): Uint8Array {
    const bytes = this.terrainSource();
    return this.paintOil(
      buildTerrainRGBA(bytes, this.mapW, this.mapH, terrainColors),
      bytes,
    );
  }

  /** Recolors the oil pockets' land in a whole-map RGBA bake. */
  private paintOil(rgba: Uint8Array, bytes: Uint8Array): Uint8Array {
    for (const t of this.oilTiles) {
      paintOilTile(bytes[t], rgba, t * 4);
    }
    return rgba;
  }

  constructor(
    private gl: WebGL2RenderingContext,
    // Regenerates current per-tile terrain bytes (reflecting water-nuke
    // conversions) for the rare full re-bake in setTerrainColors. A provider
    // instead of a retained buffer: terrain bytes are map-sized (8 MB on the
    // giant map).
    private terrainSource: () => Uint8Array,
    terrainBytes: Uint8Array,
    mapW: number,
    mapH: number,
    terrainColors?: TerrainColorOverrides,
    oilPockets: readonly OilPocket[] = [],
  ) {
    this.oilTiles = oilPocketTiles(oilPockets, mapW, mapH);
    this.mapW = mapW;
    this.mapH = mapH;
    this.terrainColors = terrainColors;
    this.program = createProgram(
      gl,
      shaderSrc(terrainVertSrc, { MAP_W: mapW, MAP_H: mapH }),
      terrainFragSrc,
      "TerrainPass",
    );
    this.uCamera = gl.getUniformLocation(this.program, "uCamera")!;

    this.tex = createTexture2D(gl, {
      width: mapW,
      height: mapH,
      internalFormat: gl.RGBA8,
      format: gl.RGBA,
      type: gl.UNSIGNED_BYTE,
      data: this.paintOil(
        buildTerrainRGBA(terrainBytes, mapW, mapH, terrainColors),
        terrainBytes,
      ),
      filter: gl.NEAREST, // pixel-crisp at all zoom levels
    });

    this.vao = createMapQuad(gl, mapW, mapH);
  }

  /**
   * Replace the base terrain colors and re-upload the whole terrain texture.
   * Called when the user changes the terrain colors in graphics settings.
   */
  setTerrainColors(terrainColors?: TerrainColorOverrides): void {
    this.terrainColors = terrainColors;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      this.mapW,
      this.mapH,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      this.withOil(terrainColors),
    );
  }

  /**
   * Update terrain regions in-place (e.g. land→water from a water nuke).
   * Each rect's terrain bytes are stored row-major, concatenated in `bytes`
   * in rect order. One texSubImage2D per rect — a massive bomb changes tens
   * of thousands of tiles, so per-tile 1×1 uploads are too slow. A later full
   * re-upload (setTerrainColors) regenerates from terrainSource, whose
   * backing game map already reflects these conversions.
   */
  applyTerrainRects(rects: readonly TerrainRect[], bytes: Uint8Array): void {
    if (rects.length === 0) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    let offset = 0;
    for (const r of rects) {
      const count = r.w * r.h;
      if (this.rgbaScratch.length < count * 4) {
        this.rgbaScratch = new Uint8Array(count * 4);
      }
      for (let i = 0; i < count; i++) {
        encodeTerrainTile(
          bytes[offset + i],
          this.rgbaScratch,
          i * 4,
          this.terrainColors,
        );
        if (this.oilTiles.size > 0) {
          const tile =
            (r.y + Math.floor(i / r.w)) * this.mapW + r.x + (i % r.w);
          if (this.oilTiles.has(tile)) {
            paintOilTile(bytes[offset + i], this.rgbaScratch, i * 4);
          }
        }
      }
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        r.x,
        r.y,
        r.w,
        r.h,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        this.rgbaScratch,
        0,
      );
      offset += count;
    }
  }

  /** Render the terrain. Call with depth test disabled, no blending. */
  draw(cameraMatrix: Float32Array): void {
    const gl = this.gl;
    gl.useProgram(this.program);
    gl.uniformMatrix3fv(this.uCamera, false, cameraMatrix);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);

    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteProgram(this.program);
    gl.deleteTexture(this.tex);
    // VAO + buffer leak is acceptable on dispose (context is being destroyed)
  }
}

/** Tile indices inside the oil pockets' discs. */
function oilPocketTiles(
  pockets: readonly OilPocket[],
  mapW: number,
  mapH: number,
): Set<number> {
  const tiles = new Set<number>();
  for (const p of pockets) {
    const r2 = p.radius * p.radius + p.radius;
    for (let dy = -p.radius; dy <= p.radius; dy++) {
      for (let dx = -p.radius; dx <= p.radius; dx++) {
        const x = p.x + dx;
        const y = p.y + dy;
        if (x < 0 || y < 0 || x >= mapW || y >= mapH) continue;
        if (dx * dx + dy * dy <= r2) tiles.add(y * mapW + x);
      }
    }
  }
  return tiles;
}

/**
 * Oil-black land with a darker rim, so a pocket stands out from ordinary
 * islands. Water (a pocket a water nuke sank) keeps its own colour.
 */
function paintOilTile(terrainByte: number, out: Uint8Array, offset: number) {
  if ((terrainByte & 0x80) === 0) return;
  const rim = (terrainByte & 0x40) !== 0;
  out[offset] = rim ? 26 : 48;
  out[offset + 1] = rim ? 24 : 42;
  out[offset + 2] = rim ? 30 : 56;
  out[offset + 3] = 255;
}
