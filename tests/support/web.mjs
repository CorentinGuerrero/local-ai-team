import { h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { createServer } from 'vite';
import vue from '@vitejs/plugin-vue';

// Render the actual Vue components. No dev server is exposed to the network.
let compiled;
async function components() {
  const bundler = await createServer({ configFile: false, plugins: [vue()], logLevel: 'error',
    server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } });
  try {
    const load = async name => (await bundler.ssrLoadModule('/apps/web/' + name + '.vue')).default;
    return { Dialog: await load('ActionDialog'), Page: await load('WorkspacePage'), Sidebar: await load('Sidebar') };
  } finally { await bundler.close(); }
}

export async function renderDetail(model) {
  const { Page } = await (compiled ??= components());
  return renderToString(h(Page, { screen: model }));
}
export async function renderPage(page, route = '') {
  const { Page } = await (compiled ??= components());
  const { screenFor } = await import('../../dist/apps/web/src/screens.js');
  const { view } = await import('../../dist/apps/web/src/ui.js');
  return renderToString(h(Page, { screen: screenFor(page ?? view.page, route) }));
}
export async function renderSidebar() {
  const { Sidebar } = await (compiled ??= components());
  const { navigationModel } = await import('../../dist/apps/web/src/dashboard.js');
  return renderToString(h(Sidebar, { nav: navigationModel() }));
}

export async function captureDialog() {
  const { Dialog } = await (compiled ??= components());
  const { registerDialog } = await import('../../dist/apps/web/src/dialog.js');
  let current;
  registerDialog(content => { current = content; }, () => { throw new Error('Field updates need a browser'); });
  return () => renderToString(h(Dialog, { content: current }));
}

export function renderNodes(nodes) {
  return renderToString(h('div', null, Array.isArray(nodes) ? nodes : [nodes]));
}
