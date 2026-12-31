# 自托管部署（Docker PostgreSQL）

目标架构：

- 宿主机 Nginx 负责 HTTPS 与反向代理
- Docker `postgres:17-alpine`：数据库（仅容器内网访问）
- Docker `postgrest/postgrest`：兼容原 Neon Data API / 前端 PostgREST 查询协议
- Docker `backend`：Better Auth + 任务 API + 图片文件存储 + Worker 调度
- 图片目录 `/opt/ai-image/images` 挂载到后端容器 `/data/images`
- 前端继续部署在 GitHub Pages

## 目录

```text
/opt/ai-image/
├── docker-compose.yml
├── .env
├── backend/                 # 仓库代码
├── postgres-data/
├── postgres-init/           # 首次建库脚本
├── shared/jwks.json         # Better Auth 公钥，供 PostgREST 校验 JWT
├── images/
└── backups/
```

## 启动顺序

1. 把仓库放到 `/opt/ai-image/backend`。
2. 把 `deploy/selfhost/docker-compose.yml` 复制为 `/opt/ai-image/docker-compose.yml`。
3. 把 `deploy/selfhost/postgres-init` 复制到 `/opt/ai-image/postgres-init`。
4. 把 `.env.selfhost.example` 复制为 `/opt/ai-image/.env` 并填写强密码与模型密钥。
5. 执行 `docker compose up -d --build postgres backend` 启动数据库与后端；后端会生成 `/shared/jwks.json`。
6. 执行 `docker compose up -d postgrest`；PostgREST 等待 JWKS 文件出现后再启动。

## 数据导入

`postgres-data` 首次初始化后，先创建兼容角色和 `auth.uid()`，再导入 Neon 导出的
`public` / `neon_auth` 两个 schema。导入脚本不负责推断表结构，始终以 Neon 的
`pg_dump` 结果为准。

恢复完成后必须执行 `post-restore.sql`，确保 `authenticated` / `anonymous`
角色持有原有 Data API 所需的对象权限。
