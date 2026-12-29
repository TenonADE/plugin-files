// 面板入口：布局、查找、状态保存，把各部分接起来。
import type {} from "@tenonade/protocol/panel";
import { extension, IMAGE_TYPES, type ToPage } from "../messages.ts";
import { receiveFile, send } from "./channel.ts";
import { h, icon } from "./dom.ts";
import { List, type Row } from "./list.ts";
import { button, label, Preview } from "./preview.ts";
import { t } from "./text.ts";
import { Tree, type TreeRow } from "./tree.ts";

interface Saved {
  expanded: string[];
  all: boolean;
  raw: boolean;
  view: "tree" | "file";
  file?: string;
  line?: number;
  top?: number;
  treeTop: number;
  query?: string;
  resultTop?: number;
}

const STATE_BYTES = 15 * 1024;
const panel = window.tenonPanel;
const tree = new Tree();

const search = h("input", { type: "text", spellcheck: "false", autocomplete: "off" });
const clear = button("clear", () => { search.value = ""; query(); search.focus(); if (window.mobileFiles) save(); });
const showAll = button("eye", () => {
  tree.all = !tree.all;
  showAll.setAttribute("aria-pressed", String(tree.all));
  redraw(true);
  query();
  save();
});
const collapse = button("collapse", () => {
  tree.collapseAll();
  redraw(false);
  save();
});
const treeElement = h("div", { class: "list", id: "tree", role: "tree" });
const resultsElement = h("div", { class: "list", id: "results", role: "listbox" });
const status = h("p", { class: "status", role: "status" });
const preview = new Preview({ back, open: reveal, changed: save });

const treeList = new List<TreeRow>(treeElement, renderTreeRow, row => {
  const { entry, key } = row;
  if (entry?.kind === "dir") {
    tree.toggle(key);
    redraw(true);
    save();
  } else if (entry?.kind === "file") show(key);
}, save);
const resultList: List<Row> = new List<Row>(resultsElement, renderResult, ({ key }) => reveal(key), () => { if (window.mobileFiles) save(); });

document.body.append(
  h("nav", {}, h("div", { class: "toolbar" }, h("div", { class: "search" }, icon("search"), search, clear), showAll, collapse),
    treeElement, resultsElement, status),
  preview.element,
);

// —— 文件树 ——

const fileIcon = (path: string) => icon(extension(path) in IMAGE_TYPES ? "image" : "file");

function renderTreeRow({ key, depth, entry, open, note }: TreeRow) {
  const style = window.mobileFiles ? `--depth:${depth}` : `padding-left:${8 + depth * 14}px`;
  if (!entry) return h("div", { class: "row note-row" + (note === "loading" ? " late" : ""), style, role: "presentation" }, h("span", { class: "indent" }), t(note!));
  const folder = entry.kind === "dir";
  const closed = entry.kind === "outside" || entry.kind === "other";
  return h("div", {
    class: "row" + (entry.ignored ? " ignored" : "") + (closed ? " closed" : ""), style, role: "treeitem", "aria-level": String(depth + 1),
    "aria-expanded": folder ? String(open) : undefined, "aria-selected": String(key === preview.path), "aria-disabled": closed ? "true" : undefined,
    title: entry.kind === "outside" ? t("outsideLink") : entry.name,
  }, folder ? icon("chevron") : h("span", { class: "indent" }), folder ? icon("folder") : fileIcon(entry.name), h("span", { class: "label" }, entry.name),
  entry.link && h("span", { class: "link", "aria-hidden": "true" }, "↗"));
}

/** 目录都读完后要做的事：还原滚动位置，或让打开的文件露出来。 */
let settle: { run(): void; top?: number } | undefined;

function redraw(keep: boolean) {
  treeList.set(tree.rows(), keep);
  if (!tree.settled || !settle) return;
  const { run } = settle;
  settle = undefined;
  run();
}

