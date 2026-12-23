import type { Readable } from './inbox.js';
import type { Services } from '../core/types.js';
export function journalCapability(getState: Services['getState'], readable: Readable) {
  return {
    list() {
      return getState().journal.filter(readable()).slice(0, 60)
        .map(({ id, title, date, kind, detail }) => ({ id, title, date, kind, detail }));
    },
  };
}
