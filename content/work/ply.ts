import type { ProductPage } from "./types";

// Facts: App Store Connect (app 955954915: 1.0 ready for sale 2015-01-15,
// removed from sale 2018-03-16; 1.1 with Spotify rejected 2015-11-11 under
// guideline 8.5, trademarks and trade dress), orkestra-studios/ply on GitHub
// (created 2013-08-25, README credits the art to Onur), countdo.co (Oct 2014:
// "result of a one day app challenge") and orkestra.co (Dec 2014: "20000+"
// users, Orkestra's own figure). No Live link: it no longer runs; GitHub is a
// then source. Can Bülbül built it (Onur, 2026-12-01).
export const ply: ProductPage = {
  slug: "ply",
  org: "orkestra",
  title: "PLY",
  kind: "music player",
  lead: {
    strong: "PLY.",
    rest: "A minimal music player you control with gestures, for listening while you drive, run or study.",
  },
  intro: "Orkestra's site counted more than 20,000 users by December 2014.",
  facts: [
    { label: "Role", value: "Product, design" },
    { label: "Years", value: "2013–2015" },
    { label: "At", value: "Orkestra Studios" },
    { label: "Platform", value: "iOS" },
  ],
  blocks: [
    {
      kind: "then",
      id: "then",
      year: "2013",
      body: [
        "PLY started in 2013 as a one-day app challenge, and its code went public on GitHub that August.",
        "A rebuilt version reached the App Store in January 2015. A Spotify version followed that autumn, but App Review turned it down under its trademark rule, and PLY left the store in 2018.",
      ],
      sources: [
        { label: "count.do site, 2014", href: "https://web.archive.org/web/20141018090049/http://countdo.co/" },
        { label: "GitHub repository", href: "https://github.com/orkestra-studios/ply" },
        { label: "PLY for Spotify tweet", href: "https://x.com/w00f/status/656095021171654657" },
        { label: "orkestra.co, Dec 2014", href: "https://web.archive.org/web/20141218042901/http://orkestra.co/" },
      ],
    },
    {
      kind: "text",
      id: "what-i-did",
      heading: "What I did",
      body: ["Product and design: the idea, the interface, the icon and the store art. Can Bülbül built it."],
    },
    {
      kind: "images",
      id: "highlights",
      heading: "Highlights",
      columns: 3,
      images: [
        { id: "player", caption: "Player" },
        { id: "spotify", caption: "PLY for Spotify" },
        { id: "icon", caption: "App icon" },
      ],
    },
  ],
};
