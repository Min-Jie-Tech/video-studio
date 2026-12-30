// MCP 薄層：每個工具都只是呼叫 Studio 服務的 HTTP API。描述寫短，省額度。
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import { ACT_IDS, ACTS, isWordFx, TONE_IDS, TONES } from '../model/capfx.ts';
import { ANIM_IN, ANIM_LOOP, ANIM_OUT } from '../model/anim.ts';
import { BEAT_KINDS } from '../model/beats.ts';
import { ENDING_ACT_IDS } from '../model/ending.ts';
import { FONT_ROLES } from '../model/ownfont.ts';
import { EMPHASIS } from '../model/textstyle.ts';
import { api, q } from './client.ts';

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
type Result = { content: Content[]; isError?: boolean };

interface JobView {
  id: string;
  label: string;
  status: string;
  progress: number;
  message: string;
  result?: { summary?: string; url?: string; file?: string; dir?: string };
  error?: string;
}

/** 工具最多等多久就先回覆（MCP 用戶端常見的逾時是 60 秒，留餘裕）；還沒完成就回傳工作 ID，用 job_status 再查 */
const WAIT_MS = 45_000;
const MAX_WAIT_S = 50;

const server = new McpServer(
  { name: 'studio', version: '0.1.0' },
  {
    instructions:
      '本機直式短影音剪輯。用句子／字的 ID（S012、W00123、S004-S006）指定位置，不要自己算時間碼。' +
      '使用者也會在編輯台 http://localhost:7788 手動修改（by: you），操作前若版本變了先用 history 看 changes。',
  },
);

function logUsage(project: unknown, tool: string, content: Content[]) {
  const chars = content.reduce((n, c) => n + (c.type === 'text' ? c.text.length : 0), 0);
  const images = content.filter((c) => c.type === 'image');
  const imageBytes = images.reduce((n, c) => n + (c.type === 'image' ? Math.round((c.data.length * 3) / 4) : 0), 0);
  api('POST', '/api/usage', { project, tool, chars, images: images.length, imageBytes }).catch(() => undefined);
}

/** 包裝工具：錯誤轉成 isError 文字（讓 Claude 能照著修正），並記錄用量 */
function tool<S extends z.ZodRawShape>(
  name: string,
  description: string,
  shape: S,
  fn: (args: z.infer<z.ZodObject<S>>) => Promise<string | Content[]>,
) {
  server.registerTool(name, { description, inputSchema: shape }, (async (args: z.infer<z.ZodObject<S>>) => {
    let result: Result;
    try {
      const out = await fn(args);
      result = { content: typeof out === 'string' ? [{ type: 'text', text: out }] : out };
    } catch (err) {
      result = { content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true };
    }
    logUsage((args as { project?: unknown }).project, name, result.content);
    return result;
  }) as never);
}

const enc = encodeURIComponent;
const project = z.string().describe('專案 id');

function jobText(j: JobView): string {
  if (j.status === 'done') return [j.result?.summary ?? `${j.label}：完成`, j.result?.url ? `檔案：${j.result.url}` : ''].filter(Boolean).join('\n');
  if (j.status === 'error') return `${j.label} 失敗：${j.error}`;
  if (j.status === 'canceled') return `${j.label}：已取消（${j.message}）`;
  return `${j.label}：${j.message}（${Math.round(j.progress * 100)}%）。還在執行。直接再叫 job_status（job=${j.id}），一做完就會回，一次最多等 ${MAX_WAIT_S} 秒；不要用 sleep 等，會等過頭`;
}

interface EndingReport {
  name: string;
  seconds: number;
  say?: string;
  ask?: string;
  line?: string;
  locked?: string;
  on: boolean;
  edits: string[];
  cta: { keyword: string; sub: string };
  issues: string[];
  notes: string[];
}
function endingText(e: EndingReport | null): string {
  if (!e) return '這個專案沒有品牌設定，沒有固定片尾';
  return [
    `片尾：${e.name}${e.locked ? `（${e.locked} 選定）` : ''}｜${e.seconds} 秒｜${e.on ? '已放進這支片' : '這支片沒有打開（project_settings 的 brand.outro）'}`,
    e.say ? `固定的話：${e.say}` : '',
    `行動：${[e.ask, e.line].filter(Boolean).join('、') || '沒有'}${e.cta.keyword ? `｜這支的關鍵字「${e.cta.keyword}」` : ''}${e.cta.sub ? `｜這支的小字「${e.cta.sub}」` : ''}`,
    `這支片可以改的：${e.edits.map((x) => (x === 'keyword' ? '關鍵字' : '小字')).join('、') || '沒有（整款固定）'}（project_settings 的 brand.cta）`,
    ...[...e.issues, ...e.notes].map((x) => `⚠ ${x}`),
  ].filter(Boolean).join('\n');
}

tool('project_list', '列出所有專案', {}, async () => {
  const list = await api<{ id: string; name: string; version: number; updatedAt: string; media: number }[]>('GET', '/api/projects');
  if (!list.length) return '還沒有專案';
  return list.map((p) => `${p.id}｜${p.name}｜v${p.version}｜素材 ${p.media}｜${p.updatedAt.slice(0, 16)}`).join('\n');
});

tool(
  'project_create',
  '建立專案（預設直式 1080×1920@30fps；橫式教學片用 width 1920、height 1080）',
  { name: z.string(), fps: z.number().optional(), width: z.number().optional(), height: z.number().optional(), copy_from: z.string().optional().describe('從這個專案複製一份來改（原本的不動）：時間軸、字幕、風格包都帶過去') },
  async (a) => {
    const p = await api<{ id: string }>('POST', '/api/projects', { name: a.name, fps: a.fps, width: a.width, height: a.height, copy_from: a.copy_from });
    return api<string>('GET', `/api/projects/${enc(p.id)}/summary`);
  },
);

tool('project_summary', '專案摘要：素材、長度、轉錄狀態、最近變更、編輯台網址', { project }, (a) =>
  api<string>('GET', `/api/projects/${enc(a.project)}/summary`),
);

tool(
  'media_import',
  '匯入影片（只引用原檔、不複製）。產生代理檔與轉錄音訊，預設整段放上主軌。原片不見了（換電腦、雲端電腦被回收）時，把同一支影片再匯入同一個專案就會接回去，時間軸不動',
  { project, path: z.string().describe('絕對路徑或 ~/ 開頭；WSL2 可以直接給 Windows 的路徑（C:\\…）'), append: z.boolean().optional() },
  async (a) => {
    const j = await api<JobView>('POST', `/api/projects/${enc(a.project)}/import`, { path: a.path, append: a.append, by: 'claude', wait_ms: WAIT_MS });
    return jobText(j);
  },
);

tool(
  'transcribe',
  '轉錄（mlx-whisper → 繁體 → 詞彙表校字）。不指定 media 就轉錄所有未轉錄的素材',
  { project, media: z.string().optional(), force: z.boolean().optional().describe('重新轉錄（會產生新的 ID）') },
  async (a) => {
    const j = await api<JobView>('POST', `/api/projects/${enc(a.project)}/transcribe`, { media: a.media, force: a.force, wait_ms: WAIT_MS });
    return jobText(j);
  },
);

