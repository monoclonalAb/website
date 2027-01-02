// /api/comments: the blog's comments, as a Vercel Function. JavaScript on
// Vercel's Node.js runtime, with Node's built-ins only, so there's nothing to
// install and no package.json. It ends in .mjs so Vercel runs it as it is,
// rather than compiling it to CommonJS. The design and the reasons are in
// docs/exec-plans/active/2026-10-25-blog-comments.md.
//
//   GET  /api/comments?post=<slug>  the post's approved comments, as JSON
//   POST /api/comments              a comment from the form under a post. It
//                                   waits in the pending list until Eric
//                                   approves it with make comments, and an
//                                   email to Eric says it's there.
//
// The comments live in Upstash Redis (api/_shared.mjs, which this function
// shares with api/subscribe.mjs). Every key starts with COMMENTS_PREFIX: empty
// in production, "preview:" on preview deployments and laptops, so test
// comments never mix with real ones.
//
//   pending          comments waiting for approval, oldest first. Each is a
//                    JSON object: id, post, name, email, text, time (UTC).
//   comments:<slug>  a post's approved comments, oldest first: id, name, text,
//                    time, and eric (true when Eric wrote it). Never an email:
//                    anyone can read this list.
//   notices:<day>    how many emails about new comments went to Eric that day
//                    (UTC), so a flood can't use up the day's emails.
import { randomBytes } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { NotSent, clean, isEmail, key, length, readForm, redirect, redis, sendEmail, transaction, why } from "./_shared.mjs";

const SLUG = /^[A-Za-z0-9_-]+$/; // build.sh's rule for a post's folder
const PUBLIC = ["id", "name", "text", "time", "eric"]; // what a GET may show
const MAX_PENDING = 100; // so a flood can't fill the database
const NOT_SENT = "/comment-not-sent";
// The email about a new comment: from the address the post emails use, to
// Eric's Gmail. scripts/announce.sh counts these against the day's emails.
const FROM = "eric zheng <posts@ericzheng.nz>";
const ERIC = "ericzheng.nz@gmail.com";
const MAX_NOTICES = 10; // a day, of Resend's free 100; after that, make comments still has them

// The function runs from the project's root, and vercel.json puts the posts in
// its bundle.
function isPost(slug) {
  return SLUG.test(slug) && Boolean(statSync(`content/blog/${slug}/index.md`, { throwIfNoEntry: false })?.isFile());
}

function reply(status, body) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  return new Response(body, { status, headers });
}

async function list(request) {
  const post = new URL(request.url).searchParams.get("post") ?? "";
  try {
    const stored = isPost(post) ? await redis(["LRANGE", key(`comments:${post}`), "0", "-1"]) : [];
    const comments = stored.map((item) => {
      const comment = JSON.parse(item);
      return Object.fromEntries(PUBLIC.filter((k) => Object.hasOwn(comment, k)).map((k) => [k, comment[k]]));
    });
    return reply(200, JSON.stringify(comments));
  } catch (error) {
    console.error(`comments: couldn't read ${JSON.stringify(post.slice(0, 80))}: ${why(error)}`);
    const failed = { error: "couldn't load the comments" };
    if (process.env.VERCEL_ENV !== "production") failed.why = why(error); // previews and laptops only
    return reply(502, JSON.stringify(failed) + "\n");
  }
}

async function send(request) {
  try {
    return redirect(`/blog/${await save(request)}#comment-sent`);
  } catch (error) {
    // NotSent, or the database is down
    console.error(`comments: not sent: ${why(error)}`);
    return redirect(NOT_SENT);
  }
}

