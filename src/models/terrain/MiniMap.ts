import { watch } from 'vue';
import { Scene as BabylonScene } from '@babylonjs/core';
import { usePerformanceStore } from '@/stores/performanceStore';
import { useAppStore } from '@/stores/appStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { useNavigationStore } from '@/stores/navigationStore';
import SharedPlayerState from '@/models/playerOnline/SharedPlayerState';
import { entranceMarkers } from '@/models/navigation/EntranceMarkers';
import { miniMapMarker, type MiniMapMarkerPosition } from '@/models/navigation/MiniMapMarkers';
import { projectTerrain } from './PlanetTopology';
import {
  MapDwellRefinement,
  cachedMapRefinementPixels,
  type MapRefinementStage,
} from '@/models/navigation/SurveyOverview';
import { miniMapView } from './MiniMapView';
import { getLiveMapTileAdapter, type LiveMapTile } from '@/models/navigation/LiveMapTileAdapter';
import { useBuildingStore } from '@/stores/buildingStore';
import { getMapRuntimeFrame } from '@/models/navigation/MapRuntimeFrame';
import { worldPosition } from '@/models/machines/Spatial';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { footprintPolygon, rotationYaw } from '@/models/building/FoundationFootprint';
import { hudMapLayout } from './HudMapLayout';
import WorldManager from './WorldManager';
import { AdvancedDynamicTexture, Image, Control, Rectangle, TextBlock, Grid } from '@babylonjs/gui';

interface ProceduralMiniTile {
  frame: Rectangle;
  image?: Image;
  previous?: Image;
  controller?: AbortController;
  data?: LiveMapTile;
  acceptedAt: number;
  fine: boolean;
  hasUnavailable?: boolean;
}
export default class MiniMap {
  private scene: BabylonScene;
  private advancedTexture: AdvancedDynamicTexture;
  private mapContainer: Rectangle;
  private playerMarker: Rectangle;
  private mapGrid: Grid;
  private mapSize: number;
  private enabled = true;
  private refreshVisibility: () => void = () => undefined;
  private lastChart = '';
  private readonly adapter = getLiveMapTileAdapter();
  private proceduralTiles = new Map<string, ProceduralMiniTile>();
  private tileDirty = true;
  private disposed = false;
  private unsubscribeTiles: () => void = () => undefined;
  private footprints: Image | null = null;
  private footprintBitmap: HTMLCanvasElement | null = null;
  private footprintKey = '';
  private refinementView = '';
  private refinementPixels: 64 | 128 | 256 = 64;
  private refinementStage: MapRefinementStage = 'coarse';
  private readonly maxPixels =
    useAppStore().isMobile || usePerformanceStore().quality === 'low' ? 128 : 256;
  private readonly refinement = new MapDwellRefinement((stage, pixels) => {
    this.refinementStage = stage;
    this.refinementPixels = pixels;
    this.tileDirty = true;
    this.lastUpdateTime = 0;
    for (const tile of this.proceduralTiles.values()) tile.controller?.abort();
  }, this.maxPixels);
  private lastChunkX = -1;
  private lastChunkZ = -1;
  private lastUpdateTime = 0;
  private debugText: TextBlock | null = null;
  private markerControls = new Map<string, TextBlock>();
  private lastMarkers = -Infinity;

