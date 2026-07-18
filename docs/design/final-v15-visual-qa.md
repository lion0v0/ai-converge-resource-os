# Final Visual QA

## Active Baseline

- 工作台设计：`docs/design/picture/v15-signal-ops-system/`
- 当前工作台实现：`docs/design/picture/v15-frontend-implementation/`
- 当前 3D 进入页：`docs/design/picture/v16-entry-3d-implementation/`

V15 Signal Ops 是操作工作台的唯一视觉基线；V16 是独立进入页的当前实现。两者服务于不同路由，不是互相竞争的版本。

## Final Image Inventory

- V15 设计参考：10 张核心页面图。
- V15 前端实现：10 张 `1440x900` 页面截图。
- V16 进入页：4 个 Hero 视口、4 个语义滚动阶段以及桌面/移动工作台预览。

## Verified Viewports

工作台审计覆盖：

- `1024x768`
- `1279x800`
- `1280x790`
- `1280x800`
- `1366x768`
- `1440x900`
- `1536x730`
- `1920x1080`

进入页额外覆盖 `390x844` 移动视口、`prefers-reduced-motion`、WebGL 上下文丢失/恢复和静态降级。

## Current Gate

- Web 单元测试：`198 passed`。
- API 单元测试：`304 passed`。
- Web lint 与生产构建通过。
- 工作台外部 Chromium 审计：88 个路由/视口状态通过。
- 关键词流程审计：30 个状态通过。
- 业务闭环审计：27 个页面/视口状态通过。
- 控制台错误、页面水平溢出、控件横向越界、窄文字和布局不变量问题均为 `0`。

## Visual Invariants

- 正常浏览器 `100%` 缩放下，页面不得依赖缩小比例才能完整显示。
- 左侧导航、顶部命令栏、中央任务区、检查舱和底部日志保持稳定层级。
- 状态粒子只表达发现、审查、风险、授权、失败、归档和 Manifest，不穿过正文。
- `1024-1279px` 使用紧凑导航与可关闭覆盖式检查舱，不挤压主要表格。
- 所有关闭的检查舱从 DOM 移除，并由有标签的控制恢复，焦点正确返回。
- `prefers-reduced-motion` 禁用循环、闪烁和视差。

## Drift Risks

- Execution 不得变成绕过工具。
- Account Metadata 不得变成密码管理器。
- Risk & Audit 不得变成 CVE/SOC 威胁大屏。
- Source Map 不得退化成装饰网络图。
- Handoff 必须保持质量门和可解释校验，而不是卡片堆。
- Candidate Review 必须保持资源语境、来源与下一步行动。
- Command Palette 必须保持真实键盘语义和焦点管理。

## Future Pass Criteria

- 继续使用本文件列出的三组最终图片。
- 保持 V15 壳层比例、状态色和背景模式。
- 在目标视口上保持无横向溢出、无文字重叠、无裁切主操作。
- 所有可见控制必须真实执行、打开类型化预览，或明确说明不可用原因。
- 设计变化后重新运行 `scripts/audit-v15-ui.mjs` 与业务闭环验证。
