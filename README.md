# Folio — 轻盈的 Wikipedia 前端阅读器

> 在线预览：https://whuzhy-new.github.io/folio-wiki/

**Folio** 是一个零依赖、纯前端直连 Wikipedia 开放接口（Wikimedia REST API）的现代阅读器原型。项目在保留维基百科完整知识密度的同时，重新设计了阅读排版、目录导航、信息框与富媒体交互，后续可在此基础上继续做笔记、AI 摘要、划词收藏等扩展能力。

---

## 核心特性

### 1. 现代杂志阅读体验
- **三栏均衡布局**：左栏固定章节目录（滚动高亮）、中栏宽敞正文、右栏独立滚动的基础信息表单；无基础信息的条目自动收拢为居中两栏。
- **思源宋体与字重调节**：内置 `Noto Serif SC` + `Newsreader`，支持「纸白 / 暖黄 / 墨黑」三套主题、三档字号与 `300`～`700` 字重自由调节，偏好自动持久化。
- **极速交互**：
  - **搜索框**：聚焦或按 `/` 立即弹出「最近阅读 + 精选推荐」，键入 0ms 先出本地命中，80ms 防抖请求实时 API 并自动取消过期请求，支持 `↑ / ↓ / Enter` 全键盘操作。
  - **超链接预览**：0ms 触发悬浮卡片（含骨架态无缝填充），支持安全热区过渡与卡片内直达。
  - **媒体灯箱**：点击正文插图、封面或画廊图片即可全屏预览与左右切换。

### 2. Wikipedia Parsoid 正文协议兼容
- **数据层**：首页精选流（Featured / Most Read / On This Day）与精选词条支持本地真实快照秒开，任意点击或搜索未缓存词条自动回退至实时 Wikimedia REST API（中文自动带 `Accept-Language: zh-cn` 地区词转换）。
- **正文清洗与还原**：
  - **Hatnote 顶注与延伸阅读**：顶部消歧义导引与章节「主条目 / 更多信息」自动分层为轻提示条。
  - **多 Infobox 与折叠子表**：导言区多个信息框统一归入右侧栏，支持多行标题拆行、分组标题、市徽/区位图与嵌套折叠子表（如「标音」展开/收起）。
  - **参考文献气泡**：悬停或点击任意 `[1]` 角标直接弹出带安全热区的注释卡片，并支持一键定位到底部文献。
  - **富内容扩展**：兼容 `ul.gallery` 图集网格、数学/化学公式（深色自动反色）、代码高亮块（浅/深色配色）、交互地图外链卡、`table.sortable` 点击排序、`.mw-collapsible` 折叠表格、`.sidebar` 系列专题折叠与音视频播放。
  - **主题防护**：清洗模板硬编码底色/字色，透明底 SVG 与示意图在墨黑模式下自动加浅色衬底。

---

## 目录结构

```text
wiki-reader/
├── .github/workflows/
│   └── deploy-pages.yml      # GitHub Pages 自动部署工作流
├── public/                   # 静态站点发布目录
│   ├── index.html            # 页面骨架与字体加载
│   ├── styles.css            # 主题变量、三栏布局与正文协议样式
│   ├── api.js                # 本地快照 + 实时 Wikipedia REST API 客户端
│   ├── parser.js             # Parsoid HTML 清洗、Infobox 解析与链接路由
│   ├── app.js                # 路由、视图渲染、搜索、灯箱与悬浮气泡交互
│   ├── .nojekyll             # 跳过 Jekyll 处理
│   └── data/                 # 真实 Wikipedia 快照（feeds + 8 篇中英文条目）
├── scripts/
│   └── fetch-real-data.mjs   # 拉取/刷新真实 Wikipedia 快照脚本
└── server.mjs                # 零依赖本地预览静态服务器
```

---

## 本地开发

需要 Node.js 18+（内置 `fetch`，无需 `npm install`）：

```bash
# 启动本地预览服务器（默认 http://127.0.0.1:4173）
node server.mjs

# 如需刷新本地真实数据快照（首页每日发现 + 精选词条）
node scripts/fetch-real-data.mjs
```

---

## 部署

项目通过 GitHub Actions（`.github/workflows/deploy-pages.yml`）自动部署 `public/` 目录至 GitHub Pages。向 `main` 分支推送提交后，约 20 秒内自动完成线上更新。

---

## 后续扩展方向

- 阅读划词高亮、本地笔记与收藏夹
- 词条多语言一键对照切换
- 知识图谱漫游（记录阅读路径与关联词条）
- AI 辅助导读、章节速览与术语解释

---

## 协议与致谢

- 百科内容实时来源于 [Wikipedia](https://www.wikipedia.org/)，遵循 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 许可协议。
- 接口调用遵循 Wikimedia User-Agent 规范，通过 `Api-User-Agent` 标头标识应用来源。
