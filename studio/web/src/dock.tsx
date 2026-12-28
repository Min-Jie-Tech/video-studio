// 右側面板的各個分頁：素材、字幕、特效、畫面、風格、紀錄，以及上方的「輸出」「工作」選單內容。
import { Thumbnail } from '@remotion/player';
import { FontPanel } from './fonts.tsx';
import { useEffect, useMemo, useState } from 'react';
import { ANIM_IN, ANIM_NAMES } from '../../src/model/anim.ts';
import { BEAT_KIND_NAMES, BEAT_KINDS } from '../../src/model/beats.ts';
import { ACT_IDS, ACTS, type CaptionAct, isWordFx, TONE_IDS, TONES } from '../../src/model/capfx.ts';
import { captionSettings, type FxTrack } from '../../src/model/captions.ts';
import { effectSettings } from '../../src/model/effects.ts';
import type { Emphasis, TextStyleSpec } from '../../src/model/textstyle.ts';
import type { Project } from '../../src/model/types.ts';
import type { ShortProps } from '../../src/remotion/props.ts';
import { Short } from '../../src/remotion/Short.tsx';
import { api, type BrandKitInfo, type EndingInfo, type JobView, type LibraryAsset, type LogEntry, type PackInfo, type RecipeInfo } from './api.ts';
import { EmphasisPicker, StylePicker, useTextStyles } from './textstyle.tsx';
import { Icon } from './ui.tsx';

export const fmt = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
};
const AUTHOR: Record<string, string> = { you: '你', claude: 'Claude', system: '系統' };

