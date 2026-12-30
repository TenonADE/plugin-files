import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { test as sequential, type TestContext } from "node:test";
import { decodePluginManifest } from "@tenonade/protocol/plugin-manifest";
import { decodePluginRpc } from "@tenonade/protocol/plugin-rpc";
import { list, locate, type Root } from "../src/files.ts";
import { find, index } from "../src/find.ts";
import type { ToPage, ToProcess } from "../src/messages.ts";

/** 各用例互不相关，一起跑。 */
const test = (name: string, run: (t: TestContext) => unknown) => void sequential(name, { concurrency: true }, async t => { await run(t); });

function temp(t: TestContext) {
  const path = realpathSync(mkdtempSync(join(tmpdir(), "tn-files-")));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

function put(root: string, files: Record<string, string | Buffer>) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "pipe" });
const at = (path: string): Root => ({ cwd: path, real: path });

test("清单只贡献按需启动的网页面板，不注入内容", () => {
  const manifest = decodePluginManifest(JSON.parse(readFileSync("tenon-plugin.json", "utf8")));
  assert.equal(manifest.activation, "onDemand");
  assert.deepEqual(Object.keys(manifest.contributes), ["panels", "openers"]);
});

test("只接受落在任务目录内的路径，链接按真实位置判断", async t => {
  const home = temp(t);
  const root = join(home, "work");
  put(home, { "work/src/a.ts": "a", "secret.txt": "s", "work-other/b": "b" });
  symlinkSync(join(home, "secret.txt"), join(root, "leak"));
  symlinkSync(home, join(root, "up"));
  symlinkSync("src", join(root, "alias"));
  symlinkSync(root, join(home, "entry"));

  assert.equal((await locate(at(root), "src/a.ts")).path, "src/a.ts");
  assert.equal((await locate(at(root), join(root, "src/a.ts"))).path, "src/a.ts");
  assert.equal((await locate(at(root), "alias/a.ts")).path, "alias/a.ts");
  // 任务目录本身经过链接时，两种写法都认。
  const linked = { cwd: join(home, "entry"), real: root };
  assert.equal((await locate(linked, join(home, "entry/src/a.ts"))).path, "src/a.ts");
  assert.equal((await locate(linked, join(root, "src/a.ts"))).path, "src/a.ts");

  for (const path of ["../secret.txt", "../nothing", join(home, "secret.txt"), "leak", "up/secret.txt", "src/../../secret.txt", "../work-other/b"]) {
    await assert.rejects(locate(at(root), path), { reason: "outside" }, path);
  }
  await assert.rejects(locate(at(root), "nothing"), { code: "ENOENT" });
});

test("只预览项目仓库登记的工作树，保留绝对路径供刷新，不能从链接或伪造的 .git 越界", async t => {
  const home = temp(t);
  const root = join(home, "project");
  const repo = join(root, "plugins/files");
  const tree = join(home, "task files");
  const other = join(home, "second");
  put(home, { "project/plugins/files/a.ts": "ok", "outside/file": "secret" });
  git(repo, "init", "-q");
  git(repo, "commit", "--allow-empty", "-qm", "initial");
  git(repo, "worktree", "add", "--detach", tree);
  git(repo, "worktree", "add", "--detach", other);
  put(tree, { "src/a.ts": "ok" });
  const path = join(tree, "src/a.ts");
  for (const cwd of [root, repo, other]) assert.deepEqual(await locate(at(cwd), path), { real: path, path });
  const panel = await start(t, root);
  panel.send({ type: "open", id: 1, path });
  assert.equal((await panel.next("file")).path, path);
  assert.equal(Buffer.from((await panel.next("chunk")).data, "base64").toString(), "ok");
  panel.send({ type: "list", path: tree });
  assert.equal((await panel.next("dirFailed")).reason, "outside");

  put(home, { "fake/.git": readFileSync(join(tree, ".git")), "fake/file": "secret" });
  symlinkSync(join(home, "outside/file"), join(tree, "leak"));
  symlinkSync(join(home, "outside"), join(tree, "dir"));
  symlinkSync(tree, join(root, "alias"));
  symlinkSync(join(repo, "a.ts"), join(tree, "back"));
  symlinkSync("src/a.ts", join(tree, "local"));
  assert.equal((await locate(at(root), join(tree, "local"))).real, path);
  assert.equal((await locate(at(root), join(tree, "back"))).path, "plugins/files/a.ts");
  for (const denied of ["../task files/src/a.ts", "alias/src/a.ts", join(home, "fake/file"), join(home, "outside/file"),
    join(tree, "leak"), join(tree, "dir/file")]) {
    await assert.rejects(locate(at(root), denied), { reason: "outside" }, denied);
  }
  const bare = join(home, "bare.git");
  git(home, "clone", "-q", "--bare", repo, bare);
  git(bare, "worktree", "add", "--detach", join(home, "linked"));
  await assert.rejects(locate(at(join(home, "linked")), join(bare, "config")), { reason: "outside" });
  const unrelated = join(home, "outside");
  git(unrelated, "init", "-q");
  git(unrelated, "commit", "--allow-empty", "-qm", "initial");
  git(unrelated, "worktree", "add", "--detach", join(home, "unrelated"));
  put(home, { "unrelated/file": "secret" });
  await assert.rejects(locate(at(root), join(home, "unrelated/file")), { reason: "outside" });
});

