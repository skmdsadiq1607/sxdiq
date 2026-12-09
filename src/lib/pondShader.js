export const POND_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/**
 * Pass 1 (Ping-Pong FBO): Injects a gentle circular drop disturbance into
 * the wave heightfield with a smooth Gaussian crater/crest profile.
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
      float splash = (1.0 - norm) * exp(-norm * 1.4) * uStrength;
      state.r = clamp(state.r + splash, -1.1, 1.1);
    }

    gl_FragColor = state;
  }
`;

/**
 * Pass 2 (Ping-Pong FBO): 9-point isotropic Laplacian wave propagation solver
 * with scroll advection and soft edge damping so waves spread calmly and settle cleanly.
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
    float nextH = clamp((avg * 2.0 - info.g) * uDamping * sponge, -1.1, 1.1);

    gl_FragColor = vec4(nextH, info.r, 0.0, 1.0);
  }
`;

/**
 * Pass 3 (Screen Overlay): Restrained water surface shading matched to the
 * monochrome editorial design + whisper of cobalt blue (#0052FF / #60A5FA)
 * reflection sheen. Maximum opacity stays capped so text/links remain readable.
 */
export const POND_DISPLAY_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec2 vUv;

  uniform sampler2D tWater;
  uniform vec2 uTexel;

  void main() {
    vec2 stepUv = uTexel * 1.35;
    float hL = texture2D(tWater, vUv - vec2(stepUv.x, 0.0)).r;
    float hR = texture2D(tWater, vUv + vec2(stepUv.x, 0.0)).r;
    float hD = texture2D(tWater, vUv - vec2(0.0, stepUv.y)).r;
    float hU = texture2D(tWater, vUv + vec2(0.0, stepUv.y)).r;

    vec2 grad = vec2(hR - hL, hU - hD);
    float slopeMag = length(grad);
    if (slopeMag < 0.002) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec3 N = normalize(vec3(-grad.x * 3.1, -grad.y * 3.1, 1.0));
    vec3 V = vec3(0.0, 0.0, 1.0);

    vec3 L1 = normalize(vec3(-0.46, 0.66, 0.78));
    vec3 L2 = normalize(vec3(0.55, -0.45, 0.72));
    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);

    float cosTheta = max(dot(N, V), 0.0);
    float fresnel = 0.03 + 0.97 * pow(1.0 - cosTheta, 3.6);

    float specSharp = pow(max(dot(N, H1), 0.0), 130.0);
    float specSheen = pow(max(dot(N, H1), 0.0), 28.0) * fresnel;
    float cobaltRim = pow(max(dot(N, H2), 0.0), 56.0);

    float slopeWeight = clamp(slopeMag * 3.6, 0.0, 1.0);
    float shadowMask = clamp(-dot(N.xy, L1.xy) * 1.75, 0.0, 1.0) * slopeWeight;

    float whiteAlpha = specSharp * 0.52 + specSheen * 0.24;
    float cobaltAlpha = cobaltRim * 0.22;
    float darkAlpha = shadowMask * 0.14;
    float totalAlpha = clamp(whiteAlpha + cobaltAlpha + darkAlpha, 0.0, 0.56);

    if (totalAlpha < 0.004) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec3 whiteCol = vec3(0.98, 0.99, 1.0);
    vec3 cobaltCol = vec3(0.18, 0.46, 1.0); // Restraint-tuned #0052FF / #60A5FA sheen
    vec3 shadowCol = vec3(0.02, 0.03, 0.06);

    vec3 outCol = (whiteCol * whiteAlpha + cobaltCol * cobaltAlpha + shadowCol * darkAlpha) / totalAlpha;
    gl_FragColor = vec4(clamp(outCol, 0.0, 1.0), totalAlpha);
  }
`;

/**
 * Backup shader for WebGL contexts without HalfFloat render target support.
 */
export const POND_ANALYTIC_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  #define MAX_DROPS 8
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
    float invWavelength,
    float ampScale
  ) {
    vec2 delta = p - center;
    float dist = length(delta);
    float u = dist - frontRadius;
    float sigma = u < 0.0 ? (20.0 + 26.0 * age) : (12.0 + 14.0 * age);
    float env = exp(-(u * u) / (2.0 * sigma * sigma));
    return env * sin(TWO_PI * u * invWavelength) * inversesqrt(1.0 + dist * 0.015) * ampScale;
  }

  void accumulateDrop(vec2 p, vec4 drop, inout float totalH, inout vec2 totalGrad) {
    float age = drop.z;
    if (age < 0.0 || age >= uMaxAge) return;

    float strength = drop.w;
    float frontRadius = 155.0 * pow(age + 0.015, 0.76);

    float maxReach = frontRadius + 3.5 * (20.0 + 26.0 * age);
    vec2 offset = p - drop.xy;
    if (dot(offset, offset) > maxReach * maxReach) return;

    float invWavelength = 1.0 / (16.0 + 6.0 * age);
    float fadeIn = smoothstep(0.0, 0.06, age);
    float viscousFade = exp(-age * 1.45) * (1.0 - smoothstep(uMaxAge - 0.65, uMaxAge, age));
    float ampScale = fadeIn * viscousFade * strength;

    float hC = evalSingleDropHeight(p, drop.xy, age, strength, frontRadius, invWavelength, ampScale);
    float eps = 1.4;
    float hR = evalSingleDropHeight(p + vec2(eps, 0.0), drop.xy, age, strength, frontRadius, invWavelength, ampScale);
    float hU = evalSingleDropHeight(p + vec2(0.0, eps), drop.xy, age, strength, frontRadius, invWavelength, ampScale);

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
    if (slopeMag < 0.002) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec3 N = normalize(vec3(-totalGrad.x * 2.8, -totalGrad.y * 2.8, 1.0));
    vec3 V = vec3(0.0, 0.0, 1.0);
    vec3 L1 = normalize(vec3(-0.46, 0.66, 0.78));
    vec3 L2 = normalize(vec3(0.55, -0.45, 0.72));
    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);

    float fresnel = 0.03 + 0.97 * pow(1.0 - max(dot(N, V), 0.0), 3.6);
    float whiteAlpha = pow(max(dot(N, H1), 0.0), 130.0) * 0.50 + pow(max(dot(N, H1), 0.0), 28.0) * fresnel * 0.24;
    float cobaltAlpha = pow(max(dot(N, H2), 0.0), 56.0) * 0.22;
    float darkAlpha = clamp(-dot(N.xy, L1.xy) * 1.75, 0.0, 1.0) * clamp(slopeMag * 3.5, 0.0, 1.0) * 0.14;
    float totalAlpha = clamp(whiteAlpha + cobaltAlpha + darkAlpha, 0.0, 0.55);

    if (totalAlpha < 0.004) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec3 outCol = (vec3(0.98, 0.99, 1.0) * whiteAlpha + vec3(0.18, 0.46, 1.0) * cobaltAlpha + vec3(0.02, 0.03, 0.06) * darkAlpha) / totalAlpha;
    gl_FragColor = vec4(clamp(outCol, 0.0, 1.0), totalAlpha);
  }
`;
