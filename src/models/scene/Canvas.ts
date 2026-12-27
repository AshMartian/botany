export default class Canvas {
  static setCanvas(): HTMLCanvasElement {
    const canvas = document.getElementById('canvas') as HTMLCanvasElement;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    // Once created, Babylon owns the drawing buffer. Direct resize assignments
    // would bypass its resize observable and leave fullscreen HUD textures stretched.
    return canvas;
  }
}
