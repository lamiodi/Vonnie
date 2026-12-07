import { jest } from '@jest/globals';

// The options module only reaches the database through this helper
jest.unstable_mockModule('../src/config/db.js', () => ({ query: jest.fn() }));

const {
  normalizeAndValidateOptions,
  normalizeOptionPicks,
  resolveBookingLines,
  resolveServiceWithOption,
  servicesTimeNeeded,
  syncServiceOptions,
  refreshServiceBaseFromOptions
} = await import('../src/utils/serviceOptions.js');

// A database stand-in that answers from a queue, like the mocked pool in the other tests.
// Every query takes the next answer; once the answers run out, queries get no rows.
const fakeDb = (...answers) => {
  const query = jest.fn();
  for (const answer of answers) {
    if (answer instanceof Error) query.mockRejectedValueOnce(answer);
    else query.mockResolvedValueOnce({ rows: answer });
  }
  query.mockResolvedValue({ rows: [] });
  return { query };
};

const KNOTLESS = '11111111-1111-4111-8111-111111111111';
const OPT_BIG = '22222222-2222-4222-8222-222222222222';
const OPT_SMALL = '33333333-3333-4333-8333-333333333333';
const HAIR = '44444444-4444-4444-8444-444444444444';

describe('normalizeAndValidateOptions', () => {
  it('cleans up a valid list and numbers the options in display order', () => {
    const result = normalizeAndValidateOptions([
      { name: '  Short – Big ', price: '30000', duration: '180', max_duration: '240' },
      { name: 'Long – Small', price: 60000, duration: 360, max_duration: 420, id: OPT_BIG }
    ]);

    expect(result.isValid).toBe(true);
    expect(result.provided).toBe(true);
    expect(result.options).toEqual([
      { id: null, name: 'Short – Big', price: 30000, duration: 180, max_duration: 240, ranking: 1, product_id: null, product_quantity: 1 },
      { id: OPT_BIG, name: 'Long – Small', price: 60000, duration: 360, max_duration: 420, ranking: 2, product_id: null, product_quantity: 1 }
    ]);
  });

  it('treats a missing list as "nothing to change" and an empty list as "no options"', () => {
    expect(normalizeAndValidateOptions(undefined)).toEqual({ isValid: true, provided: false, options: [] });
    expect(normalizeAndValidateOptions([])).toEqual({ isValid: true, provided: true, options: [] });
  });

  it('rejects anything that is not a list', () => {
    expect(normalizeAndValidateOptions({ name: 'Small' }).isValid).toBe(false);
  });

  it('rejects a nameless option', () => {
    const result = normalizeAndValidateOptions([{ name: '   ', price: 100, duration: 60 }]);
    expect(result.isValid).toBe(false);
    expect(result.message).toMatch('Option 1');
  });

  it('rejects two options with the same name, whatever the letter case', () => {
    const result = normalizeAndValidateOptions([
      { name: 'Small', price: 100, duration: 60 },
      { name: 'small', price: 200, duration: 60 }
    ]);
    expect(result.isValid).toBe(false);
    expect(result.message).toMatch('Two options are named "small"');
  });

  it('rejects a price that is missing, zero or not a number', () => {
    expect(normalizeAndValidateOptions([{ name: 'Small', duration: 60 }]).isValid).toBe(false);
    expect(normalizeAndValidateOptions([{ name: 'Small', price: 0, duration: 60 }]).isValid).toBe(false);
    expect(normalizeAndValidateOptions([{ name: 'Small', price: 'abc', duration: 60 }]).isValid).toBe(false);
  });

  it('rejects a time shorter than 15 minutes or a longest time below the shortest', () => {
    expect(normalizeAndValidateOptions([{ name: 'Small', price: 100, duration: 10 }]).isValid).toBe(false);
    const result = normalizeAndValidateOptions([{ name: 'Small', price: 100, duration: 120, max_duration: 60 }]);
    expect(result.isValid).toBe(false);
    expect(result.message).toMatch('Option 1 (Small)');
  });

  it('ignores ids that are not uuids', () => {
    const result = normalizeAndValidateOptions([{ id: 'temp-1', name: 'Small', price: 100, duration: 60 }]);
    expect(result.options[0].id).toBeNull();
  });
});

