declare module 'manifold-3d/manifold.js' {
  export interface ManifoldModule {
    Manifold: typeof import('manifold-3d').Manifold;
    Mesh: typeof import('manifold-3d').Mesh;
    setup(): void;
  }
  export default function createManifold(options?: {
    wasmBinary?: Uint8Array;
    locateFile?: (path: string) => string;
  }): Promise<ManifoldModule>;
}

declare module '*.wasm?url' {
  const url: string;
  export default url;
}
