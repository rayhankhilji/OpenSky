// Imagery overlay that rasterises OSM roads, aprons and taxiways (in the worker) on top of the
// satellite imagery. Being imagery, it drapes perfectly on any terrain LOD and costs nothing per
// frame once loaded.
import * as Cesium from 'cesium';
import { OSM_ATTRIBUTION, type RasterLayers } from './shared';
import type { WorkerPool } from './workerPool';

const TILE = 512;
const MAX_IN_FLIGHT = 6;

let empty: HTMLCanvasElement | null = null;
const emptyTile = () => {
  if (!empty) {
    empty = document.createElement('canvas');
    empty.width = empty.height = 1;
  }
  return empty;
};

export class OsmOverlayProvider {
  readonly tilingScheme = new Cesium.WebMercatorTilingScheme();
  readonly rectangle = this.tilingScheme.rectangle;
  readonly tileWidth = TILE;
  readonly tileHeight = TILE;
  readonly maximumLevel = 18;
  readonly minimumLevel = 0;
  readonly tileDiscardPolicy = undefined;
  readonly errorEvent = new Cesium.Event();
  readonly credit = new Cesium.Credit(OSM_ATTRIBUTION, false);
  readonly proxy = undefined;
  readonly hasAlphaChannel = true;
  private inFlight = 0;
  tilesDrawn = 0;

  constructor(
    private pool: WorkerPool,
    readonly layers: RasterLayers,
    private minLevel = 12,
  ) {}

  getTileCredits(): Cesium.Credit[] {
    return [];
  }

  requestImage(x: number, y: number, level: number): Promise<HTMLCanvasElement | ImageBitmap> | undefined {
    if (level < this.minLevel) return Promise.resolve(emptyTile());
    if (this.inFlight >= MAX_IN_FLIGHT) return undefined; // Cesium retries next frame
    this.inFlight++;
    return this.pool
      .raster(level, x, y, TILE, this.layers)
      .then((bmp) => {
        if (bmp) this.tilesDrawn++;
        return bmp ?? emptyTile();
      })
      .catch(() => emptyTile())
      .finally(() => this.inFlight--);
  }

  pickFeatures(): undefined {
    return undefined;
  }
}
