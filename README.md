<p align="center"><img src="logo/approved/colite-app-icon.png" alt="COLite Logo" width="112"></p>

<p align="center">
  <img src="assets/readme/colite-hero.png" alt="COLite — 本地文档、画布编辑与自动化共用一个核心" width="100%">
</p>

<h1 align="center">COLite</h1>

<p align="center"><strong>为人类、自动化程序和 AI Agent 准备的本地办公套件</strong></p>
<p align="center">Lightweight · Local-first · Automation-ready · AI-native</p>

<p align="center">
  <a href="https://github.com/iLrs9935/cn-office-lite"><img src="https://img.shields.io/badge/version-0.20.2--alpha-164b3d?style=flat-square" alt="Version 0.20.2-alpha"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-527765?style=flat-square" alt="AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/built_with-Tauri-527765?style=flat-square" alt="Built with Tauri">
  <a href="CANVAS-VALIDATION.md"><img src="https://img.shields.io/badge/validated-macOS_Apple_Silicon-527765?style=flat-square" alt="Validated on macOS Apple Silicon"></a>
</p>

<p align="center">
  <a href="#mcp-example">MCP 实例</a> ·
  <a href="#canvas">PDF 画布</a> ·
  <a href="#compiler">HTML 编译</a> ·
  <a href="#cli">CLI</a> ·
  <a href="#mcp">MCP 接入</a> ·
  <a href="#validation">验证与限制</a> ·
  <a href="#development">参与开发</a>
</p>

---

COLite 是轻量、本地优先的办公套件：人类通过桌面界面编辑，脚本通过 CLI 调用，AI Agent 通过 MCP 接入。基于 Tauri、Euro-Office 编辑器和 x2t，沿用同一套本地文档引擎，不绑定模型供应商，不内置云端 AI 服务。

> 人机协作的未来方向下，如何更高效的省tokens才是核心 
>           ————《鲁迅全集·算力经济学篇》，价敏电阻 x 鲁迅，2026

## 2026-12-02 更新

