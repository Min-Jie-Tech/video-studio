// 影片管理：每支片（episodes/ 的單集）的成片、首圖、文案、發布進度。
// 製作在 Claude Code 用 /oneclick-video；這裡看成品、複製文案、下載、核准、記錄發到哪些平台。
import { type PointerEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { isTutorial, PLATFORM_NAMES, shownPlatforms, STAGE_NAMES, STAGES } from '../../src/model/episode-stages.ts';
import { api, type EpisodeDetail, type EpisodeSummary, type AutoPlatform, type InsightsView, type PostStats, type PublishPlatform, type PublishPreview } from './api.ts';
import { biggestDrop, left3 } from '../../src/model/insights.ts';
import { Icon } from './ui.tsx';

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const STATUS: Record<EpisodeSummary['status'], [string, string]> = {
  published: ['已發布', 'ok'],
  ready: ['待發布', 'warn'],
  making: ['製作中', ''],
};
const size = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`);
const when = (iso: string) =>
  new Date(iso).toLocaleString('zh-TW', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
/** 下載連結：檔名用影片標題 */
const download = (f: { url: string }, name: string) => `${f.url}&download=${encodeURIComponent(name)}`;
/** 文案裡「主題：」這類給人看的備註，複製時不帶 */
const NOTE = /^(主題：)/;

// ── 影片列表 ──────────────────────────────────────────────
export function VideoGrid({ onOpen }: { onOpen: (id: string) => void }) {
  const [list, setList] = useState<EpisodeSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .episodes()
      .then(setList)
      .catch((e) => setError(msg(e)));
  }, []);
  if (error) return <p className="error">{error}</p>;
  if (!list) return <p className="muted">讀取中…</p>;
  return (
    <ul className="video-grid">
      {list.map((e) => {
        const [label, cls] = STATUS[e.status];
        return (
          <li key={e.id}>
            <button onClick={() => onOpen(e.id)}>
              <span className="vthumb">
                {e.cover ? <img src={e.cover.url} alt="" loading="lazy" /> : <Icon name="image" size={28} />}
                <span className={`badge vstatus ${cls}`}>{label}</span>
              </span>
              <strong>{e.title}</strong>
              <small>
                {e.date}
                {e.keyword && `・留言「${e.keyword}」`}
              </small>
              <span className="vplat">
                {shownPlatforms(e.format).map((p) => (
                  <span
                    key={p}
                    className={e.published[p] ? 'on' : ''}
                    title={e.published[p] ? `${PLATFORM_NAMES[p]} ${e.published[p]} 發布` : `${PLATFORM_NAMES[p]} 還沒發`}
                  >
                    {PLATFORM_NAMES[p]}
                  </span>
                ))}
              </span>
              {e.status !== 'published' && e.next && <small className="vnext">下一步：{STAGE_NAMES[e.next]}</small>}
            </button>
          </li>
        );
      })}
      {!list.length && <li className="empty-card">還沒有影片。在 Claude Code 說「/oneclick-video 題目」開始做第一支。</li>}
    </ul>
  );
}

// ── 單支影片 ──────────────────────────────────────────────
export function VideoView({ id, brand, onOpenProject }: { id: string; brand: ReactNode; onOpenProject: (project: string) => void }) {
  const [ep, setEp] = useState<EpisodeDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    return api
      .episode(id)
      .then(setEp)
      .catch((e) => setError(msg(e)));
  }, [id]);
  useEffect(() => void load(), [load]);
  const update = async (body: Parameters<typeof api.updateEpisode>[1]) => {
    try {
      setEp(await api.updateEpisode(id, body));
    } catch (e) {
      setError(msg(e));
    }
  };

  const [label, cls] = ep ? STATUS[ep.status] : ['', ''];
  return (
    <div className="app">
      <header className="topbar">
        {brand}
        <span className="vtitle">{ep?.title ?? id}</span>
        {ep && <span className={`badge ${cls}`}>{label}</span>}
        <div className="spacer" />
        {ep?.project && (
          <button onClick={() => onOpenProject(ep.project!)} title={`studio 專案 ${ep.project}`}>
            <Icon name="timeline" size={16} /> 打開剪輯專案
          </button>
        )}
        <button onClick={() => void load()} title="重新讀取（Claude 改了檔案之後）">
          <Icon name="spinner" size={16} /> 重新整理
        </button>
      </header>
      {error && <p className="error vpad">{error}</p>}
      {ep && (
        <main className="video-page">
          <section className="vcol">
            <h2>成片</h2>
            {ep.final ? (
              <video className="vmedia" src={ep.final.url} controls playsInline preload="metadata" />
            ) : (
              <div className="vmedia vempty">還沒有成片</div>
            )}
            <div className="vactions">
              {ep.final && (
                <a className="vbtn primary" href={download(ep.final, `${ep.title}-成片.mp4`)}>
                  <Icon name="export" size={16} /> 下載成片
                </a>
              )}
              {ep.clean && (
                <a className="vbtn" href={download(ep.clean, `${ep.title}-乾淨版.mp4`)} title="不含配樂：要在 IG 改用平台內建音樂時用">
                  下載乾淨版
                </a>
              )}
            </div>
            {ep.final && (
              <small className="muted">
                {size(ep.final.bytes)}・{when(ep.final.mtime)} 輸出
              </small>
            )}
          </section>

          <section className="vcol">
            <h2>
              首圖 <Approve ep={ep} stage="cover" update={update} />
            </h2>
            {ep.cover ? <img className="vmedia" src={ep.cover.url} alt="Reels 首圖" /> : <div className="vmedia vempty">還沒有首圖</div>}
            <div className="vactions">
              {ep.cover && (
                <a className="vbtn primary" href={download(ep.cover, `${ep.title}-首圖.png`)}>
                  <Icon name="export" size={16} /> 下載首圖
                </a>
              )}
              {ep.coverCheck && (
                <a
                  className="vbtn"
                  href={ep.coverCheck.url}
                  target="_blank"
                  rel="noreferrer"
                  title="紅色是 IG 動態牆（4:5）會裁掉的地方，虛線是個人頁格狀（3:4）"
                >
                  看裁切範圍
                </a>
              )}
            </div>
            <small className="muted">IG、FB：用「建立連續短片」（不是「建立貼文」），編輯封面 → 從相簿新增；TikTok：選封面 → 上傳</small>
          </section>

          <section className="vcol vcaptions">
            <h2>
              文案 <Approve ep={ep} stage="caption" update={update} />
            </h2>
            {ep.searchKeywords.length > 0 && (
              <div className="vkw">
                <span className="muted">搜尋關鍵字</span>
                {ep.searchKeywords.map((k, i) => (
                  <span key={k} className={`vchip${i === 0 ? ' main' : ''}`}>
                    {k}
                  </span>
                ))}
              </div>
            )}
            {ep.captions.length ? (
              ep.captions.map((c) => <CaptionCard key={c.name} name={c.name} text={c.text} />)
            ) : (
              <p className="muted">還沒有文案（caption.md）。</p>
            )}
          </section>

          <aside className="vside">
            <section className="vblock">
              <h2>自動發布</h2>
              <PublishPanel ep={ep} onChanged={() => void load()} />
            </section>

            <section className="vblock">
              <h2>發布到</h2>
              <ul className="vpublish">
                {shownPlatforms(ep.format).map((p) => (
                  <li key={p}>
                    <label>
                      <input
                        type="checkbox"
                        checked={!!ep.published[p]}
                        onChange={(e) =>
                          void update({
                            platform: p as PublishPlatform,
                            published: e.target.checked,
                          })
                        }
                      />
                      {PLATFORM_NAMES[p]}
                    </label>
                    <small className="muted">
                      {ep.postUrls[p] && (
                        <a className="vlink" href={ep.postUrls[p]} target="_blank" rel="noreferrer">
                          看貼文
                        </a>
                      )}
                      {ep.published[p] ?? ''}
                    </small>
                  </li>
                ))}
              </ul>
              <small className="muted">
                四個平台都勾了，這支就算發布完成。發完記得用「置頂留言」，有人留「
                {ep.keyword ?? '關鍵字'}」就用「私訊回覆」。
              </small>
            </section>

            <InsightsPanel ep={ep} />

            {ep.review && (
              <section className="vblock">
                <h2>審片</h2>
                <p className="vreview">
                  <span className={`badge ${ep.review.verdict === '通過' ? 'ok' : 'over'}`}>{ep.review.verdict ?? '—'}</span> {ep.review.average}
                </p>
                {ep.reminders.length > 0 && (
                  <ul className="vremind">
                    {ep.reminders.map((r, i) => (
                      <li key={i} className={r.startsWith('　') ? 'sub' : ''}>
                        {r.trim()}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <section className="vblock">
              <h2>進度</h2>
              <ol className="vstages">
                {STAGES.map((s) => {
                  const v = ep.stages[s] ?? 'todo';
                  const state = /^(done|skip)/.test(v) ? 'done' : v === 'doing' ? 'doing' : 'todo';
                  return (
                    <li key={s} className={state}>
                      {state === 'done' ? <Icon name="check" size={14} /> : <span className="dot" />}
                      {STAGE_NAMES[s]}
                    </li>
                  );
                })}
              </ol>
            </section>

            {(ep.feature || ep.highlights.length > 0) && (
              <section className="vblock">
                <h2>這支在講什麼</h2>
                {ep.feature && <p className="vfeature">{ep.feature}</p>}
                <ul className="vremind">
                  {ep.highlights.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              </section>
            )}
          </aside>
        </main>
      )}
    </div>
  );
}

// ── 成效（FB、IG；服務端 insights.ts）────────────────────────────
const ROWS: [string, (s: PostStats) => number | undefined, string, string?][] = [
  ['3 秒內離開', left3, '%', '越低越好：開頭留不留得住人'],
  ['平均看', (s) => s.avgWatch, ' 秒'],
  ['觀看', (s) => s.views, ''],
  ['看到的人', (s) => s.reach, ''],
  ['讚', (s) => s.likes, ''],
  ['留言', (s) => s.comments, ''],
  ['分享', (s) => s.shares, ''],
  ['收藏', (s) => s.saved, ''],
  ['帶來追蹤', (s) => s.follows, ''],
];
const STATS_NAMES = { facebook: 'FB', instagram: 'IG' } as const;

/** FB 觀看曲線：每一秒還有多少比例在看。滑過去看那一秒的數字 */
function Curve({ points }: { points: [number, number][] }) {
  const [on, setOn] = useState<number | null>(null);
  const W = 260, H = 84, L = 30, R = 6, T = 8, B = 18;
  const first = points[0]![0], last = points.at(-1)![0], top = Math.max(1, ...points.map((p) => p[1]));
  const x = (s: number) => L + ((s - first) / (last - first)) * (W - L - R), y = (v: number) => T + (1 - v / top) * (H - T - B);
  const hit = on === null ? undefined : points[on];
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect(), s = first + ((((e.clientX - box.left) / box.width) * W - L) / (W - L - R)) * (last - first);
    setOn(points.reduce((best, p, i) => (Math.abs(p[0] - s) < Math.abs(points[best]![0] - s) ? i : best), 0));
  };
  return (
    <figure className="vcurve">
      <figcaption>
        <span>FB 還在看的比例</span>
        <span>{hit ? `第 ${hit[0]} 秒 ${Math.round(hit[1] * 100)}%` : ''}</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} onPointerMove={move} onPointerLeave={() => setOn(null)} role="img" aria-label={`FB 還在看的比例：${points.filter((_, i) => i % 5 === 0).map(([s, v]) => `第 ${s} 秒 ${Math.round(v * 100)}%`).join('、')}`}>
        {[0, 0.5, 1].map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="grid" />
            <text x={L - 5} y={y(v) + 3} textAnchor="end">
              {v * 100}%
            </text>
          </g>
        ))}
        {(last > 6 ? [3, last] : [last]).map((s) => (
          <text key={s} x={x(s)} y={H - 5} textAnchor={s === last ? 'end' : 'middle'}>
            {s} 秒
          </text>
        ))}
        {first < 3 && last > 3 && <line x1={x(3)} x2={x(3)} y1={T} y2={H - B} className="mark" />}
        <polyline points={points.map(([s, v]) => `${x(s)},${y(v)}`).join(' ')} />
        {hit && <circle cx={x(hit[0])} cy={y(hit[1])} r={4} />}
      </svg>
    </figure>
  );
}

/** 發過的片才出現；數據超過 6 小時，打開這頁就自動更新 */
function InsightsPanel({ ep }: { ep: EpisodeDetail }) {
  const [v, setV] = useState<InsightsView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      setV(await api.refreshInsights(ep.id));
      setError(null);
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  }, [ep.id]);
  useEffect(() => {
    api.insights(ep.id).then(
      (x) => {
        setV(x);
        if (x.stale) void refresh();
      },
      (e) => setError(msg(e)),
    );
  }, [ep.id, ep.published.facebook, ep.published.instagram, refresh]);

  const shown = (['facebook', 'instagram'] as const).filter((p) => v?.platforms[p]);
  if (!shown.length && !error) return null;
  const stats = shown.flatMap((p) => (v!.platforms[p]!.latest ? [{ p, s: v!.platforms[p]!.latest! }] : []));
  const curve = v?.platforms.facebook?.latest?.curve, drop = biggestDrop(curve);
  const at = stats.map(({ s }) => s.at).sort().at(-1);
  return (
    <section className="vblock">
      <h2>
        成效
        <button className="vapprove" onClick={() => void refresh()} disabled={busy}>
          {busy ? '更新中…' : '更新'}
        </button>
      </h2>
      <div className="vauto">
        {stats.length > 0 && (
          <table className="vstats">
            <thead>
              <tr>
                <th />
                {stats.map(({ p }) => (
                  <th key={p}>
                    {v!.platforms[p]!.url ? (
                      <a className="vlink" href={v!.platforms[p]!.url} target="_blank" rel="noreferrer" title="看是不是這篇貼文">
                        {STATS_NAMES[p]}
                      </a>
                    ) : (
                      STATS_NAMES[p]
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROWS.filter(([, get]) => stats.some(({ s }) => get(s) !== undefined)).map(([name, get, unit, tip]) => (
                <tr key={name} title={tip}>
                  <th>{name}</th>
                  {stats.map(({ p, s }) => {
                    const n = get(s);
                    return <td key={p}>{n === undefined ? '—' : `${n.toLocaleString('zh-TW')}${unit}`}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {curve && <Curve points={curve} />}
        {drop && (
          <small className="muted">
            FB 最多人離開：第 {drop.from}–{drop.to} 秒（少 {drop.lost}%）
          </small>
        )}
        {!stats.length && busy && <p className="muted">跟 Meta 要數據中…</p>}
        {(error ? [error] : (v?.problems ?? [])).map((p) => (
          <small key={p} className="vauto-warn">
            {p}
          </small>
        ))}
        {at && <small className="muted">{when(at)} 更新。觀看不到幾百次時，比例只能當參考。</small>}
      </div>
    </section>
  );
}

// ── 自動發布（FB、IG、Threads 直接發；TikTok 送到草稿匣）──────────────
const AUTO: AutoPlatform[] = ['facebook', 'instagram', 'threads', 'tiktok', 'youtube'];
const META: AutoPlatform[] = ['facebook', 'instagram', 'threads'];
const META_LABEL: Record<AutoPlatform, string> = {
  facebook: 'FB',
  instagram: 'IG',
  threads: 'Threads',
  tiktok: 'TikTok（草稿）',
  youtube: 'YouTube（私人）',
};

/** 編輯台的發布按鈕：使用者按了、確認了才發（服務端 publish-jobs.ts；Claude 不自己發文） */
function PublishPanel({ ep, onChanged }: { ep: EpisodeDetail; onChanged: () => void }) {
  const [pv, setPv] = useState<PublishPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<Partial<Record<AutoPlatform, boolean>>>({});
  const [draft, setDraft] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const p = await api.publishPreview(ep.id);
      setPv(p);
      setError(null);
      return p;
    } catch (e) {
      setError(msg(e));
      return null;
    }
  }, [ep.id]);
  // 核准文案、首圖之後重新檢查
  useEffect(() => void load(), [load, ep.stages.caption, ep.stages.cover]);
  const available = pv?.platforms.join(',') ?? '';
  useEffect(
    () =>
      setPick(
        Object.fromEntries(
          available
            .split(',')
            .filter(Boolean)
            .map((p) => [p, true]),
        ),
      ),
    [available],
  );
  const running = pv?.job?.status === 'running';
  // 發布中：每 2 秒看一次進度；跑完重新讀這支片（發布到、貼文網址）
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      void load().then((p) => {
        if (p && p.job?.status !== 'running') onChanged();
      });
    }, 2000);
    return () => clearInterval(t);
  }, [running, load, onChanged]);

  if (error) return <p className="error">{error}</p>;
  if (!pv) return <p className="muted">讀取中…</p>;
  const chosen = (draft ? ['facebook' as const] : AUTO.filter((p) => pick[p] && pv.platforms.includes(p))) as AutoPlatform[];
  const names = chosen.map((p) => META_LABEL[p]).join('、');
  const start = async () => {
    const direct = chosen.filter((p) => p !== 'tiktok' && p !== 'youtube');
    const what = draft
      ? '把 FB 存成草稿（不公開，用來測試）'
      : [direct.length && `公開發到 ${direct.map((p) => META_LABEL[p]).join('、')}`, chosen.includes('tiktok') && '把影片送到 TikTok 草稿匣', chosen.includes('youtube') && '把影片上傳到 YouTube（存成私人影片）'].filter(Boolean).join('，並');
    const notes = [
      !draft && direct.length && '發出去就是公開的貼文。文案、首圖用影片頁上核准的版本；發完會留「置頂留言」當第一則留言，置頂要自己到各平台 App 按。',
      chosen.includes('tiktok') && 'TikTok 不會直接公開：手機會收到通知，在 TikTok App 裡貼文案、選封面、按發布。',
      chosen.includes('youtube') && 'YouTube 會帶 caption.md 的標題、說明、標籤和縮圖，存成私人影片（API 審核通過前一律這樣）；到 YouTube 工作室改成公開。',
    ].filter(Boolean);
    if (!window.confirm(`確定要${what}？\n\n${notes.join('\n')}`)) return;
    setBusy(true);
    try {
      setPv(await api.startPublish(ep.id, { platforms: chosen, draft }));
      setError(null);
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };
  const job = pv.job;
  const metaDone = META.filter((p) => ep.published[p]);
  return (
    <div className="vauto">
      {running && job && (
        <>
          <p className="vauto-head">
            <Icon name="spinner" size={14} /> 發布中：
            {job.platforms.map((p) => META_LABEL[p]).join('、')}
            {job.draft && '（FB 草稿）'}
          </p>
          <ul className="vauto-steps">
            {job.platforms.map((p) => (
              <li key={p}>
                <strong>{META_LABEL[p]}</strong> {pv.state[p]?.step ?? '排隊中'}
              </li>
            ))}
          </ul>
          <small className="muted">發布在服務裡跑，關掉這頁也會繼續。</small>
        </>
      )}
      {!running && job && (
        <ul className="vauto-steps">
          {job.platforms.map((p) => {
            const s = pv.state[p];
            return (
              <li key={p} className={s?.status === 'error' ? 'err' : 'ok'}>
                <strong>{META_LABEL[p]}</strong>{' '}
                {s?.status === 'done'
                  ? '已發布'
                  : s?.status === 'draft'
                    ? '草稿存好了（到 Meta Business Suite 看）'
                    : s?.status === 'inbox'
                      ? '已送到 TikTok 收件匣：打開 App 的通知，貼左邊「TikTok」那段文案、選封面、按發布，發完在「發布到」勾 TikTok'
                      : s?.status === 'private'
                        ? '已上傳成私人影片：到 YouTube 工作室改成公開，再在「發布到」勾 YouTube'
                        : `失敗：${s?.error ?? job.error ?? '不明原因'}`}
                {s?.url && (
                  <>
                    {' '}
                    <a className="vlink" href={s.url} target="_blank" rel="noreferrer">
                      看貼文
                    </a>
                  </>
                )}
                {s?.comment && s.comment !== 'done' && <small className="vauto-err">{s.comment}</small>}
                {s?.warnings?.map((w) => (
                  <small key={w} className="vauto-warn">
                    {w}
                  </small>
                ))}
              </li>
            );
          })}
          {job.platforms.some((p) => p !== 'tiktok' && pv.state[p]?.status === 'done') && <li className="muted">記得到各平台 App 把第一則留言置頂。</li>}
        </ul>
      )}
      {!running && pv.platforms.length > 0 && (
        <>
          <div className="vauto-pick">
            {pv.platforms.map((p) => (
              <label key={p}>
                <input
                  type="checkbox"
                  checked={draft ? p === 'facebook' : !!pick[p]}
                  disabled={draft}
                  onChange={(e) => setPick({ ...pick, [p]: e.target.checked })}
                />
                {META_LABEL[p]}
                {pv.state[p]?.status === 'error' && <small className="vauto-err">上次失敗，可重試</small>}
              </label>
            ))}
          </div>
          {!pv.tiktokConnected && !ep.published.tiktok && !isTutorial(ep.format) && <small className="muted">TikTok 還沒連結（docs/SETUP.md 第 6.6 節），先手動發。</small>}
          {!pv.youtubeConnected && !ep.published.youtube && <small className="muted">YouTube 還沒連結（docs/SETUP.md 第 6.7 節），先手動上傳。</small>}
          {pv.platforms.includes('facebook') && (
            <label className="vauto-draft">
              <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} />
              只把 FB 存成草稿（不公開，測試用）
            </label>
          )}
          {pv.texts?.youtubeTitle && pv.platforms.includes('youtube') && <small className="muted">YouTube 標題：{pv.texts.youtubeTitle}</small>}
          {pv.texts && pv.platforms.some((p) => p !== 'youtube') && (
            <small className="muted">
              FB、IG 文案 {pv.texts.reelsChars} 字・Threads 約 {pv.texts.threadsChars} 字{pv.texts.topic && `（主題：${pv.texts.topic}）`}・第一則留言：
              {pv.texts.comment ? '有' : '沒有'}
            </small>
          )}
          {pv.problems.length > 0 && (
            <ul className="vauto-problems">
              {pv.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {pv.warnings.map((w) => (
            <small key={w} className="vauto-warn">
              {w}
            </small>
          ))}
          <button className="vbtn primary vauto-go" disabled={busy || pv.problems.length > 0 || !chosen.length} onClick={() => void start()}>
            <Icon name="export" size={16} /> {draft ? 'FB 存成草稿' : `發布到 ${names || '…'}`}
          </button>
        </>
      )}
      {!running && !pv.platforms.length && metaDone.length === META.length && <small className="muted">FB、IG、Threads 都發過了。</small>}
      {!running && !pv.platforms.length && metaDone.length < META.length && pv.problems.length > 0 && (
        <ul className="vauto-problems">
          {pv.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Approve({
  ep,
  stage,
  update,
}: {
  ep: EpisodeDetail;
  stage: 'caption' | 'cover';
  update: (b: Parameters<typeof api.updateEpisode>[1]) => Promise<void>;
}) {
  const done = ep.stages[stage] === 'done';
  return (
    <button
      className={`vapprove${done ? ' on' : ''}`}
      onClick={() => void update({ stage, value: done ? 'doing' : 'done' })}
      title={done ? '已核准（再按一下取消）' : '看過沒問題就按核准'}
    >
      {done ? (
        <>
          <Icon name="check" size={14} /> 已核准
        </>
      ) : (
        '核准'
      )}
    </button>
  );
}

function CaptionCard({ name, text }: { name: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const lines = text.split('\n');
  const copyText = lines
    .filter((l) => !NOTE.test(l.trim()))
    .join('\n')
    .trim();
  const notes = lines.filter((l) => NOTE.test(l.trim()));
  const copy = async () => {
    await navigator.clipboard.writeText(copyText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="vcard">
      <div className="vcard-head">
        <strong>{name}</strong>
        <small className="muted">{copyText.length} 字</small>
        <button className={`vcopy${copied ? ' on' : ''}`} onClick={() => void copy()}>
          {copied ? (
            <>
              <Icon name="check" size={14} /> 已複製
            </>
          ) : (
            '複製'
          )}
        </button>
      </div>
      <pre className="vtext">{copyText}</pre>
      {notes.map((n) => (
        <small key={n} className="vnote">
          {n.trim()}（發文時在 App 裡選，不用貼）
        </small>
      ))}
    </div>
  );
}
