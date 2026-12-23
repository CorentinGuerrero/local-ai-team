import { Fragment, h, render, type FunctionalComponent, type VNodeChild } from 'vue';

// Strings are always rendered as text, even when supplied by an agent.
const ViewContent: FunctionalComponent<{ tag?: string; nodes?: VNodeChild }> =
  ({ tag = 'div', nodes }) => h(tag, null, Array.isArray(nodes) ? nodes : [nodes]);

ViewContent.props = ['tag', 'nodes'];
export default ViewContent;

// Replace only the dependent controls, leaving the rest of the form untouched.
export function replaceFields(target: HTMLElement, nodes: VNodeChild) {
  render(null, target);
  target.replaceChildren();
  render(h(Fragment, Array.isArray(nodes) ? nodes : [nodes]), target);
}
