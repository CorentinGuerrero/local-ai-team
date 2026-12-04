export function journalCapability(getState, readable) {
  return {
    list() {
      return getState().journal.filter(readable()).slice(0, 60)
        .map(({ id, title, date, kind, detail }) => ({ id, title, date, kind, detail }));
    },
  };
}
