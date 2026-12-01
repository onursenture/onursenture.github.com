import type { ProductPage } from "./types";

// Facts: App Store Connect (app 935298178: 1.0 ready for sale 2014-11-13,
// still on sale) and its store description. Can Bülbül built it (Onur,
// 2026-12-01). No sourced context for a then block.
export const akorlar: ProductPage = {
  slug: "akorlar",
  org: "orkestra",
  title: "Akorlar",
  kind: "chords and lyrics",
  lead: {
    strong: "Akorlar.",
    rest: "Chords and lyrics for Turkish songs, laid out clean enough to play from on iPhone and iPad.",
  },
  intro: "Find a song by artist or title, switch between its versions and keys, and vote for the one that plays best.",
  facts: [
    { label: "Role", value: "Product, design" },
    { label: "Years", value: "2014" },
    { label: "At", value: "Orkestra Studios" },
    { label: "Platform", value: "iOS" },
  ],
  links: [{ label: "App Store", href: "https://apps.apple.com/tr/app/akorlar/id935298178" }],
  blocks: [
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
        { id: "song", caption: "Song" },
        { id: "versions", caption: "Versions and keys" },
        { id: "icon", caption: "App icon" },
      ],
    },
  ],
};
