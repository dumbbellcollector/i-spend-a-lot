import { useEffect, useRef } from 'react';
import { currentSource, paintPage, screenState, version } from './paint';

/*
 * 실제로 빛이 꺾이는 유리. 아이폰 사파리에서는 CSS만으로 굴절을 만들 수 없어 WebGL로 그린다.
 * 둥근 사각형 거리 함수와 색 번짐 비율은 @samasante/liquid-glass (MIT, Copyright (c) 2026 Sam Asante)를 바탕으로 했다.
 */
const VERT = `#version 300 es
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D u_src;
uniform vec2 u_size;     // 유리 크기 (CSS px)
uniform float u_dpr;
uniform float u_pad;     // 유리 바깥으로 더 그려 둔 폭
uniform float u_radius;
uniform float u_bezel;   // 가장자리의 휘어진 폭
uniform float u_depth;   // 유리 두께. 클수록 많이 꺾인다
uniform float u_blur;    // 밉맵 단계
uniform vec4 u_tint;
uniform float u_dark;
uniform vec4 u_pill;     // 선택된 탭 위의 작은 렌즈: 중심 xy, 반크기 zw

float sdRoundRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}
vec2 outward(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  vec2 g = max(q.x, q.y) > 0.0 ? normalize(max(q, 0.0) + 1e-5) : (q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
  return g * vec2(p.x < 0.0 ? -1.0 : 1.0, p.y < 0.0 ? -1.0 : 1.0);
}
// 볼록한 가장자리에서 스넬의 법칙(굴절률 1.5)으로 빛이 옆으로 밀리는 거리
float shift(float inside, float bezel, float depth) {
  float t = clamp(inside / bezel, 0.0, 1.0);
  if (t >= 1.0) return 0.0;
  float u = 1.0 - t;
  float slope = pow(u, 3.0) / pow(max(1.0 - pow(u, 4.0), 0.004), 0.75);
  float i = atan(slope);
  return depth * tan(i - asin(sin(i) / 1.5));
}
vec3 page(vec2 p) {
  vec2 full = u_size + 2.0 * u_pad;
  vec2 uv = (p + full * 0.5) / full;
  vec2 e = vec2(exp2(u_blur) * 0.6) / vec2(textureSize(u_src, 0));
  vec3 c = textureLod(u_src, uv, u_blur).rgb * 0.28;
  c += textureLod(u_src, uv + e * vec2(1.0, 0.4), u_blur).rgb * 0.18;
  c += textureLod(u_src, uv + e * vec2(-0.4, 1.0), u_blur).rgb * 0.18;
  c += textureLod(u_src, uv + e * vec2(-1.0, -0.4), u_blur).rgb * 0.18;
  c += textureLod(u_src, uv + e * vec2(0.4, -1.0), u_blur).rgb * 0.18;
  return c;
}
void main() {
  vec2 b = u_size * 0.5;
  vec2 p = vec2(gl_FragCoord.x, u_size.y * u_dpr - gl_FragCoord.y) / u_dpr - b;
  float r = min(u_radius, min(b.x, b.y));
  float d = sdRoundRect(p, b, r);
  float cover = 1.0 - smoothstep(-0.5 / u_dpr, 0.5 / u_dpr, d);
  if (cover <= 0.0) { o = vec4(0.0); return; }
  float inside = -d;
  vec2 n = outward(p, b, r);
  vec2 move = -n * shift(inside, min(u_bezel, min(b.x, b.y)), u_depth);

  float pill = 0.0; float pillEdge = 0.0;
  if (u_pill.z > 0.0) {
    vec2 q = p - u_pill.xy;
    float pr = min(u_pill.z, u_pill.w);
    float pd = sdRoundRect(q, u_pill.zw, pr);
    pill = 1.0 - smoothstep(-0.5, 0.5, pd);
    move += -outward(q, u_pill.zw, pr) * shift(-pd, 12.0, u_depth * 0.6) * pill;
    pillEdge = pill * (1.0 - smoothstep(0.0, 1.6, -pd)) ;
  }

  vec3 c = vec3(page(p + move * 1.22).r, page(p + move * 1.11).g, page(p + move).b);
  float luma = dot(c, vec3(0.299, 0.587, 0.114));
  c = max(mix(vec3(luma), c, 1.5), 0.0);
  c = mix(c, u_tint.rgb, u_tint.a);
  c = mix(c, u_dark > 0.5 ? vec3(1.0) : vec3(0.32, 0.36, 0.46), pill * (u_dark > 0.5 ? 0.13 : 0.12));

  // 빛은 왼쪽 위에서 온다. 맞은편 모서리에도 속으로 지나온 빛이 맺힌다.
  float facing = dot(n, normalize(vec2(-0.55, -0.83)));
  float rim = 1.0 - smoothstep(0.0, 1.5, inside);
  float glow = 1.0 - smoothstep(0.0, 9.0, inside);
  float light = pow(abs(facing), 1.6);
  c = mix(c, vec3(0.05, 0.05, 0.07), glow * glow * (u_dark > 0.5 ? 0.25 : 0.17) * (1.0 - 0.6 * light));
  // 흰 바탕에서는 밝은 선이 안 보이므로 빛이 닿지 않는 쪽 테두리를 가늘게 어둡힌다
  c = mix(c, vec3(0.25, 0.25, 0.3), u_dark > 0.5 ? 0.0 : rim * 0.4 * (1.0 - 0.55 * light));
  c += rim * light * (u_dark > 0.5 ? 0.6 : 0.25) + rim * (u_dark > 0.5 ? 0.14 : 0.0);
  c += glow * glow * light * (u_dark > 0.5 ? 0.12 : 0.06);
  c += pillEdge * (u_dark > 0.5 ? 0.16 : 0.4);
  o = vec4(clamp(c, 0.0, 1.0) * cover, cover);
}`;

