// 在真实 daemon 和桌面端里打开面板。须在 desktop 仓的目录下运行，见 README。
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import { expect, test, type ElectronApplication, type Page } from "../../../../desktop/node_modules/@playwright/test/index.mjs";
import { freePort, launchDesktop, openAddComputer, startDaemon, stop, tenon } from "../../../../desktop/e2e/desktop";

const root = resolve(import.meta.dirname, "../..");
const shots = join(tmpdir(), "tn-w2-files");
const key = process.platform === "darwin" ? "Meta" : "Control";

function png(size: number) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4), crc = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.from([0, 0, 0, size, 0, 0, 0, size, 8, 2, 0, 0, 0]);
  const pixels = Buffer.concat(Array.from({ length: size }, (_, y) => Buffer.from([0, ...Array.from({ length: size }, (_, x) => [x * 2, y * 2, 200]).flat()])));
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
}

const readme = `---
name: sample
---

# 示例项目

一个用来**试用文件面板**的项目，见 [长文件](src/deep/long.ts#L42)、[用法](#用法) 和 [官网](https://example.com)。

<script>document.body.dataset.pwned = "script"</script>
<img src="x" onerror="document.body.dataset.pwned = 'onerror'">
<iframe src="https://example.com"></iframe>
<a href="javascript:document.body.dataset.pwned = 'href'">危险链接</a>

![图标](assets/logo.png) ![徽章](https://example.com/badge.svg)

| 命令 | 作用 |
| --- | --- |
| \`pnpm dev\` | 启动开发服务器 |
| \`pnpm test\` | 运行测试 |

- [x] 已完成
- [ ] 待办

\`\`\`ts
export const answer: number = 42;
\`\`\`

${"占位的一段文字。\n\n".repeat(40)}

## 用法

结束。
`;

function prepare(home: string, name: string) {
  const project = join(home, name);
  const put = (path: string, content: string | Buffer) => {
    mkdirSync(dirname(join(project, path)), { recursive: true });
    writeFileSync(join(project, path), content);
  };
  put("README.md", readme);
  put(".gitignore", "node_modules/\n");
  put("package.json", '{\n  "name": "sample",\n  "private": true\n}\n');
  put("node_modules/lib/index.js", "");
  put("assets/logo.png", png(96));
  put("assets/shape.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><circle cx="40" cy="40" r="36" fill="tomato"/></svg>');
  put("src/deep/long.ts", Array.from({ length: 5000 }, (_, n) => `export const value${n + 1}: string = "line ${n + 1}"; // 注释`).join("\n"));
  put("src/main.py", "def main():\n    print('hello')\n");
  put("empty.txt", "");
  put("data.bin", Buffer.from([0, 1, 2, 3]));
  put("huge.log", "x".repeat(3 * 1024 * 1024));
  put("long.txt", "一行普通的文字，用来凑大小。\n".repeat(45_000));
  put("minified.js", "var a=1;".repeat(60_000));
  for (let n = 0; n < 5000; n++) put(`many/item-${n}.txt`, "");
  symlinkSync("/etc/hosts", join(project, "hosts-link"));
  symlinkSync("src", join(project, "src-link"));
  execFileSync("git", ["init", "-q"], { cwd: project });
  tenon(home, "project", "add", project);
  return project;
}

function install(home: string) {
  for (const [id, path] of [["files", join(root, "package")], ["opener", join(root, "test/e2e/opener")]] as const) {
    tenon(home, "plugin", "install", path, "--yes");
    tenon(home, "plugin", "enable", id);
  }
}

async function run(use: (start: () => Promise<Page>, home: string, app: () => ElectronApplication) => Promise<void>) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "tn-files-")));
  const sockets = new Set<Socket>();
  const owner = createServer(socket => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  }).listen(join(home, "owner.sock"));
  await once(owner, "listening");
  let app: ElectronApplication | undefined;
  try {
    await use(async () => {
      await app?.close();
      app = await launchDesktop(home, home);
      const page = await app.firstWindow();
      page.setDefaultTimeout(8_000);
      return page;
    }, home, () => app!);
  } finally {
    await app?.close();
    const closed = once(owner, "close");
    owner.close();
    for (const socket of sockets) socket.end();
    await closed;
    rmSync(home, { recursive: true, force: true });
  }
}