test("工作树清理后仅提示当前项目同路径文件，由用户再打开，不能借候选绕出目录", async t => {
  const home = temp(t);
  const root = join(home, "project");
  const repo = join(root, "desktop");
  const tree = join(home, "project-tasks", "feat-distribution", "desktop");
  const path = join(tree, "scripts/wsl.mjs");
  put(repo, { "scripts/wsl.mjs": "main" });
  git(repo, "init", "-q");
  git(repo, "add", "--", "scripts/wsl.mjs");
  git(repo, "commit", "-qm", "main");
  git(repo, "worktree", "add", "--detach", tree);
  const panel = await start(t, root);
  put(tree, { "scripts/wsl.mjs": "other" });
  panel.send({ type: "open", id: 1, path });
  assert.equal((await panel.next("file")).path, path);
  assert.equal(Buffer.from((await panel.next("chunk")).data, "base64").toString(), "other");

  put(tree, { "scripts/wsl.mjs": "main" });
  git(repo, "worktree", "remove", tree);
  panel.send({ type: "open", id: 2, path });
  assert.deepEqual(await panel.next("fileFailed"), {
    type: "fileFailed", id: 2, path, reason: "outside", currentPath: "desktop/scripts/wsl.mjs",
  });
  panel.send({ type: "open", id: 3, path: "desktop/scripts/wsl.mjs" });
  assert.equal((await panel.next("file")).path, "desktop/scripts/wsl.mjs");
  assert.equal(Buffer.from((await panel.next("chunk")).data, "base64").toString(), "main");

  put(home, { "elsewhere/wsl.mjs": "unrelated" });
  symlinkSync(join(home, "elsewhere"), join(repo, "link"));
  for (const invalid of [join(home, "other-tasks/f/desktop/scripts/wsl.mjs"), join(tree, "link/wsl.mjs"),
    join(tree, "scripts/none.mjs"), join(tree, "scripts"), tree + "/../desktop/scripts/wsl.mjs"]) {
    panel.send({ type: "open", id: 4, path: invalid });
    assert.deepEqual(await panel.next("fileFailed"), { type: "fileFailed", id: 4, path: invalid, reason: "outside" });
  }
  panel.send({ type: "image", id: 5, path });
  assert.deepEqual(await panel.next("fileFailed"), { type: "fileFailed", id: 5, path, reason: "outside" });
});

test("列目录标出忽略、链接和特殊文件，嵌套仓库按自己的规则", async t => {
  const root = temp(t);
  git(root, "init", "-q");
  put(root, { ".gitignore": "build/\n*.log\n", "build/x": "", "a10.ts": "", "a9.ts": "", "x.log": "", "src/b.ts": "", ":(top)odd": "",
    "nested/.gitignore": "mine\n", "nested/mine": "", "nested/x.log": "" });
  git(join(root, "nested"), "init", "-q");
  symlinkSync("src", join(root, "dirlink"));
  symlinkSync("/etc", join(root, "outlink"));
  symlinkSync("gone", join(root, "broken"));
  execFileSync("mkfifo", [join(root, "pipe")]);

  const entries = await list(at(root), root);
  assert.deepEqual(entries.map(entry => [entry.name, entry.kind, ...entry.link ? ["link"] : [], ...entry.ignored ? ["ignored"] : []].join(" ")), [
    ".git dir ignored", "build dir ignored", "dirlink dir link", "nested dir", "src dir",
    ":(top)odd file", ".gitignore file", "a9.ts file", "a10.ts file", "broken outside link", "outlink outside link", "pipe other", "x.log file ignored",
  ]);
  assert.deepEqual((await list(at(root), join(root, "nested"))).filter(entry => entry.ignored).map(entry => entry.name), [".git", "mine"]);
});

test("浏览时不运行仓库配置里的程序", async t => {
  const root = temp(t);
  git(root, "init", "-q");
  put(root, { "a.txt": "", "hook.sh": `#!/bin/sh\ntouch "${root}/ran"\n` });
  execFileSync("chmod", ["+x", join(root, "hook.sh")]);
  git(root, "config", "core.fsmonitor", join(root, "hook.sh"));
  await list(at(root), root);
  await index(root, false);
  assert.equal(existsSync(join(root, "ran")), false);
});

