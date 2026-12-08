// Renders the per-tile building/tree meshes produced by the OSM worker.
// One scene primitive owns all tiles and issues one DrawCommand per tile, with a custom shader:
// procedural facade atlas, sun-matched lighting, night window lights, Cesium shadows (derived
// automatically from castShadows/receiveShadows), log depth, and the same atmospheric fog as
// Cesium's models.
import * as Cesium from 'cesium';
import { createFacadeAtlas } from './facadeAtlas';
import { ATLAS, OSM_ATTRIBUTION, VERTEX_BYTES, type BuildResult } from './shared';

// Cesium's renderer classes are exported at runtime but not typed; keep the casts in one place.
const C = Cesium as any;

const VS = /* glsl */ `
in vec3 position;
in vec4 normal;
in vec2 uv;
in vec4 color;
in vec4 params;

out vec3 v_positionEC;
out vec3 v_normalEC;
out vec3 v_upEC;
out vec3 v_positionWC;
out vec2 v_uv;
out vec4 v_color;
out vec4 v_params;
out vec3 v_rayleigh;
out vec3 v_mie;
out float v_atmoOpacity;

void main()
{
    vec4 p = vec4(position, 1.0);
    v_positionEC = (czm_modelView * p).xyz;
    v_normalEC = czm_normal * normal.xyz;
    v_upEC = czm_normal * vec3(0.0, 0.0, 1.0);
    v_positionWC = (czm_model * p).xyz;
    v_uv = uv;
    v_color = color;
    v_params = params;
    vec3 lightDir = czm_getDynamicAtmosphereLightDirection(v_positionWC, czm_atmosphereDynamicLighting);
    czm_computeGroundAtmosphereScattering(v_positionWC, lightDir, v_rayleigh, v_mie, v_atmoOpacity);
    gl_Position = czm_modelViewProjection * p;
}
`;

