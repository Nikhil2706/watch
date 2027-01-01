import * as cheerio from "cheerio";

/** Reading a yearendlists.com list page, kept apart from the fetching so it can be tested. */

export interface ParsedListEntry {
  rank: number;
  title: string;
}

export interface ParsedList {
  listTitle: string;
  entries: ParsedListEntry[];
}

export function parseListPage(html: string): ParsedList | null {
  const $ = cheerio.load(html);
  const listTitle = $(".post-header h2").first().text().trim();
  if (!listTitle) return null;

  const entries: ParsedListEntry[] = [];
  $("ol > li[value]").each((_, li) => {
    const $li = $(li);
    const rank = Number($li.attr("value"));
    // Until late 2026 the title was a link inside .book-title; since then the
    // link is around it and the title is a plain span.
    const title = $li.find(".book-title").first().text().replace(/\s+/g, " ").trim();
    if (Number.isFinite(rank) && title) entries.push({ rank, title });
  });

  return entries.length > 0 ? { listTitle, entries } : null;
}

/** The year whose lists are coming out: until March, still last year's. */
export function yearendlistsYear(now: Date = new Date()): number {
  return now.getMonth() < 2 ? now.getFullYear() - 1 : now.getFullYear();
}