tool(
  'job_status',
  '等背景工作（匯入、轉錄、輸出）：一做完就回；還沒好就再叫一次，不用自己 sleep',
  { job: z.string(), wait_s: z.number().optional().describe(`最多等幾秒，上限 ${MAX_WAIT_S}`) },
  async (a) => jobText(await api<JobView>('GET', `/api/jobs/${enc(a.job)}${q({ wait_ms: Math.min(MAX_WAIT_S, a.wait_s ?? MAX_WAIT_S) * 1000 })}`)),
);

tool(
  'transcript_get',
  '逐字稿，每句一行：✓保留 ✗剪掉 ◐部分（[-剪掉的字-]）。words=true 會列出每個字的 ID',
  {
    project,
    from: z.string().optional().describe('起始句 ID'),
    to: z.string().optional().describe('結束句 ID'),
    words: z.boolean().optional(),
    hide_removed: z.boolean().optional(),
    media: z.string().optional(),
  },
  (a) =>
    api<string>(
      'GET',
      `/api/projects/${enc(a.project)}/transcript.txt${q({ from: a.from, to: a.to, words: a.words, hide_removed: a.hide_removed, media: a.media })}`,
    ),
);

tool('transcript_search', '在逐字稿中搜尋字詞', { project, query: z.string() }, (a) =>
  api<string>('GET', `/api/projects/${enc(a.project)}/search${q({ q: a.query })}`),
);

tool(
  'find_fillers',
  '列出贅詞候選。真人錄音轉錄時會聽出句子開頭、中間的贅字並量好邊界，再加上 brand/style.yaml 的清單。只是候選，要判斷語意再決定是否剪',
  { project, fillers: z.array(z.string()).optional() },
  async (a) => {
    const hits = await api<{ ref: string; text: string; context: string; where?: 'head' | 'mid' | 'rough' }[]>(
      'GET',
      `/api/projects/${enc(a.project)}/fillers${q({ list: a.fillers?.join(',') })}`,
    );
    const groups = [
      ['head', '句子開頭的贅字（邊界量過，剪了聽不出來；沒有意思就剪，是動詞才留）'],
      ['mid', '句子中間可能多講的字（同一句前面已經講過「來」、又接一個動詞的就剪，例如「來拍照來恭喜」剪後面那個；第一次講的留著）'],
      [undefined, '清單比對到的（看語意；邊界沒量過）'],
      ['rough', '和後面的字黏太緊，剪了會有殘音，留著'],
    ] as const;
    return groups.flatMap(([where, title]) => {
      const list = hits.filter((h) => h.where === where);
      return list.length ? [`${title}：`, ...list.map((h) => `${h.ref}｜${h.context}`)] : [];
    }).join('\n') || '沒有找到贅詞候選';
  },
);

tool('timeline_get', '主軌片段清單（位置、素材範圍、起始句、作者、鎖定）', { project }, (a) =>
  api<string>('GET', `/api/projects/${enc(a.project)}/timeline`),
);

async function op(projectId: string, name: string, args: Record<string, unknown>, expectedVersion?: number) {
  const r = await api<{ version: number; changed: boolean; summary: string }>('POST', `/api/projects/${enc(projectId)}/ops`, {
    op: name,
    args,
    by: 'claude',
    expectedVersion,
  });
  return `${r.changed ? `v${r.version}` : '未變更'}：${r.summary}`;
}

tool(
  'cut',
  '依 ID 剪掉或還原字／句，例如 remove: ["S004", "W00120-W00133"]。剪掉一個字會連同它後面的停頓',
  { project, remove: z.array(z.string()).optional(), restore: z.array(z.string()).optional(), expected_version: z.number().optional() },
  (a) => op(a.project, 'cut', { remove: a.remove, restore: a.restore }, a.expected_version),
);

tool(
  'remove_silence',
  '剪掉超過門檻的停頓（預設值在 project_summary 的節奏設定）；前後都停了一下、單獨一聲的語助詞（嗯、哦）會一起剪，要留就給 keep_sounds: true',
  { project, max_gap_ms: z.number().optional(), pad_head_ms: z.number().optional(), pad_tail_ms: z.number().optional(), media: z.string().optional(), keep_sounds: z.boolean().optional() },
  (a) => op(a.project, 'remove_silence', { maxGapMs: a.max_gap_ms, padHeadMs: a.pad_head_ms, padTailMs: a.pad_tail_ms, media: a.media, ...(a.keep_sounds && { alone: false }) }),
);

tool(
  'clip_edit',
  '片段操作：trim（in/out 影格）、split（at 位置）、move（to 序號，例如把 hook 移到 0）、delete、speed（速度 0.25–4，音高不變）、reset_media（素材還原成完整一段）',
  {
    project,
    op: z.enum(['trim', 'split', 'move', 'delete', 'speed', 'reset_media']),
    speed: z.number().optional(),
    clip: z.string().optional(),
    in: z.number().optional(),
    out: z.number().optional(),
    at: z.union([z.string(), z.number()]).optional().describe('S012、W00123、0:12.5 或時間軸影格'),
    to: z.number().optional(),
    media: z.string().optional(),
  },
  async (a) => {
    switch (a.op) {
      case 'trim':
        return op(a.project, 'clip_trim', { clip: a.clip, in: a.in, out: a.out });
      case 'split': {
        if (a.at === undefined) throw new Error('split 需要 at');
        const pos = await api<{ timeline: number | null }>('GET', `/api/projects/${enc(a.project)}/position${q({ at: a.at })}`);
        return op(a.project, 'clip_split', { clip: a.clip, at: pos.timeline });
      }
      case 'move':
        return op(a.project, 'clip_move', { clip: a.clip, to: a.to });
      case 'delete':
        return op(a.project, 'clip_delete', { clip: a.clip });
      case 'speed':
        return op(a.project, 'clip_speed', { clip: a.clip, speed: a.speed });
      case 'reset_media':
        return op(a.project, 'reset_media', { media: a.media });
      default:
        throw new Error(`未知的 op：${String(a.op)}`);
    }
  },
);

tool(
  'arrange',
  '調整講話的先後順序：把招呼往後移、把最強的一句搬到最前面。使用者選了要換才用，不要自己換。寫到的照順序排在最前面，沒寫到的接在後面、順序不變；接點兩邊的音量差太多會自動拉平。回傳現在的內容和接點，從頭讀一次，要接得順。改回錄影原本的順序：order 只寫素材（["m1"]）',
  {
    project,
    order: z.array(z.string()).min(1).describe('照要播的先後：S012、S004-S006、W00012-W00030（一句裡的一部分）、m1（整支素材）'),
    expected_version: z.number().optional(),
  },
  async (a) => {
    const done = await op(a.project, 'arrange', { order: a.order }, a.expected_version);
    return `${done}\n現在的內容：\n${await api<string>('GET', `/api/projects/${enc(a.project)}/reading.txt`)}`;
  },
);

