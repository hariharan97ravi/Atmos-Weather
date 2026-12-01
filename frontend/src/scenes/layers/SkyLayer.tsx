/** The CSS layers: everything in a scene that is not a particle. */
import type { CSSProperties } from 'react';
import type { LayerSpec } from '../sceneConfig';

/** Moves its content with the scene's --scene-x and --scene-y, further for a larger depth. */
export const depthStyle = (depth: number) => ({ '--depth': `${depth}px` }) as CSSProperties;

// Spread by fixed steps rather than at random, so a scene looks the same every time.
function cloudStyle(index: number, seconds: number): CSSProperties {
  const spread = (index * 0.618) % 1;
  const duration = seconds * (0.75 + spread * 0.5);
  return {
    top: `${-6 + ((index * 17) % 58)}%`,
    animationDuration: `${duration}s`,
    // A negative delay starts each cloud part way across.
    animationDelay: `${-duration * ((index * 0.381 + 0.45) % 1)}s`,
  };
}

function content(layer: LayerSpec) {
  switch (layer.kind) {
    case 'clouds':
      return Array.from({ length: layer.count }, (_, i) => (
        <div key={i} className="scene-drift" style={cloudStyle(i, layer.seconds)}>
          <div className="scene-cloud" style={{ width: `${62 + ((i * 29) % 38)}%` }} />
        </div>
      ));
    case 'fog':
      return [0, 1, 2].map((i) => <div key={i} className="scene-fog" />);
    case 'ridges':
      return (
        <svg className="scene-ridges" viewBox="0 0 1200 240" preserveAspectRatio="none" focusable="false">
          <path
            opacity="0.24"
            d="M0 128C110 92 196 70 300 92s170 70 290 52 190-104 330-96 190 62 280 54V240H0Z"
          />
          <path opacity="0.42" d="M0 190c140-12 230-66 380-58s230 70 400 58 270-74 420-54V240H0Z" />
        </svg>
      );
    default:
      return <div className={`scene-${layer.kind}`} />;
  }
}

export function SkyLayer({ layer }: { layer: LayerSpec }) {
  const style = depthStyle(layer.depth) as Record<string, string | number>;
  if ('color' in layer) style['--tone'] = layer.color;
  if (layer.kind === 'clouds') style.opacity = layer.opacity;
  return (
    <div className="scene-depth" data-layer={layer.kind} style={style}>
      {content(layer)}
    </div>
  );
}
