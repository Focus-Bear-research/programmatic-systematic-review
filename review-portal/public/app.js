// Review portal front end: a small hash-routed single page.
//   #/                 home with progress
//   #/fulltext         full-text check queue             #/fulltext/<id>  one paper
//   #/missing          papers without a PDF, with upload
//   #/abstract         jumps to the next unscreened abstract   #/abstract/<id>  one abstract

const ROUTE_FULLTEXT = "fulltext";
const ROUTE_ABSTRACT = "abstract";
const ROUTE_MISSING = "missing";
const STEP_ELIGIBILITY = "eligibility";
const STEP_DETAIL = "detail";
const PDF_CONTENT_TYPE = "application/pdf";
const ROLE_ADMIN = "admin";
const FILE_KIND_PDF = "pdf";
const FILE_KIND_TEXT = "text";
const STATUS_UNAUTHORIZED = 401;
const DOI_RESOLVER = "https://doi.org/";
const MAX_SHORTCUT_OPTIONS = 9;

const mount = document.getElementById("view");
let config = null;
let handleKeydown = null;

// ---- Helpers ---------------------------------------------------------------

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

async function api(path, body) {
  const response = await fetch(`/api/${path}`, body === undefined
    ? undefined
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (response.status === STATUS_UNAUTHORIZED) {
    window.location.assign("/login");
    throw new Error("Signed out");
  }
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? "Request failed");
  return payload;
}

