# System Architecture

## System Context

AI Converge Resource OS 是本地运行的单用户资源获取系统。Web 客户端通过本地 FastAPI 调用领域服务；SQLite 保存工作状态；归档与 Manifest 写入受管理目录。外部学习系统只消费导出的 Manifest，不与本项目共享数据库或凭据。

```text
React workbench
      |
      v
FastAPI routes -> application services -> SQLite WAL
      |                    |                 |
      |                    v                 v
      |              controlled HTTP     durable state
      v
managed archive + manifest exports
```

## Runtime Stack

- Frontend：Vite、React 19、TypeScript、Three.js、Zustand、Zod、Lucide、Vitest。
- Backend：FastAPI、Pydantic v2、Python `sqlite3` WAL、httpx、pytest。
- Verification：外部 Chrome/Chromium CDP 审计，不依赖内置浏览器。

默认开发地址：Web `127.0.0.1:5173`，API `127.0.0.1:8002`。Vite 通过 `VITE_API_PROXY_TARGET` 或 `API_PORT` 覆盖代理目标。

## Repository Boundaries

```text
apps/web/      React UI, entry experience, route pages, typed API client
apps/api/      FastAPI composition, schemas, services, persistence, tests
data/          local SQLite, archive and exports (ignored)
docs/          current product, architecture, security and design sources
scripts/       external-browser visual and workflow verification
```

运行数据、下载内容、导出、日志、截图、缓存、`.env` 和浏览器状态不得进入 Git。

## Backend Layers

### HTTP Composition

`apps/api/app/main.py` 负责依赖组合、Pydantic 边界和 HTTP 错误翻译。路由不得自行复制业务状态机或跨存储事务。

### Application Services

`apps/api/app/services/` 按职责拆分：

- `discovery` / `search_planner` / `search_relay`：意图解析、来源规划和人工搜索接力。
- `candidate_decisions`：候选预检、提交、幂等和批量结果。
- `acquisition` / `local_import` / `manual_relay`：公共获取、本地导入和人工接力关联。
- `execution` / `workflow`：运行、步骤、取消、重试和状态转换。
- `catalog`：资源、元数据版本、归档健康和去重决策。
- `manifest`：非写入预览、验证、导出、补偿和回执。
- `timeline` / `operations` / `work_items`：游标读取、操作回执和跨对象工作项视图。

服务层使用明确端口/回调表达数据库、文件和网络副作用。业务失败使用安全错误码，不向客户端暴露原始异常、绝对路径或敏感 URL。

## Durable Model

主要实体：

- `Task`：用户意图和受控状态机。
- `Candidate`：来源规范化后的候选及决策。
- `Run` / `RunStep` / `RunEvent`：一次执行及每个来源的独立轨迹。
- `Resource` / `ArchiveRecord`：归档目录、哈希、来源和完整性。
- `DedupeGroup` / metadata revisions：非破坏性去重与不可变元数据历史。
- `AuditEvent`：追加式脱敏审计。
- `OperationReceipt`：幂等操作的可查询结果。
- `ManifestValidation`：Manifest 质量门记录。

核心任务状态：

```text
draft -> searching -> reviewing -> confirmed
      -> acquiring -> waiting_human -> verifying
      -> archived -> export_ready -> exported
```

失败分支为 `partial_failure`、`failed`、`cancelled`。所有转换由后端守卫，客户端不能直接跳过步骤。

## Discovery And Acquisition

- 自动发现只访问无登录的公开元数据：GitHub、arXiv、显式 RSS 和可选 SearXNG。
- 平台受限、微信公众号、网盘和登录场景进入 `manual_relay`，系统不托管凭据。
- 公共下载不接受客户端任意 URL；只使用服务端已确认候选，禁用环境代理继承，并逐次检查 DNS 与重定向。
- 下载与导入写入临时 `.incoming` 文件，完成大小、类型和 SHA-256 校验后再提升到归档。
- 文件提升后的数据库失败必须补偿删除新文件并记录失败运行。

## API Surface

API 按业务能力分组：

- Dashboard / Work Items / Tasks。
- Discovery plan / Candidates / Candidate decisions。
- Runs / Steps / Events / Retry / Cancel。
- Resources / Metadata revisions / Dedupe / Readiness。
- Adapters / Archive health / Account metadata。
- Audit cursor pages / Retention preview and commit。
- Manifest preview / validate / export / operation receipt。

成功载荷由 Pydantic 输出并在前端用 Zod 再验证。新增错误逐端点使用包含 `code`、`message`、`retryable` 和安全上下文的 envelope，同时保持已发布成功载荷兼容。

## Frontend Architecture

- `Root.tsx` 区分独立进入页 `/` 与工作台入口。
- `WorkbenchRoot.tsx` 和 `App.tsx` 负责应用壳、路由和共享上下文。
- `V15*Page.tsx` 承担页面级任务；`components/v15/` 放置共享操作组件。
- `lib/api.ts` 和 `lib/schemas.ts` 是网络与运行时验证边界。
- Zustand 仅保存展示偏好、选择和导航上下文；服务器事实不得被本地假成功覆盖。
- URL 中只保存不透明实体标识，不保存文件路径、授权信息或敏感查询参数。

## Manifest Boundary

Manifest 每个资源至少包含标识、标题、类型、受管理本地路径、SHA-256、来源、授权说明、审计引用、溯源、去重和元数据。预览是纯读取；导出验证选中资源和归档事实后原子写入受管理目录，并回写资源/任务状态和操作回执。

`no_secrets` 只有在所有字段通过禁用键和敏感值检查后才能为 `true`。

## Security Constraints

- 不接受或保存密码、API Key、Token、Cookie、2FA、验证码、Authorization Header 或浏览器 Storage State。
- URL 禁止内嵌凭据、敏感查询参数和不安全目标地址。
- 不绕过付费墙、验证码、私密群或平台访问控制。
- 日志与错误不得包含原始异常、用户绝对路径或带查询参数的敏感 URL。
- Retention 清理必须先预览，只能删除过期且未被资源引用的事件。

完整规则见 `docs/SECURITY.md`。

## Verification Gates

```text
npm run test:api
npm run lint:web
npm run test:web
npm run build:web
node scripts/audit-v15-ui.mjs
node scripts/verify-business-closure.mjs
```

浏览器审计覆盖主要路由、命令面板、缩放为 `100%` 的目标桌面视口、紧凑检查舱、关键词流程、人工接力、单来源重试和 Manifest 导出。
