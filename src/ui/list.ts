// 只渲染可见行的列表，文件树和查找结果共用。
export const ROW = window.mobileFiles ? 48 : 26;

export interface Row {
  key: string;
}

export class List<T extends Row> {
  readonly element: HTMLElement;
  items: T[] = [];
  /** 键盘所在的行。 */
  active?: string;
  private readonly body = document.createElement("div");
  private readonly render: (item: T) => HTMLElement;
  private top = 0;

  constructor(element: HTMLElement, render: (item: T) => HTMLElement, choose: (item: T) => void, onScroll: () => void) {
    this.element = element;
    this.render = render;
    this.body.className = "rows";
    this.body.role = "presentation";
    element.tabIndex = 0;
    element.append(this.body);
    element.addEventListener("scroll", () => {
      // 看不见时浏览器会把位置归零，不能当成用户滚动。
      if (!element.clientHeight) return;
      this.top = element.scrollTop;
      this.draw();
      onScroll();
    });
    new ResizeObserver(() => this.restore(this.top)).observe(element);
    // 获得焦点和自动刷新都会换掉行元素，按下的元素不在了浏览器就不发 click，所以按位置比较按下和松开的行。
    const rowAt = (event: MouseEvent) => this.items[Math.floor((event.clientY - this.body.getBoundingClientRect().top) / ROW)];
    const pick = (item: T) => {
      this.active = item.key;
      choose(item);
      this.draw();
    };
    let pressed: string | undefined;
    element.addEventListener("mousedown", event => { pressed = event.button === 0 ? rowAt(event)?.key : undefined; });
    element.addEventListener("mouseup", event => {
      const item = rowAt(event);
      if (item && item.key === pressed) pick(item);
      pressed = undefined;
    });
    element.addEventListener("keydown", event => {
      const at = this.index(this.active);
      const page = Math.max(1, Math.floor(element.clientHeight / ROW) - 1);
      const next = { ArrowDown: at + 1, ArrowUp: Math.max(0, at - 1), PageDown: at + page, PageUp: at - page, Home: 0, End: Infinity }[event.key];
      if (next !== undefined) this.move(next);
      else if (event.key === "Enter" && this.items[at]) choose(this.items[at]);
      else return;
      event.preventDefault();
    });
    element.addEventListener("focus", () => {
      if (this.index(this.active) < 0) this.active = this.items[Math.ceil(this.top / ROW)]?.key;
      this.draw();
    });
  }

  get scrollTop() { return this.top; }

  index(key: string | undefined) {
    return key === undefined ? -1 : this.items.findIndex(item => item.key === key);
  }

  move(index: number) {
    const item = this.items[Math.max(0, Math.min(this.items.length - 1, index))];
    if (item) this.reveal(item.key);
  }

  /** 换内容。keep 为真时，上方行数变化后当前看到的行留在原处。 */
  set(items: T[], keep: boolean) {
    const anchor = keep ? this.items[Math.floor(this.top / ROW)] : undefined;
    const offset = this.top % ROW;
    this.items = items;
    this.body.style.height = items.length * ROW + "px";
    const at = this.top > 0 && anchor ? this.index(anchor.key) : -1;
    this.restore(!keep ? 0 : at < 0 ? this.top : at * ROW + offset);
  }

  restore(top: number) {
    this.top = top;
    if (!this.element.clientHeight) return;
    this.element.scrollTop = top;
    this.draw();
  }

  reveal(key: string) {
    const at = this.index(key);
    if (at < 0) return;
    this.active = key;
    const height = this.element.clientHeight;
    const top = at * ROW;
    if (!height && window.mobileFiles) this.restore(top);
    else if (top < this.top) this.restore(top);
    else if (top + ROW > this.top + height) this.restore(top + ROW - height);
    else this.draw();
  }

  draw() {
    const from = Math.max(0, Math.floor(this.top / ROW) - 5);
    const to = Math.ceil((this.top + this.element.clientHeight) / ROW) + 5;
    this.body.replaceChildren(...this.items.slice(from, to).map((item, offset) => {
      const row = this.render(item);
      const at = from + offset;
      row.style.top = at * ROW + "px";
      row.id = `${this.element.id}-${at}`;
      row.classList.toggle("active", item.key === this.active);
      return row;
    }));
    const at = this.index(this.active);
    if (at >= from && at < to) this.element.setAttribute("aria-activedescendant", `${this.element.id}-${at}`);
    else this.element.removeAttribute("aria-activedescendant");
  }
}
