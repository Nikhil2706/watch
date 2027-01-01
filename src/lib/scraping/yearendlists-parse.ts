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

/**
 * Whether a page that parsed to nothing should have held something: it has
 * numbered entries but no titles were found in them, or no titles at all. An
 * unranked list (titles, no numbers) is left out on purpose and is not this.
 */
export function looksUnreadable(html: string): boolean {
  const $ = cheerio.load(html);
  return $("ol > li[value]").length > 0 || $(".book-title").length === 0;
}

/**
 * A category page's list links and the path of the page after it. Scoped to
 * the posts themselves: the page also links to other kinds of list (books,
 * albums) in its navigation and "trending" columns.
 */
export function parseCategoryPage(html: string): { urls: string[]; next: string | null } {
  const $ = cheerio.load(html);
  const urls: string[] = [];
  $(".graphical-posts .graphical-post a[href^='/']").each((_, el) => {
    const href = $(el).attr("href");
    if (href) urls.push(href);
  });
  // By rel alone: the link's class changed in late 2026, and looking for the
  // old one stopped every run at the first page.
  return { urls, next: $("a[rel='next'][href^='/']").first().attr("href") ?? null };
}

/** The year whose lists are coming out: until March, still last year's. */
export function yearendlistsYear(now: Date = new Date()): number {
  return now.getMonth() < 2 ? now.getFullYear() - 1 : now.getFullYear();
}