tool(
  'project_settings',
  '修改節奏設定；fit：fill（裁切填滿，預設）／fit（補黑邊）；reframe：橫式素材轉直式 center（置中）／track（跟著人臉或主體）；avoid_faces：字幕壓到人臉時自動換高度；balance_voice：左右聲道差太多的素材，輸出時主軌把大聲的那一邊放到兩邊（預設開）；' +
    'layout：框式版型（橫式素材、螢幕錄影、Podcast 常用：上標題、中畫面、下字幕；字幕和標題會自動移到框外），null＝全螢幕；' +
    'platform：要發的平台（決定安全區：一般貼文的介面遮擋；Threads 是動態牆裁成 4:5），all＝全部平台取聯集；brand：角落 logo、品牌結尾卡',
  {
    project,
    max_gap_ms: z.number().optional(),
    pad_head_ms: z.number().optional(),
    pad_tail_ms: z.number().optional(),
    fit: z.enum(['fill', 'fit']).optional(),
    reframe: z.enum(['center', 'track']).optional(),
    avoid_faces: z.boolean().optional(),
    balance_voice: z.boolean().optional(),
    commercial: z.boolean().optional().describe('營利頻道：輸出前擋下不可商用的素材'),
    platform: z.enum(['all', 'tiktok', 'instagram', 'facebook', 'threads', 'youtube']).nullable().optional(),
    layout: z
      .object({
        aspect: z.enum(['source', '16:9', '4:3', '1:1', '4:5']).optional().describe('框裡畫面的比例（從中間裁），預設 4:3'),
        width: z.number().optional().describe('框寬（畫面寬度比例 0.6–1），預設 1'),
        y: z.number().optional().describe('框中心高度（0.2–0.8），預設 0.45'),
        background: z.string().optional().describe('brand（品牌色，style.yaml 有 brand_kit 時優先用）、blur（模糊放大）、black、white 或 #RRGGBB'),
        radius: z.number().optional().describe('圓角像素（0–80）'),
      })
      .nullable()
      .optional(),
    brand: z
      .object({
        watermark: z.boolean().optional().describe('角落小 logo'),
        outro: z.boolean().optional().describe('品牌的固定片尾（哪一款由風格包決定，看 ending 工具；OneClick 是 logo 動畫＋slogan＋CTA）'),
        cta: z
          .object({
            keyword: z.string().nullable().optional().describe('留言關鍵字（每支片換，例如「簽名」），填進片尾的行動'),
            text: z.string().nullable().optional().describe('整句換掉主 CTA（只有 OneClick 的片尾可以；別的品牌行動是固定的）'),
            sub: z.string().nullable().optional().describe('行動下面的小字（沒給就用品牌的）'),
          })
          .nullable()
          .optional()
          .describe('結尾的行動呼籲；null 拿掉'),
      })
      .nullable()
      .optional()
      .describe('品牌標記（樣子在 style.yaml 的 brand_kit）；null 全部關掉'),
  },
  (a) =>
    op(a.project, 'settings', {
      brand: a.brand,
      maxGapMs: a.max_gap_ms,
      padHeadMs: a.pad_head_ms,
      padTailMs: a.pad_tail_ms,
      fit: a.fit,
      reframe: a.reframe,
      avoidFaces: a.avoid_faces,
      balanceVoice: a.balance_voice,
      commercial: a.commercial,
      layout: a.layout,
      platform: a.platform,
    }),
);

tool('captions_get', '字幕清單：每頁一行（時間、文字、字 ID 範圍），【】是強調字；樣式是 smart 時會列出每頁怎麼演，最後的「要改的」是節奏和字型問題', { project }, (a) =>
  api<string>('GET', `/api/projects/${enc(a.project)}/captions.txt`),
);

tool(
  'captions_edit',
  '字幕設定與逐字修改（一次送多筆）。word 可用 W00012、W00012-W00014 或 S003。' +
    'text：改字（範圍時第一個字換成新文字、其餘隱藏，用來修正被拆開的錯字；null 清除）；' +
    'highlight：強調色（每頁最多 1 個）；hidden：不顯示；break：before 強制換頁／join 不換頁／auto 還原。' +
    'style smart（隨內容變化）：先用 captions_get 讀完整支，再用 direct 一次指定全部演法。大約七成的頁平講不用寫；重點至少隔 2.5 秒、大效果隔 8 秒、同一種不連續用；' +
    `字的特效（${ACT_IDS.filter(isWordFx).map((a) => ACTS[a].name).join('、')}）一支片最多 3 次，留給最重要的那幾句。演法：` +
    ACT_IDS.map((a) => `${a} ${ACTS[a].name}（${ACTS[a].hint}）`).join('；'),
  {
    project,
    enabled: z.boolean().optional(),
    style: z.enum(['word_pop', 'karaoke', 'static', 'bold', 'smart']).optional().describe('逐字彈跳／卡拉 OK／靜態／大字幕（整句一次出現、字大）／smart 隨內容變化（建議：每句依內容決定怎麼演，配產業調性）'),
    tone: z.enum(TONE_IDS).nullable().optional().describe(`smart 的產業調性，null＝用風格包的或自動判斷：${TONE_IDS.map((t) => `${t} ${TONES[t].name}`).join('、')}`),
    direct: z
      .array(z.object({ word: z.string().describe('W00012 或 W00012-W00014（這個詞）'), act: z.enum(ACT_IDS), title: z.string().optional().describe('step 用：收到角落後的短標題，8 個字以內') }))
      .optional()
      .describe('整支片的演法，一次給完（會換掉你之前指定的；使用者指定過的不動）。沒列到的頁就是平講'),
    auto: z.boolean().optional().describe('true：清掉你指定的演法，改回規則自動判斷'),
    phrasing: z.boolean().optional().describe('照意思斷句、合併太短的頁（新專案預設開；舊專案開了斷頁會變）'),
    scale: z.number().nullable().optional().describe('字幕大小倍率（1＝原本，0.6–2）'),
    box: z.boolean().optional().describe('加半透明底框（背景花、字看不清楚時）'),
    text_style: z.string().nullable().optional().describe('花字樣式 ID（text_styles 查詢，例如 classic、yellow、neon、news）；null＝style.yaml 預設'),
    emphasis: z.enum(EMPHASIS).nullable().optional().describe('強調字怎麼強調：color 變色、marker 螢光筆底、underline 底線、pop 放大彈出、stroke 描邊變色'),
    anim: z.enum(ANIM_IN).nullable().optional().describe('每頁進場動畫（static、bold、karaoke 用），例如 pop、from_bottom、typewriter'),
    edits: z
      .array(
        z.object({
          word: z.string(),
          text: z.string().nullable().optional(),
          highlight: z.boolean().optional(),
          hidden: z.boolean().optional(),
          break: z.enum(['before', 'join', 'auto']).optional(),
          act: z.enum(ACT_IDS).nullable().optional().describe('只改這個詞的演法（calm＝這頁平講、null＝自動）'),
          title: z.string().optional(),
          y: z.number().min(0).max(1).nullable().optional().describe('這一頁字幕的中心高度（畫面比例），避開畫面裡的東西；寫在這頁任何一個字上'),
        }),
      )
      .optional(),
  },
  (a) =>
    op(a.project, 'captions', {
      enabled: a.enabled,
      style: a.style,
      tone: a.tone,
      direct: a.direct,
      auto: a.auto,
      phrasing: a.phrasing,
      scale: a.scale,
      box: a.box,
      textStyle: a.text_style,
      emphasis: a.emphasis,
      anim: a.anim,
      edits: a.edits,
    }),
);

/** 開頭大字、字卡、爆字的特效 */
const wordFx = z
  .enum(ACT_IDS.filter(isWordFx) as [string, ...string[]])
  .describe(`字的特效，和字幕的特效合起來一支片最多 3 次，開頭大字最值得用：${ACT_IDS.filter(isWordFx).map((a) => `${a} ${ACTS[a].name}（${ACTS[a].hint}）`).join('；')}。null＝拿掉`);

