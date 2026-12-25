// kit/person.mjs 的型別（studio/src/server/capfx.ts 用）
export interface PersonTrack {
  fps: number;
  width: number;
  height: number;
  video: { segments: { from: number; duration: number; src: string; trimBefore: number; playbackRate?: number }[] };
}
export function sourceFrames(segments: PersonTrack['video']['segments'], first: number, count: number): { src: string; at: number; count: number; frame: number; rate: number }[];
/** 已經整段去背好的：key 是資料夾名稱（person- 後面）；bands 是人在畫面裡每一條的左右範圍，沒有人就沒有 bands。還沒做回傳 null */
export function savedPerson(props: PersonTrack, first: number, count: number, work: string): { key: string; bands?: number[][] } | null;
export function cutPerson(o: { api: string; props: PersonTrack; first: number; count: number; work: string; need?: number[]; log?: (s: string) => void }): Promise<{ dir: string; mask: string; count: number; w: number; h: number; bands: number[][] } | null>;
/** 一張靜止畫面的人去背（片尾「人留下來」用）；沒有人回傳 null */
export function cutStill(png: string, out: string, w: number, h: number): Promise<{ box: [number, number, number, number]; cut: boolean } | null>;