describe('normalizeOptionPicks', () => {
  it('reads a map and a list of pairs alike', () => {
    const asMap = normalizeOptionPicks({ [KNOTLESS]: OPT_BIG });
    const asList = normalizeOptionPicks([{ service_id: KNOTLESS, option_id: OPT_BIG }]);
    expect(asMap.get(KNOTLESS)).toBe(OPT_BIG);
    expect(asList.get(KNOTLESS)).toBe(OPT_BIG);
  });

  it('leaves out entries without an option', () => {
    expect(normalizeOptionPicks({ [KNOTLESS]: null }).size).toBe(0);
    expect(normalizeOptionPicks(undefined).size).toBe(0);
  });

  it('reads the same from a JSON string, as a query string carries it', () => {
    expect(normalizeOptionPicks(JSON.stringify({ [KNOTLESS]: OPT_BIG })).get(KNOTLESS)).toBe(OPT_BIG);
    expect(normalizeOptionPicks('{not json').size).toBe(0);
  });
});

describe('servicesTimeNeeded', () => {
  const rows = [
    { duration: 60, max_duration: 75, option_duration: null, option_max_duration: null },
    { duration: 180, max_duration: 420, option_duration: 360, option_max_duration: 420 }
  ];

  it('adds up the times of the services and of the options chosen for them', async () => {
    const db = fakeDb(rows);
    expect(await servicesTimeNeeded(db, [KNOTLESS, HAIR], { [KNOTLESS]: OPT_BIG })).toBe(420);
    // The choices travel in one query
    expect(db.query.mock.calls[0][1]).toEqual([[KNOTLESS, HAIR], JSON.stringify([{ service_id: KNOTLESS, option_id: OPT_BIG }])]);
  });

  it('uses the longest time of each when asked, so a slot is big enough', async () => {
    const db = fakeDb(rows);
    expect(await servicesTimeNeeded(db, [KNOTLESS, HAIR], { [KNOTLESS]: OPT_BIG }, { longest: true })).toBe(495);
  });

  it('asks nothing when there are no services', async () => {
    const db = fakeDb();
    expect(await servicesTimeNeeded(db, [], {})).toBe(0);
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('resolveServiceWithOption', () => {
  const bigOption = { id: OPT_BIG, name: 'Short – Big', price: '30000.00', duration: 180 };
  const service = (options) => ({ id: KNOTLESS, name: 'Knotless Braids', price: '30000.00', duration: 180, options });

  it('returns the service and the option chosen for it', async () => {
    const db = fakeDb([service([bigOption])]);
    const choice = await resolveServiceWithOption(db, KNOTLESS, OPT_BIG);
    expect(choice.service.name).toBe('Knotless Braids');
    expect(choice.option).toMatchObject({ id: OPT_BIG, price: '30000.00', duration: 180 });
  });

  it('refuses a style that has options when no option was chosen', async () => {
    const db = fakeDb([service([bigOption])]);
    await expect(resolveServiceWithOption(db, KNOTLESS, undefined)).rejects.toMatchObject({
      status: 400,
      code: 'SERVICE_OPTION_REQUIRED'
    });
  });

  it('lets a sale made elsewhere be recorded without an option', async () => {
    const db = fakeDb([service([bigOption])]);
    const choice = await resolveServiceWithOption(db, KNOTLESS, undefined, { required: false });
    expect(choice.option).toBeNull();
  });

  it('needs no option for a style that has none, and finds nothing for a missing service', async () => {
    expect((await resolveServiceWithOption(fakeDb([service([])]), KNOTLESS, undefined)).option).toBeNull();
    expect(await resolveServiceWithOption(fakeDb([]), KNOTLESS, OPT_BIG)).toBeNull();
  });
});

describe('resolveBookingLines', () => {
  const service = (overrides = {}) => ({
    id: KNOTLESS,
    name: 'Knotless Braids',
    price: '30000',
    duration: 180,
    max_duration: 480,
    options: [],
    ...overrides
  });
  const bigOption = {
    id: OPT_BIG, name: 'Short – Big', price: '30000', duration: 180, max_duration: 240,
    product_id: HAIR, product_name: 'Attachment (Big Size) - Black', product_quantity: 1
  };
  const smallOption = { id: OPT_SMALL, name: 'Long – Small', price: '60000', duration: 360, max_duration: 420 };

  it('asks nothing when there are no services', async () => {
    const db = fakeDb();
    expect(await resolveBookingLines(db, [], {})).toEqual({ lines: [], totalPrice: 0, totalDuration: 0, productUpdates: {} });
    expect(db.query).not.toHaveBeenCalled();
  });

  it('prices a service without options from the service itself, using its longest time', async () => {
    const db = fakeDb([service()], []);
    const result = await resolveBookingLines(db, [KNOTLESS]);

    expect(result.lines).toEqual([{
      serviceId: KNOTLESS, name: 'Knotless Braids', optionId: null, optionName: null,
      price: 30000, duration: 180, maxDuration: 480, productId: null, productQuantity: 0
    }]);
    expect(result.totalPrice).toBe(30000);
    expect(result.totalDuration).toBe(480);
    // Only the two reads a plain booking has always made
    expect(db.query).toHaveBeenCalledTimes(2);
    expect(db.query.mock.calls[0][1]).toEqual([[KNOTLESS]]);
  });

  it('refuses a style that has options when no option was chosen', async () => {
    const db = fakeDb([service({ options: [bigOption, smallOption] })]);
    await expect(resolveBookingLines(db, [KNOTLESS])).rejects.toMatchObject({
      status: 400,
      code: 'SERVICE_OPTION_REQUIRED',
      message: 'Please choose an option for Knotless Braids.'
    });
    // It stops before looking at stock
    expect(db.query).toHaveBeenCalledTimes(1);
  });

  it('refuses an option that does not belong to the style', async () => {
    const db = fakeDb([service({ options: [bigOption] })]);
    await expect(resolveBookingLines(db, [KNOTLESS], { [KNOTLESS]: OPT_SMALL })).rejects.toMatchObject({
      status: 400,
      message: 'That option is no longer available for Knotless Braids. Please choose another.'
    });
  });

  it('refuses an option sent for a service that has none', async () => {
    const db = fakeDb([service()]);
    await expect(resolveBookingLines(db, [KNOTLESS], { [KNOTLESS]: OPT_BIG })).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_SERVICE_OPTION'
    });
  });

  it('prices a chosen option from the option, and counts the stock it uses', async () => {
    const db = fakeDb(
      [service({ options: [bigOption, smallOption] })], // the services
      [], // stock linked to the service itself
      [{ id: HAIR, name: 'Attachment (Big Size) - Black', stock_level: 17 }] // stock linked to the option
    );
    const result = await resolveBookingLines(db, [KNOTLESS], [{ service_id: KNOTLESS, option_id: OPT_BIG }]);

    expect(result.lines).toEqual([{
      serviceId: KNOTLESS, name: 'Knotless Braids', optionId: OPT_BIG, optionName: 'Short – Big',
      price: 30000, duration: 180, maxDuration: 240, productId: HAIR, productQuantity: 1
    }]);
    expect(result.totalPrice).toBe(30000);
    expect(result.totalDuration).toBe(240);
    expect(result.productUpdates).toEqual({
      [HAIR]: { name: 'Attachment (Big Size) - Black', required: 1, current: 17 }
    });
  });

  it('uses the other option when that is the one chosen', async () => {
    const db = fakeDb([service({ options: [bigOption, smallOption] })], []);
    const result = await resolveBookingLines(db, [KNOTLESS], { [KNOTLESS]: OPT_SMALL });
    expect(result.lines[0]).toMatchObject({ optionName: 'Long – Small', price: 60000, duration: 360, maxDuration: 420 });
    expect(result.productUpdates).toEqual({});
  });

  it('adds up the stock when the same product backs both the service and an option', async () => {
    const db = fakeDb(
      [service({ options: [{ ...bigOption, product_quantity: 2 }] })],
      [{ service_id: KNOTLESS, product_id: HAIR, quantity_required: 1, product_name: 'Attachment', stock_level: 10 }],
      [{ id: HAIR, name: 'Attachment', stock_level: 10 }]
    );
    const result = await resolveBookingLines(db, [KNOTLESS], { [KNOTLESS]: OPT_BIG });
    expect(result.productUpdates[HAIR].required).toBe(3);
  });

  it('stops when a service is missing or retired', async () => {
    const db = fakeDb([]);
    await expect(resolveBookingLines(db, [KNOTLESS])).rejects.toMatchObject({
      status: 400,
      message: 'One or more services not found or inactive'
    });
  });

  it('only offers active services unless asked to include retired ones (for showing an existing booking)', async () => {
    const activeOnly = fakeDb([service()], []);
    await resolveBookingLines(activeOnly, [KNOTLESS]);
    expect(activeOnly.query.mock.calls[0][0]).toContain('AND s.is_active = true');

    const db = fakeDb([service()], []);
    const result = await resolveBookingLines(db, [KNOTLESS], {}, { activeOnly: false });
    expect(db.query.mock.calls[0][0]).not.toContain('AND s.is_active = true');
    expect(result.lines).toHaveLength(1);
  });

  it('can re-save a booking that holds an option removed since, when retired ones are included', async () => {
    const db = fakeDb([service({ options: [{ ...bigOption, is_active: false }] })], []);
    const result = await resolveBookingLines(db, [KNOTLESS], { [KNOTLESS]: OPT_BIG }, { activeOnly: false });
    expect(db.query.mock.calls[0][0]).not.toContain('AND so.is_active = true');
    expect(result.lines[0]).toMatchObject({ optionId: OPT_BIG, optionName: 'Short – Big', price: 30000 });
  });
});

describe('syncServiceOptions', () => {
  const existing = [
    { id: OPT_BIG, name: 'Short – Big', is_active: true },
    { id: OPT_SMALL, name: 'Long – Small', is_active: true }
  ];

  it('keeps an option sent with its id, even when renamed, and one without an id that has the same name', async () => {
    const db = fakeDb(existing);
    await syncServiceOptions(db, KNOTLESS, [
      // Sent with its id: the same option although its name changed
      { id: OPT_SMALL, name: 'Long – Jumbo', price: 60000, duration: 360, max_duration: 420, ranking: 1, product_id: null, product_quantity: 1 },
      // No id (a row the form built itself) but the same name as the stored one: the same option
      { id: null, name: 'Short – Big', price: 35000, duration: 210, max_duration: 270, ranking: 2, product_id: HAIR, product_quantity: 1 }
    ]);

    const statements = db.query.mock.calls.map((call) => call[0]);
    expect(statements).toHaveLength(3);
    expect(statements[0]).toContain('FROM service_options');
    expect(statements[1]).toContain('UPDATE service_options');
    expect(db.query.mock.calls[1][1]).toEqual(['Long – Jumbo', 60000, 360, 420, 1, null, 1, OPT_SMALL]);
    expect(statements[2]).toContain('UPDATE service_options');
    expect(db.query.mock.calls[2][1]).toEqual(['Short – Big', 35000, 210, 270, 2, HAIR, 1, OPT_BIG]);
  });

  it('inserts an option that is new to the service', async () => {
    const db = fakeDb([]);
    await syncServiceOptions(db, KNOTLESS, [
      { id: null, name: 'Short – Big', price: 30000, duration: 180, max_duration: 240, ranking: 1, product_id: null, product_quantity: 1 }
    ]);

    expect(db.query.mock.calls[1][0]).toContain('INSERT INTO service_options');
    expect(db.query.mock.calls[1][1]).toEqual([KNOTLESS, 'Short – Big', 30000, 180, 240, 1, null, 1]);
  });

  it('adds a new option rather than bringing back a retired one with the same name', async () => {
    const db = fakeDb([{ id: OPT_BIG, name: 'Short – Big', is_active: false }]);
    await syncServiceOptions(db, KNOTLESS, [
      { id: null, name: 'Short – Big', price: 32000, duration: 180, max_duration: 240, ranking: 1, product_id: null, product_quantity: 1 }
    ]);

    const statements = db.query.mock.calls.map((call) => call[0]);
    expect(statements[1]).toContain('INSERT INTO service_options');
    expect(db.query.mock.calls[1][1]).toEqual([KNOTLESS, 'Short – Big', 32000, 180, 240, 1, null, 1]);
  });

  it('retires a removed option that a booking, sale or voucher still refers to', async () => {
    // Answers in order: the stored rows, the update of the kept option, then the "is it used?" check
    const db = fakeDb(existing, [], [{ used: true }]);
    await syncServiceOptions(db, KNOTLESS, [
      { id: OPT_BIG, name: 'Short – Big', price: 30000, duration: 180, max_duration: 240, ranking: 1, product_id: null, product_quantity: 1 }
    ]);

    const statements = db.query.mock.calls.map((call) => call[0]);
    expect(statements[2]).toContain('EXISTS');
    expect(statements[3]).toContain('SET is_active = false');
    expect(db.query.mock.calls[3][1]).toEqual([OPT_SMALL]);
  });

  it('deletes a removed option that nothing refers to', async () => {
    const db = fakeDb(existing, [], [{ used: false }]);
    await syncServiceOptions(db, KNOTLESS, [
      { id: OPT_BIG, name: 'Short – Big', price: 30000, duration: 180, max_duration: 240, ranking: 1, product_id: null, product_quantity: 1 }
    ]);

    expect(db.query.mock.calls[3][0]).toContain('DELETE FROM service_options');
    expect(db.query.mock.calls[3][1]).toEqual([OPT_SMALL]);
  });

  it('removes every option when the list is emptied', async () => {
    // Each removed option costs a check and then a delete
    const db = fakeDb(existing, [{ used: false }], [], [{ used: false }]);
    await syncServiceOptions(db, KNOTLESS, []);

    const statements = db.query.mock.calls.map((call) => call[0]);
    expect(statements.filter((s) => s.includes('DELETE FROM service_options'))).toHaveLength(2);
  });
});

describe('refreshServiceBaseFromOptions', () => {
  it('sets the service price and time from its active options', async () => {
    const db = fakeDb([]);
    await refreshServiceBaseFromOptions(db, KNOTLESS);

    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('UPDATE services');
    expect(sql).toContain('MIN(price)');
    expect(sql).toContain("is_active = true");
    expect(params).toEqual([KNOTLESS]);
  });
});
