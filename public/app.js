let state = null;

const TAB_META = {
  overview: ['Overview', 'Google Business Profile health, local benchmark & action plan for Sri Ji Emporium.'],
  suggestions: ['Suggestions & Update Profile', 'Smart recommendations with one-click apply and quick profile editing.'],
  profile: ['Business Profile (NAP)', 'Standardize your Name, Address, Phone, Hours (Closed Wednesdays) & Description.'],
  audit: ['Audit & Directories', 'Fix listing mismatches across Google Maps, Justdial, IDBF, and YouTube.'],
  reviews: ['Reviews & Replies', 'Track customer feedback, draft replies, and send WhatsApp review requests.'],
  content: ['Posts & Products', 'Plan weekly GMB updates and catalog your artificial jewellery items.'],
};

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2400);
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

const STORAGE_KEY = 'sriji_gmb_db_v2';
let staticMode = false;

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
  const healthScore = Math.round(
    (totalAudit ? (doneAudit / totalAudit) * 50 : 0) +
      (db.directories.length ? (syncedDirs / db.directories.length) * 20 : 0) +
      Math.min(reviewCount / 15, 1) * 20 +
      Math.min((gmbProductsCount + publishedPosts) / 6, 1) * 10
  );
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

function saveStaticDb(db) {
  const clean = { ...db };
  delete clean.summary;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
  return { ...clean, summary: computeSummary(clean) };
}

async function handleStaticApi(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body ? JSON.parse(options.body) : {};
  let db = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
  if (!db) {
    const res = await fetch('./data/db.json');
    db = await res.json();
    saveStaticDb(db);
  }

  if (url === '/api/dashboard' && method === 'GET') {
    return { ...db, summary: computeSummary(db) };
  }
  if (url === '/api/profile' && method === 'PUT') {
    db.profile = { ...db.profile, ...body, address: { ...db.profile.address, ...(body.address || {}) } };
    const updated = saveStaticDb(db);
    return { profile: updated.profile, summary: updated.summary };
  }
  const auditMatch = url.match(/^\/api\/audit\/([^/]+)$/);
  if (auditMatch && method === 'PATCH') {
    const item = db.auditItems.find((i) => i.id === decodeURIComponent(auditMatch[1]));
    if (item && typeof body.done === 'boolean') item.done = body.done;
    return { item, summary: saveStaticDb(db).summary };
  }
  const dirMatch = url.match(/^\/api\/directories\/([^/]+)$/);
  if (dirMatch && method === 'PATCH') {
    const dir = db.directories.find((d) => d.id === decodeURIComponent(dirMatch[1]));
    if (dir && body.status) dir.status = body.status;
    return { directory: dir, summary: saveStaticDb(db).summary };
  }
  if (url === '/api/reviews' && method === 'POST') {
    const replyText = String(body.reply || '').trim();
    const review = {
      id: `rev-${Date.now().toString(36)}`,
      platform: body.platform || 'Google',
      author: String(body.author || '').trim(),
      rating: Number(body.rating || 5),
      date: body.date || new Date().toISOString().slice(0, 10),
      comment: String(body.comment || '').trim(),
      reply: replyText,
      replied: false,
      authorized: false,
      approvalStatus: replyText ? 'awaiting_approval' : 'draft',
    };
    db.reviews.unshift(review);
    return { review, summary: saveStaticDb(db).summary };
  }
  const revMatch = url.match(/^\/api\/reviews\/([^/]+)$/);
  if (revMatch && method === 'PATCH') {
    const rev = db.reviews.find((r) => r.id === decodeURIComponent(revMatch[1]));
    if (rev && typeof body.reply === 'string') {
      rev.reply = body.reply.trim();
      rev.authorized = false;
      rev.replied = false;
      rev.approvalStatus = rev.reply ? 'awaiting_approval' : 'draft';
    }
    if (rev && typeof body.authorized === 'boolean') {
      if (body.authorized && !rev.reply) throw new Error('Draft a reply before authorizing it.');
      rev.authorized = body.authorized;
      rev.replied = body.authorized;
      rev.approvalStatus = body.authorized ? 'authorized' : rev.reply ? 'awaiting_approval' : 'draft';
    }
    return { review: rev, summary: saveStaticDb(db).summary };
  }
  if (revMatch && method === 'DELETE') {
    const id = decodeURIComponent(revMatch[1]);
    db.reviews = db.reviews.filter((r) => r.id !== id);
    return { deleted: id, summary: saveStaticDb(db).summary };
  }
  if (url === '/api/posts' && method === 'POST') {
    const post = {
      id: `post-${Date.now().toString(36)}`,
      title: String(body.title || '').trim(),
      type: body.type || "What's New",
      status: 'awaiting_approval',
      authorized: false,
      scheduledDate: body.scheduledDate || new Date().toISOString().slice(0, 10),
      image: String(body.image || '').trim(),
      caption: String(body.caption || '').trim(),
    };
    db.posts.unshift(post);
    return { post, summary: saveStaticDb(db).summary };
  }
  const postMatch = url.match(/^\/api\/posts\/([^/]+)$/);
  if (postMatch && method === 'PATCH') {
    const post = db.posts.find((p) => p.id === decodeURIComponent(postMatch[1]));
    if (post && typeof body.authorized === 'boolean') {
      post.authorized = body.authorized;
      if (body.authorized && post.status === 'awaiting_approval') post.status = 'scheduled';
      if (!body.authorized && post.status === 'published') post.status = 'awaiting_approval';
    }
    if (post && body.status) {
      if (body.status === 'published' && !post.authorized) {
        throw new Error('Explicit authorization is required before publishing a post.');
      }
      post.status = body.status;
    }
    return { post, summary: saveStaticDb(db).summary };
  }
  if (postMatch && method === 'DELETE') {
    const id = decodeURIComponent(postMatch[1]);
    db.posts = db.posts.filter((p) => p.id !== id);
    return { deleted: id, summary: saveStaticDb(db).summary };
  }
  if (url === '/api/products' && method === 'POST') {
    const product = {
      id: `prod-${Date.now().toString(36)}`,
      name: String(body.name || '').trim(),
      category: String(body.category || 'Artificial Jewellery').trim(),
      priceRange: String(body.priceRange || '').trim(),
      description: String(body.description || '').trim(),
      addedToGmb: false,
    };
    db.products.unshift(product);
    return { product, summary: saveStaticDb(db).summary };
  }
  const prodMatch = url.match(/^\/api\/products\/([^/]+)$/);
  if (prodMatch && method === 'PATCH') {
    const product = db.products.find((p) => p.id === decodeURIComponent(prodMatch[1]));
    if (product && typeof body.addedToGmb === 'boolean') product.addedToGmb = body.addedToGmb;
    return { product, summary: saveStaticDb(db).summary };
  }
  if (prodMatch && method === 'DELETE') {
    const id = decodeURIComponent(prodMatch[1]);
    db.products = db.products.filter((p) => p.id !== id);
    return { deleted: id, summary: saveStaticDb(db).summary };
  }
  throw new Error('Action not supported in static mode');
}