const FS = /* glsl */ `
uniform sampler2D u_atlas;
uniform float u_night;
uniform float u_fade;

in vec3 v_positionEC;
in vec3 v_normalEC;
in vec3 v_upEC;
in vec3 v_positionWC;
in vec2 v_uv;
in vec4 v_color;
in vec4 v_params;
in vec3 v_rayleigh;
in vec3 v_mie;
in float v_atmoOpacity;

const float CELL = ${ATLAS.cell.toFixed(1)};
const float INNER = ${ATLAS.inner.toFixed(1)};
const float GUTTER = ${ATLAS.gutter.toFixed(1)};
const float ATLAS_SIZE = ${ATLAS.size.toFixed(1)};

float hash12(vec2 p)
{
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

vec4 atlasSample(float style, vec2 uv)
{
    vec2 bf = uv * 0.25;
    vec2 f = fract(bf);
    vec2 cell = vec2(mod(style, 4.0), floor(style / 4.0));
    vec2 px = cell * CELL + GUTTER + vec2(f.x, 1.0 - f.y) * INNER;
    vec2 g = vec2(INNER / ATLAS_SIZE, -INNER / ATLAS_SIZE);
    return textureGrad(u_atlas, px / ATLAS_SIZE, dFdx(bf) * g, dFdy(bf) * g);
}

vec3 applyFog(vec3 color)
{
    vec3 lightDirection = czm_getDynamicAtmosphereLightDirection(v_positionWC, czm_atmosphereDynamicLighting);
    vec3 rayleigh = czm_applyHSBShift(v_rayleigh, czm_atmosphereHsbShift, true);
    vec3 mie = czm_applyHSBShift(v_mie, czm_atmosphereHsbShift, true);
    vec4 atmo = czm_computeAtmosphereColor(v_positionWC, lightDirection, rayleigh, mie, v_atmoOpacity);
    vec3 fogColor = atmo.rgb;
    if (czm_atmosphereDynamicLighting != 0.0) {
        fogColor *= clamp(dot(normalize(czm_viewerPositionWC), lightDirection), czm_fogMinimumBrightness, 1.0);
    }
#ifndef HDR
    fogColor = czm_pbrNeutralTonemapping(fogColor);
    fogColor = czm_inverseGamma(fogColor);
#endif
    return czm_fog(length(v_positionEC), color, fogColor, czm_fogVisualDensityScalar);
}

void main()
{
    if (u_fade < 1.0 && hash12(gl_FragCoord.xy) > u_fade) discard;

    float style = floor(v_params.x + 0.5);
    float seed = floor(v_params.y + 0.5);
    float kind = floor(v_params.z + 0.5);
    float topFloor = floor(v_params.w + 0.5);

    vec3 N = normalize(v_normalEC);
    if (!gl_FrontFacing) N = -N;
    vec3 up = normalize(v_upEC);
    vec3 V = normalize(-v_positionEC);
    vec3 L = czm_lightDirectionEC;
    float sunUp = dot(czm_lightDirectionWC, normalize(v_positionWC));
    float day = smoothstep(-0.12, 0.25, sunUp);
    float sunVis = smoothstep(-0.03, 0.08, sunUp);
    vec3 sunCol = czm_lightColor * mix(vec3(1.0, 0.6, 0.36), vec3(1.0, 0.98, 0.95), smoothstep(0.02, 0.35, sunUp));

    vec3 albedo = v_color.rgb;
    float glassMask = 0.0;
    vec3 glassCol = vec3(0.0);
    vec3 emissive = vec3(0.0);
    float ao = 1.0;
    float ndl = dot(N, L);

    if (kind < 0.5) {
        // Walls.
        bool solid = v_uv.x < 0.0 || v_uv.y < 0.0 || v_uv.y > topFloor - 0.1;
        vec4 t = solid ? vec4(0.8, 0.8, 0.8, 0.0) : atlasSample(style, v_uv);
        // Parapet band and plinth.
        if (v_uv.y > topFloor - 0.1) t.rgb *= 0.92;
        albedo = v_color.rgb * t.rgb * 1.22;
        glassMask = t.a;
        ao = mix(0.6, 1.0, smoothstep(-0.3, 1.0, v_uv.y));

        vec2 win = floor(v_uv);
        float r = hash12(win * vec2(1.37, 2.11) + seed * 0.731);
        float office = (style > 3.5 && style < 7.5) || (style > 11.5 && style < 12.5) ? 1.0 : 0.0;

        // Glass: interior seen through, sky/ground reflection with fresnel, sun glint.
        vec3 R = reflect(-V, N);
        float rUp = dot(R, up);
        vec3 sky = mix(vec3(0.62, 0.68, 0.74), vec3(0.30, 0.44, 0.66), clamp(rUp, 0.0, 1.0));
        vec3 refl = mix(vec3(0.3, 0.31, 0.3), sky, smoothstep(-0.35, 0.05, rUp)) * mix(0.03, 1.0, day);
        float fres = 0.18 + 0.82 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
        float reflAmt = mix(0.35, 0.75, office) * mix(1.0, 0.4, u_night);
        vec3 interior = vec3(0.07, 0.075, 0.08) * (0.6 + 0.8 * t.rgb) * (0.5 + day * 0.5);
        glassCol = mix(interior, refl, clamp(reflAmt + fres * 0.35, 0.0, 1.0));
        glassCol *= mix(mix(0.82, 1.12, r), mix(0.96, 1.03, r), office);
        float glint = pow(max(dot(R, L), 0.0), 120.0) * sunVis;
        glassCol += sunCol * glint * 1.5;

        // Night: a random subset of windows is lit, warm in homes and cooler in offices.
        float lit = step(r, v_color.a) * u_night;
        vec3 warm = mix(vec3(1.0, 0.72, 0.38), vec3(1.0, 0.86, 0.62), hash12(win + 7.0));
        vec3 cool = mix(vec3(0.72, 0.78, 0.84), vec3(0.86, 0.82, 0.72), hash12(win + 3.0));
        vec3 lampCol = mix(warm, cool, office) * (0.55 + 0.6 * hash12(win + 11.0));
        emissive = lampCol * lit * glassMask * (0.45 + 0.55 * t.rgb);
    } else if (kind < 2.5) {
        // Roofs.
        vec4 t = atlasSample(style, v_uv);
        albedo = v_color.rgb * t.rgb * 1.22;
    } else {
        // Trees: soft wrap lighting and a little variation.
        float n = hash12(floor(v_positionEC.xy * 0.5));
        albedo = v_color.rgb * (0.9 + 0.2 * n);
        ndl = ndl * 0.6 + 0.4;
    }

    float upness = dot(N, up) * 0.5 + 0.5;
    vec3 ambient = mix(vec3(0.035, 0.04, 0.06), vec3(0.4, 0.43, 0.5), day) * mix(0.72, 1.0, upness);
    // Street level glow at night.
    ambient += vec3(0.09, 0.06, 0.03) * u_night * (1.0 - smoothstep(0.0, 3.0, v_uv.y)) * step(kind, 0.5);
    vec3 diffuse = sunCol * max(ndl, 0.0) * sunVis * 0.95;
    vec3 color = albedo * (ambient * ao + diffuse);
    color = mix(color, glassCol + diffuse * 0.08, glassMask);
    color += emissive;
    color = applyFog(color);
    out_FragColor = vec4(color, 1.0);
}
`;

