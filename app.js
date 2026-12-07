/* ─── app.js ─── */
'use strict';

/*
 * Data model
 * ----------
 * config.json is the feed of Tubi Copilot and is read by every installed Tubi Copilot (UpdateChecker),
 * so its legacy shape stays as it is: { product, links, releases } plus an optional
 * "products": ["products/<id>.json", ...] list. Each listed file has the same shape
 * ({ product, links, releases }) and describes one more product, with its own releases, so a mistake in
 * one product's file can never break another product's update check.
 *
 * To add a product: create products/<id>.json, list it in config.json "products", and (optionally)
 * add <template id="preview-<id>"> to index.html for its mockup.
 */
(async () => {
  const DEFAULT_ICON = '🧩';

  /* ══════════════════════════════════════════
     1. Load config + the other products
     ══════════════════════════════════════════ */
  let cfg;
  try {
    const res = await fetch('config.json');
    if (!res.ok) throw new Error('Failed to load config');
    cfg = await res.json();
  } catch (e) {
    console.error('Config load error:', e);
    return;
  }

  const globalLinks = cfg.links || {};
  const catalog = [normalize(cfg.product, cfg.links, cfg.releases, 'tubi-copilot')];

  const extraFiles = Array.isArray(cfg.products) ? cfg.products : [];
  const loaded = await Promise.all(extraFiles.map(async file => {
    try {
      const res = await fetch(file);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      return normalize(data.product, data.links, data.releases, idFromFile(file));
    } catch (e) {
      console.warn('Skipping product file', file, e); // one broken file must not hide the other products
      return null;
    }
  }));
  loaded.filter(Boolean).forEach(p => catalog.push(p));

  let current = pickInitialProduct();

  /* ══════════════════════════════════════════
     2. Scroll-triggered fade-in (Intersection Observer)
     ══════════════════════════════════════════ */
  const io = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (e.isIntersecting) {
        e.target.classList.add('visible');
        io.unobserve(e.target);
      }
    });
  }, { threshold: 0.12 });
  const observeFades = root => (root || document).querySelectorAll('.fade-in').forEach(el => io.observe(el));

  /* ══════════════════════════════════════════
     3. Render
     ══════════════════════════════════════════ */
  renderProductCards();
  renderTabs();
  showProduct(current, { updateUrl: false });
  observeFades();

  function showProduct(id, opts) {
    const p = catalog.find(x => x.id === id) || catalog[0];
    current = p.id;

    // Product-scoped text
    setTextAll('[data-product-name]',    p.name);
    setTextAll('[data-product-icon]',    p.icon);
    setTextAll('[data-product-tagline]', p.tagline);
    setTextAll('[data-product-desc]',    p.description);

    // Tabs
    document.querySelectorAll('.product-tab').forEach(t => {
      const on = t.dataset.select === p.id;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
    });

    // Preview mockup (optional per product)
    const previewHost = document.getElementById('product-preview');
    if (previewHost) {
      previewHost.innerHTML = '';
      const tpl = document.getElementById('preview-' + p.id);
      if (tpl) previewHost.appendChild(tpl.content.cloneNode(true));
    }

    // Features
    const featureGrid = document.getElementById('features-grid');
    if (featureGrid) {
      featureGrid.innerHTML = (p.features || []).map(f => `
        <div class="feature-card fade-in">
          <span class="feature-icon">${esc(f.icon || '')}</span>
          <h3>${esc(f.title)}</h3>
          <p>${esc(f.description)}</p>
        </div>
      `).join('');
      observeFades(featureGrid);
    }

    // Links (setup guide is per product; contact falls back to the shared one)
    setLink('setup',   p.links.setupGuide);
    setLink('contact', p.links.contact || globalLinks.contact);
    const soon = document.getElementById('setup-soon');
    if (soon) soon.hidden = !!p.links.setupGuide;

    renderReleases(p);

    if (!opts || opts.updateUrl !== false) {
      const url = new URL(window.location.href);
      url.searchParams.set('product', p.id);
      history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
    document.title = `${p.name} — Tubi`;
  }

  function renderProductCards() {
    const grid = document.getElementById('products-grid');
    if (!grid) return;
    const cards = catalog.map(p => {
      const latest = latestRelease(p.releases);
      const meta = latest
        ? `<span class="pc-version">v${esc(latest.version)}</span>
           <span class="status-badge ${statusClass(latest.status)}">${statusLabel(latest.status)}</span>
           ${latest.eofDate ? `<span class="pc-eol">Valid until ${fmt(latest.eofDate)}</span>` : ''}`
        : `<span class="pc-eol">No release yet</span>`;
      return `
        <article class="product-card fade-in">
          <div class="pc-icon">${esc(p.icon)}</div>
          <h3>${esc(p.name)}</h3>
          <p class="pc-tagline">${esc(p.tagline)}</p>
          <div class="pc-meta">${meta}</div>
          <div class="pc-actions">
            <a href="#product" class="btn btn-secondary btn-sm" data-select="${esc(p.id)}">Details</a>
            <a href="#download" class="btn btn-primary btn-sm" data-select="${esc(p.id)}">⬇ Download</a>
          </div>
        </article>`;
    });
    cards.push(`
      <article class="product-card coming-soon fade-in">
        <div class="pc-icon">➕</div>
        <h3>More coming soon</h3>
        <p class="pc-tagline">New Tubi tools will appear here as they are released.</p>
      </article>`);
    grid.innerHTML = cards.join('');
    grid.querySelectorAll('[data-select]').forEach(a => {
      a.addEventListener('click', () => showProduct(a.dataset.select));
    });
  }

  function renderTabs() {
    const tabs = document.getElementById('product-tabs');
    if (!tabs) return;
    tabs.innerHTML = catalog.map(p => `
      <button type="button" class="product-tab" role="tab" data-select="${esc(p.id)}">
        <span>${esc(p.icon)}</span> ${esc(p.name)}
      </button>`).join('');
    tabs.querySelectorAll('[data-select]').forEach(b => {
      b.addEventListener('click', () => showProduct(b.dataset.select));
    });
  }

  function renderReleases(p) {
    const tbody = document.getElementById('releases-tbody');
    if (!tbody) return;
    const releases = p.releases;
    if (!releases || releases.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6">
        <div class="empty-state">
          <span>📦</span>No releases available yet. Check back soon!
        </div>
      </td></tr>`;
      return;
    }
    // Sort: newest first
    const sorted = [...releases].sort((a, b) => new Date(b.releaseDate) - new Date(a.releaseDate));

    tbody.innerHTML = sorted.map(r => {
      const eofCell = r.eofDate
        ? `<span style="color:var(--text-muted)">${fmt(r.eofDate)}</span>`
        : `<span style="color:var(--text-muted);font-style:italic">—</span>`;

      const noteLink = r.releaseNoteUrl
        ? `<a href="${esc(r.releaseNoteUrl)}" class="release-link" target="_blank" rel="noopener">
             View notes →
           </a>`
        : `<span style="color:var(--text-muted);font-style:italic">—</span>`;

      return `
        <tr>
          <td><span class="version-tag">🏷 v${esc(r.version)}</span></td>
          <td>${fmt(r.releaseDate)}</td>
          <td>${eofCell}</td>
          <td><span class="status-badge ${statusClass(r.status)}">${statusLabel(r.status)}</span></td>
          <td>${noteLink}</td>
          <td>${buildDownloadCell(r)}</td>
        </tr>`;
    }).join('');
  }

  /* ══════════════════════════════════════════
     4. Active nav link on scroll
     ══════════════════════════════════════════ */
  const sections  = document.querySelectorAll('section[id]');
  const navLinks  = document.querySelectorAll('.nav-links a[href^="#"]');

  const sio = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (e.isIntersecting) {
        navLinks.forEach(a => {
          a.style.color = a.getAttribute('href') === `#${e.target.id}`
            ? 'var(--text-primary)' : '';
        });
      }
    });
  }, { rootMargin: '-40% 0px -55% 0px' });

  sections.forEach(s => sio.observe(s));

  /* ══════════════════════════════════════════
     5. Smooth scroll for anchor nav
     ══════════════════════════════════════════ */
  document.querySelectorAll('a[href^="#"]').forEach(a => {
    a.addEventListener('click', e => {
      const selector = a.getAttribute('href');
      if (selector.length < 2) return; // a bare "#" (link without URL) is not a valid selector
      const target = document.querySelector(selector);
      if (target) {
        e.preventDefault();
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });

  /* ─── helpers ─── */
  function normalize(product, links, releases, fallbackId) {
    const p = product || {};
    return {
      id:          p.id || fallbackId,
      name:        p.name || fallbackId,
      icon:        p.icon || DEFAULT_ICON,
      tagline:     p.tagline || '',
      description: p.description || '',
      features:    Array.isArray(p.features) ? p.features : [],
      links:       links || {},
      releases:    Array.isArray(releases) ? releases : []
    };
  }

  function idFromFile(file) {
    return String(file).split('/').pop().replace(/\.json$/i, '');
  }

  function pickInitialProduct() {
    const wanted = new URLSearchParams(window.location.search).get('product');
    return catalog.some(p => p.id === wanted) ? wanted : catalog[0].id;
  }

  /** Highest version that is not End-of-Life, else the highest version overall. */
  function latestRelease(releases) {
    if (!releases || releases.length === 0) return null;
    const byVersion = (a, b) => compareVersions(b.version, a.version);
    const live = releases.filter(r => r.status !== 'eol').sort(byVersion);
    return live[0] || [...releases].sort(byVersion)[0];
  }

  function compareVersions(a, b) {
    const pa = String(a).split('.').map(n => parseInt(n, 10) || 0);
    const pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d !== 0) return d;
    }
    return 0;
  }

  function statusClass(s) { return s === 'active' ? 'status-active' : s === 'lts' ? 'status-lts' : 'status-eol'; }
  function statusLabel(s) { return s === 'active' ? 'Active' : s === 'lts' ? 'LTS' : 'End of Life'; }

  function buildDownloadCell(r) {
    if (r.status === 'eol') return `<span class="dl-btn disabled">⬇ N/A</span>`;

    if (Array.isArray(r.downloads) && r.downloads.length > 0) {
      return `<div class="dl-group">${r.downloads.map(d => `
        <a href="${esc(d.url)}" class="dl-btn dl-btn-sm" target="_blank" rel="noopener">
          ${d.icon ? esc(d.icon) + ' ' : '⬇ '}${esc(d.label)}
        </a>`).join('')}</div>`;
    }

    if (r.downloadUrl) {
      return `<a href="${esc(r.downloadUrl)}" class="dl-btn" target="_blank" rel="noopener">
           ⬇ Download
         </a>`;
    }
    // Released but the files are not uploaded yet.
    return `<span class="dl-btn disabled">⏳ Coming soon</span>`;
  }

  function setTextAll(selector, text) {
    document.querySelectorAll(selector).forEach(el => el.textContent = text || '');
  }
  /** Sets href on every [data-link=name]; hides them when there is no URL. */
  function setLink(name, url) {
    document.querySelectorAll(`[data-link="${name}"]`).forEach(el => {
      if (url) {
        el.setAttribute('href', url);
        el.hidden = false;
      } else {
        el.hidden = true;
      }
    });
  }
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function fmt(dateStr) {
    if (!dateStr) return '—';
    const d = new Date(dateStr + 'T00:00:00');
    return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  }
})();
