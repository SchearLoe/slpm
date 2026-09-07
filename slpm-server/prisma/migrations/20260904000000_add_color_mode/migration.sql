-- P12：亮色主题 —— UserSettings 增加色彩模式（dark | light）
ALTER TABLE "UserSettings" ADD COLUMN "colorMode" TEXT NOT NULL DEFAULT 'dark';
