// Review portal Worker: password gate, JSON API over D1, private paper files from R2.
// Nothing (pages, API, papers) is reachable without a valid session except the
// login page and its stylesheet.

import {
  ROLE_ADMIN,
  clearSessionCookie,
  clientIp,
  createSessionCookie,
  isLoginBlocked,
  readSession,
  verifyLogin,
} from "./auth.js";
import { ABSTRACT_FIELDS, FULLTEXT_FIELDS, allowedValues, isExcludingAnswer } from "./fields.js";

const PAGE_LOGIN = "/login.html";
const PAGE_APP = "/app.html";
const PATH_LOGIN = "/login";
const PUBLIC_ASSETS = new Set(["/styles.css", "/login.js"]);
const APP_ASSETS = new Set(["/app.js"]);

const API_PREFIX = "/api/";
const MODULE_FULLTEXT = "fulltext";
const MODULE_ABSTRACT = "abstract";
const MODULE_UPLOADS = "pdf uploads";

const FILE_KIND_PDF = "pdf";
const FILE_KIND_TEXT = "text";
const FILE_TYPES = {
  [FILE_KIND_PDF]: { extension: "pdf", contentType: "application/pdf" },
  [FILE_KIND_TEXT]: { extension: "txt", contentType: "text/plain; charset=utf-8" },
};
const R2_PREFIX = "fulltext";
const PDF_MAGIC = "%PDF-";
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const STATUS = { OK: 200, FOUND: 302, BAD_REQUEST: 400, UNAUTHORIZED: 401, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409, TOO_LARGE: 413, TOO_MANY: 429, SERVER_ERROR: 500 };
const MAX_NOTES_LENGTH = 4000;

// Copyrighted papers and unpublished labels: keep them out of shared caches and search engines.
const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(body, status = STATUS.OK, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...PRIVATE_HEADERS, ...extraHeaders },
  });
}

function redirect(location) {
  return new Response(null, { status: STATUS.FOUND, headers: { Location: location, ...PRIVATE_HEADERS } });
}

async function serveAsset(env, request, assetPath) {
  const assetResponse = await env.ASSETS.fetch(new Request(new URL(assetPath, request.url)));
  const response = new Response(assetResponse.body, assetResponse);
  for (const [name, value] of Object.entries(PRIVATE_HEADERS)) response.headers.set(name, value);
  return response;
}

async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(STATUS.BAD_REQUEST, "Expected a JSON body");
  }
}

function parsePaperId(rawId) {
  const paperId = Number(rawId);
  if (!Number.isInteger(paperId) || paperId < 0) throw new HttpError(STATUS.NOT_FOUND, "Unknown paper");
  return paperId;
}

function cleanNotes(notes) {
  return typeof notes === "string" ? notes.trim().slice(0, MAX_NOTES_LENGTH) : "";
}

function assertAllowed(field, value) {
  if (!allowedValues(field).includes(value)) {
    throw new HttpError(STATUS.BAD_REQUEST, `"${value}" is not a valid answer for ${field.label}`);
  }
}

// ---- Login -----------------------------------------------------------------

async function handleLogin(env, request) {
  const ip = clientIp(request);
  if (await isLoginBlocked(env, ip)) {
    return json({ error: "Too many failed attempts. Try again in 15 minutes." }, STATUS.TOO_MANY);
  }
  const body = await readJsonBody(request);
  const reviewerId = String(body.reviewer ?? "").trim().toLowerCase();
  const reviewer = await verifyLogin(env, ip, reviewerId, String(body.password ?? ""));
  if (!reviewer) return json({ error: "Wrong name or password." }, STATUS.UNAUTHORIZED);
  return json({ reviewer }, STATUS.OK, { "Set-Cookie": await createSessionCookie(env, reviewer.id) });
}

// ---- Full-text check --------------------------------------------------------
// Blind by design: fulltext_papers.ai_json (the AI's answers) is never selected
// here, so the reviewer cannot see it. Agreement is computed offline.

// A paper has a PDF when one was seeded from disk or a reviewer has uploaded one.
const HAS_PDF_SQL = "(p.has_pdf = 1 OR u.paper_id IS NOT NULL)";

