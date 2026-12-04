#version 300 es
precision highp float;

in vec2 vWorld;
flat in vec4 vRing;

uniform float uTilesPerPx;
uniform float uTime;
uniform vec3 uColor;     // launcher colour (per strike type)
uniform vec3 uZoneColor; // SAM gun zones

out vec4 fragColor;

void main() {
  float radius = vRing.z;
  int kind = int(vRing.w + 0.5); // 0 ready launcher, 1 reloading, 2 gun zone, 3 bomb
  float d = length(vWorld);
  float px = uTilesPerPx;

  // Ring: ~2px wide, antialiased in screen space.
  float halfW = (kind == 2 ? 1.0 : kind == 3 ? 1.5 : 1.25) * px;
  float ring = 1.0 - smoothstep(halfW - px, halfW + px * 0.5, abs(d - radius));

  // Dashes along the circumference, ~12px period, slowly turning.
  float arc = atan(vWorld.y, vWorld.x) * radius;
  float period = 12.0 * px;
  float dash = (kind == 0 || kind == 3) ? 1.0
             : step(0.45, fract(arc / period - uTime * 0.15));

  // Faint fill so the covered area reads at a glance.
  float inside = 1.0 - smoothstep(radius - px, radius + px, d);

  vec3 color = kind == 2 ? uZoneColor : kind == 3 ? vec3(1.0, 0.93, 0.8) : uColor;
  float ringA = kind == 0 ? 0.9 : (kind == 1 ? 0.45 : (kind == 3 ? 0.95 : 0.6));
  float fillA = kind == 0 ? 0.07 : (kind == 1 ? 0.03 : (kind == 3 ? 0.22 : 0.1));
  // Bomb marks pulse so the eye finds them.
  if (kind == 3) fillA *= 0.75 + 0.25 * sin(uTime * 5.0);
  float alpha = ring * dash * ringA + inside * fillA;
  if (alpha < 0.002) discard;
  fragColor = vec4(color, alpha);
}
