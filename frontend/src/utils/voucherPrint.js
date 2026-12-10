import {
  getVoucherTier,
  formatVoucherNaira,
  formatVoucherExpiry,
  getEditionLabel,
  buildVoucherBarcodeSvg
} from './physicalVoucherMeta';

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

function renderPrintableVoucherHtml(voucher, { theme = 'dark', tierCounts = null, logoUrl = '/logo.png' } = {}) {
  const amount = Number(voucher?.initial_balance || 0);
  const tier = getVoucherTier(amount);
  const formattedAmount = formatVoucherNaira(amount);
  const expiryLabel = formatVoucherExpiry(voucher?.expires_at);
  const editionLabel = getEditionLabel(voucher, tierCounts);
  const isIvory = theme === 'ivory';
  const isBlackEdition = amount >= 10000000;
  const barcodeSvg = buildVoucherBarcodeSvg(voucher?.code);

  const amountFontPt =
    formattedAmount.length >= 11 ? '33px' : formattedAmount.length >= 10 ? '38px' : '44px';

  const cardBg = isIvory ? 'linear-gradient(135deg, #fdfbf7 0%, #f6efe4 100%)' : tier.darkBg;
  const stubBg = isIvory ? '#efe6d8' : tier.stubBg;
  const gold = isIvory ? '#8c6429' : tier.accentHex;
  const border = isIvory ? '#b8945a' : tier.accentHex;
  const softBorder = isIvory ? 'rgba(140, 100, 41, 0.35)' : tier.accentSoft;
  const primaryInk = isIvory ? '#1a1410' : '#f5f0eb';
  const secondaryInk = isIvory ? '#5a4e44' : '#b2a89e';
  const mutedInk = isIvory ? '#7a6c60' : '#8a8279';
  const badgeBg = isIvory ? 'rgba(140,100,41,0.08)' : 'rgba(201,169,110,0.08)';
  const codeBoxBg = isIvory ? '#ffffff' : 'rgba(255,255,255,0.04)';
  const overlayBg = isIvory
    ? 'none'
    : isBlackEdition
    ? 'radial-gradient(circle at 22% 18%, rgba(239, 213, 155, 0.14), transparent 52%), repeating-linear-gradient(-45deg, rgba(239,213,155,0.035) 0px, rgba(239,213,155,0.035) 1px, transparent 1px, transparent 11px)'
    : 'radial-gradient(circle at 18% 15%, rgba(201, 169, 110, 0.12), transparent 55%)';

  return `
    <div class="voucher-slot">
      <div class="voucher-card" style="background: ${cardBg}; border: 1.5px solid ${border}; color: ${primaryInk};">
        <div class="voucher-overlay" style="background-image: ${overlayBg};"></div>
        <div class="voucher-inner-frame" style="border: 1px solid ${softBorder};"></div>

        <div class="voucher-body">
          <div class="voucher-rail" style="border-right: 1px solid ${softBorder}; color: ${gold};">
            <span class="rail-dot">◆</span>
            <div class="rail-letters">
              <span>V</span><span>O</span><span>U</span><span>C</span><span>H</span><span>E</span><span>R</span>
            </div>
            <span class="rail-dot">◆</span>
          </div>

          <div class="voucher-main">
            <div class="voucher-top">
              <div class="brand-lockup">
                <div class="brand-circle" style="background: ${isIvory ? '#1a1410' : '#14110f'}; border: 1px solid ${border};">
                  <img src="${escapeHtml(logoUrl)}" alt="X2X" onerror="this.style.display='none'; this.nextElementSibling.style.display='block';" />
                  <span class="brand-fallback" style="color: ${gold};">X2X</span>
                </div>
                <div>
                  <div class="brand-name" style="color: ${primaryInk};">VONNE X2X STUDIO</div>
                  <div class="brand-sub" style="color: ${mutedInk};">BRAIDS · LASHES · NAILS · BEAUTY</div>
                </div>
              </div>
              <div class="tier-pill" style="border: 1px solid ${border}; color: ${gold}; background: ${badgeBg};">
                ${escapeHtml(tier.tierName)}
              </div>
            </div>

            <div class="voucher-hero">
              <div class="hero-eyebrow" style="color: ${secondaryInk};">PHYSICAL SALON GIFT VOUCHER</div>
              <div class="hero-amount" style="color: ${gold}; font-size: ${amountFontPt};">${escapeHtml(formattedAmount)}</div>
              <div class="hero-rule" style="background: linear-gradient(90deg, ${border} 0%, transparent 100%);"></div>
            </div>

            <div class="voucher-footer">
              <div class="footer-left">
                <div class="bearer-label" style="color: ${primaryInk};">BEARER VOUCHER · REDEEMABLE IN-SALON</div>
                <div class="terms-text" style="color: ${mutedInk};">
                  Present at Vonne X2X front desk for services &amp; products. Unused balance carries forward.
                </div>
              </div>
              <div class="footer-right">
                <div class="expiry-text" style="color: ${gold};">${escapeHtml(expiryLabel)}</div>
                <div class="site-text" style="color: ${mutedInk};">www.vonnex2x.store</div>
              </div>
            </div>
          </div>

          <div class="voucher-seam">
            <div class="notch notch-top" style="border: 1.5px solid ${border};"></div>
            <div class="seam-line" style="border-left: 1.5px dashed ${softBorder};"></div>
            <div class="notch notch-bottom" style="border: 1.5px solid ${border};"></div>
          </div>

          <div class="voucher-stub" style="background: ${stubBg};">
            <div class="stub-head">
              <div class="edition-label" style="color: ${gold};">${escapeHtml(editionLabel)}</div>
              ${
                voucher?.serial_number
                  ? `<div class="serial-label" style="color: ${mutedInk};">${escapeHtml(voucher.serial_number)}</div>`
                  : ''
              }
            </div>

            <div class="stub-center">
              <div class="code-caption" style="color: ${mutedInk};">VOUCHER CODE</div>
              <div class="code-box" style="border: 1px solid ${softBorder}; background: ${codeBoxBg}; color: ${primaryInk};">
                ${escapeHtml(voucher?.code || 'VONNE-XXXX-XXXX')}
              </div>
              ${
                barcodeSvg
                  ? `<div class="barcode-strip" style="border: 1px solid ${softBorder};">${barcodeSvg}</div>`
                  : ''
              }
            </div>

            <div class="stub-foot" style="border-top: 1px solid ${softBorder};">
              <div class="stub-amount" style="color: ${gold};">${escapeHtml(formattedAmount)}</div>
              <div class="stub-note" style="color: ${mutedInk};">SCAN OR ENTER AT POS</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

/**
 * Build a complete standalone HTML print document containing 1 or more horizontal physical vouchers.
 * Arranges 3 vouchers per A4 page (196mm x 86mm each) with optional cut marks and exact background color preservation.
 */
export function buildVoucherPrintDocument(
  vouchers,
  {
    theme = 'dark',
    showCutGuides = true,
    tierCounts = null,
    title = 'Vonne X2X Physical Vouchers'
  } = {}
) {
  const list = Array.isArray(vouchers) ? vouchers : [vouchers].filter(Boolean);
  const origin = typeof window !== 'undefined' && window.location ? window.location.origin : '';
  const logoUrl = `${origin}/logo.png`;

  // Chunk into sheets of 3 horizontal vouchers per A4 portrait page
  const pages = [];
  for (let i = 0; i < list.length; i += 3) {
    pages.push(list.slice(i, i + 3));
  }

  const pagesHtml = pages
    .map(
      (pageVouchers) => `
        <section class="print-sheet ${showCutGuides ? 'with-guides' : ''}">
          ${pageVouchers
            .map((v) => renderPrintableVoucherHtml(v, { theme, tierCounts, logoUrl }))
            .join('')}
        </section>
      `
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>${escapeHtml(title)}</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Bodoni+Moda:opsz,wght@6..96,500;6..96,600;6..96,700&family=Figtree:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap" rel="stylesheet" />
    <style>
      @page {
        size: A4 portrait;
        margin: 8mm;
      }
      * {
        box-sizing: border-box;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
        color-adjust: exact !important;
      }
      html, body {
        margin: 0;
        padding: 0;
        background: #ffffff;
        font-family: 'Figtree', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      }
      .print-sheet {
        width: 194mm;
        margin: 0 auto;
        display: flex;
        flex-direction: column;
        gap: 7mm;
        padding: 2mm 0;
        page-break-after: always;
        break-after: page;
      }
      .print-sheet:last-child {
        page-break-after: auto;
        break-after: auto;
      }
      .voucher-slot {
        position: relative;
        width: 194mm;
        height: 85mm;
        page-break-inside: avoid;
        break-inside: avoid;
      }
      .with-guides .voucher-slot {
        padding: 1.5mm;
        border: 0.4pt dashed #c7c2ba;
        border-radius: 5mm;
      }
      .voucher-card {
        position: relative;
        width: 100%;
        height: 100%;
        border-radius: 4mm;
        overflow: hidden;
      }
      .voucher-overlay {
        position: absolute;
        inset: 0;
        pointer-events: none;
      }
      .voucher-inner-frame {
        position: absolute;
        inset: 2mm;
        border-radius: 2.8mm;
        pointer-events: none;
      }
      .voucher-body {
        position: relative;
        z-index: 2;
        display: flex;
        width: 100%;
        height: 100%;
      }
      .voucher-rail {
        width: 9.5mm;
        flex-shrink: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: space-between;
        padding: 4.5mm 0;
        font-family: 'IBM Plex Mono', monospace;
      }
      .rail-dot {
        font-size: 7px;
        line-height: 1;
      }
      .rail-letters {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 3px;
        font-size: 8.5px;
        font-weight: 600;
        line-height: 1;
      }
      .voucher-main {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        padding: 5.5mm 6.5mm;
      }
      .voucher-top {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 3mm;
      }
      .brand-lockup {
        display: flex;
        align-items: center;
        gap: 2.8mm;
      }
      .brand-circle {
        width: 10mm;
        height: 10mm;
        border-radius: 999px;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        flex-shrink: 0;
      }
      .brand-circle img {
        width: 6.8mm;
        height: 6.8mm;
        object-fit: contain;
        display: block;
      }
      .brand-fallback {
        display: none;
        font-family: 'Bodoni Moda', Georgia, serif;
        font-size: 9px;
        font-weight: 700;
        letter-spacing: 0.08em;
      }
      .brand-name {
        font-family: 'IBM Plex Mono', monospace;
        font-size: 10.5px;
        font-weight: 600;
        letter-spacing: 0.24em;
      }
      .brand-sub {
        font-family: 'IBM Plex Mono', monospace;
        font-size: 7.5px;
        letter-spacing: 0.2em;
        margin-top: 2px;
      }
      .tier-pill {
        font-family: 'IBM Plex Mono', monospace;
        font-size: 8px;
        font-weight: 600;
        letter-spacing: 0.16em;
        text-transform: uppercase;
        padding: 3.5px 9px;
        border-radius: 999px;
        white-space: nowrap;
      }
      .voucher-hero {
        margin: auto 0;
      }
      .hero-eyebrow {
        font-family: 'IBM Plex Mono', monospace;
        font-size: 9px;
        font-weight: 500;
        letter-spacing: 0.3em;
      }
      .hero-amount {
        font-family: 'Bodoni Moda', Georgia, 'Times New Roman', serif;
        font-weight: 600;
        line-height: 1.02;
        margin-top: 3px;
        white-space: nowrap;
      }
      .hero-rule {
        height: 1px;
        width: 66mm;
        margin-top: 2.8mm;
      }
      .voucher-footer {
        display: flex;
        align-items: flex-end;
        justify-content: space-between;
        gap: 4mm;
      }
      .footer-left {
        flex: 1;
        min-width: 0;
      }
      .bearer-label {
        font-family: 'IBM Plex Mono', monospace;
        font-size: 8px;
        font-weight: 600;
        letter-spacing: 0.2em;
      }
      .terms-text {
        font-size: 8.5px;
        line-height: 1.38;
        margin-top: 2px;
      }
      .footer-right {
        text-align: right;
        flex-shrink: 0;
      }
      .expiry-text {
        font-family: 'IBM Plex Mono', monospace;
        font-size: 8px;
        font-weight: 600;
        letter-spacing: 0.14em;
        white-space: nowrap;
      }
      .site-text {
        font-family: 'IBM Plex Mono', monospace;
        font-size: 8px;
        letter-spacing: 0.08em;
        margin-top: 2px;
        white-space: nowrap;
      }
      .voucher-seam {
        position: relative;
        width: 0;
        flex-shrink: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
      }
      .seam-line {
        height: 100%;
      }
      .notch {
        position: absolute;
        width: 5mm;
        height: 5mm;
        border-radius: 999px;
        background: #ffffff;
        left: -2.5mm;
      }
      .notch-top { top: -2.7mm; }
      .notch-bottom { bottom: -2.7mm; }
      .voucher-stub {
        width: 55mm;
        flex-shrink: 0;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        align-items: stretch;
        text-align: center;
        padding: 5mm 4.5mm;
      }
      .edition-label {
        font-family: 'IBM Plex Mono', monospace;
        font-size: 8.5px;
        font-weight: 600;
        letter-spacing: 0.18em;
      }
      .serial-label {
        font-family: 'IBM Plex Mono', monospace;
        font-size: 8px;
        letter-spacing: 0.14em;
        margin-top: 2px;
      }
      .stub-center {
        margin: auto 0;
      }
      .code-caption {
        font-family: 'IBM Plex Mono', monospace;
        font-size: 7px;
        letter-spacing: 0.2em;
      }
      .code-box {
        margin-top: 3px;
        padding: 4.5px 5px;
        border-radius: 4px;
        font-family: 'IBM Plex Mono', monospace;
        font-size: 10.5px;
        font-weight: 600;
        letter-spacing: 0.08em;
        white-space: nowrap;
      }
      .barcode-strip {
        margin-top: 5px;
        padding: 3.5px 6px;
        border-radius: 4px;
        background: #f7f3ec;
      }
      .barcode-strip svg {
        width: 100%;
        height: 24px;
        display: block;
      }
      .stub-foot {
        padding-top: 2.5mm;
      }
      .stub-amount {
        font-family: 'Bodoni Moda', Georgia, serif;
        font-size: 14px;
        font-weight: 600;
        line-height: 1;
      }
      .stub-note {
        font-family: 'IBM Plex Mono', monospace;
        font-size: 6.8px;
        letter-spacing: 0.16em;
        margin-top: 3px;
      }
    </style>
  </head>
  <body>
    ${pagesHtml}
  </body>
</html>`;
}

