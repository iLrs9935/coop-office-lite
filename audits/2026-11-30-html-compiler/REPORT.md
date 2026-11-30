# COLite 0.19.0-alpha · HTML Compiler 1.0.0

2026-11-30，macOS Apple Silicon 本机交付。

## 已实现

GUI HTML 工作台、CLI `compile` / `spec`、MCP `document_compile` / `document_compile_spec` 共用 Rust 编译服务、同一 HTML5 解析/资源策略及格式写入器。原有 Office、PDF、字体服务及 standalone Node 运行时继续复用。PDF 使用系统 WebKit，不附带 Chromium 或办公套件。

五种输出均可实际生成：PDF 保留文字；DOCX 原生段落、标题、列表、表格、图片、超链接；PPTX 原生文本框、表格、基础形状和图片；XLSX 原生工作表、类型、公式、缓存及合并；Markdown 保留语义。SVG 或显式视觉回退仅在相关局部转为图片。具体元素、CSS、扩展属性及限制见唯一规范源 `src/compiler/spec.json`，安装包内包含同版本 JSON 与生成的 Markdown。

工作台支持源码高亮、实时预览、打开/保存/另存为、本地资源文件夹、五格式多选导出、结果与警告、规范查看/复制/复制给 AI、六个模板、CLI/MCP 接入与诊断。沿用系统语言和简繁中日韩等界面语言、深浅及跟随系统外观。

CLI：`colite compile report.html --to pdf,docx,pptx,xlsx,md --output-dir ./output`。
规范：`colite spec --target pptx --format json`。
MCP：启动已安装的 COLite 可执行文件，参数 `mcp serve --stdio`；工作台会复制实际路径配置。AEGIS typed request、标准输入及多格式错误处理示例见 README。

默认保留已有文件，显式 overwrite 才覆盖。每个目标独立发布，部分失败返回退出码 7，已成功输出不丢失。无 GUI 启动要求、无交互审批。HTML JavaScript 不执行，远程资源不加载，本地资源限定在授权基础目录，越界和符号链接逃逸被拒绝。

## 验证证据

- Rust：1199 项通过，4 项原有忽略项。
- 安装包 CLI/实际 stdio MCP 协议与文件结构：99 项通过，见 compiler-results.json 与 mcp-results.json。
- 安装包工作台在系统 WebKit 中的 DOM/共享核心测试：22 项通过，见 workbench-results.json 与 workbench.png。包括中日韩、三种外观、编辑/预览/保存、规范/配置复制、五格式导出。该测试替代了文件选择和剪贴板传输，不能视为真实原生文件对话框的人工验收。
- 原有 MVP：73 项通过，见 mvp-regression-results.json。
- 设置 118 项、语言检测及 Markdown/模板相关桥接回归通过；生产前端资源验证通过。
- 实际检查 OOXML 包中的原生段落/标题、编号、合并、文本框、形状、图片、工作表、数值、布尔、日期与公式；三种 Office 文件均由现有 COLite 引擎读取、重新排版为 PDF，Word/PPT 页面渲染后视觉检查。PPT 局部 SVG 已修正并确认显示。
- 综合样本包括简繁中英日韩、系统/本地字体、本地 SVG、列表、合并、分页、多幻灯片、多工作表、公式；异常样本覆盖 CSS/未知属性降级、非法日期、长整数、类型缓存、无表格、无覆盖/显式覆盖、部分失败、脚本/网络/路径隔离。
- 独立 Chromium Markdown 浏览器测试未运行：开发机没有该测试所需 Playwright；未为此引入浏览器依赖。Markdown 桥接回归已通过。

## 能力边界

- 本次实测平台仅 macOS arm64。Windows/Linux 打包接线已加入，未运行 CI；尚缺 PDF/PPTX 原生布局适配器，依赖不可用时明确报错，不宣称五格式可用。
- Microsoft Office、WPS 未在本机实测；已验证的是 COLite/x2t 读取、排版及文件原生结构，不等同于所有外部软件兼容认证。
- 无原生图表、动画、OCR 或复杂 Office 正文编辑。图表属性保留为明确警告，不生成占位图表。
- Office 不嵌入本地 webfont；字体需安装，缺失情况会报告。PDF 可使用授权的本地字体。字体报告不是逐字形覆盖或实际替换关系的测量。
- XLSX 公式不由编译器求值，保存调用者提供的类型缓存或零/空值，打开时请求重算。外部工作簿/DDE/网络公式不支持。
- CSS 布局和 Office 文字度量有差异；复杂 CSS、生成内容、边框细节等降级报告为尽力检测，不能承诺任意 HTML 的像素一致。Markdown 合并单元格展平。XLSX 要求实际表格，忽略非表格视觉对象。
- 保存 HTML 到新位置不会自动复制资源目录。保留或重新选择资源文件夹。
- 原生保存/选择文件对话框和外部 Office 应用交互仍留给人工验收；不将组件测试冒充这些交互。

## 依赖、体积及发行

新增运行时代码仅 parse5 7.3.0 和其 entities 依赖，已打入约 369 KiB 的单文件；esbuild 为开发打包工具。带 MIT/依赖声明与示例字体 OFL 许可。Node 24.22.1 复用原 MVP，不新增第二套运行时；系统 AppKit/WebKit 无浏览器安装依赖。示例包含原有 Liberation 字体的未修改副本与许可。

基线安装包文件总字节 443,594,029；最终应用 445,280,776，增加 1.61 MiB；DMG 173.71 MiB（校验和见 release-manifest.json）。原有约 121 MB 的 Node 已计入基线。

本地产物使用 ad hoc 签名，未做 Apple 开发者签名/公证，不宣称为公证发布。最终 DMG、安装与只读挂载包验证的路径、校验和与尺寸见 release-manifest.json / package-verification.json。源码和 README 已更新；未推送或创建远程 Release。

最终只读 DMG 已挂载并在 PATH=/usr/bin:/bin 下通过 doctor、五格式综合编译和五份产物检查。安装版启动 HTML 综合示例的真实 Tauri 日志记录了 Workbench ready，见 installed-workbench-startup.txt。本机已更新 /Applications/COLite.app，CLI 启动器保持可用，原版本保留在 Trash；原有 MCP 连接需重新连接以加载新工具。
