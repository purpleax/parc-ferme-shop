import crypto from 'node:crypto';
import { config } from './config.js';
import { hashPasswordSync, verifyPasswordSync } from './password.js';
import type { Db } from './db.js';

export const DEMO_ACCOUNTS = {
  admin: { email: 'admin@parcferme.dev', password: 'Admin123!', name: 'Margot Hale' },
  customer: { email: 'ava@demo.dev', password: 'Customer123!', name: 'Ava Chen' },
};

// The seeded admin is privileged, so it must never be provisioned with the
// repo-known demo password in production. In order:
//   1. ADMIN_PASSWORD, when set.
//   2. Outside production: the stable demo password (keeps local runs and
//      tests working).
//   3. In production, on a demo reset: the password the admin already has.
//      Generating a new one here used to change the password of whoever
//      pressed "Reset demo data", with the replacement only in the server log.
//   4. In production, first seed: a random password, printed once to the log.
export interface AdminPasswordOptions {
  env: string;
  provided?: string; // ADMIN_PASSWORD
  existingHash?: string; // the admin's hash before a reseed, if there was one
}

export function adminPasswordHash(opts: AdminPasswordOptions): string {
  if (opts.provided) return hashPasswordSync(opts.provided);
  if (opts.env !== 'production') return hashPasswordSync(DEMO_ACCOUNTS.admin.password);
  // A database first seeded outside production still holds the demo password;
  // that one is never carried forward.
  if (opts.existingHash && !verifyPasswordSync(DEMO_ACCOUNTS.admin.password, opts.existingHash)) {
    return opts.existingHash;
  }
  const generated = crypto.randomBytes(18).toString('base64url');
  console.log(
    `\x1b[33m[seed]\x1b[0m Generated admin password for ${DEMO_ACCOUNTS.admin.email}: ${generated}\n` +
      '       Save it now — it is not shown again. Set ADMIN_PASSWORD to choose your own.'
  );
  return hashPasswordSync(generated);
}

const categories = [
  { slug: 'helmets', name: 'Helmets', description: 'Signed lids and replica shells from the sport’s defining eras.', seed: 'cat-helmets' },
  { slug: 'race-worn', name: 'Race-Worn', description: 'Suits, gloves and boots that crossed the line first.', seed: 'cat-race-worn' },
  { slug: 'models', name: 'Scale Models', description: 'Museum-grade replicas from 1:43 to 1:8.', seed: 'cat-models' },
  { slug: 'parts', name: 'Car Parts', description: 'Wings, wheels and steering — genuine components off the car.', seed: 'cat-parts' },
  { slug: 'prints', name: 'Prints & Art', description: 'Fine-art photography and archive posters of the great circuits.', seed: 'cat-prints' },
  { slug: 'collectibles', name: 'Collectibles', description: 'Pit boards, podium champagne and paddock ephemera.', seed: 'cat-collectibles' },
];

// Catalogue products seed at the maximum stock the admin product schema allows
// (see routes/admin.ts), so a demo never runs a line item out of stock. The two
// limited drops keep their small, deliberate quantities — scarcity is the point
// of that demo.
export const MAX_STOCK = 100_000;

type SeedProduct = {
  sku: string; name: string; cat: string; price: number; compareAt?: number;
  stock: number; rating: number; ratingCount: number; badge?: string; featured?: boolean;
  description: string;
};