async function api(url, options = {}) {
  if (staticMode) return handleStaticApi(url, options);
  try {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      staticMode = true;
      return handleStaticApi(url, options);
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  } catch (err) {
    if (url === '/api/dashboard') {
      staticMode = true;
      return handleStaticApi(url, options);
    }
    throw err;
  }
}

function switchTab(tab) {
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tab}`));
  const [title, sub] = TAB_META[tab] || TAB_META.overview;
  document.getElementById('page-title').textContent = title;
  document.getElementById('page-subtitle').textContent = sub;
}

function renderSummary() {
  const s = state.summary;
  document.getElementById('health-score').textContent = s.healthScore;
  document.getElementById('nav-score').textContent = s.healthScore;
  document.getElementById('nav-audit').textContent = `${s.auditTotal - s.auditDone}`;
  const circle = document.getElementById('score-circle');
  const circumference = 326.7;
  circle.style.strokeDashoffset = String(circumference * (1 - s.healthScore / 100));

  document.getElementById('kpi-rating').textContent = `${s.googleAvgRating || '—'} ★`;
  document.getElementById('kpi-reviews').textContent = `${s.googleReviewCount} Google review${s.googleReviewCount === 1 ? '' : 's'}`;
  document.getElementById('kpi-audit').textContent = `${s.auditDone} / ${s.auditTotal}`;
  document.getElementById('kpi-dirs').textContent = `${s.syncedDirectories} / ${s.totalDirectories}`;
  document.getElementById('kpi-content').textContent = String(s.productsOnGmb + s.publishedPosts);
  document.getElementById('kpi-content-meta').textContent = `${s.productsOnGmb} products · ${s.publishedPosts} posts live`;

  const pct = s.auditTotal ? Math.round((s.auditDone / s.auditTotal) * 100) : 0;
  document.getElementById('audit-progress-badge').textContent = `${pct}% done`;
}

function renderOverview() {
  const priorityEl = document.getElementById('priority-fixes');
  const pending = state.auditItems.filter((i) => !i.done).slice(0, 5);
  priorityEl.innerHTML = pending.length
    ? pending
        .map(
          (item) => `
      <div class="list-item">
        <div>
          <strong>${escapeHtml(item.title)}</strong>
          <div class="audit-desc">${escapeHtml(item.description)}</div>
        </div>
        <span class="badge ${item.priority}">${item.priority}</span>
      </div>`
        )
        .join('')
    : '<p class="muted">All audit tasks are completed!</p>';

  const maxRev = Math.max(...state.competitors.map((c) => c.reviews), 1);
  document.getElementById('competitor-chart').innerHTML = state.competitors
    .map(
      (c) => `
      <div class="bar-row">
        <div class="bar-name ${c.isYou ? 'you' : ''}" title="${escapeHtml(c.name)}">${escapeHtml(c.name)}</div>
        <div class="bar-track">
          <div class="bar-fill ${c.isYou ? 'you' : ''}" style="width: ${Math.max(4, Math.round((c.reviews / maxRev) * 100))}%"></div>
        </div>
        <div class="bar-val">${c.reviews} rev · ${c.rating}★</div>
      </div>`
    )
    .join('');
}

const RECOMMENDED_DESC =
  'Sri Ji Emporium is a trusted jewelry store in Vrindavan near Bankebihari Loi Bazar Path and Atkhamba Balliganj, offering an extensive collection of artificial jewellery, imitation bridal and festive sets, bangles, earrings, kundan necklaces, and traditional accessories. Visit us in Gotam Nagar, Vrindavan (Mon–Tue & Thu–Sun, 10:00 AM – 8:30 PM; Closed Wednesdays) for quality designs at affordable prices. Call or WhatsApp +91 99979 47888.';

const RECOMMENDED_CATS = ['Costume jewelry shop', 'Fashion accessories store', 'Gift shop'];
const RECOMMENDED_STREET = 'Atkhamba Bazar, Balliganj, Near Bankebihari Loi Bazar Path, Gotam Nagar';

function buildSuggestions() {
  const p = state.profile;
  const s = state.summary;
  const wed = (p.hours || []).find((h) => h.day === 'Wednesday');
  const desc = (p.description || '').trim();
  const list = [];

  list.push({
    id: 'sug-wed',
    priority: 'high',
    title: 'Keep Wednesday Hours Set to Closed',
    reason: 'Google Maps previously showed Wednesday 4:00 PM – 8:00 PM while Justdial shows Closed. Keeping it Closed avoids wasted customer trips.',
    preview: 'Wednesday: Closed',
    done: Boolean(wed && wed.closed),
    actionLabel: 'Set Closed',
    apply: (draft) => {
      draft.hours = (draft.hours || []).map((h) => (h.day === 'Wednesday' ? { ...h, open: '', close: '', closed: true } : h));
    },
  });

  const hasCleanAddr = p.address?.street && !/[A-Z0-9]{4}\+[A-Z0-9]{2,}/.test(p.address.street);
  list.push({
    id: 'sug-addr',
    priority: 'high',
    title: 'Use a Clean Street Address (No Plus Code)',
    reason: 'Replacing Plus Code HMJV+788 with a clear street landmark and pincode 281121 improves local search trust.',
    preview: `${RECOMMENDED_STREET}, Vrindavan 281121`,
    done: Boolean(hasCleanAddr),
    actionLabel: 'Use Clean Address',
    apply: (draft) => {
      draft.address = { ...draft.address, street: RECOMMENDED_STREET, city: 'Vrindavan', state: 'Uttar Pradesh', pincode: '281121' };
    },
  });

  const existingCats = (p.secondaryCategories || []).map((c) => c.toLowerCase());
  const missingCats = RECOMMENDED_CATS.filter((c) => !existingCats.includes(c.toLowerCase()));
  list.push({
    id: 'sug-cats',
    priority: 'medium',
    title: 'Add Secondary Artificial Jewellery Categories',
    reason: 'Adding relevant secondary categories helps Sri Ji Emporium rank for costume jewellery, bangles, and gift searches.',
    preview: RECOMMENDED_CATS.join(', '),
    done: missingCats.length === 0,
    actionLabel: 'Add Categories',
    apply: (draft) => {
      draft.secondaryCategories = Array.from(new Set([...(draft.secondaryCategories || []), ...RECOMMENDED_CATS]));
    },
  });

  const descOk = desc.length >= 250 && /artificial jewellery/i.test(desc) && /vrindavan/i.test(desc) && /wednesday/i.test(desc);
  list.push({
    id: 'sug-desc',
    priority: 'medium',
    title: 'Optimize Business Description for Local SEO',
    reason: 'Include keywords like artificial jewellery, bridal sets, Bankebihari, Gotam Nagar, Vrindavan, and Closed Wednesdays.',
    preview: RECOMMENDED_DESC,
    done: descOk,
    actionLabel: 'Apply Description',
    apply: (draft) => {
      draft.description = RECOMMENDED_DESC;
    },
  });

  const waDigits = String(p.whatsapp || '919997947888').replace(/\D/g, '') || '919997947888';
  list.push({
    id: 'sug-website',
    priority: 'medium',
    title: 'Add Free Website / WhatsApp Catalog Link',
    reason: 'Your profile has no website link. Use a free WhatsApp chat/catalog link (or GitHub Pages) to boost customer inquiries.',
    preview: `https://wa.me/${waDigits}`,
    done: Boolean((p.website || '').trim()),
    actionLabel: 'Use WhatsApp Link',
    apply: (draft) => {
      draft.website = `https://wa.me/${waDigits}`;
    },
  });

  list.push({
    id: 'sug-rev-link',
    priority: 'high',
    title: 'Add Your Google Review Short Link',
    reason: 'Adding your direct g.page review link lets the WhatsApp Review Request Generator send customers straight to the 5-star review box.',
    preview: 'Paste link in "Google Review Short Link" on the right →',
    done: Boolean((p.reviewLink || '').trim()),
    focusId: 'qp-review-link',
    actionLabel: 'Add Link',
  });

  list.push({
    id: 'sug-reviews',
    priority: 'high',
    title: 'Grow Google Reviews from 1 to 15+',
    reason: `Nearby competitors have 18–49 reviews. You currently have ${s.googleReviewCount}. Send WhatsApp review requests after every sale.`,
    preview: 'Open Reviews & Replies tab to copy your WhatsApp request message.',
    done: s.googleReviewCount >= 15,
    jumpTab: 'reviews',
    actionLabel: 'Open Reviews',
  });

  list.push({
    id: 'sug-content',
    priority: 'low',
    title: 'Publish More Jewellery Products & Posts',
    reason: 'Listings with regular updates and artificial jewellery product photos earn more calls and direction requests.',
    preview: `Currently ${s.productsOnGmb} products & ${s.publishedPosts} posts marked live.`,
    done: s.productsOnGmb + s.publishedPosts >= 4,
    jumpTab: 'content',
    actionLabel: 'Manage Posts',
  });

  return list;
}

