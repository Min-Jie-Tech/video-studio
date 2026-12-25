import { Composition } from 'remotion';
import { Probe, type ProbeProps } from './Probe.tsx';
import { DEFAULT_PROPS, type ShortProps } from './props.ts';
import { Short } from './Short.tsx';

export const Root: React.FC = () => (
  <>
  <Composition
    id="Short"
    component={Short}
    durationInFrames={DEFAULT_PROPS.durationInFrames}
    fps={DEFAULT_PROPS.fps}
    width={DEFAULT_PROPS.width}
    height={DEFAULT_PROPS.height}
    defaultProps={DEFAULT_PROPS}
    calculateMetadata={({ props }: { props: ShortProps }) => ({
      durationInFrames: Math.max(1, props.durationInFrames),
      fps: props.fps,
      width: props.width,
      height: props.height,
    })}
  />
  <Composition
    id="Probe"
    component={Probe}
    durationInFrames={1}
    fps={DEFAULT_PROPS.fps}
    width={DEFAULT_PROPS.width}
    height={DEFAULT_PROPS.height}
    defaultProps={{ short: DEFAULT_PROPS, moments: [] }}
    // 長度至少和影片一樣，Freeze 才停得到後面的影格
    calculateMetadata={({ props: { short, moments } }: { props: ProbeProps }) => ({
      durationInFrames: Math.max(1, moments.length, short.durationInFrames),
      fps: short.fps,
      width: short.width,
      height: short.height,
    })}
  />
  </>
);