/** scale: 뒤 화면을 옮겨 그리는 해상도. 흐린 유리는 낮아도 똑같이 보이고, 움직일 때 훨씬 가볍다. */
interface Look { scale: number; bezel: number; depth: number; blur: number; light: number[]; dark: number[] }
const LOOKS = {
  /** 탭바와 버튼: 뒤가 훤히 비친다 */
  clear: { scale: 2, bezel: 20, depth: 38, blur: 0.7, light: [1, 1, 1, 0.12], dark: [0.2, 0.2, 0.22, 0.22] },
  /** 시트: 위에 글과 입력칸이 있어 더 흐리게 */
  thick: { scale: 0.5, bezel: 28, depth: 36, blur: 2.6, light: [0.97, 0.97, 0.98, 0.42], dark: [0.13, 0.13, 0.14, 0.5] },
} satisfies Record<string, Look>;

function createRenderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, code] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const pos = gl.getAttribLocation(program, 'a_pos');
  gl.enableVertexAttribArray(pos);
  gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  const u = (name: string) => gl.getUniformLocation(program, name);
  const loc = {
    size: u('u_size'), dpr: u('u_dpr'), pad: u('u_pad'), radius: u('u_radius'), bezel: u('u_bezel'), depth: u('u_depth'),
    blur: u('u_blur'), tint: u('u_tint'), dark: u('u_dark'), pill: u('u_pill'),
  };
  return (src: HTMLCanvasElement, w: number, h: number, dpr: number, pad: number, radius: number, look: Look, dark: boolean, pill: number[]) => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform2f(loc.size, w, h);
    gl.uniform1f(loc.dpr, dpr);
    gl.uniform1f(loc.pad, pad);
    gl.uniform1f(loc.radius, radius);
    gl.uniform1f(loc.bezel, look.bezel);
    gl.uniform1f(loc.depth, look.depth);
    gl.uniform1f(loc.blur, look.blur);
    gl.uniform4fv(loc.tint, dark ? look.dark : look.light);
    gl.uniform1f(loc.dark, dark ? 1 : 0);
    gl.uniform4fv(loc.pill, pill);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
}

const PAD = 24;

