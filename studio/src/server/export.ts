// 匯出到剪輯軟體：FCPXML（DaVinci Resolve、Final Cut Pro 都能匯入）、SRT 字幕。純函式，方便測試。
import type { CaptionPage } from '../model/captions.ts';
import { joinWords } from '../model/transcript.ts';
import type { PlacedClip, Project } from '../model/types.ts';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** SRT 時間碼：HH:MM:SS,mmm */
export function srtTime(frames: number, fps: number): string {
  const ms = Math.round((frames / fps) * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms % 1000, 3)}`;
}

export function toSrt(pages: readonly CaptionPage[], fps: number): string {
  return pages
    .map((pg, i) => `${i + 1}\n${srtTime(pg.start, fps)} --> ${srtTime(pg.end, fps)}\n${joinWords(pg.words.map((w) => w.text))}\n`)
    .join('\n');
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 影格數 → FCPXML 的有理數時間（例如 84/30s） */
const rt = (frames: number, fps: number) => (frames === 0 ? '0s' : `${Math.round(frames)}/${fps}s`);

/** 素材原本的影格率 → frameDuration（29.97 → 1001/30000s） */
function frameDuration(fps: number): string {
  const ntsc = [23.976, 29.97, 59.94].find((x) => Math.abs(x - fps) < 0.01);
  if (ntsc) return `1001/${Math.round(ntsc * 1001)}s`;
  return `1/${Math.round(fps) || 30}s`;
}

export interface Marker {
  /** 時間軸影格 */
  at: number;
  text: string;
}

/**
 * FCPXML 1.10：主軌的每個片段是 spine 上的 asset-clip（offset＝時間軸位置、start＝素材起點），
 * 變速片段用 timeMap，爆字、字卡等以標記（marker）放在對應的片段上。
 */
export function toFcpxml(p: Project, placed: readonly PlacedClip[], markers: readonly Marker[] = []): string {
  const fps = p.fps;
  const mediaIds = [...new Set(placed.map((c) => c.media))];
  const formats = [`    <format id="r1" frameDuration="1/${fps}s" width="${p.width}" height="${p.height}" colorSpace="1-1-1 (Rec. 709)"/>`];
  const assets: string[] = [];
  mediaIds.forEach((mid, i) => {
    const m = p.media[mid]!;
    const fid = `r${i + 2}`;
    formats.push(`    <format id="${fid}" frameDuration="${frameDuration(m.srcFps)}" width="${m.width}" height="${m.height}" colorSpace="1-1-1 (Rec. 709)"/>`);
    const url = `file://${m.path.split('/').map(encodeURIComponent).join('/')}`;
    assets.push(
      `    <asset id="a${i + 1}" name="${esc(m.name)}" start="0s" duration="${rt(m.durationFrames, fps)}" hasVideo="1" hasAudio="${m.hasAudio ? 1 : 0}" ` +
        `videoSources="1" audioSources="${m.hasAudio ? 1 : 0}" audioChannels="2" audioRate="48000" format="${fid}">\n` +
        `      <media-rep kind="original-media" src="${esc(url)}"/>\n    </asset>`,
    );
  });
  const assetOf = (mid: string) => `a${mediaIds.indexOf(mid) + 1}`;
  const clips = placed.map((c) => {
    const dur = c.end - c.start;
    const speed = c.speed ?? 1;
    // 標記放在片段內，用的是素材時間
    const inner = markers
      .filter((mk) => mk.at >= c.start && mk.at < c.end)
      .map((mk) => `        <marker start="${rt(c.in + Math.round((mk.at - c.start) * speed), fps)}" duration="1/${fps}s" value="${esc(mk.text)}"/>`);
    const timeMap =
      speed !== 1
        ? [
            '        <timeMap>',
            `          <timept time="${rt(c.in, fps)}" value="${rt(c.in, fps)}" interp="linear"/>`,
            `          <timept time="${rt(c.in + dur, fps)}" value="${rt(c.out, fps)}" interp="linear"/>`,
            '        </timeMap>',
          ]
        : [];
    const body = [...timeMap, ...inner];
    const open = `      <asset-clip ref="${assetOf(c.media)}" name="${esc(c.id)}" offset="${rt(c.start, fps)}" start="${rt(c.in, fps)}" duration="${rt(dur, fps)}" format="r1" tcFormat="NDF"`;
    return body.length ? `${open}>\n${body.join('\n')}\n      </asset-clip>` : `${open}/>`;
  });
  const total = placed.at(-1)?.end ?? 0;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE fcpxml>',
    '<fcpxml version="1.10">',
    '  <resources>',
    ...formats,
    ...assets,
    '  </resources>',
    '  <library>',
    '    <event name="Video Studio">',
    `      <project name="${esc(p.name)}">`,
    `        <sequence format="r1" duration="${rt(total, fps)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">`,
    '          <spine>',
    ...clips.map((c) => `      ${c}`),
    '          </spine>',
    '        </sequence>',
    '      </project>',
    '    </event>',
    '  </library>',
    '</fcpxml>',
    '',
  ].join('\n');
}
