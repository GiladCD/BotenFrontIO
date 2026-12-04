#version 300 es
precision highp float;

in float vAlong;
in float vAcross;

uniform float uTilesPerPx;
uniform float uHalfWidthPx;
uniform float uTime;
uniform float uTotal;   // route length in tiles
uniform vec3 uColor;

out vec4 fragColor;

void main() {
  if (vAlong < 0.0 || vAlong > uTotal) discard;
  float edgePx = (1.0 - abs(vAcross)) * (uHalfWidthPx + 1.0);
  float body = smoothstep(0.0, 1.0, edgePx);
  // Dashes march from launcher to target.
  float period = 14.0 * uTilesPerPx;
  float dash = step(0.4, fract(vAlong / period - uTime * 1.2));
  // Dark outline so the line reads on any terrain.
  float core = smoothstep(0.8, 1.8, edgePx);
  vec3 color = mix(vec3(0.05), uColor, core);
  float alpha = body * dash * 0.95;
  if (alpha < 0.01) discard;
  fragColor = vec4(color, alpha);
}