test("查找：文件名优先，默认不含忽略内容，包含嵌套仓库和未提交的文件", async t => {
  const root = temp(t);
  git(root, "init", "-q");
  put(root, { ".gitignore": "node_modules\n", "src/panel.ts": "", "src/panel/index.ts": "", "docs/my-panel.md": "", "gone-panel.ts": "",
    "node_modules/panel/x.js": "", "中文 文件.md": "", "nested/inner-panel.ts": "" });
  git(root, "add", "src", "gone-panel.ts");
  unlinkSync(join(root, "gone-panel.ts"));
  git(join(root, "nested"), "init", "-q");

  const files = await index(root, false);
  assert.deepEqual((await find(root, files, "panel")).paths, ["src/panel.ts", "docs/my-panel.md", "nested/inner-panel.ts", "src/panel/index.ts"]);
  assert.deepEqual((await find(root, files, "SRC panel.TS")).paths, ["src/panel.ts"]);
  assert.deepEqual((await find(root, files, "中文")).paths, ["中文 文件.md"]);
  assert.ok((await find(root, await index(root, true), "x.js")).paths.includes("node_modules/panel/x.js"));

  const plain = temp(t);
  put(plain, Object.fromEntries(Array.from({ length: 120 }, (_, n) => [`d/${n}.txt`, ""])));
  const many = await find(plain, await index(plain, false), "txt");
  assert.equal(many.paths.length, 100);
  assert.equal(many.more, true);
});

/** 启动真实的入口进程，收发都按协议校验。 */
async function start(t: TestContext, cwd: string, slow = 0) {
  const child = spawn(process.execPath, [resolve("src/main.ts")], { cwd: temp(t), stdio: ["pipe", "pipe", "inherit"] });
  t.after(async () => {
    child.stdin.end();
    if (child.exitCode === null) await once(child, "exit");
  });
  const messages: ToPage[] = [];
  let wake = () => {};
  let running = 0;
  let peak = 0;
  let opened = Promise.withResolvers<void>();
  const write = (message: object) => child.stdin.write(JSON.stringify(decodePluginRpc({ jsonrpc: "2.0", ...message })) + "\n");
  createInterface({ input: child.stdout }).on("line", line => {
    assert.ok(Buffer.byteLength(line) < 1024 * 1024);
    const message = decodePluginRpc(JSON.parse(line));
    if (!("method" in message)) {
      if (message.id === "o") opened.resolve();
      return;
    }
    if (message.method !== "host.panelMessage") return assert.fail(line);
    peak = Math.max(peak, ++running);
    messages.push(message.params.payload as object as ToPage);
    setTimeout(() => {
      running--;
      write({ id: message.id, result: null });
    }, slow);
    wake();
  });
  write({ id: "i", method: "initialize", params: { api: 1, dataDir: cwd } });
  const open = () => write({ id: "o", method: "panel.open", params: { streamId: "s", viewId: "files", context: { projectId: "p", projectRoot: cwd, cwd, locale: "zh" } } });
  open();
  await opened.promise;
  return {
    messages, peak: () => peak,
    reopen(reason: "closed" | "detached") {
      write({ method: "panel.close", params: { streamId: "s", reason } });
      const reply = Promise.withResolvers<void>();
      opened = reply;
      open();
      return reply.promise;
    },
    send: (payload: ToProcess) => write({ method: "panel.message", params: { streamId: "s", payload } }),
    async next<T extends ToPage["type"]>(type: T, match: (message: Extract<ToPage, { type: T }>) => boolean = () => true) {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const found = messages.findIndex(message => message.type === type && match(message as never));
        if (found >= 0) return messages.splice(found, 1)[0] as Extract<ToPage, { type: T }>;
        await new Promise<void>(resolve => {
          wake = resolve;
          setTimeout(resolve, 100);
        });
      }
      throw new Error(`No ${type}: ${JSON.stringify(messages).slice(0, 500)}`);
    },
  };
}