async function listFulltextQueue(env, reviewer) {
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.doi, p.title, p.year, ${HAS_PDF_SQL} AS has_pdf,
            r.paper_id IS NOT NULL AS is_reviewed
       FROM fulltext_papers p
       LEFT JOIN paper_uploads u ON u.paper_id = p.id
       LEFT JOIN fulltext_reviews r ON r.paper_id = p.id AND r.reviewer = ?
      ORDER BY p.sort_order, p.id`,
  )
    .bind(reviewer.id)
    .all();
  return results.map((row) => ({
    id: row.id,
    doi: row.doi,
    title: row.title,
    year: row.year,
    hasPdf: row.has_pdf === 1,
    isReviewed: row.is_reviewed === 1,
  }));
}

async function getFulltextPaper(env, reviewer, paperId) {
  const paper = await env.DB.prepare(
    `SELECT p.id, p.doi, p.title, p.year, p.journal, ${HAS_PDF_SQL} AS has_pdf
       FROM fulltext_papers p LEFT JOIN paper_uploads u ON u.paper_id = p.id
      WHERE p.id = ?`,
  )
    .bind(paperId)
    .first();
  if (!paper) throw new HttpError(STATUS.NOT_FOUND, "Unknown paper");
  const review = await env.DB.prepare(
    "SELECT answers_json, notes, cannot_assess FROM fulltext_reviews WHERE paper_id = ? AND reviewer = ?",
  )
    .bind(paperId, reviewer.id)
    .first();
  return {
    id: paper.id,
    doi: paper.doi,
    title: paper.title,
    year: paper.year,
    journal: paper.journal,
    hasPdf: paper.has_pdf === 1,
    review: review
      ? { answers: JSON.parse(review.answers_json), notes: review.notes, cannotAssess: review.cannot_assess === 1 }
      : null,
  };
}

function validateFulltextAnswers(answers, cannotAssess) {
  const validated = {};
  for (const field of FULLTEXT_FIELDS) {
    const value = answers[field.key];
    if (value === undefined || value === null || value === "") {
      if (cannotAssess) continue;
      throw new HttpError(STATUS.BAD_REQUEST, `Please answer: ${field.label}`);
    }
    assertAllowed(field, value);
    validated[field.key] = value;
  }
  return validated;
}

async function saveFulltextReview(env, reviewer, paperId, body) {
  const cannotAssess = body.cannotAssess === true;
  const answers = validateFulltextAnswers(body.answers ?? {}, cannotAssess);
  const result = await env.DB.prepare(
    `INSERT INTO fulltext_reviews (paper_id, reviewer, answers_json, notes, cannot_assess, updated_at)
     SELECT id, ?, ?, ?, ?, ? FROM fulltext_papers WHERE id = ?
     ON CONFLICT (paper_id, reviewer) DO UPDATE SET
       answers_json = excluded.answers_json, notes = excluded.notes,
       cannot_assess = excluded.cannot_assess, updated_at = excluded.updated_at`,
  )
    .bind(reviewer.id, JSON.stringify(answers), cleanNotes(body.notes), cannotAssess ? 1 : 0, new Date().toISOString(), paperId)
    .run();
  if (result.meta.changes === 0) throw new HttpError(STATUS.NOT_FOUND, "Unknown paper");
  return { saved: true };
}

async function serveFulltextFile(env, paperId, kind) {
  const fileType = FILE_TYPES[kind];
  if (!fileType) throw new HttpError(STATUS.BAD_REQUEST, "Unknown file kind");
  const object = await env.PAPERS.get(`${R2_PREFIX}/${paperId}.${fileType.extension}`);
  if (!object) throw new HttpError(STATUS.NOT_FOUND, "This paper has no file of that kind");
  return new Response(object.body, {
    headers: {
      "Content-Type": fileType.contentType,
      "Content-Disposition": `inline; filename="paper-${paperId}.${fileType.extension}"`,
      ...PRIVATE_HEADERS,
    },
  });
}

async function readUploadedPdf(request) {
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_UPLOAD_BYTES) {
    throw new HttpError(STATUS.TOO_LARGE, "That file is too big (limit 50 MB)");
  }
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new HttpError(STATUS.TOO_LARGE, "That file is too big (limit 50 MB)");
  const header = new TextDecoder().decode(bytes.slice(0, PDF_MAGIC.length));
  if (header !== PDF_MAGIC) throw new HttpError(STATUS.BAD_REQUEST, "That file is not a PDF");
  return bytes;
}

/** Reviewers may add a PDF only where none was seeded, so a known-good file is never overwritten. */
async function uploadFulltextPdf(env, reviewer, paperId, request) {
  const paper = await env.DB.prepare("SELECT has_pdf FROM fulltext_papers WHERE id = ?").bind(paperId).first();
  if (!paper) throw new HttpError(STATUS.NOT_FOUND, "Unknown paper");
  if (paper.has_pdf === 1) throw new HttpError(STATUS.CONFLICT, "This paper already has a PDF");
  const bytes = await readUploadedPdf(request);
  await env.PAPERS.put(`${R2_PREFIX}/${paperId}.${FILE_TYPES[FILE_KIND_PDF].extension}`, bytes, {
    httpMetadata: { contentType: FILE_TYPES[FILE_KIND_PDF].contentType },
  });
  await env.DB.prepare(
    `INSERT INTO paper_uploads (paper_id, reviewer, size_bytes, uploaded_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (paper_id) DO UPDATE SET
       reviewer = excluded.reviewer, size_bytes = excluded.size_bytes, uploaded_at = excluded.uploaded_at`,
  )
    .bind(paperId, reviewer.id, bytes.byteLength, new Date().toISOString())
    .run();
  return { uploaded: true };
}

// ---- Abstract re-screen ----------------------------------------------------

async function listAbstractQueue(env, reviewer) {
  const { results } = await env.DB.prepare(
    `SELECT p.id, r.paper_id IS NOT NULL AS is_reviewed
       FROM abstract_papers p
       LEFT JOIN abstract_reviews r ON r.paper_id = p.id AND r.reviewer = ?
      ORDER BY p.id`,
  )
    .bind(reviewer.id)
    .all();
  return results.map((row) => ({ id: row.id, isReviewed: row.is_reviewed === 1 }));
}

// Blind by construction: abstract_papers holds no AI or earlier human labels,
// so nothing here can leak them to the reviewer.
async function getAbstractPaper(env, reviewer, paperId) {
  const paper = await env.DB.prepare("SELECT * FROM abstract_papers WHERE id = ?").bind(paperId).first();
  if (!paper) throw new HttpError(STATUS.NOT_FOUND, "Unknown paper");
  const review = await env.DB.prepare(
    "SELECT answers_json, notes FROM abstract_reviews WHERE paper_id = ? AND reviewer = ?",
  )
    .bind(paperId, reviewer.id)
    .first();
  return {
    ...paper,
    review: review ? { answers: JSON.parse(review.answers_json), notes: review.notes } : null,
  };
}

/** Answers must run in field order and stop at the first excluding answer. */
function validateAbstractAnswers(answers) {
  const validated = {};
  for (const field of ABSTRACT_FIELDS) {
    const value = answers[field.key];
    if (value === undefined || value === null || value === "") {
      throw new HttpError(STATUS.BAD_REQUEST, `Please answer: ${field.label}`);
    }
    assertAllowed(field, value);
    validated[field.key] = value;
    if (isExcludingAnswer(field, value)) break;
  }
  return validated;
}

async function saveAbstractReview(env, reviewer, paperId, body) {
  const answers = validateAbstractAnswers(body.answers ?? {});
  const result = await env.DB.prepare(
    `INSERT INTO abstract_reviews (paper_id, reviewer, answers_json, notes, updated_at)
     SELECT id, ?, ?, ?, ? FROM abstract_papers WHERE id = ?
     ON CONFLICT (paper_id, reviewer) DO UPDATE SET
       answers_json = excluded.answers_json, notes = excluded.notes, updated_at = excluded.updated_at`,
  )
    .bind(reviewer.id, JSON.stringify(answers), cleanNotes(body.notes), new Date().toISOString(), paperId)
    .run();
  if (result.meta.changes === 0) throw new HttpError(STATUS.NOT_FOUND, "Unknown paper");
  return { saved: true };
}

// ---- Admin: everyone's progress ---------------------------------------------

async function listProgress(env, reviewer) {
  if (reviewer.role !== ROLE_ADMIN) throw new HttpError(STATUS.FORBIDDEN, "Admins only");
  const { results } = await env.DB.prepare(
    `SELECT reviewer, '${MODULE_FULLTEXT}' AS module, COUNT(*) AS reviewed, MAX(updated_at) AS last_saved
       FROM fulltext_reviews GROUP BY reviewer
     UNION ALL
     SELECT reviewer, '${MODULE_ABSTRACT}', COUNT(*), MAX(updated_at)
       FROM abstract_reviews GROUP BY reviewer
     UNION ALL
     SELECT reviewer, '${MODULE_UPLOADS}', COUNT(*), MAX(uploaded_at)
       FROM paper_uploads GROUP BY reviewer`,
  ).all();
  return results;
}

// ---- Routing ---------------------------------------------------------------

async function routeModule(env, request, reviewer, segments) {
  const [moduleName, resource, rawId] = segments;
  const isFulltext = moduleName === MODULE_FULLTEXT;
  if (!isFulltext && moduleName !== MODULE_ABSTRACT) throw new HttpError(STATUS.NOT_FOUND, "Unknown endpoint");
  const isGet = request.method === "GET";

  if (resource === "queue" && isGet) {
    return json(isFulltext ? await listFulltextQueue(env, reviewer) : await listAbstractQueue(env, reviewer));
  }
  if (resource === "file" && isGet && isFulltext) {
    const kind = new URL(request.url).searchParams.get("kind");
    return serveFulltextFile(env, parsePaperId(rawId), kind);
  }
  if (resource === "file" && request.method === "POST" && isFulltext) {
    return json(await uploadFulltextPdf(env, reviewer, parsePaperId(rawId), request));
  }
  if (resource !== "paper") throw new HttpError(STATUS.NOT_FOUND, "Unknown endpoint");

  const paperId = parsePaperId(rawId);
  if (isGet) {
    return json(isFulltext ? await getFulltextPaper(env, reviewer, paperId) : await getAbstractPaper(env, reviewer, paperId));
  }
  if (request.method !== "POST") throw new HttpError(STATUS.NOT_FOUND, "Unknown endpoint");
  const body = await readJsonBody(request);
  return json(
    isFulltext
      ? await saveFulltextReview(env, reviewer, paperId, body)
      : await saveAbstractReview(env, reviewer, paperId, body),
  );
}

async function routeApi(env, request, path) {
  const segments = path.slice(API_PREFIX.length).split("/");
  if (segments[0] === "login" && request.method === "POST") return handleLogin(env, request);
  if (segments[0] === "logout" && request.method === "POST") {
    return json({ loggedOut: true }, STATUS.OK, { "Set-Cookie": clearSessionCookie() });
  }

  const reviewer = await readSession(env, request);
  if (!reviewer) throw new HttpError(STATUS.UNAUTHORIZED, "Please sign in");

  if (segments[0] === "config") {
    return json({ reviewer, fulltextFields: FULLTEXT_FIELDS, abstractFields: ABSTRACT_FIELDS });
  }
  if (segments[0] === "progress") return json(await listProgress(env, reviewer));
  return routeModule(env, request, reviewer, segments);
}

async function routePage(env, request, path) {
  if (PUBLIC_ASSETS.has(path)) return serveAsset(env, request, path);
  const reviewer = await readSession(env, request);
  if (path === PATH_LOGIN) return reviewer ? redirect("/") : serveAsset(env, request, PAGE_LOGIN);
  if (!reviewer) return redirect(PATH_LOGIN);
  if (APP_ASSETS.has(path)) return serveAsset(env, request, path);
  if (path === "/") return serveAsset(env, request, PAGE_APP);
  return redirect("/");
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    const isApi = path.startsWith(API_PREFIX);
    try {
      return isApi ? await routeApi(env, request, path) : await routePage(env, request, path);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(err instanceof Error ? err.stack : err);
      return json({ error: "Something went wrong. Please try again." }, STATUS.SERVER_ERROR);
    }
  },
};
