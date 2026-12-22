import { defineComponent, Fragment, h, render, type VNodeChild } from 'vue';

// Only application presenters may supply markup. Never compile user text as
// Vue templates. DOM attributes stay inert and Vue can reuse edited fields,
// open details and media nodes across server updates.
function content(node: Node): VNodeChild {
  if (node.nodeType === 3) return node.nodeValue;
  if (node.nodeType !== 1) return null;
  const element = node as Element;
  const tag = element.localName;
  if (tag === 'script') return null;
  const props: Record<string, string> = {};
  for (const { name, value } of element.attributes) {
    if (/^on/i.test(name) || name === 'ref' || name === 'key' || name === 'is') continue;
    // Keep case-sensitive SVG attributes. Force normal HTML attributes for
    // initial form values so a live update doesn't reset a user's draft.
    props['^' + name] = value;
  }
  if (element.id) props.key = element.id;
  else if (element.hasAttribute('data-visual')) props.key = element.getAttribute('data-visual')!;
  return h(tag, props, Array.from(element.childNodes, content));
}

function children(html: string) {
  const template = document.createElement('template');
  template.innerHTML = html;
  return Array.from(template.content.childNodes, content);
}

// Replace a dependent field group without remounting the enclosing form.
// Old controls must be discarded even if the new group has the same inputs.
export function replaceFields(target: HTMLElement, html: string) {
  render(null, target);
  target.replaceChildren();
  render(h(Fragment, children(html)), target);
}

export default defineComponent({
  props: { tag: { type: String, default: 'div' }, html: { type: String, required: true } },
  setup(props) {
    return () => {
      if (import.meta.env.SSR) return h(props.tag, { innerHTML: props.html });
      return h(props.tag, children(props.html));
    };
  },
});
