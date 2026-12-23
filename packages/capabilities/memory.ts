import type { Readable } from './inbox.js';
import type { Services } from '../core/types.js';
import { activeLesson } from '../core/lesson-analysis.js';

export function memoryCapability(getState: Services['getState'], projectNotes: Services['projectNotes'], projectId: string, readable: Readable) {
  return {
    read() {
      const visible = readable();
      return {
        notes: projectNotes(projectId),
        lessons: getState().lessons.filter(item => visible(item) && activeLesson(item))
          .map(({ id, text }) => ({ id, text })),
      };
    },
  };
}
