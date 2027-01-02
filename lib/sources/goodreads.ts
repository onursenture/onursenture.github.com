import * as cheerio from "cheerio";
import { z } from "zod";
import { fetchText, fetchTextRetrying, HttpError, httpUrl } from "./http";
import type { SourceDefinition } from "./types";

// Goodreads retired its public shelf RSS feeds on 2026-10-28: every
// /review/list_rss/ URL now returns 404, and the shelf pages ask for a sign
// in. On 2026-12-14 the profile went behind an AWS WAF bot challenge (an empty
// 202 to any script). What is still public, signed out:
//   - each shelf's embeddable widget: the currently-reading one lists the
//     whole shelf (title, author, cover, review link; no dates), the read one
//     is read only for full titles;
//   - Year in Books, which lists each book read in a year (title, author,
//     cover, book link) but no read dates, and only short titles.
// None lists the whole read shelf, so the read list grows from the stored
// snapshot: books already synced keep their RSS-era fields, and each book
// newly seen in Year in Books is added to them.

// The numeric user ID; this is goodreads.com/onur.
const DEFAULT_USER_ID = "8143905";
const CURRENTLY_READING_LIMIT = 10;
// Turkey has been on UTC+3 all year since 2016. Year in Books is per year, in
// Onur's Goodreads time zone (Istanbul).
const ISTANBUL_OFFSET_MS = 3 * 60 * 60 * 1000;

export const bookSchema = z.object({
  title: z.string(),
  author: z.string(),
  cover: z.string(),
  numRating: z.number(),
  review: z.string(),
  link: z.string(),
  // ISO timestamp: the read date when known, else the shelf-add date (the
  // Life home orders by this).
  date: z.string(),
  // ISO read date, "" when the shelf has none (the archive's "Undated").
  // Defaults keep snapshots stored before Sprint 10 parsing.
  readAt: z.string().default(""),
  // ISO shelf-add date.
  addedAt: z.string().default(""),
});
export const booksSchema = z.object({
  currentlyReading: z.array(bookSchema),
  read: z.array(bookSchema),
});
export type Book = z.infer<typeof bookSchema>;
export type Books = z.infer<typeof booksSchema>;

function yearInBooksUrl(userId: string, year: number): string {
  return `https://www.goodreads.com/user/year_in_books/${year}/${userId}`;
}

function absolute(href: string | undefined): string {
  if (!href) return "";
  try {
    return httpUrl(new URL(href, "https://www.goodreads.com").toString());
  } catch {
    return "";
  }
}

// Goodreads serves small covers (._SY75_, ._SX98_, ._SY475_); ask for 345px
// of height, twice the tallest tile (170px at 2:3) and the same size as the
// film posters.
function upgradeCover(url: string): string {
  return url.replace(/\._S[XY]\d+_/, "._SY345_").replace(/\/s\/[^/]+\//, "/l/");
}

const SERIES_SUFFIX = /\s*\([^()]*#\d+(?:\.\d+)?\)\s*$/;

// One key per book across the RSS-era snapshot and the pages: the Goodreads
// book ID, which every cover URL (/books/<stamp>l/<id>.jpg) and book link
// (/book/show/<id>-slug) carries. Books with no cover fall back to title and
// author.
export function bookKey(book: Pick<Book, "title" | "author" | "cover" | "link">): string {
  const id =
    book.cover.match(/\/books\/\d+[a-z]\/(\d+)[._]/)?.[1] ??
    book.link.match(/\/book\/show\/(\d+)/)?.[1];
  if (id) return `id:${id}`;
  const title = book.title.replace(SERIES_SUFFIX, "").trim().toLowerCase();
  return `title:${title}|${book.author.trim().toLowerCase()}`;
}

export interface YearBook {
  title: string;
  author: string;
  cover: string;
  link: string;
}

// The books on a Year in Books page. A year with no books has no cover grid
// and comes back empty.
export function parseYearInBooks(html: string): YearBook[] {
  const $ = cheerio.load(html);
  if (!/Year in Books/i.test($("title").text())) {
    throw new Error("goodreads Year in Books page has an unexpected title");
  }
  const books = new Map<string, YearBook>();
  $('.bookCovers a[href*="/book/show/"]').each((_, a) => {
    const img = $(a).find("img");
    // alt is "<title> by <author>"; authors don't contain " by ", titles may.
    const alt = (img.attr("alt") ?? img.attr("title") ?? "").trim();
    const split = alt.lastIndexOf(" by ");
    const src = img.attr("src") ?? "";
    const book: YearBook = {
      title: split > 0 ? alt.slice(0, split).trim() : alt,
      author: split > 0 ? alt.slice(split + 4).trim() : "",
      cover: src ? httpUrl(upgradeCover(src)) : "",
      link: absolute($(a).attr("href")),
    };
    if (book.title && book.link) books.set(bookKey(book), book);
  });
  return [...books.values()];
}

// A shelf's embeddable widget, a public script. Goodreads caches the widget
// by widget_id (a reused id once returned the wrong shelf), so each run asks
// each shelf with its own.
function shelfWidgetUrl(userId: string, shelf: string, numBooks: number, sort: string, now: Date): string {
  const params = new URLSearchParams({
    shelf,
    num_books: String(numBooks),
    sort,
    order: "d",
    widget_id: `sync-${shelf}-${now.getTime()}`,
  });
  return `https://www.goodreads.com/review/custom_widget/${userId}.x?${params}`;
}

// The widget is a script that assigns its HTML to a single-quoted string.
function widgetHtml(js: string): cheerio.CheerioAPI {
  const literal = js.match(/widget_code\s*=\s*'((?:[^'\\]|\\.)*)'/)?.[1];
  if (literal === undefined) throw new Error("goodreads shelf widget has no widget_code");
  return cheerio.load(literal.replace(/\\(.)/g, (_, c: string) => (c === "n" ? "\n" : c)));
}