tool(
  'fonts',
  '使用者自己的字型，用在字幕、開頭大字、字卡、爆字（使用者說「用這個字體檔上字幕」「我們品牌固定用這款字」時）。list：現在用哪些、品牌固定用哪些、匯入過哪些、缺哪些字；' +
    'import：匯入本機字體檔（合集有好幾款時會先回清單，把選項給使用者挑，再帶 face）；use：只有這支片的主字幕 main、重點字 key、大字 title（開頭大字、字卡、爆字；沒給就跟重點字、主字幕一樣）、手寫字 hand、英文數字 latin 用哪一款（null＝跟品牌的，builtin＝內建）；' +
    'brand：品牌的固定字型，參數同 use（null＝用內建），之後套這個品牌的片都固定用這幾款；使用者說「品牌要固定用」才做。follow：品牌的固定字型後來改過，這支片換成現在的；' +
    'license：使用者在對話裡明確說「有權用在商業影片」才設 true，不要自己判斷；save：把這支片現在的字型定為品牌的固定字型（使用者說要才做）。' +
    '品牌有固定字型時，使用者沒有要求就不要在單支片換掉。' +
    '缺的字會用思源黑體補，缺很多就建議換一款。換完要跑一次疊字檢查',
  {
    project,
    action: z.enum(['list', 'import', 'use', 'brand', 'follow', 'license', 'save']),
    path: z.string().optional().describe('import：字體檔的本機路徑'),
    face: z.number().int().min(0).optional().describe('import：合集裡的第幾款（0 起算）'),
    font: z.string().optional().describe('license：字型 ID（f-…）'),
    ok: z.boolean().optional().describe('license：true＝使用者確認有權用在商業影片'),
    main: z.string().nullable().optional(),
    key: z.string().nullable().optional(),
    title: z.string().nullable().optional(),
    hand: z.string().nullable().optional(),
    latin: z.string().nullable().optional(),
  },
  async (a) => {
    const at = `/api/projects/${enc(a.project)}/fonts`;
    if (a.action === 'import') {
      if (!a.path) throw new Error('import 要給 path');
      const r = await api<{ font?: { id: string; name: string }; choose?: { face: number; name: string }[] }>('POST', '/api/fonts/import', { path: a.path, face: a.face, project: a.project });
      if (r.choose) return `這個檔案裡有 ${r.choose.length} 款，請使用者挑一款，再帶 face 匯入：\n${r.choose.map((c) => `- face ${c.face}：${c.name}`).join('\n')}`;
      return `已匯入 ${r.font!.id} ${r.font!.name}\n${await api<string>('GET', `${at}.txt`)}`;
    }
    if (a.action === 'use' || a.action === 'brand' || a.action === 'follow') {
      const fonts = Object.fromEntries(FONT_ROLES.flatMap((k) => (a[k] === undefined ? [] : [[k, a[k]]])));
      if (a.action !== 'follow' && !Object.keys(fonts).length) throw new Error(`${a.action} 要給 ${FONT_ROLES.join('、')} 其中一個`);
      const r = await api<{ summary: string }>('POST', a.action === 'use' ? at : `${at}/brand`, a.action === 'follow' ? { follow: true } : { fonts, by: 'claude' });
      return `${r.summary}\n${await api<string>('GET', `${at}.txt`)}`;
    }
    if (a.action === 'license') {
      if (!a.font || a.ok === undefined) throw new Error('license 要給 font 和 ok');
      return (await api<{ summary: string }>('POST', `/api/fonts/${enc(a.font)}/license`, { ok: a.ok, by: 'claude', note: '使用者在對話裡確認' })).summary;
    }
    if (a.action === 'save') return (await api<{ summary: string }>('POST', `${at}/save`, {})).summary;
    return api<string>('GET', `${at}.txt`);
  },
);

tool('text_styles', '花字樣式與文字動畫清單（字卡 style／anim、字幕 text_style／emphasis／anim、爆字 style 可以用的值）', { project: project.optional() }, (a) =>
  api<string>('GET', `/api/text-styles.txt${a.project ? `?project=${enc(a.project)}` : ''}`),
);

tool(
  'beats',
  '卡點：背景音樂的節拍（BPM、拍點，放上 BGM 會自動分析）。不帶修改參數＝查詢。' +
    'add_effects：跟著拍子推近彈一下（pulse）、閃白（flash）、震動（shake），every 1 每拍／2 每兩拍／4 每小節，word 指定範圍（沒有＝整支片）；' +
    'align：字卡、貼圖、音效（以打點為準）、爆字移到最近的拍點（預設 300 毫秒內，常駐標題、BGM、配音不動）；' +
    'bgm_end：song_end 讓音樂本身的結尾對齊影片結尾、downbeat 讓影片結尾落在重拍上',
  {
    project,
    analyze: z.boolean().optional().describe('馬上分析（等結果）'),
    add_effects: z
      .array(
        z.object({
          kind: z.enum(BEAT_KINDS),
          every: z.union([z.literal(1), z.literal(2), z.literal(4)]).optional(),
          word: z.string().optional().describe('範圍，例如 S005-S007 或 W00100-W00150'),
          amount: z.number().optional().describe('強度：pulse 0.06＝推近 6%（上限 0.3）、flash 0–1、shake 0–3'),
        }),
      )
      .optional(),
    remove_effects: z.array(z.string()).optional().describe('卡點特效 id（B3）'),
    align: z.object({ targets: z.array(z.string()).optional().describe('只對齊這些（i3、X1）'), max_ms: z.number().optional() }).optional(),
    bgm_end: z.object({ item: z.string(), mode: z.enum(['song_end', 'downbeat']) }).optional(),
  },
  async (a) => {
    const edits = a.add_effects || a.remove_effects || a.align || a.bgm_end;
    const head = edits
      ? `${await op(a.project, 'beats', {
          addEffects: a.add_effects,
          removeEffects: a.remove_effects,
          align: a.align && { targets: a.align.targets, maxMs: a.align.max_ms },
          bgmEnd: a.bgm_end,
        })}\n`
      : '';
    return head + (await api<string>('GET', `/api/projects/${enc(a.project)}/beats.txt${a.analyze ? '?analyze=1' : ''}`));
  },
);

type MusicInfoView = {
  item: string;
  name: string;
  duration: number;
  bpm: number;
  confidence: number;
  sections: { start: number; end: number; reason: string }[];
  current: { from: number; length: number; start: number; followEnd: boolean; fadeInMs: number; fadeOutMs: number; loop: boolean };
  musicEnd: number;
  video: { remaining: number; outro: number };
  license: { type: string; commercial: boolean } | null;
};
const sec = (v: number) => `${Math.floor(v / 60)}:${(v % 60).toFixed(1).padStart(4, '0')}`;

