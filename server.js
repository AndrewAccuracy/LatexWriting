import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3030);
const HOST = process.env.HOST || "127.0.0.1";

const DATA_DIR = path.join(__dirname, "data");
const DOCS_DIR = path.join(DATA_DIR, "documents");
const BUILD_DIR = path.join(DATA_DIR, "builds");
const PUBLIC_DIR = path.join(__dirname, "public");
const SAMPLE_TEX = path.join(__dirname, "samples", "main.tex");

const jobs = new Map();

function json(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS"
  });
  response.end(JSON.stringify(payload));
}

function text(response, statusCode, payload, contentType = "text/plain; charset=utf-8") {
  response.writeHead(statusCode, {
    "Content-Type": contentType,
    "Cache-Control": "no-store"
  });
  response.end(payload);
}

function normalizeDocId(docId) {
  return String(docId || "default").replace(/[^a-zA-Z0-9-_]/g, "_");
}

async function ensureDirectories() {
  await fs.mkdir(DOCS_DIR, { recursive: true });
  await fs.mkdir(BUILD_DIR, { recursive: true });
}

async function fileExists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function ensureSampleDocument() {
  const sample = await fs.readFile(SAMPLE_TEX, "utf8");
  const defaultPath = path.join(DOCS_DIR, "default.tex");
  if (!(await fileExists(defaultPath))) {
    await fs.writeFile(defaultPath, sample, "utf8");
  }
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  return JSON.parse(raw);
}

function getCompilerCandidates() {
  const envCompiler = process.env.LATEX_COMPILER;
  if (envCompiler) {
    return [{ command: envCompiler, args: ["-interaction=nonstopmode", "-halt-on-error", "main.tex"] }];
  }

  return [
    {
      name: "latexmk",
      command: "latexmk",
      args: ["-pdf", "-interaction=nonstopmode", "-halt-on-error", "main.tex"]
    },
    {
      name: "tectonic",
      command: "tectonic",
      args: ["--keep-logs", "--keep-intermediates", "main.tex"]
    },
    {
      name: "pdflatex",
      command: "pdflatex",
      args: ["-interaction=nonstopmode", "-halt-on-error", "main.tex"]
    }
  ];
}

async function createCompileWorkspace(docId, source) {
  const jobId = randomUUID();
  const workspaceDir = path.join(BUILD_DIR, `${normalizeDocId(docId)}-${jobId}`);
  await fs.mkdir(workspaceDir, { recursive: true });
  const texPath = path.join(workspaceDir, "main.tex");
  await fs.writeFile(texPath, source, "utf8");
  return { jobId, workspaceDir, texPath };
}

function updateJob(jobId, patch) {
  const current = jobs.get(jobId);
  if (!current) return;
  jobs.set(jobId, { ...current, ...patch, updatedAt: new Date().toISOString() });
}

function startCompileJob(docId, source) {
  return createCompileWorkspace(docId, source).then(({ jobId, workspaceDir }) => {
    const createdAt = new Date().toISOString();
    jobs.set(jobId, {
      id: jobId,
      docId,
      status: "queued",
      createdAt,
      updatedAt: createdAt,
      startedAt: null,
      finishedAt: null,
      workspaceDir,
      command: null,
      log: "",
      pdfReady: false,
      error: null
    });

    runCompile(jobId, workspaceDir);
    return jobs.get(jobId);
  });
}