function doiLink(doi) {
  if (!doi) return "";
  const href = doi.startsWith("http") ? doi : DOI_RESOLVER + doi;
  return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(doi)}</a>`;
}

function countReviewed(queue) {
  return queue.filter((item) => item.isReviewed).length;
}

function progressBar(done, total) {
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  return `<div class="progress" role="progressbar" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100">
      <div class="progress-fill" style="width:${percent}%"></div></div>
    <p class="muted">${done} of ${total} done (${percent}%)</p>`;
}

function findNeighbour(queue, paperId, step) {
  const position = queue.findIndex((item) => item.id === paperId);
  return queue[position + step] ?? null;
}

function findNextUnreviewed(queue, afterId) {
  const start = queue.findIndex((item) => item.id === afterId) + 1;
  const ordered = [...queue.slice(start), ...queue.slice(0, start)];
  return ordered.find((item) => !item.isReviewed && item.id !== afterId) ?? null;
}

function showError(view, message) {
  const banner = view.querySelector("#form-error");
  if (!banner) return;
  banner.textContent = message;
  banner.hidden = false;
}

function optionButtons(field, selectedValue, isDisabled) {
  return field.options.map((option, index) => {
    const selectedClass = option.value === selectedValue ? " selected" : "";
    const shortcut = index < MAX_SHORTCUT_OPTIONS ? `<kbd>${index + 1}</kbd>` : "";
    return `<button type="button" class="option${selectedClass}" data-field="${field.key}" data-value="${option.value}"
        title="${escapeHtml(option.help ?? "")}" ${isDisabled ? "disabled" : ""}>${shortcut}${escapeHtml(option.label)}</button>`;
  }).join("");
}

function optionHelpList(field) {
  const described = field.options.filter((option) => option.help);
  if (!field.help && described.length === 0) return "";
  const items = described.map((option) => `<li><b>${escapeHtml(option.label)}:</b> ${escapeHtml(option.help)}</li>`).join("");
  return `<details class="help"><summary>How to decide</summary>
      ${field.help ? `<p>${escapeHtml(field.help)}</p>` : ""}${items ? `<ul>${items}</ul>` : ""}</details>`;
}

function isExcludingAnswer(field, value) {
  return field.options.some((option) => option.value === value && option.excludes === true);
}

/**
 * Walks the fields in order. `activeField` is the first unanswered one; `excludedBy` is the
 * field whose answer rules the paper out. Both are null when every field is answered.
 */
function walkAnswers(fields, answers) {
  for (const field of fields) {
    const value = answers[field.key];
    if (value === undefined) return { activeField: field, excludedBy: null };
    if (isExcludingAnswer(field, value)) return { activeField: null, excludedBy: field };
  }
  return { activeField: null, excludedBy: null };
}

function sequentialFieldCard(field, answers, activeField) {
  const isAnswered = answers[field.key] !== undefined;
  const isActive = activeField?.key === field.key;
  const isSkipped = !isAnswered && !isActive;
  return `<section class="field ${isActive ? "active" : ""} ${isSkipped ? "skipped" : ""}">
      <h3>${escapeHtml(field.label)}</h3>
      <p class="question">${escapeHtml(field.question)}</p>
      <div class="options">${optionButtons(field, answers[field.key], isSkipped)}</div>
      ${isSkipped ? "" : optionHelpList(field)}
    </section>`;
}

function exclusionVerdict(excludedBy) {
  return `<p class="verdict">Out of scope on <b>${escapeHtml(excludedBy.label.toLowerCase())}</b>, so the remaining questions are skipped.</p>`;
}

// ---- Home ------------------------------------------------------------------

async function renderHome(view) {
  const [fulltextQueue, abstractQueue] = await Promise.all([api("fulltext/queue"), api("abstract/queue")]);
  const missingPdfCount = fulltextQueue.filter((item) => !item.hasPdf).length;
  view.innerHTML = `<div class="pad narrow">
    <h1>Hi ${escapeHtml(config.reviewer.name)}</h1>
    <p>Your answers save as you go, so you can stop and come back any time. In both review jobs you answer from
      scratch, without seeing the AI's answers or anyone else's, so the answers can be compared fairly afterwards.</p>
    <div class="cards">
      <section class="card">
        <h2>1. Full-text check</h2>
        <p>Read each paper and record its details: who took part, autism support level, lived-experience
          involvement, and what the intervention is for.</p>
        ${progressBar(countReviewed(fulltextQueue), fulltextQueue.length)}
        <a class="button primary" href="#/${ROUTE_FULLTEXT}">Open the list</a>
      </section>
      <section class="card">
        <h2>2. Abstract screen</h2>
        <p>Screen each abstract against the review's criteria, from the title and abstract only.</p>
        ${progressBar(countReviewed(abstractQueue), abstractQueue.length)}
        <a class="button primary" href="#/${ROUTE_ABSTRACT}">Screen the next abstract</a>
      </section>
      <section class="card">
        <h2>3. Missing PDFs</h2>
        <p>Some papers only have extracted text here. If you can download the PDF through your library,
          upload it so the paper can be read properly.</p>
        <p class="muted">${missingPdfCount} of ${fulltextQueue.length} papers still need a PDF.</p>
        <a class="button primary" href="#/${ROUTE_MISSING}">Find and upload PDFs</a>
      </section>
    </div>
    <div id="admin-progress"></div>
  </div>`;
  if (config.reviewer.role === ROLE_ADMIN) renderAdminProgress(view);
}

async function renderAdminProgress(view) {
  const container = view.querySelector("#admin-progress");
  const rows = await api("progress");
  const body = rows.map((row) => `<tr><td>${escapeHtml(row.reviewer)}</td><td>${escapeHtml(row.module)}</td>
      <td>${row.reviewed}</td><td>${escapeHtml(row.last_saved ?? "")}</td></tr>`).join("");
  container.innerHTML = `<h2>Everyone's progress</h2>
    <table class="list"><thead><tr><th>Reviewer</th><th>Job</th><th>Papers saved</th><th>Last saved (UTC)</th></tr></thead>
    <tbody>${body || '<tr><td colspan="4" class="muted">Nothing saved yet.</td></tr>'}</tbody></table>`;
}

// ---- PDF upload ------------------------------------------------------------

function uploadControl(paperId) {
  return `<label class="button upload">Upload PDF
      <input type="file" accept="application/pdf,.pdf" data-upload-for="${paperId}" hidden></label>
    <span class="muted" data-upload-status="${paperId}"></span>`;
}

async function uploadPdf(paperId, file) {
  const response = await fetch(`/api/fulltext/file/${paperId}`, {
    method: "POST",
    headers: { "Content-Type": PDF_CONTENT_TYPE },
    body: file,
  });
  if (response.ok) return;
  const payload = await response.json().catch(() => ({}));
  throw new Error(payload.error ?? "Upload failed");
}

/** Wires every upload control inside `container`; `onUploaded(paperId)` runs after a successful upload. */
function listenForUploads(container, onUploaded) {
  container.addEventListener("change", async (event) => {
    const input = event.target.closest("[data-upload-for]");
    const file = input?.files[0];
    if (!file) return;
    const paperId = Number(input.dataset.uploadFor);
    const status = container.querySelector(`[data-upload-status="${paperId}"]`);
    status.textContent = "Uploading…";
    try {
      await uploadPdf(paperId, file);
    } catch (err) {
      status.textContent = err instanceof Error ? err.message : "Upload failed";
      input.value = "";
      return;
    }
    onUploaded(paperId);
  });
}

async function renderMissingPdfs(view) {
  const queue = await api("fulltext/queue");
  const missing = queue.filter((item) => !item.hasPdf);
  const rows = missing.map((item) => `<tr data-missing-row="${item.id}">
      <td>${escapeHtml(item.title)} <span class="muted">(${escapeHtml(item.year)})</span></td>
      <td>${doiLink(item.doi)}</td>
      <td class="nowrap">${uploadControl(item.id)}</td>
    </tr>`).join("");
  view.innerHTML = `<div class="pad">
    <h1>Missing PDFs</h1>
    <p>${missing.length} of ${queue.length} papers have no PDF yet. Open the DOI link, download the PDF through your
      library login if you can, then upload it here. Skip any you can't get.</p>
    ${missing.length ? `<table class="list"><thead><tr><th>Paper</th><th>Link</th><th>PDF</th></tr></thead><tbody>${rows}</tbody></table>` : "<p><b>Every paper has a PDF.</b></p>"}
  </div>`;
  listenForUploads(view, (paperId) => {
    view.querySelector(`[data-missing-row="${paperId}"] td:last-child`).innerHTML = '<span class="tick">Uploaded</span>';
  });
}

// ---- Full-text check -------------------------------------------------------

function fulltextRows(queue) {
  return queue.map((item) => `<tr>
      <td>${item.isReviewed ? '<span class="tick">Done</span>' : '<span class="muted">To do</span>'}</td>
      <td><a href="#/${ROUTE_FULLTEXT}/${item.id}">${escapeHtml(item.title)}</a></td>
      <td>${escapeHtml(item.year)}</td>
      <td>${item.hasPdf ? "PDF" : "Text only"}</td>
    </tr>`).join("");
}

async function renderFulltextList(view) {
  const queue = await api("fulltext/queue");
  const next = queue.find((item) => !item.isReviewed);
  view.innerHTML = `<div class="pad">
    <h1>Full-text check</h1>
    ${progressBar(countReviewed(queue), queue.length)}
    ${next ? `<a class="button primary" href="#/${ROUTE_FULLTEXT}/${next.id}">Continue with the next paper</a>` : "<p><b>All papers checked. Thank you!</b></p>"}
    <p class="muted">Please work down the list in order.</p>
    <table class="list"><thead><tr><th>Status</th><th>Paper</th><th>Year</th><th>File</th></tr></thead>
      <tbody>${fulltextRows(queue)}</tbody></table>
  </div>`;
}

async function showFulltextFile(view, paper, kind) {
  const pane = view.querySelector("#paper-pane");
  const fileUrl = `/api/fulltext/file/${paper.id}?kind=${kind}`;
  view.querySelectorAll("[data-kind]").forEach((tab) => tab.classList.toggle("selected", tab.dataset.kind === kind));
  if (kind === FILE_KIND_PDF) {
    pane.innerHTML = `<iframe class="pdf" src="${fileUrl}" title="Paper PDF"></iframe>`;
    return;
  }
  pane.innerHTML = '<p class="muted pad">Loading text…</p>';
  const response = await fetch(fileUrl);
  if (!response.ok) {
    pane.innerHTML = '<p class="pad">No extracted text is stored for this paper. Use the DOI link above.</p>';
    return;
  }
  const text = await response.text();
  pane.innerHTML = `<pre class="fulltext">${escapeHtml(text)}</pre>`;
}

function fulltextFieldCard(field, answers) {
  return `<section class="field">
      <h3>${escapeHtml(field.label)}</h3>
      <p class="question">${escapeHtml(field.question)}</p>
      <div class="options">${optionButtons(field, answers[field.key], false)}</div>
      ${optionHelpList(field)}
    </section>`;
}

function fulltextDetailStep(detailFields, answers, eligibility) {
  if (eligibility.excludedBy) return exclusionVerdict(eligibility.excludedBy);
  if (eligibility.activeField) return '<p class="muted">Answer step 1 first.</p>';
  return detailFields.map((field) => fulltextFieldCard(field, answers)).join("");
}

async function renderFulltextPaper(view, paperId) {
  const [paper, queue] = await Promise.all([api(`fulltext/paper/${paperId}`), api("fulltext/queue")]);
  const answers = { ...(paper.review?.answers ?? {}) };
  const previous = findNeighbour(queue, paper.id, -1);
  const tabs = [
    paper.hasPdf ? `<button type="button" class="tab" data-kind="${FILE_KIND_PDF}">PDF</button>` : "",
    `<button type="button" class="tab" data-kind="${FILE_KIND_TEXT}">Extracted text</button>`,
  ].join("");

  view.innerHTML = `<div class="split">
    <div class="split-paper">
      <div class="paper-head">
        <h1>${escapeHtml(paper.title)}</h1>
        <p class="muted">${escapeHtml(paper.journal)} ${escapeHtml(paper.year)} · ${doiLink(paper.doi)}</p>
        <div class="tabs">${tabs}</div>
        ${paper.hasPdf ? "" : `<p class="muted">No PDF is stored for this paper, only its extracted text (no figures or tables).
          If you can download the PDF from the DOI link, please add it: ${uploadControl(paper.id)}</p>`}
      </div>
      <div id="paper-pane"></div>
    </div>
    <form class="split-form" id="review-form"></form>
  </div>`;

  const form = view.querySelector("#review-form");
  const eligibilityFields = config.fulltextFields.filter((field) => field.step === STEP_ELIGIBILITY);
  const detailFields = config.fulltextFields.filter((field) => field.step === STEP_DETAIL);

  function drawForm() {
    const notes = form.querySelector("#notes")?.value ?? paper.review?.notes ?? "";
    const cannotAssess = form.querySelector("#cannot-assess")?.checked ?? paper.review?.cannotAssess ?? false;
    const eligibility = walkAnswers(eligibilityFields, answers);
    form.innerHTML = `
      <p class="muted">Answer each question from the paper itself. If the paper does not say, choose the
        "unclear" or "not disclosed" option instead of guessing.</p>
      <h2 class="step">Step 1: Is the paper in scope?</h2>
      ${eligibilityFields.map((field) => sequentialFieldCard(field, answers, eligibility.activeField)).join("")}
      <h2 class="step">Step 2: Details</h2>
      ${fulltextDetailStep(detailFields, answers, eligibility)}
      <label class="checkbox"><input type="checkbox" id="cannot-assess" ${cannotAssess ? "checked" : ""}>
        I can't assess this paper (text missing, unreadable or not in English)</label>
      <label for="notes">Notes (optional)</label>
      <textarea id="notes" rows="3" placeholder="Anything unusual, or where in the paper you found the answer">${escapeHtml(notes)}</textarea>
      <p class="error" id="form-error" role="alert" hidden></p>
      <div class="actions">
        ${previous ? `<a class="button" href="#/${ROUTE_FULLTEXT}/${previous.id}">Previous</a>` : ""}
        <a class="button" href="#/${ROUTE_FULLTEXT}">Back to list</a>
        <button type="submit" class="primary">Save and next</button>
      </div>`;
  }
  drawForm();

  showFulltextFile(view, paper, paper.hasPdf ? FILE_KIND_PDF : FILE_KIND_TEXT);
  view.querySelectorAll("[data-kind]").forEach((tab) => tab.addEventListener("click", () => showFulltextFile(view, paper, tab.dataset.kind)));
  // Re-render so the new PDF shows; answers already saved for this paper are reloaded with it.
  listenForUploads(view.querySelector(".paper-head"), renderRoute);

  form.addEventListener("click", (event) => {
    const button = event.target.closest(".option");
    if (!button || button.disabled) return;
    answers[button.dataset.field] = button.dataset.value;
    // Keep the reviewer's place: redrawing swaps the form's contents, not its scroll position.
    drawForm();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await api(`fulltext/paper/${paper.id}`, {
        answers,
        notes: view.querySelector("#notes").value,
        cannotAssess: view.querySelector("#cannot-assess").checked,
      });
    } catch (err) {
      showError(view, err instanceof Error ? err.message : "Could not save");
      return;
    }
    const next = findNextUnreviewed(queue, paper.id);
    window.location.hash = next ? `#/${ROUTE_FULLTEXT}/${next.id}` : `#/${ROUTE_FULLTEXT}`;
  });
}

