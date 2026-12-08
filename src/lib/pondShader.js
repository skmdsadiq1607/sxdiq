export const POND_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export const POND_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  #define MAX_DROPS 16
  #define TWO_PI 6.28318530718

  varying vec2 vUv;

  uniform vec2 uResolution;
  uniform float uMaxAge;
  uniform vec4 uDrops[MAX_DROPS]; // x: pxX, y: glPxY, z: ageSec, w: strengthSeed

  // Evaluates dispersive water-wave packet height at CSS-pixel position p for one drop.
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

    // Subtle azimuthal surface-tension asymmetry (guard atan at exact origin dist=0)
    float angle = dist > 0.001 ? atan(delta.y, delta.x) : 0.0;
    float organicMod = 1.0
      + 0.014 * sin(angle * 3.0 + strength * 12.0)
      + 0.008 * cos(angle * 5.0 - age * 1.4);
    float r = dist * organicMod;

    // Asymmetric dispersion envelope: tighter leading crest, broader capillary wake
    float u1 = r - frontRadius;
    float sigma1 = u1 < 0.0 ? (18.0 + 28.0 * age) : (10.0 + 13.0 * age);
    float env1 = exp(-(u1 * u1) / (2.0 * sigma1 * sigma1));
    float h1 = env1 * sin(TWO_PI * u1 * invWavelength);

    // Secondary Rayleigh rebound capillary packet trailing behind impact
    float h2 = 0.0;
    if (age > 0.14) {
      float u2 = r - innerRadius;
      float sigma2 = 12.0 + 18.0 * age;
      float env2 = 0.48 * exp(-(u2 * u2) / (2.0 * sigma2 * sigma2));
      h2 = env2 * sin(TWO_PI * u2 * invInnerWavelength);
    }

    // 2D wave energy conservation (~1/sqrt(r)) across widening circumference
    float geoSpread = inversesqrt(1.0 + dist * 0.016);
    return (h1 + h2) * geoSpread * ampScale;
  }

  void accumulateDrop(vec2 p, vec4 drop, inout float totalH, inout vec2 totalGrad) {
    float age = drop.z;
    if (age < 0.0 || age >= uMaxAge) return;

    float strength = drop.w;
    float frontRadius = 158.0 * pow(age + 0.015, 0.80) * (0.94 + 0.08 * strength);

    // Fast radial bounding-box early exit so inactive pixels cost nearly zero GPU ops
    float maxSigma = 18.0 + 28.0 * age;
    float maxReach = frontRadius + 3.6 * maxSigma;
    vec2 offset = p - drop.xy;
    if (dot(offset, offset) > maxReach * maxReach) return;

    float innerRadius = age > 0.14 ? 86.0 * pow(age - 0.14, 0.78) * (0.94 + 0.08 * strength) : 0.0;
    float wavelength = 5.8 + 2.4 * age;
    float invWavelength = 1.0 / wavelength;
    float invInnerWavelength = 1.0 / (wavelength * 0.82);

    float fadeIn = smoothstep(0.0, 0.06, age);
    float viscousFade = exp(-age * 1.18) * (1.0 - smoothstep(uMaxAge - 0.75, uMaxAge, age));
    float ampScale = fadeIn * viscousFade * strength;

    float hC = evalSingleDropHeight(
      p, drop.xy, age, strength, frontRadius, innerRadius, invWavelength, invInnerWavelength, ampScale
    );

    float eps = 1.25;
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
    if (slopeMag < 0.002 && abs(totalH) < 0.002) {
      gl_FragColor = vec4(0.0);
      return;
    }

    // Surface normal tilted by accumulated gradient (gives true wave interference normals)
    vec3 N = normalize(vec3(-totalGrad.x * 2.15, -totalGrad.y * 2.15, 1.0));
    vec3 V = vec3(0.0, 0.0, 1.0);

    // Dual light directions: primary crisp studio sky reflection + cool cobalt rim reflection
    vec3 L1 = normalize(vec3(-0.52, 0.68, 0.75));
    vec3 L2 = normalize(vec3(0.58, -0.44, 0.68));
    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);

    // Schlick Fresnel grazing reflectance
    float cosTheta = max(dot(N, V), 0.0);
    float fresnel = 0.04 + 0.96 * pow(1.0 - cosTheta, 4.0);

    // Tight liquid specular highlight + softer broad sheen
    float specSharp = pow(max(dot(N, H1), 0.0), 86.0);
    float specBroad = pow(max(dot(N, H1), 0.0), 16.0);
    float rimSpec = pow(max(dot(N, H2), 0.0), 40.0);

    // Snell's Law refracted ray (Water IOR = 1.333) for caustic chromatic focus
    vec3 refracted = refract(-V, N, 1.0 / 1.333);
    float refractOffset = length(refracted.xy);
    float causticFocus = smoothstep(0.06, 0.45, refractOffset) * clamp(totalH * 1.45 + 0.35, 0.0, 1.0);

    // Back-facing wave slopes cast subtle translucent water trough shadows so crests read on white UI
    float slopeWeight = clamp(slopeMag * 2.4, 0.0, 1.0);
    float shadowMask = clamp(-dot(N.xy, L1.xy) * 2.2, 0.0, 1.0) * slopeWeight;
    float troughDepth = clamp(-totalH * 0.9, 0.0, 1.0) * slopeWeight;

    vec3 shadowColor = vec3(0.03, 0.06, 0.14);
    vec3 causticCobalt = vec3(0.04, 0.38, 1.0);
    vec3 highlightWhite = vec3(0.96, 0.98, 1.0);
    vec3 rimCyan = vec3(0.38, 0.65, 1.0);

    float lightEnergy = specSharp * 0.95 + specBroad * fresnel * 0.65 + causticFocus * 0.42;
    float shadowEnergy = (shadowMask * 0.42 + troughDepth * 0.25);

    vec3 color = vec3(0.0);
    float totalWeight = lightEnergy + rimSpec * 0.5 + shadowEnergy + 0.0001;

    color += shadowColor * (shadowEnergy / totalWeight);
    color += mix(causticCobalt, highlightWhite, clamp(specSharp * 1.4 + specBroad * 0.4, 0.0, 1.0)) * (lightEnergy / totalWeight);
    color += rimCyan * ((rimSpec * 0.5) / totalWeight);

    float alpha = clamp(
      shadowEnergy * 0.38
      + specSharp * 0.78
      + specBroad * fresnel * 0.52
      + rimSpec * 0.36
      + causticFocus * 0.28,
      0.0,
      0.86
    );

    gl_FragColor = vec4(clamp(color, 0.0, 1.0), alpha);
  }
`;
