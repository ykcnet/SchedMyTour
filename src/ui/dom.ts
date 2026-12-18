type Child = Node | string | number | null | undefined | false;

export interface ElProps {
  class?: string;
  id?: string;
  for?: string;
  type?: string;
  name?: string;
  value?: string | number;
  placeholder?: string;
  min?: string | number;
  max?: string | number;
  step?: string | number;
  required?: boolean;
  disabled?: boolean;
  checked?: boolean;
  selected?: boolean;
  hidden?: boolean;
  title?: string;
  href?: string;
  download?: string;
  target?: string;
  rel?: string;
  accept?: string;
  rows?: number;
  cols?: number;
  list?: string;
  maxlength?: number;
  role?: string;
  dataset?: Record<string, string>;
  onclick?: (ev: MouseEvent) => void;
  onchange?: (ev: Event) => void;
  onsubmit?: (ev: SubmitEvent) => void;
  oninput?: (ev: Event) => void;
  onpointerdown?: (ev: PointerEvent) => void;
  tabindex?: string | number;
  'aria-label'?: string;
  'aria-pressed'?: string;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElProps = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, raw] of Object.entries(props)) {
    const value = raw as unknown;
    if (value === undefined || value === null || value === false) continue;
    if (key === 'dataset') {
      for (const [dk, dv] of Object.entries(value as Record<string, string>)) node.dataset[dk] = dv;
    } else if (key === 'class') {
      node.className = String(value);
    } else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2), value as EventListener);
    } else if (key === 'for' || key === 'list' || key === 'role' || key === 'maxlength') {
      node.setAttribute(key, String(value));
    } else if (key in node) {
      (node as unknown as Record<string, unknown>)[key] = value;
    } else {
      node.setAttribute(key, value === true ? '' : String(value));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : String(child));
  }
  return node;
}
