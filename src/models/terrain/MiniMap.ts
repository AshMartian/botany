import { watch } from 'vue';
import { Scene as BabylonScene } from '@babylonjs/core';
import { useAppStore } from '@/stores/appStore';
import SharedPlayerState from '@/models/playerOnline/SharedPlayerState';
import { miniMapView } from './MiniMapView';
import { hudMapLayout } from './HudMapLayout';
import WorldManager from './WorldManager';
import { AdvancedDynamicTexture, Image, Control, Rectangle, TextBlock, Grid } from '@babylonjs/gui';

export default class MiniMap {
  private scene: BabylonScene;
  private advancedTexture: AdvancedDynamicTexture;
  private mapContainer: Rectangle;
  private playerMarker: Rectangle;
  private mapGrid: Grid;
  private mapSize: number;
  private enabled = true;
  private refreshVisibility: () => void = () => undefined;
  private lastChunkX = -1;
  private lastChunkZ = -1;
  private lastUpdateTime = 0;
  private debugText: TextBlock | null = null;

  constructor(scene: BabylonScene) {
    this.scene = scene;
    const app = useAppStore();
    const mobile = app.isMobile;
    this.mapSize = mobile ? 72 : 152;

    // Create fullscreen UI
    this.advancedTexture = AdvancedDynamicTexture.CreateFullscreenUI('MiniMapUI');

    // Create map container
    this.mapContainer = new Rectangle();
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

    if (!virtualPos) return;

    const view = miniMapView(virtualPos, this.mapSize),
      { chunkX, chunkZ } = view;
    this.playerMarker.left = view.left + 'px';
    this.playerMarker.top = view.top + 'px';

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
    if (
      (chunkX !== this.lastChunkX || chunkZ !== this.lastChunkZ) &&
      now - this.lastUpdateTime > 1000
    ) {
      // Limit updates to once per second
      this.lastUpdateTime = now;

      this.updateMapTiles(chunkX, chunkZ);
      this.lastChunkX = chunkX;
      this.lastChunkZ = chunkZ;
    }
  }

  private updateMapTiles(centerChunkX: number, centerChunkZ: number): void {
    // console.log(`MiniMap: Updating tiles around chunk (${centerChunkX}, ${centerChunkZ})`);

    // Clear grid
    this.mapGrid.children.slice().forEach((child) => {
      this.mapGrid.removeControl(child);
    });

    // Edge neighbours remain empty; never shift the center image away from its marker.
    const view = miniMapView(
      { x: centerChunkX * WorldManager.chunkSize, z: centerChunkZ * WorldManager.chunkSize },
      this.mapSize
    );
    for (const { row, col, x: chunkX, z: chunkZ, valid: isValidChunk } of view.tiles) {
      const tileContainer = new Rectangle();
      tileContainer.thickness = 0;
      tileContainer.background = isValidChunk ? '#80472c' : '#112535';
      this.mapGrid.addControl(tileContainer, row, col);
      if (isValidChunk) {
        // FIXED: Use correct URL format - respect the heightmap URL pattern
        // Following the pattern from TerrainChunk.fetchHeightmapData
        // patch_Z_X.raw where Z is vertical (0-71) and X is horizontal (0-143)
        const imageUrl = `https://ashmartian.com/mars/patch_${chunkZ}_${chunkX}_color.jpg`;

        // Create image
        const tileImage = new Image(`map_tile_${chunkX}_${chunkZ}`, imageUrl);
        tileImage.stretch = Image.STRETCH_FILL;
        tileImage.width = '100%';
        tileImage.height = '100%';

        // Add image to container
        tileContainer.addControl(tileImage);
      }
    }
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
