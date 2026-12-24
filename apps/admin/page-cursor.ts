export type PageCursor = {
  after: string;
  previous?: PageCursor;
  number: number;
};
export function nextPage(after: string, previous?: PageCursor): PageCursor {
  return { after, previous, number: (previous?.number ?? 1) + 1 };
}
export function pageQuery(cursor?: PageCursor) {
  return cursor ? `after=${encodeURIComponent(cursor.after)}` : "offset=0";
}
