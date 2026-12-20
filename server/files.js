const fs = require("fs");
const path = require("path");
const { db, now, UPLOAD_DIR, usesPostgres } = require("./db");

function safeName(filename) {
  const safe = path.basename(String(filename || ""));
  if (!safe || safe === "." || safe === "..") return null;
  return safe;
}

function diskPath(filename) {
  const safe = safeName(filename);
  if (!safe) return null;
  const filePath = path.join(UPLOAD_DIR, safe);
  if (!filePath.startsWith(UPLOAD_DIR)) return null;
  return filePath;
}

function save(filename, data, mimeType) {
  const safe = safeName(filename);
  if (!safe) throw new Error("Geçersiz dosya adı.");
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data || []);
  if (usesPostgres) {
    db.prepare(
      `INSERT INTO stored_files (path, mime_type, data, size, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET
         mime_type = excluded.mime_type,
         data = excluded.data,
         size = excluded.size`
    ).run(safe, mimeType || "application/octet-stream", buffer, buffer.length, now());
    return safe;
  }
  fs.writeFileSync(path.join(UPLOAD_DIR, safe), buffer);
  return safe;
}

function read(filename) {
  const safe = safeName(filename);
  if (!safe) return null;
  if (usesPostgres) {
    const row = db.prepare("SELECT data, mime_type, size FROM stored_files WHERE path = ?").get(safe);
    if (!row || !row.data) return null;
    const buffer = Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data);
    return { buffer, mimeType: row.mime_type || "application/octet-stream", size: Number(row.size) || buffer.length };
  }
  const filePath = diskPath(safe);
  if (!filePath || !fs.existsSync(filePath)) return null;
  const buffer = fs.readFileSync(filePath);
  return { buffer, mimeType: null, size: buffer.length, filePath };
}

function exists(filename) {
  const safe = safeName(filename);
  if (!safe) return false;
  if (usesPostgres) {
    return Boolean(db.prepare("SELECT path FROM stored_files WHERE path = ?").get(safe));
  }
  const filePath = diskPath(safe);
  return Boolean(filePath && fs.existsSync(filePath));
}

function remove(filename) {
  const safe = safeName(filename);
  if (!safe) return;
  if (usesPostgres) {
    db.prepare("DELETE FROM stored_files WHERE path = ?").run(safe);
    return;
  }
  const filePath = diskPath(safe);
  if (filePath) fs.promises.unlink(filePath).catch(() => {});
}

function parseRange(rangeHeader, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
  if (!match) return { error: 416 };
  let start = match[1] === "" ? null : Number(match[1]);
  let end = match[2] === "" ? null : Number(match[2]);
  if (start == null && end == null) return { error: 416 };
  if (start == null) {
    const suffix = end;
    start = Math.max(size - suffix, 0);
    end = size - 1;
  } else if (end == null || end >= size) {
    end = size - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= size || start > end) {
    return { error: 416 };
  }
  return { start, end };
}

function applyMediaHeaders(res, mime, size, downloadName) {
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  res.setHeader("Content-Type", mime || "application/octet-stream");
  if (downloadName) {
    res.setHeader(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`
    );
  } else {
    res.setHeader("Content-Disposition", "inline");
  }
  return size;
}

function sendBuffer(req, res, buffer, mime, { downloadName } = {}) {
  const size = buffer.length;
  applyMediaHeaders(res, mime, size, downloadName);
  const range = req.headers.range;
  if (range) {
    const parsed = parseRange(range, size);
    if (parsed.error) {
      res.status(416).setHeader("Content-Range", `bytes */${size}`);
      res.end();
      return;
    }
    const { start, end } = parsed;
    res.status(206);
    res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
    res.setHeader("Content-Length", String(end - start + 1));
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    res.end(buffer.subarray(start, end + 1));
    return;
  }
  res.status(200);
  res.setHeader("Content-Length", String(size));
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  res.end(buffer);
}

function sendDisk(req, res, filePath, mime, { downloadName } = {}) {
  const stat = fs.statSync(filePath);
  const size = stat.size;
  applyMediaHeaders(res, mime, size, downloadName);
  const range = req.headers.range;
  if (range) {
    const parsed = parseRange(range, size);
    if (parsed.error) {
      res.status(416).setHeader("Content-Range", `bytes */${size}`);
      res.end();
      return;
    }
    const { start, end } = parsed;
    res.status(206);
    res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
    res.setHeader("Content-Length", String(end - start + 1));
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }
  res.status(200);
  res.setHeader("Content-Length", String(size));
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

function mimeFromName(filename) {
  const ext = path.extname(String(filename || "")).toLowerCase();
  return {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".m4v": "video/mp4",
    ".3gp": "video/3gpp",
    ".m4a": "audio/mp4",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".wav": "audio/wav",
    ".aac": "audio/aac",
    ".pdf": "application/pdf",
    ".txt": "text/plain",
  }[ext] || "application/octet-stream";
}

function send(req, res, filename, mime, options = {}) {
  const stored = read(filename);
  if (!stored) return false;
  const contentType = mime || stored.mimeType || mimeFromName(filename);
  if (!usesPostgres && stored.filePath) {
    sendDisk(req, res, stored.filePath, contentType, options);
    return true;
  }
  sendBuffer(req, res, stored.buffer, contentType, options);
  return true;
}

function toBase64(filename) {
  const stored = read(filename);
  return stored ? stored.buffer.toString("base64") : null;
}

function writeBase64(filename, base64) {
  if (!filename || !base64) return;
  save(filename, Buffer.from(String(base64), "base64"));
}

module.exports = {
  save,
  read,
  exists,
  remove,
  send,
  toBase64,
  writeBase64,
  safeName,
};