  constructor(scene: BabylonScene) {
    this.scene = scene;
    const app = useAppStore();
    const mobile = app.isMobile;
    this.mapSize = mobile ? 72 : 152;

    this.unsubscribeTiles = this.adapter.subscribe(() => {
      this.tileDirty = true;
      this.refinement.cancel();
      this.refinementView = '';
      this.lastUpdateTime = 0;
    });
    scene.onDisposeObservable.addOnce(() => {
      this.refinement.cancel();
      this.disposed = true;
      this.unsubscribeTiles();
      for (const tile of this.proceduralTiles.values()) {
        tile.controller?.abort();
        tile.frame.dispose();
      }
      this.proceduralTiles.clear();
      this.markerControls.clear();
      this.footprints = null;
      this.footprintBitmap = null;
    });
    // Create fullscreen UI
    this.advancedTexture = AdvancedDynamicTexture.CreateFullscreenUI('MiniMapUI', true, scene);

    // Create map container
    this.mapContainer = new Rectangle();
    this.mapContainer.name = 'GuidanceMiniMap';
    this.mapContainer.width = this.mapSize + 'px';
    this.mapContainer.height = this.mapSize + 'px';
    this.mapContainer.thickness = 1;
    this.mapContainer.color = '#90b3c5';
    this.mapContainer.background = '#112535';
    this.mapContainer.cornerRadius = mobile ? 12 : 8;
    if (mobile) {
      this.mapContainer.color = '#112535';
      this.mapContainer.background = '#112535';
      this.mapContainer.alpha = 0.85;
    }
    this.mapContainer.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
    this.mapContainer.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.advancedTexture.addControl(this.mapContainer);

    // Keep both desktop and touch map sizes in CSS pixels at every quality scale.
    const engine = scene.getEngine();
    const align = () => {
      const canvas = engine.getRenderingCanvas();
      if (canvas?.clientWidth) this.advancedTexture.idealWidth = canvas.clientWidth;
      const bar = mobile && document.getElementById('top_bar');
      const style = bar && getComputedStyle(bar);
      const insetTop = mobile ? (style ? parseFloat(style.paddingTop) : 8) : 10;
      const right = mobile ? (style ? parseFloat(style.paddingRight) : 12) : 10;
      const handle = mobile
        ? document.querySelector('.touch-hud-handle')?.getBoundingClientRect()
        : undefined;
      const drawer =
        mobile && app.touchNavigationOpen
          ? document.querySelector('.touch-navigation')?.getBoundingClientRect()
          : undefined;
      const visible =
        this.enabled && (!mobile || (app.miniMapExpanded && !app.touchNavigationOpen));
      this.mapContainer.isVisible = visible;
      const layout = hudMapLayout(
        canvas?.clientWidth ?? innerWidth,
        this.mapSize,
        { top: insetTop, right },
        handle
      );
      const top = mobile && handle ? handle.bottom + 8 : layout.top;
      const bottom = mobile
        ? (drawer?.bottom ?? (visible ? top + this.mapSize : (handle?.bottom ?? insetTop)))
        : layout.bottom;
      this.mapContainer.top = top + 'px';
      this.mapContainer.left = -right + 'px';
      // Share CSS pixels with the flowing tool/action dock, including collapsed map/menu states.
      document.body.style.setProperty('--minimap-bottom', bottom + 'px');
      document.body.style.setProperty('--minimap-right', right + 'px');
    };
    this.refreshVisibility = align;
    align();
    const stopLayoutWatch = watch(() => [app.miniMapExpanded, app.touchNavigationOpen], align, {
      flush: 'post',
    });
    const resize = engine.onResizeObservable.add(align);
    const menu = document.querySelector('.touch-dock');
    const menuResize =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(align) : undefined;
    if (menu) menuResize?.observe(menu);
    scene.onDisposeObservable.addOnce(() => {
      stopLayoutWatch();
      menuResize?.disconnect();
      engine.onResizeObservable.remove(resize);
      document.body.style.removeProperty('--minimap-bottom');
      document.body.style.removeProperty('--minimap-right');
    });

    // Create a 3x3 grid for map tiles
    this.mapGrid = new Grid();
    this.mapGrid.width = '100%';
    this.mapGrid.height = '100%';
    for (let i = 0; i < 3; i++) {
      this.mapGrid.addRowDefinition(1 / 3);
      this.mapGrid.addColumnDefinition(1 / 3);
    }
    this.mapGrid.alpha = mobile ? 1 : 0.77;
    this.mapContainer.addControl(this.mapGrid);

    // Create player marker (white dot)
    this.playerMarker = new Rectangle();
    this.playerMarker.width = '10px';
    this.playerMarker.height = '10px';
    this.playerMarker.cornerRadius = 5;
    this.playerMarker.background = '#95edff';
    this.playerMarker.thickness = 1.5;
    this.playerMarker.color = '#071e29';
    this.playerMarker.zIndex = 10; // Ensure it's on top
    this.mapContainer.addControl(this.playerMarker);

    this.footprints = new Image('minimap-building-footprints');
    this.footprints.width = this.footprints.height = '100%';
    this.footprints.stretch = Image.STRETCH_FILL;
    this.footprints.zIndex = 5;
    this.footprints.isPointerBlocker = false;
    this.mapContainer.addControl(this.footprints);

    // Add click handler to open global map
    this.mapContainer.onPointerClickObservable.add(() => {
      // Babylon GUI can retain the pointer's last free position while the
      // browser routes locked clicks to the centre reticle.
      if (document.pointerLockElement) return;
      if (mobile) {
        app.touchNavigationOpen = true;
        return;
      }
      if (window.globalMap) {
        // We'll add an open() method to GlobalMap
        if (typeof window.globalMap.open === 'function') {
          window.globalMap.open();
        }
      }
    });

    // Fill with default colored tiles
    this.createDefaultTiles();
    entranceMarkers(scene);

    // Update on each frame
    scene.onBeforeRenderObservable.add(() => {
      this.updatePlayerPosition();
    });
  }

