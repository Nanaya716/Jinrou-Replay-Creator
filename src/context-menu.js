export const textContextTarget = target => !!target?.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])');

export const contextIds = (selection, type, id) => selection.type === type && selection.ids.includes(id) ? [...selection.ids] : [id];

export function createMenu(host, icon) {
  let origin, anchor, position, pages = [];
  const buttons = () => [...host.querySelectorAll('button:not(:disabled)')];
  function close(restoreFocus = false) {
    if (host.hidden) return;
    host.hidden = true;
    anchor?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) origin?.();
    pages = [];
  }
  function fit() {
    host.style.left = Math.max(4, Math.min(position.x, window.innerWidth - host.offsetWidth - 4)) + 'px';
    host.style.top = Math.max(4, Math.min(position.y, window.innerHeight - host.offsetHeight - 4)) + 'px';
  }
  function render() {
    const page = pages.at(-1);
    host.replaceChildren();
    host.scrollTop = 0;
    host.setAttribute('aria-label', page.label);
    if (pages.length > 1) add({ label: '返回', glyph: 'arrow-left', action: () => { pages.pop(); render(); } }, false);
    const title = document.createElement('div');
    title.className = 'menu-title'; title.textContent = page.label; title.setAttribute('aria-hidden', 'true');
    host.append(title);
    for (const item of page.items) {
      if (!item) {
        const separator = document.createElement('div'); separator.className = 'menu-separator'; separator.setAttribute('role', 'separator'); host.append(separator);
      } else add(item);
    }
    fit();
    buttons()[0]?.focus({ preventScroll: true });
  }
  function add(item, command = true) {
    const button = document.createElement('button');
    button.type = 'button'; button.setAttribute('role', 'menuitem'); button.tabIndex = -1;
    button.disabled = !!item.disabled;
    if (item.danger) button.className = 'menu-danger';
    button.innerHTML = icon(item.glyph || 'more');
    const label = document.createElement('span'); label.textContent = item.label;
    const hint = document.createElement('small'); hint.textContent = item.children ? '›' : item.shortcut || '';
    button.append(label, hint);
    if (item.children) button.setAttribute('aria-haspopup', 'menu');
    button.onclick = () => {
      if (item.children) { pages.push({ label: item.label, items: item.children }); render(); }
      else { if (command) close(true); item.action(); }
    };
    host.append(button);
  }
  host.addEventListener('keydown', event => {
    event.stopPropagation();
    const items = buttons(), index = items.indexOf(document.activeElement);
    let next;
    if (event.key === 'ArrowDown') next = (index + 1) % items.length;
    else if (event.key === 'ArrowUp') next = (index - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'Escape') close(true);
    else if (event.key === 'Tab') { close(true); return; }
    else if (event.key === 'ArrowLeft' && pages.length > 1) { pages.pop(); render(); }
    else if (event.key === 'ArrowRight' && document.activeElement?.getAttribute('aria-haspopup') === 'menu') document.activeElement.click();
    else return;
    event.preventDefault();
    if (next !== undefined) items[next]?.focus();
  });
  host.addEventListener('contextmenu', event => event.preventDefault());
  document.addEventListener('pointerdown', event => { if (!host.contains(event.target) && !event.target.closest('[aria-haspopup="menu"]')) close(); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !host.hidden) { event.preventDefault(); event.stopPropagation(); close(true); }
  });
  document.addEventListener('scroll', event => { if (!host.hidden && !host.contains(event.target)) close(); }, true);
  window.addEventListener('resize', () => close());
  window.addEventListener('blur', () => close());
  return {
    close,
    show({ x, y, label, items, returnFocus, trigger }) {
      if (!host.hidden && trigger && anchor === trigger) { close(true); return; }
      close();
      position = { x, y }; origin = returnFocus; anchor = trigger;
      anchor?.setAttribute('aria-expanded', 'true');
      pages = [{ label, items }]; host.hidden = false; render();
    },
  };
}
