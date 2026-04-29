const state = {
  currentDocId: "default",
  currentJobId: null,
  pollingHandle: null
};

const editor = document.querySelector("#editor");
const docIdInput = document.querySelector("#doc-id");
const saveState = document.querySelector("#save-state");
const compileState = document.querySelector("#compile-state");
const compileLog = document.querySelector("#compile-log");
const pdfFrame = document.querySelector("#pdf-frame");
const pdfState = document.querySelector("#pdf-state");

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || `Request failed with ${response.status}`);
  }

  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    return response.json();
  }
  return response;
}

async function loadDocument(docId = state.currentDocId) {
  const payload = await api(`/api/documents/${encodeURIComponent(docId)}`);
  state.currentDocId = payload.id;
  docIdInput.value = payload.id;
  editor.value = payload.content;
  saveState.textContent = "已加载";
}

async function saveDocument() {
  const docId = docIdInput.value.trim() || "default";
  await api(`/api/documents/${encodeURIComponent(docId)}`, {
    method: "PUT",
    body: JSON.stringify({ content: editor.value })
  });
  state.currentDocId = docId;
  saveState.textContent = `已保存 ${new Date().toLocaleTimeString()}`;
}

function llmConfig() {
  return {
    provider: document.querySelector("#provider").value,
    baseUrl: document.querySelector("#base-url").value.trim(),
    model: document.querySelector("#model").value.trim(),
    apiKey: document.querySelector("#api-key").value.trim()
  };
}

async function generateText() {
  const prompt = document.querySelector("#prompt").value.trim();
  const payload = await api("/api/llm/generate", {
    method: "POST",
    body: JSON.stringify({
      prompt: `当前文档内容如下，请基于它执行请求。\n\n---DOCUMENT---\n${editor.value}\n---END DOCUMENT---\n\n请求：${prompt}`,
      config: llmConfig()
    })
  });

  const insertion = payload.text?.trim();
  if (!insertion) return;
  editor.value = `${editor.value}\n\n${insertion}\n`;
  saveState.textContent = "模型结果已插入，尚未保存";
}

function stopPolling() {
  if (state.pollingHandle) {
    clearInterval(state.pollingHandle);
    state.pollingHandle = null;
  }
}

async function pollJob(jobId) {
  const payload = await api(`/api/jobs/${jobId}`);
  const { job } = payload;
  compileState.textContent = `状态：${job.status}`;
  compileLog.textContent = job.log || job.error || "等待日志输出...";

  if (job.status === "completed" && job.pdfReady) {
    pdfFrame.src = `/api/jobs/${job.id}/pdf#toolbar=0`;
    pdfState.textContent = "PDF 已生成";
    stopPolling();
  }

  if (job.status === "failed") {
    pdfState.textContent = "编译失败";
    stopPolling();
  }
}

async function compileDocument() {
  await saveDocument();
  pdfState.textContent = "编译中...";
  compileState.textContent = "已提交编译任务";
  compileLog.textContent = "任务已排队...";

  const payload = await api("/api/compile", {
    method: "POST",
    body: JSON.stringify({
      docId: state.currentDocId,
      content: editor.value
    })
  });

  state.currentJobId = payload.job.id;
  stopPolling();
  await pollJob(state.currentJobId);
  state.pollingHandle = setInterval(() => {
    pollJob(state.currentJobId).catch((error) => {
      compileState.textContent = `轮询失败：${error.message}`;
      stopPolling();
    });
  }, 1500);
}

document.querySelector("#load-doc").addEventListener("click", () => {
  loadDocument(docIdInput.value.trim() || "default").catch((error) => {
    saveState.textContent = error.message;
  });
});

document.querySelector("#save-doc").addEventListener("click", () => {
  saveDocument().catch((error) => {
    saveState.textContent = error.message;
  });
});

document.querySelector("#generate-text").addEventListener("click", () => {
  generateText().catch((error) => {
    saveState.textContent = `生成失败：${error.message}`;
  });
});

document.querySelector("#compile-doc").addEventListener("click", () => {
  compileDocument().catch((error) => {
    compileState.textContent = `编译提交失败：${error.message}`;
  });
});

editor.addEventListener("input", () => {
  saveState.textContent = "内容已修改";
});

loadDocument().catch((error) => {
  saveState.textContent = error.message;
});