// ---- Abstract re-screen ----------------------------------------------------

async function renderAbstractNext(view) {
  const queue = await api("abstract/queue");
  const next = queue.find((item) => !item.isReviewed);
  if (next) {
    window.location.replace(`#/${ROUTE_ABSTRACT}/${next.id}`);
    return;
  }
  view.innerHTML = `<div class="pad narrow"><h1>Abstract screen</h1>
    <p><b>All ${queue.length} abstracts screened. Thank you!</b></p>
    <p><a href="#/${ROUTE_ABSTRACT}/${queue[0].id}">Look back through your answers</a></p></div>`;
}

async function renderAbstractPaper(view, paperId) {
  const [paper, queue] = await Promise.all([api(`abstract/paper/${paperId}`), api("abstract/queue")]);
  const answers = { ...(paper.review?.answers ?? {}) };
  const position = queue.findIndex((item) => item.id === paper.id);
  const previous = findNeighbour(queue, paper.id, -1);

  async function save() {
    try {
      await api(`abstract/paper/${paper.id}`, { answers, notes: view.querySelector("#notes").value });
    } catch (err) {
      showError(view, err instanceof Error ? err.message : "Could not save");
      return;
    }
    const next = findNextUnreviewed(queue, paper.id);
    window.location.hash = next ? `#/${ROUTE_ABSTRACT}/${next.id}` : `#/${ROUTE_ABSTRACT}`;
  }

  function choose(fieldKey, value) {
    const fieldIndex = config.abstractFields.findIndex((field) => field.key === fieldKey);
    // Changing an earlier answer invalidates everything answered after it.
    config.abstractFields.slice(fieldIndex + 1).forEach((field) => delete answers[field.key]);
    answers[fieldKey] = value;
    drawForm();
  }

  function drawForm() {
    const notes = view.querySelector("#notes")?.value ?? paper.review?.notes ?? "";
    const { activeField, excludedBy } = walkAnswers(config.abstractFields, answers);
    const isComplete = activeField === null;
    view.querySelector("#screen-form").innerHTML = `
      ${config.abstractFields.map((field) => sequentialFieldCard(field, answers, activeField)).join("")}
      ${excludedBy ? exclusionVerdict(excludedBy) : ""}
      <label for="notes">Notes (optional)</label>
      <textarea id="notes" rows="2">${escapeHtml(notes)}</textarea>
      <p class="error" id="form-error" role="alert" hidden></p>
      <div class="actions">
        ${previous ? `<a class="button" href="#/${ROUTE_ABSTRACT}/${previous.id}">Previous</a>` : ""}
        <button type="submit" class="primary" ${isComplete ? "" : "disabled"}>Save and next <kbd>Enter</kbd></button>
      </div>`;
  }

  view.innerHTML = `<div class="split">
    <div class="split-paper"><div class="paper-head">
      <p class="muted">Abstract ${position + 1} of ${queue.length} · ${countReviewed(queue)} screened${paper.review ? " · you have already screened this one" : ""}</p>
      <h1>${escapeHtml(paper.title)}</h1>
      <p class="muted">${escapeHtml(paper.authors)}</p>
      <p class="muted">${escapeHtml(paper.journal)} ${escapeHtml(paper.year)} · ${doiLink(paper.doi)}</p>
      <p class="abstract">${escapeHtml(paper.abstract)}</p>
      <p class="muted">Decide from the title and abstract only. Please don't open the full paper for this job.</p>
    </div></div>
    <form class="split-form" id="screen-form"></form>
  </div>`;
  drawForm();

  const form = view.querySelector("#screen-form");
  form.addEventListener("click", (event) => {
    const button = event.target.closest(".option");
    if (button && !button.disabled) choose(button.dataset.field, button.dataset.value);
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    save();
  });

  if (!view.isConnected) return;
  handleKeydown = (event) => {
    if (event.target.matches("textarea, input") || event.metaKey || event.ctrlKey || event.altKey) return;
    const { activeField } = walkAnswers(config.abstractFields, answers);
    if (event.key === "Enter" && activeField === null) {
      event.preventDefault();
      save();
      return;
    }
    const option = activeField?.options[Number(event.key) - 1];
    if (option && Number(event.key) <= MAX_SHORTCUT_OPTIONS) choose(activeField.key, option.value);
  };
}