async function runCompile(jobId, workspaceDir) {
  const candidates = getCompilerCandidates();
  const startedAt = new Date().toISOString();
  const missingCommands = [];

  updateJob(jobId, {
    status: "running",
    startedAt,
    command: candidates[0] ? [candidates[0].command, ...candidates[0].args].join(" ") : "missing-compiler"
  });

  if (!candidates.length) {
    updateJob(jobId, {
      status: "failed",
      finishedAt: new Date().toISOString(),
      error: "No compiler candidates configured."
    });
    return;
  }

  for (const candidate of candidates) {
    const result = await runSingleCompiler(jobId, workspaceDir, candidate);

    if (result.kind === "missing") {
      missingCommands.push(candidate.command);
      continue;
    }

    updateJob(jobId, {
      status: result.success ? "completed" : "failed",
      finishedAt: new Date().toISOString(),
      pdfReady: result.pdfReady,
      log: result.log,
      error: result.success ? null : result.error
    });
    return;
  }

  updateJob(jobId, {
    status: "failed",
    finishedAt: new Date().toISOString(),
    pdfReady: false,
    error: `No LaTeX compiler found. Tried: ${missingCommands.join(", ")}. Install one of them or set LATEX_COMPILER.`,
    log: ""
  });
}

function runSingleCompiler(jobId, workspaceDir, candidate) {
  return new Promise((resolve) => {
    updateJob(jobId, {
      command: [candidate.command, ...candidate.args].join(" ")
    });

    const child = spawn(candidate.command, candidate.args, {
      cwd: workspaceDir,
      env: process.env
    });

    let output = "";
    let spawnFailed = false;

    child.stdout.on("data", (chunk) => {
      output += chunk.toString("utf8");
      updateJob(jobId, { log: output });
    });

    child.stderr.on("data", (chunk) => {
      output += chunk.toString("utf8");
      updateJob(jobId, { log: output });
    });

    child.on("error", (error) => {
      spawnFailed = true;
      if (error.code === "ENOENT") {
        resolve({ kind: "missing" });
        return;
      }

      resolve({
        kind: "finished",
        success: false,
        pdfReady: false,
        log: output,
        error: error.message
      });
    });

    child.on("close", async (code) => {
      if (spawnFailed) return;
      const pdfPath = path.join(workspaceDir, "main.pdf");
      const pdfReady = await fileExists(pdfPath);
      resolve({
        kind: "finished",
        success: code === 0 && pdfReady,
        pdfReady,
        log: output,
        error: code === 0 && pdfReady ? null : `Compilation exited with code ${code ?? "unknown"}.`
      });
    });
  });
}

async function listDocuments() {
  const files = await fs.readdir(DOCS_DIR);
  return files
    .filter((file) => file.endsWith(".tex"))
    .map((file) => ({
      id: file.replace(/\.tex$/i, ""),
      filename: file
    }));
}

async function loadDocument(docId) {
  const safeId = normalizeDocId(docId);
  const target = path.join(DOCS_DIR, `${safeId}.tex`);
  if (!(await fileExists(target))) {
    throw new Error(`Document ${safeId} does not exist.`);
  }
  return fs.readFile(target, "utf8");
}

async function saveDocument(docId, content) {
  const safeId = normalizeDocId(docId);
  const target = path.join(DOCS_DIR, `${safeId}.tex`);
  await fs.writeFile(target, content, "utf8");
  return { id: safeId, path: target };
}

function inferProvider(baseUrl) {
  if (!baseUrl) return "openai";
  if (baseUrl.includes("11434")) return "ollama";
  return "openai";
}

async function callLlm({ prompt, system, config }) {
  const baseUrl = String(config?.baseUrl || "").trim();
  const model = String(config?.model || "").trim();
  const apiKey = String(config?.apiKey || "").trim();
  const provider = config?.provider || inferProvider(baseUrl);

  if (!baseUrl || !model) {
    throw new Error("LLM baseUrl and model are required.");
  }

  if (provider === "ollama") {
    const response = await fetch(new URL("/api/generate", baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        prompt: `${system}\n\n${prompt}`.trim(),
        stream: false
      })
    });

    if (!response.ok) {
      throw new Error(`Ollama request failed with ${response.status}.`);
    }

    const payload = await response.json();
    return payload.response || "";
  }

  const headers = { "Content-Type": "application/json" };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const response = await fetch(new URL("/chat/completions", baseUrl), {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt }
      ],
      temperature: 0.2
    })
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`OpenAI-compatible request failed with ${response.status}: ${body}`);
  }

  const payload = await response.json();
  return payload.choices?.[0]?.message?.content || "";
}