  private createDefaultTiles(): void {
    // Create a fallback grid of colored tiles for testing
    const colors = [
      '#8B4513',
      '#965C1F',
      '#8B4513', // Row 1
      '#A05717',
      '#AA6A2B',
      '#A05717', // Row 2
      '#8B4513',
      '#965C1F',
      '#8B4513', // Row 3
    ];

    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const rect = new Rectangle();
        rect.background = colors[row * 3 + col];
        rect.thickness = 0.5;
        this.mapGrid.addControl(rect, row, col);
      }
    }
  }

  private updatePlayerPosition(): void {
    // Use the shared player state
    const playerState = SharedPlayerState.getInstance();
    const virtualPos = playerState.getVirtualPosition();

    this.playerMarker.isVisible = !!virtualPos;
    if (!virtualPos) {
      this.setGuidanceMarkers([]);
      return;
    }

    const frame = getMapRuntimeFrame();
    const chart = frame.chart;
    const view = miniMapView(frame.projectGeographic(virtualPos), this.mapSize),
      { chunkX, chunkZ } = view;
    this.playerMarker.left = view.left + 'px';
    this.playerMarker.top = view.top + 'px';

    const refinementView = `${chart}:${chunkX}:${chunkZ}`;
    if (refinementView !== this.refinementView) {
      this.refinementView = refinementView;
      const requests = view.tiles
        .filter((tile) => chart !== 'raster' || tile.valid)
        .map((tile) => ({ chart, x: tile.x, z: tile.z, lod: 0, paint: true }));
      this.refinement.move(
        refinementView,
        cachedMapRefinementPixels(this.adapter, requests, this.maxPixels)
      );
    }
    // Add debug info to minimap
    if (window.terrainManager?.debugMode) {
      // Create or update debug text
      if (!this.debugText) {
        this.debugText = new TextBlock();
        this.debugText.color = 'white';
        this.debugText.fontSize = 10;
        this.debugText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
        this.debugText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
        this.debugText.top = '5px';
        this.debugText.left = '5px';
        this.mapContainer.addControl(this.debugText);
      }

      // Update text with position info
      this.debugText.text = `Pos: ${Math.floor(virtualPos.x)},${Math.floor(
        virtualPos.z
      )}\nChunk: ${chunkX},${chunkZ}`;
    }

    // Update map tiles when player moves to a new chunk, but with rate limiting
    const now = performance.now();
    if (this.mapContainer.isVisible && now - this.lastMarkers >= 200) {
      this.lastMarkers = now;
      const padding = this.mapSize < 100 ? 10 : 12;
      this.mapContainer.metadata = {
        ...this.mapContainer.metadata,
        guidanceChart: chart,
        guidanceMapSize: this.mapSize,
        guidancePadding: padding,
        guidancePlayer: {
          point: { x: virtualPos.x, z: virtualPos.z },
          left: view.left,
          top: view.top,
        },
        guidancePixelUnits: 'CSS pixels relative to container centre',
      };
      const guidance = useGuidanceStore();
      const navigation = useNavigationStore();
      const waypoint = navigation.waypoint;
      const markers: MiniMapMarkerPosition[] = [];
      if (guidance.waypointsVisible && waypoint) {
        const marker = miniMapMarker(
          {
            id: 'waypoint',
            kind: 'waypoint',
            point: waypoint,
            label: navigation.waypointLabel || 'Waypoint',
          },
          virtualPos,
          chart,
          this.mapSize,
          padding
        );
        if (marker) markers.push(marker);
      }
      if (guidance.entrancesVisible) {
        const entrances = entranceMarkers(this.scene)
          .targets()
          .map((target) => miniMapMarker(target, virtualPos, chart, this.mapSize, padding))
          .filter((marker): marker is MiniMapMarkerPosition => marker !== null)
          .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
        markers.push(...entrances.slice(0, this.mapSize < 100 ? 4 : 6));
      }
      this.setGuidanceMarkers(markers);
      this.updateFootprints(chunkX, chunkZ);
    }
    for (const tile of this.proceduralTiles.values()) {
      if (!tile.previous || !tile.image) continue;
      const alpha = Math.min(1, (now - tile.acceptedAt) / 180);
      tile.image.alpha = Math.max(0, alpha);
      if (alpha === 1) {
        tile.previous.dispose();
        tile.previous = undefined;
      }
    }
    if (
      (this.tileDirty ||
        chart !== this.lastChart ||
        chunkX !== this.lastChunkX ||
        chunkZ !== this.lastChunkZ) &&
      now - this.lastUpdateTime > 200
    ) {
      // Tile work is event-driven and rate limited, independent of scene frames.
      this.lastUpdateTime = now;

      this.updateMapTiles(chunkX, chunkZ);
      this.tileDirty = false;
      this.lastChunkX = chunkX;
      this.lastChunkZ = chunkZ;
      this.lastChart = chart;
    }
  }

  private setGuidanceMarkers(markers: MiniMapMarkerPosition[]): void {
    const visible = new Set(markers.map((marker) => marker.id));
    for (const [id, control] of this.markerControls) {
      if (visible.has(id)) continue;
      control.dispose();
      this.markerControls.delete(id);
    }
    for (const marker of markers) {
      let control = this.markerControls.get(marker.id);
      if (!control) {
        control = new TextBlock('guidance_' + marker.id);
        control.width = control.height = this.mapSize < 100 ? '16px' : '20px';
        control.fontSize = this.mapSize < 100 ? 12 : 15;
        control.fontFamily = 'Arial';
        control.outlineWidth = 2;
        control.outlineColor = '#08131c';
        control.isHitTestVisible = false;
        control.zIndex = 11;
        this.mapContainer.addControl(control);
        this.markerControls.set(marker.id, control);
      }
      control.text = marker.edge ? '▲' : marker.kind === 'waypoint' ? '◆' : '▣';
      control.rotation = marker.edge ? marker.rotation : 0;
      control.color = marker.kind === 'waypoint' ? '#ffcf72' : '#84ebff';
      control.left = marker.left + 'px';
      control.top = marker.top + 'px';
      control.metadata = { label: marker.label, kind: marker.kind, edge: marker.edge };
    }
    // Read-only presentation diagnostics: all positions come from canonical targets/actual anchors.
    this.mapContainer.metadata = {
      ...this.mapContainer.metadata,
      guidanceMarkers: markers.map((marker) => ({ ...marker, point: { ...marker.point } })),
      guidanceMarkerCount: markers.length,
    };
  }

  private canvasImage(bitmap: HTMLCanvasElement): Image {
    const image = new Image('procedural-minimap-image');
    image.stretch = Image.STRETCH_FILL;
    image.width = image.height = '100%';
    image.isPointerBlocker = false;
    // GUI Image accepts a canvas through its IImage bridge; no PNG encode/decode round trip.
    image.domImage = Object.assign(bitmap, {
      src: '',
      naturalWidth: bitmap.width,
      naturalHeight: bitmap.height,
      crossOrigin: null,
      referrerPolicy: '',
    });
    return image;
  }
  private tileBitmap(data: LiveMapTile): HTMLCanvasElement | null {
    const bitmap = document.createElement('canvas');
    bitmap.width = data.width;
    bitmap.height = data.height;
    const context = bitmap.getContext('2d');
    if (!context) return null;
    const pixels = context.createImageData(data.width, data.height);
    pixels.data.set(data.rgba);
    context.putImageData(pixels, 0, 0);
    return bitmap;
  }
  private acceptTile(
    tile: ProceduralMiniTile,
    data: LiveMapTile,
    x: number,
    z: number,
    fine: boolean
  ): void {
    if (this.disposed || tile.controller?.signal.aborted || (!fine && tile.fine)) return;
    const hasUnavailable = !!data.unavailable?.some(Boolean);
    if (!data.coverage.native && !data.coverage.overview && !hasUnavailable) return;
    const bitmap = this.tileBitmap(data);
    if (!bitmap) return;
    const cropped = document.createElement('canvas');
    cropped.width = cropped.height = 128;
    const context = cropped.getContext('2d');
    if (!context) return;
    context.drawImage(
      bitmap,
      ((x * 128 - data.bounds.x) / data.bounds.width) * data.width,
      ((z * 128 - data.bounds.z) / data.bounds.height) * data.height,
      (128 / data.bounds.width) * data.width,
      (128 / data.bounds.height) * data.height,
      0,
      0,
      128,
      128
    );
    tile.previous?.dispose();
    if (hasUnavailable) tile.image?.dispose();
    tile.previous = hasUnavailable ? undefined : tile.image;
    tile.image = this.canvasImage(cropped);
    tile.image.alpha = tile.previous ? 0 : 1;
    tile.acceptedAt = performance.now();
    tile.frame.addControl(tile.image);
    tile.data = data;
    tile.hasUnavailable = hasUnavailable;
    tile.fine = fine;
    const visible = [...this.proceduralTiles.values()].filter((row) =>
      this.mapGrid.children.includes(row.frame)
    );
    this.mapContainer.metadata = {
      ...this.mapContainer.metadata,
      refinementStage: this.refinementStage,
      terrainSource: 'procedural-elevation',
      terrainChart: getMapRuntimeFrame().chart,
      projectedCap: getMapRuntimeFrame().chart !== 'raster',
      terrainRevision: Math.max(0, ...visible.map((row) => row.data?.revision ?? 0)),
      terrainKeys: visible.flatMap((row) => (row.data ? [row.data.key] : [])),
      terrainCoverage: visible.reduce(
        (sum, row) => ({
          native: sum.native + (row.data?.coverage.native ?? 0),
          overview: sum.overview + (row.data?.coverage.overview ?? 0),
          missing: sum.missing + (row.data?.coverage.missing ?? 0),
        }),
        { native: 0, overview: 0, missing: 0 }
      ),
      waterMode: 'none',
      surfaceUnavailable: visible.some(row => row.hasUnavailable),
    };
  }
  private updateMapTiles(centerChunkX: number, centerChunkZ: number): void {
    this.mapGrid.children.slice().forEach((child) => this.mapGrid.removeControl(child));
    const chart = getMapRuntimeFrame().chart;
    const view = miniMapView({ x: centerChunkX * 128, z: centerChunkZ * 128 }, this.mapSize);
    const visible = new Set<string>();
    for (const { row, col, x, z, valid } of view.tiles) {
      if (chart === 'raster' && !valid) continue;
      const key = `${chart}:${x}_${z}`;
      visible.add(key);
      const existing = this.proceduralTiles.get(key);
      const tile: ProceduralMiniTile = existing ?? {
        frame: new Rectangle(),
        acceptedAt: 0,
        fine: false,
      };
      if (!existing) {
        tile.frame.thickness = 0;
        tile.frame.background = '#442e23';
        this.proceduralTiles.set(key, tile);
      }
      this.mapGrid.addControl(tile.frame, row, col);
      if (existing && !this.tileDirty && tile.data) continue;
      tile.controller?.abort();
      const controller = new AbortController();
      tile.controller = controller;
      const accept = (data: LiveMapTile, fine: boolean) => {
        if (!controller.signal.aborted && tile.controller === controller)
          this.acceptTile(tile, data, x, z, fine);
      };
      if (this.refinementStage === 'coarse') {
        void this.adapter
          .request(
            { chart, x: Math.floor(x / 4), z: Math.floor(z / 4), lod: 2, pixels: 64, paint: true },
            controller.signal
          )
          .then((data) => accept(data, false))
          .catch(() => undefined);
      } else {
        void this.adapter
          .request(
            { chart, x, z, lod: 0, pixels: this.refinementPixels, paint: true },
            controller.signal
          )
          .then((data) => accept(data, true))
          .catch(() => undefined);
      }
    }
    for (const [key, tile] of this.proceduralTiles) {
      if (visible.has(key)) continue;
      tile.controller?.abort();
      if (this.proceduralTiles.size > 18 || !key.startsWith(chart + ':')) {
        tile.frame.dispose();
        this.proceduralTiles.delete(key);
      }
    }
  }
  private updateFootprints(centerChunkX: number, centerChunkZ: number): void {
    if (!this.footprints) return;
    const sites = useBuildingStore().placedBuildings;
    const originNow = getMapRuntimeFrame().origin;
    const signature =
      `${getMapRuntimeFrame().chart}:${centerChunkX}:${centerChunkZ}:${originNow.x}:${originNow.z}:` +
      sites
        .map(
          (site) =>
            `${site.id}:${site.position.x}:${site.position.z}:${JSON.stringify(site.rotation)}:${JSON.stringify(site.foundationFootprint)}`
        )
        .join('|');
    if (signature === this.footprintKey) return;
    this.footprintKey = signature;
    const bitmap = (this.footprintBitmap ??= document.createElement('canvas'));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    bitmap.width = bitmap.height = Math.ceil(this.mapSize * dpr);
    const ctx = bitmap.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = '#c4f6ff';
    ctx.fillStyle = 'rgba(130,222,248,.25)';
    ctx.lineWidth = 1;
    const origin = getMapRuntimeFrame().origin,
      chart = getMapRuntimeFrame().chart;
    const left = (centerChunkX - 1) * 128,
      top = (centerChunkZ - 1) * 128,
      scale = this.mapSize / 384;
    for (const site of useBuildingStore().placedBuildings) {
      const native = projectTerrain(worldPosition(site, origin), chart);
      if (chart === 'raster')
        native.x +=
          Math.round(((centerChunkX + 0.5) * 128 - native.x) / WorldManager.WORLD_WIDTH) *
          WorldManager.WORLD_WIDTH;
      const bp = BuildRegistry.getById(site.blueprintId),
        radius = bp?.footprintRadius ?? 4.5;
      if (
        native.x + radius < left ||
        native.x - radius > left + 384 ||
        native.z + radius < top ||
        native.z - radius > top + 384
      )
        continue;
      const footprint = site.foundationFootprint ??
        bp?.foundationFootprint ?? {
          shape: 'round' as const,
          width: radius * 2,
          depth: radius * 2,
        };
      const polygon = footprintPolygon(footprint, native.x, native.z, rotationYaw(site.rotation));
      ctx.beginPath();
      polygon.forEach((point, index) => {
        const x = (point.x - left) * scale,
          z = (point.z - top) * scale;
        if (index) ctx.lineTo(x, z);
        else ctx.moveTo(x, z);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    this.footprints.domImage = Object.assign(bitmap, {
      src: '',
      naturalWidth: bitmap.width,
      naturalHeight: bitmap.height,
      crossOrigin: null,
      referrerPolicy: '',
    });
  }

  public getLiveMapDiagnostics() {
    const entries = [...this.proceduralTiles.values()];
    return {
      refinementStage: this.refinementStage,
      pixelCap: this.maxPixels,
      tileCount: entries.length,
      maxTiles: 18,
      retainedBytes: entries.reduce(
        (sum, row) => sum + (row.data ? row.data.rgba.byteLength + row.data.heights.byteLength + (row.data.unavailable?.byteLength ?? 0) : 0),
        0
      ),
      canvasCount:
        entries.reduce((sum, row) => sum + Number(!!row.image) + Number(!!row.previous), 0) +
        Number(!!this.footprintBitmap),
      diagnostics: this.adapter.diagnostics(),
      waterMode: 'none',
    };
  }
  public show(): void {
    this.enabled = true;
    this.refreshVisibility();
  }

  public hide(): void {
    this.enabled = false;
    this.refreshVisibility();
  }
}