treeElement.addEventListener("keydown", event => {
  const at = treeList.index(treeList.active);
  const row = treeList.items[at];
  if (!row) return;
  if (event.key === "ArrowRight" && row.entry?.kind === "dir") {
    if (row.open) return treeList.move(at + 1);
    tree.toggle(row.key);
  } else if (event.key === "ArrowLeft") {
    if (!row.open) {
      const parent = row.key.replace(/\/$/, "");
      return treeList.reveal(row.note ? parent : parent.slice(0, Math.max(0, parent.lastIndexOf("/"))));
    }
    tree.toggle(row.key);
  } else return;
  event.preventDefault();
  redraw(true);
  save();
});

// —— 查找 ——

let words: string[] = [];
let searchId = 0;
let typing: ReturnType<typeof setTimeout>;

function query() {
  clearTimeout(typing);
  const text = search.value.trim();
  const id = ++searchId;
  clear.hidden = !search.value;
  document.body.classList.toggle("searching", !!text);
  status.textContent = "";
  if (!text) return void resultList.set([], false);
  typing = setTimeout(() => {
    // 很快就有结果时不显示提示。
    setTimeout(() => { if (id === searchId && !status.textContent && shown !== id) status.textContent = t("searching"); }, 200);
    send({ type: "find", id, query: text, all: tree.all }).catch(() => { status.textContent = t("disconnected"); });
  }, 80);
}

let resultTop = 0;
let shown = 0;
function showResults({ id, paths, more }: Extract<ToPage, { type: "found" }>) {
  if (id !== searchId) return;
  shown = id;
  words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
  resultList.active = paths[0];
  resultList.set(paths.map(key => ({ key })), false);
  if (resultTop) resultList.restore(resultTop);
  resultTop = 0;
  status.textContent = !paths.length ? t("noResults") : more ? t("moreResults") : "";
}

/** 标出匹配的字。 */
function marked(text: string) {
  const lower = text.toLowerCase();
  const hits = Array.from({ length: text.length }, () => false);
  // 大小写转换可能改变长度，这时不标，避免标错位置。
  if (lower.length === text.length) for (const word of words) {
    for (let at = lower.indexOf(word); at >= 0; at = lower.indexOf(word, at + word.length)) hits.fill(true, at, at + word.length);
  }
  const parts: Node[] = [];
  for (let from = 0, to = 0; from < text.length; from = to) {
    while (to < text.length && hits[to] === hits[from]) to++;
    const part = text.slice(from, to);
    parts.push(hits[from] ? h("b", {}, part) : document.createTextNode(part));
  }
  return parts;
}

function renderResult({ key }: Row) {
  const at = key.lastIndexOf("/") + 1;
  return h("div", { class: "row", role: "option", "aria-selected": String(key === resultList.active), title: key },
    fileIcon(key), h("span", { class: "label" }, ...marked(key.slice(at))), h("span", { class: "directory" }, ...marked(key.slice(0, Math.max(0, at - 1)))));
}

search.addEventListener("input", query);
if (window.mobileFiles) search.addEventListener("input", () => save());
search.addEventListener("keydown", event => {
  if (event.isComposing) return;
  const at = resultList.index(resultList.active);
  if (event.key === "ArrowDown") resultList.move(at + 1);
  else if (event.key === "ArrowUp") resultList.move(at - 1);
  else if (event.key === "Enter" && resultList.items[at]) reveal(resultList.items[at].key);
  else if (event.key === "Escape" && search.value) {
    search.value = "";
    query();
  } else return;
  event.preventDefault();
});

// —— 打开文件 ——

function setView(view: Saved["view"]) {
  document.body.dataset.view = view;
}

function show(path: string, line?: number) {
  setView("file");
  void preview.open(path, { line });
  redraw(true);
  preview.focus();
  save();
}

/** 从查找、对话或链接打开时，也在文件树里展开到它。 */
function reveal(path: string, line?: number) {
  setView("file");
  preview.focus();
  void preview.open(path, { line }).then(() => {
    // 传来的可能是绝对路径，读取后才知道它在树里的位置。
    const located = preview.path!;
    if (located.startsWith("/") || located.startsWith("../") || window.mobileFiles && /^[a-z]:[\\/]/i.test(located)) return;
    tree.expandTo(located);
    settle = { run: () => treeList.reveal(located) };
    redraw(true);
    save();
  });
  if (window.mobileFiles) save();
}