/**
 * Print one or more horizontal vouchers cleanly via an isolated hidden iframe
 * so dashboard navigation and modals never appear on paper.
 */
export function printHorizontalVouchers(vouchers, options = {}) {
  const list = Array.isArray(vouchers) ? vouchers : [vouchers].filter(Boolean);
  if (list.length === 0 || typeof document === 'undefined') return false;

  const html = buildVoucherPrintDocument(list, options);

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';

  document.body.appendChild(iframe);

  const frameDoc = iframe.contentWindow?.document;
  if (!frameDoc) {
    document.body.removeChild(iframe);
    return false;
  }

  frameDoc.open();
  frameDoc.write(html);
  frameDoc.close();

  const cleanup = () => {
    setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 1500);
  };

  const triggerPrint = () => {
    try {
      iframe.contentWindow.focus();
      iframe.contentWindow.onafterprint = cleanup;
      iframe.contentWindow.print();
    } catch {
      cleanup();
    }
  };

  // Wait briefly for fonts & logo to load in the iframe before opening the print dialog
  const fontsReady = frameDoc.fonts?.ready
    ? Promise.race([frameDoc.fonts.ready, new Promise((resolve) => setTimeout(resolve, 1200))])
    : new Promise((resolve) => setTimeout(resolve, 350));

  fontsReady.then(() => {
    setTimeout(triggerPrint, 120);
  });

  // Fallback cleanup in case onafterprint doesn't fire
  setTimeout(cleanup, 60000);
  return true;
}