interface TileEntry {
  key: string;
  va: any;
  command: any;
  count: number;
  born: number;
  bytes: number;
  triangles: number;
  buildings: number;
}

export interface UploadRequest {
  key: string;
  result: BuildResult;
  modelMatrix: Cesium.Matrix4;
}

/** Scene primitive holding all OSM tile meshes. */
export class CityMeshPrimitive {
  show = true;
  /** 0 = day, 1 = full night (window lights). */
  night = 0;
  /** Cast/receive shadows when the scene has shadows enabled. */
  shadows = true;
  /** Tiles farther than this (m) do not cast shadows. */
  shadowCastDistance = 1500;

  private tiles = new Map<string, TileEntry>();
  private uploads: UploadRequest[] = [];
  private sp: any = null;
  private rs: any = null;
  private texture: any = null;
  private destroyed = false;
  private credit = new Cesium.Credit(OSM_ATTRIBUTION, true);
  private now = 0;

  /** Upload budget per frame, bytes. */
  uploadBudget = 6e6;

  queue(req: UploadRequest): void {
    this.uploads = this.uploads.filter((u) => u.key !== req.key);
    this.uploads.push(req);
  }

  remove(key: string): void {
    this.uploads = this.uploads.filter((u) => u.key !== key);
    const t = this.tiles.get(key);
    if (!t) return;
    t.va.destroy();
    this.tiles.delete(key);
  }

  has(key: string): boolean {
    return this.tiles.has(key) || this.uploads.some((u) => u.key === key);
  }

  stats(): { tiles: number; buildings: number; triangles: number; bytes: number; pendingUploads: number } {
    let buildings = 0, triangles = 0, bytes = 0;
    for (const t of this.tiles.values()) {
      buildings += t.buildings;
      triangles += t.triangles;
      bytes += t.bytes;
    }
    return { tiles: this.tiles.size, buildings, triangles, bytes, pendingUploads: this.uploads.length };
  }

  private init(context: any): void {
    const atlas = createFacadeAtlas();
    this.texture = new C.Texture({
      context,
      source: { width: atlas.width, height: atlas.height, arrayBufferView: atlas.data },
      width: atlas.width,
      height: atlas.height,
      flipY: false,
      sampler: new C.Sampler({
        wrapS: C.TextureWrap.CLAMP_TO_EDGE,
        wrapT: C.TextureWrap.CLAMP_TO_EDGE,
        minificationFilter: Cesium.TextureMinificationFilter.LINEAR_MIPMAP_LINEAR,
        magnificationFilter: Cesium.TextureMagnificationFilter.LINEAR,
        maximumAnisotropy: Math.min(8, C.ContextLimits.maximumTextureFilterAnisotropy ?? 1),
      }),
    });
    this.texture.generateMipmap(C.MipmapHint.NICEST);
    this.sp = C.ShaderProgram.fromCache({
      context,
      vertexShaderSource: VS,
      fragmentShaderSource: FS,
      attributeLocations: { position: 0, normal: 1, uv: 2, color: 3, params: 4 },
    });
    this.rs = C.RenderState.fromCache({
      depthTest: { enabled: true },
      depthMask: true,
      cull: { enabled: true, face: Cesium.CullFace.BACK },
    });
  }

