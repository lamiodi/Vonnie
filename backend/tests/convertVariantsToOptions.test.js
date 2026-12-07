import { jest } from '@jest/globals';

// The script only asks the database for a client, which the tests supply instead
jest.unstable_mockModule('../src/config/database.js', () => ({
  getClient: jest.fn(),
  pool: { end: jest.fn() }
}));

const { STYLES, buildPlan, verify, applyPlan, run } = await import('../scripts/convert_variants_to_options.js');

// The catalogue as the live one looks before the conversion: one service per option,
// at the price and time of the agreed list. NUMERIC comes back from Postgres as text.
const sourceRows = () => STYLES.flatMap((style) => style.options.map(([name, , price, duration, maxDuration]) => ({
  id: `src-${name}`,
  name,
  description: `old description of ${name}`,
  price: `${price}.00`,
  duration,
  max_duration: maxDuration,
  category: `Cat ${style.name}`,
  show_on_public: true,
  is_active: true,
  image_url: null
})));

// The stock links of the lash services, to their mirror products
const lashLinks = () => [
  { service_id: 'src-Classic Lashes - Standard', product_id: 'prod-classic-standard', quantity_required: 1, product_name: 'Classic Lashes - Standard (Product)' },
  { service_id: 'src-Classic Lashes - Custom', product_id: 'prod-classic-custom', quantity_required: 2, product_name: 'Classic Lashes - Custom (Product)' }
];

const without = (rows, name) => rows.filter((r) => r.name !== name);
const sourceCount = STYLES.reduce((n, s) => n + s.options.length, 0);

// A client with the whole catalogue in memory: it answers the script's reads, and
// carries out its writes, so that a run can be followed from start to check.
function fakeCatalogue() {
  const state = { services: sourceRows(), links: lashLinks(), images: [], options: [], hasOptionsTable: true, failOn: null };
  const log = [];
  const copy = (row) => ({ ...row });

  const write = async (sql, params) => {
    if (sql.startsWith('INSERT INTO services')) {
      const id = `style-${state.services.length}`;
      state.services.push({
        id, name: params[0], description: params[1], price: String(params[2]), duration: params[3],
        max_duration: params[4], category: params[5], image_url: params[6], show_on_public: params[7], is_active: true
      });
      return { rows: [{ id }] };
    }
    if (sql.startsWith('INSERT INTO service_options')) {
      state.options.push({ service_id: params[0], name: params[1], price: String(params[2]), is_active: true, ranking: params[5] });
      return { rows: [] };
    }
    if (sql.startsWith('INSERT INTO service_images')) return { rows: [] };
    if (sql.startsWith('UPDATE services SET is_active = false')) {
      state.services.forEach((s) => { if (params[0].includes(s.id)) s.is_active = false; });
      return { rows: [] };
    }
    throw new Error(`Unexpected write: ${sql}`);
  };

  const read = async (sql, params) => {
    if (/to_regclass/.test(sql)) return { rows: [{ present: state.hasOptionsTable }] };
    if (/FROM services ORDER BY/.test(sql)) return { rows: state.services.map(copy) };
    if (/FROM service_products sp/.test(sql)) return { rows: state.links.map(copy) };
    if (/FROM service_images ORDER BY/.test(sql)) return { rows: state.images.map(copy) };
    if (/FROM service_options so/.test(sql)) {
      const names = params[0];
      return {
        rows: state.options
          .filter((o) => names.includes(state.services.find((s) => s.id === o.service_id).name.trim().toLowerCase()))
          .map(copy)
      };
    }
    if (/COUNT\(DISTINCT booking_id\)/.test(sql)) return { rows: [{ lines: 3, bookings: 2 }] };
    if (/FROM pos_transaction_items/.test(sql)) return { rows: [{ lines: 4 }] };
    if (/FROM vouchers/.test(sql)) return { rows: [{ status: 'active', count: 1 }] };
    throw new Error(`Unexpected read: ${sql}`);
  };

  const client = {
    query: jest.fn(async (sql, params = []) => {
      log.push(sql.trim().split(/\s+/).slice(0, 3).join(' '));
      if (state.failOn && sql.includes(state.failOn)) throw new Error('simulated failure');
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      return /^(INSERT|UPDATE)/.test(sql) ? write(sql, params) : read(sql, params);
    })
  };
  const count = (start) => log.filter((entry) => entry.startsWith(start)).length;
  return { client, state, log, count };
}