- 开场动画可关闭、只在程序启动时播放（默认），或在每次打开窗口时播放。
- 启动 SVG 按两倍宽高渲染，显示尺寸保持一致。首页和应用图标统一使用动画末帧。
- [下载 macOS Apple Silicon DMG](https://github.com/iLrs9935/coop-office-lite/releases/tag/v0.20.2-alpha) · [更新记录](CHANGELOG.md)

## 2026-12-01 更新

- 新 Logo：柔和果冻与毛玻璃质感，桌面图标带圆角和透明留白。
- 首页入口改为单排，支持左右箭头与键盘切换。
- 拼写检查支持选择本地词典或“无”，保存选择并保留导入入口。
- Office 文档打开后提示缺失字体，提供本机字体搜索替换、替换副本和官方获取入口；区分嵌入字体情况。

## 三套操作方案

<table>
<tr>
<th width="33%">给人类 · GUI</th>
<th width="33%">给自动化 · CLI</th>
<th width="33%">给 AI Agent · MCP</th>
</tr>
<tr>
<td>直接编辑 Office 与 PDF，或在 HTML 工作台粘贴源码、预览并导出。</td>
<td>用子命令和 JSON 串联转换、渲染、检查与批量任务。</td>
<td>用结构化工具查询规范、编译文档，再读取与渲染验收。</td>
</tr>
</table>

<a id="mcp-example"></a>

### MCP 实例 · 一句话生成 ChatGPT 宣传彩页

在支持标准 MCP 配置的客户端中，添加已安装的 COLite 服务（macOS 示例）：

```json
{
  "mcpServers": {
    "colite": {
      "args": [
        "mcp",
        "serve",
        "--stdio"
      ],
      "command": "/Applications/COLite.app/Contents/MacOS/colite"
    }
  }
}
```

连接后，向 Agent 输入：

> 试着用mcp通过html做一页chatgpt的宣传彩页，然后导出成pdf

Agent 编写 HTML，通过 COLite MCP 的 `document_compile` 工具导出 PDF。下面是这个例子的单页 A4 成品预览：

<p align="center">
  <a href="examples/mcp-chatgpt-brochure/chatgpt-brochure.pdf"><img src="assets/readme/mcp-chatgpt-brochure.png" alt="通过 COLite MCP 将 HTML 导出为单页 A4 ChatGPT 宣传彩页" width="640"></a>
</p>

[查看 HTML 源码](examples/mcp-chatgpt-brochure/index.html) · [查看 / 下载 PDF](examples/mcp-chatgpt-brochure/chatgpt-brochure.pdf)

HTML 与 PDF 均随仓库提供；已通过本机 COLite MCP 重新编译并核对渲染。字体环境变化可能影响版式。

也可用同一套本地引擎从 CLI 复现：

```sh
colite compile examples/mcp-chatgpt-brochure/index.html --to pdf --output-dir ./delivery
```

### CLI 示例 · 同一份 HTML，交付多种格式

```sh
# 同一份 HTML，交付 PDF、Word 和 Markdown
colite compile report.html --to pdf,docx,md --output-dir ./delivery

# Agent 通过标准 stdio 接入
colite mcp serve --stdio
```

### 当前能力

| 入口 / 模块 | 当前可用能力 |
| --- | --- |
| 桌面办公 | 文档、电子表格、演示文稿的打开、编辑、保存与 PDF 导出；PDF 原有编辑工具；Markdown 源码及预览 |
| PDF Canvas | 识别后的文字、图片和图形统一选择、变换、吸附、辅助线、图片裁剪替换、排列与标尺 |
| HTML 工作台 | 编辑与预览 HTML，五格式导出、内置模板、编译规范、复制给 AI |
| CLI | 文档检查与内容提取、转换、渲染、PDF 合并/拆分、字体检查、HTML 编译和批处理 |
| MCP | 有明确参数和结构化结果的本地文档工具，标准 stdio 传输 |
| 界面 | 简繁中文、日语、韩语及现有其他界面语言；自动识别系统语言；浅色、深色、跟随系统外观 |

打开 PPTX、DOCX、XLSX 及对应模板后，会自动检查本机未安装的字体，并提供可搜索的本机替代字体和已核验的官方获取入口。通过“另存替换副本并打开”生成新文件；有未保存编辑时须先保存。文件中的嵌入字体会单独提示，被替换字体的嵌入声明会从副本移除，其余字体和媒体保留。字体检查包含母版与样式声明，不代表每种字体都实际显示；替换后仍需检查排版。旧二进制格式、加密或数字签名文件不在此功能支持范围内。

Office 正文编辑继续使用现有编辑器。OCR、文档差异比较、原生图表编译及无界面 PDF 对象写操作不属于当前已实现功能。

<a id="canvas"></a>

## PDF Canvas · 像操作画布一样编辑页面

<p align="center">
  <img src="assets/readme/pdf-canvas.png" alt="真实生产 SDK 验收截图：选中并旋转 PDF 中的图片对象" width="900">
</p>

<p align="center"><sub>生产 PDF SDK 验收截图 · 原有图片的选择、控制点与旋转</sub></p>


打开 PDF，点击底部浮动工具栏的 **画布 / Canvas**。编辑原有页面时，先点击 **编辑页面对象 / Edit page objects**，由现有引擎识别为可编辑对象，注意：顶部工具栏的编辑文字无法触发本功能。

- 单击选择，Shift 多选，空白处拖动框选；对象拖动、八方向缩放、比例缩放、旋转；双击文字进入原生文字编辑。
- 复制粘贴、快速复制、删除、方向键微调；一次拖动提交一次原生撤销记录。拖动期间只更新临时预览。
- 六逻辑像素吸附阈值，不随页面缩放改变手感；支持页面边缘/中心、页边距、手动参考线、对象边缘/中心与等间距。Alt/Option 临时关闭吸附。
- 上下文属性提供 X、Y、宽、高、角度、图片裁剪、适应/填充替换，以及对齐、等间距分布和层级调整。替换单个图片实例不会修改其他共享资源实例。
- 可选标尺与参考线，以及会话内组合、锁定。辅助线、选择框及控制点属于界面，不写入 PDF。

**编辑边界：** 原有页面通过现有引擎重建为原生识别对象，并非对任意 PDF 内容操作符进行无损修改。复杂字体、透明度、裁剪等内容可能改变；不支持的顶层对象会阻止转换。未编辑页保留原有内容。已旋转单对象的缩放吸附受限；包含旋转对象的多选仅支持比例缩放。组合、锁定和参考线不跨会话保存。新画布标签支持中、繁中、英、日、韩，其他语言回退英文。

详见 [画布使用与架构](CANVAS.md) · [实际验收结果与限制](CANVAS-VALIDATION.md)。

<a id="compiler"></a>

## HTML Compiler · 一次创作，多格式交付

<p align="center">
  <img src="assets/readme/html-workbench.png" alt="真实工作台验收截图：HTML 源码、预览及五种格式导出结果" width="100%">
</p>

<p align="center"><sub>系统 WebKit 工作台验收截图 · HTML → PDF / DOCX / PPTX / XLSX / Markdown</sub></p>


从首页进入 **HTML 工作台**，粘贴 HTML 或打开本地文件，选择资源文件夹、导出格式和输出文件夹，即可本地编译。包含基础高亮、实时预览、保存/另存为、六个模板、警告报告及生成文件入口。

“编译规范”可按目标格式查看、复制，或点击 **复制给 AI**，发送给任意外部 AI，再把生成的 HTML 粘贴回来。COLite 不要求 MCP Client、AI 订阅或 API Key。

| 目标格式 | 原生输出与支持重点 | 主要限制 |
| --- | --- | --- |
| PDF | 系统 WebKit 打印排版、可搜索文字、本地字体、图片/SVG、表格及页面参数 | 当前原生适配器仅 macOS；不执行页面 JavaScript |
| DOCX | 可编辑标题、段落、列表、表格/合并、图片、链接、字体及分页 | 复杂 CSS 降级为语义排版；SVG 局部转图片；不嵌入 webfont |
| PPTX | 原生幻灯片、文本框、表格、基础形状、图片及位置 | 浏览器与 Office 文字度量不同；SVG/显式视觉回退局部栅格化；无原生图表 |
| XLSX | 多工作表、数字/文本/日期/布尔类型、原生公式与缓存、合并及基本样式 | 必须有实际表格；不计算公式，打开时请求重算；无图片/图表输出 |
| Markdown | 标题、段落、列表、引用、代码、表格、图片、链接和强调 | 移除视觉 CSS；合并单元格展平；本地图片转为 data URL |

以标准 HTML 为基础，少量 `data-colite-*` 属性表达幻灯片、工作表、数据类型、公式、分页及目标格式。唯一规范源为 [`src/compiler/spec.json`](src/compiler/spec.json)，GUI、CLI、MCP 共用；发行资源包含对应 JSON 和生成的 Markdown 规范。

默认不执行脚本、不访问远程资源。本地图片、字体及 CSS 必须位于授权基础目录内；绝对资源 URL、越界路径及符号链接逃逸被拒绝。超链接可保留为文档链接。浏览器预览不代表所有 Office 输出像素一致，应检查警告并渲染验收。HTML 另存为不会自动复制其相对资源。

<a id="cli"></a>


## 关于 AI 生成演示文稿的建议

COLite 以轻量化和本地文档编译为核心，不内置专用的 PPT 设计模板库。

如果所使用的 AI Harness 已提供成熟的 PPT Tool 或 Presentation Skill，建议优先考虑其原生工具。通过 COLite MCP 从零生成 HTML 并编译为 PPTX，在复杂演示文稿场景下不一定具有 Token 消耗优势。

COLite 更适合已有 HTML 源码、固定模板复用、批量生成、自动化编译以及需要统一文档生产流程的场景。

请根据实际任务选择成本更低、效果更好的工具，有的话 DM 我。 ————价敏电阻

## CLI · 从一条命令开始

已安装 macOS 应用的可执行文件为 `/Applications/COLite.app/Contents/MacOS/colite`。在工作台的 **CLI & MCP** 中查看实际路径、环境诊断，并安装 `~/.local/bin/colite` 启动器；确保该目录在 PATH 中。

```sh
colite --version
colite doctor --json
colite capabilities --json
colite info report.docx --layout --json
colite extract report.docx --format json
colite convert report.docx --to pdf -o report.pdf
colite render report.docx --dpi 150 -o report.pages
colite pdf merge a.pdf b.pdf -o merged.pdf
colite pdf split report.pdf --pages 2-5 -o selected.pdf
colite pdf objects report.pdf --pages 1 --json
colite fonts inspect report.docx --json
colite fonts list --json
colite compile report.html --to pdf,docx,pptx,xlsx,md --output-dir ./output
colite spec --target pptx --format json
colite compile --help
printf '<h1>本地报告</h1><p>COLite</p>' | colite compile - --to docx,md --output-dir ./output
```

CLI/MCP 无需启动主 GUI，不弹审批或交互确认。默认保留原文件及已有输出，明确传入 `--overwrite` 才覆盖。JSON 返回格式、路径、大小、逐目标结果、警告和缺失字体；大型文件返回路径和摘要。分页参数为从 1 开始的页码。

<details>
<summary><strong>退出码、对象标识与 AEGIS 批处理示例</strong></summary>

| 退出码 | 含义 |
| --- | --- |
| 0 | 成功 |
| 2 | 参数错误 |
| 3 | 输入或文档格式错误 |
| 4 | 格式不支持或依赖不可用 |
| 5 | 引擎或 I/O 失败 |
| 6 | 输出冲突 |
| 7 | 多目标/批量部分失败；已成功文件保留 |

`pdf objects` 与 MCP `pdf_objects` 当前只读。ID 绑定文件内容版本、页码及扫描索引，与 GUI 会话 ID 不通用。原始扫描对象不保证全部可转换编辑。字体检查报告声明字体与系统字体差异，不宣称测量实际替换关系或逐字形覆盖。

### AEGIS / 批处理示例

保存下面内容为 `job.json`，执行 `colite request --input job.json`：

```json
{
  "operation": "compile",
  "path": "/work/report.html",
  "targets": ["pdf", "docx", "md"],
  "output_dir": "/work/delivery",
  "base_dir": "/work",
  "page": {"size": "A4", "margin": "16mm"},
  "overwrite": false
}
```

多份请求放入 JSON 数组，以 `colite batch --input jobs.json` 顺序执行；也支持 `--input -` 从标准输入读取。遇到退出码 7，应处理各目标状态，不丢弃成功产物。

</details>

<a id="mcp"></a>

## MCP · 接入你的 Agent

使用工作台 **CLI & MCP → 复制 MCP 配置** 获取实际安装路径。通用客户端的 macOS 示例：

```json
{
  "mcpServers": {
    "colite": {
      "command": "/Applications/COLite.app/Contents/MacOS/colite",
      "args": ["mcp", "serve", "--stdio"]
    }
  }
}
```

Codex 等支持 stdio MCP 的客户端使用同一可执行文件与参数。升级后重新连接以发现新增工具。COLite 不暴露任意 Shell 执行入口。

| 工具 | 功能 |
| --- | --- |
| `document_compile_spec` / `document_compile` | 查询编译规范 / 单格式或多格式编译 |
| `document_inspect` / `document_read` | 文档属性、页数及结构化内容读取 |
| `document_convert` / `document_render` | Office 转换 / 页面渲染 |
| `pdf_merge` / `pdf_extract` / `pdf_objects` | PDF 合并 / 页面提取 / 原生对象只读枚举 |
| `font_inspect` / `fonts_list` | 缺失字体检查 / 字体列表 |
| `system_doctor` / `system_capabilities` | 环境健康及可用能力 |

MCP 路径使用绝对路径。`document_compile` 接收 `path` 或内联 `html`、`targets`、`output` 或 `output_dir`、`base_dir`、`page` 和 `overwrite`。推荐闭环：查询规范 → 生成 HTML → 编译 → 检查警告 → `document_render` 视觉检查 → 修改后重新编译。

<a id="validation"></a>

## 验证与已知限制

0.20.0-alpha 的已留存验收记录：Rust **1199 通过 / 4 忽略**、生产 PDF SDK 画布交互 **18 项**、PDF 保存 **7 项**、对象枚举 CLI/MCP **6 项**、原有 MVP **73 项**、HTML 编译 **99 项**、工作台组件 **22 项**。实际 macOS 应用已操作原有图片、输入位置、拖动、撤销重做、保存并重开；DMG 已挂载并使用包内运行时执行诊断。

详见 [画布验收记录](CANVAS-VALIDATION.md) 和 [编译器验收记录](audits/2026-11-30-html-compiler/REPORT.md)。这些记录描述对应日期和样本，不构成任意 PDF 的无损保证。Microsoft Office/WPS 未在本机验证；Windows/Linux 尚缺 HTML PDF/PPTX 原生布局适配器。未进行帧率基准或全部页面旋转的人工交互验收。

<a id="development"></a>

## 架构与开发

<details>
<summary><strong>共享核心、源码构建与验证命令</strong></summary>


```text
GUI / CLI / MCP
       ↓
共享文档核心（Rust 请求、字体、转换、原子输出）
       ├─ x2t + 现有 Office / PDF 引擎
       ├─ HTML Compiler：HTML5 解析、资源策略、原生 OOXML 写入
       └─ PDF Canvas：独立几何计算 + 原生编辑会话服务 + UI 覆盖层
```

解析器随编译器打包，Node 独立运行时随应用交付；用户无需 Node、Rust、Python、Chromium 或完整办公套件。macOS HTML 布局复用系统 WebKit。PDF Canvas 未增加产品运行时或 npm 依赖。

开发源码需 Node、Rust 及对应平台工具链；macOS 原生辅助程序需要 Xcode 命令行工具。递归检出上游编辑器子模块：

```sh
git clone --recursive https://github.com/iLrs9935/cn-office-lite.git
cd cn-office-lite
npm install
npm --prefix src/compiler ci
npm --prefix src/compiler run build
```

完整编辑器构建和 x2t 资源准备沿用仓库 `scripts/setup*`、`scripts/get-x2t*`、`scripts/prepare-dist*` 与平台 CI。`scripts/stage-compiler.mjs` 负责规范、模板、许可、原生辅助程序和 standalone Node 运行时的打包；构建时可下载运行时，安装后本地转换不依赖网络。不要将仅编译 Rust 可执行文件视为完整发行包。

针对性验证脚本：

```sh
node scripts/test-canvas-geometry.cjs
python3 scripts/test-headless-mvp.py --binary /Applications/COLite.app/Contents/MacOS/colite --output /tmp/colite-mvp-check
python3 scripts/test-html-compiler.py --binary /Applications/COLite.app/Contents/MacOS/colite --output /tmp/colite-html-check
python3 scripts/test-workbench-gui.py --binary /Applications/COLite.app/Contents/MacOS/colite --output /tmp/colite-workbench-check
```

画布生产 SDK 与保存测试的流程见 [CANVAS.md](CANVAS.md)。测试输出目录须为新目录。构建产物、本机缓存和完整运行日志不作为源代码提交。

</details>

## Credits and attribution

Euro-Office Lite is a lightweight desktop shell around the document editors of the [Euro-Office](https://github.com/Euro-Office) project, an independent community fork of the editors originally developed by ONLYOFFICE (Ascensio System SIA). The editing engine ([sdkjs](https://github.com/Euro-Office/sdkjs)) and UI ([web-apps](https://github.com/Euro-Office/web-apps)) are included as submodules under AGPL-3.0, with a few small patches applied at build time (see `patches/`). The x2t document converter binaries are currently taken unmodified from [ONLYOFFICE Desktop Editors](https://github.com/ONLYOFFICE/DesktopEditors) releases, and the scripts x2t uses for PDF export are built from [ONLYOFFICE/sdkjs](https://github.com/ONLYOFFICE/sdkjs) at the tag that matches the converter; their corresponding source is available at [ONLYOFFICE/core](https://github.com/ONLYOFFICE/core) and ONLYOFFICE/sdkjs under the matching version tags (AGPL-3.0). On Windows, the converter also ships with the Microsoft Visual C++ runtime files it needs (msvcp140.dll, vcruntime140.dll and vcruntime140_1.dll), redistributed under the Microsoft Visual Studio license terms. All credit for the editing engine belongs to their respective developers.

The upstream project provides the Tauri v2 desktop shell, native file operations, printing, PDF export and platform packaging. This COLite fork adds local CLI/MCP services, the HTML compiler/workbench, PDF Canvas and interface adaptations. Upstream release-signing claims do not apply to COLite’s locally signed alpha packages.

- Supplemental editor interface translations in `src/editor-locale-overrides.json`
  include translations by Ascensio System SIA and contributors from
  [ONLYOFFICE web-apps](https://github.com/ONLYOFFICE/web-apps/tree/f79972a400c3a696490094961772d1f86fac1b82)
  and [Euro-Office web-apps](https://github.com/Euro-Office/web-apps/tree/53dd1a19a7a9a7dc670545e6a04443b7b8a31ea1).
  The supplemental translations are licensed under
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
  Some Traditional Chinese strings were adapted from the Simplified Chinese
  translations using [OpenCC](https://github.com/nk2028/opencc-js).

## License

[AGPL-3.0](LICENSE)