async function persistProfileDraft(draft, successMsg) {
  const data = await api('/api/profile', { method: 'PUT', body: JSON.stringify(draft) });
  state.profile = data.profile;
  state.summary = data.summary;
  renderSummary();
  renderProfile();
  renderSuggestions();
  renderReviews();
  toast(successMsg);
}

function renderQuickProfileForm() {
  const p = state.profile;
  document.getElementById('qp-name').value = p.name || '';
  document.getElementById('qp-category').value = p.primaryCategory || '';
  document.getElementById('qp-sec-categories').value = (p.secondaryCategories || []).join(', ');
  document.getElementById('qp-phone').value = p.phone || '';
  document.getElementById('qp-whatsapp').value = p.whatsapp || '';
  document.getElementById('qp-street').value = p.address?.street || '';
  document.getElementById('qp-pincode').value = p.address?.pincode || '';
  const wed = (p.hours || []).find((h) => h.day === 'Wednesday');
  document.getElementById('qp-wed-closed').checked = Boolean(wed && wed.closed);
  document.getElementById('qp-website').value = p.website || '';
  document.getElementById('qp-review-link').value = p.reviewLink || '';
  document.getElementById('qp-description').value = p.description || '';
  document.getElementById('qp-desc-count').textContent = `${(p.description || '').length} / 750 chars`;
}

