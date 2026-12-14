import { describe, expect, test } from "vitest";
import { buildLevelDocument, CodeTooLargeError, sanitizeCss, sanitizeHtml } from "./level-document";

// Anti-cheat: the player's half can't draw by itself or load anything.
describe("sanitizeHtml (player writes HTML, CSS is hidden)", () => {
  test("strips <style>, <link>, <script> and style attributes", () => {
    const out = sanitizeHtml(
      '<style>.a{color:red}</style><link rel="stylesheet" href="x.css"><script>alert(1)</script>' +
        '<div class="gift" style="background:red" onclick="x()"><span id="s" style="color:red">hi</span></div>',
    );
    expect(out).toBe('<div class="gift"><span id="s">hi</span></div>');
  });

  test("drops elements that can paint on their own", () => {
    const out = sanitizeHtml(
      '<img src="data:image/png;base64,AAA"><svg><rect fill="red"/></svg><canvas></canvas>' +
        '<table bgcolor="red"><tr><td>x</td></tr></table><iframe src="x"></iframe><div class="box"></div>',
    );
    expect(out).not.toMatch(/img|svg|rect|canvas|table|bgcolor|iframe/);
    expect(out).toContain('<div class="box"></div>');
  });

  test("an unterminated or quote-tricked tag becomes text", () => {
    // Escaped to text: no element with a style attribute survives.
    expect(sanitizeHtml('<div class="a" style="x"')).toBe('&lt;div class="a" style="x"');
    const out = sanitizeHtml("<div class='a\" style=\"background:red'>x</div>");
    // The would-be style attribute is stuck inside the class value as text.
    expect(out).toBe('<div class="a&quot; style=&quot;background:red">x</div>');
  });
});

describe("sanitizeCss (player writes CSS)", () => {
  test("can't break out of <style> or load images", () => {
    const out = sanitizeCss(
      '</style><img src=x>.a{background:url(data:image/png;base64,AAA)} .b{background-image:image-set("x.png" 1x)} @import "y.css";',
    );
    expect(out).not.toContain("</style");
    expect(out).not.toMatch(/url\s*\(/i);
    expect(out).not.toMatch(/image-set\s*\(/i);
    expect(out).not.toMatch(/@import/i);
  });
});

test("code over 20 KB is refused", () => {
  expect(() =>
    buildLevelDocument({ playerWrites: "css", playerCode: "a".repeat(21 * 1024), serverCode: "", background: "#000000" }),
  ).toThrow(CodeTooLargeError);
});
