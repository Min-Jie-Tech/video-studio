// 示意動畫的插圖：每張畫在 200×200 的格子裡（中心是原點，底在 y=100），顏色只用色票的角色，換品牌會一起換。
import type { StageArt } from '../../model/stage.ts';

export type Ink = CanvasRenderingContext2D;
/** 色票：night 最深、base 品牌深色、deep／teal／mid／lite 由深到淺、sun 強調色、side 強調色的側面、paper 白、alert 警示 */
export type Tones = Record<'night' | 'base' | 'deep' | 'teal' | 'mid' | 'lite' | 'sun' | 'side' | 'paper' | 'grey' | 'alert' | 'leaf', string>;

/** family：字幕字型的 family 名稱（插圖裡的字用） */
export function drawArt(c: Ink, id: StageArt, p: Tones, family: string) {
  const r = (x: number, y: number, w: number, h: number, f: string, q = 0) => { c.fillStyle = f; c.beginPath(); if (q) c.roundRect(x, y, w, h, q); else c.rect(x, y, w, h); c.fill(); };
  const o = (x: number, y: number, q: number, f: string) => { c.fillStyle = f; c.beginPath(); c.arc(x, y, q, 0, 7); c.fill(); };
  const g = (f: string, ...n: number[]) => { c.fillStyle = f; c.beginPath(); for (let i = 0; i < n.length; i += 2) c.lineTo(n[i]!, n[i + 1]!); c.closePath(); c.fill(); };
  const l = (s: string, w: number, ...n: number[]) => { c.strokeStyle = s; c.lineWidth = w; c.lineCap = c.lineJoin = 'round'; c.beginPath(); for (let i = 0; i < n.length; i += 2) c.lineTo(n[i]!, n[i + 1]!); c.stroke(); };
  const ring = (x: number, y: number, q: number, s: string, w: number, a = 0, b = 7) => { c.strokeStyle = s; c.lineWidth = w; c.lineCap = 'round'; c.beginPath(); c.arc(x, y, q, a, b); c.stroke(); };
  const head = (x: number, y: number, k: number, body: string) => { o(x, y, 26 * k, p.paper); c.fillStyle = body; c.beginPath(); c.roundRect(x - 44 * k, y + 32 * k, 88 * k, 100 - y - 32 * k, [44 * k, 44 * k, 6, 6]); c.fill(); };
  const say = (t: string, x: number, y: number, s: number, f: string) => { c.fillStyle = f; c.font = `900 ${s}px "Noto Sans TC","PingFang TC","${family}",sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(t, x, y); c.textAlign = 'start'; };
  const draw: Record<StageArt, () => void> = {
    house: () => { r(-66, -14, 132, 114, p.paper); g(p.base, -92, -8, 0, -92, 92, -8); r(44, -84, 20, 44, p.base); r(-48, 14, 42, 42, p.side); l(p.paper, 5, -27, 14, -27, 56); l(p.paper, 5, -48, 35, -6, 35); r(12, 26, 38, 74, p.mid, 4); o(42, 66, 4, p.paper); },
    office: () => { r(-58, -86, 116, 186, p.teal, 4); r(-58, -86, 34, 186, p.mid, 4); r(-66, -96, 132, 14, p.base, 3); for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) r(-44 + x * 34, -68 + y * 28, 22, 17, (x * 2 + y) % 4 === 1 ? p.lite : p.paper); r(-20, 72, 40, 28, p.base, 3); },
    shop: () => { r(-78, -30, 156, 130, p.paper); for (let i = 0; i < 6; i++) { c.fillStyle = i % 2 ? p.paper : p.alert; c.beginPath(); c.roundRect(-90 + i * 30, -72, 30, 58, [0, 0, 15, 15]); c.fill(); } r(-90, -86, 180, 18, p.base, 4); r(-62, 10, 68, 56, p.mid, 4); r(22, 10, 40, 90, p.base, 4); o(54, 58, 4, p.paper); },
    person: () => head(0, -44, 1.5, p.base),
    people: () => { head(-54, -22, 0.95, p.mid); head(54, -22, 0.95, p.mid); head(0, -40, 1.25, p.base); },
    worker: () => { head(0, -26, 1.45, p.base); c.fillStyle = p.alert; c.beginPath(); c.arc(0, -42, 44, Math.PI, 0); c.fill(); r(-56, -46, 112, 13, p.alert, 6); r(-7, -88, 14, 40, p.alert, 6); g(p.paper, -22, 24, 22, 24, 0, 58); },
    phone: () => { r(-52, -98, 104, 196, p.base, 20); r(-42, -80, 84, 156, p.paper, 6); r(-30, -62, 48, 22, p.mid, 9); r(-14, -30, 44, 22, p.side, 9); r(-30, 2, 56, 22, p.mid, 9); o(0, 87, 6, p.paper); },
    message: () => { r(-92, -76, 184, 126, p.paper, 34); g(p.paper, -52, 40, -8, 40, -58, 88); for (const x of [-42, 0, 42]) o(x, -13, 13, p.base); },
    paper: () => { r(-66, -92, 132, 184, p.paper, 8); g(p.lite, 30, -92, 66, -56, 30, -56); r(-46, -60, 58, 14, p.base, 5); for (let i = 0; i < 5; i++) r(-46, -28 + i * 23, i === 4 ? 54 : 92, 9, p.grey, 4); },
    sheet: () => { r(-86, -78, 172, 156, p.paper, 8); r(-86, -78, 172, 32, p.leaf, 8); for (let i = 1; i < 4; i++) l(p.grey, 4, -86, -46 + i * 31, 86, -46 + i * 31); for (const x of [-34, 26]) l(p.grey, 4, x, -46, x, 78); r(-26, -8, 44, 16, p.side); r(34, 23, 44, 16, p.mid); },
    money: () => { r(-94, -52, 188, 104, p.leaf, 10); r(-80, -38, 160, 76, '#8FB27C', 6); o(0, 0, 30, p.paper); say('$', 0, 3, 46, p.leaf); o(-60, 0, 8, p.paper); o(60, 0, 8, p.paper); },
    coin: () => { for (let i = 0; i < 4; i++) { r(-62, 58 - i * 26, 124, 28, i % 2 ? p.side : p.paper, 14); } o(0, -46, 46, p.paper); ring(0, -46, 36, p.side, 6); say('$', 0, -43, 52, p.side); },
    clock: () => { o(0, 0, 92, p.base); o(0, 0, 76, p.paper); for (let i = 0; i < 12; i++) { const a = (i * Math.PI) / 6; l(p.grey, i % 3 ? 4 : 8, Math.sin(a) * 60, Math.cos(a) * 60, Math.sin(a) * 67, Math.cos(a) * 67); } l(p.base, 11, 0, 0, 0, -44); l(p.alert, 8, 0, 0, 36, 20); o(0, 0, 9, p.base); },
    calendar: () => { r(-84, -72, 168, 164, p.paper, 14); c.fillStyle = p.alert; c.beginPath(); c.roundRect(-84, -72, 168, 44, [14, 14, 0, 0]); c.fill(); for (const x of [-44, 44]) r(x - 7, -92, 14, 38, p.base, 7); for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) r(-66 + x * 36, -12 + y * 33, 24, 21, x === 2 && y === 1 ? p.side : p.lite, 4); },
    truck: () => { r(-98, -52, 122, 104, p.paper, 8); g(p.base, 32, -22, 68, -22, 98, 14, 98, 52, 32, 52); g(p.lite, 46, -8, 62, -8, 80, 14, 46, 14); r(-98, 44, 196, 14, p.base, 4); for (const x of [-56, 62]) { o(x, 62, 25, p.base); o(x, 62, 11, p.paper); } r(-76, -14, 62, 12, p.side, 5); r(-76, 8, 40, 12, p.grey, 5); },
    box: () => { g('#C98B45', -82, -34, 0, -4, 0, 96, -82, 62); g('#A96F33', 82, -34, 0, -4, 0, 96, 82, 62); g('#E2AC68', -82, -34, 0, -66, 82, -34, 0, -4); g(p.paper, -30, -54, -18, -58, 64, -27, 64, 0, 50, 6, 50, -22); },
    cart: () => { l(p.base, 12, -94, -72, -66, -72, -40, 36, 62, 36); g(p.paper, -60, -48, 92, -48, 70, 20, -40, 20); for (const x of [-22, 18, 54]) l(p.grey, 5, x, -46, x - 2, 18); for (const x of [-26, 50]) { o(x, 70, 17, p.base); o(x, 70, 6, p.paper); } },
    car: () => { g(p.paper, -52, -8, -32, -56, 36, -56, 62, -8); r(-96, -10, 192, 58, p.alert, 20); g(p.lite, -38, -12, -24, -44, -2, -44, -2, -12); g(p.lite, 8, -12, 8, -44, 30, -44, 48, -12); for (const x of [-54, 54]) { o(x, 50, 25, p.base); o(x, 50, 10, p.paper); } o(86, 12, 8, p.paper); },
    hammer: () => { c.save(); c.rotate(0.6); r(-11, -44, 22, 146, '#C98B45', 9); r(-14, 34, 28, 68, p.base, 10); r(-56, -82, 84, 46, p.paper, 8); g(p.paper, 24, -80, 70, -54, 66, -44, 24, -48); r(-68, -88, 20, 58, p.grey, 6); c.restore(); },
    wrench: () => { c.save(); c.rotate(0.7); r(-15, -48, 30, 134, p.paper, 13); ring(0, -62, 30, p.paper, 22, -1.0, 4.14); o(0, 72, 8, p.base); c.restore(); },
    roller: () => { r(-86, -86, 150, 52, p.alert, 10); l(p.base, 10, 64, -60, 88, -60, 88, -8, 6, -8, 6, 24); r(-10, 20, 32, 78, p.base, 10); r(-86, -26, 34, 14, p.alert, 6); r(-40, -26, 22, 34, p.alert, 8); },
    drop: () => { c.fillStyle = '#5BB4E5'; c.beginPath(); c.moveTo(0, -96); c.bezierCurveTo(26, -48, 66, -8, 66, 34); c.arc(0, 34, 66, 0, Math.PI); c.bezierCurveTo(-66, -8, -26, -48, 0, -96); c.fill(); ring(0, 34, 42, p.paper, 11, 1.9, 2.9); },
    plug: () => { for (const x of [-26, 26]) r(x - 8, -92, 16, 46, p.grey, 6); c.fillStyle = p.base; c.beginPath(); c.roundRect(-58, -50, 116, 86, [10, 10, 44, 44]); c.fill(); l(p.base, 14, 0, 34, 0, 70, 30, 96); g(p.paper, 10, -38, -24, 0, -4, 0, -12, 26, 24, -12, 4, -12); },
    computer: () => { r(-94, -78, 188, 126, p.base, 12); r(-82, -66, 164, 100, p.paper, 4); r(-66, -48, 60, 64, p.lite, 6); for (let i = 0; i < 3; i++) r(10, -46 + i * 24, 58 - i * 12, 12, i ? p.grey : p.side, 5); g(p.base, -22, 48, 22, 48, 32, 82, -32, 82); r(-52, 80, 104, 14, p.base, 7); },
    camera: () => { r(-94, -48, 188, 128, p.base, 20); r(-34, -78, 68, 40, p.base, 10); o(0, 16, 46, p.paper); o(0, 16, 34, p.mid); o(-10, 6, 10, p.paper); r(56, -32, 24, 16, p.alert, 6); },
    video: () => { r(-94, -66, 188, 132, p.paper, 18); r(-94, -66, 188, 28, p.base, 14); for (let i = 0; i < 6; i++) g(p.paper, -84 + i * 32, -40, -72 + i * 32, -64, -60 + i * 32, -64, -72 + i * 32, -40); g(p.alert, -22, -22, 40, 13, -22, 48); },
    heart: () => { c.fillStyle = p.alert; c.beginPath(); c.moveTo(0, 82); c.bezierCurveTo(-110, 8, -96, -80, -42, -76); c.bezierCurveTo(-16, -74, -4, -56, 0, -42); c.bezierCurveTo(4, -56, 16, -74, 42, -76); c.bezierCurveTo(96, -80, 110, 8, 0, 82); c.fill(); ring(-40, -30, 20, p.paper, 9, 3.3, 4.6); },
    star: () => { const n: number[] = []; for (let i = 0; i < 10; i++) { const a = (i * Math.PI) / 5, q = i % 2 ? 42 : 96; n.push(Math.sin(a) * q, 6 - Math.cos(a) * q); } c.lineJoin = 'round'; g(p.paper, ...n); c.strokeStyle = p.paper; c.lineWidth = 12; c.stroke(); },
    bulb: () => { o(0, -26, 62, p.paper); g(p.paper, -44, 14, 44, 14, 28, 48, -28, 48); r(-28, 46, 56, 14, p.base, 6); r(-24, 64, 48, 12, p.base, 6); r(-14, 80, 28, 12, p.base, 6); l(p.side, 7, -20, 36, -20, -12, 0, 8, 20, -12, 20, 36); },
    warning: () => { c.lineJoin = 'round'; g(p.alert, 0, -76, 84, 68, -84, 68); c.strokeStyle = p.alert; c.lineWidth = 22; c.stroke(); r(-9, -36, 18, 62, p.paper, 9); o(0, 50, 11, p.paper); },
    lock: () => { ring(0, -34, 40, p.base, 17, Math.PI, 0); l(p.base, 17, -40, -34, -40, -4); l(p.base, 17, 40, -34, 40, -4); r(-68, -14, 136, 108, p.paper, 16); o(0, 28, 15, p.base); r(-6, 32, 12, 34, p.base, 5); },
    key: () => { ring(-44, 0, 34, p.paper, 20); r(-14, -10, 108, 20, p.paper, 6); r(52, 4, 14, 34, p.paper, 4); r(78, 4, 14, 26, p.paper, 4); },
    food: () => { c.fillStyle = p.paper; c.beginPath(); c.arc(0, 2, 88, 0, Math.PI); c.fill(); r(-94, -8, 188, 18, p.base, 8); r(-36, 82, 72, 16, p.base, 6); for (const x of [-34, 0, 34]) { c.strokeStyle = p.paper; c.lineWidth = 9; c.lineCap = 'round'; c.beginPath(); c.moveTo(x, -28); c.bezierCurveTo(x - 16, -46, x + 16, -62, x, -84); c.stroke(); } },
    cup: () => { g(p.paper, -56, -44, 56, -44, 42, 96, -42, 96); r(-66, -60, 132, 20, p.base, 9); g('#A9744A', -50, 6, 50, 6, 46, 52, -46, 52); l(p.alert, 10, 16, -62, 32, -98); },
    tree: () => { r(-12, 44, 24, 56, '#A96F33', 5); o(0, -30, 62, p.leaf); o(-40, 14, 42, p.leaf); o(40, 14, 42, p.leaf); o(-18, -44, 16, '#9CC08A'); },
    book: () => { g(p.paper, -94, -62, -4, -44, -4, 84, -94, 64); g(p.paper, 94, -62, 4, -44, 4, 84, 94, 64); for (let i = 0; i < 3; i++) { l(p.grey, 7, -76, -34 + i * 28, -22, -24 + i * 28); l(p.grey, 7, 76, -34 + i * 28, 22, -24 + i * 28); } l(p.base, 9, 0, -46, 0, 88); },
    medical: () => { r(-86, -56, 172, 142, p.paper, 18); ring(0, -56, 28, p.base, 12, Math.PI, 0); r(-15, -26, 30, 84, p.alert, 4); r(-42, 1, 84, 30, p.alert, 4); },
    gift: () => { r(-76, -20, 152, 114, p.paper, 8); r(-86, -46, 172, 36, p.alert, 8); r(-13, -46, 26, 140, p.alert); ring(-26, -66, 21, p.alert, 12); ring(26, -66, 21, p.alert, 12); },
    search: () => { ring(-18, -18, 56, p.base, 19); o(-18, -18, 47, p.paper); l(p.base, 24, 32, 32, 80, 80); ring(-18, -18, 30, p.lite, 9, 3.4, 4.6); },
    robot: () => { r(-7, -94, 14, 30, p.base, 5); o(0, -92, 12, p.alert); r(-78, -62, 156, 118, p.paper, 28); r(-58, -40, 116, 62, p.base, 20); for (const x of [-26, 26]) o(x, -10, 12, p.sun); l(p.side, 8, -20, 38, 20, 38); r(-94, -26, 16, 44, p.base, 6); r(78, -26, 16, 44, p.base, 6); r(-46, 64, 92, 34, p.mid, 12); },
    gear: () => { c.save(); for (let i = 0; i < 8; i++) { r(-16, -96, 32, 40, p.paper, 6); c.rotate(Math.PI / 4); } c.restore(); o(0, 0, 68, p.paper); o(0, 0, 27, p.base); },
    thumb: () => { r(-88, -8, 40, 98, p.base, 8); c.fillStyle = p.paper; c.beginPath(); c.moveTo(-40, 0); c.lineTo(-6, -84); c.quadraticCurveTo(28, -96, 26, -56); c.lineTo(18, -22); c.lineTo(70, -22); c.quadraticCurveTo(94, -18, 88, 8); c.lineTo(72, 72); c.quadraticCurveTo(66, 88, 46, 88); c.lineTo(-40, 88); c.fill(); },
    fire: () => { c.fillStyle = p.alert; c.beginPath(); c.moveTo(-4, -98); c.bezierCurveTo(16, -50, 72, -26, 66, 32); c.bezierCurveTo(62, 78, 30, 96, 0, 96); c.bezierCurveTo(-34, 96, -66, 74, -66, 28); c.bezierCurveTo(-66, -4, -42, -18, -36, -46); c.bezierCurveTo(-22, -34, -16, -24, -14, -12); c.bezierCurveTo(4, -34, 8, -66, -4, -98); c.fill(); c.fillStyle = p.paper; c.beginPath(); c.moveTo(2, 10); c.bezierCurveTo(22, 34, 34, 46, 28, 66); c.bezierCurveTo(22, 86, -22, 86, -28, 64); c.bezierCurveTo(-32, 44, -10, 36, 2, 10); c.fill(); },
  };
  c.save();
  draw[id]();
  c.restore();
}