function renderSuggestions() {
  renderQuickProfileForm();
  const items = buildSuggestions();
  const pendingCount = items.filter((i) => !i.done).length;
  document.getElementById('nav-suggestions').textContent = String(pendingCount);
  document.getElementById('suggestions-badge').textContent = pendingCount ? `${pendingCount} pending` : 'All set ✓';

  document.getElementById('suggestions-list').innerHTML = items
    .map(
      (s) => `
      <div class="suggest-card ${s.done ? 'ok' : ''}">
        <div class="suggest-head">
          <div class="suggest-title">${s.done ? '✓ ' : ''}${escapeHtml(s.title)}</div>
          <span class="badge ${s.done ? 'synced' : s.priority}">${s.done ? 'Done' : s.priority}</span>
        </div>
        <div class="suggest-reason">${escapeHtml(s.reason)}</div>
        ${s.preview ? `<div class="suggest-preview">${escapeHtml(s.preview)}</div>` : ''}
        ${
          !s.done
            ? `<div class="suggest-actions">
                ${
                  s.apply
                    ? `<button type="button" class="btn btn-primary btn-sm sug-apply" data-id="${escapeHtml(s.id)}">${escapeHtml(s.actionLabel)}</button>`
                    : s.focusId
                    ? `<button type="button" class="btn btn-primary btn-sm sug-focus" data-focus="${escapeHtml(s.focusId)}">${escapeHtml(s.actionLabel)}</button>`
                    : s.jumpTab
                    ? `<button type="button" class="btn btn-ghost btn-sm sug-jump" data-jump="${escapeHtml(s.jumpTab)}">${escapeHtml(s.actionLabel)} →</button>`
                    : ''
                }
              </div>`
            : ''
        }
      </div>`
    )
    .join('');

  document.querySelectorAll('.sug-apply').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = buildSuggestions().find((i) => i.id === btn.dataset.id);
      if (!target?.apply) return;
      const draft = JSON.parse(JSON.stringify(state.profile));
      target.apply(draft);
      await persistProfileDraft(draft, `Applied: ${target.title}`);
    });
  });

  document.querySelectorAll('.sug-focus').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.focus);
      if (input) {
        input.scrollIntoView({ behavior: 'smooth', block: 'center' });
        input.focus();
      }
    });
  });

  document.querySelectorAll('.sug-jump').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.jump));
  });
}

function renderProfile() {
  const p = state.profile;
  document.getElementById('prof-name').value = p.name;
  document.getElementById('prof-category').value = p.primaryCategory;
  document.getElementById('prof-sec-categories').value = (p.secondaryCategories || []).join(', ');
  document.getElementById('prof-phone').value = p.phone;
  document.getElementById('prof-whatsapp').value = p.whatsapp;
  document.getElementById('prof-street').value = p.address.street;
  document.getElementById('prof-city').value = p.address.city;
  document.getElementById('prof-state').value = p.address.state;
  document.getElementById('prof-pincode').value = p.address.pincode;
  document.getElementById('prof-pluscode').value = p.address.plusCode;
  document.getElementById('prof-review-link').value = p.reviewLink || '';
  document.getElementById('prof-website').value = p.website || '';
  document.getElementById('prof-youtube').value = p.youtube || '';
  document.getElementById('prof-description').value = p.description || '';
  document.getElementById('desc-count').textContent = `${(p.description || '').length} / 750 chars`;

  const hoursEl = document.getElementById('hours-editor');
  hoursEl.innerHTML = p.hours
    .map(
      (h, idx) => `
      <div class="hour-row" data-idx="${idx}">
        <strong>${escapeHtml(h.day)}</strong>
        <label style="display:flex;align-items:center;gap:5px;font-weight:400">
          <input type="checkbox" class="hr-closed" ${h.closed ? 'checked' : ''} /> Closed
        </label>
        <input type="time" class="hr-open" value="${escapeHtml(h.open || '10:00')}" ${h.closed ? 'disabled' : ''} />
        <input type="time" class="hr-close" value="${escapeHtml(h.close || '20:30')}" ${h.closed ? 'disabled' : ''} />
      </div>`
    )
    .join('');

  hoursEl.querySelectorAll('.hr-closed').forEach((cb) => {
    cb.addEventListener('change', (e) => {
      const row = e.target.closest('.hour-row');
      row.querySelector('.hr-open').disabled = e.target.checked;
      row.querySelector('.hr-close').disabled = e.target.checked;
    });
  });

  // Preview card
  document.getElementById('prev-name').textContent = p.name;
  document.getElementById('prev-rating').textContent = state.summary.googleAvgRating || '4.0';
  document.getElementById('prev-count').textContent = `(${state.summary.googleReviewCount})`;
  document.getElementById('prev-cat').textContent = p.primaryCategory;
  document.getElementById('prev-addr').textContent = `${p.address.street}, ${p.address.city}, ${p.address.state} ${p.address.pincode}`;
  document.getElementById('prev-phone').textContent = p.phone;
  const wed = p.hours.find((h) => h.day === 'Wednesday');
  const wedEl = document.getElementById('prev-wed');
  wedEl.textContent = wed && !wed.closed ? `${wed.open} – ${wed.close}` : 'Closed';
  wedEl.className = wed && wed.closed ? 'text-danger' : '';
  document.getElementById('prev-desc').textContent = p.description;
}

