# PDF Canvas 验证记录

日期：2026-11-30（Asia/Taipei）
版本：COLite 0.20.0-alpha
环境：macOS 26.5.1，Apple Silicon arm64

本机安装已更新至 `/Applications/COLite.app`。安装包为
`dist-releases/COLite_0.20.0-alpha_aarch64.dmg`，180,444,224 字节，约 172.1 MiB。
应用使用本地 ad hoc 签名；本轮未制作 Intel/Windows/Linux 安装包，也未进行
Developer ID 签名或公证。

## 已实现

| 能力 | 本次结果 |
| --- | --- |
| 对象交互 | 原生识别后的文字、图片、图形统一单选、Shift 多选、混合框选、拖动、八方向缩放、比例缩放、旋转 |
| 文字与快捷键 | 双击进入原生文字编辑；复制、粘贴、快速复制、删除、方向键微调及撤销/重做 |
| 多对象 | 整体移动、缩放、旋转；单次指针操作提交一条原生撤销记录 |
| 智能吸附 | 页面边缘与中心、页边距、参考线、相关对象边缘与中心、等间距位置；缩放边缘与尺寸吸附；Alt/Option 绕过 |
| 辅助线 | 对齐线、中心线、等间距线、相邻间距数值、宽高提示；动态线结束时清除 |
| 精确属性 | X/Y/宽/高/旋转与画布双向更新；修正了原生编辑器抢夺属性输入焦点的问题 |
| 图片 | 移动、缩放、旋转、百分比裁剪、适应/填充替换、删除、复制与层级调整；替换单个实例不改同资源的其他实例 |
| 排列 | 相对页面或选择集合的六种对齐、水平/垂直等间距分布、四种前后层级操作 |
| 工作空间 | 会话内组合、取消组合、锁定/解锁、可选标尺、拖出/移动/删除/隐藏参考线 |
| 自动化 | CLI `pdf objects` 与 MCP `pdf_objects` 只读枚举类型、文本和几何；标识绑定文档 SHA-256、页与扫描索引 |

画布模块复用现有引擎、原生变换、保存和撤销设施，没有新增产品运行时或大型依赖。
拖动期间只改变 DOM/SVG 临时状态与对象预览，没有反复提交或重绘整页 PDF。

## 验证结果

| 检查 | 实际结果 | 证据 |
| --- | --- | --- |
| Rust 既有回归 | 1,199 通过，4 项原有忽略，0 失败 | `outputs/canvas-verification/rust-tests.log` |
| 确定性几何 | 不同缩放下屏幕阈值、吸附滞回、Alt 绕过、等间距、旋转边界、比例缩放、尺寸吸附与间距计算通过 | `scripts/test-canvas-geometry.cjs` |
| 生产 PDF SDK 交互 | 18 项通过，使用真实 PDF 与实际生产 SDK，无模拟绘图对象；无页面脚本异常 | `outputs/canvas-verification/editor-results.json` |
| 原生保存产物 | 7 项通过：五页可重开、文字层与键盘编辑保留、独立图片流保留、无选择 UI 注释、未编辑页内容流/图片字节保留且渲染一致 | `outputs/canvas-verification/save-results.json` |
| CLI/MCP 新接口 | 6 项通过，包含真实 stdio MCP 调用、版本标识稳定性和修改后的版本失效 | `outputs/canvas-verification/cli-results.json` |
| Office/CLI/MCP 回归 | 73 项通过 | `outputs/canvas-verification/office-regression/results.json` |
| HTML Compiler 回归 | 99 项通过，包含五种输出、原生 Office 回读/渲染及 MCP | `outputs/canvas-verification/html-regression/results.json` |
| 安装版 HTML 工作台 | 系统 WebKit 中 22 项通过，包含预览、导出、保存、语言/外观与自动化配置 | `outputs/canvas-verification/workbench-regression/gui-results.json` |
| PDF 桥接 | PDF 打开 10 项、PDF 保存 15 项通过；设置 118 项与界面语言检查通过 | 对应既有 `test-bridge-*.mjs` |
| 前端打包 | 1,266 个文件检查通过，新增模块已包含在构建与嵌入依赖中 | `outputs/canvas-verification/frontend-validation.log` |
| 安装产物 | 已安装应用与 DMG 内应用签名验证通过；doctor 健康 | `outputs/canvas-verification/installed-doctor.json`、`dmg-doctor.json` |

