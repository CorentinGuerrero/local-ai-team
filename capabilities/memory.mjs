import { activeLesson } from '../core/lesson-analysis.mjs';

export function memoryCapability(getState, projectNotes, projectId, readable) {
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
