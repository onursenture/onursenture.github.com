const cheerio = require("cheerio");

// Goodreads retired its public shelf RSS feeds on 2026-10-28: every
// /review/list_rss/ URL now returns 404 and the shelf pages ask for a sign in.
// What is still public, signed out:
//   - each shelf's embeddable widget, which lists every currently-reading book
//     with its author, and gives full titles for the read shelf;
//   - the profile, which shows only three currently-reading books and is the
//     fallback if the widget fails;
//   - Year in Books, which lists the books read in a year, oldest first, but
//     without read dates, ratings or reviews, and by short title ("Valve",
//     not "Valve: Handbook for New Employees").
// The read shelf's widget is used for full titles only, since it has no read
// dates and Year in Books decides what was read; if it fails, short titles stay.
// So "Last Read" now shows title and author only; the widget already hides
// the rating, date and review when they're empty.

const BASE_URL = "https://www.goodreads.com";
const READ_LIMIT = 5;
// About one Goodreads request in 40 gets no answer at all; without a timeout
// Node waits minutes for it.
const TIMEOUT_MS = 10_000;
// Turkey has been on UTC+3 all year since 2016; Year in Books is per year in
// Onur's Goodreads time zone, while CI builds run in UTC.
const ISTANBUL_OFFSET_MS = 3 * 60 * 60 * 1000;

module.exports = async function () {
  // The numeric public profile ID for goodreads.com/onur; override with
  // GOODREADS_USER_ID if it ever changes.
  const userId = process.env.GOODREADS_USER_ID || "8143905";
  const year = new Date(Date.now() + ISTANBUL_OFFSET_MS).getUTCFullYear();

  const [currentlyReading, thisYear, readShelf] = await Promise.all([
    fetchCurrentlyReading(userId),
    fetchYearInBooks(userId, year),
    fetchShelfWidget(userId, "read", { num_books: "20", sort: "date_read", order: "d" }),
  ]);
  const fullTitles = new Map(readShelf.map((book) => [book.id, book.title]));

  // Early in a year there may be fewer than five books; top up from last year.
  let read = thisYear;
  if (read.length < READ_LIMIT) {
    read = read.concat(await fetchYearInBooks(userId, year - 1));
  }

  read = read.slice(0, READ_LIMIT).map((book) => {
    const full = fullTitles.get(bookId(book.link));
    // Only add a subtitle; never rename a book.
    return full && full.length > book.title.length && full.startsWith(book.title)
      ? { ...book, title: full }
      : book;
  });

  return { currentlyReading, read };
};

// Every book on the shelf, most recently added first; the profile shows three.
async function fetchCurrentlyReading(userId) {
  const books = await fetchShelfWidget(userId, "currently-reading", {
    num_books: "50",
    sort: "date_added",
    order: "d",
  });
  if (books.length > 0) return books.map(({ title, author, link }) => ({ title, author, link }));
  return fetchCurrentlyReadingFromProfile(userId);
}

async function fetchCurrentlyReadingFromProfile(userId) {
  try {
    const $ = cheerio.load(await fetchTextRetrying(`${BASE_URL}/user/show/${userId}`));
    return $("#currentlyReadingReviews .Updates")
      .map((_, el) => {
        const item = $(el);
        const title = item.find("a.bookTitle").first();
        return {
          title: title.text().trim(),
          author: item.find("a.authorName").first().text().trim(),
          link: absolute(title.attr("href")),
        };
      })
      .get()
      .filter((book) => book.title);
  } catch (e) {
    console.warn("[data] Failed to fetch Goodreads profile:", e.message);
    return [];
  }
}

// Newest first. A year with no books has no cover grid and comes back empty.
async function fetchYearInBooks(userId, year) {
  try {
    const $ = cheerio.load(await fetchTextRetrying(`${BASE_URL}/user/year_in_books/${year}/${userId}`));
    // A sign-in or error page would otherwise read as "no books this year".
    if (!/Year in Books/i.test($("title").text())) {
      throw new Error("unexpected page title");
    }
    const books = $('.bookCovers a[href*="/book/show/"]')
      .map((_, a) => {
        const img = $(a).find("img");
        // alt is "<title> by <author>"; authors don't contain " by ", titles may.
        const alt = (img.attr("alt") || img.attr("title") || "").trim();
        const split = alt.lastIndexOf(" by ");
        return {
          title: split > 0 ? alt.slice(0, split).trim() : alt,
          author: split > 0 ? alt.slice(split + 4).trim() : "",
          link: absolute($(a).attr("href")),
        };
      })
      .get()
      .filter((book) => book.title);
    return books.reverse();
  } catch (e) {
    console.warn(`[data] Failed to fetch Goodreads Year in Books (${year}):`, e.message);
    return [];
  }
}

// A shelf's embeddable widget: a script that assigns its HTML to a
// single-quoted string. Returns [{ id, title, author, link }], or [] on failure.
// The cover image is named by the book ID, which the widget's links (to Onur's
// review) don't carry.
async function fetchShelfWidget(userId, shelf, options) {
  try {
    // Goodreads caches the widget by widget_id, so each build asks with its own.
    const params = new URLSearchParams({ shelf, ...options, widget_id: `build${Date.now()}` });
    const js = await fetchText(`${BASE_URL}/review/custom_widget/${userId}.x?${params}`);
    const literal = js.match(/widget_code\s*=\s*'((?:[^'\\]|\\.)*)'/);
    if (!literal) throw new Error("no widget_code");
    const $ = cheerio.load(literal[1].replace(/\\(.)/g, (_, c) => (c === "n" ? "\n" : c)));
    return $('[class^="gr_custom_each_container"]')
      .map((_, el) => {
        const item = $(el);
        const img = item.find('img[src*="/books/"]');
        const id = ((img.attr("src") || "").match(/\/books\/\d+[a-z]\/(\d+)[._]/) || [])[1];
        const title = (item.find('[class^="gr_custom_title"] a').text() || img.attr("alt") || "").trim();
        return {
          id,
          title,
          author: item.find('[class^="gr_custom_author"] a').first().text().trim(),
          link: id ? `${BASE_URL}/book/show/${id}` : "",
        };
      })
      .get()
      .filter((book) => book.id && book.title);
  } catch (e) {
    console.warn(`[data] Failed to fetch Goodreads ${shelf} widget:`, e.message);
    return [];
  }
}

function bookId(link) {
  return (link.match(/\/book\/show\/(\d+)/) || [])[1];
}

class HttpError extends Error {}

async function fetchText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new HttpError(`HTTP ${res.status}`);
  return res.text();
}

// Tried once more when the request never answered (timeout or dropped
// connection); an HTTP error is an answer and isn't retried. Used for the
// profile and Year in Books; the widget keeps one try, since the profile backs
// it up for currently reading and it only adds subtitles for read.
async function fetchTextRetrying(url) {
  try {
    return await fetchText(url);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    return fetchText(url);
  }
}

function absolute(href) {
  return href ? new URL(href, BASE_URL).toString() : "";
}
