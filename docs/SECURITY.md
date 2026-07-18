# Security And Privacy

## Trust Model

AI Converge Resource OS 是单用户、本地优先工具。它只处理公开资源或用户已经获得合法访问权的资源，不承担账号托管、Secrets 管理或自动登录职责。

## Never Persist

以下信息不得进入数据库、日志、Manifest、测试夹具或 Git：

- 密码、API Key、Access Token、Refresh Token。
- Cookie、Authorization Header、浏览器 Storage State。
- 2FA 种子、验证码、会话导出或代理凭据。
- 带敏感查询参数的 URL。

输入校验和日志清洗会拒绝或脱敏常见别名，例如 `password`、`token`、`cookie`、`session`、`api_key`、`access_token` 和 `refresh_token`。

## Manual Relay

登录、2FA、验证码、微信公众号、网盘和受限账号访问必须在用户控制的外部浏览器中完成。系统只能接收用户随后明确提交的公开/授权后 URL 或本地文件，不保存浏览器状态，也不尝试绕过平台限制。

## Local Files

- `.env`、SQLite、归档、导出、运行日志、截图和缓存均由 `.gitignore` 排除。
- `.env.example` 只能包含无密钥占位符。
- Manifest 导出前必须验证 `no_secrets`、来源、归档记录和 SHA-256。
- 去重决策不删除、移动或合并原文件。

## Before Publishing

```powershell
git status --short
git ls-files | Select-String -Pattern '\.env$|\.db$|\.sqlite|runtime-screenshots'
rg -n --hidden -S --glob '!node_modules/**' --glob '!.git/**' "sk-|api[_-]?key|access[_-]?token|client[_-]?secret|authorization:|password=" .
```

发现疑似密钥时，应立即从工作树和 Git 历史中移除并在对应服务轮换；不要只依赖字符串替换。
