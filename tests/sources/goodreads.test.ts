import { describe, expect, it } from "vitest";
import {
  type Book,
  type Books,
  bookKey,
  booksSchema,
  goodreads,
  mergeBooks,
  parseReadingWidget,
  parseShelfWidget,
  parseYearInBooks,
  yearsToFetch,
} from "@/lib/sources/goodreads";
import { fakeFetch, fixture } from "../helpers/fixtures";

const snapshot = (): Books => booksSchema.parse(JSON.parse(fixture("goodreads-snapshot.json")));
const NOW = new Date("2026-10-29T09:00:00.000Z");

const book = (title: string, fields: Partial<Book> = {}): Book => ({
  title,
  author: "Someone",
  cover: "",
  numRating: 0,
  review: "",
  link: `https://www.goodreads.com/review/show/${title.length}`,
  date: "2026-01-01T00:00:00.000Z",
  readAt: "",
  addedAt: "2026-01-01T00:00:00.000Z",
  ...fields,
});
const cover = (id: number) => `https://i.gr-assets.com/images/S/compressed.photo.goodreads.com/books/1600000000l/${id}._SY345_.jpg`;

describe("parseReadingWidget", () => {
  it("reads every book on the currently-reading shelf, most recently added first", () => {
    const books = parseReadingWidget(fixture("goodreads-widget-currently-reading.js"));
    expect(books.map((b) => b.title)).toEqual([
      "Harry Potter and the Deathly Hallows (Harry Potter, #7)",
      "Educated",
      "Mutluluğun Mimarisi",
      "The Design of Everyday Things",
      "Piranesi",
    ]);
    expect(books[0]).toEqual({
      title: "Harry Potter and the Deathly Hallows (Harry Potter, #7)",
      author: "J.K. Rowling",
      cover: cover(58613224).replace("1600000000l", "1627042661l"),
      numRating: 0,
      review: "",
      link: "https://www.goodreads.com/review/show/8221997918",
      date: "",
      readAt: "",
      addedAt: "",
    });
  });

  it("leaves the cover empty for Goodreads' nophoto placeholder", () => {
    const piranesi = parseReadingWidget(fixture("goodreads-widget-currently-reading.js")).at(-1)!;
    expect(piranesi).toMatchObject({ title: "Piranesi", author: "Susanna Clarke", cover: "" });
  });

  it("accepts an empty shelf", () => {
    const js = "  var widget_code = '  <div class=\\\"gr_custom_container_t1\\\"><\\/div>\\n'";
    expect(parseReadingWidget(js)).toEqual([]);
  });

  it("throws on anything but the widget script (an empty bot challenge, a sign-in page)", () => {
    expect(() => parseReadingWidget("")).toThrow("no widget_code");
    expect(() => parseReadingWidget("<html><title>Sign in</title></html>")).toThrow("no widget_code");
  });
});

describe("parseYearInBooks", () => {
  it("reads title, author, cover and book link of every cover", () => {
    const books = parseYearInBooks(fixture("goodreads-year-2026.html"));
    expect(books.map((b) => b.title).sort()).toEqual([
      "Bonsai",
      "Bozkır",
      "Hacı Komünist",
      "Joseph Müller-Brockman, Pioneer of Swiss Graphic Design",
    ]);
    const bonsai = books.find((b) => b.title === "Bonsai");
    expect(bonsai).toEqual({
      title: "Bonsai",
      author: "Alejandro Zambra",
      cover: "https://i.gr-assets.com/images/S/compressed.photo.goodreads.com/books/1320559832l/3374076.jpg",
      link: "https://www.goodreads.com/book/show/3374076-bonsai",
    });
  });

  it("returns nothing for a year with no books", () => {
    expect(parseYearInBooks("<html><head><title>Onur’s Year in Books</title></head></html>")).toEqual([]);
  });

  it("throws on any other page", () => {
    expect(() => parseYearInBooks("<html><head><title>Sign in</title></head></html>")).toThrow("unexpected title");
  });
});

describe("parseShelfWidget", () => {
  it("reads each book's full title by book id", () => {
    expect(parseShelfWidget(fixture("goodreads-widget-read.js"))).toEqual(
      new Map([
        ["id:13626073", "Valve: Handbook for New Employees"],
        ["id:9740107", "Hacı Komünist"],
        ["id:43815765", "Bozkır: Bir Yolculuk Hikâyesi"],
        ["id:61936179", "Nagasaki'nin Çanları"],
      ]),
    );
  });

  it("throws on anything but the widget script", () => {
    expect(() => parseShelfWidget("<html><title>Sign in</title></html>")).toThrow("no widget_code");
  });
});

