// Local test server: serves public/ and runs api/*.js like Vercel does.
// With MOCK=1 the outgoing fetch() is answered by canned upstream responses (no network, no keys needed).
const http = require("http"), fs = require("fs"), path = require("path"), url = require("url");
const root = path.join(__dirname, "..");
if (process.env.MOCK) require("./mock-upstream");
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".css": "text/css" };
http.createServer((req, res) => {
  const u = url.parse(req.url, true);
  if (u.pathname.startsWith("/api/")) {
    const f = path.join(root, "api", u.pathname.slice(5) + ".js");
    if (!fs.existsSync(f)) { res.statusCode = 404; return res.end("no"); }
    req.query = u.query;
    return require(f)(req, res);
  }
  let p = path.join(root, "public", u.pathname === "/" ? "index.html" : u.pathname);
  if (!p.startsWith(path.join(root, "public")) || !fs.existsSync(p)) { res.statusCode = 404; return res.end("not found"); }
  res.setHeader("Content-Type", types[path.extname(p)] || "application/octet-stream");
  res.end(fs.readFileSync(p));
}).listen(process.env.PORT || 3111, () => console.log("listening", process.env.PORT || 3111));
