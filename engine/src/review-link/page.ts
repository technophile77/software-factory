import MarkdownIt from "markdown-it";

/**
 * F-028: the review page, its stylesheet and its script. Everything is the
 * engine's own fixed text except the spec, the diff and the readiness
 * evidence, which are escaped (SR-7): the Markdown renderer runs with raw
 * HTML off, and a link or image is shown as text with its target, never
 * followed or loaded (FR-5).
 */

const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
// A link's text, then its target in brackets, as plain text.
md.renderer.rules.link_open = () => "";
md.renderer.rules.link_close = (tokens, idx) => {
  let i = idx - 1;
  while (i >= 0 && tokens[i]!.type !== "link_open") i--;
  const href = i >= 0 ? String(tokens[i]!.attrGet("href") ?? "") : "";
  return href ? ` (${esc(href)})` : "";
};
md.renderer.rules.image = (tokens, idx) => {
  const t = tokens[idx]!;
  const src = String(t.attrGet("src") ?? "");
  return `[image: ${esc(t.content)}${src ? ` (${esc(src)})` : ""}]`;
};

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function renderMarkdown(text: string): string {
  return md.render(text);
}

export type PageView =
  | {
      kind: "live";
      feature: string;
      title: string;
      item: string;
      version: number | null;
      spec: string;
      readiness: string;
      /** Unified diff from the version the owner saw last, if any. */
      diff: { since: number | null; text: string } | null;
    }
  | { kind: "updating"; feature: string; title: string; why: string; question: boolean }
  | { kind: "answered"; feature: string; title: string; text: string };

const v = (n: number | null) => (n === null ? "?" : String(n));