function renderAudit() {
  document.getElementById('directories-grid').innerHTML = state.directories
    .map(
      (d) => `
      <div class="dir-card">
        <div class="dir-head">
          <strong>${escapeHtml(d.platform)}</strong>
          <select class="dir-status" data-id="${escapeHtml(d.id)}" style="width:auto;padding:4px 8px;font-size:12px">
            <option value="needs_fix" ${d.status === 'needs_fix' ? 'selected' : ''}>Needs Fix</option>
            <option value="in_progress" ${d.status === 'in_progress' ? 'selected' : ''}>In Progress</option>
            <option value="synced" ${d.status === 'synced' ? 'selected' : ''}>Synced</option>
          </select>
        </div>
        <div class="dir-meta">
          <strong>Name:</strong><span>${escapeHtml(d.listedName)}</span>
          <strong>Category:</strong><span>${escapeHtml(d.listedCategory)}</span>
          <strong>Phone:</strong><span>${escapeHtml(d.listedPhone)}</span>
          <strong>Wednesday:</strong><span>${escapeHtml(d.listedWednesday)}</span>
        </div>
        ${d.issues?.length ? `<ul class="dir-issues">${d.issues.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</ul>` : ''}
        <a href="${escapeHtml(d.url)}" target="_blank" rel="noopener" class="link-btn" style="margin-top:4px">Open Listing ↗</a>
      </div>`
    )
    .join('');

  document.querySelectorAll('.dir-status').forEach((sel) => {
    sel.addEventListener('change', async (e) => {
      const data = await api(`/api/directories/${encodeURIComponent(e.target.dataset.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: e.target.value }),
      });
      const target = state.directories.find((d) => d.id === e.target.dataset.id);
      if (target) target.status = data.directory.status;
      state.summary = data.summary;
      renderSummary();
      toast('Directory status updated');
    });
  });

  document.getElementById('audit-list').innerHTML = state.auditItems
    .map(
      (item) => `
      <label class="audit-item ${item.done ? 'done' : ''}">
        <input type="checkbox" class="audit-cb" data-id="${escapeHtml(item.id)}" ${item.done ? 'checked' : ''} />
        <div style="flex:1">
          <div class="audit-title">${escapeHtml(item.title)}</div>
          <div class="audit-desc">${escapeHtml(item.category)} · ${escapeHtml(item.description)}</div>
        </div>
        <span class="badge ${item.priority}">${item.priority}</span>
      </label>`
    )
    .join('');

  document.querySelectorAll('.audit-cb').forEach((cb) => {
    cb.addEventListener('change', async (e) => {
      const data = await api(`/api/audit/${encodeURIComponent(e.target.dataset.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ done: e.target.checked }),
      });
      const target = state.auditItems.find((i) => i.id === e.target.dataset.id);
      if (target) target.done = data.item.done;
      state.summary = data.summary;
      renderSummary();
      renderOverview();
      renderAudit();
      toast(e.target.checked ? 'Marked as complete!' : 'Marked as pending');
    });
  });
}

function updateWhatsAppTemplate() {
  const name = document.getElementById('wa-customer').value.trim();
  const greeting = name ? `Namaste ${name} ji,` : 'Namaste,';
  const link = state.profile.reviewLink || 'https://g.page/r/YOUR_GOOGLE_REVIEW_LINK/review';
  const msg = `${greeting} thank you for visiting *Sri Ji Emporium* in Vrindavan! 🙏\n\nWe hope you loved our artificial jewellery collection. Could you take 20 seconds to share your feedback on Google? It really helps our local shop grow.\n\nReview link: ${link}\n\nThank you!\n— Sri Ji Emporium, Atkhamba Balliganj`;
  document.getElementById('wa-message').value = msg;
  document.getElementById('wa-open-link').href = `https://wa.me/?text=${encodeURIComponent(msg)}`;
}

