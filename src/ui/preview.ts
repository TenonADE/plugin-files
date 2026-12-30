// 右侧（窄宽度时是第二页）的文件预览。
import { extension, IMAGE_TYPES, isHtml } from "../messages.ts";
import { load, LoadError, type Loaded } from "./channel.ts";
import { Code } from "./code.ts";
import { h, icon, type Icon } from "./dom.ts";
import { languageOf } from "./highlight.ts";
import { renderHtml } from "./html.ts";
import { renderMarkdown } from "./markdown.ts";
import { bytes, t, type TextKey } from "./text.ts";

const MARKDOWN = new Set(["md", "markdown", "mdx"]);
const MARKDOWN_LIMIT = 512 * 1024;

export function button(name: Icon, action: () => void) {
  const element = h("button", { type: "button", class: "button" }, icon(name));
  element.addEventListener("click", action);
  return element;
}

export function label(element: HTMLElement, text: string) {
  element.title = text;
  element.setAttribute("aria-label", text);
}

/** 复制后短暂显示对勾。 */
function copyButton(name: "path" | "copy", key: TextKey, value: () => string) {
  const element = button(name, () => {
    void (window.mobileFiles?.copy(value()) ?? navigator.clipboard.writeText(value())).then(() => {
      element.replaceChildren(icon("check"));
      label(element, t("copied"));
      setTimeout(() => {
        element.replaceChildren(icon(name));
        label(element, t(key));
      }, 1200);
    });
  });
  return element;
}

type Note = () => [title: string, detail?: string, currentPath?: string];

interface Events {
  back(): void;
  /** Markdown 里点了另一个文件。 */
  open(path: string, line?: number): void;
  changed(): void;
}

export class Preview {
  readonly element: HTMLElement;
  path?: string;
  /** Markdown、HTML 和 SVG 显示源码。 */
  raw = false;
  /** 还没显示过内容时没有值，这时滚到定位的行。 */
  top?: number;
  /** 定位的行，用户切换预览方式后清除。 */
  line?: number;
  private turn = 0;
  private file?: Loaded;
  private text = "";
  private note?: Note;
  private readonly events: Events;
  private readonly name = h("span", { class: "name" });
  private readonly directory = h("span", { class: "directory" });
  private readonly back: HTMLElement;
  private readonly copyPath = copyButton("path", "copyPath", () => this.path!);
  private readonly copyContent = copyButton("copy", "copyContent", () => this.text);
  private readonly mode = h("div", { class: "mode", role: "group" });
  private readonly run = h("button", { type: "button", class: "button run" });
  private readonly update = h("button", { type: "button", class: "preview-update", hidden: "" });
  private readonly header: HTMLElement;
  private readonly body = h("div", { class: "body", tabindex: "0" });
  private readonly code = new Code();
  private rendering = new AbortController();
  /** 本文件引用过的图片，刷新时不重新读。 */
  private readonly images = new Map<string, Promise<string>>();
  private urls: string[] = [];

  constructor(events: Events) {
    this.events = events;
    this.back = button("back", () => events.back());
    this.back.classList.add("back");
    for (const raw of [false, true]) {
      const choice = h("button", { type: "button" });
      choice.addEventListener("click", () => {
        this.raw = raw;
        this.line = undefined;
        this.render(0);
        events.changed();
      });
      this.mode.append(choice);
    }
    this.run.addEventListener("click", () => window.tenonPanel.open({ type: "artifactFile", path: this.path! }));
    this.header = h("header", {}, this.back, h("div", { class: "title" }, this.name, this.directory),
      this.mode, this.run, this.copyContent, this.copyPath);
    this.update.addEventListener("click", () => this.render());
    this.element = h("section", { class: "preview" }, this.header, this.update, this.body);
    this.body.addEventListener("scroll", () => {
      if (!this.body.clientHeight) return;
      this.top = this.body.scrollTop;
      events.changed();
    });
    // 切到别的标签时浏览器会丢掉滚动位置，回来后还原。
    let visible = false;
    new ResizeObserver(() => {
      if (!visible && this.body.clientHeight) this.body.scrollTop = this.top ?? 0;
      visible = this.body.clientHeight > 0;
    }).observe(this.body);
    this.body.addEventListener("keydown", event => { if (event.key === "Escape") events.back(); });
    this.translate();
  }

  focus() { this.body.focus({ preventScroll: true }); }

  translate() {
    this.run.textContent = t("run");
    this.update.textContent = t("refreshHtml");
    label(this.back, t("back"));
    label(this.copyPath, t("copyPath"));
    label(this.copyContent, t("copyContent"));
    this.mode.children[0]!.textContent = t("preview");
    this.mode.children[1]!.textContent = t("source");
    if (!this.path) this.show(() => [t("pick")]);
    else if (this.note) this.show(this.note);
  }

  async open(path: string, { line, top }: { line?: number; top?: number } = {}) {
    this.update.hidden = true;
    this.releaseImages();
    this.path = path;
    this.top = top;
    this.line = line;
    this.file = undefined;
    this.title();
    // 本机很快就能读完，稍等再显示提示，避免闪一下。
    const turn = this.turn + 1;
    const waiting = setTimeout(() => { if (turn === this.turn) this.show(() => [t("loading")]); }, 200);
    const loaded = await this.read(path);
    clearTimeout(waiting);
    if (loaded) this.render(top);
  }

  /** 文件变了，重新读取并留在原来的位置。 */
  async refresh() {
    if (this.path === undefined || !await this.read(this.path)) return;
    // 隔离页面不能读取滚动位置。保留当前画面，用户切源码或点刷新时再替换。
    if (this.file?.kind === "text" && this.body.querySelector(".html-preview")) {
      this.releaseImages();
      this.update.hidden = false;
    } else this.render(this.top);
  }

