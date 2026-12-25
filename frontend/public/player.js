const query = new URLSearchParams(location.search);
const rom = query.get('rom') ?? '';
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