// Checks the form and adds the comment to pending; returns the post's slug.
async function save(request) {
  const field = await readForm(request);
  const post = field("post");
  if (!isPost(post)) throw new NotSent(`no post called ${JSON.stringify(post.slice(0, 80))}`);
  if (field("website")) return post; // only bots fill the hidden field: look sent, save nothing
  const name = clean(field("name")).replace(/\s+/g, " ");
  const email = clean(field("email"));
  const text = clean(field("text"));
  if (!(length(name) >= 1 && length(name) <= 80)) throw new NotSent(`a name of ${length(name)} characters`);
  if (!isEmail(email)) throw new NotSent("an email that isn't one");
  if (!(length(text) >= 1 && length(text) <= 4000)) throw new NotSent(`a comment of ${length(text)} characters`);
  if ((await redis(["LLEN", key("pending")])) >= MAX_PENDING) {
    throw new NotSent(`${MAX_PENDING} comments already pending`);
  }
  const comment = {
    id: randomBytes(6).toString("hex"),
    post,
    name,
    email,
    text,
    time: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
  };
  await redis(["RPUSH", key("pending"), JSON.stringify(comment)], true);
  // The comment is saved, so an email that fails only goes to the log.
  await tellEric(comment, new URL(request.url).origin).catch((error) => console.error(`comments: no email to Eric: ${why(error)}`));
  return post;
}

// An email to Eric that a comment is waiting: who, on which post, and what
// they wrote. Never the commenter's email, which stays in pending.
async function tellEric(comment, origin) {
  const day = key(`notices:${comment.time.slice(0, 10)}`);
  const [count] = await transaction([
    ["INCR", day],
    ["EXPIRE", day, String(2 * 24 * 60 * 60)],
  ]);
  // Past the cap, take it back, so the count stays the emails actually sent.
  if (count > MAX_NOTICES) return redis(["DECR", day], true);
  const test = process.env.COMMENTS_PREFIX ? "(test) " : "";
  await sendEmail({
    from: FROM,
    to: [ERIC],
    subject: `${test}new comment on ${comment.post}`,
    // The reader's words come last, quoted, so they can't pass for these lines.
    text: `${comment.name} on ${origin}/blog/${comment.post}. make comments${test ? " PREVIEW=1" : ""} to approve or delete it.\n\n${comment.text.replace(/^/gm, "> ")}\n`,
  });
}

const handler = {
  fetch(request) {
    if (request.method === "GET") return list(request);
    if (request.method === "POST") return send(request);
    return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
  },
};
export default handler;

// make serve (scripts/serve.sh) runs this file with node: the built site in
// out/, this function and api/subscribe.mjs together on http://localhost:4000
// (or the next free port, or the first free port in any ports passed as
// arguments), so a post's comments and sign-up work on a laptop. It reads the database's address and tokens from
// .env.local, and keeps to the preview: keys unless COMMENTS_PREFIX says
// otherwise. The browser keeps no copies of pages, so a reload after a rebuild
// always shows the new one.
const TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".ics": "text/calendar; charset=utf-8",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".xml": "application/xml; charset=utf-8",
};

// The file in out/ that Vercel would send for a path: /blog/x is
// out/blog/x/index.html. Nothing outside out/.
function find(site, pathname) {
  try {
    let file = join(site, decodeURIComponent(pathname));
    if (file !== site && !file.startsWith(site + sep)) return null;
    if (statSync(file, { throwIfNoEntry: false })?.isDirectory()) file = join(file, "index.html");
    return statSync(file, { throwIfNoEntry: false })?.isFile() ? file : null;
  } catch {
    return null; // a malformed path
  }
}

async function answer(site, req, port, delay = 0) {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (delay > 0) await new Promise((resolveDelay) => setTimeout(resolveDelay, delay));
  if (url.pathname === "/api/comments" || url.pathname === "/api/subscribe") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(chunks);
    const request = new Request(url, { method: req.method, headers: req.headers, body });
    if (url.pathname === "/api/comments") return handler.fetch(request);
    return (await import("./subscribe.mjs")).default.fetch(request);
  }
  if (req.method !== "GET" && req.method !== "HEAD") return new Response(null, { status: 405 });
  const file = find(site, url.pathname);
  const shown = file ?? join(site, "404.html");
  const { size, mtimeMs } = statSync(shown);
  const ext = extname(shown);
  const etag = `"${size}-${Math.trunc(mtimeMs)}"`;
  const immutableAsset = ext === ".woff2" || (delay > 0 && /^\/(css|js)\//.test(url.pathname) && url.searchParams.has("v"));
  const cacheControl = immutableAsset
    ? "public, max-age=31536000, immutable"
    : !file || delay <= 0
      ? "no-cache"
      : /^\/(photos|books|waves|writing-assets)\//.test(url.pathname)
        ? "public, max-age=86400, stale-while-revalidate=604800"
        : "public, max-age=300, stale-while-revalidate=604800";
  const headers = {
    "Content-Type": TYPES[ext] ?? "application/octet-stream",
    "Cache-Control": cacheControl,
    ETag: etag,
  };
  if (file && req.headers["if-none-match"] === etag) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(readFileSync(shown), { status: file ? 200 : 404, headers });
}