const products: SeedProduct[] = [
  // Helmets
  { sku: 'PF-HE-001', name: '1992 Monza Podium Replica Helmet', cat: 'helmets', price: 28900, stock: MAX_STOCK, rating: 4.9, ratingCount: 87, badge: 'Signed', featured: true,
    description: 'A full-size replica of the helmet worn to victory at Monza in 1992, hand-signed across the visor strip. Painted by the original design house, finished with period-correct sponsor decals and supplied with a numbered certificate of authenticity.' },
  { sku: 'PF-HE-002', name: 'Carbon Track-Spec Helmet Shell', cat: 'helmets', price: 64900, stock: MAX_STOCK, rating: 4.8, ratingCount: 31, badge: 'Limited',
    description: 'An unpainted FIA-spec carbon shell from a current-generation helmet manufacturer — the same monocoque construction that sits on the grid today. Display-mounted on a machined aluminium plinth.' },
  { sku: 'PF-HE-003', name: '1988 Season Tribute Mini Helmet 1:2', cat: 'helmets', price: 18900, stock: MAX_STOCK, rating: 4.7, ratingCount: 164,
    description: 'A half-scale tribute to the most dominant season in the sport’s history. Sixteen races, fifteen wins — and one unmistakable paint scheme, faithfully reproduced with a clear-coat lacquer finish.' },
  { sku: 'PF-HE-004', name: 'Visor Tear-Off Set — Monaco', cat: 'helmets', price: 8900, compareAt: 11900, stock: MAX_STOCK, rating: 4.5, ratingCount: 92, badge: 'Sale',
    description: 'Three genuine visor tear-offs peeled in anger through the streets of Monte Carlo, framed against a circuit map with turn-by-turn annotations. The cheapest way to own something that has actually lapped Monaco.' },
  // Race-worn
  { sku: 'PF-RW-001', name: 'Race-Worn Nomex Gloves — Silverstone 1997', cat: 'race-worn', price: 119000, stock: MAX_STOCK, rating: 5.0, ratingCount: 12, badge: 'Race-worn', featured: true,
    description: 'A matched pair of Nomex gloves worn through a full British Grand Prix distance in 1997, complete with visible wheel-wear across both palms. Photo-matched to broadcast footage and accompanied by team provenance papers.' },
  { sku: 'PF-RW-002', name: 'Pit Crew Fireproof Suit — Northline Racing', cat: 'race-worn', price: 74900, stock: MAX_STOCK, rating: 4.8, ratingCount: 26,
    description: 'A complete fireproof pit suit from the Northline Racing crew, used across a full season of sub-three-second stops. Scuffs, fuel staining and all — this one worked for a living.' },
  { sku: 'PF-RW-003', name: 'Race Suit Replica — Scuderia Veloce 2024', cat: 'race-worn', price: 32900, stock: MAX_STOCK, rating: 4.6, ratingCount: 118,
    description: 'An official replica of the Scuderia Veloce 2024 race suit in triple-layer construction with embroidered sponsor patches. Cut to the same pattern as the drivers’ own, minus the champagne stains.' },
  { sku: 'PF-RW-004', name: 'Driver Boots — Practice Session Worn', cat: 'race-worn', price: 45900, stock: MAX_STOCK, rating: 4.7, ratingCount: 19, badge: 'Race-worn',
    description: 'Lightweight race boots worn through free practice at a 2023 European round, with heel wear from the footwell and a signed lace tag. Sized 42, displayed better than driven.' },
  // Scale models
  { sku: 'PF-SM-001', name: '1:8 Scale Championship Car — 2021 Season', cat: 'models', price: 189000, stock: MAX_STOCK, rating: 5.0, ratingCount: 22, badge: 'Limited', featured: true,
    description: 'Over 1,000 individually engineered parts, a ten-month build time and a paint match taken from the team’s own spec sheets. This 1:8 masterpiece of the 2021 title winner is the closest thing to the car without a garage.' },
  { sku: 'PF-SM-002', name: '1:18 Classic V12 — Spa Winner 1995', cat: 'models', price: 24900, stock: MAX_STOCK, rating: 4.8, ratingCount: 203,
    description: 'The last of the great V12 winners, captured in 1:18 with opening bodywork, detailed pushrod suspension and rain-spec Goodyears — exactly as it crossed the line at a soaking Spa-Francorchamps.' },
  { sku: 'PF-SM-003', name: '1:43 Grid Set — Full 2026 Season', cat: 'models', price: 99900, stock: MAX_STOCK, rating: 4.7, ratingCount: 41, badge: 'New',
    description: 'All eleven teams, both cars, one walnut display case. The complete 2026 grid in 1:43 resin with photo-etched details, delivered with a numbered plaque and team-by-team specification booklet.' },
  { sku: 'PF-SM-004', name: 'Wind Tunnel Model — Front Wing Section', cat: 'models', price: 459000, stock: MAX_STOCK, rating: 5.0, ratingCount: 6, badge: 'Limited',
    description: 'A genuine 60%-scale wind tunnel front wing section, rapid-prototyped and pressure-tapped by a midfield team during 2019 development. One of one — when it’s gone, it’s gone.' },
  // Car parts
  { sku: 'PF-PT-001', name: 'Carbon Front Wing Endplate — 2019 Spec', cat: 'parts', price: 159000, stock: MAX_STOCK, rating: 4.9, ratingCount: 17, badge: 'Race-worn', featured: true,
    description: 'A full carbon front wing endplate that started a Grand Prix in 2019, retired after contact at turn one and retrieved by the team. Stone-chipped, rubber-marked and absolutely genuine, with a team letter of provenance.' },
  { sku: 'PF-PT-002', name: 'F1 Steering Wheel Replica — Fully Wired', cat: 'parts', price: 84900, stock: MAX_STOCK, rating: 4.8, ratingCount: 54,
    description: 'A full-size, fully wired replica of a current-spec steering wheel: working rotaries, paddle clutch, OLED display loop and a carbon plate. USB out, so it doubles as the world’s most overqualified sim wheel.' },
  { sku: 'PF-PT-003', name: 'Magnesium Wheel Rim — Race Used', cat: 'parts', price: 69900, stock: MAX_STOCK, rating: 4.7, ratingCount: 28, badge: 'Race-worn',
    description: 'A forged magnesium rear rim that completed two Grand Prix race distances, complete with brake-dust patina and tyre-bead witness marks. Supplied with a tempered glass top for coffee-table duty.' },
  { sku: 'PF-PT-004', name: 'Carbon Brake Disc & Caliper Display', cat: 'parts', price: 54900, stock: MAX_STOCK, rating: 4.6, ratingCount: 36,
    description: 'A carbon-carbon brake disc and six-piston caliper assembly, sectioned to show the internal vane structure that survives 1,000°C. Mounted on a rotating display base with an engraved data plate.' },
  // Prints & art
  { sku: 'PF-PR-001', name: 'Monaco Hairpin — Fine Art Print', cat: 'prints', price: 12900, stock: MAX_STOCK, rating: 4.8, ratingCount: 141, featured: true,
    description: 'Shot from the Fairmont balcony on a medium-format back, this print captures the slowest corner in motorsport at its most theatrical. Giclée on 308gsm cotton rag, embossed and numbered, edition of 250.' },
  { sku: 'PF-PR-002', name: 'Spa Eau Rouge Panorama — Lithograph', cat: 'prints', price: 29900, stock: MAX_STOCK, rating: 4.9, ratingCount: 64, badge: 'Limited',
    description: 'A metre-wide panoramic lithograph of Eau Rouge–Raidillon taken in changing weather, the most photographed hundred metres of tarmac in racing. Edition of 100, each signed by the photographer.' },
  { sku: 'PF-PR-003', name: '1976 Season Poster — Restored Archive', cat: 'prints', price: 8900, stock: MAX_STOCK, rating: 4.5, ratingCount: 187,
    description: 'A digitally restored reproduction of the iconic 1976 season poster, the year the championship went to the final race in the rain at Fuji. Offset-printed on heavyweight matte stock.' },
  { sku: 'PF-PR-004', name: 'Night Race Photography — Marina Bay', cat: 'prints', price: 14900, stock: MAX_STOCK, rating: 4.7, ratingCount: 73, badge: 'New',
    description: 'Long-exposure photography from the Singapore night race: 1,600 lighting rigs, one car, and a ribbon of light through the city. Printed on metallic pearl paper that makes the floodlights glow.' },
  // Collectibles
  { sku: 'PF-CO-001', name: 'Podium Champagne — Signed Magnum', cat: 'collectibles', price: 89900, stock: MAX_STOCK, rating: 4.9, ratingCount: 15, badge: 'Signed',
    description: 'An empty podium magnum from a 2022 race weekend, sprayed on the rostrum and signed by all three finishers before it left the room. Display case, podium photo and authentication included.' },
  { sku: 'PF-CO-002', name: 'Pit Board — Final Lap Display', cat: 'collectibles', price: 49900, stock: MAX_STOCK, rating: 4.8, ratingCount: 23,
    description: 'A genuine carbon pit board hung over the wall on the final lap of a 2021 victory, still loaded with its last message: P1 — BOX THIS LAP IN. The most analogue piece of technology in modern F1.' },
  { sku: 'PF-CO-003', name: 'Team Cap — 2026 Limited Edition', cat: 'collectibles', price: 4500, stock: MAX_STOCK, rating: 4.4, ratingCount: 312, badge: 'New',
    description: 'The 2026 season team cap in a numbered limited run, with flat embroidery, a carbon-weave brim underside and the launch-livery colourway that sold out trackside in a weekend.' },
  { sku: 'PF-CO-004', name: 'Paddock Pass Collection 1984–1999', cat: 'collectibles', price: 39900, stock: MAX_STOCK, rating: 4.9, ratingCount: 31, featured: true,
    description: 'Sixteen seasons of laminated paddock passes from a working press photographer, framed chronologically — a pocket history of the sport’s golden era, from turbo monsters to grooved tyres.' },
];

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

