# AI Converge Resource OS

AI Converge Resource OS 是一个本地优先的私人资源获取工作台。它把公开资源发现、候选审查、人工接力、受控获取、归档去重、审计和 `resource_manifest` 导出串成一条可追踪流程。

![AI Resource OS 工作台](docs/design/picture/v15-frontend-implementation/01-home-v15-frontend-1440x900.png)

## 核心能力

- 关键词检索与已知链接/路径录入。
- GitHub、arXiv、公开 RSS 和可选 SearXNG 的无凭据公开发现。
- 微信公众号、网盘、登录、验证码和 2FA 等场景的人工接力。
- 候选确认、来源风险、授权范围、失败恢复和单来源重试。
- 公共文件受控下载与本地文件导入，包含 DNS、重定向、类型、大小和 SHA-256 守卫。
- 资源目录、元数据历史、非破坏性去重、归档校验和追加式审计。
- Manifest 预检、校验、幂等导出和操作回执。

## 安全边界

本项目不保存密码、Cookie、Token、API Key、2FA 种子或浏览器会话，不绕过付费墙、验证码、私密群和平台限制。所有敏感授权步骤由用户在外部浏览器中完成，系统只从用户明确提供的授权后链接或本地文件继续处理。

详细规则见 [SECURITY.md](docs/SECURITY.md)。

## 技术栈

- Web：Vite、React、TypeScript、Three.js、Zustand、Zod、Lucide。
- API：FastAPI、Pydantic v2、SQLite WAL、httpx。
- 验证：Vitest、pytest、外部 Chrome/Chromium 视觉审计。

## 本地启动

要求 Node.js 22+ 和 Python 3.11+。在 Windows PowerShell 中：

```powershell
npm install
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r apps/api/requirements.txt
```

分别启动 API 和 Web：

```powershell
npm run dev:api
npm run dev:web
```

- 进入页：`http://127.0.0.1:5173/`
- 工作台：`http://127.0.0.1:5173/app`
- API 健康检查：`http://127.0.0.1:8002/health`

可选环境变量记录在 [.env.example](.env.example)。项目不会自动读取或提交真实 `.env`；请通过本机 shell 或进程管理器注入配置。

## 验证

```powershell
npm run lint:web
npm run test:web
npm run build:web
npm run test:api
node scripts/audit-v15-ui.mjs
node scripts/verify-business-closure.mjs
```

## 文档

- [产品定位](docs/PRODUCT.md)
- [当前需求](docs/PRD.md)
- [系统架构](docs/ARCHITECTURE.md)
- [视觉设计](docs/DESIGN.md)
- [最终设计包](docs/design/README.md)
- [安全与脱敏](docs/SECURITY.md)

运行数据库、归档文件、导出文件、截图、日志、缓存和本地环境变量均被 Git 忽略。
