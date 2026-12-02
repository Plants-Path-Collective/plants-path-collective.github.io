/**
 * ============================================================
 * Devlog build script
 * ============================================================
 * Reads markdown files from ../devlogs (repo root /devlogs),
 * and generates one static HTML page per file into ../devlog
 * (repo root /devlog), using scripts/devlog-template.html.
 *
 * Run with: node scripts/build-devlogs.js
 * ============================================================
 */

const fs = require("fs");
const path = require("path");
const { marked } = require("marked");
const matter = require("gray-matter");

marked.setOptions({
    gfm: true,
    breaks: true,
    pedantic: false,
});

const REPO_ROOT = path.join(__dirname, "..");
const DEVLOGS_SRC_DIR = path.join(REPO_ROOT, "devlogs");
const DEVLOG_OUT_DIR = path.join(REPO_ROOT, "devlog");
const DEVLOG_INDEX_PATH = path.join(REPO_ROOT, "data", "devlogs.json");
const TEMPLATE_PATH = path.join(__dirname, "devlog-template.html");

const MAX_AUTHORS = 4;
const DEFAULT_AUTHOR_NAME = "Plants Path Collective";
const DEFAULT_AVATAR = "../assets/misc/icon.webp";

function formatDate(dateInput) {
    const date = new Date(dateInput + "T00:00:00");
    return date
        .toLocaleDateString("es-ES", { day: "2-digit", month: "long", year: "numeric" });
}

