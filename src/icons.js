const paths = {
  move:'M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4',
  plus: 'M12 5v14M5 12h14', minus:'M5 12h14', x:'M6 6l12 12M6 18 18 6',
  'chevron-down':'m6 9 6 6 6-6', 'chevron-right':'m9 6 6 6-6 6',
  monitor:'M3 4h18v13H3zM8 21h8m-4-4v4', expand:'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5',
  undo:'M8 4 3 9l5 5M3 9h10a7 7 0 0 1 0 14', redo:'m16 4 5 5-5 5m5-5H11a7 7 0 0 0 0 14',
  save:'M4 3h13l4 4v14H3V3zM7 3v6h9V3M7 21v-8h10v8', upload:'M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6',
  play:'M8 4v16l12-8z',pause:'M7 5h3v14H7zM15 5h3v14h-3z',
  volume:'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8m2-11q7 7 0 14', mute:'M3 9h4l5-5v16l-5-5H3zM16 9l6 6m0-6-6 6',
  timeline:'M3 4h18m-18 5h8v3H3zm7 7h11v3H10z', copy:'M8 8h13v13H8zM4 16H3V3h13v1',
  trash:'M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3', layers:'m12 3 10 5-10 5L2 8zm-10 9 10 5 10-5m-20 5 10 5 10-5',
  'arrow-left':'m10 5-7 7 7 7M3 12h18','arrow-right':'m14 5 7 7-7 7M21 12H3','arrow-up':'m5 10 7-7 7 7M12 3v18','arrow-down':'m5 14 7 7 7-7M12 21V3',
  clip:'M3 4h18v13H9l-5 4v-4H3zM7 9h10m-10 4h6', image:'M3 3h18v18H3zM3 17l5-6 4 4 4-5 5 6M7 7h1',
  video:'M3 6h12v12H3zM15 10l6-3v10l-6-3', audio:'M9 17V5l11-2v12M9 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm11-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  text:'M3 5h18m-9 0v15m-5 0h10', portrait:'M8 8a4 4 0 1 0 8 0 4 4 0 1 0-8 0zm-5 13a9 9 0 0 1 18 0',
  name:'M2 5h20v14H2zM6 10h4m3 0h5m-5 4h3',subtitle:'M2 5h20v14H2zM5 11h5m3 0h6M5 15h10',
  eye:'M2 12q10-14 20 0Q12 26 2 12zm7 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0z',
  'eye-off':'M3 3l18 18M10 6q6-3 12 6l-3 3M2 12q4 8 13 6', folder:'M2 5h8l2 3h10v12H2z',
  file:'M5 2h9l5 5v15H5zM14 2v6h5', film:'M3 4h18v16H3zM7 4v16m10-16v16M3 9h4m10 0h4M3 15h4m10 0h4',
  package:'m12 2 10 5v10l-10 5-10-5V7zm0 10v10M2 7l10 5 10-5M7 4l10 6',check:'m4 12 5 5L21 5',
  settings:'M3 7h18m-18 10h18M8 4v6m8 4v6', download:'M12 3v13m-5-5 5 5 5-5M3 16v5h18v-5',
  vote:'M5 10H3v11h18V10h-2M7 10h10M7 3h10v11H7zM10 6l2 2 3-3',
  execution:'m14 3 7 7-4 4-7-7zM10 7l-3 3 7 7 3-3M10 14l-7 7M14 21h8',
  night:'M20 15a9 9 0 0 1-11-11 9 9 0 1 0 11 11zM17 3v4m-2-2h4',
  day:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M7 12a5 5 0 1 0 10 0 5 5 0 1 0-10 0',
  custom:'M3 5h18v14H3zM8 5v14m8-14v14M3 10h5m8 0h5M3 15h5m8 0h5',
  edit:'m3 16 13-13 5 5L8 21l-6 1z', more:'M4 12h1m6 0h1m6 0h1', diamond:'m12 2 10 10-10 10L2 12z',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zm-2 5 7 7', scissors:'M4 5a3 3 0 1 0 6 0 3 3 0 1 0-6 0zm0 14a3 3 0 1 0 6 0 3 3 0 1 0-6 0zM9 7l12 13M9 17 21 4',
};
const aliases = { user:'portrait', users:'portrait', contact:'name', captions:'subtitle', opening:'file', reveal:'name', 'text-cursor':'text', 'locate-fixed':'diamond', type:'text', music:'audio', box:'package', characters:'portrait', library:'folder', sliders:'settings', 'trash-2':'trash', 'panel-right':'settings', 'square-user':'portrait', 'message-square':'clip', 'file-text':'file', 'circle-plus':'plus', cube:'package', grip:'more', 'grip-vertical':'more', 'move-up':'arrow-up', 'move-down':'arrow-down', 'folder-open':'folder', 'list-video':'film', 'chevron-up':'arrow-up' };
export function icon(name, size=16) {
  const d = paths[name] || paths[aliases[name]] || paths.layers;
  const fill = name === 'play' || name === 'pause' ? 'currentColor' : 'none';
  return '<svg width="'+Number(size)+'" height="'+Number(size)+'" viewBox="0 0 24 24" fill="'+fill+'" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+d+'"/></svg>';
}
