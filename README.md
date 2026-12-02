# README

# 字句 · 每日文案 —— 部署步骤（纯手动上传版）

> 这份文档专为「只能用浏览器手动操作、不能敲命令」的环境写的。
> 全程约 10～15 分钟，**不需要安装任何软件，不需要 git，不需要敲命令**。
> 你手里的 5 个文件：`index.html`、`styles.css`、`app.js`、`config.js`、`README.md`。

---

## 流程总览

1. Supabase 建数据库（拿到两个 key）
2. GitHub 网页建仓库、上传 5 个文件
3. 在 GitHub 网页里改 `config.js`，填入 key
4. 开启 GitHub Pages，拿到网址
5. 打开网址，设密码，开始用

---

## 第一步：准备 Supabase（约 5 分钟）

1. 浏览器打开 [https://supabase.com](https://supabase.com)
2. 点右上角 **Sign in**，建议直接用 **GitHub 账号**登录（授权一下即可，省得再注册）。
3. 进入控制台后：
   - **如果先看到 "Your organizations" 页面**（这是新用户引导，正常现象）：先点绿色的 **New organization**，组织名随便填（比如 `ziju`），用途选 **Personal / 个人**，创建完成后会进入组织内部页面。
   - 然后再点绿色的 **New project**。
4. 填写：
   - **Name**：随便填，比如 `ziju`
   - **Database Password**：填一个密码（这一步只是 Supabase 自己要求，本网站用不到，但要记住或存一下）
   - **Region**：选离你近的，比如 `Southeast Asia (Singapore)`
5. 点 **Create new project**，等 1～2 分钟创建完成。

### 建数据表

1. 左侧菜单点 **SQL Editor**（图标像个小编辑器）→ 点 **New query**。
2. 把下面这段**全部复制粘贴**进去，点右下角 **Run**：

```sql
create table if not exists notes_app (
  id text primary key,
  salt text,
  iv text,
  data text,
  updated_at timestamptz default now()
);

alter table notes_app enable row level security;

create policy "anon_all" on notes_app
  for all to anon using (true) with check (true);
```

1. 看到绿色 **Success** 就成功了。

> 为什么允许匿名读写？因为你的文案和文件在本地就已经加密了，云端存的只有密文。真正的"钥匙"是你的密码。

### 记下两个关键信息

1. 左侧最下面点 **Project Settings**（齿轮图标）→ 点 **API**。
2. 找到并**复制保存**这两个值（后面要用）：
   - **Project URL**：形如 `https://abcdefghijklmnop.supabase.co`
   - **key**：新版的 **Publishable key**（`sb_publishable_...` 开头）就是我们要的；旧版界面叫 **anon public** key。两者作用一样。**注意**：不要用 `service_role` 那个。
   - 小提示：刚建好项目时，点顶部网址旁边的 **Copy** 会弹出一个面板，里面直接就有 Project URL 和 Publishable key，一键复制很方便。

---

## 第二步：GitHub 网页建仓库并上传文件（约 4 分钟）

1. 浏览器打开 [https://github.com](https://github.com)，登录你的账号。
2. 右上角点 **＋** → **New repository**。
3. 填写：
   - **Repository name**：比如 `ziju`（记住这个名字，后面网址会用）
   - 选 **Public**（公开，GitHub Pages 免费版要求；内容已加密，不用担心隐私）
   - **不要**勾选 "Add a README file" 等任何初始化选项，保持空仓库
4. 点 **Create repository**。
5. 在新仓库页面，点 **Add file** → **Upload files**。
6. 把这 5 个文件**全部选中**上传（可以一次多选，也可以拖进网页）：
   - `index.html`
   - `styles.css`
   - `app.js`
   - `config.js`
   - `README.md`
7. 页面底部点 **Commit changes**。

> 如果你是从资料库下载的，先下载到云电脑本地，再一起上传。

---

## 第三步：在 GitHub 网页里填配置（约 2 分钟）

1. 在仓库文件列表里点 `config.js`。
2. 点文件右上角的**铅笔图标**（Edit file）。
3. 找到这两行：

```js
  supabaseUrl: '',
  supabaseKey: '',
```

1. 把引号里的内容换成第一步记下的两个值，例如：

```js
  supabaseUrl: 'https://abcdefghijklmnop.supabase.co',
  supabaseKey: 'sb_publishable_xxxxxxxx...（你的 Publishable key / anon key）',
```

> 注意：只替换**引号里面**的内容，逗号、引号都要保留原样。key 很长，直接整段复制粘贴。

1. 点 **Commit changes** 保存。

> 这样配置写进了网站文件，手机、电脑打开同一个网址都不用再填。
> 备选：你也可以不在这里改，而是打开网站后在页面底部的「配置 Supabase」里填——但那样每台设备都要填一次。

---

## 第四步：开启 GitHub Pages，拿到网址（约 2 分钟）

1. 在仓库顶部点 **Settings** 标签。
2. 左侧菜单往下滑，点 **Pages**。
3. 找到 **Build and deployment**：
   - **Source** 选 **Deploy from a branch**
   - **Branch** 选 `main`，右边的文件夹选 **/(root)**
4. 点 **Save**。
5. 等 1～2 分钟，刷新这个页面，顶部会出现一个绿色提示和网址：

```
https://你的用户名.github.io/ziju/
```

**这就是你的网站地址**，手机、电脑浏览器打开它都行。建议收藏到手机桌面。

---

## 第五步：首次使用

1. 打开上面的网址，会看到「设一个密码，开始收藏」。
2. 设置密码（至少 4 位），点创建。**务必记住这个密码，忘了找不回来**。
3. 之后在任何设备打开这个网址，输入密码即可解锁，数据自动同步。

---

## 常见问题

- **网页提示"不支持加密"？** 确认网址是 `https://` 开头（GitHub Pages 自带 HTTPS）。如果直接用浏览器打开本地 `index.html` 文件（`file://`）会不支持，属正常现象。
- **提示"同步失败"？** 多半是 `config.js` 的 URL 或 key 填错，或第一步的 SQL 没执行成功。回 GitHub 检查 `config.js`（改完要重新 Commit）。
- **改了文件没生效？** GitHub Pages 更新有 1～2 分钟延迟，稍等后强制刷新（Ctrl+F5）。
- **Append 了新文件忘了上传某个？** 五个文件缺一不可，去仓库确认都在。
- **密码忘了？** 无法找回，这是加密的代价。唯一办法是用之前在「设置」里导出的明文备份，清空后重建。
- **附件能传多大？** 单个 ≤ 2MB，图片可预览、文件可下载，都随文案一起加密。

---

## 文件清单

| 文件 | 作用 |
| --- | --- |
| `index.html` | 页面结构 |
| `styles.css` | 样式（手机/电脑自适应） |
| `app.js` | 加密、同步、全部交互 |
| `config.js` | 第三步要改的配置文件 |
| `README.md` | 本文档 |

数据只属于你，安心用。
