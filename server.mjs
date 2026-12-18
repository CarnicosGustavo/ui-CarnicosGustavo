// Servidor Node de la UI de Carnicos Gustavo.
// Monta los endpoints de api/ (contrato Vercel: req.query, req.body, res.status().json())
// y sirve la build de Vite desde dist/.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("./dist", import.meta.url)));
const API_DIR = resolve(fileURLToPath(new URL("./api", import.meta.url)));
const PORT = Number(process.env.PORT || 3000);

// --- Compatibilidad con el contrato /rest/v1 de Supabase ---
// En el VPS la base `carnicos` NO la sirve el PostgREST del stack (esa sirve otra
// base), por eso la UI apunta a CG_REST_URL: un PostgREST propio en la red interna.
// PostgREST v14 no soporta prefijo de ruta, asi que este proxy traduce
// /rest/v1/<tabla> -> /<tabla> para que supabase-js funcione sin cambios.
const REST_URL = (process.env.CG_REST_URL || "").replace(/\/+$/, "");
const PROXY_HEADERS = [
	"apikey", "authorization", "content-type", "prefer", "accept",
	"accept-profile", "content-profile", "range", "x-client-info",
];

async function proxyRest(req, res, url, pathname) {
	if (!REST_URL) {
		res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
		res.end(JSON.stringify({ error: "CG_REST_URL no configurado" }));
		return;
	}
	const target = new URL(REST_URL);
	target.pathname = pathname.slice("/rest/v1".length) || "/";
	target.search = url.search;
	const headers = {};
	for (const h of PROXY_HEADERS) if (req.headers[h]) headers[h] = req.headers[h];
	let body;
	if (req.method !== "GET" && req.method !== "HEAD") {
		const chunks = [];
		for await (const chunk of req) chunks.push(chunk);
		body = Buffer.concat(chunks);
	}
	try {
		const upstream = await fetch(target, { method: req.method, headers, body });
		const out = {};
		for (const h of ["content-type", "content-range", "content-location", "preference-applied"]) {
			const value = upstream.headers.get(h);
			if (value) out[h] = value;
		}
		res.writeHead(upstream.status, out);
		res.end(Buffer.from(await upstream.arrayBuffer()));
	} catch (e) {
		res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
		res.end(JSON.stringify({ error: `proxy PostgREST: ${e?.message || e}` }));
	}
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
};

const cache = new Map();
async function handlerFor(name) {
  if (cache.has(name)) return cache.get(name);
  const mod = await import(join(API_DIR, `${name}.js`));
  const fn = mod.default;
  if (typeof fn !== "function") throw new Error(`api/${name}.js no exporta una función`);
  cache.set(name, fn);
  return fn;
}

// Adaptador de req/res al contrato de Vercel.
function makeRes(res) {
  const out = {
    statusCode: 200,
    headers: {},
    status(code) {
      out.statusCode = code;
      return out;
    },
    setHeader(key, value) {
      out.headers[key] = value;
      return out;
    },
    json(payload) {
      if (!out.headers["Content-Type"]) out.headers["Content-Type"] = "application/json; charset=utf-8";
      res.writeHead(out.statusCode, out.headers);
      res.end(JSON.stringify(payload));
      return out;
    },
    send(payload) {
      if (typeof payload === "object" && payload !== null) return out.json(payload);
      if (!out.headers["Content-Type"]) out.headers["Content-Type"] = "text/html; charset=utf-8";
      res.writeHead(out.statusCode, out.headers);
      res.end(String(payload ?? ""));
      return out;
    },
    end(payload) {
      res.writeHead(out.statusCode, out.headers);
      res.end(payload);
      return out;
    },
    redirect(code, location) {
      out.statusCode = code;
      out.headers.Location = location;
      res.writeHead(code, out.headers);
      res.end();
      return out;
    },
  };
  return out;
}

async function readBody(req) {
  if (req.method === "GET" || req.method === "HEAD") return undefined;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

async function serveStatic(pathname, res) {
  const target = normalize(join(ROOT, decodeURIComponent(pathname)));
  if (!target.startsWith(ROOT)) {
    res.writeHead(403).end("prohibido");
    return;
  }
  let file = target;
  try {
    const info = await stat(file);
    if (info.isDirectory()) file = join(file, "index.html");
  } catch {
    file = join(ROOT, "index.html"); // SPA fallback
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, { "Content-Type": MIME[extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("no encontrado");
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  const pathname = url.pathname.replace(/\/$/, "") || "/";

  if (pathname === "/api/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, service: "ui-carnicosgustavo" }));
    return;
  }

  if (pathname === "/rest/v1" || pathname.startsWith("/rest/v1/")) {
    await proxyRest(req, res, url, pathname);
    return;
  }

  if (pathname.startsWith("/api/")) {
    const name = pathname.slice("/api/".length);
    try {
      const fn = await handlerFor(name);
      const query = {};
      for (const [key, value] of url.searchParams) {
        if (key in query) query[key] = [].concat(query[key], value);
        else query[key] = value;
      }
      const body = await readBody(req);
      await fn({ method: req.method, url: req.url, headers: req.headers, query, body }, makeRes(res));
    } catch (error) {
      console.error(`[api/${name}]`, error?.message || error);
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "error interno", detail: String(error?.message || error) }));
      }
    }
    return;
  }

  await serveStatic(pathname, res);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`UI Carnicos Gustavo escuchando en ${PORT} (SUPABASE_URL=${process.env.SUPABASE_URL || "sin definir"})`);
});
