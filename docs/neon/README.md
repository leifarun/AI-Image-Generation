# Neon 部署说明

## 运行时架构

- PostgreSQL：Neon 项目 `ai-image-generation`（`aws-ap-southeast-1`）
- 登录：Neon Managed Better Auth
- 浏览器数据库访问：Neon Data API + RLS
- 图片：Neon Object Storage 私有桶 `task-results`、`task-references`
- 后端：Neon Function `api`（任务处理、图片签名/上传、管理员账号辅助）
- 定时兜底：Neon Function Trigger `process-fallback`，每 2 分钟执行；无标记时做一次轻量自愈检查
- 队列领取：`claim_next_task()` 只续跑仍有缺图或待重做目标的部分任务；已结束的部分失败任务不会阻塞新任务

## 首次配置

1. 运行 `npx neon@latest link` 关联项目，再运行 `npx neon@latest env pull` 写入 Neon 注入变量。
2. 在 `.env` 中填写 `ARK_API_KEY`、`FOURS_API_KEY` 以及独立后台服务账号的 `NEON_WORKER_EMAIL`、`NEON_WORKER_PASSWORD`。
3. 执行：

   ```bash
   npx neon@latest deploy --env .env
   ```

4. 修改数据库/RLS 后刷新 Data API Schema：

   ```bash
   npx neon@latest data-api refresh-schema
   ```

## 分支

`neon.ts` 是服务声明源。部署前先执行 `npx neon@latest config plan --env .env` 检查变更。

## 账号

Supabase 密码哈希无法迁移，首批账号使用一次性临时密码。临时密码文件只保存在本机被忽略的 `work/neon-migration/`，首次登录后应立即修改并删除文件。
