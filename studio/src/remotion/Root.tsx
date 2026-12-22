import { Composition } from 'remotion';
import { DEFAULT_PROPS, type ShortProps } from './props.ts';
import { Short } from './Short.tsx';

export const Root: React.FC = () => (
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
);