function formatRecordedDate(dateInput) {
    const date = new Date(dateInput + "T00:00:00");
    const parts = new Intl.DateTimeFormat("es-ES", {
        day: "2-digit",
        month: "long",
        year: "numeric",
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return `${values.day} de ${values.month}, ${values.year}`;
}

// gray-matter/js-yaml auto-parses unquoted YAML dates (date: 2026-07-28)
// into real Date objects. Normalize everything back to a plain
// "YYYY-MM-DD" string so the front-end's date parsing stays predictable.
function toISODateString(dateInput) {
    return new Date(dateInput).toISOString().slice(0, 10);
}

function slugify(filename) {
    return filename.replace(/\.md$/i, "");
}

function normalizeTags(frontmatter) {
    const source = frontmatter.tags ?? frontmatter.game ?? "General";
    const tags = Array.isArray(source) ? source : [source];
    const normalized = tags
        .map((tag) => {
            if (tag && typeof tag === "object" && !Array.isArray(tag)) {
                return Object.entries(tag)
                    .map(([name, value]) => value == null ? name : `${name}: ${value}`)
                    .join(", ");
            }

            return String(tag).trim();
        })
        .filter(Boolean);

    return [...new Set(normalized.length ? normalized : ["General"] )];
}

function renderTags(tags) {
    return tags.map((tag) => `<span class="devlog-tag">${tag}</span>`).join(", ");
}

function stripMarkdown(text) {
    return text
        .replace(/!\[.*?\]\(.*?\)/g, "")
        .replace(/\[(.*?)\]\(.*?\)/g, "$1")
        .replace(/[*_`>#]/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

const isSoloImageToken = (token) =>
    token.type === "paragraph" &&
    token.tokens &&
    token.tokens.length === 1 &&
    token.tokens[0].type === "image";

/**
 * ============================================================
 * Table of contents (índice lateral)
 * ============================================================
 * A custom `heading` renderer gives every markdown heading a stable,
 * unique id and records it, so the build can generate the sidebar
 * index (see renderToc) without any client-side parsing.
 */
const TOC_MAX_DEPTH = 4;   // h1..h4 aparecen en el índice
const TOC_MIN_ENTRIES = 2; // con menos títulos no se muestra índice

let headingState = { list: [], used: new Map() };

function resetHeadings() {
    headingState = { list: [], used: new Map() };
}

function slugifyHeading(text) {
    const base =
        text
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "") // quita tildes: "Introducción" -> "introduccion"
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "") || "seccion";

    const count = headingState.used.get(base) ?? 0;
    headingState.used.set(base, count + 1);
    return count ? `${base}-${count}` : base;
}

marked.use({
    renderer: {
        heading(token) {
            const inner = this.parser.parseInline(token.tokens);
            const id = slugifyHeading(stripMarkdown(token.text));

            if (token.depth <= TOC_MAX_DEPTH) {
                headingState.list.push({
                    id,
                    depth: token.depth,
                    text: escapeAttr(stripMarkdown(token.text)),
                });
            }

            return `<h${token.depth} id="${id}">${inner}</h${token.depth}>\n`;
        },
    },
});

/**
 * Builds the nested (cascading) <ul> from the flat heading list.
 * Levels are relative to the shallowest heading, and a jump
 * (h2 -> h4) is clamped to one level so the nesting stays valid.
 */
function renderToc(headings) {
    if (headings.length < TOC_MIN_ENTRIES) return "";

    const base = Math.min(...headings.map((h) => h.depth));
    let current = 1;
    let list = '<ul class="devlog-toc-list">';

    headings.forEach((h, i) => {
        const level = i === 0 ? 1 : Math.min(Math.max(h.depth - base + 1, 1), current + 1);

        if (i > 0) {
            if (level > current) {
                list += "<ul>";
            } else {
                list += "</li>";
                for (; current > level; current--) list += "</ul></li>";
            }
        }

        current = level;
        list += `<li><a href="#${h.id}" data-level="${level}">${h.text}</a>`;
    });

    list += "</li>" + "</ul></li>".repeat(current - 1) + "</ul>";

    return `
    <nav class="devlog-toc" aria-label="Índice del devlog">
      <button type="button" class="devlog-toc-handle" aria-expanded="false" aria-controls="devlog-toc-panel" aria-label="Mostrar índice">
        <i class="fas fa-list-ul"></i>
      </button>
      <div class="devlog-toc-panel glass-panel" id="devlog-toc-panel">
        <div class="devlog-toc-title">Índice</div>
        ${list}
      </div>
    </nav>`;
}

function getExcerpt(frontmatter, content) {
    if (frontmatter.excerpt) return frontmatter.excerpt;

    const tokens = marked.lexer(content.trim()).filter((t) => t.type !== "space");
    const firstParagraph = tokens.find((t) => t.type === "paragraph" && !isSoloImageToken(t));
    if (!firstParagraph) return "";

    const text = stripMarkdown(firstParagraph.text);
    return text.length > 180 ? `${text.slice(0, 177).trimEnd()}…` : text;
}

/**
 * Accepts either the legacy singular `author: {}` frontmatter field or
 * the new plural `authors: [{}, {}]` array, and always returns an array.
 * Caps at MAX_AUTHORS so a badly-formatted devlog doesn't blow up the layout.
 */
function normalizeAuthors(frontmatter, slug) {
    let authors = [];

    if (Array.isArray(frontmatter.authors) && frontmatter.authors.length) {
        authors = frontmatter.authors;
    } else if (frontmatter.author) {
        authors = [frontmatter.author];
    }

    if (!authors.length) {
        authors = [{}]; // fallback: un autor "vacío" que resuelve a los defaults
    }

    if (authors.length > MAX_AUTHORS) {
        console.warn(
            `"${slug}" tiene ${authors.length} autores, se muestran solo los primeros ${MAX_AUTHORS}.`
        );
        authors = authors.slice(0, MAX_AUTHORS);
    }

    return authors;
}

/**
 * Renders the stacked author blocks for the sidebar author card,
 * one on top of another separated by a divider (max MAX_AUTHORS).
 */
function renderAuthors(authors) {
    return authors
        .map((author) => {
            const name = author.name || DEFAULT_AUTHOR_NAME;
            const avatar = author.avatar || DEFAULT_AVATAR;
            const role = author.role || "";
            return `
        <div class="devlog-author-top">
          <img class="devlog-author-avatar" src="${avatar}" alt="${name}">
          <div>
            <div class="devlog-author-name">${name}</div>
            <div class="devlog-author-role">${role}</div>
          </div>
        </div>`;
        })
        .join(`\n        <hr class="devlog-author-divider">`);
}

const AUDIO_BLOCK_RE = /^:::audio[ \t]*\r?\n([\s\S]*?)^:::[ \t]*\r?$/gm;
const AUDIO_LINE_RE = /^\s*\[([^\]]+)\]\(([^)\s]+)\)\s*$/;

function escapeAttr(str) {
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

function renderAudioBlock(body) {
    const clips = body
        .split(/\r?\n/)
        .map((line) => line.match(AUDIO_LINE_RE))
        .filter(Boolean)
        .map(([, title, src]) => `
      <div class="devlog-audio-clip glass-panel" data-src="${escapeAttr(src)}">
        <div class="devlog-audio-title">${escapeAttr(title)}</div>
        <input class="devlog-audio-seek" type="range" min="0" max="100" step="0.1" value="0" aria-label="Posición de ${escapeAttr(title)}">
        <div class="devlog-audio-controls">
          <span class="devlog-audio-time">[00:00]</span>
          <div class="devlog-audio-buttons">
            <button type="button" class="devlog-audio-stop" aria-label="Detener"><i class="fas fa-stop"></i></button>
            <button type="button" class="devlog-audio-play" aria-label="Reproducir"><i class="fas fa-play"></i></button>
          </div>
          <span></span>
        </div>
      </div>`)
        .join("");

    return clips ? `\n    <div class="devlog-audio-grid">${clips}\n    </div>` : "";
}

/**
 * Walks the top-level markdown tokens and groups them into
 * "blocks": either a single image, or a run of other content
 * (paragraphs, lists, etc.) that gets wrapped in one glass panel.
 */
function renderTextSegment(markdownBody) {
    const tokens = marked.lexer(markdownBody.trim()).filter((t) => t.type !== "space");
    const blocks = [];
    let currentGroup = [];

    const flushGroup = () => {
        if (currentGroup.length) {
            blocks.push({ type: "text-group", tokens: currentGroup });
            currentGroup = [];
        }
    };

    tokens.forEach((token) => {
        if (isSoloImageToken(token)) {
            flushGroup();
            blocks.push({ type: "image", image: token.tokens[0] });
        } else {
            currentGroup.push(token);
        }
    });
    flushGroup();

    return blocks
        .map((block) => {
            if (block.type === "image") {
                const { href, title, text } = block.image;
                const captionParts = [text, title].filter(Boolean);
                const caption = captionParts.join(" — ");
                return `
                  <figure class="devlog-figure">
                    <img src="${href}" alt="${text || ""}" loading="lazy">
                    ${caption ? `<figcaption>${caption}</figcaption>` : ""}
                  </figure>`;
            }

            const html = block.tokens
            .map((token) => {
                if (token.type === "html") {
                    return token.text;
                }

                return marked.parser([token]);
            })
            .join("\n");

            return `
            <div class="devlog-text-panel glass-panel">
                ${html.trim()}
            </div>`;
        })
        .join("\n");
}

function renderContent(markdownBody) {
    const out = [];
    let last = 0;

    for (const m of markdownBody.matchAll(AUDIO_BLOCK_RE)) {
        const before = markdownBody.slice(last, m.index);
        if (before.trim()) out.push(renderTextSegment(before));
        out.push(renderAudioBlock(m[1]));
        last = m.index + m[0].length;
    }

    const rest = markdownBody.slice(last);
    if (rest.trim()) out.push(renderTextSegment(rest));

    return out.join("\n");
}

function buildDevlog(filename, template) {
    const filePath = path.join(DEVLOGS_SRC_DIR, filename);
    const raw = fs.readFileSync(filePath, "utf8");
    const { data: frontmatter, content } = matter(raw);

    const slug = slugify(filename);
    const authors = normalizeAuthors(frontmatter, slug);
    const tags = normalizeTags(frontmatter);
    const publishDateInput = frontmatter.publish_date ?? frontmatter.date;
    const isoPublishDate = publishDateInput ? toISODateString(publishDateInput) : null;
    const isoRecordDate = frontmatter.record_date ? toISODateString(frontmatter.record_date) : null;

    const SITE_URL = "https://plants-path-collective.github.io";

    const excerpt = getExcerpt(frontmatter, content);
    const ogImage = frontmatter.social_image
        ? frontmatter.social_image
        : `${SITE_URL}/assets/misc/main-page.webp`;
    const ogUrl = `${SITE_URL}/devlog/${slug}.html`;
    
    // Se renderiza UNA sola vez: el renderer de títulos recoge los headings
    // en orden y de ahí sale el índice lateral.
    resetHeadings();
    const contentHtml = renderContent(content);
    const tocHtml = renderToc(headingState.list);

    // Valores a inyectar. CONTENT va último a propósito: así un "{{TITLE}}"
    // escrito dentro del markdown no se reemplaza. Se usa una función como
    // reemplazo porque con un string, patrones como "$&" o "$'" del contenido
    // se interpretan como comodines de replace().
    const values = {
        TITLE: frontmatter.title || "Untitled devlog",
        TAGS: renderTags(tags),
        AUTHORS: renderAuthors(authors),
        AUTHOR_CARD_MODIFIER: authors.length > 1 ? "multi-author" : "",
        PUBLISH_DATE: isoPublishDate ? formatDate(isoPublishDate) : "",
        RECORD_DATE: isoRecordDate
            ? `<div class="devlog-date-recorded">Redactado el ${formatRecordedDate(isoRecordDate)}</div>`
            : "",
        BACKGROUND_IMAGE_CSS: frontmatter.background ? `url('${frontmatter.background}')` : "none",
        BACK_HREF: "../index.html#news",
        OG_DESCRIPTION: excerpt || "Un nuevo devlog de Plants Path Collective.",
        OG_IMAGE: escapeAttr(ogImage),
        OG_URL: ogUrl,
        TOC: tocHtml,
        CONTENT: contentHtml,
    };

    const html = Object.entries(values).reduce(
        (out, [key, value]) => out.replaceAll(`{{${key}}}`, () => value),
        template
    );

    fs.mkdirSync(DEVLOG_OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(DEVLOG_OUT_DIR, `${slug}.html`), html, "utf8");

    return {
        slug,
        title: frontmatter.title || "Untitled devlog",
        tags,
        publish_date: isoPublishDate,
        record_date: isoRecordDate,
        excerpt: getExcerpt(frontmatter, content),
        link: `devlog/${slug}.html`,
        social_image: ogImage
    };
}

function buildIndex(entries) {
    const sorted = [...entries]
        .filter((e) => e.publish_date)
        .sort((a, b) => new Date(b.publish_date) - new Date(a.publish_date));

    fs.mkdirSync(path.dirname(DEVLOG_INDEX_PATH), { recursive: true });
    fs.writeFileSync(DEVLOG_INDEX_PATH, JSON.stringify(sorted, null, 2), "utf8");
    return sorted;
}

function main() {
    if (!fs.existsSync(DEVLOGS_SRC_DIR)) {
        console.error(`No devlogs source folder found at ${DEVLOGS_SRC_DIR}`);
        process.exit(1);
    }

    const template = fs.readFileSync(TEMPLATE_PATH, "utf8");
    const files = fs.readdirSync(DEVLOGS_SRC_DIR).filter((f) => f.endsWith(".md"));

    if (!files.length) {
        console.log("No .md files found in /devlogs — nothing to build.");
        return;
    }

    const built = files.map((f) => buildDevlog(f, template));
    const indexed = buildIndex(built);

    built.forEach(({ slug, title }) => {
        console.log(`Built devlog/${slug}.html  ("${title}")`);
    });
    console.log(`Built data/devlogs.json  (${indexed.length} entries, newest first)`);
    console.log(`\nDone — ${built.length} devlog page(s) generated.`);
}

main();