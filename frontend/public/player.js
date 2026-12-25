const query = new URLSearchParams(location.search);
const rom = query.get('rom') ?? '';
// glide64 (N64) draws a cropped picture on a very large canvas, which a high-density screen produces.
if (query.get('core') === 'parallel_n64') Object.defineProperty(window, 'devicePixelRatio', { value: 1 });
if (rom.startsWith('/builds/')) {
  Object.assign(window, {
    EJS_player: '#game',
    EJS_core: query.get('core'),
    EJS_gameUrl: rom,
    EJS_pathtodata: '/emulatorjs/',
    EJS_language: 'en-US',
    EJS_startOnLoaded: true,
    // The app draws its own touch controls below the picture.
    EJS_defaultOptions: { 'virtual-gamepad': 'disabled' },
    EJS_VirtualGamepadSettings: [],
  });
  const script = document.createElement('script');
  script.src = '/emulatorjs/loader.js';
  document.body.appendChild(script);
}