describe("bookKey", () => {
  it("matches an RSS-era record and a page entry by the Goodreads book id", () => {
    const stored = snapshot().read.find((b) => b.title === "Hacı Komünist")!;
    const page = parseYearInBooks(fixture("goodreads-year-2026.html")).find((b) => b.title === "Hacı Komünist")!;
    expect(stored.link).toContain("/review/show/");
    expect(bookKey(stored)).toBe(bookKey(page));
    expect(bookKey(page)).toBe("id:9740107");
  });

  it("falls back to title and author without a cover", () => {
    expect(bookKey(book("Piranesi (Piranesi, #1)", { author: "Susanna Clarke", link: "" }))).toBe(
      "title:piranesi|susanna clarke",
    );
  });
});

describe("mergeBooks", () => {
  const reading = () => parseReadingWidget(fixture("goodreads-widget-currently-reading.js"));
  const year = () => parseYearInBooks(fixture("goodreads-year-2026.html"));

  it("keeps every stored read book with its RSS-era fields", () => {
    const merged = mergeBooks({ reading: reading(), yearBooks: year(), previous: snapshot(), now: NOW });
    for (const stored of snapshot().read) expect(merged.read).toContainEqual(stored);
  });

  it("adds a book new to Year in Books as undated", () => {
    const merged = mergeBooks({ reading: reading(), yearBooks: year(), previous: snapshot(), now: NOW });
    expect(merged.read).toHaveLength(4);
    expect(merged.read.find((b) => b.title === "Bonsai")).toEqual({
      title: "Bonsai",
      author: "Alejandro Zambra",
      cover: "https://i.gr-assets.com/images/S/compressed.photo.goodreads.com/books/1320559832l/3374076.jpg",
      numRating: 0,
      review: "",
      link: "https://www.goodreads.com/book/show/3374076-bonsai",
      date: NOW.toISOString(),
      readAt: "",
      addedAt: NOW.toISOString(),
    });
  });

  it("dates a book finished since the last sync to this sync, keeping its stored record", () => {
    const reading = book("Finished", { cover: cover(42), addedAt: "2026-09-01T00:00:00.000Z", date: "2026-09-01T00:00:00.000Z" });
    const merged = mergeBooks({
      reading: [],
      yearBooks: [{ title: "Finished", author: "Someone", cover: cover(42), link: "https://www.goodreads.com/book/show/42" }],
      previous: { currentlyReading: [reading], read: [] },
      now: NOW,
    });
    expect(merged.currentlyReading).toEqual([]);
    expect(merged.read).toEqual([{ ...reading, readAt: NOW.toISOString(), date: NOW.toISOString() }]);
  });

  it("keeps the stored record of each book still on the shelf", () => {
    const merged = mergeBooks({ reading: reading(), yearBooks: year(), previous: snapshot(), now: NOW });
    expect(merged.currentlyReading).toEqual(snapshot().currentlyReading);
  });

  it("drops a book that left the shelf", () => {
    const merged = mergeBooks({ reading: reading().slice(0, 3), yearBooks: [], previous: snapshot(), now: NOW });
    expect(merged.currentlyReading.map((b) => b.title)).toEqual([
      "Harry Potter and the Deathly Hallows (Harry Potter, #7)",
      "Educated",
      "Mutluluğun Mimarisi",
    ]);
  });

  it("dates a book new to the shelf to this sync and puts it first", () => {
    const merged = mergeBooks({
      reading: [book("New", { cover: cover(7), date: "", addedAt: "" }), ...reading()],
      yearBooks: [],
      previous: snapshot(),
      now: NOW,
    });
    expect(merged.currentlyReading[0]).toMatchObject({ title: "New", date: NOW.toISOString(), addedAt: NOW.toISOString() });
    expect(merged.currentlyReading).toHaveLength(6);
  });

  it("keeps at most ten books", () => {
    const shelf = Array.from({ length: 12 }, (_, i) => book(`Book ${i}`, { cover: cover(100 + i), date: "", addedAt: "" }));
    expect(mergeBooks({ reading: shelf, yearBooks: [], previous: null, now: NOW }).currentlyReading).toHaveLength(10);
  });

  it("gives a new book its full title from the shelf widget", () => {
    const merged = mergeBooks({
      reading: [],
      yearBooks: [{ title: "Valve", author: "Valve", cover: cover(13626073), link: "https://www.goodreads.com/book/show/13626073-valve" }],
      fullTitles: parseShelfWidget(fixture("goodreads-widget-read.js")),
      previous: null,
      now: NOW,
    });
    expect(merged.read.map((b) => [b.title, b.author])).toEqual([["Valve: Handbook for New Employees", "Valve"]]);
  });

  it("mends a stored short title, and never renames a book", () => {
    const merged = mergeBooks({
      reading: [],
      yearBooks: [],
      fullTitles: new Map([
        ["id:13626073", "Valve: Handbook for New Employees"],
        ["id:2", "Something Else Entirely"],
      ]),
      previous: {
        currentlyReading: [],
        read: [book("Valve", { cover: cover(13626073) }), book("Kept", { cover: cover(2), date: "2025-01-01T00:00:00.000Z" })],
      },
      now: NOW,
    });
    expect(merged.read.map((b) => b.title)).toEqual(["Valve: Handbook for New Employees", "Kept"]);
  });

  it("orders the read list newest first", () => {
    const merged = mergeBooks({ reading: reading(), yearBooks: year(), previous: snapshot(), now: NOW });
    expect(merged.read.map((b) => b.title)).toEqual([
      "Bonsai",
      "Joseph Müller-Brockman, Pioneer of Swiss Graphic Design",
      "Hacı Komünist",
      "Bozkır: Bir Yolculuk Hikâyesi",
    ]);
  });
});

