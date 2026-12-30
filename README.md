# plugin-files

Tenon 的“文件”插件。在桌面右侧边栏和手机对话顶栏“更多 → 文件”里浏览当前对话目录，支持只读预览同仓库工作树中的文件。打开面板时才启动，不注入工具或说明。

## 功能

- **目录树**：显示对话实际使用的目录，含委派任务的 worktree。按需展开，默认隐藏 `.git` 和被 `.gitignore` 忽略的内容，可用眼睛按钮切换。
- **预览**：代码高亮、Markdown、HTML 和图片。HTML/HTM 超过 8 MB、其他文本超过 2 MB、图片超过 20 MB 或二进制文件只显示说明。代码超过 512 KB 不高亮，单行超过一万字只显示开头，复制仍是全文。
- **查找**：按文件名和路径匹配，空格分隔多个词，最多显示 100 个。
- **打开文件**：接手 `file` 链接，定位到指定行。当前对话目录内的文件同时在目录树里展开，其他工作树的文件只显示预览。
- **查看当前项目版本**：从对话打开 `<项目>-tasks/<任务>/` 下的文件时，如果原工作树不可用，且当前项目有同路径的普通文件，显示相对路径和内容可能不同的提示。点“查看当前项目版本”才单独打开当前文件；目录、查找和内嵌图片不走这个入口。
- **自动刷新**：关注已展开的目录和正在预览的文件，保留展开状态、滚动位置和定位的行。桌面重载窗口、重启应用或关闭标签后重新打开都会恢复。HTML 预览的内部滚动位置受隔离限制，文件更新时保留画面并显示刷新按钮，点击刷新或重新打开从页首开始。

## 安全

- 目录树和查找限于对话目录，指向目录外的链接显示为灰色，不能打开。
- 目录外的绝对路径只允许预览同仓库工作树中的文件。每次读取都从对话目录中的仓库（含子仓库）用 `git worktree list` 核对登记，路径和解析链接后的真实位置必须在同一棵工作树内。
- 桌面 HTML/HTM 可切换静态预览和源码。隔离框架不运行脚本、不联网，显示内联样式、内嵌图片和任务目录里的相对图片，图集中的图片按钮可点击放大。
- Markdown 按标签和属性名单重建，不运行脚本，不加载外部图片。两端网页均隔离，不能联网。
- 运行 git 时关闭 `core.fsmonitor`，避免浏览仓库时执行它配置的程序。

## 手机端

- `src/ui/mobile.ts` 连接 App 固定的对话和插件通道，复用桌面的目录、查找、文件分块和预览。窄屏先显示目录，点开文件后返回保留展开和滚动位置。宽屏并排显示。只在本次打开期间由 App 记住状态，重连重读内容，手机不用 `remember` 和 `recall`。
- 手机只显示 HTML 和 SVG 源码。Markdown 链接只在面板内定位，不跳转到外部网页。CSP 按哈希放行内联脚本，图片只允许 Blob。复制交给 App。
- `mobile.css` 接收 App 的主题和字号。`mobile-highlight.ts` 让源码和 Markdown 代码块共用一份 highlight.js 核心和常用语言，不打包桌面的 Shiki 语言包。没有语法的文件仍显示行号和定位。
- 并排检出 `mobile/` 后，在本仓运行 `node build-mobile.mjs` 更新 `../../mobile/assets/files.html`，再运行 `node build-mobile.mjs --check` 核对。生成物含第三方许可证，随手机仓提交。

## 结构

- `src/main.ts`、`src/panel.ts`：插件进程，处理协议消息和文件变化。
- `src/files.ts`、`src/find.ts`：读目录、读文件、查找。
- `src/places.ts`：关闭标签后保留的状态，存在插件数据目录的 `places.json`。
- `src/messages.ts`：网页和进程之间的消息。
- `src/ui/`：面板网页。

## 开发

用 Node 24 和 pnpm，按 `protocol/`、`daemon/`、`desktop/`、`plugins/files/` 并排检出，先构建协议。

```sh
pnpm install
pnpm lint && pnpm typecheck && pnpm test && pnpm build
tenon plugin install ./package
tenon plugin enable files
```

构建结果在 `package/`，自包含，第三方许可证在 `THIRD-PARTY-NOTICES.txt`。

端到端测试使用同级已构建的 daemon 和 desktop，在临时目录里运行，截图写到系统临时目录下的 `tn-w2-files/`。并行跑多份测试时，给每份设置不同的 `TMPDIR`。

```sh
pnpm e2e
```
