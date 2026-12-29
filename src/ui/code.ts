// 带行号的代码。分段渲染，看不见的段由浏览器跳过排版。
import { h } from "./dom.ts";
import { highlight, type Block } from "./highlight.ts";

const LINE = 20;
const PADDING = 8;
const BLOCK = 100;
/** 压缩过的文件可能只有一行，超出的部分只能复制查看。 */
const LINE_LIMIT = 10_000;
const HIGHLIGHT_LIMIT = 512 * 1024;

interface Part extends Block {
  element: HTMLElement;
}

export class Code {
  readonly element = h("div", { class: "code" });
  private parts: Part[] = [];
  private lines = 0;
  private lang?: string;
  private readonly mark = h("div", { class: "mark" });
  private running = new AbortController();

  /** 重复调用时保留开头没变的部分，自动刷新不会闪。 */
  show(text: string, lang: string | undefined) {
    this.running.abort();
    this.running = new AbortController();
    const lines = text.split(/\r?\n/);
    if (lines.length > 1 && lines.at(-1) === "") lines.pop();
    this.lines = lines.length;
    this.element.style.setProperty("--digits", String(String(lines.length).length));
    let same = this.lang === lang;
    this.lang = lang;
    const parts: Part[] = [];
    for (let from = 0; from < lines.length; from += BLOCK) {
      const slice = lines.slice(from, from + BLOCK);
      const content = slice.map(line => line.length > LINE_LIMIT ? line.slice(0, LINE_LIMIT) + "…" : line).join("\n");
      const old = this.parts[parts.length];
      same &&= old?.text === content;
      if (same) {
        parts.push(old!);
        continue;
      }
      const code = h("pre", {}, content);
      const numbers = h("div", { class: "numbers", "aria-hidden": "true" }, slice.map((_, at) => from + at + 1).join("\n"));
      const height = window.mobileFiles ? `calc(${slice.length} * var(--file-line))` : `${slice.length * LINE}px`;
      const element = h("div", { class: "block", style: `height:${height}` }, numbers, code);
      parts.push({ text: content, code, element });
    }
    this.parts = parts;
    this.element.replaceChildren(...parts.map(({ element }) => element));
    if (lang && text.length <= HIGHLIGHT_LIMIT) void highlight(parts, lang, this.running.signal);
  }

  stop() { this.running.abort(); }

  /** 标出一行，返回它的位置。 */
  locate(line: number) {
    const index = Math.max(1, Math.min(this.lines, line)) - 1;
    const top = PADDING + index * (window.mobileFiles?.lineHeight ?? LINE);
    this.mark.style.top = window.mobileFiles ? `calc(${PADDING}px + ${index} * var(--file-line))` : top + "px";
    this.element.prepend(this.mark);
    return top;
  }
}