tool(
  'music',
  '背景音樂：import 匯入本機音訊檔或影片（取出聲音）放到背景音樂軌（取代原本的、長度跟著影片）；' +
    '不帶修改參數＝查詢目前音樂的長度、BPM、用哪一段、建議段落（副歌進來、最熱鬧的地方，起點在小節第一拍）。' +
    'section 用第幾個建議段落，或 from_ms 指定從音樂哪裡開始；length_ms 指定用多長（不給＝跟著影片到結尾）。使用者自備的音樂授權記成不可商用',
  {
    project,
    import: z.string().optional().describe('音訊或影片檔的路徑（~/ 開頭也可以）'),
    item: z.string().optional().describe('音樂項目（沒給＝背景音樂軌第一個）'),
    section: z.number().optional().describe('用第幾個建議段落（1 起）'),
    from_ms: z.number().optional().describe('從音樂的第幾毫秒開始'),
    length_ms: z.number().nullable().optional().describe('用多長（毫秒）；null＝跟著影片到結尾'),
    fade_in_ms: z.number().optional(),
    fade_out_ms: z.number().optional(),
  },
  async (a) => {
    const lines: string[] = [];
    let item = a.item;
    if (a.import) {
      const r = await api<{ summary: string; item: string }>('POST', `/api/projects/${enc(a.project)}/music`, { path: a.import, by: 'claude' });
      lines.push(r.summary);
      item = r.item;
    }
    const get = (length?: number) =>
      api<MusicInfoView>('GET', `/api/projects/${enc(a.project)}/music-info?item=${enc(item ?? '')}${length ? `&length=${length}` : ''}`);
    let info = await get(a.length_ms ? a.length_ms / 1000 : undefined);
    const edit = a.section !== undefined || a.from_ms !== undefined || a.length_ms !== undefined || a.fade_in_ms !== undefined || a.fade_out_ms !== undefined;
    if (edit) {
      const pick = a.section !== undefined ? info.sections[a.section - 1] : undefined;
      if (a.section !== undefined && !pick) throw new Error(`沒有第 ${a.section} 個建議段落（共 ${info.sections.length} 個）`);
      const from = pick ? pick.start : a.from_ms !== undefined ? a.from_ms / 1000 : info.current.from;
      const follow = a.length_ms === null || (a.length_ms === undefined && info.current.followEnd);
      const length = follow ? info.video.remaining : a.length_ms !== undefined && a.length_ms !== null ? a.length_ms / 1000 : info.current.length;
      lines.push(
        await op(a.project, 'items', {
          update: [
            {
              item: info.item,
              trimBeforeMs: Math.round(from * 1000),
              ...(follow ? { end: 'end', durationMs: null } : { end: null, durationMs: Math.round(length * 1000) }),
              ...(a.fade_in_ms !== undefined && { fadeInMs: a.fade_in_ms }),
              ...(a.fade_out_ms !== undefined && { fadeOutMs: a.fade_out_ms }),
              loop: from + length + info.video.outro > info.musicEnd + 0.05,
            },
          ],
        }),
      );
      info = await get();
    }
    const c = info.current;
    lines.push(
      `${info.item} ${info.name}：全長 ${sec(info.duration)}、${Math.round(info.bpm)} BPM（可靠度 ${info.confidence}）`,
      `目前用：音樂 ${sec(c.from)}–${sec(c.from + c.length)}（${c.length.toFixed(1)} 秒）${c.followEnd ? '，長度跟著影片' : ''}，放在影片 ${sec(c.start)}；淡入 ${c.fadeInMs}ms、淡出 ${c.fadeOutMs}ms${c.loop ? '、循環' : ''}`,
      `建議段落（${c.length.toFixed(0)} 秒）：${info.sections.map((s, i) => `${i + 1}. ${sec(s.start)} ${s.reason}`).join('；') || '無'}`,
      `授權：${info.license ? `${info.license.type}${info.license.commercial ? '' : '（不可商用）'}` : '未記錄'}`,
    );
    return lines.join('\n');
  },
);

tool('effects_get', '畫面特效清單：跳剪推近（每段縮放）、爆字（時間、文字、字 ID）與建議數量上限', { project }, (a) =>
  api<string>('GET', `/api/projects/${enc(a.project)}/effects.txt`),
);

tool(
  'effects_edit',
  '畫面特效。jump_zoom：跳剪交替推近開關；add_pops：新增爆字（word 用 W00033-W00036 或 S003，text 可自訂，zoom 預設同時推近鏡頭）；' +
    'remove_pops：移除爆字（X1）；clip_zoom：手動指定片段縮放 1–2（null 還原成自動）；grade：調色（LUT、亮度、對比、飽和度）；' +
    'add_focus：區域放大（螢幕錄影講到某個按鈕、選單時用：講這幾個字時平滑推近到 x、y，講完拉回；先用 preview_frame 看畫面決定位置；不要拿來推講話的人的臉，畫面單調就加字卡、照片）。push: true 是「慢慢推近」：整支片最重要的那一句（1 句，最多 2 句）給整句 S012，鏡頭從 1.02 倍慢慢靠近臉到 1.1 倍，位置不用給',
  {
    project,
    jump_zoom: z.boolean().optional(),
    add_pops: z.array(z.object({ word: z.string(), text: z.string().optional(), zoom: z.boolean().optional(), style: z.string().optional().describe('花字樣式 ID'), fx: wordFx.optional() })).optional(),
    update_pops: z
      .array(z.object({ pop: z.string(), text: z.string().nullable().optional(), zoom: z.boolean().optional(), style: z.string().nullable().optional(), fx: wordFx.nullable().optional() }))
      .optional()
      .describe('修改爆字（X1）：文字、推近、花字樣式、特效（null 還原）'),
    remove_pops: z.array(z.string()).optional(),
    clip_zoom: z.array(z.object({ clip: z.string(), zoom: z.number().nullable() })).optional(),
    add_focus: z
      .array(
        z.object({
          word: z.string().describe('講到哪幾個字時放大，例如 W00040-W00052'),
          push: z.boolean().optional().describe('慢慢推近臉（整句一直靠近，不是推過去停住）'),
          x: z.number().optional().describe('放大區域中心（push 不用給，會自己對準臉；畫面寬度比例 0–1；框式版型時是框裡畫面的比例）'),
          y: z.number().optional().describe('放大區域中心（畫面高度比例 0–1）'),
          zoom: z.number().optional().describe('倍率 1.1–4，預設 2；push 是 1.04–1.3，預設 1.1'),
          ease_ms: z.number().optional().describe('推近、拉回各幾毫秒，預設 400'),
        }),
      )
      .optional(),
    remove_focus: z.array(z.string()).optional().describe('區域放大的 id（Z3）'),
    add_transitions: z
      .array(z.object({ clip: z.string().describe('切點後面那個片段'), type: z.enum(['flash', 'zoom', 'whip', 'shake', 'fade']), frames: z.number().optional() }))
      .optional()
      .describe('切點轉場：閃白、推近模糊、甩鏡、震動、黑場（預設 8 格）'),
    remove_transitions: z.array(z.string()).optional().describe('片段 id'),
    grain: z.number().nullable().optional().describe('底片顆粒 0–1'),
    vignette: z.number().nullable().optional().describe('暗角 0–1'),
    grade: z
      .object({
        lut: z.string().nullable().optional().describe('素材庫的 .cube，例如 lib:lut/warm.cube'),
        lut_mix: z.number().nullable().optional().describe('LUT 強度 0–1'),
        brightness: z.number().nullable().optional().describe('-0.3–0.3'),
        contrast: z.number().nullable().optional().describe('0.5–1.5'),
        saturation: z.number().nullable().optional().describe('0–2'),
      })
      .nullable()
      .optional()
      .describe('調色（只套在主軌），null 移除'),
  },
  (a) =>
    op(a.project, 'effects', {
      jumpZoom: a.jump_zoom,
      addPops: a.add_pops,
      updatePops: a.update_pops,
      removePops: a.remove_pops,
      clipZoom: a.clip_zoom,
      addFocus: a.add_focus?.map((f) => ({ word: f.word, x: f.x, y: f.y, zoom: f.zoom, easeMs: f.ease_ms, push: f.push })),
      removeFocus: a.remove_focus,
      addTransitions: a.add_transitions,
      removeTransitions: a.remove_transitions,
      grain: a.grain,
      vignette: a.vignette,
      grade: a.grade === null ? null : a.grade && { lut: a.grade.lut, lutMix: a.grade.lut_mix, brightness: a.grade.brightness, contrast: a.grade.contrast, saturation: a.grade.saturation },
    }),
);

