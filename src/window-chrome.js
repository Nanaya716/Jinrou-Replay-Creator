const bridge = window.replayWindowChrome && window.chrome?.webview;

if (bridge) {
  const controls = document.querySelector('#window-controls');
  const maximize = controls.querySelector('[data-window-command="toggle-maximize"]');
  bridge.addEventListener('message', ({ data }) => {
    if (data?.type !== 'window-state') return;
    const label = data.maximized ? '还原窗口' : '最大化';
    controls.classList.toggle('is-maximized', data.maximized);
    maximize.title = label;
    maximize.setAttribute('aria-label', label);
  });
  for (const button of controls.querySelectorAll('[data-window-command]')) {
    button.addEventListener('click', () => bridge.postMessage('window:' + button.dataset.windowCommand));
  }
  document.documentElement.dataset.windowChrome = '';
  controls.hidden = false;
  bridge.postMessage('window:state');
}
