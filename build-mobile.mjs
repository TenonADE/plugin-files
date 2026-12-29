// 只内联本地脚本和样式。Web 版外层的 CSP 也从这里读脚本哈希。
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build, transform } from "esbuild";

const target = ["safari15", "chrome100"];
const asset = "../../mobile/assets/files.html";
const js = await build({
  entryPoints: ["src/ui/mobile.ts"], bundle: true, minify: true, write: false,
  plugins: [{
    name: "mobile-highlight",
    setup(build) {
      // 代码和 Markdown 共用一份高亮器，手机不带桌面按需加载的 Shiki 语言包。
      build.onResolve({ filter: /^\.\/highlight\.ts$/ }, () => ({ path: resolve("src/ui/mobile-highlight.ts") }));
    },
  }],
  platform: "browser", target, format: "iife", charset: "utf8",
});
const script = js.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const notices = (await Promise.all(["marked", "highlight.js"].map(async name =>
  name + "\n" + await readFile("node_modules/" + name + "/LICENSE", "utf8")))).join("\n");
const hash = createHash("sha256").update(script).digest("base64");
const csp = `default-src 'none'; connect-src 'none'; img-src blob:; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'`;
const css = (await Promise.all(["panel", "mobile"].map(name => readFile("src/ui/" + name + ".css", "utf8")))).join("\n");
const style = (await transform(css, { loader: "css", minify: true, target, charset: "utf8" })).code;
const html = `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="format-detection" content="telephone=no">
<style>${style}</style></head><body><script>${script}</script><!--${notices}--></body></html>
`;
if (process.argv.includes("--check")) {
  if (html !== await readFile(asset, "utf8")) throw new Error("Run node build-mobile.mjs to refresh the mobile files page");
} else await writeFile(asset, html);
