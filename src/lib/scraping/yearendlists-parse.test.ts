import assert from "node:assert/strict";
import { test } from "node:test";

import { looksUnreadable, parseCategoryPage, parseListPage, yearendlistsYear } from "./yearendlists-parse.ts";

const page = (items: string) => `<div class="post-header"><h2>Top 10</h2></div><ol>${items}</ol>`;

test("reads the layout of late 2026, with the link around the title", () => {
  const html = page(`<li value="1">
<a class="entry-work" href="/visuals/rose"><div class="book-title">
<span class="entry-title">Rose of Nevada</span>
</div><div class="book-author">Mark Jenkin</div></a></li>
<li value="2"><a class="entry-work" href="/visuals/fjord"><div class="book-title"><span class="entry-title">Fjord</span></div></a></li>`);
  assert.deepEqual(parseListPage(html), {
    listTitle: "Top 10",
    entries: [
      { rank: 1, title: "Rose of Nevada" },
      { rank: 2, title: "Fjord" },
    ],
  });
});

test("still reads the older layout, and gives nothing for a page without a list", () => {
  const html = page(`<li value="3"><div class="book-title"><a href="/visuals/x">Past Lives</a></div><div class="book-author">Celine Song</div></li>`);
  assert.deepEqual(parseListPage(html)?.entries, [{ rank: 3, title: "Past Lives" }]);
  assert.equal(parseListPage(page("")), null);
});

test("January and February still mean last year's lists", () => {
  assert.equal(yearendlistsYear(new Date(2027, 0, 2)), 2026);
  assert.equal(yearendlistsYear(new Date(2027, 2, 1)), 2027);
  assert.equal(yearendlistsYear(new Date(2026, 11, 20)), 2026);
});

test("follows the category's next page, whatever the link's class, and ignores the other columns", () => {
  const html = `<div class="graphical-posts"><div class="graphical-post"><a href="/2026/a-films"><h2>A</h2></a></div></div>
<nav class="pagination"><span class="next"><a rel="next" class="pagination-more-link" href="/category/2026-movies/page/2">More</a></span></nav>
<ul><li class="post-list-item"><a class="post-list-link" href="/2026/b-books">B</a></li></ul>`;
  assert.deepEqual(parseCategoryPage(html), { urls: ["/2026/a-films"], next: "/category/2026-movies/page/2" });
  assert.equal(parseCategoryPage(`<a class="pagination-icon-link" rel="next" href="/x/page/3"></a>`).next, "/x/page/3");
  assert.equal(parseCategoryPage(`<div class="graphical-posts"></div>`).next, null);
});

test("an unranked list is not a page that failed to read", () => {
  assert.equal(looksUnreadable(`<ul><li><div class="book-title">Dao</div></li></ul>`), false);
  assert.equal(looksUnreadable(page(`<li value="1"><p class="new-name">Dao</p></li>`)), true);
  assert.equal(looksUnreadable("<p>nothing</p>"), true);
});
