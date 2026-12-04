{
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const TIER_COL = [null, '#d64933', '#ef8a3c', '#f2c14e', '#9ccc5a', '#3f9b4f'];
  const byId = Object.fromEntries(LABELS.map((l) => [l.id, l]));
  const norm = (s) => String(s || '').toLowerCase().replace(/\b[a-z]{2}:/g, '').replace(/[-_]/g, ' ');

  const SAMPLES = [
    { name: 'Free range eggs', sp: 'eggs', labels: ['eggs-free-range', 'eggs-lion'] },
    { name: 'Outdoor bred bacon', sp: 'pork', labels: ['pork-outdoor-bred', 'pork-red-tractor'] },
    { name: 'Chicken breast fillets', sp: 'chicken', labels: ['chicken-red-tractor'] },
    { name: 'Corn-fed free range chicken', sp: 'chicken', labels: ['chicken-free-range', 'chicken-corn-fed'] },
    { name: 'Mature cheddar', sp: 'dairy', labels: [] },
    { name: 'Organic beef mince', sp: 'beef', labels: ['beef-organic'] },
  ];

  let state = { product: { name: SAMPLES[0].name, sample: true }, sp: 'eggs', labels: [...SAMPLES[0].labels] };

  // ---------- Matching
  function detectSpecies(hay) {
    for (const [k, s] of Object.entries(SPECIES)) if (s.match.test(hay)) return k;
    return null;
  }
  // Every product type the text mentions, e.g. a chicken and egg sandwich gives two.
  function allSpecies(hay) {
    return Object.entries(SPECIES).filter(([, s]) => s.match.test(hay)).map(([k]) => k)
      .filter((k, _, a) => !(k === 'dairy' && a.length > 1)); // "cream", "butter" are often minor ingredients
  }
  function matchLabels(sp, hay) {
    if (!sp) return [];
    return LABELS.filter((l) => l.sp === sp && l.match.test(hay)).map((l) => l.id);
  }

  // ---------- Reading the pack photos
  // Open Food Facts runs text recognition on every uploaded photo and publishes the result.
  // Volunteers often photograph a pack without typing in its labels, so we search that text too.
  const SP_WORDS = {
    eggs: 'eggs?|hens?', chicken: 'chickens?|poultry|turkeys?|birds?', pork: 'pork|pigs?|bacon|ham|gammon|sausages?|sows?',
    beef: 'beef|cattle|steaks?', lamb: 'lamb|sheep|mutton', dairy: 'milk|cows?|cheese|dairy|butter|herds?',
  };
  // Words that also turn up in ingredient lists ("organic sugar", "free range egg glaze") only count
  // when they sit next to the animal, e.g. "free range pork" or "eggs from caged hens".
  const GENERIC = /organic|free range|grass|corn|maize|barn|caged|colony|enriched/;
  const ocrRules = {};
  function ocrRule(l) {
    if (ocrRules[l.id]) return ocrRules[l.id];
    const alts = l.match.source.split('|');
    const gen = alts.filter((a) => GENERIC.test(a)), spec = alts.filter((a) => !GENERIC.test(a));
    if (/red tractor/.test(l.match.source)) spec.push('red trac', 'certified standards'); // the logo, as text recognition reads it
    const w = SP_WORDS[l.sp], parts = [];
    if (spec.length) parts.push(`\\b(?:${spec.join('|')})`);
    if (gen.length) {
      const g = gen.join('|');
      parts.push(`\\b(?:${g})\\W+(?:\\w+\\W+){0,2}?(?:${w})\\b`, `\\b(?:${w})\\W+(?:\\w+\\W+){0,2}?(?:${g})`);
    }
    return (ocrRules[l.id] = new RegExp(parts.join('|')));
  }
  function photoPath(code) {
    if (code.length <= 8) return code;
    return code.padStart(13, '0').replace(/^(\d{3})(\d{3})(\d{3})(\d+)$/, '$1/$2/$3/$4');
  }
  async function readPhotos(code, ids, sp) {
    const texts = await Promise.all(ids.slice(0, 6).map(async (i) => {
      try {
        const r = await fetch(`https://images.openfoodfacts.org/images/products/${photoPath(code)}/${i}.json`);
        if (!r.ok) return '';
        return (await r.json()).responses?.[0]?.fullTextAnnotation?.text || '';
      } catch { return ''; }
    }));
    if (state.product.code !== code || state.sp !== sp) return; // the user has moved on
    const text = texts.join(' \n ').toLowerCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ');
    const found = {};
    for (const l of LABELS) {
      if (l.sp !== sp || state.labels.includes(l.id)) continue;
      const m = ocrRule(l).exec(text);
      if (m) found[l.id] = text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).trim();
    }
    state.labels = [...state.labels, ...Object.keys(found)];
    state.photo = { read: texts.filter(Boolean).length, found };
    msg(Object.keys(found).length ? 'Found it. Labels read from the pack photo.' : 'Found it.');
    render(); syncManual(); remember();
  }

  // ---------- Lookup (Open Food Facts)
  async function lookup(raw) {
    const code = String(raw).replace(/\D/g, '');
    if (code.length < 8 || code.length > 14) return msg('A barcode is 8 to 14 digits.', true);
    msg('Looking up ' + code + '…');
    const fields = 'code,product_name,product_name_en,generic_name,brands,labels,labels_tags,categories_tags,origins,image_front_small_url,images';
    let data;
    try {
      const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=${fields}`);
      data = await r.json();
    } catch (e) {
      return msg('Couldn’t reach Open Food Facts. Check your connection and try again.', true);
    }
    if (!data || data.status !== 1 || !data.product) {
      state = { product: { name: 'Product not found', code, missing: true }, sp: null, labels: [] };
      msg('Not in Open Food Facts yet. Pick the product type and labels below.');
      render(); syncManual(); $('#manual').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const p = data.product;
    const hay = norm([p.labels_tags?.join(' '), p.labels, p.product_name, p.product_name_en, p.generic_name, p.categories_tags?.join(' ')].join(' '));
    const sp = detectSpecies(hay);
    state = {
      product: { name: p.product_name || p.product_name_en || p.generic_name || 'Unnamed product', brand: p.brands, img: p.image_front_small_url, origins: p.origins, code },
      sp, labels: matchLabels(sp, hay), mixed: allSpecies(hay),
    };
    const ids = Object.keys(p.images || {}).filter((k) => /^\d+$/.test(k)).sort((a, b) => b - a);
    if (sp && ids.length) state.photo = { reading: true };
    msg(!sp ? 'Found it, but couldn’t tell what kind of product it is. Pick one below.' : ids.length ? 'Found it. Reading the pack photos…' : 'Found it.');
    render(); syncManual(); remember();
    $('#result').scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (sp && ids.length) readPhotos(code, ids, sp);
  }

  function eggCode(raw) {
    const s = String(raw).toUpperCase().replace(/\s+/g, '');
    const m = s.match(/^([0-3])([A-Z]{2})([A-Z0-9]*)$/);
    if (!m) return msg('Egg codes look like 1UK12345: a digit, a country code, then the farm ID.', true);
    const [, d, cc, farm] = m;
    state = {
      product: { name: `Egg stamped ${s}`, egg: { cc, farm }, code: s },
      sp: 'eggs', labels: [EGG_CODES[d]],
    };
    msg('');
    render(); syncManual(); remember();
    $('#result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ---------- Result
  function render() {
    const { product: p, sp } = state;
    const labs = state.labels.map((id) => byId[id]).filter(Boolean);
    const ranked = labs.filter((l) => l.tier > 0).sort((a, b) => b.tier - a.tier);
    const info = labs.filter((l) => !l.tier);
    const base = sp ? BASELINE[sp] : null;
    const top = ranked[0] || base;
    const tier = top?.tier || 0;
    const mixed = (state.mixed || []).length > 1 ? state.mixed : null;

    let h = '';
    if (p.sample) h += '<p class="sample">Sample product, not a real scan</p>';
    const big = p.img && p.img.replace(/\.\d+\.jpg$/, '.400.jpg');
    h += `<div class="prod">${p.img ? `<a href="${esc(big)}" target="_blank" rel="noopener" title="See the pack photo"><img src="${esc(p.img)}" alt="Pack photo"></a>` : ''}<div><h2>${esc(p.name)}</h2><div class="meta">${[
      p.brand && esc(p.brand), p.code && !p.egg && `Barcode ${esc(p.code)}`,
      p.egg && (p.egg.cc === 'UK' ? `Laid in the UK · farm ID ${esc(p.egg.farm || 'not given')}` : `Laid in country code ${esc(p.egg.cc)} · farm ID ${esc(p.egg.farm || 'not given')}`),
      sp && `<span class="tag">${esc(SPECIES[sp].name)}</span>`,
    ].filter(Boolean).join(' · ')}</div></div></div>`;

    if (!sp) {
      h += `<p class="empty">${p.missing ? 'We don’t have this product yet.' : 'We couldn’t tell what kind of product this is.'} Choose the type and the labels on the pack below to see what they mean.</p>`;
      h += '<div class="actions"><a class="btn primary" href="#manual">Pick labels</a></div>';
      $('#result').innerHTML = h;
      return;
    }

    // Headline: what the label means in plain English, or what silence usually means.
    h += `<div class="verdict" style="--c:${TIER_COL[tier] || 'var(--line)'}">
      <div class="vt">${tier ? esc(top.plain || top.fact) : esc(base.silentTitle)}</div>
      ${tier ? '' : `<p class="vf">${esc(base.silent)}</p>`}
      <div class="score">
        <div class="meter" aria-hidden="true">${[1, 2, 3, 4, 5].map((i) => `<span class="${i <= tier ? 'on' : ''}"></span>`).join('')}</div>
        <div class="meter-l"><span>${tier ? `<b>${tier}/5</b> · ${esc(TIERS[tier].name)}` : 'Not scored: no welfare claim found'}</span><span>Legal minimum → highest</span></div>
      </div>
      ${tier ? `<p class="vf small">${esc(top.fact || '')}</p>` : (sp === 'eggs' ? '' : `<p class="srcs">Exceptions: ${sp === 'dairy' ? 'some supermarkets source higher welfare milk across a range without saying so on each pack, and imported cheese and dairy follow their own country’s rules.' : 'pies, sandwiches and ready meals rarely say how the meat was farmed; some supermarkets source higher welfare across a range without saying so on each pack; imported meat follows its own country’s rules.'}</p>`)}
    </div>`;
    if (mixed) {
      h += `<div class="lab warn"><h3>More than one animal product?</h3><p>This looks like it contains ${mixed.map((k) => esc(SPECIES[k].name.toLowerCase())).join(' and ')}. A label such as “free range” may apply to only one of them. We’ve treated it as ${esc(SPECIES[sp].name.toLowerCase())}: <a href="#manual">change the product type</a> if that’s wrong.</p></div>`;
    }
    if (!labs.length) {
      h += `<div class="lab ask"><h3>Can you see any of these on the pack?</h3>
        <p>${p.code && !p.egg && !p.sample ? 'Open Food Facts has no label information for this product' + (state.photo?.reading ? '. Reading the text on its pack photos…' : state.photo?.read ? `, and we couldn’t spot one in the text of its ${state.photo.read === 1 ? 'pack photo' : state.photo.read + ' pack photos'}. ` : '. ') : ''}${state.photo?.reading ? ' Meanwhile, tap' : 'Tap'} any that appear on the front or back${p.img ? `, or <a href="${esc(big)}" target="_blank" rel="noopener">check the pack photo</a>` : ''}:</p>
        <div class="chips">${LABELS.filter((l) => l.sp === sp).map((l) => `<button class="chip" type="button" data-l="${l.id}" aria-pressed="false">${esc(l.name)}</button>`).join('')}</div>
        ${p.code && !p.egg && !p.sample ? `<p class="srcs">Seen a label? <a href="https://world.openfoodfacts.org/cgi/product.pl?type=edit&amp;code=${esc(p.code)}" target="_blank" rel="noopener">Add it on Open Food Facts</a> so the next scan finds it.</p>` : ''}</div>`;
    }
    if (tier) h += `<div class="fig" role="img" aria-label="${esc(sceneAlt(top))}"><svg id="scene"></svg></div>`;

    const cards = ranked.length ? ranked : [base];
    for (const l of [...cards, ...info]) {
      const t = l.tier, seen = state.photo?.found?.[l.id];
      h += `<div class="lab"><h3>${esc(l.name)}${seen ? ' <span class="tag photo">Read from pack photo</span>' : ''}${l.code !== undefined ? ` <span class="tag">Egg code ${l.code}</span>` : ''}${t ? ` <span class="tag">${esc(TIERS[t].short)}</span>` : (t === 0 ? ' <span class="tag">Not a welfare label</span>' : '')}</h3>
        <div class="cols">
          <div class="yes"><h4>${l === base && !t ? 'Typical in the UK, and the law' : 'Guaranteed'}</h4><ul>${l.yes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
          ${l.no.length ? `<div class="no"><h4>Not guaranteed</h4><ul>${l.no.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        </div>
        ${seen ? `<p class="srcs">Text on the pack photo: “…${esc(seen)}…” <button type="button" class="linkbtn" data-l="${l.id}">Not on the pack? Remove</button></p>` : ''}
        ${l.src.length ? `<div class="srcs">Source: ${l.src.map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a>`).join(', ')}</div>` : ''}</div>`;
    }

    if (p.origins && !/united kingdom|\buk\b|england|scotland|wales|northern ireland|britain/i.test(p.origins)) {
      h += `<div class="lab"><h3>Imported?</h3><p>Origin listed as ${esc(p.origins)}. UK welfare law and UK schemes only cover imported animals if the label says so.</p></div>`;
    }
    if (p.egg && p.egg.cc !== 'UK') {
      h += `<div class="lab"><h3>Laid outside the UK</h3><p>The 0–3 digit means the same across the EU, but the hens were kept under that country’s rules.</p></div>`;
    }
    h += '<div class="actions"><a class="btn" href="#manual">Labels wrong? Edit them</a></div>';
    $('#result').innerHTML = h;
    sceneData = tier ? { top, sp } : null;
    drawScene();
  }

  function sceneAlt(top) {
    if (!top) return '';
    const a = SPECIES[state.sp].animal;
    if (!top.out) return `Drawing: ${a}s packed inside a shed, with no access to the field.`;
    return `Drawing: some ${a}s in a shed and about ${Math.round(top.out * 100)}% out in the field.`;
  }

  // ---------- Scene
  let sceneData = null;
  function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

  function animal(kind, x, y, s, flip) {
    const f = flip ? -1 : 1;
    let b = '';
    if (kind === 'hen') {
      b = `<ellipse cx="0" cy="${-s * .38}" rx="${s * .42}" ry="${s * .3}" fill="#b5652e"/>
        <path d="M${-s * .35} ${-s * .5} q${-s * .25} ${-s * .2} ${-s * .2} ${s * .12}z" fill="#8a4720"/>
        <circle cx="${s * .34}" cy="${-s * .7}" r="${s * .17}" fill="#c07438"/>
        <path d="M${s * .27} ${-s * .9} h${s * .14} l${-s * .03} ${s * .09}z" fill="#d23b2a"/>
        <path d="M${s * .5} ${-s * .72} l${s * .12} ${s * .04} l${-s * .12} ${s * .04}z" fill="#f2c14e"/>
        <path d="M${-s * .05} ${-s * .1} v${s * .1} M${s * .1} ${-s * .1} v${s * .1}" stroke="#e0a030" stroke-width="${Math.max(1, s * .05)}"/>`;
    } else if (kind === 'pig') {
      b = `<rect x="${-s * .25}" y="${-s * .2}" width="${s * .08}" height="${s * .2}" fill="#d98a82"/><rect x="${s * .2}" y="${-s * .2}" width="${s * .08}" height="${s * .2}" fill="#d98a82"/>
        <ellipse cx="0" cy="${-s * .4}" rx="${s * .5}" ry="${s * .27}" fill="#f2a9a0"/>
        <circle cx="${s * .45}" cy="${-s * .46}" r="${s * .2}" fill="#f2a9a0"/>
        <ellipse cx="${s * .63}" cy="${-s * .42}" rx="${s * .07}" ry="${s * .09}" fill="#e08d84"/>
        <path d="M${s * .36} ${-s * .64} l${s * .1} ${-s * .14} l${s * .06} ${s * .12}z" fill="#e08d84"/>`;
    } else if (kind === 'cow') {
      b = `<g fill="#2a2522"><rect x="${-s * .4}" y="${-s * .25}" width="${s * .09}" height="${s * .25}"/><rect x="${s * .28}" y="${-s * .25}" width="${s * .09}" height="${s * .25}"/></g>
        <rect x="${-s * .5}" y="${-s * .7}" width="${s * .95}" height="${s * .48}" rx="${s * .14}" fill="#f4f0e8"/>
        <path d="M${-s * .25} ${-s * .7} q${s * .25} ${s * .2} ${s * .1} ${s * .48} h${-s * .2} q${-s * .1} ${-s * .25} ${s * .1} ${-s * .48}z" fill="#2a2522"/>
        <rect x="${s * .38}" y="${-s * .82}" width="${s * .28}" height="${s * .32}" rx="${s * .09}" fill="#2a2522"/>
        <rect x="${s * .52}" y="${-s * .62}" width="${s * .16}" height="${s * .14}" rx="${s * .05}" fill="#e7b9ae"/>`;
    } else {
      b = `<g fill="#3a3330"><rect x="${-s * .3}" y="${-s * .22}" width="${s * .07}" height="${s * .22}"/><rect x="${s * .2}" y="${-s * .22}" width="${s * .07}" height="${s * .22}"/></g>
        <g fill="#efe8d8"><circle cx="${-s * .25}" cy="${-s * .45}" r="${s * .22}"/><circle cx="0" cy="${-s * .52}" r="${s * .25}"/><circle cx="${s * .22}" cy="${-s * .44}" r="${s * .22}"/><circle cx="${-s * .02}" cy="${-s * .33}" r="${s * .2}"/></g>
        <ellipse cx="${s * .46}" cy="${-s * .52}" rx="${s * .13}" ry="${s * .17}" fill="#3a3330"/>`;
    }
    return `<g class="a"><g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${f} 1)">${b}</g></g>`;
  }

  function drawScene() {
    const svg = $('#scene');
    if (!svg || !sceneData) return;
    const W = svg.clientWidth, H = svg.clientHeight;
    if (!W) return;
    const { top, sp } = sceneData;
    const kind = SPECIES[sp].animal;
    const out = top.out || 0, dens = top.dens || 3;
    const r = rng(7 + dens * 13 + Math.round(out * 100));
    const gy = H * 0.68;
    const sx = 14, sw = out > 0 ? W * 0.44 : W * 0.58, sh = H * 0.42, roof = H * 0.16;
    let g = `<rect x="0" y="${gy}" width="${W}" height="${H - gy}" fill="var(--grass)"/>`;
    // shed
    g += `<rect x="${sx}" y="${gy - sh}" width="${sw}" height="${sh}" fill="var(--shed)"/>`;
    g += `<path d="M${sx - 8} ${gy - sh} L${sx + sw / 2} ${gy - sh - roof} L${sx + sw + 8} ${gy - sh}z" fill="var(--shed-dark)"/>`;
    const ix = sx + 10, iw = sw - 20, iy = gy - sh + 10, ih = sh - 10;
    g += `<rect x="${ix}" y="${iy}" width="${iw}" height="${ih}" fill="#3b352d"/>`;
    g += `<rect x="${ix}" y="${gy - 6}" width="${iw}" height="6" fill="#c9a865"/>`;
    // animals inside
    const cols = [0, 3, 5, 7, 10, 13][dens], rows = [0, 1, 2, 2, 3, 3][dens];
    const cw = iw / cols, rh = ih / (rows + 0.3);
    const s = Math.min(cw * 1.25, rh * 1.25, 40);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const x = ix + cw * (i + 0.5) + (r() - .5) * cw * .3;
      const y = iy + rh * (j + 1) + 4;
      g += animal(kind, x, Math.min(y, gy - 2), s, r() > .5);
    }
    // field
    const fx = sx + sw + 18;
    if (out > 0) {
      const n = Math.max(1, Math.round(out * 9 * (kind === 'hen' ? 1.4 : 1)));
      const fs = Math.min(46, Math.max(22, H * .2));
      for (let k = 0; k < n; k++) {
        const x = fx + fs * .6 + r() * (W - fx - fs * 1.3);
        const y = gy + 10 + r() * (H - gy - 16);
        g += animal(kind, x, y, fs * (0.85 + (y - gy) / (H - gy) * .3), r() > .5);
      }
      g += `<rect x="${sx + sw}" y="${gy - 16}" width="8" height="16" fill="#3b352d"/>`; // pop-hole
    } else {
      // closed fence: no access
      for (let x = sx + sw + 10; x < W; x += 22) g += `<rect x="${x}" y="${gy - 18}" width="4" height="22" fill="#7a5a3a"/>`;
      g += `<rect x="${sx + sw + 10}" y="${gy - 14}" width="${W - sx - sw - 10}" height="3" fill="#7a5a3a"/><rect x="${sx + sw + 10}" y="${gy - 6}" width="${W - sx - sw - 10}" height="3" fill="#7a5a3a"/>`;
    }
    // trees in the distance
    for (let t = 0; t < 3; t++) {
      const tx = fx + (W - fx) * (0.2 + t * 0.32), ty = gy;
      if (tx > W - 10) continue;
      g = `<g opacity=".55"><rect x="${tx - 3}" y="${ty - 30}" width="6" height="30" fill="#5c4630"/><circle cx="${tx}" cy="${ty - 40}" r="18" fill="var(--green-2)"/></g>` + g;
    }
    svg.innerHTML = g;
  }
  const sceneObs = new ResizeObserver(() => drawScene());
  sceneObs.observe($('#result'));

  // ---------- Manual picker
  function syncManual() {
    $('#species').innerHTML = Object.entries(SPECIES).map(([k, s]) =>
      `<button class="chip" type="button" data-sp="${k}" aria-pressed="${k === state.sp}">${esc(s.name)}</button>`).join('');
    $('#labels').innerHTML = state.sp
      ? LABELS.filter((l) => l.sp === state.sp).map((l) =>
        `<button class="chip" type="button" data-l="${l.id}" aria-pressed="${state.labels.includes(l.id)}">${esc(l.name)}</button>`).join('')
      : '<span class="empty">Choose a product type first.</span>';
  }
  $('#species').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sp]'); if (!b) return;
    if (state.sp !== b.dataset.sp) { state.sp = b.dataset.sp; state.labels = []; state.mixed = null; state.photo = null; }
    syncManual(); render(); remember();
  });
  const toggleLabel = (e) => {
    const b = e.target.closest('[data-l]'); if (!b) return;
    const id = b.dataset.l;
    state.labels = state.labels.includes(id) ? state.labels.filter((x) => x !== id) : [...state.labels, id];
    syncManual(); render(); remember();
  };
  $('#labels').addEventListener('click', toggleLabel);
  $('#result').addEventListener('click', toggleLabel);

  // ---------- Samples, history
  $('#samples').innerHTML = SAMPLES.map((s, i) => `<button class="chip" type="button" data-i="${i}">${esc(s.name)}</button>`).join('');
  $('#samples').addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]'); if (!b) return;
    const s = SAMPLES[+b.dataset.i];
    state = { product: { name: s.name, sample: true }, sp: s.sp, labels: [...s.labels] };
    msg(''); render(); syncManual();
    $('#result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  const HKEY = 'welfare-scan-history';
  function loadHist() { try { return JSON.parse(localStorage.getItem(HKEY)) || []; } catch { return []; } }
  function remember() {
    if (state.product.sample || !state.product.code) return;
    const item = { ...state, product: { ...state.product, missing: false } };
    if (state.product.missing && !state.sp) return;
    const h = [item, ...loadHist().filter((x) => x.product.code !== state.product.code)].slice(0, 6);
    try { localStorage.setItem(HKEY, JSON.stringify(h)); } catch {}
    showHist();
  }
  function tierOf(s) {
    const t = (s.labels || []).map((id) => byId[id]?.tier || 0);
    return Math.max(0, ...t) || (s.sp && BASELINE[s.sp]?.tier) || 0;
  }
  function showHist() {
    const h = loadHist();
    $('#history-wrap').hidden = !h.length;
    $('#history').innerHTML = h.map((s, i) => `<li><button type="button" data-h="${i}"><span>${esc(s.product.name)}</span><span>${tierOf(s) ? esc(TIERS[tierOf(s)].short) : ''}</span></button></li>`).join('');
  }
  $('#history').addEventListener('click', (e) => {
    const b = e.target.closest('[data-h]'); if (!b) return;
    state = loadHist()[+b.dataset.h]; render(); syncManual();
    $('#result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // ---------- Guide
  $('#guide').innerHTML = Object.entries(SPECIES).map(([k, s]) => {
    const rows = [BASELINE[k], ...LABELS.filter((l) => l.sp === k && l.tier > 0)].filter((l) => l.tier).sort((a, b) => b.tier - a.tier);
    return `<div class="gcard"><h3>${esc(s.name)}</h3><ol>${rows.map((l) =>
      `<li><span class="dot" style="background:${TIER_COL[l.tier]}">${l.tier}</span><span>${esc(l.name)}</span></li>`).join('')}</ol></div>`;
  }).join('');

  // ---------- Scanner
  let qr = null, running = false;
  function msg(t, err) { const m = $('#scan-msg'); m.textContent = t; m.classList.toggle('err', !!err); }
  const formats = () => [Html5QrcodeSupportedFormats.EAN_13, Html5QrcodeSupportedFormats.EAN_8, Html5QrcodeSupportedFormats.UPC_A, Html5QrcodeSupportedFormats.UPC_E];

  async function stopCam() {
    if (qr && running) { try { await qr.stop(); } catch {} }
    running = false;
    $('#cam').textContent = 'Start camera';
    $('#reader').innerHTML = '<p class="reader-idle">Camera is off</p>';
  }
  $('#cam').addEventListener('click', async () => {
    if (running) return stopCam();
    if (typeof Html5Qrcode === 'undefined') return msg('The scanner didn’t load. Check your connection, or type the barcode.', true);
    if (!window.isSecureContext) return msg('The camera only works over https. Type the barcode instead.', true);
    $('#reader').innerHTML = '';
    qr = qr || new Html5Qrcode('reader', { formatsToSupport: formats(), verbose: false });
    try {
      await qr.start({ facingMode: 'environment' }, { fps: 10, qrbox: (w, h) => ({ width: Math.floor(w * 0.85), height: Math.floor(h * 0.45) }) },
        (text) => { if (/^\d{8,14}$/.test(text)) { stopCam(); $('#code').value = text; lookup(text); } }, () => {});
      running = true; $('#cam').textContent = 'Stop camera'; msg('Point the camera at the barcode.');
    } catch (e) {
      await stopCam();
      msg(/NotAllowed|Permission/i.test(String(e)) ? 'Camera permission was refused. Allow it in your browser settings, or type the barcode.' : 'Couldn’t start a camera on this device. Try "Use a photo" or type the barcode.', true);
    }
  });

  const fileHost = Object.assign(document.createElement('div'), { id: 'filescan' });
  fileHost.style.cssText = 'position:absolute;left:-9999px;top:0;width:600px';
  document.body.append(fileHost);
  $('#photo').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (typeof Html5Qrcode === 'undefined') return msg('The scanner didn’t load. Type the barcode instead.', true);
    await stopCam();
    msg('Reading the photo…');
    try {
      const reader = new Html5Qrcode('filescan', { formatsToSupport: formats(), verbose: false });
      const text = await reader.scanFile(f, false);
      $('#code').value = text; lookup(text);
    } catch { msg('Couldn’t find a barcode in that photo. Try a closer, sharper shot.', true); }
    e.target.value = '';
  });

  $('#code-form').addEventListener('submit', (e) => { e.preventDefault(); lookup($('#code').value); });
  $('#egg-form').addEventListener('submit', (e) => { e.preventDefault(); eggCode($('#egg').value); });

  render(); syncManual(); showHist();
}