function parseDelay(raw) {
  if (raw === undefined || raw === "") return 0;
  if (!/^\d+$/.test(raw)) {
    console.error(`make serve: "${raw}" isn't a delay in milliseconds (use e.g. DELAY=400).`);
    process.exit(1);
  }
  return Number(raw);
}

// Parses port specs like "4000", "4000-4005", "4000-" or "4000,4002" into
// [start, end] ranges. With none given, starts at 4000 and tries up to 65535.
function parsePorts(args) {
  const tokens = args.flatMap((arg) => arg.split(/[\s,]+/)).filter(Boolean);
  if (!tokens.length) return [[4000, 65535]];
  return tokens.map((token) => {
    const match = /^(\d+)(?:-(\d*))?$/.exec(token);
    const start = match ? Number(match[1]) : 0;
    const end = !match ? 0 : match[2] === undefined ? start : match[2] === "" ? 65535 : Number(match[2]);
    if (!match || start < 1 || end > 65535 || start > end) {
      console.error(`make serve: "${token}" isn't a port or range (use e.g. 4000, 4000-4005, or "4000 4002").`);
      process.exit(1);
    }
    return [start, end];
  });
}

function* nextPort(ranges) {
  const seen = new Set();
  for (const [start, end] of ranges) {
    for (let port = start; port <= end; port++) {
      if (seen.has(port)) continue;
      seen.add(port);
      yield port;
    }
  }
}

function serve() {
  const args = process.argv.slice(2);
  const ports = nextPort(parsePorts(args));
  const delay = parseDelay(process.env.DELAY);
  try {
    for (const line of readFileSync(".env.local", "utf8").split("\n")) {
      const [name, ...value] = line.trim().split("=");
      if (value.join("=") && !name.startsWith("#")) process.env[name] ??= value.join("=").replace(/^"+|"+$/g, "");
    }
  } catch {
    console.log("No .env.local, so comments won't load; docs/writing.md says how to get one.");
  }
  process.env.COMMENTS_PREFIX ??= "preview:";
  const site = resolve("out");
  let port;
  const server = createServer(async (req, res) => {
    // Quiet, like make serve was; a comment that isn't sent still says why.
    const response = await answer(site, req, port, delay).catch((error) => {
      console.error(`make serve: ${req.url}: ${error}`);
      return new Response(null, { status: 500 });
    });
    const body = Buffer.from(await response.arrayBuffer());
    res.writeHead(response.status, { ...Object.fromEntries(response.headers), "Content-Length": body.length });
    res.end(req.method === "HEAD" ? undefined : body);
  });
  const tryNext = () => {
    const { value, done } = ports.next();
    if (done) {
      const label = args.length ? args.join(" ") : "4000-65535";
      console.error(`make serve: no free port in ${label}.`);
      process.exit(1);
    }
    port = value;
    server.listen(port, "127.0.0.1");
  };
  server
    .on("error", (error) => {
      if (error.code === "EADDRINUSE") return tryNext();
      console.error(`make serve: can't show the site on port ${port}: ${error.message}`);
      process.exit(1);
    })
    .on("listening", () => {
      const note = delay > 0 ? ` (${delay}ms delay)` : "";
      console.log(`Showing the site at http://localhost:${port}${note}. Saving a file builds it again; reload to see the change.`);
    });
  tryNext();
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) serve();