  private async read(path: string) {
    const turn = ++this.turn;
    try {
      const file = await load("open", path);
      if (turn !== this.turn) return false;
      this.file = file;
      this.path = file.path;
    } catch (error) {
      if (turn !== this.turn) return false;
      this.file = undefined;
      const { reason, path, currentPath } = error as LoadError;
      this.path = path;
      if (currentPath) this.show(() => [t("worktreeUnavailable"), t("currentDiffers"), currentPath]);
      else this.show(() => [t(reason), reason === "missing" || reason === "outside" ? t(`${reason}Desc`) : undefined]);
    }
    this.title();
    this.events.changed();
    return !!this.file;
  }

  private title() {
    const path = this.path!;
    const at = path.lastIndexOf("/") + 1;
    this.name.textContent = path.slice(at);
    this.directory.textContent = path.slice(0, at).replace(/\/$/, "");
    this.name.parentElement!.title = path;
    this.header.hidden = false;
    this.mode.hidden = !this.file || !this.renderable();
    this.run.hidden = !isHtml(path);
    this.copyContent.hidden = this.file?.kind !== "text" && !this.isSvg();
  }

  private isSvg = () => this.file?.kind === "image" && extension(this.file.path) === "svg";
  private renderable = () => !window.mobileFiles && this.isSvg() ||
    this.file?.kind === "text" && (!window.mobileFiles && isHtml(this.file.path) || this.file.size <= MARKDOWN_LIMIT && MARKDOWN.has(extension(this.file.path)));

  private show(note: Note) {
    this.stop();
    this.note = note;
    const [title, detail, currentPath] = note();
    this.header.hidden = !this.path;
    const message = h("div", { class: "note", role: "status" }, h("p", {}, title));
    if (currentPath) message.append(h("code", { class: "current-path" }, currentPath));
    if (detail) message.append(h("p", { class: "detail" }, detail));
    if (currentPath) {
      const action = h("button", { type: "button", class: "open-current" }, t("openCurrent"));
      action.addEventListener("click", () => this.events.open(currentPath, this.line));
      message.append(action);
    }
    this.body.replaceChildren(message);
  }

  private stop() {
    this.update.hidden = true;
    this.note = undefined;
    this.code.stop();
    this.rendering.abort();
    this.rendering = new AbortController();
  }

  private render(top?: number) {
    const { line } = this;
    const file = this.file!;
    const { path, kind, size, data } = file;
    if (kind === "binary" || kind === "large") {
      this.text = "";
      return this.show(() => [t(kind), t("size") + bytes(size)]);
    }
    const blob = new Blob(data, { type: IMAGE_TYPES[extension(path)] });
    const svg = this.isSvg();
    // 逐块解码，多字节字符可能跨块。
    const decoder = new TextDecoder();
    this.text = kind === "text" || svg ? data.map(chunk => decoder.decode(chunk, { stream: true })).join("") + decoder.decode() : "";
    // 指定了行号就要看到那一行，Markdown 也显示源码。
    const source = this.raw || line !== undefined || !!window.mobileFiles && (svg || isHtml(path));
    for (const [at, choice] of [...this.mode.children].entries()) choice.setAttribute("aria-pressed", String(source === (at === 1)));
    if (kind === "image" && !(svg && source)) return this.image(blob);
    if (!this.text) return this.show(() => [t("emptyFile")]);
    this.stop();
    if (kind === "text" && isHtml(path) && !source) {
      this.body.replaceChildren(renderHtml(this.text, path, target => this.loadImage(target, true), this.rendering.signal));
    } else if (this.renderable() && !source) {
      const content = renderMarkdown(this.text, path, {
        file: (target, targetLine) => this.events.open(target, targetLine),
        url: url => window.tenonPanel.open({ type: "url", url }),
        image: target => this.loadImage(target),
      }, this.rendering.signal);
      this.body.replaceChildren(h("article", { class: "markdown" }, content));
    } else {
      this.code.show(this.text, languageOf(path));
      if (this.code.element.parentElement !== this.body) this.body.replaceChildren(this.code.element);
      if (line !== undefined) {
        const at = this.code.locate(line);
        top ??= Math.max(0, at - this.body.clientHeight / 3);
      }
    }
    this.top = top ?? 0;
    this.body.scrollTop = this.top;
  }

  private image(blob: Blob) {
    this.stop();
    const url = URL.createObjectURL(blob);
    const size = h("p", { class: "detail" }, bytes(blob.size));
    const image = h("img", { src: url, alt: this.name.textContent });
    image.addEventListener("load", () => {
      if (image.naturalWidth) size.textContent = `${image.naturalWidth} × ${image.naturalHeight} · ${bytes(blob.size)}`;
      URL.revokeObjectURL(url);
    });
    image.addEventListener("error", () => {
      URL.revokeObjectURL(url);
      if (image.isConnected) this.show(() => [t("badImage"), t("size") + bytes(blob.size)]);
    });
    this.body.replaceChildren(h("div", { class: "picture" }, image, size));
  }

  private loadImage(path: string, inline = false) {
    let url = this.images.get(path);
    if (!url) {
      const { urls } = this;
      url = load("image", path).then(({ kind, data }) => {
        if (kind !== "image" || urls !== this.urls) throw new Error("Not an image");
        const blob = new Blob(data, { type: IMAGE_TYPES[extension(path)] });
        // sandbox 的独立来源不能读取面板生成的 blob URL。
        if (inline) return new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        const created = URL.createObjectURL(blob);
        urls.push(created);
        return created;
      });
      this.images.set(path, url);
    }
    return url;
  }

  private releaseImages() {
    for (const url of this.urls) URL.revokeObjectURL(url);
    this.urls = [];
    this.images.clear();
  }
}