test("预览：文本分段逐条发送，二进制、超大和特殊文件只给说明", async t => {
  const root = temp(t);
  const text = "汉字\n".repeat(200_000);
  put(root, { "a.md": text, "b.bin": Buffer.from([1, 0, 2]), "big.txt": "x".repeat(2 * 1024 * 1024 + 1), "empty": "", "p.png": Buffer.from([0x89, 0, 1]) });
  put(root, { "gallery.html": "x".repeat(3 * 1024 * 1024), "big.htm": "x".repeat(8 * 1024 * 1024 + 1) });
  execFileSync("mkfifo", [join(root, "pipe")]);
  const panel = await start(t, root, 5);
  panel.send({ type: "open", id: 1, path: "a.md" });
  panel.send({ type: "image", id: 2, path: "p.png" });
  assert.equal((await panel.next("file", ({ id }) => id === 1)).size, Buffer.byteLength(text));
  const chunks: Buffer[] = [];
  for (let last = false; !last;) {
    const chunk = await panel.next("chunk", ({ id }) => id === 1);
    chunks.push(Buffer.from(chunk.data, "base64"));
    last = chunk.last;
  }
  assert.ok(chunks.length > 1);
  assert.equal(Buffer.concat(chunks).toString(), text);
  assert.equal(panel.peak(), 1);
  for (const [path, kind] of [["b.bin", "binary"], ["big.txt", "large"], ["big.htm", "large"], ["empty", "text"], ["gallery.html", "text"]] as const) {
    panel.send({ type: "open", id: 3, path });
    assert.equal((await panel.next("file", ({ id }) => id === 3)).kind, kind);
  }
  for (const [path, reason] of [["pipe", "special"], ["", "directory"], ["../x", "outside"], ["no", "missing"]] as const) {
    panel.send({ type: "open", id: 4, path });
    assert.equal((await panel.next("fileFailed")).reason, reason);
  }
});

test("自动刷新：只通知有变化的目录和正在预览的文件，删掉重建后仍有效", async t => {
  const root = temp(t);
  put(root, { "a.txt": "1", "src/b.txt": "1", "other/c.txt": "1" });
  const panel = await start(t, root);
  panel.send({ type: "list", path: "" });
  panel.send({ type: "list", path: "src" });
  await panel.next("dir", ({ path }) => path === "");
  await panel.next("dir", ({ path }) => path === "src");
  panel.send({ type: "open", id: 1, path: "other/c.txt" });
  await panel.next("chunk");
  // macOS 会补发刚创建关注之前的事件，等它过去。
  await new Promise(resolve => setTimeout(resolve, 500));
  panel.messages.length = 0;

  put(root, { "other/c.txt": "22" });
  assert.equal((await panel.next("changed")).path, "other/c.txt");
  put(root, { "src/new.txt": "" });
  assert.deepEqual((await panel.next("dir")).entries.map(entry => entry.name), ["b.txt", "new.txt"]);
  // 没展开的目录和内容变化不会引起重新发送。
  put(root, { "a.txt": "2", "other/d.txt": "" });
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.deepEqual(panel.messages, []);

  rmSync(join(root, "src"), { recursive: true });
  assert.ok((await panel.next("dir", ({ path }) => path === "")).entries.every(entry => entry.name !== "src"));
  assert.equal((await panel.next("dirFailed")).path, "src");
  put(root, { "src/again.txt": "" });
  await panel.next("dir", ({ path }) => path === "");
  panel.send({ type: "list", path: "src" });
  await panel.next("dir", ({ path }) => path === "src");
  put(root, { "src/later.txt": "" });
  await panel.next("dir", ({ path, entries }) => path === "src" && entries.length === 2);

  unlinkSync(join(root, "other/c.txt"));
  await panel.next("changed");
  panel.send({ type: "open", id: 2, path: "other/c.txt" });
  await panel.next("fileFailed");
  put(root, { "other/c.txt": "3" });
  await panel.next("changed");

  panel.send({ type: "collapse", path: "src" });
  await new Promise(resolve => setTimeout(resolve, 300));
  panel.messages.length = 0;
  put(root, { "src/hidden.txt": "" });
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.deepEqual(panel.messages, []);
});

test("修改 .gitignore 后重新标出忽略的内容，大目录分段发送", async t => {
  const root = temp(t);
  git(root, "init", "-q");
  put(root, { "a.log": "", "sub/b.log": "" });
  put(root, Object.fromEntries(Array.from({ length: 4500 }, (_, n) => [`many/${n}.txt`, ""])));
  const panel = await start(t, root);
  for (const path of ["", "sub", "many"]) panel.send({ type: "list", path });
  await panel.next("dir", ({ path }) => path === "sub");
  let count = 0;
  for (let last = false; !last;) {
    const part = await panel.next("dir", ({ path }) => path === "many");
    assert.equal(part.first, count === 0);
    count += part.entries.length;
    last = part.last;
  }
  assert.equal(count, 4500);
  put(root, { ".gitignore": "*.log\n" });
  assert.equal((await panel.next("dir", ({ path }) => path === "sub")).entries[0]!.ignored, true);
});

test("关闭标签时记下状态，重新打开后取回，断开时不写", async t => {
  const root = temp(t);
  const panel = await start(t, root);
  const recall = async () => {
    panel.send({ type: "recall" });
    return (await panel.next("recalled")).state;
  };
  assert.equal(await recall(), null);
  panel.send({ type: "remember", state: { file: "a" } });
  await panel.reopen("detached");
  assert.equal(await recall(), null);
  panel.send({ type: "remember", state: { file: "b" } });
  await panel.reopen("closed");
  assert.deepEqual(await recall(), { file: "b" });
});