describe('convert_variants_to_options: the list of styles', () => {
  test('is the agreed one: 16 styles covering 69 services, each service once', () => {
    expect(STYLES).toHaveLength(16);
    expect(sourceCount).toBe(69);

    const sources = STYLES.flatMap((s) => s.options.map(([source]) => source.toLowerCase()));
    expect(new Set(sources).size).toBe(69);

    expect(new Set(STYLES.map((s) => s.name.toLowerCase())).size).toBe(16);
    expect(sources).not.toEqual(expect.arrayContaining(STYLES.map((s) => s.name.toLowerCase())));
  });

  test('names every option differently inside its style, and short enough to store', () => {
    for (const style of STYLES) {
      const names = style.options.map(([, option]) => option);
      expect(new Set(names).size).toBe(names.length);
      names.forEach((name) => expect(name.length).toBeLessThanOrEqual(120));
      expect(style.options.length).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('convert_variants_to_options: planning', () => {
  test('plans every style from its services, at the agreed order, price and time', () => {
    const plan = buildPlan({ services: sourceRows(), links: lashLinks(), images: [] });

    expect(plan.conflicts).toEqual([]);
    expect(plan.warnings).toEqual([]);
    expect(plan.styles).toHaveLength(16);
    expect(plan.styles.flatMap((s) => s.options)).toHaveLength(69);

    const knotless = plan.styles[0];
    expect(knotless).toMatchObject({
      name: 'Knotless Braids', category: 'Cat Knotless Braids', price: 30000, duration: 180, maxDuration: 420, showOnPublic: true, mediaSourceId: null
    });
    expect(knotless.options.map((o) => [o.ranking, o.name, o.price, o.duration, o.maxDuration, o.productName])).toEqual([
      [1, 'Short – Big', 30000, 180, 240, null],
      [2, 'Short – Medium', 35000, 210, 270, null],
      [3, 'Short – Small', 40000, 240, 300, null],
      [4, 'Long – Medium', 50000, 300, 360, null],
      [5, 'Long – Small', 60000, 360, 420, null]
    ]);
    expect(knotless.retire).toEqual(knotless.options.map((o) => o.sourceId));

    // The lowest price and shortest time, and the longest time of all options
    expect(plan.styles[1]).toMatchObject({ name: 'Acrylic Set', price: 20000, duration: 60, maxDuration: 240 });
    expect(plan.styles[1].options).toHaveLength(25);
    expect(plan.styles[1].options[24]).toMatchObject({ name: 'XL-XXL – Patterns/3D Chrome', ranking: 25 });
  });

  test('gives each option the stock link of its service', () => {
    const plan = buildPlan({ services: sourceRows(), links: lashLinks(), images: [] });
    const classic = plan.styles.find((s) => s.name === 'Classic Lashes');

    expect(classic.options.map((o) => [o.productId, o.productQuantity, o.productName])).toEqual([
      ['prod-classic-standard', 1, 'Classic Lashes - Standard (Product)'],
      ['prod-classic-custom', 2, 'Classic Lashes - Custom (Product)']
    ]);
  });

  test('takes what a service is priced and timed at now, and says so when that differs from the agreed list', () => {
    const rows = sourceRows();
    const custom = rows.find((r) => r.name === 'Classic Lashes - Custom');
    custom.price = '32000.00';
    custom.max_duration = 180;

    const plan = buildPlan({ services: rows, links: [], images: [] });
    const classic = plan.styles.find((s) => s.name === 'Classic Lashes');

    expect(classic.options[1]).toMatchObject({ name: 'Custom', price: 32000, duration: 120, maxDuration: 180 });
    expect(plan.warnings).toEqual([
      '"Classic Lashes - Custom" is ₦32,000 for 2–3 hrs on the live catalogue; the agreed list says ₦25,000 for 2 hrs–2 hrs 30 min. The live values are used.'
    ]);
    expect(plan.conflicts).toEqual([]);
  });

  test('stops when a service is missing or duplicated', () => {
    const missing = buildPlan({ services: without(sourceRows(), 'Cornrow Weaving - Small'), links: [], images: [] });
    expect(missing.conflicts).toEqual(['"Cornrow Weaving": there is no service named "Cornrow Weaving - Small"']);
    expect(missing.styles.map((s) => s.name)).not.toContain('Cornrow Weaving');
    expect(missing.styles).toHaveLength(15);

    const duplicated = buildPlan({ services: [...sourceRows(), { ...sourceRows()[0], id: 'src-copy' }], links: [], images: [] });
    expect(duplicated.conflicts).toEqual(['"Knotless Braids": 2 services are named "Short Knotless Braids - Big"']);
    expect(duplicated.styles.map((s) => s.name)).not.toContain('Knotless Braids');
  });

  test('stops when a style name is already taken by another service', () => {
    const rows = [...sourceRows(), { id: 'src-other', name: 'Knotless Braids', price: '45000.00', duration: 300, max_duration: 360, category: 'Knotless Braids', is_active: true }];

    const plan = buildPlan({ services: rows, links: [], images: [] });

    expect(plan.conflicts).toEqual(['"Knotless Braids" already exists while its services are still active; not overwriting it']);
    expect(plan.styles.map((s) => s.name)).not.toContain('Knotless Braids');
  });

  test('stops when a service uses more than one stock product, since an option holds one', () => {
    const links = [...lashLinks(), { service_id: 'src-Classic Lashes - Custom', product_id: 'prod-glue', quantity_required: 1, product_name: 'Lash Glue' }];

    const plan = buildPlan({ services: sourceRows(), links, images: [] });

    expect(plan.conflicts).toEqual(['"Classic Lashes - Custom" uses 2 stock products, and an option can hold one']);
    expect(plan.styles.map((s) => s.name)).not.toContain('Classic Lashes');
  });

  test('stops when the services are retired and there is no style', () => {
    const rows = sourceRows().map((r) => ({ ...r, is_active: false }));

    const plan = buildPlan({ services: rows, links: [], images: [] });

    expect(plan.styles).toEqual([]);
    expect(plan.conflicts).toHaveLength(16);
    expect(plan.conflicts[0]).toBe('"Knotless Braids": its services are not all active, and the style does not exist');
  });

  test('plans nothing on a second run, once the styles exist and the services are retired', () => {
    const styles = buildPlan({ services: sourceRows(), links: [], images: [] }).styles;
    const converted = [
      ...sourceRows().map((r) => ({ ...r, is_active: false })),
      ...styles.map((s, i) => ({ id: `style-${i}`, name: s.name, price: String(s.price), duration: s.duration, max_duration: s.maxDuration, category: s.category, is_active: true }))
    ];
    const storedOptions = {};
    styles.forEach((s, i) => {
      storedOptions[`style-${i}`] = s.options.map((o) => ({ name: o.name, price: String(o.price), is_active: true, ranking: o.ranking }));
    });

    const plan = buildPlan({ services: converted, links: lashLinks(), images: [], storedOptions });

    expect(plan.styles).toEqual([]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.done).toHaveLength(16);
    expect(plan.done[0]).toBe('"Knotless Braids" already exists with 5 option(s), and its 5 service(s) are retired');
  });

  test('lends the style the photos of the service that has the most', () => {
    const images = [
      { service_id: 'src-Short Knotless Braids - Big', image_url: 'big-1.jpg', ranking: 1, is_primary: true },
      { service_id: 'src-Long Knotless Braids - Small', image_url: 'small-1.mp4', ranking: 1, is_primary: false },
      { service_id: 'src-Long Knotless Braids - Small', image_url: 'small-2.jpg', ranking: 2, is_primary: true }
    ];

    const plan = buildPlan({ services: sourceRows(), links: [], images });

    expect(plan.styles[0]).toMatchObject({ mediaSourceId: 'src-Long Knotless Braids - Small', mediaSourceName: 'Long Knotless Braids - Small', mediaCount: 2, imageUrl: 'small-2.jpg' });
    expect(plan.styles[1].mediaSourceId).toBeNull();
  });
});

describe('convert_variants_to_options: applying', () => {
  test('writes the style, each option and the retirement, and nothing else', async () => {
    const calls = [];
    const client = {
      query: jest.fn(async (sql, params) => {
        calls.push([sql.trim().split(/\s+/).slice(0, 3).join(' '), params]);
        return { rows: sql.includes('RETURNING id') ? [{ id: 'new-style' }] : [] };
      })
    };
    const plan = buildPlan({ services: sourceRows(), links: lashLinks(), images: [] });

    await applyPlan(client, plan);

    // Each style is created with its options, and its services retired, before the next
    const kinds = calls.map(([kind]) => kind);
    expect(kinds.filter((k) => k !== 'INSERT INTO service_options')).toEqual(
      plan.styles.flatMap((s) => ['INSERT INTO services', 'UPDATE services SET'])
    );
    for (const style of plan.styles) {
      const start = kinds.indexOf('INSERT INTO services');
      expect(kinds.slice(start, start + 2 + style.options.length)).toEqual([
        'INSERT INTO services',
        ...Array(style.options.length).fill('INSERT INTO service_options'),
        'UPDATE services SET'
      ]);
      kinds.splice(start, 2 + style.options.length);
    }
    expect(kinds).toEqual([]);

    const [knotless, acrylic, classic] = plan.styles;
    expect(calls[0][1]).toEqual([
      'Knotless Braids', 'Knotless braids in short or long, big, medium or small', 30000, 180, 420, 'Cat Knotless Braids', null, true
    ]);
    expect(calls[1][1]).toEqual(['new-style', 'Short – Big', 30000, 180, 240, 1, null, 1]);
    expect(calls[8][1]).toEqual(['new-style', acrylic.options[0].name, 20000, 60, 75, 1, null, 1]);
    // The lash options carry their stock product, with the quantity the service used
    expect(calls[36][1]).toEqual(['new-style', 'Custom', 25000, 120, 150, 2, 'prod-classic-custom', 2]);
    // Retires by id only: nothing renames or deletes a service
    const retirements = calls.filter(([kind]) => kind === 'UPDATE services SET');
    expect(retirements).toHaveLength(16);
    retirements.forEach(([, params]) => expect(params).toHaveLength(1));
    expect(calls[6][1]).toEqual([knotless.retire]);
    expect(calls[37][1]).toEqual([classic.retire]);
    expect(classic.retire).toEqual(['src-Classic Lashes - Standard', 'src-Classic Lashes - Custom']);
  });

  test('copies the media of the service that has the most', async () => {
    const calls = [];
    const client = {
      query: jest.fn(async (sql, params) => {
        calls.push([sql, params]);
        return { rows: sql.includes('RETURNING id') ? [{ id: 'new-style' }] : [] };
      })
    };
    const images = [{ service_id: 'src-Short Knotless Braids - Big', image_url: 'big-1.jpg', ranking: 1, is_primary: true }];
    const knotless = buildPlan({ services: sourceRows(), links: [], images }).styles[0];

    await applyPlan(client, { styles: [knotless] });

    expect(calls).toHaveLength(1 + 5 + 1 + 1);
    expect(calls[6][0]).toMatch(/^INSERT INTO service_images \(service_id, image_url, ranking, caption, alt_text, is_primary, media_type\)\s+SELECT \$1/);
    expect(calls[6][0]).toMatch(/FROM service_images WHERE service_id = \$2/);
    expect(calls[6][1]).toEqual(['new-style', 'src-Short Knotless Braids - Big']);
    expect(calls[0][1][6]).toBe('big-1.jpg');
  });
});

describe('convert_variants_to_options: a run', () => {
  let consoleLog;
  let consoleError;

  beforeEach(() => {
    consoleLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleLog.mockRestore();
    consoleError.mockRestore();
  });

  test('dry run prints the plan and writes nothing', async () => {
    const { client, log } = fakeCatalogue();
    const backup = jest.fn();

    const code = await run(client, { backup });

    expect(code).toBe(0);
    expect(backup).not.toHaveBeenCalled();
    expect(log).not.toEqual(expect.arrayContaining(['BEGIN']));
    expect(log.filter((entry) => /^(INSERT|UPDATE|DELETE|ALTER|CREATE)/.test(entry))).toEqual([]);

    const printed = consoleLog.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(printed).toContain('NEW STYLES (16)');
    expect(printed).toContain('1. Short – Big');
    expect(printed).toContain('Booking page: 69 card(s) now, 16 after.');
    expect(printed).toContain('3 booking line(s) in 2 booking(s), 4 sale line(s), 1 voucher(s) (1 active)');
    expect(printed).toContain('Dry run only - nothing was written.');
    expect(printed).toContain('node scripts/convert_variants_to_options.js --apply');
  });

  test('apply saves a backup, then writes everything in one transaction, then checks the result', async () => {
    const { client, state, log, count } = fakeCatalogue();
    const backup = jest.fn().mockResolvedValue('(backup file)');

    const code = await run(client, { apply: true, backup });

    expect(code).toBe(0);
    expect(backup).toHaveBeenCalledTimes(1);

    const begin = log.indexOf('BEGIN');
    const commit = log.indexOf('COMMIT');
    expect(begin).toBeGreaterThan(-1);
    expect(commit).toBeGreaterThan(begin);
    // Only the planned writes run between BEGIN and COMMIT
    const inside = log.slice(begin + 1, commit);
    expect(inside).toHaveLength(16 + 69 + 16);
    expect(inside.every((entry) => /^(INSERT INTO (services|service_options)|UPDATE services SET)/.test(entry))).toBe(true);
    expect(count('INSERT INTO services')).toBe(16);
    expect(count('INSERT INTO service_options')).toBe(69);
    expect(count('UPDATE services SET')).toBe(16);
    // The check after the commit only reads
    expect(log.slice(commit + 1).every((entry) => /^(SELECT|WITH)/.test(entry))).toBe(true);

    expect(state.services.filter((s) => s.is_active)).toHaveLength(16);
    expect(state.options).toHaveLength(69);
    expect(state.services.find((s) => s.name === 'Short Knotless Braids - Big')).toMatchObject({ is_active: false });
    expect(state.services.find((s) => s.name === 'Knotless Braids')).toMatchObject({ is_active: true, price: '30000', duration: 180, max_duration: 420 });

    const printed = consoleLog.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(printed).toContain('Backup saved to (backup file)');
    expect(printed).toContain('Applied: 16 style(s) with 69 option(s); 69 service(s) retired.');
    expect(printed).toContain('CHECK AFTER APPLY: 0 problem(s)');
    expect(printed).toContain('Booking page now shows 16 card(s).');
  });

  test('rolls everything back when a write fails', async () => {
    const { client, state, log } = fakeCatalogue();
    state.failOn = 'INSERT INTO service_options';

    const code = await run(client, { apply: true, backup: async () => '(backup file)' });

    expect(code).toBe(1);
    expect(log).not.toContain('COMMIT');
    expect(log[log.length - 1]).toBe('ROLLBACK');
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('Conversion failed and was rolled back:'), expect.stringContaining('simulated failure'));
  });

  test('will not apply while the new backend is not live', async () => {
    const { client, state, log } = fakeCatalogue();
    const backup = jest.fn();
    state.hasOptionsTable = false;

    const code = await run(client, { apply: true, backup });

    expect(code).toBe(1);
    expect(backup).not.toHaveBeenCalled();
    expect(log.filter((entry) => /^(INSERT|UPDATE|DELETE)/.test(entry))).toEqual([]);
    expect(consoleError.mock.calls.map((c) => c.join(' ')).join('\n')).toContain('the service_options table does not exist yet');
  });

  test('will not apply while there is a conflict', async () => {
    const { client, state, log } = fakeCatalogue();
    state.services = without(state.services, 'Cornrow Weaving - Small');

    const code = await run(client, { apply: true, backup: jest.fn() });

    expect(code).toBe(1);
    expect(log).not.toContain('BEGIN');
  });

  test('a second apply finds nothing to do and writes nothing', async () => {
    const { client, log } = fakeCatalogue();
    await run(client, { apply: true, backup: async () => '(backup file)' });
    const afterFirst = log.length;

    const code = await run(client, { apply: true, backup: async () => '(backup file)' });

    expect(code).toBe(0);
    expect(log.slice(afterFirst)).not.toContain('BEGIN');
  });
});

describe('convert_variants_to_options: the check after applying', () => {
  const plan = buildPlan({ services: sourceRows(), links: [], images: [] });
  const converted = () => {
    const services = [
      ...sourceRows().map((r) => ({ ...r, is_active: false })),
      ...plan.styles.map((s, i) => ({ id: `style-${i}`, name: s.name, is_active: true }))
    ];
    const storedOptions = {};
    plan.styles.forEach((s, i) => {
      storedOptions[`style-${i}`] = s.options.map((o) => ({ name: o.name, price: String(o.price), is_active: true, ranking: o.ranking }));
    });
    return { services, storedOptions };
  };

  test('passes on the converted catalogue', () => {
    expect(verify(plan, converted())).toEqual({ issues: [], optionCount: 69 });
  });

  test('reports a wrong price, a missing option and a service left active', () => {
    const after = converted();
    after.storedOptions['style-2'][1].price = '9.00';
    after.storedOptions['style-3'].pop();
    after.services.find((s) => s.name === 'Boho Application - Scanty').is_active = true;

    expect(verify(plan, after)).toEqual({
      optionCount: 69,
      issues: [
        'MISMATCH  "Classic Lashes – Custom" is ₦9, expected ₦25,000',
        'MISMATCH  "Hybrid Lashes" has 1 option(s), expected 2',
        'ACTIVE    "Boho Application - Scanty" should be retired'
      ]
    });
  });
});
