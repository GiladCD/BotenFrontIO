#version 300 es
precision highp float;

// Unit quad: x along the segment [0,1], y across it [-1,1].
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec4 aSeg;   // a.x, a.y, b.x, b.y (tile centres)
layout(location = 2) in float aStart; // route distance at a, in tiles

uniform mat3 uCamera;
uniform float uTilesPerPx;
uniform float uHalfWidthPx;

out float vAlong;  // route distance in tiles
out float vAcross; // -1..1

void main() {
  vec2 a = aSeg.xy + 0.5;
  vec2 b = aSeg.zw + 0.5;
  vec2 dir = b - a;
  float len = max(length(dir), 1e-4);
  vec2 n = vec2(-dir.y, dir.x) / len;
  float hw = (uHalfWidthPx + 1.0) * uTilesPerPx;
  // Overlap the joints by a half width so corners have no gaps.
  vec2 t = dir / len;
  float ext = hw;
  vec2 p = mix(a - t * ext, b + t * ext, aPos.x) + n * hw * aPos.y;
  vAlong = aStart - ext + (len + 2.0 * ext) * aPos.x;
  vAcross = aPos.y;
  vec3 clip = uCamera * vec3(p, 1.0);
  gl_Position = vec4(clip.xy, 0.0, 1.0);
}
