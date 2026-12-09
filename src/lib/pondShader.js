export const POND_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/**
 * Pass 1 (Ping-Pong FBO): Injects a smooth Mexican-hat stone-impact droplet impulse
 * into the active heightfield buffer without tearing or sharp borders.
 */
export const POND_DROP_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec2 vUv;

  uniform sampler2D tWater;
  uniform vec2 uDropCenter;
  uniform float uAspect;
  uniform float uRadius;
  uniform float uStrength;

  void main() {
    vec4 state = texture2D(tWater, vUv);
    vec2 d = (vUv - uDropCenter) * vec2(uAspect, 1.0);
    float distSq = dot(d, d);
    float rSq = uRadius * uRadius;

    if (distSq < rSq * 5.0) {
      float norm = distSq / rSq;
      float splash = (1.0 - norm) * exp(-norm * 1.35) * uStrength;
      state.r = clamp(state.r + splash, -1.6, 1.6);
    }

    gl_FragColor = state;
  }
`;

/**
 * Pass 2 (Ping-Pong FBO): 9-point isotropic Laplacian wave propagation solver.
 * Solves d2h/dt2 = c^2 * laplacian(h) - damping with scroll advection and soft
 * absorbing boundaries so waves interfere organically and settle smoothly.
 */
export const POND_SIM_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec2 vUv;

  uniform sampler2D tWater;
  uniform vec2 uTexel;
  uniform float uDamping;
  uniform float uScrollShift;

  void main() {
    vec2 baseUv = vUv - vec2(0.0, uScrollShift);

    // Absorbing sponge border + scroll-offscreen fade prevents reflections or edge streaks
    float sponge = smoothstep(0.0, 0.035, baseUv.x)
      * smoothstep(1.0, 0.965, baseUv.x)
      * smoothstep(0.0, 0.035, baseUv.y)
      * smoothstep(1.0, 0.965, baseUv.y);

    if (sponge <= 0.0001) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec2 info = texture2D(tWater, baseUv).rg;
    float hN = texture2D(tWater, baseUv + vec2(0.0, uTexel.y)).r;
    float hS = texture2D(tWater, baseUv - vec2(0.0, uTexel.y)).r;
    float hE = texture2D(tWater, baseUv + vec2(uTexel.x, 0.0)).r;
    float hW = texture2D(tWater, baseUv - vec2(uTexel.x, 0.0)).r;

    float hNE = texture2D(tWater, baseUv + vec2(uTexel.x, uTexel.y)).r;
    float hNW = texture2D(tWater, baseUv + vec2(-uTexel.x, uTexel.y)).r;
    float hSE = texture2D(tWater, baseUv + vec2(uTexel.x, -uTexel.y)).r;
    float hSW = texture2D(tWater, baseUv + vec2(-uTexel.x, -uTexel.y)).r;

    float avg = (hN + hS + hE + hW) * 0.20 + (hNE + hNW + hSE + hSW) * 0.05;
    float nextH = clamp((avg * 2.0 - info.g) * uDamping * sponge, -1.5, 1.5);

    gl_FragColor = vec4(nextH, info.r, 0.0, 1.0);
  }
`;

/**
 * Pass 3 (Screen Overlay): Renders crystal-clear water surface specular reflections
 * and subtle meniscus edge shading from the simulated heightfield normals. Zero blue dye
 * or harsh opaque halos — pure transparent water glints over any background.
 */
export const POND_DISPLAY_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec2 vUv;

  uniform sampler2D tWater;
  uniform vec2 uTexel;

  void main() {
    vec2 stepUv = uTexel * 1.4;
    float hL = texture2D(tWater, vUv - vec2(stepUv.x, 0.0)).r;
    float hR = texture2D(tWater, vUv + vec2(stepUv.x, 0.0)).r;
    float hD = texture2D(tWater, vUv - vec2(0.0, stepUv.y)).r;
    float hU = texture2D(tWater, vUv + vec2(0.0, stepUv.y)).r;

    vec2 grad = vec2(hR - hL, hU - hD);
    float slopeMag = length(grad);
    if (slopeMag < 0.0025) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec3 N = normalize(vec3(-grad.x * 3.8, -grad.y * 3.8, 1.0));
    vec3 V = vec3(0.0, 0.0, 1.0);

    vec3 L1 = normalize(vec3(-0.48, 0.65, 0.78));
    vec3 L2 = normalize(vec3(0.55, -0.45, 0.70));
    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);

    float cosTheta = max(dot(N, V), 0.0);
    float fresnel = 0.03 + 0.97 * pow(1.0 - cosTheta, 3.8);

    // Pinpoint specular reflection glints + delicate opposing slope meniscus shadow
    float specSharp = pow(max(dot(N, H1), 0.0), 150.0);
    float specSheen = pow(max(dot(N, H1), 0.0), 34.0) * fresnel;
    float rimGlint = pow(max(dot(N, H2), 0.0), 76.0);

    float slopeWeight = clamp(slopeMag * 4.2, 0.0, 1.0);
    float shadowMask = clamp(-dot(N.xy, L1.xy) * 1.85, 0.0, 1.0) * slopeWeight;

    float lightAlpha = specSharp * 0.85 + specSheen * 0.34 + rimGlint * 0.28;
    float darkAlpha = shadowMask * 0.16;
    float totalAlpha = clamp(lightAlpha + darkAlpha, 0.0, 0.86);

    if (totalAlpha < 0.004) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec3 lightCol = vec3(1.0, 1.0, 1.0);
    vec3 shadowCol = vec3(0.02, 0.03, 0.05);
    vec3 outCol = (lightCol * lightAlpha + shadowCol * darkAlpha) / totalAlpha;

    gl_FragColor = vec4(clamp(outCol, 0.0, 1.0), totalAlpha);
  }
