// 編輯台「字型」：拖進自己的字體檔 → 看長相和檢查結果 → 打勾授權 → 選用在哪裡（這支片，或存進品牌）。
import { useEffect, useRef, useState } from 'react';
import { BUILTIN, FONT_ROLE_NAMES, FONT_ROLES, type FontRole } from '../../src/model/ownfont.ts';
import type { FontView } from '../../src/server/fonts.ts';
import { api, type FontsView } from './api.ts';
import { Icon } from './ui.tsx';

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const ACCEPT = '.ttf,.otf,.ttc,.otc,.woff,.woff2';

/** 用這款字型寫一句給使用者看 */
function Sample({ font, text }: { font: FontView; text: string }) {
  const [state, setState] = useState<'wait' | 'ok' | 'bad'>('wait');
  const family = `Preview ${font.id}`;
  useEffect(() => {
    let live = true;
    const done = (s: 'ok' | 'bad') => live && setState(s);
    if ([...document.fonts].some((f) => f.family.replaceAll('"', '') === family)) done('ok');
    else
      new FontFace(family, `url(${font.url})`, { weight: '1 1000' }).load().then(
        (f) => {
          document.fonts.add(f);
          done('ok');
        },
        () => done('bad'),
      );
    return () => {
      live = false;
    };
  }, [family, font.url]);
  if (state === 'bad') return <p className="font-sample muted">這個瀏覽器打不開這款字型</p>;
  return (
    <p className="font-sample" style={{ fontFamily: `"${family}", "Noto Sans TC", sans-serif`, opacity: state === 'ok' ? 1 : 0.25 }}>
      {text}
      <small>ABC 0123</small>
    </p>
  );
}

function FontCard({ font, view, text, busy, onRole, onLicense, onRemove }: {
  font: FontView;
  view: FontsView;
  text: string;
  busy: boolean;
  onRole: (role: FontRole, on: boolean) => void;
  onLicense: (ok: boolean) => void;
  onRemove: () => void;
}) {
  const used = FONT_ROLES.filter((r) => view.used[r] === font.id);
  return (
    <li className={`font-card${used.length ? ' on' : ''}`}>
      <div className="font-head">
        <strong>
          {font.name}
          <small>{font.file}</small>
        </strong>
        <button className="small" disabled={busy || used.length > 0} title={used.length ? '正在用，先取消才能移除' : '從清單移除（檔案搬到 library/fonts/.trash，還找得回來）'} onClick={onRemove}>
          移除
        </button>
      </div>
      <Sample font={font} text={text} />
      <ul className="font-facts">
        <li>{font.lacksHere.length ? `這支片缺 ${font.lacksHere.length} 個字：${font.lacksHere.slice(0, 20).join('')}${font.lacksHere.length > 20 ? '…' : ''}（用思源黑體補）` : '這支片的字都有'}</li>
        <li>{font.lacksCommon ? `常用字 5,401 個裡缺 ${font.lacksCommon.toLocaleString()} 個（${font.lacksSample}…）` : '常用字都有'}</li>
        <li>{font.weights}</li>
        {font.tips.map((t) => (
          <li key={t} className="warn">
            {t}
          </li>
        ))}
      </ul>
      <label className="check">
        <input type="checkbox" checked={font.licensed} disabled={busy} onChange={(e) => onLicense(e.target.checked)} />
        我有權把這款字型用在商業影片
      </label>
      {!font.licensed && used.length > 0 && <p className="font-block">還沒打勾：可以預覽，不能輸出成品</p>}
      <div className="field-row muted">用在這支片的</div>
      <div className="chips">
        {FONT_ROLES.map((r) => (
          <button key={r} className={view.used[r] === font.id ? 'on' : ''} disabled={busy} onClick={() => onRole(r, view.used[r] !== font.id)}>
            {FONT_ROLE_NAMES[r]}
          </button>
        ))}
      </div>
    </li>
  );
}

/** 每種用途沒指定時會用什麼 */
const FALLBACK: Record<FontRole, string> = { main: '內建（思源黑體）', key: '跟主字幕一樣', title: '跟重點字一樣', hand: '內建的手寫字', latin: '跟主字幕一樣' };

