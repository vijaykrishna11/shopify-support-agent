import { describe, expect, it } from "vitest";
import { htmlToText } from "../app/lib/html";

describe("htmlToText", () => {
  it("keeps wording and paragraph breaks", () => {
    const html = "<p>Returns are accepted within <strong>30&nbsp;days</strong>.</p><ul><li>Sale items</li><li>Gift cards</li></ul><p>Orders over &euro;150 ship free.</p>";
    expect(htmlToText(html)).toBe("Returns are accepted within 30 days.\n\nSale items\nGift cards\n\nOrders over €150 ship free.");
  });
  it("drops scripts and decodes numeric entities", () => {
    expect(htmlToText("<script>alert(1)</script><p>It&#39;s &#x2013; fine</p>")).toBe("It's – fine");
  });
});