async function serveStatic(request, response) {
  const pathname = new URL(request.url, `http://${request.headers.host}`).pathname;
  const target = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.join(PUBLIC_DIR, target);
  if (!filePath.startsWith(PUBLIC_DIR) || !(await fileExists(filePath))) {
    text(response, 404, "Not found");
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType =
    ext === ".html"
      ? "text/html; charset=utf-8"
      : ext === ".css"
        ? "text/css; charset=utf-8"
        : ext === ".js"
          ? "application/javascript; charset=utf-8"
          : ext === ".pdf"
            ? "application/pdf"
            : "text/plain; charset=utf-8";
  const content = await fs.readFile(filePath);
  text(response, 200, content, contentType);
}

async function handleApi(request, response) {
  const url = new URL(request.url, `http://${request.headers.host}`);

  if (request.method === "OPTIONS") {
    json(response, 200, { ok: true });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/health") {
    json(response, 200, {
      ok: true,
      compilerCandidates: getCompilerCandidates().map((item) => item.command)
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/documents") {
    json(response, 200, { documents: await listDocuments() });
    return;
  }

  if (request.method === "GET" && url.pathname.startsWith("/api/documents/")) {
    const docId = decodeURIComponent(url.pathname.split("/").pop());
    try {
      const content = await loadDocument(docId);
      json(response, 200, { id: normalizeDocId(docId), content });
    } catch (error) {
      json(response, 404, { error: error.message });
    }
    return;
  }

  if (request.method === "PUT" && url.pathname.startsWith("/api/documents/")) {
    const docId = decodeURIComponent(url.pathname.split("/").pop());
    const body = await readBody(request);
    const result = await saveDocument(docId, String(body.content || ""));
    json(response, 200, { ok: true, document: result });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/compile") {
    const body = await readBody(request);
    const docId = normalizeDocId(body.docId || "default");
    const source = String(body.content || "");
    const job = await startCompileJob(docId, source);
    json(response, 202, { job });
    return;
  }

  if (request.method === "GET" && url.pathname.startsWith("/api/jobs/")) {
    const parts = url.pathname.split("/").filter(Boolean);
    const jobId = parts[2];
    const action = parts[3];
    const job = jobs.get(jobId);
    if (!job) {
      json(response, 404, { error: "Job not found." });
      return;
    }

    if (action === "pdf") {
      const pdfPath = path.join(job.workspaceDir, "main.pdf");
      if (!(await fileExists(pdfPath))) {
        json(response, 404, { error: "PDF not ready." });
        return;
      }
      const content = await fs.readFile(pdfPath);
      text(response, 200, content, "application/pdf");
      return;
    }

    json(response, 200, { job });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/llm/generate") {
    const body = await readBody(request);
    try {
      const textResult = await callLlm({
        prompt: String(body.prompt || ""),
        system:
          String(body.system || "") ||
          "You are a LaTeX writing assistant. Return only valid LaTeX content or concise editing suggestions.",
        config: body.config || {}
      });
      json(response, 200, { text: textResult });
    } catch (error) {
      json(response, 500, { error: error.message });
    }
    return;
  }

  text(response, 404, "Not found");
}

async function bootstrap() {
  await ensureDirectories();
  await ensureSampleDocument();

  const server = createServer(async (request, response) => {
    try {
      if (request.url.startsWith("/api/")) {
        await handleApi(request, response);
        return;
      }
      await serveStatic(request, response);
    } catch (error) {
      json(response, 500, { error: error.message || "Internal server error" });
    }
  });

  server.listen(PORT, HOST, () => {
    console.log(`LaTeX platform running at http://${HOST}:${PORT}`);
  });
}

bootstrap();