tool('tracks_get', '所有軌道與項目（解析後的時間、掛在哪裡、是否被剪輯影響）', { project }, (a) =>
  api<string>('GET', `/api/projects/${enc(a.project)}/tracks.txt`),
);

tool(
  'track_edit',
  '軌道：add（role：broll／sticker／title／caption／voice／sfx／bgm，或 kind：video／text／audio）、update（隱藏、靜音、獨奏、音量、順序）、remove、main_audio（主軌原音）',
  {
    project,
    add: z.array(z.object({ role: z.enum(['broll', 'sticker', 'title', 'caption', 'voice', 'sfx', 'bgm']).optional(), kind: z.enum(['video', 'text', 'audio']).optional(), name: z.string().optional() })).optional(),
    update: z
      .array(
        z.object({
          track: z.string(),
          name: z.string().optional(),
          hidden: z.boolean().optional(),
          muted: z.boolean().optional(),
          solo: z.boolean().optional(),
          gain_db: z.number().optional(),
          order: z.number().optional().describe('0 = 最底層'),
        }),
      )
      .optional(),
    remove: z.array(z.object({ track: z.string(), force: z.boolean().optional() })).optional(),
    main_audio: z.object({ gain_db: z.number().optional(), muted: z.boolean().optional() }).optional(),
  },
  (a) =>
    op(a.project, 'tracks', {
      add: a.add,
      update: a.update?.map(({ gain_db, ...u }) => ({ ...u, gainDb: gain_db })),
      remove: a.remove,
      mainAudio: a.main_audio && { gainDb: a.main_audio.gain_db, muted: a.main_audio.muted },
    }),
);

const itemFields = {
  at: z.union([z.string(), z.number()]).optional().describe('掛在哪裡：W00123、S012、c5、start、end、0:12.5'),
  offset_ms: z.number().optional(),
  end: z.union([z.string(), z.number()]).nullable().optional().describe('結束錨點（同 at）；或用 duration_ms'),
  end_offset_ms: z.number().optional(),
  duration_ms: z.number().nullable().optional(),
  on_cut: z.enum(['drop', 'snap']).optional().describe('錨定的字被剪掉時：消失或貼到下一個字（預設 snap）'),
  src: z.string().optional().describe('專案素材 m2，或素材庫 lib:sfx/pop.wav'),
  trim_before_ms: z.number().optional(),
  text: z.string().nullable().optional(),
  template: z
    .enum(['hook', 'title', 'label', 'subtitle', 'headline'])
    .optional()
    .describe('headline＝常駐標題（大字、可兩行用 \\n 換行、【】包起來的字變色；搭配 at: start、end: end 整支都在）'),
  pos: z.object({ x: z.number(), y: z.number() }).nullable().optional().describe('文字的中心點（畫面比例，例如 {x:0.5,y:0.25}）；null＝回到範本位置。要在安全區內'),
  scale: z.number().nullable().optional().describe('文字大小倍率（1＝範本大小）'),
  style: z.string().nullable().optional().describe('花字樣式 ID（text_styles 查詢）；null＝範本原本的樣子'),
  anim: z
    .object({ in: z.enum(ANIM_IN).optional(), out: z.enum(ANIM_OUT).optional(), loop: z.enum(ANIM_LOOP).optional() })
    .nullable()
    .optional()
    .describe('文字動畫：in 進場、out 出場、loop 停留時循環；null＝範本預設'),
  fx: wordFx.nullable().optional(),
  box: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).nullable().optional().describe('畫面比例，例如右上子母畫面 {x:0.5,y:0.1,w:0.42,h:0.3}'),
  mask: z.enum(['none', 'rounded', 'circle']).optional(),
  blend: z.enum(['normal', 'screen', 'multiply', 'overlay', 'lighten']).optional().describe('光斑等黑底疊層用 screen'),
  opacity: z.number().optional(),
  gain_db: z.number().optional(),
  fade_in_ms: z.number().optional(),
  fade_out_ms: z.number().optional(),
  loop: z.boolean().optional(),
};

/** 工具的底線命名轉成內部欄位 */
function itemArgs(i: Record<string, unknown>) {
  const map: Record<string, string> = {
    offset_ms: 'offsetMs',
    end_offset_ms: 'endOffsetMs',
    duration_ms: 'durationMs',
    on_cut: 'onCut',
    trim_before_ms: 'trimBeforeMs',
    gain_db: 'gainDb',
    fade_in_ms: 'fadeInMs',
    fade_out_ms: 'fadeOutMs',
  };
  return Object.fromEntries(Object.entries(i).filter(([, v]) => v !== undefined).map(([k, v]) => [map[k] ?? k, v]));
}

tool(
  'items_edit',
  '軌道上的項目：add（需要 track、at；文字軌要 text，影像／音訊軌要 src）、update（item + 要改的欄位，track 可移到同種類軌道）、remove。' +
    '項目掛在內容上，主軌剪輯後會跟著移動',
  {
    project,
    add: z.array(z.object({ track: z.string(), ...itemFields })).optional(),
    update: z.array(z.object({ item: z.string(), track: z.string().optional(), ...itemFields })).optional(),
    remove: z.array(z.string()).optional(),
  },
  (a) => op(a.project, 'items', { add: a.add?.map(itemArgs), update: a.update?.map(itemArgs), remove: a.remove }),
);

tool(
  'library',
  '素材庫：search（找音效、音樂、貼圖、疊層，可用中文如「咻」）、import（把本機檔案複製進素材庫並分析長度、響度、打點）、update（改標籤或授權）。' +
    '找到的 id（lib:sfx/pop.wav）直接當 items_edit 的 src。素材轉場（transition）放影像軌、at 用切點後的片段（c5），會自動置中在切點；' +
    '內建轉場（閃白、甩鏡…）用 effects_edit 的 transitions',
  {
    action: z.enum(['search', 'import', 'update']),
    query: z.string().optional(),
    type: z.enum(['audio', 'video', 'image', 'lottie', 'lut']).optional(),
    category: z.enum(['sfx', 'music', 'sticker', 'overlay', 'transition', 'broll', 'lottie', 'lut']).optional(),
    commercial_only: z.boolean().optional(),
    path: z.string().optional().describe('import：本機檔案路徑'),
    id: z.string().optional().describe('update：lib:… 的 id'),
    tags: z.array(z.string()).optional(),
    license: z
      .object({ source: z.string(), type: z.string(), commercial: z.boolean(), attribution: z.string().optional(), url: z.string().optional() })
      .optional()
      .describe('例如 { source: "Freesound", type: "CC0", commercial: true }'),
  },
  async (a) => {
    if (a.action === 'search') {
      return api<string>('GET', `/api/library.txt${q({ q: a.query, type: a.type, category: a.category, commercial: a.commercial_only })}`);
    }
    const asset = await api<{ id: string }>('POST', a.action === 'import' ? '/api/library/import' : '/api/library/update', {
      path: a.path,
      id: a.id,
      category: a.category,
      tags: a.tags,
      license: a.license,
    });
    return api<string>('GET', `/api/library.txt${q({ q: asset.id.replace(/^lib:/, '') })}`);
  },
);

