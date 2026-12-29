# plugin-files

Tenon 的“文件”插件。在桌面端右侧边栏浏览当前对话目录，支持只读预览同仓库工作树中的文件。打开面板时才启动，不注入工具或说明。

## 功能

- **目录树**：显示对话实际使用的目录，含委派任务的 worktree。按需展开，默认隐藏 `.git` 和被 `.gitignore` 忽略的内容，可用眼睛按钮切换。
- **预览**：代码高亮、Markdown、HTML 和图片。HTML/HTM 超过 8 MB、其他文本超过 2 MB、图片超过 20 MB 或二进制文件只显示说明。代码超过 512 KB 不高亮，单行超过一万字只显示开头，复制仍是全文。
- **查找**：按文件名和路径匹配，空格分隔多个词，最多显示 100 个。
- **打开文件**：接手 `file` 链接，定位到指定行。当前对话目录内的文件同时在目录树里展开，其他工作树的文件只显示预览。
- **自动刷新**：关注已展开的目录和正在预览的文件，保留展开状态、滚动位置和定位的行。重载窗口、重启应用或关闭标签后重新打开都会恢复。HTML 预览的内部滚动位置受隔离限制，文件更新时保留画面并显示刷新按钮，点击刷新或重新打开从页首开始。

## 安全

- 目录树和查找限于对话目录，指向目录外的链接显示为灰色，不能打开。
- 目录外的绝对路径只允许预览同仓库工作树中的文件。每次读取都从对话目录中的仓库（含子仓库）用 `git worktree list` 核对登记，路径和解析链接后的真实位置必须在同一棵工作树内。
- HTML/HTM 可切换静态预览和源码。隔离框架不运行脚本、不联网，显示内联样式、内嵌图片和任务目录里的相对图片，图集中的图片按钮可点击放大。
- Markdown 按标签和属性名单重建，不运行脚本，不加载外部图片。网页由桌面端隔离，不能联网。
- 运行 git 时关闭 `core.fsmonitor`，避免浏览仓库时执行它配置的程序。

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