  private upload(context: any, req: UploadRequest): void {
    const r = req.result;
    if (!r.indices.length) {
      this.tiles.set(req.key, { key: req.key, va: { destroy() {} }, command: null, count: 0, born: this.now, bytes: 0, triangles: 0, buildings: r.buildings });
      return;
    }
    const vb = C.Buffer.createVertexBuffer({ context, typedArray: new Uint8Array(r.vertices), usage: C.BufferUsage.STATIC_DRAW });
    const ib = C.Buffer.createIndexBuffer({
      context,
      typedArray: r.indices,
      usage: C.BufferUsage.STATIC_DRAW,
      indexDatatype: Cesium.IndexDatatype.UNSIGNED_INT,
    });
    const attr = (index: number, n: number, type: Cesium.ComponentDatatype, offset: number, normalize: boolean) => ({
      index,
      vertexBuffer: vb,
      componentsPerAttribute: n,
      componentDatatype: type,
      normalize,
      offsetInBytes: offset,
      strideInBytes: VERTEX_BYTES,
    });
    const va = new C.VertexArray({
      context,
      attributes: [
        attr(0, 3, Cesium.ComponentDatatype.FLOAT, 0, false),
        attr(1, 4, Cesium.ComponentDatatype.BYTE, 12, true),
        attr(2, 2, Cesium.ComponentDatatype.FLOAT, 16, false),
        attr(3, 4, Cesium.ComponentDatatype.UNSIGNED_BYTE, 24, true),
        attr(4, 4, Cesium.ComponentDatatype.UNSIGNED_BYTE, 28, false),
      ],
      indexBuffer: ib,
    });
    const center = Cesium.Matrix4.multiplyByPoint(req.modelMatrix, new Cesium.Cartesian3(...r.center), new Cesium.Cartesian3());
    const entry: TileEntry = {
      key: req.key,
      va,
      command: null,
      count: r.indices.length,
      born: this.now,
      bytes: r.vertices.byteLength + r.indices.byteLength,
      triangles: r.triangles,
      buildings: r.buildings,
    };
    entry.command = new C.DrawCommand({
      owner: this,
      primitiveType: Cesium.PrimitiveType.TRIANGLES,
      vertexArray: va,
      count: entry.count,
      shaderProgram: this.sp,
      renderState: this.rs,
      modelMatrix: req.modelMatrix,
      boundingVolume: new Cesium.BoundingSphere(center, r.radius),
      pass: C.Pass.OPAQUE,
      uniformMap: {
        u_atlas: () => this.texture,
        u_night: () => this.night,
        u_fade: () => Math.min(1, (this.now - entry.born) / 900),
      },
      castShadows: true,
      receiveShadows: true,
    });
    this.tiles.set(req.key, entry);
  }

  update(frameState: any): void {
    if (!this.show || this.destroyed) return;
    this.now = performance.now();
    const context = frameState.context;
    if (!this.sp) this.init(context);

    // Upload a limited number of bytes per frame to avoid hitches.
    let budget = this.uploadBudget;
    while (this.uploads.length && budget > 0) {
      const req = this.uploads.shift()!;
      const old = this.tiles.get(req.key);
      if (old) {
        old.va.destroy();
        this.tiles.delete(req.key);
      }
      this.upload(context, req);
      // A replaced (LOD-upgraded) tile does not need to fade in again.
      if (old) this.tiles.get(req.key)!.born = this.now - 1e4;
      budget -= req.result.vertices.byteLength + req.result.indices.byteLength;
    }

    if (!frameState.passes.render || !this.tiles.size) return;
    const list = frameState.commandList;
    const eye = frameState.camera.positionWC as Cesium.Cartesian3;
    for (const t of this.tiles.values()) {
      if (!t.command) continue;
      // Only nearby tiles cast into the shadow map (it only covers a short distance anyway).
      const bs = t.command.boundingVolume as Cesium.BoundingSphere;
      const near = Cesium.Cartesian3.distance(eye, bs.center) - bs.radius < this.shadowCastDistance;
      t.command.castShadows = this.shadows && near;
      t.command.receiveShadows = this.shadows;
      list.push(t.command);
    }
    frameState.creditDisplay.addCreditToNextFrame(this.credit);
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    for (const t of this.tiles.values()) t.va.destroy();
    this.tiles.clear();
    this.uploads = [];
    this.texture?.destroy();
    this.sp?.destroy();
    this.destroyed = true;
  }
}