// Year in Books (its cover alt text, which is all it has) names a book by its
// short title, without the subtitle: "Valve", not "Valve: Handbook for New
// Employees". The read shelf's widget has the full title of the last 100
// books read; returns them by book key.
export function parseShelfWidget(js: string): Map<string, string> {
  const $ = widgetHtml(js);
  const titles = new Map<string, string>();
  $('img[src*="/books/"]').each((_, img) => {
    const title = ($(img).attr("alt") ?? "").trim();
    const key = bookKey({ title, author: "", cover: $(img).attr("src") ?? "", link: "" });
    if (title && key.startsWith("id:")) titles.set(key, title);
  });
  return titles;
}

// Every book on the currently-reading shelf, from its widget, most recently
// added first. The widget has no dates: mergeBooks keeps a stored book's and
// dates a new one to the sync that first saw it. An empty shelf is a valid
// widget with no books.
export function parseReadingWidget(js: string): Book[] {
  const $ = widgetHtml(js);
  return $('[class^="gr_custom_each_container"]')
    .map((_, el): Book => {
      const item = $(el);
      const img = item.find("img").first();
      const src = img.attr("src") ?? "";
      const titleLink = item.find('[class^="gr_custom_title"] a').first();
      const review = absolute(titleLink.attr("href") ?? item.find('a[href*="/review/show/"]').attr("href"));
      return {
        title: (titleLink.text() || img.attr("alt") || "").trim(),
        author: item.find('[class^="gr_custom_author"] a').first().text().trim(),
        // Books without a cover get Goodreads' "nophoto" placeholder.
        cover: src.includes("/books/") ? httpUrl(upgradeCover(src)) : "",
        numRating: 0,
        review: "",
        link: review.split("?")[0],
        date: "",
        readAt: "",
        addedAt: "",
      };
    })
    .get()
    .filter((book) => book.title);
}

// The full title for a short one, only when it begins with the short title:
// the widget can add a subtitle but never rename a book.
function fullTitle(title: string, full: string | undefined): string {
  return full && full.length > title.length && full.startsWith(title) ? full : title;
}

function dateValue(iso: string): number {
  const time = iso ? new Date(iso).getTime() : NaN;
  return Number.isNaN(time) ? -Infinity : time;
}

function newestFirst(books: Book[]): Book[] {
  return [...books].sort((a, b) => dateValue(b.date) - dateValue(a.date));
}

export interface MergeInput {
  // The whole currently-reading shelf, from its widget.
  reading: Book[];
  // Every Year in Books page fetched this run (this year, and last year in
  // January).
  yearBooks: YearBook[];
  // Full titles from the shelf widget, by book key; empty when it failed.
  fullTitles?: Map<string, string>;
  previous: Books | null;
  now: Date;
}