function renderReviews() {
  updateWhatsAppTemplate();
  document.getElementById('reviews-list').innerHTML = state.reviews
    .map((r) => {
      const status = r.authorized ? 'authorized' : r.reply ? 'awaiting_approval' : 'needs_fix';
      const label = r.authorized ? 'Authorized ✓' : r.reply ? 'Awaiting Approval' : 'Needs Reply';
      return `
      <div class="review-card">
        <div class="review-head">
          <div>
            <strong>${escapeHtml(r.author)}</strong>
            <span class="badge" style="margin-left:6px">${escapeHtml(r.platform)}</span>
            <span class="stars" style="margin-left:6px">${'★'.repeat(Math.round(r.rating))} ${r.rating}/5</span>
          </div>
          <div style="display:flex;gap:8px;align-items:center">
            <span class="badge ${status}">${label}</span>
            <button class="btn btn-ghost btn-sm rev-del" data-id="${escapeHtml(r.id)}">Delete</button>
          </div>
        </div>
        <div class="muted" style="margin:0">${escapeHtml(r.comment || 'No comment text saved.')}</div>
        <div class="reply-box">
          <input type="text" class="reply-input" data-id="${escapeHtml(r.id)}" value="${escapeHtml(r.reply)}" placeholder="Draft reply: Thank you for visiting Sri Ji Emporium, Vrindavan..." />
          <button class="btn btn-ghost btn-sm reply-save" data-id="${escapeHtml(r.id)}">Save Draft</button>
        </div>
        ${
          r.reply
            ? `<div class="reply-preview">
                <strong>Public Reply Preview — Sri Ji Emporium (Owner)</strong>
                ${escapeHtml(r.reply)}
              </div>
              <div class="auth-bar ${r.authorized ? 'approved' : ''}">
                <span>${r.authorized ? 'Authorized for posting on Google Maps.' : 'Not posted yet — requires your authorization before replying.'}</span>
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  <button class="btn btn-ghost btn-sm rev-copy-reply" data-reply="${escapeHtml(r.reply)}">Copy Reply</button>
                  <button class="btn ${r.authorized ? 'btn-ghost' : 'btn-primary'} btn-sm rev-auth" data-id="${escapeHtml(r.id)}" data-next="${!r.authorized}">
                    ${r.authorized ? 'Revoke Approval' : 'Authorize Reply'}
                  </button>
                </div>
              </div>`
            : ''
        }
      </div>`;
    })
    .join('');

  document.querySelectorAll('.reply-save').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      const input = document.querySelector(`.reply-input[data-id="${id}"]`);
      const data = await api(`/api/reviews/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ reply: input.value }),
      });
      const target = state.reviews.find((r) => r.id === id);
      if (target) Object.assign(target, data.review);
      state.summary = data.summary;
      renderReviews();
      renderSummary();
      toast('Reply draft saved — awaiting your authorization');
    });
  });

  document.querySelectorAll('.rev-auth').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      const next = btn.dataset.next === 'true';
      if (next && !window.confirm('Authorize this reply for Sri Ji Emporium?')) return;
      const data = await api(`/api/reviews/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ authorized: next }),
      });
      const target = state.reviews.find((r) => r.id === id);
      if (target) Object.assign(target, data.review);
      state.summary = data.summary;
      renderReviews();
      renderSummary();
      toast(next ? 'Review reply authorized!' : 'Approval revoked');
    });
  });

  document.querySelectorAll('.rev-copy-reply').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigator.clipboard?.writeText(btn.dataset.reply);
      toast('Reply copied!');
    });
  });

  document.querySelectorAll('.rev-del').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      const data = await api(`/api/reviews/${encodeURIComponent(id)}`, { method: 'DELETE' });
      state.reviews = state.reviews.filter((r) => r.id !== id);
      state.summary = data.summary;
      renderReviews();
      renderSummary();
      toast('Review deleted');
    });
  });
}

