export const resourceUniverseVertexShader = /* glsl */ `
  precision highp float;

  attribute vec3 aReview;
  attribute vec3 aRelay;
  attribute vec3 aManifest;
  attribute float aPhase;
  attribute float aSize;
  attribute float aTone;

  uniform float uMotion;
  uniform float uPixelRatio;
  uniform float uStage;
  uniform float uTime;

  varying float vAlpha;
  varying vec2 vScreenPosition;
  varying float vTone;

  vec3 stagePosition(float stage) {
    if (stage < 1.0) {
      return mix(position, aReview, smoothstep(0.0, 1.0, stage));
    }
    if (stage < 2.0) {
      return mix(aReview, aRelay, smoothstep(0.0, 1.0, stage - 1.0));
    }
    return mix(aRelay, aManifest, smoothstep(0.0, 1.0, stage - 2.0));
  }

  void main() {
    vec3 transformed = stagePosition(clamp(uStage, 0.0, 3.0));
    float drift = sin(uTime * 0.42 + aPhase) * 0.026 * uMotion;
    transformed.y += drift;
    transformed.z += cos(uTime * 0.31 + aPhase * 1.7) * 0.018 * uMotion;

    vec4 viewPosition = modelViewMatrix * vec4(transformed, 1.0);
    float perspective = clamp(20.0 / max(3.0, -viewPosition.z), 0.7, 2.8);

    gl_Position = projectionMatrix * viewPosition;
    vScreenPosition = gl_Position.xy / gl_Position.w * 0.5 + 0.5;
    gl_PointSize = clamp((aSize + 0.55) * uPixelRatio * perspective * 1.3, 1.6, 8.4);

    vTone = aTone;
    vAlpha = clamp(0.58 + perspective * 0.2, 0.56, 0.96);
  }
`

export const resourceUniverseFragmentShader = /* glsl */ `
  precision highp float;

  uniform float uMobile;
  uniform float uOpacity;

  varying float vAlpha;
  varying vec2 vScreenPosition;
  varying float vTone;

  vec3 toneColor(float tone) {
    if (tone < 0.5) return vec3(0.224, 0.878, 0.863);
    if (tone < 1.5) return vec3(0.953, 0.706, 0.263);
    if (tone < 2.5) return vec3(0.745, 0.278, 0.306);
    return vec3(0.333, 0.812, 0.541);
  }

  void main() {
    vec2 centered = gl_PointCoord - vec2(0.5);
    float radius = length(centered);
    if (radius > 0.5) discard;

    float core = 1.0 - smoothstep(0.06, 0.5, radius);
    float edge = 1.0 - smoothstep(0.34, 0.5, radius);
    float alpha = (core * 0.72 + edge * 0.42) * vAlpha * uOpacity;
    float desktopClearance = mix(0.06, 1.0, smoothstep(0.38, 0.54, vScreenPosition.x));
    float mobileClearance = 1.0 - smoothstep(0.50, 0.62, vScreenPosition.y);
    float semanticWeight = vTone < 0.5 ? 1.0 : (vTone < 1.5 ? 0.72 : (vTone < 2.5 ? 0.42 : 0.68));
    alpha *= mix(desktopClearance, mobileClearance, uMobile) * semanticWeight;
    gl_FragColor = vec4(toneColor(vTone), alpha);
  }
`