// Pure: the new snapshot from this run's pages and the stored one.
export function mergeBooks({ reading, yearBooks, fullTitles = new Map(), previous, now }: MergeInput): Books {
  const nowIso = now.toISOString();
  const previousReading = previous?.currentlyReading ?? [];
  const previousRead = previous?.read ?? [];
  const readingByKey = new Map(previousReading.map((book) => [bookKey(book), book]));

  // Read: everything already stored, plus each Year in Books entry not seen
  // before. A book that moved there from currently-reading was finished
  // between two syncs (a few hours apart), so that sync is its read date.
  // Any other new book has no known read date and goes to "Undated".
  // Stored books get their full title too, which mends the short titles
  // earlier syncs took from Year in Books.
  const readKeys = new Set(previousRead.map(bookKey));
  const read = previousRead.map((book) => {
    const title = fullTitle(book.title, fullTitles.get(bookKey(book)));
    return title === book.title ? book : { ...book, title };
  });
  for (const entry of yearBooks) {
    const key = bookKey(entry);
    if (readKeys.has(key)) continue;
    readKeys.add(key);
    const wasReading = readingByKey.get(key);
    const readAt = wasReading ? nowIso : "";
    const addedAt = wasReading?.addedAt || nowIso;
    read.push({
      title: wasReading?.title || fullTitle(entry.title, fullTitles.get(key)),
      author: wasReading?.author || entry.author,
      cover: wasReading?.cover || entry.cover,
      numRating: 0,
      review: "",
      link: wasReading?.link || entry.link,
      date: readAt || addedAt,
      readAt,
      addedAt,
    });
  }

  // Currently reading: the shelf as the widget lists it, keeping the stored
  // record of each book it already had; a new one is dated to this sync.
  const currentlyReading = newestFirst(
    reading.map(
      (book) => readingByKey.get(bookKey(book)) ?? { ...book, date: book.date || nowIso, addedAt: book.addedAt || nowIso },
    ),
  ).slice(0, CURRENTLY_READING_LIMIT);

  return { currentlyReading, read: newestFirst(read) };
}

// The Year in Books pages to read: this year, plus last year in January so a
// book finished on New Year's Eve isn't missed.
export function yearsToFetch(now: Date): number[] {
  const istanbul = new Date(now.getTime() + ISTANBUL_OFFSET_MS);
  const year = istanbul.getUTCFullYear();
  return istanbul.getUTCMonth() === 0 ? [year, year - 1] : [year];
}

// The Year in Books pages for this run. This year's page is a 404 until
// Goodreads creates it (on 2027-01-02 no account checked had a 2027 page), which means
// no books yet. Last year's page must then load, so that Goodreads retiring
// Year in Books altogether still fails the sync.
async function fetchYearPages(fetch: typeof globalThis.fetch, userId: string, now: Date): Promise<string[]> {
  const fetchYear = (year: number) => fetchTextRetrying(fetch, yearInBooksUrl(userId, year));
  const [year, ...earlier] = yearsToFetch(now);
  const [current, ...rest] = await Promise.all([
    fetchYear(year).catch((e: unknown) => {
      if (e instanceof HttpError && e.status === 404) return null;
      throw e;
    }),
    ...earlier.map(fetchYear),
  ]);
  if (current !== null) return [current, ...rest];
  return rest.length > 0 ? rest : [await fetchYear(year - 1)];
}

export const goodreads: SourceDefinition<Books, "goodreads"> = {
  id: "goodreads",
  intervalMinutes: 180,
  empty: { currentlyReading: [], read: [] },
  schema: booksSchema,
  fetch: async ({ fetch, env, previous, now = new Date() }) => {
    const userId = env.GOODREADS_USER_ID || DEFAULT_USER_ID;
    // Titles are a nicety: a failed read widget leaves Year in Books' short
    // ones rather than failing the sync.
    const titles = fetchText(fetch, shelfWidgetUrl(userId, "read", 100, "date_read", now))
      .then(parseShelfWidget)
      .catch(() => new Map<string, string>());
    // Goodreads sometimes leaves a request unanswered; one retry turns most
    // of those into a normal sync. The read widget isn't retried: it's optional.
    const [readingJs, yearPages] = await Promise.all([
      fetchTextRetrying(fetch, shelfWidgetUrl(userId, "currently-reading", 50, "date_added", now)),
      fetchYearPages(fetch, userId, now),
    ]);
    const stored = booksSchema.safeParse(previous);
    const books = mergeBooks({
      reading: parseReadingWidget(readingJs),
      yearBooks: yearPages.flatMap(parseYearInBooks),
      fullTitles: await titles,
      previous: stored.success ? stored.data : null,
      now,
    });
    // The read shelf is never legitimately empty for this account, so an
    // empty one means a bad response. (Currently-reading may well be empty.)
    if (books.read.length === 0) throw new Error("goodreads read shelf returned no books");
    return books;
  },
  count: (books) => books.currentlyReading.length + books.read.length,
};
