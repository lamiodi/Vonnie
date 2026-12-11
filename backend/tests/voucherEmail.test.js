import { jest } from '@jest/globals';

// The mail-sending package is replaced by a recorder, so that nothing is sent
const sent = [];
jest.unstable_mockModule('resend', () => ({
  Resend: class {
    constructor() {
      this.emails = {
        send: async (payload) => {
          sent.push(payload);
          return { data: { id: 'recorded' } };
        }
      };
    }
  }
}));

const { sendVoucherEmail, sendVoucherRedemptionEmail } = await import('../src/services/email.js');

const lastEmail = () => sent[sent.length - 1];

const gift = {
  code: 'VONNE-K7P2-9XQ4',
  voucherType: 'value',
  initialBalance: 25000,
  remainingBalance: 25000,
  recipientName: 'Adaeze',
  senderName: 'Chidi',
  personalMessage: 'Happy birthday!',
  expiresAt: '2027-06-30T23:59:59Z'
};

describe('the voucher email', () => {
  beforeEach(() => {
    sent.length = 0;
  });

  test('wears the booking page\'s look and carries every detail', async () => {
    await sendVoucherEmail('ada@example.test', gift);

    const email = lastEmail();
    expect(email.to).toBe('ada@example.test');
    expect(email.subject).toBe('🎁 Your Vonne X2X Digital Voucher (₦25,000.00) - VONNE-K7P2-9XQ4');

    const html = email.html;
    // The page, the card, the wash behind the voucher, gold for the frame, rust for the seal and the button
    expect(html).toContain('background-color: #0a0a0a');
    expect(html).toContain('background: #141414');
    expect(html).toContain('linear-gradient(135deg, #2a2018, #1a1612 60%, #0d0d0d)');
    expect(html).toContain('border: 1px solid #c9a96e; border-radius: 14px;');
    expect(html).toContain('bgcolor="#8c491a"');
    expect(html).toContain("'Bodoni Moda', Georgia");
    expect(html).toContain("'IBM Plex Mono'");
    expect(html).toContain("'Great Vibes'");

    // The face of the voucher: the seal, what it is, what it is worth, for whom, until when
    expect(html).toContain('>X2X</span></td>');
    expect(html).toContain('>Vonne <span style="font-size: 13px; font-weight: 700;">X2X</span></p>');
    expect(html).toContain('>V<br>O<br>U<br>C<br>H<br>E<br>R</td>');
    expect(html).toContain('>Gift voucher</p>');
    expect(html).toContain('>₦25,000</p>');
    expect(html).toContain('>For Adaeze</p>');
    expect(html).toContain('>Valid until Thu, Jul 1, 2027</span>');
    expect(html).toContain('>Braids &middot; Lashes &middot; Nails</p>');

    expect(html).toContain('Hello Adaeze,');
    expect(html).toContain('<strong style="font-weight: 600; color: #f5f0eb;">Chidi</strong> sent you a digital voucher for Vonne X2X.');
    expect(html).toContain('&ldquo;Happy birthday!&rdquo;');
    expect(html).toContain('>Voucher code</p>');
    expect(html).toContain('>VONNE-K7P2-9XQ4</p>');
    expect(html).toContain('>Balance</p>');
    expect(html).toContain('>Valid until</p>');
    expect(html).toContain('>Thu, Jul 1, 2027</p>');
    expect(html).toContain('href="https://www.vonnex2x.store/public-booking"');
    expect(html).toContain('>Book your appointment</a>');
    expect(html).toContain('>Good to know</p>');
    expect(html).toContain('>01</p>');
    expect(html).toContain('Show this code when you book online or at our front desk.</p>');
    expect(html).toContain('>02</p>');
    expect(html).toContain('Use part of your voucher and the rest carries over to your next visit.</p>');
    expect(html).toContain('>03</p>');
    expect(html).toContain('It is valid until Thu, Jul 1, 2027.</p>');
    expect(html).toContain('Appointment &amp; Style Reservations');

    // It carries no picture, so nothing in it can show up as broken
    expect(html).not.toContain('<img');

    // The handwritten greeting has a handwriting fallback (never the generic one, which is
    // Comic Sans on Windows) and a wider gap between its two words
    expect(html).toContain(
      "font-family: 'Great Vibes', 'Snell Roundhand', 'Apple Chancery', 'Segoe Script', 'Lucida Handwriting', Georgia, serif !important;"
    );
    expect(html).not.toContain(', cursive');
    expect(html).toContain('word-spacing: 0.16em !important;');

    // The three points sit side by side, and stack on a phone
    expect(html).toContain('@media screen and (max-width: 480px)');
    expect(html).toContain('.vonne-voucher .vx-step { display: block !important;');

    // It comes out black on white on paper
    expect(html).toContain('@media print');
    expect(html).toContain('.email-container > div { background-color: #ffffff !important;');
    expect(html).toContain('.vonne-voucher .vx-button { display: none !important; }');
    expect(html).toContain('class="vx-for-paper');
    expect(html).toContain('Book online at www.vonnex2x.store/public-booking');
  });

  test('keeps what customers type as text', async () => {
    await sendVoucherEmail('ada@example.test', {
      ...gift,
      recipientName: '<b>Ada</b>',
      senderName: 'Ann & Bob',
      personalMessage: '"><script>alert(1)</script>'
    });

    const html = lastEmail().html;
    expect(html).toContain('Hello &lt;b&gt;Ada&lt;/b&gt;,');
    expect(html).toContain('Ann &amp; Bob</strong>');
    expect(html).toContain('&ldquo;&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;&rdquo;');
    expect(html).not.toContain('<script>');
  });

  test('a voucher for a prepaid service is titled with the service', async () => {
    await sendVoucherEmail('ada@example.test', {
      code: 'VONNE-M3T8-1RHW',
      voucherType: 'service',
      initialBalance: '60000.00',
      remainingBalance: '60000.00',
      serviceName: 'Knotless Braids – Long – Small',
      recipientName: null,
      senderName: null,
      personalMessage: null,
      expiresAt: null
    });

    const email = lastEmail();
    expect(email.subject).toBe('🎁 Your Vonne X2X Digital Voucher (₦60,000.00) - VONNE-M3T8-1RHW');
    expect(email.html).toContain('>Prepaid service &middot; ₦60,000</p>');
    // A service name is longer than an amount, so it is set smaller, and each of its
    // dashes stays on the line of the word before it
    expect(email.html).toContain('vx-title-long');
    expect(email.html).toContain('>Knotless Braids&nbsp;– Long&nbsp;– Small</p>');
    expect(email.html).toContain('>For Valued Guest</p>');
    expect(email.html).toContain('You have received a digital voucher for Vonne X2X.');
    expect(email.html).toContain('>No expiry</span>');
    expect(email.html).toContain('>No expiry</p>');
    expect(email.html).toContain('It never expires: use it whenever you like.</p>');
    expect(email.text).toContain('Prepaid Service: Knotless Braids – Long – Small');
  });

  test('a complimentary voucher is labelled salon credit', async () => {
    await sendVoucherEmail('ada@example.test', { ...gift, voucherType: 'comp' });

    expect(lastEmail().html).toContain('>Salon credit</p>');
    expect(lastEmail().text).toContain('VIP Salon Credit');
  });

  test('shows what is left after part of a voucher is used', async () => {
    await sendVoucherEmail('ada@example.test', { ...gift, initialBalance: 50000, remainingBalance: 15000 });

    const email = lastEmail();
    expect(email.html).toContain('>₦15,000</p>');
    expect(email.html).not.toContain('₦50,000');
  });

  test('reads whole naira without kobo, and keeps kobo when there is one', async () => {
    await sendVoucherEmail('ada@example.test', { ...gift, remainingBalance: 1500.5 });

    expect(lastEmail().html).toContain('>₦1,500.50</p>');
  });

  test('links to the booking page at the address the server is configured with', async () => {
    const configured = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = 'https://book.example.test';
    try {
      await sendVoucherEmail('ada@example.test', gift);
    } finally {
      if (configured === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = configured;
    }

    const email = lastEmail();
    expect(email.html).toContain('href="https://book.example.test/public-booking"');
    expect(email.html).toContain('Book online at book.example.test/public-booking');
    expect(email.text).toContain('Book at: https://book.example.test/public-booking');
  });

  test('still says it all in plain text', async () => {
    await sendVoucherEmail('ada@example.test', gift);

    expect(lastEmail().text).toBe(
      'Your Vonne X2X Digital Voucher (₦25,000.00)\nCode: VONNE-K7P2-9XQ4\nPrepaid Salon Gift Voucher\nValid until: Thu, Jul 1, 2027\nBook at: https://www.vonnex2x.store/public-booking'
    );
  });

  test('leaves the other emails in their own light frame', async () => {
    await sendVoucherRedemptionEmail('ada@example.test', {
      code: 'VONNE-K7P2-9XQ4', amountUsed: 5000, balanceAfter: 20000, transactionNumber: 'TXN-2', date: '2026-12-07T10:00:00Z'
    });

    const html = lastEmail().html;
    expect(html).toContain('background-color: #f3f4f6');
    expect(html).not.toContain('vonne-voucher');
    expect(html).not.toContain('background-color: #0a0a0a');
  });
});
