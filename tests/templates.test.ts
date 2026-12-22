import { describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES, interpolate, renderBrandedEmail } from "@/lib/email/templates";
import { formatMoney } from "@/lib/money";

describe("email templates", () => {
  it("fills variables and leaves unknown ones blank", () => {
    expect(interpolate("Hi {{first_name}} {{nope}}!", { first_name: "Ana" })).toBe("Hi Ana !");
  });

  it("escapes customer-controlled text in the HTML", () => {
    const r = renderBrandedEmail({
      template: DEFAULT_TEMPLATES.dunning_0,
      vars: { first_name: "<script>alert(1)</script>", business_name: "Acme", amount: "$49.00", sender_name: "Acme" },
      brand: { name: "Acme", color: "#3366FF" },
      button: { label: "Update my card", url: "https://app.test/u/abc" },
    });
    expect(r.html).not.toContain("<script>");
    expect(r.html).toContain("&lt;script&gt;");
    expect(r.html).toContain("https://app.test/u/abc");
    expect(r.html).toContain("#3366FF");
    expect(r.subject).toBe("Your Acme payment didn't go through");
    expect(r.text).toContain("Update my card: https://app.test/u/abc");
  });

  it("ignores an invalid brand colour and a non-https logo", () => {
    const r = renderBrandedEmail({
      template: { subject: "s", body: "b" },
      vars: {},
      brand: { name: "Acme", color: "red;background:url(x)", logoUrl: "javascript:alert(1)" },
    });
    expect(r.html).not.toContain("javascript:");
    expect(r.html).not.toContain("url(x)");
  });

  it("formats money in the invoice currency", () => {
    expect(formatMoney(4900, "usd")).toBe("$49.00");
    expect(formatMoney(5000, "jpy")).toBe("¥5,000");
    expect(formatMoney(1999, "eur")).toBe("€19.99");
  });
});