// ── 共用小元件 ──────────────────────────────────────────────
/** 拖曳時即時顯示數值，放開才送出（避免每動一下就存一個版本） */
export function Slider({
  label,
  value,
  min,
  max,
  step = 0.01,
  format = (v) => v.toFixed(2),
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format?: (v: number) => string;
  onCommit: (v: number) => void;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => v !== value && onCommit(v);
  return (
    <label className="field slider">
      <span className="field-row">
        <span>{label}</span>
        <output>{format(v)}</output>
      </span>
      <input type="range" min={min} max={max} step={step} value={v} onChange={(e) => setV(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} />
    </label>
  );
}

/** 開關：一行說明＋右邊的切換鈕 */
export function Switch({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="switch-row">
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <input type="checkbox" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

export function Section({ title, extra, children }: { title: string; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="panel">
      <h3>
        <span>{title}</span>
        {extra}
      </h3>
      {children}
    </section>
  );
}

// ── 素材 ────────────────────────────────────────────────────
export function MediaPanel({
  project,
  onAdd,
  onTranscribe,
  onPreview,
}: {
  project: Project;
  onAdd: () => void;
  onTranscribe: (media: string) => void;
  /** 點縮圖：預覽這支素材 */
  onPreview: (media: string) => void;
}) {
  const media = Object.values(project.media);
  const ori = (w: number, h: number) => (w > h ? '橫式' : w < h ? '直式' : '方形');
  return (
    <Section
      title="專案素材"
      extra={
        <button className="small" onClick={onAdd}>
          <Icon name="plus" size={14} /> 加入影片
        </button>
      }
    >
      {!media.length && <p className="muted">從這台電腦選影片加入；原檔不會被複製或修改。</p>}
      <ul className="media">
        {media.map((m) => (
          <li key={m.id}>
            <button
              className="media-thumb"
              style={{ aspectRatio: `${m.width || 9} / ${m.height || 16}` }}
              onClick={() => m.status === 'ready' && onPreview(m.id)}
              title={m.status === 'ready' ? '在預覽畫面看這支素材' : undefined}
              disabled={m.status !== 'ready'}
            >
              {m.status === 'ready' ? <img src={api.mediaThumb(project.id, m.id)} alt="" loading="lazy" /> : <Icon name="film" size={20} />}
              <span className="media-dur">{fmt(m.durationFrames / project.fps)}</span>
            </button>
            <div className="media-info">
            <div className="media-name">
              <strong title={m.name}>{m.name}</strong>
            </div>
            <small>
              {ori(m.width, m.height)} {m.width}×{m.height}
              {m.width > m.height && project.settings.fit === 'fill' && '（會裁成直式）'}
            </small>
            <div className="media-status">
              {m.status === 'importing' && <span className="badge warn">匯入中</span>}
              {m.status === 'error' && (
                <span className="badge over" title={m.error}>
                  匯入失敗
                </span>
              )}
              {m.status === 'ready' && m.transcript === 'ready' && <span className="badge ok">已轉錄</span>}
              {m.transcript === 'running' && <span className="badge warn">轉錄中…</span>}
              {m.tracked === 'ready' && <span className="badge ok">已追蹤主體</span>}
              {m.tracked === 'running' && <span className="badge warn">追蹤中…</span>}
              {m.status === 'ready' && (m.transcript === 'none' || m.transcript === 'error') && (
                <button className="small primary" onClick={() => onTranscribe(m.id)}>
                  {m.transcript === 'error' ? '重新轉錄' : '轉成逐字稿'}
                </button>
              )}
            </div>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

// ── 字幕 ────────────────────────────────────────────────────
export const CAPTION_STYLES = [
  ['smart', '隨內容變化', '講到什麼就怎麼演：重點、數字、警告、條列、冒泡…'],
  ['bold', '大字幕', '整句一次彈出、字大好讀，口播最常用'],
  ['word_pop', '逐字彈跳', '講到哪個字，哪個字跳出來'],
  ['karaoke', '卡拉 OK', '整句顯示，正在講的字變色放大'],
  ['static', '靜態', '整句顯示，不加動畫'],
  ['off', '關閉', '不顯示自動字幕'],
] as const;
export type CaptionStyle = (typeof CAPTION_STYLES)[number][0];

/** 每個字現在是什麼演法（平講不列）：編輯台顯示用 */
export function actsOf(fx: FxTrack | undefined): Map<string, CaptionAct> {
  const all = [...(fx?.pages ?? []).flatMap((p) => p.rows.flat()), ...(fx?.behind ?? []).map((b) => b.token)];
  const map = new Map<string, CaptionAct>(all.filter((t) => t.act !== 'calm').map((t) => [t.id, t.act]));
  for (const c of fx?.chips ?? []) map.set(c.id, 'step');
  return map;
}

/** 字不能重疊：把每樣字真的畫出來比對 */
function OverlapCheck({ onCheck, onSeek }: { onCheck: () => Promise<{ frames: number; overlaps: { at: number; message: string }[] }>; onSeek: (frame: number) => void }) {
  const [state, setState] = useState<{ busy?: boolean; error?: string; result?: Awaited<ReturnType<typeof onCheck>> }>({});
  const run = async () => {
    setState({ busy: true });
    try {
      setState({ result: await onCheck() });
    } catch (e) {
      setState({ error: e instanceof Error ? e.message : String(e) });
    }
  };
  const { busy, error, result } = state;
  return (
    <Section title="字有沒有重疊">
      <button disabled={busy} onClick={() => void run()}>
        {busy ? '檢查中，約 10–30 秒…' : '檢查整支片'}
      </button>
      {error && <p className="muted">沒有檢查成功：{error}</p>}
      {result && !result.overlaps.length && <p className="muted">沒有重疊（比對 {result.frames} 格）。改了字以後要再檢查一次。</p>}
      {result && result.overlaps.length > 0 && (
        <ul className="overlap-list">
          {result.overlaps.map((o) => (
            <li key={o.message}>
              <button onClick={() => onSeek(o.at)}>{o.message}</button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function CaptionPanel({
  project,
  pages,
  styleSpec,
  emphasisDefault,
  fx,
  sample,
  selected,
  hasSelection,
  onStyle,
  onCaption,
  onEdit,
  onAct,
  onCheck,
  onSeek,
}: {
  project: Project;
  pages: number;
  /** 目前字幕的花字樣式（解析後） */
  styleSpec?: TextStyleSpec;
  /** 沒指定時的強調方式（style.yaml） */
  emphasisDefault: Emphasis;
  /** 隨內容變化時畫面上的資料 */
  fx?: FxTrack;
  /** 預覽字型時寫的那一句 */
  sample: string;
  /** 逐字稿選取的字 */
  selected: string[];
  hasSelection: boolean;
  onStyle: (v: CaptionStyle) => void;
  /** 大小、底框 */
  onCaption: (patch: Record<string, unknown>) => void;
  onEdit: (kind: 'highlight' | 'text' | 'break' | 'hidden') => void;
  /** 選取的字怎麼演；null＝還原成自動 */
  onAct: (act: CaptionAct | null) => void;
  onCheck: () => Promise<{ frames: number; overlaps: { at: number; message: string }[] }>;
  onSeek: (frame: number) => void;
}) {
  const cs = captionSettings(project);
  const smart = cs.enabled && cs.style === 'smart';
  const shown = actsOf(fx);
  const act = selected.map((id) => shown.get(id)).find(Boolean) ?? (selected.length ? 'calm' : undefined);
  const byHand = selected.some((id) => cs.edits[id]?.act);
  const current = cs.enabled ? cs.style : 'off';
  const actButton = (a: CaptionAct) => (
    <button key={a} className={act === a ? 'on' : ''} disabled={!hasSelection} title={ACTS[a].hint} onClick={() => onAct(a)}>
      {ACTS[a].name}
    </button>
  );
  return (
    <>
      <Section title="字幕樣式" extra={<small className="muted">{cs.enabled ? `${pages} 頁` : '已關閉'}</small>}>
        <div className="choice-list">
          {CAPTION_STYLES.map(([v, label, desc]) => (
            <button key={v} className={`choice${current === v ? ' on' : ''}`} onClick={() => onStyle(v)}>
              <strong>{label}</strong>
              <small>{desc}</small>
            </button>
          ))}
        </div>
        {cs.enabled && (
          <>
            <Slider label="字幕大小" value={cs.scale ?? 1} min={0.6} max={2} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onCommit={(v) => onCaption({ scale: v })} />
            {smart && (
              <>
                <label className="field">
                  產業調性
                  <select value={cs.tone ?? ''} onChange={(e) => onCaption({ tone: e.target.value || null })}>
                    <option value="">自動{fx ? `（${TONES[fx.tone].name}）` : ''}</option>
                    {TONE_IDS.map((t) => (
                      <option key={t} value={t}>
                        {TONES[t].name}：{TONES[t].hint}
                      </option>
                    ))}
                  </select>
                </label>
                <button title="清掉 Claude 指定的，改用規則判斷；你自己指定的不會動" onClick={() => onCaption({ auto: true })}>
                  重新自動判斷
                </button>
                {fx && fx.issues.length > 0 && (
                  <details className="muted fx-tips">
                    <summary>節奏建議 {fx.issues.length} 則（給 Claude 參考，不改也可以）</summary>
                    <ul>
                      {fx.issues.map((i) => (
                        <li key={i}>{i}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </>
            )}
            {!smart && <Switch label="底框" hint="加半透明黑底，背景很花、字看不清楚時用" checked={Boolean(cs.box)} onChange={(v) => onCaption({ box: v })} />}
            {cs.style !== 'word_pop' && !smart && (
              <label className="field">
                每頁進場
                <select value={cs.anim ?? ''} onChange={(e) => onCaption({ anim: e.target.value || null })}>
                  <option value="">{cs.style === 'bold' ? '預設（彈出）' : '預設（直接出現）'}</option>
                  {ANIM_IN.filter((k) => k !== 'none').map((k) => (
                    <option key={k} value={k}>
                      {ANIM_NAMES[k].replace('淡入／淡出', '淡入')}
                    </option>
                  ))}
                  <option value="none">直接出現</option>
                </select>
              </label>
            )}
          </>
        )}
      </Section>
      <Section title="字型">
        <FontPanel id={project.id} version={project.version} sample={sample} />
      </Section>
      {cs.enabled && !smart && (
        <Section title="花字">
          <StylePicker project={project.id} value={cs.textStyle} sample="花【字】" onChange={(v) => onCaption({ textStyle: v })} />
          <div className="field-row muted">強調字（按 H 設定）怎麼強調</div>
          <EmphasisPicker value={cs.emphasis ?? emphasisDefault} spec={styleSpec} onChange={(v) => onCaption({ emphasis: v })} />
        </Section>
      )}
      {smart && (
        <Section title="選取的字怎麼演" extra={act && <small className="muted">{`${ACTS[act].name}${byHand ? '' : '（自動）'}`}</small>}>
          <div className="chips acts">
            <button disabled={!hasSelection || !byHand} title="拿掉指定的，讓系統自己判斷" onClick={() => onAct(null)}>
              自動
            </button>
            {ACT_IDS.filter((a) => !isWordFx(a)).map(actButton)}
          </div>
          <div className="field-row muted">字的特效（一支片最多 3 次）</div>
          <div className="chips acts">{ACT_IDS.filter(isWordFx).map(actButton)}</div>
          {!hasSelection && <p className="muted">先在逐字稿點字（按住 Shift 可選一段），再選要怎麼演。</p>}
        </Section>
      )}
      <Section title="修改選取的字">
        <div className="btn-grid">
          <button disabled={!hasSelection} onClick={() => onEdit('highlight')}>
            <Icon name="highlight" size={16} /> {smart ? '重點詞' : '強調色'} <kbd>H</kbd>
          </button>
          <button disabled={!hasSelection} onClick={() => onEdit('text')}>
            <Icon name="edit" size={16} /> 改字 <kbd>E</kbd>
          </button>
          <button disabled={!hasSelection} onClick={() => onEdit('break')}>
            <Icon name="wrap" size={16} /> 從這裡換頁 <kbd>B</kbd>
          </button>
          <button disabled={!hasSelection} onClick={() => onEdit('hidden')}>
            <Icon name="hide" size={16} /> 不顯示
          </button>
        </div>
        <p className="muted">{hasSelection ? '只改字幕，不影響剪輯。' : '先在逐字稿點字（按住 Shift 可選一段）。'}</p>
      </Section>
      <OverlapCheck onCheck={onCheck} onSeek={onSeek} />
    </>
  );
}

// ── 特效 ────────────────────────────────────────────────────
export function EffectsPanel({
  project,
  pops,
  zoomed,
  hasSelection,
  onJumpZoom,
  onAddPop,
  onRemovePop,
  onPopStyle,
  onPopFx,
  bgm,
  beats,
  onBeats,
  onAddBeatEffect,
  focus,
  onRemoveFocus,
  onSeek,
}: {
  project: Project;
  pops: ShortProps['pops'];
  /** 區域放大 */
  focus: NonNullable<ShortProps['focus']>;
  onRemoveFocus: (id: string) => void;
  zoomed: number;
  hasSelection: boolean;
  onJumpZoom: (on: boolean) => void;
  onAddPop: () => void;
  onRemovePop: (id: string) => void;
  /** 換爆字的花字樣式（null＝預設） */
  onPopStyle: (id: string, style: string | null) => void;
  onPopFx: (id: string, fx: string | null) => void;
  /** 卡點：背景音樂項目（第一個用來對齊結尾） */
  bgm: { id: string; label: string }[];
  beats: NonNullable<ShortProps['beats']>;
  /** 卡點操作（beats） */
  onBeats: (args: Record<string, unknown>) => void;
  /** 新增卡點特效：範圍用逐字稿選取的字（沒選就整支片） */
  onAddBeatEffect: (kind: string, every: number) => void;
  onSeek: (frame: number) => void;
}) {
  const es = effectSettings(project);
  const styles = useTextStyles(project.id);
  const lost = es.pops.length - pops.length;
  return (
    <>
      <Section
        title="爆字"
        extra={
          <button className="small" disabled={!hasSelection} onClick={onAddPop} title="把逐字稿選取的字設成爆字（P）">
            <Icon name="plus" size={14} /> 選取的字
          </button>
        }
      >
        {!pops.length && <p className="muted">講到關鍵字時畫面中上方彈出大字、同時推近鏡頭。在逐字稿選字後按 P。</p>}
        <ul className="pops">
          {pops.map((pop) => (
            <li key={pop.id}>
              <button className="link" onClick={() => onSeek(pop.start)}>
                <span className="pop-tag">{pop.id}</span> {pop.text} <small className="muted">{fmt(pop.start / project.fps)}</small>
              </button>
              <select
                className="pop-style"
                title="花字樣式"
                value={es.pops.find((x) => x.id === pop.id)?.style ?? ''}
                onChange={(e) => onPopStyle(pop.id, e.target.value || null)}
              >
                <option value="">預設樣式</option>
                {Object.entries(styles ?? {}).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.name}
                  </option>
                ))}
              </select>
              <select className="pop-style" title="字的特效" value={pop.fx ?? ''} onChange={(e) => onPopFx(pop.id, e.target.value || null)}>
                <option value="">沒有特效</option>
                {ACT_IDS.filter(isWordFx).map((a) => (
                  <option key={a} value={a} title={ACTS[a].hint}>
                    {ACTS[a].name}
                  </option>
                ))}
              </select>
              <button className="icon-btn" title="移除" aria-label="移除" onClick={() => onRemovePop(pop.id)}>
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
        </ul>
        {lost > 0 && <p className="muted">有 {lost} 個爆字的字已被剪掉，不會出現。</p>}
      </Section>
      <BeatSection
        fps={project.fps}
        effects={es.beats ?? []}
        bgm={bgm}
        beats={beats}
        hasSelection={hasSelection}
        onBeats={onBeats}
        onAdd={onAddBeatEffect}
        onSeek={onSeek}
      />
      <Section title="區域放大">
        {!focus.length && <p className="muted">螢幕錄影講到某個按鈕、選單時，畫面平滑推近過去再拉回。在逐字稿選字，按工具列「放大」，再到預覽畫面框出要放大的地方。</p>}
        <ul className="pops">
          {focus.map((f) => (
            <li key={f.id}>
              <button className="link" onClick={() => onSeek(f.start + f.ease)}>
                <span className="focus-tag">{f.id}</span> {f.zoom}× <small className="muted">{fmt(f.start / project.fps)}–{fmt(f.end / project.fps)}</small>
              </button>
              <button className="icon-btn" title="移除" aria-label="移除" onClick={() => onRemoveFocus(f.id)}>
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="鏡頭">
        <Switch label="跳剪交替推近" hint={`同一段素材被剪開的地方前後交替縮放，藏住跳接（目前 ${zoomed} 段推近）`} checked={es.jumpZoom} onChange={onJumpZoom} />
      </Section>
    </>
  );
}

/** 卡點：背景音樂的節拍、跟著拍子的特效、對齊拍點 */
function BeatSection({
  fps,
  effects,
  bgm,
  beats,
  hasSelection,
  onBeats,
  onAdd,
  onSeek,
}: {
  fps: number;
  effects: NonNullable<ReturnType<typeof effectSettings>['beats']>;
  bgm: { id: string; label: string }[];
  beats: NonNullable<ShortProps['beats']>;
  hasSelection: boolean;
  onBeats: (args: Record<string, unknown>) => void;
  onAdd: (kind: string, every: number) => void;
  onSeek: (frame: number) => void;
}) {
  const [kind, setKind] = useState('pulse');
  const [every, setEvery] = useState(4);
  const bpm = beats.length > 4 ? Math.round((60 * fps * (beats.length - 1)) / (beats.at(-1)!.frame - beats[0]!.frame)) : 0;
  const EVERY: Record<number, string> = { 1: '每拍', 2: '每兩拍', 4: '每小節' };
  return (
    <Section title="卡點" extra={bpm ? <small className="muted">{bpm} BPM・{beats.length} 拍</small> : undefined}>
      {!bgm.length ? (
        <p className="muted">在背景音樂軌放音樂後會自動分析節拍：時間軸上方出現綠色拍點，拖曳項目會吸附到拍子上。</p>
      ) : !beats.length ? (
        <p className="muted">正在分析背景音樂的節拍…</p>
      ) : (
        <>
          <div className="beat-add">
            <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="卡點特效">
              {BEAT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {BEAT_KIND_NAMES[k]}
                </option>
              ))}
            </select>
            <select value={every} onChange={(e) => setEvery(Number(e.target.value))} aria-label="頻率">
              {[1, 2, 4].map((n) => (
                <option key={n} value={n}>
                  {EVERY[n]}
                </option>
              ))}
            </select>
            <button className="small" onClick={() => onAdd(kind, every)} title={hasSelection ? '套用在逐字稿選取的那段' : '套用在整支片'}>
              <Icon name="plus" size={14} /> {hasSelection ? '選取的段落' : '整支片'}
            </button>
          </div>
          {effects.length > 0 && (
            <ul className="pops">
              {effects.map((e) => (
                <li key={e.id}>
                  <span className="link">
                    <span className="beat-tag">{e.id}</span> {BEAT_KIND_NAMES[e.kind]}・{EVERY[e.every]}
                    <small className="muted">{e.from ? ` ${e.from}–${e.to}` : ' 整支片'}</small>
                  </span>
                  <button className="icon-btn" title="移除" aria-label="移除" onClick={() => onBeats({ removeEffects: [e.id] })}>
                    <Icon name="close" size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="btn-grid">
            <button onClick={() => onBeats({ align: {} })} title="字卡、貼圖、音效（以打點為準）、爆字移到最近的拍點（300 毫秒內）">
              全部對齊拍點
            </button>
            <button onClick={() => onBeats({ bgmEnd: { item: bgm[0]!.id, mode: 'downbeat' } })} title="微調音樂從哪裡開始，讓影片最後一格落在重拍上">
              結尾落在重拍
            </button>
            <button onClick={() => onBeats({ bgmEnd: { item: bgm[0]!.id, mode: 'song_end' } })} title="從音樂中間開始放，讓音樂本身的結尾剛好在影片結尾">
              音樂結尾對齊
            </button>
            <button onClick={() => onSeek(beats.find((b) => b.pos === 0)?.frame ?? 0)}>跳到第一個重拍</button>
          </div>
        </>
      )}
    </Section>
  );
}

// ── 畫面與調色 ──────────────────────────────────────────────
export function LookPanel({
  project,
  onGrade,
  onEffect,
  onSettings,
}: {
  project: Project;
  onGrade: (grade: Record<string, unknown> | null) => void;
  /** 顆粒、暗角 */
  onEffect: (patch: Record<string, unknown>) => void;
  /** 專案設定（轉直式、字幕避開人臉） */
  onSettings: (patch: Record<string, unknown>) => void;
}) {
  const g = project.grade ?? {};
  const es = effectSettings(project);
  const [luts, setLuts] = useState<LibraryAsset[]>([]);
  useEffect(() => {
    api.library('', 'lut').then(setLuts).catch(() => undefined);
  }, []);
  const lay = project.settings.layout;
  const kit = useBrandKit(project.id);
  // 有品牌時，新開的框式版型預設用品牌色背景
  const setLayout = (patch: Record<string, unknown> | null) => onSettings({ layout: patch && !lay && kit && patch.background === undefined ? { ...patch, background: 'brand' } : patch });
  return (
    <>
      <Section title="版型">
        <div className="seg full layout-seg">
          <button className={!lay ? 'on' : ''} onClick={() => lay && setLayout(null)}>
            全螢幕
          </button>
          <button className={lay ? 'on' : ''} onClick={() => !lay && setLayout({})}>
            框式（上標題、下字幕）
          </button>
        </div>
        {!lay ? (
          <p className="muted">畫面填滿整個螢幕。橫式素材、螢幕錄影、Podcast 建議用框式。</p>
        ) : (
          <>
            <div className="field-row muted">框裡的比例（從畫面中間裁）</div>
            <div className="chips">
              {(
                [
                  ['source', '原始'],
                  ['16:9', '16:9'],
                  ['4:3', '4:3'],
                  ['1:1', '1:1'],
                  ['4:5', '4:5'],
                ] as const
              ).map(([v, l]) => (
                <button key={v} className={lay.aspect === v ? 'on' : ''} onClick={() => setLayout({ aspect: v })}>
                  {l}
                </button>
              ))}
            </div>
            <Slider label="框寬" value={lay.width} min={0.6} max={1} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onCommit={(v) => setLayout({ width: v })} />
            <Slider label="上下位置" value={lay.y} min={0.25} max={0.65} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onCommit={(v) => setLayout({ y: v })} />
            <Slider label="圓角" value={lay.radius ?? 0} min={0} max={60} step={2} format={(v) => `${v}px`} onCommit={(v) => setLayout({ radius: v })} />
            <label className="field">
              背景
              <div className="row">
                <select value={['blur', 'black', 'white', 'brand'].includes(lay.background) ? lay.background : 'color'} onChange={(e) => setLayout({ background: e.target.value === 'color' ? '#1E2A44' : e.target.value })}>
                  {kit && <option value="brand">品牌色（{kit.name}）</option>}
                  <option value="blur">畫面模糊放大</option>
                  <option value="black">黑色</option>
                  <option value="white">白色</option>
                  <option value="color">自訂顏色</option>
                </select>
                {lay.background.startsWith('#') && (
                  <input type="color" className="color-input" value={lay.background} onChange={(e) => setLayout({ background: e.target.value })} />
                )}
                {lay.background === 'brand' && kit && <span className="brand-chip" style={{ background: kit.frameBackground }} title={kit.frameBackground} />}
              </div>
            </label>
            <p className="muted">字幕會自動放到框下方、標題字卡放到框上方、爆字在框中央；推近、轉場、全螢幕疊層只在框裡。</p>
          </>
        )}
      </Section>
      <Section title="畫面">
        <label className="field">
          橫式素材轉直式
          <select value={project.settings.reframe ?? 'center'} onChange={(e) => onSettings({ reframe: e.target.value })}>
            <option value="center">置中裁切</option>
            <option value="track">跟著人臉／主體移動</option>
          </select>
        </label>
        <Switch label="字幕避開人臉" hint="字幕會壓到臉時自動換高度" checked={project.settings.avoidFaces !== false} onChange={(v) => onSettings({ avoidFaces: v })} />
        {Object.values(project.media).some((m) => m.channels && !m.channels.stereo) && (
          <Switch label="左右聲道自動置中" hint="有素材的聲音偏一邊：輸出時把大聲的那一邊放到左右兩邊（這裡播放的還是原本的聲音）" checked={project.settings.balanceVoice !== false} onChange={(v) => onSettings({ balanceVoice: v })} />
        )}
      </Section>
      <Section
        title="調色"
        extra={
          project.grade && (
            <button className="small" onClick={() => onGrade(null)} title="移除所有調色">
              重設
            </button>
          )
        }
      >
        <label className="field">
          濾鏡（LUT）
          <select value={g.lut ?? ''} onChange={(e) => onGrade({ lut: e.target.value || null })}>
            <option value="">無</option>
            {luts.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        {g.lut && <Slider label="濾鏡強度" value={g.lutMix ?? 1} min={0} max={1} onCommit={(v) => onGrade({ lutMix: v })} format={(v) => `${Math.round(v * 100)}%`} />}
        <Slider label="亮度" value={g.brightness ?? 0} min={-0.3} max={0.3} onCommit={(v) => onGrade({ brightness: v })} />
        <Slider label="對比" value={g.contrast ?? 1} min={0.5} max={1.5} onCommit={(v) => onGrade({ contrast: v })} />
        <Slider label="飽和度" value={g.saturation ?? 1} min={0} max={2} onCommit={(v) => onGrade({ saturation: v })} />
        <p className="muted">調色只套在主軌影片，字幕和字卡不受影響。濾鏡也可以在「特效庫」直接套用。</p>
      </Section>
      <Section title="質感">
        <Slider label="底片顆粒" value={es.grain ?? 0} min={0} max={1} step={0.05} onCommit={(v) => onEffect({ grain: v })} />
        <Slider label="暗角" value={es.vignette ?? 0} min={0} max={1} step={0.05} onCommit={(v) => onEffect({ vignette: v })} />
      </Section>
    </>
  );
}

// ── 風格包與組合技 ──────────────────────────────────────────
/** 這支片的品牌（專案套的風格包；沒有就是 null） */
const kitCache = new Map<string, Promise<BrandKitInfo | null>>();
export function useBrandKit(id: string, pack?: string | null): BrandKitInfo | null {
  const [kit, setKit] = useState<BrandKitInfo | null>(null);
  useEffect(() => {
    let live = true;
    const key = `${id}|${pack ?? ''}`;
    if (!kitCache.has(key)) kitCache.set(key, api.brandKit(id).catch(() => null));
    void kitCache.get(key)!.then((k) => live && setKit(k));
    return () => {
      live = false;
    };
  }, [id, pack]);
  return kit;
}

/** 打完按 Enter 或離開才送出 */
function TextCommit({ label, value, placeholder, onCommit }: { label: string; value: string; placeholder?: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const send = () => {
    if (draft.trim() !== value) onCommit(draft.trim());
  };
  return (
    <label className="field wide">
      <span>{label}</span>
      <input type="text" value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onBlur={send} onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.currentTarget.blur()} />
    </label>
  );
}

/** 固定片尾：看得到這個品牌的那一款，這支片只能改關鍵字和小字 */
function EndingSection({ id, project, props, onSettings, onSeek }: { id: string; project: Project; props: ShortProps | null; onSettings: (patch: Record<string, unknown>) => void; onSeek: (frame: number) => void }) {
  const [info, setInfo] = useState<EndingInfo | null>(null);
  useEffect(() => {
    let live = true;
    api.ending(id).then((e) => live && setInfo(e)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [id, project.version, props]);
  const o = props?.outro;
  // 只留片尾，畫最後站定的樣子
  const still = useMemo(() => (props && o ? { ...props, video: { kind: 'none' as const }, captions: null, visuals: [], pops: [], audio: [], transitions: [], outro: { ...o, from: 0 }, durationInFrames: o.frames } : null), [props, o]);
  if (!info) return null;
  const none = info.act === 'none';
  const cta = (patch: Record<string, string>) => onSettings({ brand: { cta: patch } });
  return (
    <Section title="片尾">
      <Switch
        label={none ? '結尾卡' : info.name}
        hint={none ? '這個品牌還沒選固定的片尾' : `每支片都用這一款，長 ${info.seconds} 秒${info.locked ? `・${info.locked} 選定` : ''}；背景音樂會延長到這裡淡出`}
        checked={info.on}
        onChange={(v) => onSettings({ brand: { outro: v } })}
      />
      {info.on && still && o && (
        <button className="ending-thumb" title="從片尾開始看" onClick={() => onSeek(Math.max(0, o.from - Math.round(project.fps * 0.5)))}>
          <Thumbnail component={Short} inputProps={still} durationInFrames={o.frames} fps={project.fps} compositionWidth={project.width} compositionHeight={project.height} frameToDisplay={o.frames - 3} style={{ width: '100%', aspectRatio: `${project.width} / ${project.height}` }} />
        </button>
      )}
      {info.on && info.edits.includes('keyword') && !info.cta.text && <TextCommit label="留言關鍵字" value={info.cta.keyword} placeholder="例如 報價" onCommit={(keyword) => cta({ keyword })} />}
      {info.on && info.edits.includes('sub') && <TextCommit label="小字" value={info.cta.sub} placeholder={info.sub ?? '不放'} onCommit={(sub) => cta({ sub })} />}
      {info.issues.map((x) => (
        <p key={x} className="warn">
          {x}
        </p>
      ))}
      {info.notes.map((x) => (
        <p key={x} className="muted">
          {x}
        </p>
      ))}
      <p className="muted">{none ? '跟 Claude 說「幫這個品牌選片尾」，會用你的 logo 做三款給你挑。' : '演法、顏色、那句話是品牌固定的，每支片都一樣。'}</p>
    </Section>
  );
}

/** 品牌：色票（點一下複製色碼）、logo、角落 logo */
function BrandSection({ id, pack, project, onSettings }: { id: string; pack?: string | null; project: Project; onSettings: (patch: Record<string, unknown>) => void }) {
  const kit = useBrandKit(id, pack);
  const [copied, setCopied] = useState<string | null>(null);
  if (!kit) return null;
  const marks = project.settings.brand ?? {};
  return (
    <Section title={`品牌：${kit.name}`}>
      <div className="brand-swatches">
        {Object.entries(kit.colors).map(([name, hex]) => (
          <button
            key={name}
            className="brand-swatch"
            title={`點一下複製 ${hex}；在 style.yaml 寫 @${name} 就是這個顏色`}
            onClick={() => {
              void navigator.clipboard?.writeText(hex);
              setCopied(name);
              window.setTimeout(() => setCopied(null), 1200);
            }}
          >
            <span style={{ background: hex }} />
            <small>{copied === name ? '已複製' : name}</small>
          </button>
        ))}
      </div>
      <div className="brand-logos">
        {kit.logo.dark && (
          <div style={{ background: kit.colors.cloud ?? '#F5F8F9' }}>
            <img src={kit.logo.dark} alt={`${kit.name} logo（深色）`} />
          </div>
        )}
        {kit.logo.light && (
          <div style={{ background: kit.colors.navy ?? '#12324A' }}>
            <img src={kit.logo.light} alt={`${kit.name} logo（白色）`} />
          </div>
        )}
      </div>
      <Switch label="角落 logo" hint="影片左上角放小 logo（在安全區內；亮色背景上自動用深色版）" checked={Boolean(marks.watermark)} onChange={(v) => onSettings({ brand: { watermark: v } })} />
      <p className="muted">
        字型：{kit.latinFont ? `英文、數字用 ${kit.latinFont}` : '預設'}・閃白顏色 {kit.flash ?? '白色'}。色票、logo 在風格包的 brand_kit。
      </p>
    </Section>
  );
}

export function StylePanel({
  id,
  project,
  version,
  hasSelection,
  shortProps,
  onPack,
  onRecipe,
  onSettings,
  onSeek,
}: {
  id: string;
  project: Project;
  version: number;
  hasSelection: boolean;
  shortProps: ShortProps | null;
  onSeek: (frame: number) => void;
  onPack: (pack: string | null) => Promise<void>;
  onRecipe: (recipe: string) => void;
  onSettings: (patch: Record<string, unknown>) => void;
}) {
  const [packs, setPacks] = useState<PackInfo[]>([]);
  const [info, setInfo] = useState<RecipeInfo | null>(null);
  const [choice, setChoice] = useState('');
  useEffect(() => {
    api.packs().then(setPacks).catch(() => undefined);
  }, []);
  useEffect(() => {
    api.recipes(id).then(setInfo).catch(() => undefined);
  }, [id, version]);
  useEffect(() => setChoice(info?.pack ?? ''), [info?.pack]);
  const picked = packs.find((p) => p.id === choice);
  return (
    <>
      <BrandSection id={id} pack={info?.pack} project={project} onSettings={onSettings} />
      <EndingSection id={id} project={project} props={shortProps} onSettings={onSettings} onSeek={onSeek} />
      <Section title="風格包">
        <p className="muted">一次換掉字幕樣式、顏色、音效組合。目前：{info?.packName ?? '基本風格（brand/style.yaml）'}</p>
        <select value={choice} onChange={(e) => setChoice(e.target.value)}>
          <option value="">基本風格</option>
          {packs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.era ? `（${p.era}）` : ''}
            </option>
          ))}
        </select>
        {picked?.description && <p className="muted">{picked.description}</p>}
        <button className="primary" disabled={choice === (info?.pack ?? '')} onClick={() => void onPack(choice || null)}>
          {choice ? '套用風格包' : '使用基本風格'}
        </button>
        {info?.warnings.map((w) => (
          <p key={w} className="warn">
            ⚠ {w}
          </p>
        ))}
      </Section>
      <Section title="組合技">
        <p className="muted">{hasSelection ? '套在逐字稿選取的字上，一次完成多個效果，可以一鍵復原。' : '先在逐字稿選字，再按要套用的組合技。'}</p>
        <ul className="recipes">
          {info?.recipes.map((r) => (
            <li key={r.id}>
              <button disabled={!hasSelection} onClick={() => onRecipe(r.id)}>
                <Icon name="wand" size={16} />
                <span>
                  <strong>{r.id}</strong>
                  <small>{r.description}</small>
                </span>
              </button>
            </li>
          ))}
          {info && !info.recipes.length && <li className="muted">還沒有組合技（在 style.yaml 的 recipes 設定）</li>}
        </ul>
      </Section>
    </>
  );
}

// ── 紀錄 ────────────────────────────────────────────────────
export function HistoryPanel({ log }: { log: LogEntry[] }) {
  const edits = log.filter((e) => e.by !== 'system').toReversed().slice(0, 50);
  return (
    <Section title="變更紀錄">
      {!edits.length && <p className="muted">還沒有剪輯變更</p>}
      <ul className="history">
        {edits.map((e) => (
          <li key={e.version}>
            <span className={`by by-${e.by}`}>{AUTHOR[e.by]}</span>
            <span className="v">v{e.version}</span> {e.summary}
          </li>
        ))}
      </ul>
    </Section>
  );
}

// ── 工作（上方選單） ─────────────────────────────────────────
export function JobList({ jobs }: { jobs: JobView[] }) {
  if (!jobs.length) return <p className="muted">目前沒有工作</p>;
  return (
    <ul className="jobs">
      {jobs.map((j) => (
        <li key={j.id} className={j.status}>
          <div className="job-head">
            <span>{j.label}</span>
            <small>{j.status === 'running' ? `${Math.round(j.progress * 100)}%` : j.status === 'queued' ? '排隊中' : j.status === 'done' ? '完成' : j.status === 'canceled' ? '已取消' : '失敗'}</small>
          </div>
          {(j.status === 'running' || j.status === 'queued') && (
            <div className="progress">
              <div style={{ width: `${Math.round(j.progress * 100)}%` }} />
            </div>
          )}
          <small className="job-msg">{j.status === 'error' ? j.error : j.status === 'done' ? (j.result?.summary ?? '') : j.message}</small>
          {j.status === 'done' && (j.result?.url || j.result?.cleanUrl) && (
            <div className="row">
              {j.result?.url && (
                <a className="btn-link" href={j.result.url} target="_blank" rel="noreferrer">
                  開啟檔案
                </a>
              )}
              {j.result?.cleanUrl && (
                <a className="btn-link" href={j.result.cleanUrl} target="_blank" rel="noreferrer">
                  乾淨版
                </a>
              )}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

// ── 輸出（上方選單） ─────────────────────────────────────────
export function ExportMenu({
  project,
  jobs,
  clean,
  onClean,
  onRender,
  onExport,
  onSettings,
}: {
  project: Project;
  jobs: JobView[];
  clean: boolean;
  onClean: (v: boolean) => void;
  onRender: (quality: 'preview' | 'full') => void;
  onExport: (formats: ('fcpxml' | 'srt' | 'overlay')[]) => void;
  onSettings: (patch: Record<string, unknown>) => void;
}) {
  const recent = jobs.filter((j) => j.type === 'render').slice(0, 3);
  return (
    <div className="export-menu">
      <button className="big primary" onClick={() => onRender('full')}>
        <Icon name="export" />
        <span>
          <strong>輸出成品</strong>
          <small>
            {project.width}×{project.height}・響度統一 −14 LUFS
          </small>
        </span>
      </button>
      <button className="big" onClick={() => onRender('preview')}>
        <Icon name="play" />
        <span>
          <strong>快速預覽版</strong>
          <small>畫質較低、輸出較快，給自己看用</small>
        </span>
      </button>
      <Switch label="另外輸出乾淨版" hint="有背景音樂時，多輸出一份沒有音樂的版本" checked={clean} onChange={onClean} />
      <Switch label="營利頻道" hint="輸出前檢查素材授權，擋下不可商用的素材" checked={Boolean(project.settings.commercial)} onChange={(v) => onSettings({ commercial: v })} />
      <div className="menu-label">匯出到其他剪輯軟體</div>
      <div className="row wrap">
        <button className="small" onClick={() => onExport(['fcpxml'])} title="DaVinci Resolve、Final Cut Pro 可以匯入">
          FCPXML
        </button>
        <button className="small" onClick={() => onExport(['srt'])}>
          SRT 字幕
        </button>
        <button className="small" onClick={() => onExport(['overlay'])} title="只有字幕、字卡、貼圖的透明影片">
          透明字幕層
        </button>
      </div>
      {recent.length > 0 && (
        <>
          <div className="menu-label">最近的輸出</div>
          <JobList jobs={recent} />
        </>
      )}
    </div>
  );
}
