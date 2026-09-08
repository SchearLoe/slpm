-- R1.1 补充：为「工时锁改为以 timeLocked 为唯一口径」铺底 ——
-- 给迁移时点已存在的已完成任务统一上锁（新迁移单独成文件，保证已部署库也能幂等补齐）。
UPDATE "Task" SET "timeLocked" = true WHERE "status" = '已完成';