tool(
  'cover',
  '封面：指定畫面（at：W00123、S003、0:03.5）和標題（【】包起來的字用強調色，最多 30 字），輸出 1080×1920 PNG。不給參數就用目前設定重新輸出',
  { project, at: z.union([z.string(), z.number()]).optional(), title: z.string().optional(), subtitle: z.string().nullable().optional() },
  async (a) => {
    const r = await api<{ label: string; url: string; data: string; mime: string }>('POST', `/api/projects/${enc(a.project)}/cover`, {
      at: a.at,
      title: a.title,
      subtitle: a.subtitle,
      by: 'claude',
    });
    return [
      { type: 'image', data: r.data, mimeType: r.mime },
      { type: 'text', text: `${r.label}\n檔案：${r.url}` },
    ];
  },
);

tool(
  'export',
  '匯出到剪輯軟體（DaVinci、Final Cut）：fcpxml（主軌剪接點，爆字與字卡變成標記）、srt（字幕）、overlay（字幕／爆字／字卡／貼圖的透明 ProRes 4444 疊層）',
  { project, formats: z.array(z.enum(['fcpxml', 'srt', 'overlay'])) },
  async (a) => jobText(await api<JobView>('POST', `/api/projects/${enc(a.project)}/export`, { formats: a.formats, wait_ms: WAIT_MS })),
);

tool(
  'pack',
  '風格包：list（列出 packs/ 底下的風格包）、get（看內容）、apply（套用到專案：複製進專案並鎖定素材，舊專案不受之後的修改影響；pack: null 移除）。' +
    '換一個風格包重新輸出，就是新風格的版本',
  { action: z.enum(['list', 'get', 'apply']), project: z.string().optional(), pack: z.string().nullable().optional() },
  async (a) => {
    if (a.action === 'list') {
      const list = await api<{ id: string; name: string; description?: string; era?: string; recipes: string[] }[]>('GET', '/api/packs');
      return list.length ? list.map((x) => `${x.id}｜${x.name}${x.era ? `（${x.era}）` : ''}｜${x.description ?? ''}｜組合技：${x.recipes.join('、') || '無'}`).join('\n') : '還沒有風格包（在 packs/<名稱>/pack.yaml 建立）';
    }
    if (a.action === 'get') return api<string>('GET', `/api/packs/${enc(a.pack ?? '')}`);
    if (!a.project) throw new Error('apply 需要 project');
    return (await api<{ summary: string }>('POST', `/api/projects/${enc(a.project)}/pack`, { pack: a.pack ?? null, by: 'claude' })).summary;
  },
);

tool(
  'ending',
  '品牌的固定片尾（每支片都一樣，只有留言關鍵字和小字可以改）：show（project：這支片用哪一款、要處理的；pack：目前的片尾和八種演法能不能用）、' +
    'suggest（用真的 logo 算三款給使用者看，附對照圖和影片；約一分鐘）、pick（使用者選好後寫進風格包，之後每支片都用這一款）。' +
    '同一個品牌只選一次，不要每支片重選。OneClick 的固定，不能換',
  {
    action: z.enum(['show', 'suggest', 'pick']),
    project: z.string().optional().describe('show：看這支片；suggest：拿這支片最後一格的人試「人留下來」'),
    pack: z.string().optional().describe('風格包 id（suggest、pick 必填）'),
    act: z.enum(ENDING_ACT_IDS as [string, ...string[]]).optional().describe('pick：選哪一款'),
    acts: z.array(z.enum(ENDING_ACT_IDS as [string, ...string[]])).optional().describe('suggest：指定要看哪幾款（沒給就依調性和 logo 挑三款）'),
    say: z.string().optional().describe('品牌固定的一句話，12 個字以內最好，例如「水不通，我們通」'),
    ask: z.string().optional().describe('叫觀眾做的一件事，例如 留言「{keyword}」（{keyword} 每支片換）'),
    line: z.string().optional().describe('LINE 官方帳號 @xxx（和 ask 都給：沒填關鍵字的片改放 LINE）'),
    sub: z.string().optional().describe('行動下面的小字'),
    lead: z.string().optional().describe('「對話」用：客人先說的那句'),
    keyword: z.string().optional().describe('suggest：預覽用的留言關鍵字'),
    tone: z.enum(TONE_IDS).optional().describe('suggest：品牌調性（沒給用風格包的）'),
    fallback: z.enum(ENDING_ACT_IDS.filter((x) => x !== 'stay') as [string, ...string[]]).optional().describe('「人留下來」用：最後一格沒有人時改用哪一款'),
    sound: z.string().optional().describe('品牌自己的聲音 lib:…，換掉 logo 亮相那一下'),
    seconds: z.number().optional().describe('4–6 秒，預設 5'),
    wide: z.boolean().optional().describe('suggest：看橫式的'),
  },
  async (a) => {
    const { action, project: id, pack, ...rest } = a;
    if (action === 'show') {
      if (id) return endingText(await api<EndingReport | null>('GET', `/api/projects/${enc(id)}/ending`));
      if (pack) return api<string>('GET', `/api/packs/${enc(pack)}/ending`);
      throw new Error('show 需要 project 或 pack');
    }
    if (!pack) throw new Error(`${action} 需要 pack（風格包 id）`);
    if (action === 'pick') {
      if (!a.act) throw new Error('pick 需要 act（選哪一款）');
      const { acts: _a, keyword: _k, tone: _t, wide: _w, ...pick } = rest;
      return (await api<{ summary: string }>('POST', `/api/packs/${enc(pack)}/ending`, pick)).summary;
    }
    const { act: _act, ...opts } = rest;
    const j = await api<JobView>('POST', `/api/packs/${enc(pack)}/ending/suggest`, { ...opts, project: id, wait_ms: WAIT_MS });
    if (j.status !== 'done' || !j.result?.file || !existsSync(j.result.file)) return jobText(j);
    return [
      { type: 'text', text: j.result.summary ?? '' },
      { type: 'image', data: readFileSync(j.result.file).toString('base64'), mimeType: 'image/jpeg' },
    ];
  },
);

tool(
  'recipe',
  '組合技：list（目前可用的組合技與音效調色盤）、apply（把組合技套在一段字上，例如 recipe: emphasis, word: W00033-W00036；一次完成爆字、強調、音效、字卡、轉場，可一鍵復原）',
  { action: z.enum(['list', 'apply']), project, recipe: z.string().optional(), word: z.string().optional(), text: z.string().optional() },
  async (a) => {
    if (a.action === 'list') return api<string>('GET', `/api/projects/${enc(a.project)}/recipes.txt`);
    return (await api<{ summary: string }>('POST', `/api/projects/${enc(a.project)}/recipe`, { recipe: a.recipe, word: a.word, text: a.text, by: 'claude' })).summary;
  },
);

tool(
  'retro',
  '回顧：比較 Claude 最後一次剪輯（或 since 版本）和現在，列出使用者救回／剪掉的字、字幕改字、強調、爆字、縮放、字卡音效等修改。' +
    '用來歸納使用者的習慣，更新 brand/lessons.md 和 glossary（見 /retro）',
  { project, since: z.number().optional() },
  async (a) => api<string>('GET', `/api/projects/${enc(a.project)}/retro.txt${q({ since: a.since })}`),
);