测试 PDF 包含嵌入字体的原有文字、矢量矩形，以及同一图片资源的两个实例。
五页中包含 0/90/180/270 度页面方向。坐标检查覆盖 0.5×、1×、2×的变换往返。
指针缩放和旋转检查覆盖实际控制点；未编辑的旋转页同时进行了保存前后的像素比较。
本轮未进行逐页人工旋转拖动验收或帧率基准测试。

## 本机应用实测

在实际 `/Applications/COLite.app` 的中文界面中，通过 CUA 操作验证：

1. 打开 PDF，启用画布及页面对象识别；对象列表显示文字、图形和两张原有图片。
2. 选中第一张图片，将 X 完整输入为 `35.00 mm`；方向键右移至 `35.35 mm`，撤销回到 `35.00 mm`。
3. 实际拖动图片后，属性显示 `X=46.24 mm、Y=132.10 mm`。一次撤销回到
   `X=35.00 mm、Y=139.70 mm`，重做恢复拖动结果。
4. 使用实际保存流程写入文件，未保存标记清除；回到首页再打开文件，图片仍处于修改后位置，PDF 页面不含选择框。
5. 安装版 CLI 独立重读该文件，得到第一张图片 `X=46.24478 mm、Y=132.10008 mm`；第二张图片位置保留。

记录位于 `outputs/canvas-verification/native-app-results.json`，保存后的文件为
`outputs/canvas-verification/installed-ui.pdf`。PDF 保存成功也记录在本机应用日志中。

DMG 已实际装载，验证其应用签名，并在仅提供 `/usr/bin:/bin` 的 PATH 下运行
doctor；结果确认使用 DMG 自带 Node 和资源，所有组件健康。随后从 DMG 内执行文件
重读保存后的 PDF 对象成功，镜像已正常卸载。

## 明确限制

- 原有内容通过既有引擎的 Edit Page 转换为绘图对象；编辑过的页面会重建其内容。
  不能承诺复杂字体、剪裁、透明度等内容普遍无损，也不是逐个原始内容操作符的无损编辑器。
  未支持的顶层识别对象会阻止 Canvas 页面转换；复杂组合、表格、图表、表单和注释仍使用原生工具。
- 已旋转单对象的局部轴缩放可用，但其缩放边缘/尺寸吸附未启用。
  含旋转对象的多选仅作等比例缩放，避免引入无法由现有对象几何表达的剪切。
- 组合、锁定、手动参考线只在当前编辑会话有效，不写入 PDF；这些工作空间元数据不参与 PDF 撤销记录。
- CLI/MCP 当前只新增只读对象枚举，尚未提供无界面的对象修改或图片替换接口。
  这些写操作通过 GUI 的独立会话服务复用。已连接的旧 MCP 会话需要重连才能发现新工具。
- 新画布标签提供中、繁中、英、日、韩文字；本轮原生界面实测中文，生产浏览器交互实测英文。
  其他语言保持原编辑器支持，新画布标签回退英文。

使用方式与模块说明见 [CANVAS.md](CANVAS.md)。以上限制属于实际版本边界，未将其描述为已完成能力。

仓库内提供[精简验证证据](audits/2026-11-30-pdf-canvas/)，包括原生界面、生产 SDK、保存与 CLI/MCP 的结果 JSON；本机用户路径已脱敏。上述 `outputs/` 下的完整产物和日志保留在本地，不随源码提交。
