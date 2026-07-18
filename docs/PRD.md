# Product Requirements

## Goal

为单个技术型用户提供一套本地优先的资源获取工作流：发现公开或已授权资源，判断来源与风险，完成允许的获取步骤，归档与去重，并输出可交给独立学习系统的 `resource_manifest`。

## Primary User

需要持续整理 408 学习资料、代码仓库、论文、公开课、博客和个人授权资源的单一所有者。

## Core Workflow

```text
search -> candidates -> confirm -> acquire/manual relay -> verify -> archive -> export manifest
```

关键状态必须跨页面连续，刷新后仍能看到任务、候选、运行步骤、阻塞原因、资源、归档校验和下一步行动。

## Delivered Scope

- `/`：独立的 Three.js 动态进入页，不依赖 API 才能渲染。
- `/app`：任务工作台，展示待审、需授权、失败、待归档、风险和 Manifest 状态。
- Candidate Review：候选筛选、确认/稍后/拒绝、批量预检和操作回执。
- Execution / Manual Relay：运行步骤、失败恢复、单来源重试、人工 URL/文件回填。
- Resource Library：资源目录、元数据版本、归档健康、来源链和非破坏性去重。
- Handoff：Manifest 预览、验证、幂等导出与历史回执。
- Source Map：连接器能力、状态和安全边界。
- Risk & Audit：追加式、脱敏、游标分页的运行与审计轨迹。
- Account Metadata：仅保存账号提示与授权范围，不保存任何秘密。
- Settings：保留策略、预览式日志清理、显示偏好和本地状态重置。

## Discovery Matrix

| Source | Mode | Boundary |
| --- | --- | --- |
| Local catalog | Automatic | 只检索本地已归档元数据 |
| GitHub | Automatic | 公开仓库元数据，不转发凭据 |
| arXiv | Automatic | 公开元数据与公开 PDF |
| Public RSS | Optional automatic | 仅使用本机显式配置的公开 Feed |
| SearXNG | Optional automatic | 仅使用本机显式配置的实例 |
| WeChat / Zhihu / Bilibili / CSDN | Manual relay | 外部浏览器搜索或授权，不抓取受限内容 |
| Cloud drives / login-required sites | Manual relay | 用户完成登录、验证码和授权后再回填 |

## Functional Requirements

- 每个搜索来源拥有独立、持久化的步骤状态、耗时和失败原因。
- 搜索失败不得伪造候选；可重试来源创建关联的新运行，不改写原运行。
- 候选决定、导入、下载、归档验证和 Manifest 导出必须写入脱敏审计。
- 公共下载只能使用服务端持有且已确认的候选 URL，并执行 DNS、重定向、类型、大小、哈希和临时文件守卫。
- 人工接力回填必须规范化、幂等并与 Task、Candidate、Run、RunStep 和 Audit 关联。
- Manifest 预览不得写文件或验证历史；导出必须绑定匹配的预览和操作回执。
- 不支持的操作必须明确禁用并说明原因，不得呈现伪成功。

## Quality Requirements

- 正常浏览器 `100%` 缩放下支持 `1024x768` 至 `1920x1080` 的目标桌面范围。
- 页面不得出现水平溢出、关键控件越界、文字重叠、未命名图标按钮或控制台错误。
- `prefers-reduced-motion` 下关闭循环、闪烁和视差，仅保留静态状态信号。
- API 成功载荷由 Pydantic 与 Zod 双侧验证；错误提供安全、可执行的机器码。
- 所有集合读取必须有合理边界，审计和运行事件使用不透明游标。

## Non-Goals

- 公开资源站、资源分发或多用户 SaaS。
- 密码、Token、Cookie、2FA、验证码或浏览器会话金库。
- 绕过付费墙、验证码、私密群、平台限制或访问控制。
- 自动登录或将用户凭据转发给第三方连接器。
- 自建题库或直接修改独立的 Obsidian 学习项目。

## Acceptance Gate

- 完整用户流程可从关键词/已知路径开始，经过审查、获取或人工接力、校验、归档并导出 Manifest。
- API、Web 单元测试、lint、生产构建与外部 Chromium 工作流审计全部通过。
- 受跟踪文件不包含真实密钥、个人绝对路径、运行数据库、下载文件、日志或浏览器状态。