`;

/**
 * Backup shader for WebGL1/GPUs without HalfFloat render target support:
 * computes crystal-clear analytic dispersive wave packets with pinpoint reflections.
 */
export const POND_ANALYTIC_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  #define MAX_DROPS 16
  #define TWO_PI 6.28318530718

  varying vec2 vUv;

  uniform vec2 uResolution;
  uniform float uMaxAge;
  uniform vec4 uDrops[MAX_DROPS];

  float evalSingleDropHeight(
    vec2 p,
    vec2 center,
    float age,
    float strength,
    float frontRadius,
    float innerRadius,
    float invWavelength,
    float invInnerWavelength,
    float ampScale
  ) {
    vec2 delta = p - center;
    float dist = length(delta);
    float angle = dist > 0.001 ? atan(delta.y, delta.x) : 0.0;
    float organicMod = 1.0
      + 0.014 * sin(angle * 3.0 + strength * 12.0)
      + 0.008 * cos(angle * 5.0 - age * 1.4);
    float r = dist * organicMod;

    float u1 = r - frontRadius;
    float sigma1 = u1 < 0.0 ? (22.0 + 30.0 * age) : (12.0 + 14.0 * age);
    float env1 = exp(-(u1 * u1) / (2.0 * sigma1 * sigma1));
    float h1 = env1 * sin(TWO_PI * u1 * invWavelength);

    float h2 = 0.0;
    if (age > 0.16) {
      float u2 = r - innerRadius;
      float sigma2 = 16.0 + 22.0 * age;
      float env2 = 0.42 * exp(-(u2 * u2) / (2.0 * sigma2 * sigma2));
      h2 = env2 * sin(TWO_PI * u2 * invInnerWavelength);
    }

    return (h1 + h2) * inversesqrt(1.0 + dist * 0.014) * ampScale;
  }

  void accumulateDrop(vec2 p, vec4 drop, inout float totalH, inout vec2 totalGrad) {
    float age = drop.z;
    if (age < 0.0 || age >= uMaxAge) return;

    float strength = drop.w;
    float frontRadius = 185.0 * pow(age + 0.015, 0.76) * (0.94 + 0.08 * strength);

    float maxSigma = 22.0 + 30.0 * age;
    float maxReach = frontRadius + 3.6 * maxSigma;
    vec2 offset = p - drop.xy;
    if (dot(offset, offset) > maxReach * maxReach) return;

    float innerRadius = age > 0.16 ? 105.0 * pow(age - 0.16, 0.74) * (0.94 + 0.08 * strength) : 0.0;
    float wavelength = 16.5 + 6.5 * age;
    float invWavelength = 1.0 / wavelength;
    float invInnerWavelength = 1.0 / (wavelength * 0.85);

    float fadeIn = smoothstep(0.0, 0.06, age);
    float viscousFade = exp(-age * 1.35) * (1.0 - smoothstep(uMaxAge - 0.75, uMaxAge, age));
    float ampScale = fadeIn * viscousFade * strength;

    float hC = evalSingleDropHeight(
      p, drop.xy, age, strength, frontRadius, innerRadius, invWavelength, invInnerWavelength, ampScale
    );
    float eps = 1.4;
    float hR = evalSingleDropHeight(
      p + vec2(eps, 0.0), drop.xy, age, strength, frontRadius, innerRadius, invWavelength, invInnerWavelength, ampScale
    );
    float hU = evalSingleDropHeight(
      p + vec2(0.0, eps), drop.xy, age, strength, frontRadius, innerRadius, invWavelength, invInnerWavelength, ampScale
    );

    totalH += hC;
    totalGrad += vec2(hR - hC, hU - hC) / eps;
  }

  void main() {
    vec2 pixelPos = vec2(vUv.x * uResolution.x, vUv.y * uResolution.y);
    float totalH = 0.0;
    vec2 totalGrad = vec2(0.0);

    for (int i = 0; i < MAX_DROPS; i++) {
      accumulateDrop(pixelPos, uDrops[i], totalH, totalGrad);
    }

    float slopeMag = length(totalGrad);
    if (slopeMag < 0.0025) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec3 N = normalize(vec3(-totalGrad.x * 3.4, -totalGrad.y * 3.4, 1.0));
    vec3 V = vec3(0.0, 0.0, 1.0);
    vec3 L1 = normalize(vec3(-0.48, 0.65, 0.78));
    vec3 H1 = normalize(L1 + V);

    float fresnel = 0.03 + 0.97 * pow(1.0 - max(dot(N, V), 0.0), 3.8);
    float specSharp = pow(max(dot(N, H1), 0.0), 140.0);
    float specSheen = pow(max(dot(N, H1), 0.0), 32.0) * fresnel;
    float slopeWeight = clamp(slopeMag * 4.0, 0.0, 1.0);
    float shadowMask = clamp(-dot(N.xy, L1.xy) * 1.85, 0.0, 1.0) * slopeWeight;

    float lightAlpha = specSharp * 0.84 + specSheen * 0.34;
    float darkAlpha = shadowMask * 0.16;
    float totalAlpha = clamp(lightAlpha + darkAlpha, 0.0, 0.85);
    if (totalAlpha < 0.004) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec3 outCol = (vec3(1.0) * lightAlpha + vec3(0.02, 0.03, 0.05) * darkAlpha) / totalAlpha;
    gl_FragColor = vec4(clamp(outCol, 0.0, 1.0), totalAlpha);
  }
`;