tool(
  'analyze_reference',
  '分析一支參考短影音（本機檔案，例如使用者存下來的爆紅影片）：剪接節奏、響度、聲音密度、語速、字幕位置和字級，並附縮圖總表；' +
    '每一項都對照目前的 style.yaml。結果存在 references/<檔名>/。歸納成風格包見 /trend-scan',
  {
    path: z.string().describe('影片的完整路徑'),
    transcribe: z.boolean().optional().describe('轉錄算語速（預設 true）'),
    ocr: z.boolean().optional().describe('辨識畫面文字找字幕位置（預設 true）'),
  },
  async (a) => {
    const j = await api<JobView>('POST', '/api/analyze', { path: a.path, transcribe: a.transcribe, ocr: a.ocr, wait_ms: WAIT_MS });
    if (j.status !== 'done' || !j.result?.file || !existsSync(j.result.file)) return jobText(j);
    return [
      { type: 'text', text: `${j.result.summary ?? ''}\n\n報告：${j.result.dir ?? ''}/report.md` },
      { type: 'image', data: readFileSync(j.result.file).toString('base64'), mimeType: 'image/jpeg' },
    ];
  },
);

tool('license_check', '素材授權檢查：用到哪些素材庫素材、哪些授權未記錄或不可商用、需要標註的文字', { project }, (a) =>
  api<string>('GET', `/api/projects/${enc(a.project)}/license.txt`),
);

tool('selection_get', '使用者在編輯台目前選取的東西（逐字稿範圍、軌道項目、主軌片段、播放頭）。使用者說「這段」「這裡」時先看這個', { project }, (a) =>
  api<string>('GET', `/api/projects/${enc(a.project)}/selection.txt`),
);

tool(
  'preview_frame',
  '看單一格畫面（含字幕，依輸出比例 360×640）。位置可用 S012、W00123、0:12.5、影格數；source=true 可看已剪掉的畫面',
  { project, at: z.union([z.string(), z.number()]), source: z.boolean().optional() },
  async (a) => {
    const r = await api<{ label: string; data: string; mime: string }>(
      'GET',
      `/api/projects/${enc(a.project)}/preview${q({ at: a.at, source: a.source })}`,
    );
    return [
      { type: 'image', data: r.data, mimeType: r.mime },
      { type: 'text', text: r.label },
    ];
  },
);

tool(
  'preview_strip',
  '一段時間平均抽 n 格（預設 6、最多 12）拼成一張圖，看節奏和構圖。不給 from/to 就是整支片',
  { project, from: z.union([z.string(), z.number()]).optional(), to: z.union([z.string(), z.number()]).optional(), n: z.number().optional() },
  async (a) => {
    const r = await api<{ labels: string[]; data: string; mime: string }>(
      'GET',
      `/api/projects/${enc(a.project)}/strip${q({ from: a.from, to: a.to, n: a.n })}`,
    );
    return [
      { type: 'image', data: r.data, mimeType: r.mime },
      { type: 'text', text: r.labels.join('\n') },
    ];
  },
);

tool(
  'render',
  '輸出影片（響度統一到 -14 LUFS）。preview：快速低解析度；full：成品（會先檢查素材授權）。clean: true 另外輸出不含 BGM 的乾淨版（使用者說要才做）。' +
    '只重算有變的片段，小修改再輸出很快。ahead: true：審片通過後先在背景輸出成品，專案一改就自動取消；使用者說可以了，再用一般的 full 輸出接手',
  {
    project,
    quality: z.enum(['preview', 'full']).optional(),
    clean: z.boolean().optional(),
    ahead: z.boolean().optional(),
    override_license: z.boolean().optional().describe('授權檢查沒過時仍輸出；只有使用者明確同意才可以用'),
  },
  async (a) => {
    const j = await api<JobView>('POST', `/api/projects/${enc(a.project)}/render`, {
      quality: a.quality ?? 'preview',
      clean: a.clean,
      ahead: a.ahead,
      overrideLicense: a.override_license,
      wait_ms: WAIT_MS,
    });
    return jobText(j);
  },
);

tool(
  'tts',
  '配音：用 macOS 台灣中文語音合成，放到配音軌並掛在指定的字上（主軌剪輯後會跟著走）。' +
    'voice：Meijia（預設）、Eddy、Flo、Grandma、Grandpa、Reed、Rocko、Sandy、Shelley；rate：每分鐘字數（預設 190）',
  {
    project,
    text: z.string(),
    at: z.union([z.string(), z.number()]).describe('掛在哪裡：W00123、S012、start、0:12.5'),
    voice: z.string().optional(),
    rate: z.number().optional(),
    gain_db: z.number().optional(),
  },
  async (a) => {
    const r = await api<{ summary: string; version: number }>('POST', `/api/projects/${enc(a.project)}/tts`, {
      text: a.text,
      at: a.at,
      voice: a.voice,
      rate: a.rate,
      gainDb: a.gain_db,
      by: 'claude',
    });
    return `v${r.version}：${r.summary}`;
  },
);

tool(
  'sfx_auto',
  '自動配音效：hook／標題字卡配「咻」、爆字配「啵」、隨內容變化的字幕照演法配（劃掉配刷聲、警告配撞擊…）、taps（點擊秒數，從單集的 screen.mp4.events.json）配點擊音（對應在 brand/style.yaml 的 audio.sfx_auto）。同用途的音從素材庫輪流挑、不連續重複；附近已有音效就跳過、遵守每分鐘上限（點擊不算）。dry_run 只列出計畫',
  {
    project,
    dry_run: z.boolean().optional(),
    kinds: z.array(z.enum(['hook', 'title', 'pop', 'tap', 'cue', 'act'])).optional().describe('act＝隨內容變化的字幕，每種演法配自己的音'),
    taps: z.array(z.number()).optional().describe('點擊在成片裡的秒數'),
    cues: z
      .array(z.object({ t: z.number(), role: z.string() }))
      .optional()
      .describe('音效事件表：{ t: 秒數, role: 用途（whoosh pop tap ding notify impact riser glitch shutter…）}，例如 kit/render-talk.mjs 輸出的 <成片>.events.json 的 sfx'),
  },
  async (a) => {
    const r = await api<{ summary: string; version: number }>('POST', `/api/projects/${enc(a.project)}/sfx-auto`, {
      dryRun: a.dry_run,
      kinds: a.kinds,
      taps: a.taps,
      cues: a.cues,
      by: 'claude',
    });
    return r.summary;
  },
);

tool(
  'history',
  'undo／redo，或 changes：列出 since 版本之後的變更（看使用者在編輯台改了什麼）',
  { project, action: z.enum(['undo', 'redo', 'changes']), since: z.number().optional() },
  async (a) => {
    if (a.action === 'changes') {
      const log = await api<{ version: number; by: string; op: string; summary: string; at: string }[]>(
        'GET',
        `/api/projects/${enc(a.project)}/log${q({ since: a.since ?? 0 })}`,
      );
      const edits = log.filter((e) => e.by !== 'system');
      return edits.length ? edits.map((e) => `v${e.version} ${e.at.slice(11, 19)} ${e.by} ${e.op}：${e.summary}`).join('\n') : '沒有變更';
    }
    const r = await api<{ version: number; summary: string }>('POST', `/api/projects/${enc(a.project)}/${a.action}`, { by: 'claude' });
    return `v${r.version}：${r.summary}`;
  },
);

await server.connect(new StdioServerTransport());
