# Local LaTeX Studio

一个开源、本地优先的 LaTeX 写作平台原型，支持：

- 本地保存 `.tex` 文档
- 接 OpenAI-compatible API
- 接 Ollama
- 异步编译任务，避免因为长时间编译导致前端请求超时
- 编译日志查看与 PDF 预览

## 当前架构

- `server.js`: 零依赖 Node.js 后端
- `public/`: 前端界面
- `data/documents/`: 文档存储目录
- `data/builds/`: 编译任务工作目录
- `samples/main.tex`: 默认示例文档

## 一键启动

```bash
./scripts/start.sh
```

启动后访问：

- <http://127.0.0.1:3030>

如果你在 macOS Finder 里更习惯双击，也可以直接运行：

```bash
./start.command
```

脚本会自动：

- 检查 `node`
- 检查可用的 LaTeX 编译器
- 提示当前是否能真正编译 PDF
- 启动本地服务

如果你只是想用原始命令，也可以继续：

```bash
npm start
```

## 模型接入

### 1. Ollama

界面里选择：

- `Provider`: `Ollama`
- `Base URL`: `http://127.0.0.1:11434`
- `Model`: 例如 `qwen2.5:7b`

### 2. OpenAI-compatible API

界面里选择：

- `Provider`: `OpenAI-compatible API`
- `Base URL`: 例如 `https://api.openai.com/v1`
- `Model`: 例如 `gpt-4.1-mini`
- `API Key`: 填你的密钥

## 为什么不会因为编译太久而失败

这个原型没有把 LaTeX 编译放在一次同步 HTTP 返回里，而是：

1. `POST /api/compile` 只负责创建任务并立即返回 `jobId`
2. 后端在独立目录里执行编译进程
3. 前端通过 `GET /api/jobs/:id` 轮询状态和日志
4. 完成后再通过 `GET /api/jobs/:id/pdf` 获取 PDF

这样即使编译较慢，前端请求也不会因为等待单个长连接而超时。

## 编译器要求

当前机器上如果没有 LaTeX 编译器，编译任务会失败，但平台本身仍可运行。你需要额外安装以下任一方案：

- `latexmk` + TeX Live / MacTeX
- `tectonic`
- `pdflatex`

启动脚本会优先检查：

- `latexmk`
- `tectonic`
- `pdflatex`

也可以通过环境变量指定：

```bash
LATEX_COMPILER=/path/to/your/compiler npm start
```

注意：当前默认参数更适合 `latexmk` 或 `pdflatex` 风格命令。如果你指定自定义编译器，最好再同步修改 `server.js` 的参数策略。

## 建议下一步

- 接入 Monaco Editor
- 增加多文件项目支持（`main.tex` + `sections/*.tex`）
- 增加 BibTeX / Biber 编译链
- 加 WebSocket 日志推送替代轮询
- 打包成 Electron 或 Tauri 桌面应用
