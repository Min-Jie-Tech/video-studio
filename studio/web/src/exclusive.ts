// 一次只播一個：主畫面播放器、原始素材、素材庫試聽，任何一個開始播放，其他的就暫停。
let current: { owner: string; stop: () => void } | null = null;

/** 開始播放時呼叫；別的播放來源會被暫停 */
export function claimPlayback(owner: string, stop: () => void) {
  if (current && current.owner !== owner) current.stop();
  current = { owner, stop };
}

export function releasePlayback(owner: string) {
  if (current?.owner === owner) current = null;
}
