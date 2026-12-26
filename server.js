const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
const DB_PATH = path.join(__dirname, 'data', 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

function readDb() {
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
}

function writeDb(data) {
  const tmpPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, DB_PATH);
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        req.destroy();
        reject(new Error('Request body too large'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function computeSummary(db) {
  const totalAudit = db.auditItems.length;
  const doneAudit = db.auditItems.filter((i) => i.done).length;
  const syncedDirs = db.directories.filter((d) => d.status === 'synced').length;
  const googleReviews = db.reviews.filter((r) => r.platform.toLowerCase() === 'google');
  const reviewCount = googleReviews.length;
  const avgRating =
    reviewCount > 0
      ? Number((googleReviews.reduce((sum, r) => sum + Number(r.rating || 0), 0) / reviewCount).toFixed(1))
      : 0;
  const gmbProductsCount = db.products.filter((p) => p.addedToGmb).length;
  const publishedPosts = db.posts.filter((p) => p.status === 'published').length;

  // Weighted GMB health score (0-100)
  const auditScore = totalAudit ? (doneAudit / totalAudit) * 50 : 0;
  const dirScore = db.directories.length ? (syncedDirs / db.directories.length) * 20 : 0;
  const reviewScore = Math.min(reviewCount / 15, 1) * 20;
  const contentScore = Math.min((gmbProductsCount + publishedPosts) / 6, 1) * 10;
  const healthScore = Math.round(auditScore + dirScore + reviewScore + contentScore);

  return {
    healthScore,
    auditDone: doneAudit,
    auditTotal: totalAudit,
    syncedDirectories: syncedDirs,
    totalDirectories: db.directories.length,
    googleReviewCount: reviewCount,
    googleAvgRating: avgRating,
    productsCount: db.products.length,
    productsOnGmb: gmbProductsCount,
    postsCount: db.posts.length,
    publishedPosts,
  };
}

function serveStatic(reqPath, res) {
  const safePath = path.normalize(reqPath === '/' ? '/index.html' : reqPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(PUBLIC_DIR, safePath);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    return sendJson(res, 403, { error: 'Forbidden' });
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(PUBLIC_DIR, 'index.html');
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const { pathname } = url;
  const method = req.method || 'GET';

  try {
    // Health check
    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, { ok: true, business: 'Sri Ji Emporium' });
    }

    // Full dashboard state
    if (pathname === '/api/dashboard' && method === 'GET') {
      const db = readDb();
      return sendJson(res, 200, { ...db, summary: computeSummary(db) });
    }

    // Profile
    if (pathname === '/api/profile' && method === 'GET') {
      const db = readDb();
      return sendJson(res, 200, db.profile);
    }

    if (pathname === '/api/profile' && method === 'PUT') {
      const body = await parseBody(req);
      const db = readDb();
      db.profile = {
        ...db.profile,
        ...body,
        address: { ...db.profile.address, ...(body.address || {}) },
        hours: Array.isArray(body.hours) ? body.hours : db.profile.hours,
        secondaryCategories: Array.isArray(body.secondaryCategories)
          ? body.secondaryCategories
          : db.profile.secondaryCategories,
        attributes: Array.isArray(body.attributes) ? body.attributes : db.profile.attributes,
      };
      writeDb(db);
      return sendJson(res, 200, { profile: db.profile, summary: computeSummary(db) });
    }

    // Audit items
    if (pathname === '/api/audit' && method === 'GET') {
      const db = readDb();
      return sendJson(res, 200, db.auditItems);
    }

    const auditMatch = pathname.match(/^\/api\/audit\/([^/]+)$/);
    if (auditMatch && method === 'PATCH') {
      const body = await parseBody(req);
      const db = readDb();
      const item = db.auditItems.find((i) => i.id === decodeURIComponent(auditMatch[1]));
      if (!item) return sendJson(res, 404, { error: 'Audit item not found' });
      if (typeof body.done === 'boolean') item.done = body.done;
      writeDb(db);
      return sendJson(res, 200, { item, summary: computeSummary(db) });
    }

    // Directories
    const dirMatch = pathname.match(/^\/api\/directories\/([^/]+)$/);
    if (dirMatch && method === 'PATCH') {
      const body = await parseBody(req);
      const db = readDb();
      const dir = db.directories.find((d) => d.id === decodeURIComponent(dirMatch[1]));
      if (!dir) return sendJson(res, 404, { error: 'Directory not found' });
      if (['needs_fix', 'in_progress', 'synced'].includes(body.status)) {
        dir.status = body.status;
      }
      writeDb(db);
      return sendJson(res, 200, { directory: dir, summary: computeSummary(db) });
    }

    // Reviews
    if (pathname === '/api/reviews' && method === 'GET') {
      const db = readDb();
      return sendJson(res, 200, db.reviews);
    }

    if (pathname === '/api/reviews' && method === 'POST') {
      const body = await parseBody(req);
      if (!body.author || !body.rating) {
        return sendJson(res, 400, { error: 'Author and rating are required' });
      }
      const db = readDb();
      const replyText = String(body.reply || '').trim();
      const review = {
        id: `rev-${crypto.randomBytes(4).toString('hex')}`,
        platform: body.platform || 'Google',
        author: String(body.author).trim(),
        rating: Math.max(1, Math.min(5, Number(body.rating))),
        date: body.date || new Date().toISOString().slice(0, 10),
        comment: String(body.comment || '').trim(),
        reply: replyText,
        replied: false,
        authorized: false,
        approvalStatus: replyText ? 'awaiting_approval' : 'draft',
      };
      db.reviews.unshift(review);
      writeDb(db);
      return sendJson(res, 201, { review, summary: computeSummary(db) });
    }

    const revMatch = pathname.match(/^\/api\/reviews\/([^/]+)$/);
    if (revMatch && method === 'PATCH') {
      const body = await parseBody(req);
      const db = readDb();
      const rev = db.reviews.find((r) => r.id === decodeURIComponent(revMatch[1]));
      if (!rev) return sendJson(res, 404, { error: 'Review not found' });
      if (typeof body.reply === 'string') {
        rev.reply = body.reply.trim();
        rev.authorized = false;
        rev.replied = false;
        rev.approvalStatus = rev.reply ? 'awaiting_approval' : 'draft';
      }
      if (typeof body.authorized === 'boolean') {
        if (body.authorized && !rev.reply) {
          return sendJson(res, 400, { error: 'Draft a reply before authorizing it.' });
        }
        rev.authorized = body.authorized;
        rev.replied = body.authorized;
        rev.approvalStatus = body.authorized ? 'authorized' : rev.reply ? 'awaiting_approval' : 'draft';
      }
      if (typeof body.comment === 'string') rev.comment = body.comment.trim();
      writeDb(db);
      return sendJson(res, 200, { review: rev, summary: computeSummary(db) });
    }

    if (revMatch && method === 'DELETE') {
      const db = readDb();
      const id = decodeURIComponent(revMatch[1]);
      db.reviews = db.reviews.filter((r) => r.id !== id);
      writeDb(db);
      return sendJson(res, 200, { deleted: id, summary: computeSummary(db) });
    }

    // Posts
    if (pathname === '/api/posts' && method === 'POST') {
      const body = await parseBody(req);
      if (!body.title || !body.caption) {
        return sendJson(res, 400, { error: 'Title and caption are required' });
      }
      const db = readDb();
      const post = {
        id: `post-${crypto.randomBytes(4).toString('hex')}`,
        title: String(body.title).trim(),
        type: body.type || "What's New",
        status: 'awaiting_approval',
        authorized: false,
        scheduledDate: body.scheduledDate || new Date().toISOString().slice(0, 10),
        image: String(body.image || '').trim(),
        caption: String(body.caption).trim(),
      };
      db.posts.unshift(post);
      writeDb(db);
      return sendJson(res, 201, { post, summary: computeSummary(db) });
    }

    const postMatch = pathname.match(/^\/api\/posts\/([^/]+)$/);
    if (postMatch && method === 'PATCH') {
      const body = await parseBody(req);
      const db = readDb();
      const post = db.posts.find((p) => p.id === decodeURIComponent(postMatch[1]));
      if (!post) return sendJson(res, 404, { error: 'Post not found' });
      if (typeof body.authorized === 'boolean') {
        post.authorized = body.authorized;
        if (body.authorized && post.status === 'awaiting_approval') {
          post.status = 'scheduled';
        }
        if (!body.authorized && post.status === 'published') {
          post.status = 'awaiting_approval';
        }
      }
      if (['draft', 'awaiting_approval', 'scheduled', 'published'].includes(body.status)) {
        if (body.status === 'published' && !post.authorized) {
          return sendJson(res, 400, { error: 'Explicit authorization is required before publishing a post.' });
        }
        post.status = body.status;
      }
      writeDb(db);
      return sendJson(res, 200, { post, summary: computeSummary(db) });
    }

    if (postMatch && method === 'DELETE') {
      const db = readDb();
      const id = decodeURIComponent(postMatch[1]);
      db.posts = db.posts.filter((p) => p.id !== id);
      writeDb(db);
      return sendJson(res, 200, { deleted: id, summary: computeSummary(db) });
    }

    // Products
    if (pathname === '/api/products' && method === 'POST') {
      const body = await parseBody(req);
      if (!body.name) return sendJson(res, 400, { error: 'Product name is required' });
      const db = readDb();
      const product = {
        id: `prod-${crypto.randomBytes(4).toString('hex')}`,
        name: String(body.name).trim(),
        category: String(body.category || 'Artificial Jewellery').trim(),
        priceRange: String(body.priceRange || '').trim(),
        description: String(body.description || '').trim(),
        addedToGmb: Boolean(body.addedToGmb),
      };
      db.products.unshift(product);
      writeDb(db);
      return sendJson(res, 201, { product, summary: computeSummary(db) });
    }

    const prodMatch = pathname.match(/^\/api\/products\/([^/]+)$/);
    if (prodMatch && method === 'PATCH') {
      const body = await parseBody(req);
      const db = readDb();
      const product = db.products.find((p) => p.id === decodeURIComponent(prodMatch[1]));
      if (!product) return sendJson(res, 404, { error: 'Product not found' });
      if (typeof body.addedToGmb === 'boolean') product.addedToGmb = body.addedToGmb;
      writeDb(db);
      return sendJson(res, 200, { product, summary: computeSummary(db) });
    }

    if (prodMatch && method === 'DELETE') {
      const db = readDb();
      const id = decodeURIComponent(prodMatch[1]);
      db.products = db.products.filter((p) => p.id !== id);
      writeDb(db);
      return sendJson(res, 200, { deleted: id, summary: computeSummary(db) });
    }

    // Unknown API route
    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { error: 'API route not found' });
    }

    // Static assets
    return serveStatic(pathname, res);
  } catch (err) {
    console.error('Server error:', err);
    return sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Sri Ji Emporium GMB Manager running at http://localhost:${PORT}`);
});