function renderContent() {
  document.getElementById('posts-list').innerHTML = state.posts
    .map(
      (p) => `
      <div class="list-item" style="flex-direction:column;align-items:stretch">
        <div class="review-head">
          <div>
            <strong>${escapeHtml(p.title)}</strong>
            <span class="badge" style="margin-left:6px">${escapeHtml(p.type)}</span>
            <span class="badge ${p.authorized ? 'authorized' : 'awaiting_approval'}" style="margin-left:4px">
              ${p.authorized ? 'Authorized' : 'Awaiting Approval'}
            </span>
          </div>
          <div style="display:flex;gap:6px;align-items:center">
            <select class="post-status" data-id="${escapeHtml(p.id)}" style="width:auto;padding:4px 8px;font-size:12px">
              <option value="awaiting_approval" ${p.status === 'awaiting_approval' ? 'selected' : ''}>Awaiting Approval</option>
              <option value="draft" ${p.status === 'draft' ? 'selected' : ''}>Draft</option>
              <option value="scheduled" ${p.status === 'scheduled' ? 'selected' : ''}>Scheduled</option>
              <option value="published" ${p.status === 'published' ? 'selected' : ''} ${!p.authorized ? 'disabled' : ''}>Published</option>
            </select>
            <button class="btn btn-ghost btn-sm post-copy" data-caption="${escapeHtml(p.caption)}">Copy</button>
            <button class="btn btn-ghost btn-sm post-del" data-id="${escapeHtml(p.id)}">✕</button>
          </div>
        </div>

        <div class="gmb-post-preview">
          ${
            p.image
              ? `<div class="gmb-post-media">
                  <img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.title)}" />
                  ${
                    p.bannerTitle
                      ? `<div class="gmb-post-overlay">
                          <small>Sri Ji Emporium · Vrindavan</small>
                          <strong>${escapeHtml(p.bannerTitle)}</strong>
                          <span>${escapeHtml(p.bannerSubtitle || '')}</span>
                        </div>`
                      : ''
                  }
                </div>`
              : ''
          }
          <div class="gmb-post-body">
            <div class="gmb-post-brand">
              <div class="gmb-post-avatar">SJ</div>
              <div>
                <strong style="font-size:13px">${escapeHtml(state.profile.name)}</strong>
                <div class="audit-desc" style="margin:0">${escapeHtml(p.scheduledDate)} · Google Update Preview</div>
              </div>
            </div>
            <div style="font-size:12.5px;color:var(--ink)">${escapeHtml(p.caption)}</div>
            <div class="gmb-post-cta-row">
              <span class="chip chip-gold">Call: ${escapeHtml(state.profile.phone)}</span>
              <span class="chip">Directions: Vrindavan</span>
            </div>
          </div>
        </div>

        <div class="auth-bar ${p.authorized ? 'approved' : ''}">
          <span>${p.authorized ? 'Authorized — ready to publish on Google Business Profile.' : 'Authorization required before posting to Google.'}</span>
          <button class="btn ${p.authorized ? 'btn-ghost' : 'btn-primary'} btn-sm post-auth" data-id="${escapeHtml(p.id)}" data-next="${!p.authorized}">
            ${p.authorized ? 'Revoke Authorization' : 'Authorize & Approve Post'}
          </button>
        </div>
      </div>`
    )
    .join('');

  document.querySelectorAll('.post-auth').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      const next = btn.dataset.next === 'true';
      if (next && !window.confirm('Authorize this post for Sri Ji Emporium on Google Business Profile?')) return;
      const data = await api(`/api/posts/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ authorized: next }),
      });
      const target = state.posts.find((p) => p.id === id);
      if (target) Object.assign(target, data.post);
      state.summary = data.summary;
      renderContent();
      renderSummary();
      toast(next ? 'Post authorized!' : 'Authorization revoked');
    });
  });

  document.querySelectorAll('.post-status').forEach((sel) => {
    sel.addEventListener('change', async (e) => {
      try {
        const data = await api(`/api/posts/${encodeURIComponent(e.target.dataset.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: e.target.value }),
        });
        const target = state.posts.find((p) => p.id === e.target.dataset.id);
        if (target) target.status = data.post.status;
        state.summary = data.summary;
        renderSummary();
        toast('Post status updated');
      } catch (err) {
        toast(err.message);
        renderContent();
      }
    });
  });

  document.querySelectorAll('.post-copy').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigator.clipboard?.writeText(btn.dataset.caption);
      toast('Post caption copied!');
    });
  });

  document.querySelectorAll('.post-del').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const data = await api(`/api/posts/${encodeURIComponent(btn.dataset.id)}`, { method: 'DELETE' });
      state.posts = state.posts.filter((p) => p.id !== btn.dataset.id);
      state.summary = data.summary;
      renderContent();
      renderSummary();
      toast('Post removed');
    });
  });

  document.getElementById('products-list').innerHTML = state.products
    .map(
      (prod) => `
      <div class="list-item">
        <div>
          <strong>${escapeHtml(prod.name)}</strong>
          <div class="audit-desc">${escapeHtml(prod.category)} ${prod.priceRange ? '· ' + escapeHtml(prod.priceRange) : ''}</div>
          <div class="audit-desc">${escapeHtml(prod.description)}</div>
        </div>
        <div style="display:flex;gap:6px;align-items:center;flex-shrink:0">
          <button class="btn ${prod.addedToGmb ? 'btn-ghost' : 'btn-primary'} btn-sm prod-toggle" data-id="${escapeHtml(prod.id)}" data-next="${!prod.addedToGmb}">
            ${prod.addedToGmb ? 'On GMB ✓' : 'Mark Added'}
          </button>
          <button class="btn btn-ghost btn-sm prod-del" data-id="${escapeHtml(prod.id)}">✕</button>
        </div>
      </div>`
    )
    .join('');

  document.querySelectorAll('.prod-toggle').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const next = btn.dataset.next === 'true';
      const data = await api(`/api/products/${encodeURIComponent(btn.dataset.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ addedToGmb: next }),
      });
      const target = state.products.find((p) => p.id === btn.dataset.id);
      if (target) target.addedToGmb = data.product.addedToGmb;
      state.summary = data.summary;
      renderContent();
      renderSummary();
      toast(next ? 'Product marked live on GMB' : 'Moved back to queue');
    });
  });

  document.querySelectorAll('.prod-del').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const data = await api(`/api/products/${encodeURIComponent(btn.dataset.id)}`, { method: 'DELETE' });
      state.products = state.products.filter((p) => p.id !== btn.dataset.id);
      state.summary = data.summary;
      renderContent();
      renderSummary();
      toast('Product deleted');
    });
  });
}

async function init() {
  state = await api('/api/dashboard');
  renderSummary();
  renderOverview();
  renderSuggestions();
  renderProfile();
  renderAudit();
  renderReviews();
  renderContent();

  document.querySelectorAll('.nav-btn').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
  document.querySelectorAll('[data-jump]').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.jump)));

  document.getElementById('qp-description').addEventListener('input', (e) => {
    document.getElementById('qp-desc-count').textContent = `${e.target.value.length} / 750 chars`;
  });

  document.getElementById('apply-all-suggestions').addEventListener('click', async () => {
    const items = buildSuggestions().filter((i) => !i.done && typeof i.apply === 'function');
    if (!items.length) return toast('All quick fixes are already applied!');
    const draft = JSON.parse(JSON.stringify(state.profile));
    items.forEach((i) => i.apply(draft));
    await persistProfileDraft(draft, `Applied ${items.length} quick fix${items.length === 1 ? '' : 'es'}!`);
  });

  document.getElementById('quick-profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const wedClosed = document.getElementById('qp-wed-closed').checked;
    const hours = (state.profile.hours || []).map((h) =>
      h.day === 'Wednesday'
        ? { ...h, closed: wedClosed, open: wedClosed ? '' : h.open || '10:00', close: wedClosed ? '' : h.close || '20:30' }
        : h
    );
    const payload = {
      ...state.profile,
      name: document.getElementById('qp-name').value.trim(),
      primaryCategory: document.getElementById('qp-category').value.trim(),
      secondaryCategories: document.getElementById('qp-sec-categories').value.split(',').map((s) => s.trim()).filter(Boolean),
      phone: document.getElementById('qp-phone').value.trim(),
      whatsapp: document.getElementById('qp-whatsapp').value.trim(),
      address: {
        ...state.profile.address,
        street: document.getElementById('qp-street').value.trim(),
        pincode: document.getElementById('qp-pincode').value.trim(),
      },
      website: document.getElementById('qp-website').value.trim(),
      reviewLink: document.getElementById('qp-review-link').value.trim(),
      description: document.getElementById('qp-description').value.trim(),
      hours,
    };
    await persistProfileDraft(payload, 'Profile updated!');
  });

  document.querySelectorAll('[data-copy-field]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = state.profile;
      const field = btn.dataset.copyField;
      const map = {
        name: p.name,
        address: `${p.address.street}, ${p.address.city}, ${p.address.state} - ${p.address.pincode}`,
        phone: p.phone,
        hours: p.hours.map((h) => `${h.day}: ${h.closed ? 'Closed' : `${h.open}–${h.close}`}`).join('\n'),
        description: p.description,
      };
      navigator.clipboard?.writeText(map[field] || '');
      toast(`Copied ${field}!`);
    });
  });

  document.getElementById('prof-description').addEventListener('input', (e) => {
    document.getElementById('desc-count').textContent = `${e.target.value.length} / 750 chars`;
  });

  document.getElementById('profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const hours = Array.from(document.querySelectorAll('.hour-row')).map((row, idx) => ({
      day: state.profile.hours[idx].day,
      closed: row.querySelector('.hr-closed').checked,
      open: row.querySelector('.hr-closed').checked ? '' : row.querySelector('.hr-open').value,
      close: row.querySelector('.hr-closed').checked ? '' : row.querySelector('.hr-close').value,
    }));
    const payload = {
      name: document.getElementById('prof-name').value.trim(),
      primaryCategory: document.getElementById('prof-category').value.trim(),
      secondaryCategories: document.getElementById('prof-sec-categories').value.split(',').map((s) => s.trim()).filter(Boolean),
      phone: document.getElementById('prof-phone').value.trim(),
      whatsapp: document.getElementById('prof-whatsapp').value.trim(),
      address: {
        street: document.getElementById('prof-street').value.trim(),
        city: document.getElementById('prof-city').value.trim(),
        state: document.getElementById('prof-state').value.trim(),
        pincode: document.getElementById('prof-pincode').value.trim(),
        plusCode: document.getElementById('prof-pluscode').value.trim(),
      },
      reviewLink: document.getElementById('prof-review-link').value.trim(),
      website: document.getElementById('prof-website').value.trim(),
      youtube: document.getElementById('prof-youtube').value.trim(),
      description: document.getElementById('prof-description').value.trim(),
      hours,
    };
    const data = await api('/api/profile', { method: 'PUT', body: JSON.stringify(payload) });
    state.profile = data.profile;
    state.summary = data.summary;
    renderProfile();
    renderSuggestions();
    renderReviews();
    toast('Business profile saved!');
  });

  document.getElementById('quick-copy-nap').addEventListener('click', () => {
    const p = state.profile;
    const nap = `${p.name}\n${p.address.street}, ${p.address.city}, ${p.address.state} - ${p.address.pincode}\nPhone: ${p.phone}\nHours: Mon–Tue & Thu–Sun 10:00 AM – 8:30 PM | Wed: Closed`;
    navigator.clipboard?.writeText(nap);
    toast('Clean NAP copied to clipboard!');
  });

  document.getElementById('copy-desc-btn').addEventListener('click', () => {
    navigator.clipboard?.writeText(state.profile.description);
    toast('Description copied!');
  });

  document.getElementById('wa-customer').addEventListener('input', updateWhatsAppTemplate);
  document.getElementById('copy-wa-btn').addEventListener('click', () => {
    navigator.clipboard?.writeText(document.getElementById('wa-message').value);
    toast('WhatsApp message copied!');
  });

  document.getElementById('review-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = await api('/api/reviews', {
      method: 'POST',
      body: JSON.stringify({
        author: document.getElementById('rev-author').value,
        platform: document.getElementById('rev-platform').value,
        rating: Number(document.getElementById('rev-rating').value),
        date: document.getElementById('rev-date').value,
        comment: document.getElementById('rev-comment').value,
      }),
    });
    state.reviews.unshift(data.review);
    state.summary = data.summary;
    e.target.reset();
    renderReviews();
    renderSummary();
    toast('Review added!');
  });

  document.getElementById('post-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = await api('/api/posts', {
      method: 'POST',
      body: JSON.stringify({
        title: document.getElementById('post-title').value,
        type: document.getElementById('post-type').value,
        scheduledDate: document.getElementById('post-date').value,
        caption: document.getElementById('post-caption').value,
      }),
    });
    state.posts.unshift(data.post);
    state.summary = data.summary;
    e.target.reset();
    renderContent();
    renderSummary();
    toast('Post added to queue!');
  });

  document.getElementById('product-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = await api('/api/products', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('prod-name').value,
        category: document.getElementById('prod-category').value,
        priceRange: document.getElementById('prod-price').value,
        description: document.getElementById('prod-desc').value,
      }),
    });
    state.products.unshift(data.product);
    state.summary = data.summary;
    e.target.reset();
    renderContent();
    renderSummary();
    toast('Product added!');
  });
}

init().catch((err) => {
  console.error(err);
  toast('Failed to load dashboard: ' + err.message);
});
