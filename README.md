# Me My Money

这是一个可直接部署到 GitHub Pages 的每日美股策略工作台。

## 直接部署到 GitHub Pages

把整个文件夹上传到 GitHub 仓库根目录，然后在仓库里打开：

1. `Settings`
2. `Pages`
3. `Build and deployment`
4. Source 选择 `Deploy from a branch`
5. Branch 选择 `main`，目录选择 `/root`
6. 保存后等待 GitHub 生成网址

GitHub Pages 会直接加载根目录的 `index.html`。页面不需要安装依赖，也不需要后端服务。

## 静态版说明

根目录里的这三个文件是网页入口：

- `index.html`
- `styles.css`
- `app.js`

静态版使用内置示例行情和示例来源信号。账户设置与交易记录会保存在当前浏览器的 `localStorage`，适合公开展示或个人轻量使用。

## 可选：本地 Node 版

如果你想继续使用原来的后端接口、环境变量和 `data/state.json` 保存方式，可以在本地运行：

```bash
npm run dev
```

然后打开：

```text
http://localhost:5177
```

Node 版入口仍在 `server.js` 和 `public/` 目录中。GitHub Pages 不会运行 Node 后端，所以线上静态页面使用根目录版本。
