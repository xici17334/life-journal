# 生活记录本：云端同步版

这是一个可以部署到网上的私人日记网页。你只需要记住网址和密码，就可以在手机、电脑、平板上写日记、插入图片，并同步到同一个云端数据库。

## 它怎么保护内容

- 日记正文和图片会在浏览器里用你的密码加密。
- Supabase 云端只保存加密后的数据。
- 忘记密码后无法恢复已保存内容。
- `anon public key` 会出现在网页里，这是 Supabase 前端项目的正常用法。记录表的访问规则会要求请求带有由密码派生出的访问标识，内容本身也会加密保存。

## 1. 创建 Supabase 项目

1. 打开 Supabase，新建一个项目。
2. 进入 SQL Editor。
3. 把 `supabase.sql` 的全部内容复制进去运行。
4. 进入 Project Settings -> API，复制：
   - Project URL
   - `anon public` key

## 2. 填写配置

打开 `config.js`，填入你的 Supabase 信息：

```js
window.LIFE_JOURNAL_CONFIG = {
  supabaseUrl: "https://你的项目编号.supabase.co",
  supabaseAnonKey: "你的 Supabase anon public key",
  vaultId: "main",
};
```

`vaultId` 可以保持 `main`。如果以后想做多个独立记录本，可以改成不同名字。

## 3. 部署网页

最简单的方式是用 Netlify 或 Vercel：

1. 把这个文件夹上传到 GitHub。
2. 在 Netlify 或 Vercel 里导入这个 GitHub 仓库。
3. 构建命令留空。
4. 发布目录填写根目录，也就是 `/`。
5. 部署完成后，打开生成的网址。

第一次打开时输入一个至少 8 位的密码，它会创建你的云端记录本。以后任何设备打开同一个网址，输入同一个密码就能进入。

## 使用提醒

- 图片会自动压缩后再加密保存，适合日常照片记录。
- 在另一台设备写完后，当前设备可以点“同步”刷新最新内容。
- 如果你清空 Supabase 表，云端日记也会被删除。
