import { createProject } from '../src/model/project.ts';
import { buildTranscript, type RawTranscript } from '../src/model/transcript.ts';
import type { Project, Transcript } from '../src/model/types.ts';

// fps 100：一格 = 10ms，方便手算
export function fixture(): { p: Project; t: Transcript } {
  const p = createProject('t', '測試', { fps: 100, settings: { padHeadMs: 80, padTailMs: 120, maxGapMs: 350, endHoldMs: 0 } });
  p.media.m1 = {
    id: 'm1',
    path: '/tmp/a.mp4',
    name: 'a.mp4',
    durationFrames: 1000,
    srcFps: 30,
    width: 1920,
    height: 1080,
    hasAudio: true,
    status: 'ready',
    transcript: 'ready',
  };
  p.counters.media = 1;
  p.tracks.V1 = [{ id: 'c1', media: 'm1', in: 0, out: 1000, by: 'system' }];
  p.counters.clip = 1;
  const raw: RawTranscript = {
    model: 'test',
    language: 'zh',
    segments: [
      {
        start: 0.5,
        end: 3.0,
        text: '大家好。今天來聊',
        words: [
          { text: '大家', start: 0.5, end: 0.9 },
          { text: '好。', start: 0.9, end: 1.2 },
          { text: '今天', start: 2.0, end: 2.4 },
          { text: '來', start: 2.4, end: 2.6 },
          { text: '聊', start: 2.6, end: 3.0 },
        ],
      },
      {
        start: 3.5,
        end: 5.0,
        text: '嗯那個AI',
        words: [
          { text: '嗯', start: 3.5, end: 3.7 },
          { text: '那', start: 3.8, end: 3.9 },
          { text: '個', start: 3.9, end: 4.0 },
          { text: 'AI', start: 4.1, end: 4.6 },
          { text: 'tools', start: 4.6, end: 5.0 },
        ],
      },
    ],
  };
  const t = buildTranscript('m1', raw, p.counters);
  return { p, t };
}
