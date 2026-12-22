import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";

// 语言包的文件名带摘要，不清掉旧的会一直堆积。
await rm("package", { recursive: true, force: true });
await mkdir("package/ui", { recursive: true });

const main = { platform: "node", target: "node24", format: "esm", bundle: true, logLevel: "info" };
await build({ ...main, entryPoints: ["src/main.ts"], outfile: "package/dist/main.mjs" });
const { metafile } = await build({
  entryPoints: { panel: "src/ui/panel.ts" }, outdir: "package/ui", chunkNames: "chunks/[name]-[hash]",
  platform: "browser", target: "chrome140", format: "esm", bundle: true, splitting: true, minify: true,
  metafile: true, logLevel: "warning",
});
await copyFile("tenon-plugin.json", "package/tenon-plugin.json");
await copyFile("LICENSE", "package/LICENSE");
await copyFile("src/ui/index.html", "package/ui/index.html");
await copyFile("src/ui/panel.css", "package/ui/panel.css");

// 打包进来的第三方代码要带上各自的许可证。
const packages = new Set(Object.keys(metafile.inputs).flatMap(path => /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(path)?.[1] ?? []));
const notices = await Promise.all([...packages].sort().map(async directory => {
  const { name, version, license } = JSON.parse(await readFile(join(directory, "package.json"), "utf8"));
  const file = (await readdir(directory)).find(entry => /^licen[cs]e/i.test(entry));
  return `${name} ${version} (${license})\n\n${file ? await readFile(join(directory, file), "utf8") : ""}`;
}));
await writeFile("package/THIRD-PARTY-NOTICES.txt", notices.join("\n" + "-".repeat(72) + "\n"));
