const query = new URLSearchParams(location.search);
const rom = query.get('rom') ?? '';
// glide64 (N64) draws a cropped picture on a very large canvas, which a high-density screen produces.
if (query.get('core') === 'parallel_n64') Object.defineProperty(window, 'devicePixelRatio', { value: 1 });
// Every load starts clean: drop ROMs an earlier load stored in the browser.
indexedDB.deleteDatabase('EmulatorJS-roms');
if (rom.startsWith('/builds/')) {
  Object.assign(window, {
    EJS_player: '#game',
    EJS_core: query.get('core'),
    EJS_gameUrl: rom,
    EJS_pathtodata: '/emulatorjs/',
    EJS_language: 'en-US',
    EJS_startOnLoaded: true,
    // It caches a ROM by file name and checks only the size, so two projects' game.z64 collide.
    EJS_disableDatabases: true,
    // The app draws its own touch controls below the picture.
    EJS_defaultOptions: { 'virtual-gamepad': 'disabled' },
    EJS_VirtualGamepadSettings: [],
  });
  const script = document.createElement('script');
  script.src = '/emulatorjs/loader.js';
  document.body.appendChild(script);
}
