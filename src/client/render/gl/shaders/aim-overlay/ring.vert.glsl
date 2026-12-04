#version 300 es
precision highp float;

// Unit quad [0,1], one instance per ring.
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec4 aRing; // centre x, centre y, radius, kind

uniform mat3 uCamera;
uniform float uTilesPerPx;

out vec2 vWorld;   // tile-space offset from the centre
flat out vec4 vRing;

void main() {
  float pad = 4.0 * uTilesPerPx + 1.0;
  float r = aRing.z + pad;
  vec2 local = aPos * 2.0 - 1.0;
  vWorld = local * r;
  vRing = aRing;
  vec2 worldPos = aRing.xy + 0.5 + vWorld;
  vec3 clip = uCamera * vec3(worldPos, 1.0);
  gl_Position = vec4(clip.xy, 0.0, 1.0);
}