type Render = NonNullable<ReturnType<typeof createRenderer>>;
interface Surface { canvas: HTMLCanvasElement; render: Render }
/** 셰이더를 준비하느라 첫 장면이 끊기지 않도록, 다 쓴 유리는 버리지 않고 다음 시트가 다시 쓴다 */
const spare: Surface[] = [];
function createSurface(): Surface | null {
  const canvas = document.createElement('canvas');
  canvas.className = 'block size-full rounded-[inherit]';
  const render = createRenderer(canvas);
  return render && { canvas, render };
}

/** .glass 요소의 첫 자식으로 넣으면 그 요소가 유리가 된다. WebGL을 못 쓰면 CSS 유리가 그대로 남는다. */
export function Lens({ kind = 'clear' }: { kind?: keyof typeof LOOKS }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const slot = ref.current!;
    const host = slot.parentElement!;
    if (matchMedia('(prefers-reduced-transparency: reduce)').matches) return;
    const surface = spare.pop() ?? createSurface();
    if (!surface) return;
    const { canvas } = surface;
    let render: Render | null = surface.render;
    slot.append(canvas);
    const src = document.createElement('canvas');
    const ctx = src.getContext('2d')!;
    const pillEl = host.querySelector('[data-pill]');
    const root = document.documentElement;
    let frame = 0;
    let last = '';

    const tick = () => {
      frame = requestAnimationFrame(tick);
      const page = currentSource();
      const r = host.getBoundingClientRect();
      const [w, h] = [host.offsetWidth, host.offsetHeight];
      if (!render || !w || !h) return;
      const dark = root.classList.contains('dark');
      const pr = pillEl?.getBoundingClientRect();
      const key = [r.left, r.top, r.width, w, h, page?.scrollTop, page?.scrollHeight, version, screenState(), dark, pr?.left, pr?.top, pr?.width].join();
      if (key === last) return;
      last = key;

      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const [cw, ch] = [Math.round(w * dpr), Math.round(h * dpr)];
      if (canvas.width !== cw || canvas.height !== ch) [canvas.width, canvas.height] = [cw, ch];
      const scale = Math.min(dpr, LOOKS[kind].scale);
      // 커지거나 작아지는 중이면 화면에 보이는 크기만큼을 비춘다
      const k = r.width / w || 1;
      const [sw, sh] = [Math.ceil((w + PAD * 2) * scale), Math.ceil((h + PAD * 2) * scale)];
      if (src.width !== sw || src.height !== sh) [src.width, src.height] = [sw, sh];
      ctx.setTransform(sw / (w + PAD * 2) / k, 0, 0, sh / (h + PAD * 2) / k, 0, 0);
      paintPage(ctx, r.left - PAD * k, r.top - PAD * k, (w + PAD * 2) * k, (h + PAD * 2) * k);
      const pill = pr ? [(pr.left - r.left + pr.width / 2) / k - w / 2, (pr.top - r.top + pr.height / 2) / k - h / 2, pr.width / 2 / k, pr.height / 2 / k] : [0, 0, 0, 0];
      render(src, w, h, dpr, PAD, parseFloat(getComputedStyle(host).borderTopLeftRadius) || 0, LOOKS[kind], dark, pill);
      host.dataset.lens = '';
    };
    // 아이폰은 앱을 나갔다 오면 그래픽 자원을 거둬 가기도 한다
    const lost = (e: Event) => { e.preventDefault(); render = null; delete host.dataset.lens; };
    const restored = () => { render = createRenderer(canvas); last = ''; };
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', restored);
    tick();
    return () => {
      cancelAnimationFrame(frame);
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
      delete host.dataset.lens;
      canvas.remove();
      if (render) spare.push({ canvas, render });
    };
  }, [kind]);
  return <span ref={ref} aria-hidden className="pointer-events-none absolute inset-0 -z-10 size-full rounded-[inherit]" />;
}

// 첫 시트도 끊기지 않게 한가할 때 하나를 미리 만들어 둔다
setTimeout(() => {
  if (matchMedia('(prefers-reduced-transparency: reduce)').matches || spare.length) return;
  const surface = createSurface();
  if (surface) spare.push(surface);
}, 1500);