/** 品牌固定用哪幾款：套這個品牌的片都一樣 */
function BrandFonts({ view, busy, onPick, onFollow, onBack }: { view: FontsView; busy: boolean; onPick: (role: FontRole, font: string | null) => void; onFollow: () => void; onBack: () => void }) {
  if (view.shared) return <p className="muted">OneClick 的字型由品牌設計系統固定，每支片都一樣。匯入的字型只能用在這支片。</p>;
  if (!view.pack) return <p className="muted">這支片沒有套自己的品牌，字型只用在這支片。</p>;
  return (
    <div className="font-brand">
      <div className="field-row muted">品牌「{view.pack}」固定用的字型</div>
      {view.fonts.length ? (
        FONT_ROLES.map((r) => (
          <label key={r} className="field">
            {FONT_ROLE_NAMES[r]}
            <select value={view.fixed[r] ?? ''} disabled={busy} onChange={(e) => onPick(r, e.target.value || null)}>
              <option value="">{FALLBACK[r]}</option>
              {view.fonts.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        ))
      ) : (
        <p className="muted">先匯入字體檔，就能指定品牌固定用哪一款。</p>
      )}
      <p className="muted">套這個品牌的片，字幕、開頭大字、字卡、爆字都固定用這幾款。做好的片不會跟著變。</p>
      {view.stale && (
        <p className="font-block">
          品牌的字型後來改過，這支片還是舊的。{' '}
          <button className="small" disabled={busy} onClick={onFollow}>
            換成現在的
          </button>
        </p>
      )}
      {view.off.length > 0 && (
        <p className="font-block">
          這支片的{view.off.map((r) => FONT_ROLE_NAMES[r]).join('、')}沒有照品牌。{' '}
          <button className="small" disabled={busy} onClick={onBack}>
            改回品牌的
          </button>
        </p>
      )}
    </div>
  );
}

export function FontPanel({ id, version, sample }: { id: string; /** 專案改了就重新讀 */ version: number; sample: string }) {
  const [view, setView] = useState<FontsView | null>(null);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState<{ bad?: boolean; text: string } | null>(null);
  const [over, setOver] = useState(false);
  /** 合集（TTC）：先選哪一款 */
  const [choose, setChoose] = useState<{ file: File; list: { face: number; name: string }[] } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const load = () => api.fonts(id).then(setView, (e: unknown) => setNote({ bad: true, text: msg(e) }));
  useEffect(() => void load(), [id, version]);

  const run = async (label: string, work: () => Promise<{ summary?: string } | void>) => {
    setBusy(label);
    setNote(null);
    try {
      const r = await work();
      if (r?.summary) setNote({ text: r.summary });
      await load();
    } catch (e) {
      setNote({ bad: true, text: msg(e) });
    } finally {
      setBusy('');
    }
  };
  const add = (file: File, face?: number) =>
    run('檢查字體檔、量每個字的寬度…', async () => {
      const r = await api.uploadFont(file, id, face);
      if ('choose' in r) return void setChoose({ file, list: r.choose });
      setChoose(null);
      return { summary: `「${r.font.name}」可以用。選要用在哪裡` };
    });
  // 取消：品牌有指定的話要寫「內建」，不然會變回品牌的
  const role = (font: FontView, r: FontRole, on: boolean) => run('換字型…', () => api.useFonts(id, { [r]: on ? (view?.brand[r] === font.id ? null : font.id) : view?.brand[r] ? BUILTIN : null }));

  const own = Object.keys(view?.project ?? {}).length > 0;
  // 正在用的排前面，其他照匯入時間
  const inUse = new Set(Object.values(view?.used ?? {}));
  const shown = (view?.fonts ?? []).toSorted((a, b) => Number(inUse.has(b.id)) - Number(inUse.has(a.id)));
  return (
    <>
      <button
        className={`font-drop${over ? ' over' : ''}`}
        disabled={Boolean(busy)}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files[0];
          if (f) void add(f);
        }}
      >
        <Icon name="plus" size={16} /> {busy || '把字體檔拖進來，或按這裡選'}
        <small>TTF、OTF、TTC、WOFF2，最大 60 MB。只存在這台電腦</small>
      </button>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void add(f);
        }}
      />
      {note && <p className={note.bad ? 'font-block' : 'muted'}>{note.text}</p>}
      {choose && (
        <div className="font-choose">
          <div className="field-row muted">這個檔案裡有 {choose.list.length} 款，要用哪一款？</div>
          {choose.list.map((c) => (
            <button key={c.face} disabled={Boolean(busy)} onClick={() => void add(choose.file, c.face)}>
              {c.name}
            </button>
          ))}
          <button className="link" onClick={() => setChoose(null)}>
            取消
          </button>
        </div>
      )}
      {view && (
        <BrandFonts
          view={view}
          busy={Boolean(busy)}
          onPick={(r, f) => void run('改品牌的字型…', () => api.brandFonts(id, { [r]: f }))}
          onFollow={() => void run('換字型…', () => api.followBrandFonts(id))}
          onBack={() => void run('換字型…', () => api.useFonts(id, null))}
        />
      )}
      {view?.missing.map((m) => (
        <p key={m} className="font-block">
          {m}
        </p>
      ))}
      {view && view.fonts.length > 0 && (
        <ul className="font-list">
          {shown.map((f) => (
            <FontCard
              key={f.id}
              font={f}
              view={view}
              text={sample || '講重點給你聽'}
              busy={Boolean(busy)}
              onRole={(r, on) => void role(f, r, on)}
              onLicense={(ok) => void run('記下授權…', () => api.fontLicense(f.id, ok))}
              onRemove={() => void run('移除…', () => api.removeFont(f.id))}
            />
          ))}
        </ul>
      )}
      {view && view.used.main && !(view.used.key && view.used.title) && <p className="muted">重點字、大字沒有另外選的話，跟主字幕用同一款。</p>}
      <div className="font-actions">
        {own && (
          <button className="small" disabled={Boolean(busy)} onClick={() => void run('換字型…', () => api.useFonts(id, null))}>
            {Object.keys(view!.brand).length ? '改回品牌的字型' : '全部改回內建'}
          </button>
        )}
        {own && view!.pack && Object.keys(view!.used).length > 0 && (
          <button className="small" disabled={Boolean(busy)} title="之後套這個品牌的片都會用" onClick={() => void run('存進品牌…', () => api.saveFonts(id))}>
            定為品牌「{view!.pack}」的固定字型
          </button>
        )}
      </div>
    </>
  );
}