function shell(title: string, body: string, data: Record<string, string>): string {
  const attrs = Object.entries(data).map(([k, x]) => ` data-${k}="${esc(x)}"`).join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${esc(title)}</title>
<link rel="stylesheet" href="/static/page.css">
<script src="/static/page.js" defer></script>
</head>
<body${attrs}>
<main>
${body}
</main>
</body>
</html>
`;
}

function buttons(where: string): string {
  return `<section class="actions" aria-label="Your answer (${where})">
<noscript><p class="note">Answering needs JavaScript in this browser. You can still answer in the console or on the GitHub issue.</p></noscript>
<button type="button" class="approve" data-action="approve">Approve</button>
<button type="button" class="reject" data-action="reject">Reject</button>
<button type="button" class="changes" data-action="changes">Request changes</button>
</section>`;
}

export function renderPage(p: PageView): string {
  const head = `<header><p class="feature">${esc(p.feature)}</p><h1>${esc(p.title)}</h1></header>`;
  if (p.kind === "answered") return shell(`${p.feature}: answered`, `${head}\n<p class="outcome">${esc(p.text)}</p>`, { state: "answered" });
  if (p.kind === "updating") {
    const ask = p.question ? `\n<p class="note">The analyst has a question for you in the console.</p>` : "";
    return shell(`${p.feature}: updating`, `${head}\n<p class="updating" role="status">Updating: ${esc(p.why)} This page refreshes when the next version is ready.</p>${ask}`, { state: "updating", version: "" });
  }
  const diff = p.diff
    ? `<section class="diff"><h2>Changed since v${v(p.diff.since)}</h2><pre>${esc(p.diff.text)}</pre></section>`
    : "";
  const body = `${head}
<p class="meta">${esc(p.item)} · spec v${v(p.version)}</p>
${buttons("top")}
<form class="answer" hidden>
<p class="confirm-words"></p>
<label class="note-label">Your note <span class="optional"></span><textarea name="note" rows="6" maxlength="4000"></textarea></label>
<button type="button" class="send">Send</button>
<button type="button" class="back">Back</button>
<p class="error" role="alert"></p>
</form>
<p class="result" role="status"></p>
${diff}
<section class="readiness"><h2>Readiness</h2><pre>${esc(p.readiness)}</pre></section>
<article class="spec">
${renderMarkdown(p.spec)}
</article>
${buttons("bottom")}`;
  return shell(`${p.feature} spec v${v(p.version)}`, body, { state: "live", version: v(p.version), feature: p.feature });
}

/** The fixed 404, the same for every refusal (FR-3). */
export const NOT_FOUND = "Not found.\n";

export const PAGE_CSS = `:root{--bg:#fff;--fg:#1b1b1f;--muted:#5c5c66;--line:#d9d9e0;--ok:#1f7a3d;--bad:#a42020;--chg:#7a5a00;--code:#f4f4f7}
@media (prefers-color-scheme:dark){:root{--bg:#17171a;--fg:#ececf1;--muted:#a3a3ad;--line:#33333a;--ok:#5ccf86;--bad:#ff7b7b;--chg:#f0c75e;--code:#222228}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif}
main{max-width:52rem;margin:0 auto;padding:16px}h1{font-size:1.4rem;margin:.2rem 0 1rem}
.feature,.meta,.note{color:var(--muted);margin:0}
pre,code{background:var(--code);overflow-x:auto;white-space:pre-wrap;word-break:break-word}pre{padding:.75rem}
table{display:block;overflow-x:auto;border-collapse:collapse}td,th{border:1px solid var(--line);padding:.3rem .5rem;vertical-align:top}
.actions{display:flex;flex-wrap:wrap;gap:.5rem;margin:1rem 0}
button{font:inherit;padding:.6rem 1rem;border-radius:.4rem;border:1px solid var(--line);background:var(--code);color:var(--fg);cursor:pointer}
.approve{border-color:var(--ok)}.reject{border-color:var(--bad)}.changes{border-color:var(--chg)}
textarea{display:block;width:100%;font:inherit;margin:.4rem 0}.error{color:var(--bad)}
.updating,.outcome,.result{font-size:1.1rem}article{border-top:1px solid var(--line);margin-top:1rem}
`;

/**
 * The page's script: the second tap for Approve and Reject (OQ-4), the
 * required note for Request changes, the JSON POST (FR-7), and the check
 * every 15 seconds that reloads the page when what it shows has changed.
 */
export const PAGE_JS = `"use strict";
(function () {
  var body = document.body, state = body.dataset.state, version = body.dataset.version || "";
  var base = location.pathname.replace(/\\/$/, "");
  var form = document.querySelector("form.answer"), picked = null;
  function show(sel, t) { var e = document.querySelector(sel); if (e) e.textContent = t; }
  function pick(a) {
    picked = a;
    var f = body.dataset.feature, words = {
      approve: "Confirm: approve " + f + " v" + version + ". Development starts.",
      reject: "Confirm: reject " + f + " v" + version + ". Its requirements interview starts again.",
      changes: "Describe the changes you want."
    };
    show(".confirm-words", words[a]);
    show(".optional", a === "changes" ? "(required)" : a === "reject" ? "(optional: the reason)" : "");
    form.querySelector(".note-label").hidden = a === "approve";
    form.querySelector(".send").textContent = a === "changes" ? "Send changes" : "Confirm";
    show(".error", "");
    form.hidden = false;
    form.querySelector(a === "approve" ? ".send" : "textarea").focus();
  }
  document.querySelectorAll("button[data-action]").forEach(function (b) {
    b.addEventListener("click", function () { pick(b.dataset.action); });
  });
  if (form) {
    form.querySelector(".back").addEventListener("click", function () { form.hidden = true; picked = null; });
    form.querySelector(".send").addEventListener("click", function () {
      var note = form.querySelector("textarea").value.trim();
      if (picked === "changes" && !note) { show(".error", "Describe the changes first."); return; }
      var req = { action: picked, version: Number(version), confirm: picked !== "changes" };
      if (note && picked !== "approve") req.note = note;
      fetch(base + "/answer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(req), credentials: "omit", referrerPolicy: "no-referrer" })
        .then(function (r) { return r.json().catch(function () { return { message: "The factory didn't answer." }; }); })
        .then(function (j) {
          if (j.reload) { location.reload(); return; }
          if (!j.ok) { show(".error", j.message || "Not recorded."); return; }
          form.hidden = true;
          document.querySelectorAll(".actions").forEach(function (a) { a.hidden = true; });
          show(".result", j.message);
        })
        .catch(function () { show(".error", "The factory couldn't be reached. Is the engine running?"); });
    });
  }
  if (state === "answered") return;
  setInterval(function () {
    fetch(base + "/state", { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (j && (j.state !== state || String(j.version === null ? "" : j.version) !== version)) location.reload(); })
      .catch(function () {});
  }, 15000);
})();
`;
