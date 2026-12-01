export function elements(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function action(label, primary, onClick) {
  const button = elements('button', primary ? 'dialog-primary' : 'dialog-secondary', label);
  button.type = 'button';
  button.onclick = onClick;
  return button;
}
