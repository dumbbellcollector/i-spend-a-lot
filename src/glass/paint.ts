/**
 * 유리 밑에 깔린 화면을 캔버스에 옮겨 그린다. 브라우저는 화면 픽셀을 읽게 해 주지 않아서 글자와 배경을 직접 다시 그린다.
 * [data-glass-source] 안의 [data-chunk]마다 그림을 만들어 두고, 내용이 바뀐 것만 새로 그린다. 스크롤 중에는 옮겨 붙이기만 한다.
 */
interface Chunk { canvas: HTMLCanvasElement; w: number; h: number }
const cache = new WeakMap<Element, Chunk>();
const SCALE = Math.min(window.devicePixelRatio || 1, 2);
/** 내용이 바뀔 때마다 오른다. 유리는 이 값이나 위치가 달라졌을 때만 다시 그린다. */
export let version = 0;

let source: HTMLElement | null = null;
const observer = new MutationObserver((records) => {
  const dirty = new Set<Element>();
  for (const r of records) {
    const el = (r.target instanceof Element ? r.target : r.target.parentElement)?.closest('[data-chunk]');
    if (el) dirty.add(el);
  }
  const drop = () => { dirty.forEach((el) => cache.delete(el)); version++; };
  drop();
  setTimeout(drop, 350); // 색이 바뀌는 애니메이션이 끝난 모습으로 한 번 더
});
function clear() {
  source?.querySelectorAll('[data-chunk]').forEach((el) => cache.delete(el));
  version++;
}
new MutationObserver(clear).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
document.fonts?.addEventListener?.('loadingdone', clear);

export function currentSource() {
  if (source?.isConnected && !source.closest('[data-leaving]')) return source;
  source = document.querySelector<HTMLElement>('[data-screen]:not([data-leaving]) [data-glass-source]');
  observer.disconnect();
  if (source) observer.observe(source, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'aria-checked'] });
  version++;
  return source;
}

function drawText(ctx: CanvasRenderingContext2D, node: Text, cs: CSSStyleDeclaration, ox: number, oy: number) {
  const text = node.data;
  if (!text.trim()) return;
  ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  ctx.fillStyle = cs.color;
  if ('letterSpacing' in ctx) ctx.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
  const ascent = ctx.measureText('가').fontBoundingBoxAscent;
  const range = document.createRange();
  range.selectNodeContents(node);
  // 여러 줄이면 낱말마다 자리를 찾아 그린다
  const words = range.getClientRects().length > 1 ? [...text.matchAll(/\S+/g)].map((m) => [m.index, m.index + m[0].length]) : [[0, text.length]];
  for (const [from, to] of words) {
    range.setStart(node, from);
    range.setEnd(node, to);
    const r = range.getBoundingClientRect();
    if (r.width) ctx.fillText(text.slice(from, to), r.left - ox, r.top - oy + ascent);
  }
}

function drawElement(ctx: CanvasRenderingContext2D, el: Element, ox: number, oy: number) {
  if (el.classList.contains('glass') || el instanceof SVGElement || el.tagName === 'DIALOG') return;
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden') return;
  const r = el.getBoundingClientRect();
  const [x, y] = [r.left - ox, r.top - oy];
  ctx.save();
  ctx.globalAlpha *= Number(cs.opacity);
  const box = () => {
    ctx.beginPath();
    const radius = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, r.height / 2, r.width / 2);
    if (radius && ctx.roundRect) ctx.roundRect(x, y, r.width, r.height, radius);
    else ctx.rect(x, y, r.width, r.height);
  };
  if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)') {
    ctx.fillStyle = cs.backgroundColor;
    box();
    ctx.fill();
  }
  const line = parseFloat(cs.borderTopWidth);
  if (line) {
    ctx.fillStyle = cs.borderTopColor;
    ctx.fillRect(x, y, r.width, line);
  }
  const under = parseFloat(cs.borderBottomWidth);
  if (under) {
    ctx.fillStyle = cs.borderBottomColor;
    ctx.fillRect(x, y + r.height - under, r.width, under);
  }
  if (cs.overflowX === 'hidden') {
    box();
    ctx.clip();
  }
  for (const child of el.childNodes) {
    if (child instanceof Text) drawText(ctx, child, cs, ox, oy);
    else if (child instanceof Element) drawElement(ctx, child, ox, oy);
  }
  ctx.restore();
}

function chunkImage(el: Element, r: DOMRect): HTMLCanvasElement {
  const old = cache.get(el);
  if (old && old.w === r.width && old.h === r.height) return old.canvas;
  const canvas = old?.canvas ?? document.createElement('canvas');
  canvas.width = Math.ceil(r.width * SCALE);
  canvas.height = Math.ceil(r.height * SCALE);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(SCALE, SCALE);
  drawElement(ctx, el, r.left, r.top);
  cache.set(el, { canvas, w: r.width, h: r.height });
  return canvas;
}

/** 화면이 바뀌는 동안에는 이전 화면과 새 화면이 겹쳐 있다. 밑에 있는 것부터 돌려준다. */
const screens = () => [...document.querySelectorAll('[data-screen]')];
export const screenState = () => screens().map((el) => (el.getAnimations().length ? `${getComputedStyle(el).opacity}/${el.getBoundingClientRect().left}` : '')).join();

/** 화면의 (left, top)부터 ctx 크기만큼을 그린다. 단위는 CSS px. */
export function paintPage(ctx: CanvasRenderingContext2D, left: number, top: number, width: number, height: number) {
  currentSource();
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  for (const screen of screens()) {
    const page = screen.querySelector('[data-glass-source]');
    if (page) paintScreen(ctx, page, Number(getComputedStyle(screen).opacity), bg, left, top, width, height);
  }
  ctx.globalAlpha = 1;
}

function paintScreen(ctx: CanvasRenderingContext2D, page: Element, alpha: number, bg: string, left: number, top: number, width: number, height: number) {
  const own = getComputedStyle(page).backgroundColor;
  const box = page.getBoundingClientRect();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = own !== 'rgba(0, 0, 0, 0)' ? own : bg;
  ctx.fillRect(box.left - left, box.top - top, box.width, box.height);
  let header: [Element, DOMRect] | null = null;
  for (const el of page.querySelectorAll('[data-chunk]')) {
    const r = el.getBoundingClientRect();
    if (r.bottom < top || r.top > top + height || r.right < left || r.left > left + width || !r.width || !r.height) continue;
    if (el.tagName === 'HEADER') header = [el, r];
    else ctx.drawImage(chunkImage(el, r), r.left - left, r.top - top, r.width, r.height);
  }
  if (header) {
    // 고정된 머리글 뒤로 지나가는 내용은 화면에서도 이만큼 옅어진다
    const [el, r] = header;
    ctx.globalAlpha = alpha * 0.62;
    ctx.fillRect(r.left - left, r.top - top, r.width, r.height);
    ctx.globalAlpha = alpha;
    ctx.drawImage(chunkImage(el, r), r.left - left, r.top - top, r.width, r.height);
  }
}
