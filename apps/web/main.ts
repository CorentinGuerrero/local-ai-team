import { createApp, h, render } from 'vue';
import { replaceFields } from './ViewContent';
import ActionDialog from './ActionDialog.vue';
import { registerDialog } from './src/dialog';
import Board from './Board.vue';
import { start } from './src/actions.js';
import { navigation, page, login, loadingError, followChanges, workerWarning } from './navigation';

if (document.getElementById('board')) createApp(Board).mount('#board');
else {
  const dialog = document.getElementById('dialog')!;
  let revision = 0;
  registerDialog(content => render(content ? h(ActionDialog, { key: ++revision, content }) : null, dialog), replaceFields);
  start({ navigation, page, login, loadingError, followChanges, workerWarning });
}