function back() {
  setView("tree");
  if (!search.value.trim()) treeElement.focus({ preventScroll: true });
  else if (!window.mobileFiles) search.focus();
  save();
}

// —— 保存与恢复 ——

let saving: ReturnType<typeof setTimeout> | undefined;
let again = false;
let restored = false;
let lastView: string | undefined;

/** 马上保存，随时断线都不会丢。滚动时连续调用，间隔内的合并到最后一次。 */
function save() {
  if (!restored) return;
  if (saving && window.mobileFiles && lastView !== document.body.dataset.view) {
    clearTimeout(saving);
    saving = undefined;
  }
  if (saving) {
    again = true;
    return;
  }
  saving = setTimeout(() => {
    saving = undefined;
    if (again) save();
  }, 200);
  again = false;
  lastView = document.body.dataset.view;
  const state: Saved = {
    expanded: [...tree.expanded], all: tree.all, raw: preview.raw, view: document.body.dataset.view as Saved["view"],
    ...(window.mobileFiles && search.value && { query: search.value, resultTop: resultList.scrollTop }),
    file: preview.path, line: preview.line, top: preview.top, treeTop: Math.round(settle?.top ?? treeList.scrollTop),
  };
  // 展开得太多时放弃最早的，保证其余内容存得下。
  while (new Blob([JSON.stringify(state)]).size > STATE_BYTES && state.expanded.length) state.expanded.splice(0, Math.ceil(state.expanded.length / 8));
  panel.update({ state: JSON.parse(JSON.stringify(state)) });
  if (!window.mobileFiles) send({ type: "remember", state }).catch(() => {});
}

function translate() {
  search.placeholder = window.mobileFiles ? (panel.environment.locale === "zh" ? "查找" : "Find") : t("find");
  search.setAttribute("aria-label", t("find"));
  label(clear, t("clear"));
  label(showAll, t("showAll"));
  label(collapse, t("collapseAll"));
  treeElement.setAttribute("aria-label", t("tree"));
  resultsElement.setAttribute("aria-label", t("results"));
  preview.translate();
  treeList.draw();
}

translate();
setView("tree");
query();
let locale = panel.environment.locale;
panel.onEnvironment(environment => {
  if (environment.locale === locale) return;
  locale = environment.locale;
  translate();
  query();
});

const recalled = Promise.withResolvers<unknown>();
panel.onMessage(payload => {
  const message = payload as object as ToPage;
  switch (message.type) {
    case "dir": case "dirFailed":
      if (tree.receive(message)) redraw(true);
      break;
    case "changed":
      if (message.path === preview.path) void preview.refresh();
      break;
    case "found": return showResults(message);
    case "recalled": return recalled.resolve(message.state);
    default: receiveFile(message);
  }
});

void panel.ready.then(async opened => {
  // 重载窗口时桌面端送回状态。关闭后重新打开的标签没有，向插件进程要。
  if (!window.mobileFiles && opened.state === undefined) send({ type: "recall" }).catch(() => recalled.resolve(null));
  const state = window.mobileFiles ? opened.state : opened.state ?? await recalled.promise;
  if (state) {
    const saved = state as Saved;
    tree.expanded = new Set(saved.expanded);
    tree.all = saved.all;
    preview.raw = saved.raw;
    settle = { top: saved.treeTop, run: () => treeList.restore(saved.treeTop) };
    setView(saved.view);
    if (saved.query && window.mobileFiles) {
      search.value = saved.query;
      resultTop = saved.resultTop ?? 0;
      query();
    }
    if (saved.file) void preview.open(saved.file, { line: saved.line, top: saved.top });
  }
  restored = true;
  showAll.setAttribute("aria-pressed", String(tree.all));
  redraw(true);
  panel.onOpen(target => { if (target.type === "file") reveal(target.path, target.line); });
});