describe("yearsToFetch", () => {
  it("reads this year, in Istanbul time", () => {
    expect(yearsToFetch(NOW)).toEqual([2026]);
    expect(yearsToFetch(new Date("2026-12-31T21:30:00.000Z"))).toEqual([2027, 2026]);
  });

  it("adds last year in January", () => {
    expect(yearsToFetch(new Date("2027-01-20T12:00:00.000Z"))).toEqual([2027, 2026]);
    expect(yearsToFetch(new Date("2027-02-01T12:00:00.000Z"))).toEqual([2027]);
  });
});

describe("goodreads.fetch", () => {
  const readingUrl = `https://www.goodreads.com/review/custom_widget/8143905.x?shelf=currently-reading&num_books=50&sort=date_added&order=d&widget_id=sync-currently-reading-${NOW.getTime()}`;
  const yearUrl = "https://www.goodreads.com/user/year_in_books/2026/8143905";
  const widgetUrl = `https://www.goodreads.com/review/custom_widget/8143905.x?shelf=read&num_books=100&sort=date_read&order=d&widget_id=sync-read-${NOW.getTime()}`;

  it("merges the reading widget and Year in Books into the stored snapshot", async () => {
    const fetch = fakeFetch({
      [readingUrl]: { body: fixture("goodreads-widget-currently-reading.js") },
      [yearUrl]: { body: fixture("goodreads-year-2026.html") },
    });
    const books = await goodreads.fetch({ fetch, env: {}, previous: snapshot(), now: NOW });
    expect(books.currentlyReading).toHaveLength(5);
    expect(books.read).toHaveLength(4);
  });

  it("retries a Year in Books page that never answered", async () => {
    const routes = fakeFetch({
      [readingUrl]: { body: fixture("goodreads-widget-currently-reading.js") },
      [yearUrl]: { body: fixture("goodreads-year-2026.html") },
    });
    let hung = false;
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === yearUrl && !hung) {
        hung = true;
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      }
      return routes(input, init);
    }) as typeof globalThis.fetch;
    const books = await goodreads.fetch({ fetch, env: {}, previous: snapshot(), now: NOW });
    expect(hung).toBe(true);
    expect(books.read).toHaveLength(4);
  });

  it("reads full titles from the shelf widget", async () => {
    const fetch = fakeFetch({
      [readingUrl]: { body: fixture("goodreads-widget-currently-reading.js") },
      [yearUrl]: { body: fixture("goodreads-year-2026.html") },
      [widgetUrl]: { body: fixture("goodreads-widget-read.js") },
    });
    const previous = snapshot();
    const bozkir = previous.read.find((b) => b.title.startsWith("Bozkır"))!;
    bozkir.title = "Bozkır";
    const books = await goodreads.fetch({ fetch, env: {}, previous, now: NOW });
    expect(books.read.map((b) => b.title)).toContain("Bozkır: Bir Yolculuk Hikâyesi");
  });

  it("keeps Year in Books' titles when the widget fails", async () => {
    const fetch = fakeFetch({
      [readingUrl]: { body: fixture("goodreads-widget-currently-reading.js") },
      [yearUrl]: { body: fixture("goodreads-year-2026.html") },
      [widgetUrl]: { status: 500, body: "" },
    });
    const books = await goodreads.fetch({ fetch, env: {}, previous: null, now: NOW });
    expect(books.read.map((b) => b.title)).toContain("Bozkır");
  });

  it("never asks for the profile, which answers scripts with a bot challenge", async () => {
    const urls: string[] = [];
    const routes = fakeFetch({
      [readingUrl]: { body: fixture("goodreads-widget-currently-reading.js") },
      [yearUrl]: { body: fixture("goodreads-year-2026.html") },
    });
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      urls.push(String(input));
      return routes(input, init);
    }) as typeof globalThis.fetch;
    await goodreads.fetch({ fetch, env: {}, previous: snapshot(), now: NOW });
    expect(urls.some((url) => url.includes("/user/show/"))).toBe(false);
  });

  it("throws when the reading widget fails, so the stored snapshot is kept", async () => {
    const fetch = fakeFetch({
      [readingUrl]: { status: 202, body: "" },
      [yearUrl]: { body: fixture("goodreads-year-2026.html") },
    });
    await expect(goodreads.fetch({ fetch, env: {}, previous: snapshot(), now: NOW })).rejects.toThrow("no widget_code");
  });

  it("throws when a page fails, so the stored snapshot is kept", async () => {
    const fetch = fakeFetch({ [readingUrl]: { body: fixture("goodreads-widget-currently-reading.js") } });
    await expect(goodreads.fetch({ fetch, env: {}, previous: snapshot(), now: NOW })).rejects.toThrow("404");
  });

  // On 2027-01-02 the 2027 page was a 404 for every account checked.
  it.each(["2027-01-01T02:25:00.000Z", "2027-02-10T12:00:00.000Z"])(
    "syncs from last year's page while this year's doesn't exist yet (%s)",
    async (iso) => {
      const now = new Date(iso);
      const fetch = fakeFetch({
        [readingUrl.replace(String(NOW.getTime()), String(now.getTime()))]: {
          body: fixture("goodreads-widget-currently-reading.js"),
        },
        [yearUrl]: { body: fixture("goodreads-year-2026.html") },
      });
      const books = await goodreads.fetch({ fetch, env: {}, previous: snapshot(), now });
      expect(books.currentlyReading).toHaveLength(5);
      expect(books.read).toHaveLength(4);
    },
  );

  it("throws when this year's page fails with anything but a 404", async () => {
    const now = new Date("2027-01-01T02:25:00.000Z");
    const fetch = fakeFetch({
      [readingUrl.replace(String(NOW.getTime()), String(now.getTime()))]: {
        body: fixture("goodreads-widget-currently-reading.js"),
      },
      [yearUrl]: { body: fixture("goodreads-year-2026.html") },
      [yearUrl.replace("2026", "2027")]: { status: 500, body: "" },
    });
    await expect(goodreads.fetch({ fetch, env: {}, previous: snapshot(), now })).rejects.toThrow("500");
  });

  it("throws when nothing has been read, rather than store an empty shelf", async () => {
    const fetch = fakeFetch({
      [readingUrl]: { body: fixture("goodreads-widget-currently-reading.js") },
      [yearUrl]: { body: "<html><head><title>Onur’s Year in Books</title></head></html>" },
    });
    await expect(goodreads.fetch({ fetch, env: {}, previous: null, now: NOW })).rejects.toThrow(
      "goodreads read shelf returned no books",
    );
  });

  it("ignores a stored payload that doesn't validate", async () => {
    const fetch = fakeFetch({
      [readingUrl]: { body: fixture("goodreads-widget-currently-reading.js") },
      [yearUrl]: { body: fixture("goodreads-year-2026.html") },
    });
    const books = await goodreads.fetch({ fetch, env: {}, previous: { nope: true }, now: NOW });
    expect(books.read).toHaveLength(4);
    expect(books.read.every((b) => b.readAt === "")).toBe(true);
  });
});