// ---- Router ----------------------------------------------------------------

// Each navigation renders into its own container. If the reviewer navigates again
// before a slow render finishes, the old render keeps writing to its detached
// container and never touches the page now on screen.
async function renderRoute() {
  handleKeydown = null;
  const [, section, rawId] = window.location.hash.split("/");
  const hasPaperId = rawId !== undefined && rawId !== "";
  const view = document.createElement("div");
  view.innerHTML = '<p class="muted pad">Loading…</p>';
  mount.replaceChildren(view);
  window.scrollTo(0, 0);
  try {
    if (section === ROUTE_FULLTEXT) await (hasPaperId ? renderFulltextPaper(view, Number(rawId)) : renderFulltextList(view));
    else if (section === ROUTE_ABSTRACT) await (hasPaperId ? renderAbstractPaper(view, Number(rawId)) : renderAbstractNext(view));
    else if (section === ROUTE_MISSING) await renderMissingPdfs(view);
    else await renderHome(view);
  } catch (err) {
    view.innerHTML = `<p class="error pad">${escapeHtml(err instanceof Error ? err.message : "Something went wrong")}</p>`;
  }
}

async function start() {
  config = await api("config");
  document.getElementById("reviewer-name").textContent = config.reviewer.name;
  document.getElementById("logout").addEventListener("click", async () => {
    await api("logout", {});
    window.location.assign("/login");
  });
  document.addEventListener("keydown", (event) => handleKeydown?.(event));
  window.addEventListener("hashchange", renderRoute);
  renderRoute();
}

start();