export function seedDatabase(db: Db) {
  // Seeded accounts come back with the same id and email, so their sign-in
  // tokens would match again. Carry each one's token_version across the wipe:
  // the admin who pressed "Reset demo data" stays signed in, and a session
  // that a password reset signed out stays signed out. Every other account is
  // deleted, and its tokens die with it (see signToken in middleware.ts).
  const tokenVersions = new Map<string, number>();
  for (const row of db.prepare('SELECT email, token_version FROM users').all() as { email: string; token_version: number }[]) {
    tokenVersions.set(row.email, row.token_version);
  }
  const versionOf = (email: string) => tokenVersions.get(email) ?? 0;
  const existingAdmin = db
    .prepare("SELECT password_hash FROM users WHERE email = ? AND role = 'admin'")
    .get(DEMO_ACCOUNTS.admin.email) as { password_hash: string } | undefined;
  const adminHash = adminPasswordHash({
    env: config.env,
    provided: process.env.ADMIN_PASSWORD || undefined,
    existingHash: existingAdmin?.password_hash,
  });

  const wipe = db.transaction(() => {
    db.exec(`
      DELETE FROM payments; DELETE FROM order_items; DELETE FROM orders;
      DELETE FROM cart_items; DELETE FROM carts;
      DELETE FROM products; DELETE FROM categories;
      DELETE FROM users; DELETE FROM newsletter_subscribers;
      DELETE FROM gift_cards; DELETE FROM promo_codes; DELETE FROM reviews;
      DELETE FROM contact_messages; DELETE FROM posts;
    `);
    try {
      db.exec('DELETE FROM sqlite_sequence');
    } catch {
      // sqlite_sequence doesn't exist until the first AUTOINCREMENT insert
    }
  });
  wipe();

  const insertCategory = db.prepare(
    'INSERT INTO categories (slug, name, description, image_seed) VALUES (?, ?, ?, ?)'
  );
  const categoryIds = new Map<string, number>();
  for (const c of categories) {
    const result = insertCategory.run(c.slug, c.name, c.description, c.seed);
    categoryIds.set(c.slug, Number(result.lastInsertRowid));
  }

  const insertProduct = db.prepare(`
    INSERT INTO products (sku, slug, name, description, price_cents, compare_at_cents,
      category_id, stock, rating, rating_count, badge, image_seed, featured, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', ?))
  `);
  products.forEach((p, i) => {
    const slug = slugify(p.name);
    insertProduct.run(
      p.sku, slug, p.name, p.description, p.price, p.compareAt ?? null,
      categoryIds.get(p.cat), p.stock, p.rating, p.ratingCount,
      p.badge ?? null, slug, p.featured ? 1 : 0, `-${products.length - i} days`
    );
  });

  const hash = (pw: string) => hashPasswordSync(pw);
  const insertUser = db.prepare(
    "INSERT INTO users (email, password_hash, name, role, created_at, token_version) VALUES (?, ?, ?, ?, datetime('now', ?), ?)"
  );
  insertUser.run(DEMO_ACCOUNTS.admin.email, adminHash, DEMO_ACCOUNTS.admin.name, 'admin', '-90 days', versionOf(DEMO_ACCOUNTS.admin.email));
  const avaId = Number(
    insertUser.run(DEMO_ACCOUNTS.customer.email, hash(DEMO_ACCOUNTS.customer.password), DEMO_ACCOUNTS.customer.name, 'customer', '-45 days', versionOf(DEMO_ACCOUNTS.customer.email)).lastInsertRowid
  );
  const extraCustomers = [
    ['noah@demo.dev', 'Noah Okafor', '-38 days'],
    ['imani@demo.dev', 'Imani Walker', '-21 days'],
    ['lucas@demo.dev', 'Lucas Romero', '-9 days'],
  ] as const;
  const extraIds = extraCustomers.map(([email, name, ago]) =>
    Number(insertUser.run(email, hash('Customer123!'), name, 'customer', ago, versionOf(email)).lastInsertRowid)
  );

  // Seed historical orders so order history / admin views aren't empty.
  const insertOrder = db.prepare(`
    INSERT INTO orders (id, user_id, status, subtotal_cents, shipping_cents, tax_cents, total_cents,
      ship_name, ship_line1, ship_city, ship_postal, ship_country, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', ?))
  `);
  const insertOrderItem = db.prepare(
    'INSERT INTO order_items (order_id, product_id, name, image_seed, price_cents, qty) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const insertPayment = db.prepare(`
    INSERT INTO payments (id, order_id, status, amount_cents, card_brand, card_last4, created_at)
    VALUES (?, ?, 'succeeded', ?, 'visa', '4242', datetime('now', ?))
  `);
  const productRows = db.prepare('SELECT id, name, slug, price_cents FROM products').all() as
    { id: number; name: string; slug: string; price_cents: number }[];
  const byIndex = (i: number) => productRows[i];

  const demoOrders: { id: string; userId: number; items: [number, number][]; status: string; ago: string; name: string }[] = [
    { id: 'PF-1A7F2K', userId: avaId, items: [[0, 1], [18, 2]], status: 'delivered', ago: '-30 days', name: DEMO_ACCOUNTS.customer.name },
    { id: 'PF-3C9D4M', userId: avaId, items: [[9, 1]], status: 'shipped', ago: '-6 days', name: DEMO_ACCOUNTS.customer.name },
    { id: 'PF-5E2G8P', userId: extraIds[0], items: [[16, 1], [22, 2]], status: 'delivered', ago: '-19 days', name: extraCustomers[0][1] },
    { id: 'PF-7H4J1R', userId: extraIds[1], items: [[13, 1]], status: 'paid', ago: '-2 days', name: extraCustomers[1][1] },
    { id: 'PF-9K6L3T', userId: extraIds[2], items: [[23, 1], [19, 1]], status: 'paid', ago: '-1 days', name: extraCustomers[2][1] },
  ];

  const seedOrders = db.transaction(() => {
    for (const o of demoOrders) {
      const subtotal = o.items.reduce((sum, [idx, qty]) => sum + byIndex(idx).price_cents * qty, 0);
      const shipping = subtotal >= 25000 ? 0 : 800;
      const tax = Math.round(subtotal * 0.08);
      const total = subtotal + shipping + tax;
      insertOrder.run(o.id, o.userId, o.status, subtotal, shipping, tax, total,
        o.name, '14 Foundry Lane', 'Portland', '97209', 'United States', o.ago);
      for (const [idx, qty] of o.items) {
        const p = byIndex(idx);
        insertOrderItem.run(o.id, p.id, p.name, p.slug, p.price_cents, qty);
      }
      insertPayment.run(`pay_${o.id.toLowerCase().replace('-', '')}`, o.id, total, o.ago);
    }
  });
  seedOrders();

  // Limited drops — their own section (GET /api/drops), kept out of the general
  // catalogue. One live now (for the bot-flood demo), one upcoming (countdown).
  const insertDrop = db.prepare(`
    INSERT INTO products (sku, slug, name, description, price_cents, category_id, stock,
      badge, image_seed, featured, drop_at, drop_per_customer, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'Drop', ?, 0, datetime('now', ?), ?, datetime('now'))
  `);
  // imageSeed reuses an existing product photo (server/public/products/<seed>.jpg)
  // so drops show a real image instead of the generated SVG placeholder — the drop
  // slugs have no photo of their own.
  const drops: { sku: string; name: string; cat: string; price: number; stock: number; dropOffset: string; perCustomer: number; imageSeed: string; description: string }[] = [
    { sku: 'PF-DR-001', name: 'Senna Legacy Signed Tribute Helmet — Drop', cat: 'helmets', price: 45000, stock: 8, dropOffset: '-30 minutes', perCustomer: 1,
      imageSeed: 'senna-legacy-signed-tribute-helmet-drop',
      description: 'A numbered tribute helmet hand-signed under authentication, released in a single limited drop of eight. One per customer — no exceptions, no restocks.' },
    { sku: 'PF-DR-002', name: 'Midnight Grid 2026 Launch Cap — Drop', cat: 'collectibles', price: 6500, stock: 25, dropOffset: '+2 days', perCustomer: 2,
      imageSeed: 'midnight-grid-2026-launch-cap-drop',
      description: 'The launch-livery cap in a blacked-out midnight colourway, released only at the drop. Twenty-five pieces, two per customer, gone the moment the clock hits zero.' },
  ];
  for (const d of drops) {
    const slug = slugify(d.name);
    insertDrop.run(d.sku, slug, d.name, d.description, d.price, categoryIds.get(d.cat), d.stock, d.imageSeed, d.dropOffset, d.perCustomer);
  }

  // Gift cards — documented test codes with distinct outcomes, mirroring the
  // test credit cards. The last four digits encode the dollar balance. Everything
  // else in the PF-GIFT-XXXX-XXXX space is unknown, so a brute-force check mostly
  // 404s (the carding signal); these are the known hits.
  const insertGiftCard = db.prepare(
    'INSERT INTO gift_cards (code, balance_cents, active) VALUES (?, ?, ?)'
  );
  const giftCards: [string, number, number][] = [
    ['PF-GIFT-FULL-0250', 25000, 1], // valid, $250.00
    ['PF-GIFT-GOLD-0100', 10000, 1], // valid, $100.00
    ['PF-GIFT-MINI-0025', 2500, 1],  // valid, $25.00
    ['PF-GIFT-ZERO-0000', 0, 1],     // valid but out of credit ($0.00)
    ['PF-GIFT-VOID-0000', 0, 0],     // denied — voided/inactive card
  ];
  for (const [code, balance, active] of giftCards) insertGiftCard.run(code, balance, active);

  // Promo codes — documented test codes with distinct outcomes, in-character for
  // an F1 store. Everything outside this set is unknown, so a brute-force run
  // mostly 404s (the abuse signal); these are the known hits. kind='percent'
  // stores points off, kind='fixed' stores cents off; min_subtotal_cents gates a
  // code below a threshold (rejected at checkout).
  const insertPromo = db.prepare(
    'INSERT INTO promo_codes (code, kind, value, min_subtotal_cents, active) VALUES (?, ?, ?, ?, ?)'
  );
  const promoCodes: [string, 'percent' | 'fixed', number, number, number][] = [
    ['PITSTOP10', 'percent', 10, 0, 1],     // 10% off, no minimum
    ['DRS15', 'percent', 15, 0, 1],         // 15% off, no minimum
    ['BOXBOX', 'fixed', 2000, 0, 1],        // $20 off, no minimum
    ['PODIUM25', 'percent', 25, 20000, 1],  // 25% off orders over $200
    ['GRIDGONE', 'percent', 20, 0, 0],      // expired/inactive — denied (409)
  ];
  for (const [code, kind, value, min, active] of promoCodes) insertPromo.run(code, kind, value, min, active);

  // Product reviews — in-character UGC so the reviews section isn't empty and the
  // injection/spam demo has a realistic baseline. Authored by the seeded
  // customers; product references are by catalogue index (drops excluded).
  const insertReview = db.prepare(
    "INSERT INTO reviews (product_id, user_id, author_name, rating, title, body, created_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now', ?))"
  );
  const reviewers: [number, string][] = [
    [avaId, DEMO_ACCOUNTS.customer.name],
    [extraIds[0], extraCustomers[0][1]],
    [extraIds[1], extraCustomers[1][1]],
    [extraIds[2], extraCustomers[2][1]],
  ];
  const reviews: { pIdx: number; who: number; rating: number; title: string; body: string; ago: string }[] = [
    { pIdx: 0, who: 0, rating: 5, title: 'Arrived faster than a Red Bull pit stop', body: 'Immaculate piece, and the certificate of authenticity is the real deal. Pride of the collection.', ago: '-26 days' },
    { pIdx: 0, who: 1, rating: 4, title: 'Stunning, packaging could be better', body: 'The item is flawless but the box took a knock in transit. No damage thankfully.', ago: '-12 days' },
    { pIdx: 9, who: 2, rating: 5, title: 'Museum quality', body: 'Detail on this is unreal. Looks even better than the photos on the site.', ago: '-8 days' },
    { pIdx: 16, who: 0, rating: 5, title: 'Worth every penny', body: 'Been chasing one of these for years. Provenance paperwork included, exactly as described.', ago: '-19 days' },
    { pIdx: 16, who: 3, rating: 3, title: 'Great item, slow shipping', body: 'Lovely piece but took two weeks to arrive. Would still buy again.', ago: '-5 days' },
    { pIdx: 18, who: 1, rating: 5, title: 'Grid-perfect', body: 'Colours are spot on and it displays beautifully. Chef’s kiss.', ago: '-15 days' },
    { pIdx: 22, who: 2, rating: 4, title: 'Very happy', body: 'Solid build and quick delivery. Knocked one star only because I wanted a bigger size.', ago: '-3 days' },
    { pIdx: 23, who: 3, rating: 5, title: 'Box box box — buy it', body: 'Exceeded expectations. The Parc Fermé team clearly know their motorsport.', ago: '-2 days' },
    { pIdx: 13, who: 0, rating: 4, title: 'Recommended', body: 'Good value for a signed piece. Authentication hologram matches the online checker.', ago: '-6 days' },
    { pIdx: 9, who: 1, rating: 5, title: 'Instant classic', body: 'Second purchase from here and the quality is consistent. Fast, tracked shipping too.', ago: '-1 days' },
  ];
  const seedReviews = db.transaction(() => {
    for (const r of reviews) {
      const p = byIndex(r.pIdx);
      if (!p) continue;
      const [userId, name] = reviewers[r.who];
      insertReview.run(p.id, userId, name, r.rating, r.title, r.body, r.ago);
    }
  });
  seedReviews();

  // "Paddock Notes" — in-character editorial posts. Pure cacheable content; each
  // reuses an existing product/category photo seed for its hero image.
  const insertPost = db.prepare(`
    INSERT INTO posts (slug, title, excerpt, body, author, tag, image_seed, published_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', ?))
  `);
  const posts: { slug: string; title: string; excerpt: string; body: string; author: string; tag: string; imageSeed: string; ago: string }[] = [
    {
      slug: 'reading-the-paint-authenticating-a-signed-helmet',
      title: 'Reading the paint: how we authenticate a signed helmet',
      excerpt: 'Signatures fade and forgers improve. Here is the checklist our specialists run before a lid earns its certificate.',
      author: 'Ava Chen',
      tag: 'Authentication',
      imageSeed: '1988-season-tribute-mini-helmet-1-2',
      ago: '-24 days',
      body: [
        'Every helmet that comes through Parc Fermé gets the same treatment, whether it is a modern carbon shell or a hand-painted classic. Authentication is less about one dramatic reveal and more about a dozen small things all agreeing with each other.',
        'We start with the paint. Period-correct liveries used specific pigments and layering; under raking light and UV, a genuine finish tells a consistent story about how it was built up. A signature sitting on top of a clear coat that did not exist in that era is an instant red flag.',
        'Then the paperwork. Provenance is a chain, not a single letter — we want the who, the when and the how at every step, and we would rather turn a piece away than sell a gap in the story. Only when the paint, the hardware and the history all line up does a helmet get its certificate.',
      ].join('\n\n'),
    },
    {
      slug: 'race-worn-vs-race-issued',
      title: 'Race-worn vs. race-issued: how to tell, and why it matters',
      excerpt: 'The two phrases sound alike and price very differently. The difference is written into the piece itself.',
      author: 'Noah Okafor',
      tag: 'Collecting',
      imageSeed: 'cat-race-worn',
      ago: '-16 days',
      body: [
        '"Race-issued" means a team made it for competition. "Race-worn" means it actually saw a session. The gap between them is where a lot of collectors get caught out.',
        'Genuine wear is specific. Nomex gloves take on grip-shaped abrasion; boots scuff on the inside edge from the pedal box; a suit carries sweat lines and the odd scorch. None of that is glamorous, and all of it is very hard to fake convincingly.',
        'When we describe something as race-worn, we mean we can point to the wear and, ideally, the session. If a listing only says "issued", assume it never turned a wheel in anger — and price it accordingly.',
      ].join('\n\n'),
    },
    {
      slug: 'framing-the-five-second-stop',
      title: 'Framing the five-second stop: our pit-board collection',
      excerpt: 'The humble pit board is one of the most evocative objects in the sport. Here is how we mount and display them.',
      author: 'Imani Walker',
      tag: 'Behind the glass',
      imageSeed: 'pit-board-final-lap-display',
      ago: '-9 days',
      body: [
        'Before radio ruled the pit wall, the board was how a team talked to its driver: position, gap, laps left, and the one word every driver wanted to see — BOX.',
        'We display boards face-on in a shadow box deep enough to keep the numbers proud of the glass, with a soft side-light so the hand-painted digits throw a little shadow. It turns a working tool into a piece that reads across a room.',
        'A tip if you are mounting your own: never trim the board to fit a frame. The dings and tape residue are the provenance. Build the frame around the object, not the other way round.',
      ].join('\n\n'),
    },
    {
      slug: 'carbon-cut-and-mounted',
      title: 'Carbon, cut and mounted: living with a front-wing endplate',
      excerpt: 'A genuine aero part is a beautiful, awkward object. A few notes on displaying carbon fibre at home.',
      author: 'Lucas Romero',
      tag: 'Behind the glass',
      imageSeed: 'carbon-front-wing-endplate-2019-spec',
      ago: '-3 days',
      body: [
        'Carbon-fibre bodywork was designed to move air at 300 km/h, not to sit on a shelf, which is exactly what makes it such a striking thing to own. The weave catches light differently from every angle.',
        'Keep it out of direct sun — UV yellows the lacquer over time — and mount it on a stand that supports the part along a structural edge, never a stressed corner. These pieces are stiff but not indestructible.',
        'And resist the urge to over-clean. A microfibre cloth and patience is all you need; solvents can lift the clear coat and take the sheen with it.',
      ].join('\n\n'),
    },
  ];
  for (const p of posts) insertPost.run(p.slug, p.title, p.excerpt, p.body, p.author, p.tag, p.imageSeed, p.ago);

  return {
    categories: categories.length,
    products: products.length,
    drops: drops.length,
    users: 2 + extraCustomers.length,
    orders: demoOrders.length,
    giftCards: giftCards.length,
    promoCodes: promoCodes.length,
    reviews: reviews.length,
    posts: posts.length,
  };
}