const side = (page: Page) => page.getByRole("complementary", { name: "右侧边栏" });
const web = (page: Page) => side(page).getByRole("tabpanel").filter({ visible: true }).frameLocator("iframe");
const item = (page: Page, name: string) => web(page).getByRole("treeitem", { name, exact: true });
const shot = (page: Page, name: string) => page.screenshot({ path: join(shots, name + ".png"), scale: "css", animations: "disabled" });
const scrollTop = (page: Page, selector: string) => web(page).locator(selector).evaluate(element => element.scrollTop);

async function openPanel(page: Page, project = "sample") {
  await expect(page.getByRole("navigation").getByText(project)).toBeVisible();
  await page.keyboard.press(`${key}+Backslash`);
  await side(page).getByRole("button", { name: "文件", exact: true }).click();
  await expect(item(page, "README.md")).toBeVisible();
}

test("浏览、预览、查找、自动刷新和恢复", async () => {
  await run(async (start, home, app) => {
    const project = prepare(home, "sample");
    const daemon = await startDaemon(home);
    try {
      install(home);
      let page = await start();
      await openPanel(page);
      await expect(item(page, "node_modules")).toHaveCount(0);
      await shot(page, "tree");
      await web(page).getByRole("button", { name: "显示已忽略的文件" }).click();
      await expect(item(page, "node_modules")).toBeVisible();
      await expect(item(page, ".git")).toBeVisible();
      await shot(page, "tree-all");
      await web(page).getByRole("button", { name: "显示已忽略的文件" }).click();

      // 指向目录外的链接打不开，目录内的可以展开。
      await item(page, "hosts-link").click({ force: true });
      await expect(web(page).locator("body")).toHaveAttribute("data-view", "tree");
      await item(page, "src-link").click();
      await expect(item(page, "main.py")).toBeVisible();
      await item(page, "src-link").click();

      // 大目录只渲染看得见的行。
      await item(page, "many").click();
      await expect(item(page, "item-3.txt")).toBeVisible();
      expect(await web(page).getByRole("treeitem").count()).toBeLessThan(80);
      await web(page).locator("#tree").evaluate(element => { element.scrollTop = 60_000; });
      await expect(item(page, "item-2310.txt")).toBeVisible();
      // 上方增加文件时，正在看的行不动。
      const before = await item(page, "item-2310.txt").boundingBox();
      writeFileSync(join(project, "many/item-1-new.txt"), "");
      writeFileSync(join(project, "many/item-1-new2.txt"), "");
      await expect.poll(() => scrollTop(page, "#tree")).toBeGreaterThan(60_000);
      expect((await item(page, "item-2310.txt").boundingBox())!.y).toBeCloseTo(before!.y, 0);
      await web(page).getByRole("button", { name: "全部收起" }).click();

      // 各种不能预览的文件给出说明。
      const back = web(page).getByRole("button", { name: "返回文件列表" });
      for (const [name, text] of [["data.bin", "无法预览这种文件"], ["huge.log", "文件太大，无法预览"], ["empty.txt", "空文件"]] as const) {
        await item(page, name).click();
        await expect(web(page).getByText(text)).toBeVisible();
        if (name === "huge.log") await shot(page, "large");
        await back.click();
      }
      const started = Date.now();
      await item(page, "long.txt").click();
      await expect(web(page).locator(".numbers").last()).toContainText("45000");
      expect(Date.now() - started).toBeLessThan(3000);
      await back.click();
      await item(page, "minified.js").click();
      await expect(web(page).locator(".code pre").filter({ hasText: "var a=1;" })).toContainText("…");
      await back.click();
      await item(page, "assets").click();
      await item(page, "logo.png").click();
      await expect(web(page).getByText("96 × 96")).toBeVisible();
      await shot(page, "image");
      await back.click();
      await item(page, "shape.svg").click();
      await expect(web(page).getByText("80 × 80")).toBeVisible();
      await web(page).getByRole("button", { name: "源码" }).click();
      await expect(web(page).locator(".code")).toContainText("<circle");
      await web(page).getByRole("button", { name: "预览" }).click();
      await back.click();

      // 查找。
      const search = web(page).getByRole("textbox", { name: "按文件名查找" });
      await search.fill("long.ts");
      await expect(web(page).getByRole("option")).toHaveCount(1);
      await search.fill("item 23");
      await expect(web(page).getByRole("status").filter({ hasText: "只显示前 100 个" })).toBeVisible();
      await shot(page, "find");
      await search.fill("main.p");
      await expect(web(page).getByRole("option", { name: "main.py" })).toBeVisible();
      await search.press("Enter");
      await expect(web(page).locator(".code")).toContainText("print('hello')");
      await expect(web(page).locator(".code pre span").first()).toBeVisible();

      // 复制。
      const clipboard = () => app().evaluate(({ clipboard }) => clipboard.readText());
      const kept = await clipboard();
      await web(page).getByRole("button", { name: "复制路径" }).click();
      await expect.poll(clipboard).toBe("src/main.py");
      await web(page).getByRole("button", { name: "复制内容" }).click();
      await expect.poll(clipboard).toContain("def main():");
      await app().evaluate(({ clipboard }, text) => clipboard.writeText(text), kept);

      // 内容变化、删除和恢复都会跟上。
      appendFileSync(join(project, "src/main.py"), "    print('again')\n");
      await expect(web(page).locator(".code")).toContainText("again");
      unlinkSync(join(project, "src/main.py"));
      await expect(web(page).getByText("找不到这个文件")).toBeVisible();
      writeFileSync(join(project, "src/main.py"), "restored = True\n");
      await expect(web(page).locator(".code")).toContainText("restored");
      await back.click();
      await search.press("Escape");
      await expect(item(page, "main.py")).toBeVisible();

      // 交给面板打开的文件，定位到行。
      await side(page).getByRole("button", { name: "打开面板" }).click();
      await page.getByRole("menuitem", { name: "Links" }).click();
      const links = side(page).getByRole("list", { name: "Links" });
      await links.getByRole("button", { name: "line" }).click();
      await expect(web(page).locator(".mark")).toBeInViewport();
      const [mark, first] = [await web(page).locator(".mark").boundingBox(), await web(page).locator(".body").boundingBox()];
      expect(mark!.y).toBeGreaterThan(first!.y);
      await expect(web(page).locator(".name")).toHaveText("long.ts");
      await expect(web(page).locator(".block").nth(24).locator("pre span").first()).toBeAttached();
      await shot(page, "line");
      const top = await scrollTop(page, ".body");
      expect(top).toBeGreaterThan(48_000);

      // 前面没变的部分保留，位置不动。
      appendFileSync(join(project, "src/deep/long.ts"), "\nexport const added = 1;");
      await expect(web(page).locator(".code")).toContainText("added");
      expect(await scrollTop(page, ".body")).toBe(top);

      // 切换标签后滚动位置还在。
      await side(page).getByRole("tab", { name: "Links" }).click();
      await side(page).getByRole("tab", { name: "文件" }).click();
      await expect.poll(() => scrollTop(page, ".body")).toBe(top);

      // 刷新窗口后恢复文件、位置和展开的目录。
      await page.waitForTimeout(500);
      await page.reload();
      await expect.poll(() => scrollTop(page, ".body").catch(() => -1)).toBe(top);
      await back.click();
      await expect(item(page, "long.ts")).toBeVisible();
      await expect(item(page, "long.ts")).toHaveAttribute("aria-selected", "true");

      // Markdown 按行打开时显示源码。文件变化、重载窗口后仍是源码和那一行，手动切换后才清除。
      await side(page).getByRole("tab", { name: "Links" }).click();
      await links.getByRole("button", { name: "readme" }).click();
      const mark80 = web(page).locator(".mark");
      const source = web(page).getByRole("button", { name: "源码" });
      await expect(mark80).toBeInViewport();
      await expect(source).toHaveAttribute("aria-pressed", "true");
      const place = async () => ({ top: await scrollTop(page, ".body"), mark: await mark80.evaluate(element => (element as HTMLElement).style.top) });
      const at80 = await place();
      expect(at80.mark).toBe("1588px");
      appendFileSync(join(project, "README.md"), "\n保存过一次\n");
      await expect(web(page).locator(".code")).toContainText("保存过一次");
      expect(await place()).toEqual(at80);
      await page.waitForTimeout(500);
      await page.reload();
      await expect(mark80).toBeInViewport();
      await expect(source).toHaveAttribute("aria-pressed", "true");
      expect(await place()).toEqual(at80);
      await web(page).getByRole("button", { name: "预览" }).click();
      await expect(web(page).locator(".markdown")).toBeVisible();
      appendFileSync(join(project, "README.md"), "\n又保存一次\n");
      await expect(web(page).locator(".markdown")).toContainText("又保存一次");
      await source.click();
      await expect(web(page).locator(".code")).toBeVisible();
      await expect(mark80).toHaveCount(0);
      await web(page).getByRole("button", { name: "预览" }).click();

      for (const [name, text] of [["outside", "这个文件不在当前对话的目录里"], ["gone", "找不到这个文件"]] as const) {
        await side(page).getByRole("tab", { name: "Links" }).click();
        await links.getByRole("button", { name }).click();
        await expect(web(page).getByText(text)).toBeVisible();
      }
      await web(page).getByRole("button", { name: "返回文件列表" }).click();

      // 键盘操作。
      await web(page).locator("#tree").press("Home");
      await expect(web(page).locator(".row.active")).toHaveText("assets");
      const open = await item(page, "assets").getAttribute("aria-expanded");
      await web(page).locator("#tree").press(open === "true" ? "ArrowLeft" : "ArrowRight");
      await expect(item(page, "assets")).toHaveAttribute("aria-expanded", String(open !== "true"));
      await page.waitForTimeout(500);

      // 关闭标签再打开，展开的目录还在。
      await side(page).getByRole("button", { name: "关闭 文件" }).click();
      await expect(side(page).getByRole("tab", { name: "文件" })).toHaveCount(0);
      await side(page).getByRole("button", { name: "打开面板" }).click();
      await page.getByRole("menuitem", { name: "文件" }).click();
      await expect(item(page, "long.ts")).toBeVisible();
      await page.waitForTimeout(500);

      // 重启应用后也在。
      page = await start();
      await expect(item(page, "long.ts")).toBeVisible();
    } catch (error) {
      // 停掉 daemon 之前截图，之后只剩断线提示。
      await app().windows()[0]?.screenshot({ path: join(shots, `failure-${test.info().line}.png`) }).catch(() => {});
      throw error;
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});

test("HTML 和 HTM 预览隔离脚本与外链，支持内嵌图、相对图和原文", async () => {
  await run(async (start, home) => {
    const project = prepare(home, "sample");
    const text = `<!doctype html><html><head><meta http-equiv="refresh" content="0;url=https://example.org/">
      <style>body{font:16px system-ui;padding:20px}h1{color:#1766ac}img{width:96px}</style></head><body>
      <h1>示例图集</h1><script>document.body.dataset.ran='yes'</script>
      <p>项目图片与内嵌图片</p>
      <img src="./assets/logo.png" alt="相对图"><figure><button><img src="data:image/png;base64,${png(88).toString("base64")}" alt="内嵌图"></button></figure>
      <iframe src="https://example.org/"></iframe><img src="https://example.org/a.png" onerror="document.body.dataset.ran='yes'">
      <a href="https://example.org/">外链</a><a href="#end">页内</a><hr style="height:110vh"><h2 id="end">结束</h2></body></html>`;
    writeFileSync(join(project, "gallery.HTML"), text + "<!--" + "x".repeat(4 * 1024 * 1024) + "-->");
    writeFileSync(join(project, "small.htm"), "<h2>第二页</h2>");
    const daemon = await startDaemon(home);
    try {
      install(home);
      const page = await start();
      const requests: string[] = [];
      page.on("request", request => { if (request.url().includes("example.org")) requests.push(request.url()); });
      await openPanel(page);
      await item(page, "gallery.HTML").click();
      const host = web(page);
      const doc = host.frameLocator(".preview iframe");
      await expect(doc.getByRole("heading", { name: "示例图集" })).toHaveCSS("color", "rgb(23, 102, 172)");
      await expect(host.locator(".preview iframe")).toHaveAttribute("sandbox", "");
      await expect(doc.locator("body")).not.toHaveAttribute("data-ran", "yes");
      await expect(doc.locator("script,iframe,meta[http-equiv=refresh i],a[href^=http]")).toHaveCount(0);
      await expect.poll(() => doc.locator("body > img, figure img").evaluateAll(imgs =>
        imgs.map(i => (i as HTMLImageElement).naturalWidth).filter(Boolean))).toEqual([96, 88]);
      await shot(page, "html");
      await doc.getByAltText("内嵌图").first().click();
      await expect(doc.locator("dialog[open] img")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(doc.locator("dialog[open]")).toHaveCount(0);
      await doc.getByText("页内").click();
      await expect(doc.locator("#end")).toBeInViewport();
      writeFileSync(join(project, "gallery.HTML"), text.replace("示例图集", "图集更新"));
      const refresh = host.getByRole("button", { name: "文件已更新，刷新预览" });
      await expect(refresh).toBeVisible();
      await expect(doc.locator("#end")).toBeInViewport();
      await refresh.click();
      await expect(doc.locator("h1")).toHaveText("图集更新");
      await host.getByRole("button", { name: "源码" }).click();
      await expect(host.locator(".code")).toContainText("document.body.dataset.ran");
      await host.getByRole("button", { name: "预览" }).click();
      await expect(doc.locator("h1")).toHaveText("图集更新");
      await host.getByRole("button", { name: "返回文件列表" }).click();
      await item(page, "small.htm").click();
      await expect(doc.locator("h2")).toHaveText("第二页");
      expect(requests).toEqual([]);
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});

test("Markdown 安全渲染，宽窄、深浅和英文界面", async () => {
  await run(async (start, home, app) => {
    prepare(home, "sample");
    const daemon = await startDaemon(home);
    try {
      install(home);
      const page = await start();
      await openPanel(page);
      await item(page, "README.md").click();
      const article = web(page).locator(".markdown");
      await expect(article.getByRole("heading", { name: "示例项目" })).toBeVisible();
      await expect(article.locator("img")).toHaveCount(1);
      await expect.poll(() => article.locator("img").evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(96);
      await expect(article.locator(".no-image")).toHaveCount(2);
      await expect(article.locator("script, iframe, [onerror]")).toHaveCount(0);
      await expect(article.locator("pre span").first()).toBeVisible();
      await article.getByText("危险链接").click();
      await expect(web(page).locator("body")).not.toHaveAttribute("data-pwned");
      await shot(page, "markdown");
      await article.getByRole("link", { name: "用法" }).click();
      await expect(article.getByRole("heading", { name: "用法" })).toBeInViewport();

      await app().evaluate(({ shell }) => {
        const opened: string[] = [];
        Object.assign(globalThis, { opened });
        shell.openExternal = async (url: string) => { opened.push(url); };
      });
      await article.getByRole("link", { name: "官网" }).click();
      await expect.poll(() => app().evaluate(() => (globalThis as unknown as { opened: string[] }).opened)).toEqual(["https://example.com/"]);

      await web(page).getByRole("button", { name: "源码" }).click();
      await expect(web(page).locator(".code")).toContainText("onerror");
      await web(page).getByRole("button", { name: "预览" }).click();
      await article.getByRole("link", { name: "长文件" }).click();
      await expect(web(page).locator(".name")).toHaveText("long.ts");
      await expect(web(page).locator(".mark")).toBeInViewport();

      await page.evaluate(() => window.tenon!.setTheme({ appearance: "dark" }));
      await expect(web(page).locator("html")).toHaveAttribute("data-appearance", "dark");
      await shot(page, "code-dark");
      await side(page).getByRole("button", { name: "最大化" }).click();
      await expect(item(page, "long.ts")).toBeVisible();
      await expect(web(page).getByRole("button", { name: "返回文件列表" })).toBeHidden();
      await item(page, "README.md").click();
      await expect(article).toBeVisible();
      await shot(page, "wide-dark");
      await page.evaluate(() => window.tenon!.setTheme({ appearance: "light" }));
      await shot(page, "wide");
      await side(page).getByRole("button", { name: "还原" }).click();

      const handle = side(page).getByRole("separator", { name: "调整右侧边栏宽度" });
      await handle.focus();
      for (let n = 0; n < 16; n++) await handle.press("ArrowRight");
      await expect.poll(async () => (await side(page).boundingBox())!.width).toBe(320);
      await shot(page, "narrow");
      const overflow = () => web(page).locator("html").evaluate(element => element.scrollWidth - element.clientWidth);
      expect(await overflow()).toBe(0);
      // 在设置里切换语言，面板不重新加载。
      await web(page).locator("body").evaluate(element => { element.dataset.kept = "yes"; });
      await page.getByRole("button", { name: "设置", exact: true }).click();
      await page.getByRole("combobox", { name: "语言" }).click();
      await page.locator('[data-open] [role="listbox"]').getByRole("option", { name: "English", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Settings", level: 2 })).toBeVisible();
      await page.keyboard.press("Escape");
      const english = page.locator("aside iframe").contentFrame();
      await expect(english.locator("body")).toHaveAttribute("data-kept", "yes");
      await expect(english.getByRole("button", { name: "Source" })).toBeVisible();
      await shot(page, "narrow-en");
      await english.getByRole("button", { name: "Back to files" }).click();
      await expect(english.getByRole("textbox", { name: "Find by file name" })).toBeVisible();
      await shot(page, "narrow-tree-en");
    } catch (error) {
      // 停掉 daemon 之前截图，之后只剩断线提示。
      await app().windows()[0]?.screenshot({ path: join(shots, `failure-${test.info().line}.png`) }).catch(() => {});
      throw error;
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});

test("远端电脑上的任务：读取那台电脑的文件，断线后恢复", async () => {
  await run(async (start, home, app) => {
    const local = join(home, "local");
    mkdirSync(local);
    execFileSync("git", ["init", "-q"], { cwd: local });
    tenon(home, "project", "add", local);
    const remote = join(home, "host");
    const project = prepare(remote, "remote");
    const port = await freePort();
    tenon(remote, "lan", "enable", "--port", String(port));
    let daemon = await startDaemon(remote);
    try {
      install(remote);
      const page = await start();
      const nav = page.getByRole("navigation");
      await expect(nav.getByText("local")).toBeVisible();
      const { name, link } = tenon(remote, "pair");
      const url = new URL(link);
      url.searchParams.delete("addr");
      url.searchParams.set("addr", `127.0.0.1:${port}`);
      await openAddComputer(page);
      await page.getByLabel("配对链接", { exact: true }).fill(url.toString());
      await page.getByRole("button", { name: "配对并连接" }).click();
      const group = nav.getByRole("group", { name });
      await expect(group).toContainText("remote");
      await page.getByRole("button", { name: `${name} 的更多操作` }).click();
      await page.getByRole("menuitem", { name: "在这台电脑上新建对话" }).click();
      await openPanel(page, "remote");
      await item(page, "README.md").click();
      await expect(web(page).locator(".markdown img")).toHaveCount(1);
      await shot(page, "remote");
      await stop(daemon, "SIGTERM");
      await expect(side(page).getByRole("status").filter({ hasText: "正在重新连接" })).toBeVisible();
      writeFileSync(join(project, "README.md"), "# 断线期间改过\n");
      daemon = await startDaemon(remote);
      await expect(web(page).getByRole("heading", { name: "断线期间改过" })).toBeVisible({ timeout: 30_000 });
    } catch (error) {
      // 停掉 daemon 之前截图，之后只剩断线提示。
      await app().windows()[0]?.screenshot({ path: join(shots, `failure-${test.info().line}.png`) }).catch(() => {});
      throw error;
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});
