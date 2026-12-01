/** Places the tiles for each layout. dashboard.css names the grid areas; each tile sits in the area of its id. */
import type { ReactNode } from 'react';
import type { Layout } from '../lib/layout';
import './dashboard.css';

export const TILE_IDS = ['art', 'hourly', 'daily', 'uv', 'wind', 'humidity', 'air', 'sun', 'rainFeels', 'visPressure'] as const;

export type TileId = (typeof TILE_IDS)[number];

export interface DashboardProps {
  layout: Layout;
  /** A null or undefined tile is left out, for example before the forecast arrives. */
  tiles: Record<TileId, ReactNode>;
  footer: ReactNode;
}

export function Dashboard({ layout, tiles, footer }: DashboardProps) {
  return (
    <main className="atm-home" data-layout={layout}>
      {TILE_IDS.map((id) =>
        tiles[id] == null ? null : (
          <div key={id} className="atm-tile" data-tile={id} style={{ gridArea: id }}>
            {tiles[id]}
          </div>
        ),
      )}
      <div className="atm-tile-footer" style={{ gridArea: 'footer' }}>
        {footer}
      </div>
    </main>
  );
}
