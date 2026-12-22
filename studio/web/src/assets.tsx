// 首頁「素材」分頁（2026-11-27）：品牌音效包（試聽、用途、授權）、光效疊層、品牌設計系統的樣式板。
// 資料：/api/library（素材庫 *.asset.json），樣式板：/kit-board/board.png、board-fx.png、board-fx.mp4。
import { useEffect, useRef, useState } from 'react';
import { api, type LibraryAsset } from './api.ts';
import { claimPlayback } from './exclusive.ts';

const ROLE_NAMES: Record<string, string> = {
  tap: '點擊', pop: '彈出', whoosh: '咻（轉場）', swipe: '滑動', ding: '成功叮', notify: '通知', type: '打字', impact: '重擊',
  riser: '上升音', glitch: '故障', sting: 'Logo 音', shutter: '快門',
};
const ROLE_ORDER = ['tap', 'pop', 'whoosh', 'swipe', 'ding', 'sting', 'notify', 'type', 'impact', 'riser', 'glitch', 'shutter'];
const fileUrl = (a: LibraryAsset) => `/library/${a.rel.split('/').map(encodeURIComponent).join('/')}`;

function PlayButton({ src }: { src: string }) {
  const ref = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const play = () => {
    if (!ref.current) {
      ref.current = new Audio(src);
      ref.current.onended = () => setPlaying(false);
    }
    const a = ref.current;
    if (playing) {
      a.pause();
      a.currentTime = 0;
      setPlaying(false);
      return;
    }
    claimPlayback(`asset:${src}`, () => { a.pause(); setPlaying(false); });
    a.currentTime = 0;
    void a.play();
    setPlaying(true);
  };
  return (
    <button className="asset-play" onClick={play} title="試聽">
      {playing ? '■' : '▶'}
    </button>
  );
}

export function AssetsPage() {
  const [sfx, setSfx] = useState<LibraryAsset[] | null>(null);
  const [overlays, setOverlays] = useState<LibraryAsset[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.library('', 'sfx').then(setSfx).catch((e: Error) => setError(e.message));
    api.library('', 'overlay').then(setOverlays).catch(() => {});
  }, []);
  const kit = (sfx ?? []).filter((a) => a.sfx?.roles?.length && !a.tags.includes('不可發布'));
  const tests = (sfx ?? []).filter((a) => a.tags.includes('不可發布'));
  const byRole = ROLE_ORDER.map((r) => [r, kit.filter((a) => a.sfx!.roles[0] === r)] as const).filter(([, l]) => l.length);
  const brandOverlays = overlays.filter((a) => a.rel.startsWith('overlay/oc-'));
  return (
    <>
      <div className="home-head">
        <div>
          <h1>素材</h1>
          <p className="muted">品牌音效包、光效疊層、動畫元件的樣子。規則在 brand/motion.yaml，做片時 Claude 照用途自動挑；要改樣子跟 Claude 說，改完會重算這裡的樣式板。</p>
        </div>
      </div>
      {error && <p className="error">{error}</p>}

      <section className="asset-section">
        <h2>品牌音效包 <small className="muted">{kit.length} 個・同用途的音會輪流用，招牌音每次都一樣</small></h2>
        {sfx === null ? (
          <p className="muted">讀取中…</p>
        ) : (
          <div className="asset-roles">
            {byRole.map(([role, list]) => (
              <div key={role} className="asset-role">
                <h3>{ROLE_NAMES[role] ?? role}</h3>
                <ul>
                  {list.map((a) => (
                    <li key={a.id}>
                      <PlayButton src={fileUrl(a)} />
                      <span className="asset-name">
                        {a.name.replace(/\.wav$/, '')}
                        {a.sfx?.signature && <em className="asset-badge">招牌音</em>}
                        {a.sfx?.segment === 'old-way' && <em className="asset-badge muted">只用在痛點</em>}
                      </span>
                      <small className="muted">
                        {a.durationMs ? `${(a.durationMs / 1000).toFixed(2)} 秒・` : ''}
                        {a.license?.type ?? '沒有授權紀錄'}
                        {a.license?.author ? `・${a.license.author}` : ''}
                      </small>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
        {tests.length > 0 && <p className="muted small">另外有 {tests.length} 個程式合成的測試音（標「不可發布」），品檢會擋，不會用在發布的影片。</p>}
      </section>

      <section className="asset-section">
        <h2>光效疊層 <small className="muted">黑底，放到影像軌會自動用 screen 疊上去</small></h2>
        <div className="asset-overlays">
          {brandOverlays.map((a) => (
            <figure key={a.id}>
              <video src={fileUrl(a)} muted loop autoPlay playsInline />
              <figcaption>
                <b>{a.tags.find((t) => ['光芒', '震波', '星光', '速度線'].includes(t)) ?? a.name}</b>
                <small className="muted">{a.note?.split('。')[0]}</small>
              </figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section className="asset-section">
        <h2>動畫元件 <small className="muted">品牌設計系統（kit/motion/），使用者核准過的樣子</small></h2>
        <div className="asset-boards">
          <figure>
            <img src="/kit-board/board.png" alt="第一批：色票、字幕、字卡、情境元件" />
            <figcaption className="muted">第一批：色票、字幕、字卡、情境元件（痛點動畫用）</figcaption>
          </figure>
          <figure>
            <video src="/kit-board/board-fx.mp4" controls muted playsInline poster="/kit-board/board-fx.png" />
            <figcaption className="muted">第二批：功能清單、排行、數字成長、環繞、通知、圓環、以前 vs 現在、動態大標、追蹤、留言</figcaption>
          </figure>
        </div>
      </section>
    </>
  );
}
