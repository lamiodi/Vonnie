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

function renderPrintableVoucherHtml(voucher, { theme = 'dark', tierCounts = null } = {}) {
  const amount = Number(voucher?.initial_balance || 0);
  const tier = getVoucherTier(amount);
  const formattedAmount = formatVoucherNaira(amount);
  const expiryLabel = formatVoucherExpiry(voucher?.expires_at);
  const editionLabel = getEditionLabel(voucher, tierCounts);
  const isLight = theme === 'ivory';
  const isBlackEdition = amount >= 10000000;
  const barcodeSvg = buildVoucherBarcodeSvg(voucher?.code);

  // Larger money figure typography scaled cleanly for ₦500,000 up to ₦10,000,000
  const amountFontPt =
    formattedAmount.length >= 11 ? '54px' : formattedAmount.length >= 10 ? '60px' : '68px';
  const stubAmountFontPt = formattedAmount.length >= 11 ? '19px' : '22px';

  const cardBg = isLight
    ? 'linear-gradient(135deg, #f7f6f0 0%, #eae9de 55%, #deded0 100%)'
    : tier.darkBg;
  const stubBg = isLight
    ? 'linear-gradient(180deg, #e2e2d4 0%, #d5d6c6 100%)'
    : `linear-gradient(180deg, ${tier.stubBg} 0%, #111509 100%)`;
  const silver = isLight ? '#343d1a' : tier.accentHex;
  const border = isLight ? '#566130' : '#e0e3dc';
  const softBorder = isLight ? 'rgba(72, 82, 38, 0.45)' : tier.accentSoft;
  const primaryInk = isLight ? '#1c230d' : '#ffffff';
  const secondaryInk = isLight ? '#343e1b' : '#f1f3ee';
  const mutedInk = isLight ? '#434f24' : '#e4e7df';
  const badgeBg = isLight
    ? 'linear-gradient(180deg, rgba(62,72,30,0.12) 0%, rgba(62,72,30,0.06) 100%)'
    : 'linear-gradient(180deg, rgba(246,245,238,0.20) 0%, rgba(226,228,220,0.08) 100%)';
  const railBg = isLight ? 'rgba(56,66,28,0.05)' : 'rgba(0,0,0,0.16)';
  const plaqueBg = isLight ? 'rgba(255,255,255,0.68)' : 'rgba(255,255,255,0.07)';
  const codeBoxBg = isLight ? '#ffffff' : 'rgba(255,255,255,0.12)';
  const watermarkColor = isLight ? 'rgba(52, 62, 26, 0.06)' : 'rgba(244, 243, 236, 0.065)';
  const crestBg = isLight
    ? 'radial-gradient(circle at 35% 30%, #4e5929 0%, #232a11 100%)'
    : 'radial-gradient(circle at 35% 28%, #586330 0%, #1d240f 100%)';
  const overlayBg = isLight
    ? 'none'
    : isBlackEdition
    ? 'radial-gradient(ellipse at 26% 18%, rgba(242, 236, 214, 0.16), transparent 54%), radial-gradient(ellipse at 74% 85%, rgba(196, 204, 132, 0.14), transparent 52%), repeating-linear-gradient(-45deg, rgba(244,242,235,0.05) 0px, rgba(244,242,235,0.05) 1px, transparent 1px, transparent 9px)'
    : 'radial-gradient(ellipse at 24% 16%, rgba(245, 238, 216, 0.17), transparent 56%), radial-gradient(ellipse at 76% 86%, rgba(206, 214, 142, 0.15), transparent 52%), repeating-linear-gradient(-45deg, rgba(244,242,235,0.032) 0px, rgba(244,242,235,0.032) 1px, transparent 1px, transparent 11px)';

  const heroAmountStyle = isLight
    ? `color: #252e11; font-size: ${amountFontPt};`
    : `background: linear-gradient(180deg, #ffffff 0%, #f4f4ee 46%, #cfd3c9 64%, #f8f9f5 100%); -webkit-background-clip: text; background-clip: text; color: transparent; filter: drop-shadow(0 3px 10px rgba(0, 0, 0, 0.45)); font-size: ${amountFontPt};`;

  return `
    <div class="voucher-slot">
      <div class="voucher-card" style="background: ${cardBg}; border: 2px solid ${border}; color: ${primaryInk};">
        <div class="voucher-overlay" style="background-image: ${overlayBg};"></div>
        <div class="voucher-watermark" style="color: ${watermarkColor};">X2x</div>
        <div class="voucher-inner-frame" style="border: 1.25px solid ${softBorder};"></div>
        <div class="corner corner-tl" style="border-top: 2px solid ${border}; border-left: 2px solid ${border};"></div>
        <div class="corner corner-bl" style="border-bottom: 2px solid ${border}; border-left: 2px solid ${border};"></div>
        <div class="corner corner-tr" style="border-top: 2px solid ${border}; border-right: 2px solid ${border};"></div>
        <div class="corner corner-br" style="border-bottom: 2px solid ${border}; border-right: 2px solid ${border};"></div>

        <div class="voucher-body">
          <div class="voucher-rail" style="border-right: 1.5px solid ${softBorder}; background: ${railBg}; color: ${silver};">
            <span class="rail-dot">✦</span>
            <div class="rail-letters">
              <span>V</span><span>O</span><span>U</span><span>C</span><span>H</span><span>E</span><span>R</span>
            </div>
            <span class="rail-dot">✦</span>
          </div>

          <div class="voucher-main">
            <div class="voucher-top">
              <div class="brand-lockup">
                <div class="brand-crest" style="background: ${crestBg}; border: 2px solid ${border};">
                  <div class="crest-inner-ring"></div>
                  <span class="crest-star crest-star-top">✦</span>
                  <span class="crest-mono">X2x</span>
                  <span class="crest-star crest-star-bottom">✦</span>
                </div>
                <div>
                  <div class="brand-name" style="color: ${primaryInk};">
                    <span class="brand-vonne">VONNE</span>
                    <span class="brand-x2x" style="color: ${silver};">X2X</span>
                  </div>
                  <div class="brand-sub" style="color: ${secondaryInk};">BRAIDS · LASHES · NAILS · BEAUTY · FASHION</div>
                </div>
              </div>
              <div class="tier-pill" style="border: 1.5px solid ${border}; color: ${primaryInk}; background: ${badgeBg};">
                ✦ ${escapeHtml(tier.tierName)} ✦
              </div>
            </div>

            <div class="voucher-hero">
              <div class="hero-eyebrow" style="color: ${secondaryInk};">Physical Store Gift Card</div>
              <div class="hero-amount" style="${heroAmountStyle}">${escapeHtml(formattedAmount)}</div>
              <div class="hero-ornament">
                <div class="hero-rule-left" style="background: linear-gradient(90deg, ${border} 0%, ${softBorder} 100%);"></div>
                <span class="hero-diamond" style="color: ${border};">◆</span>
                <div class="hero-rule-right" style="background: linear-gradient(90deg, ${softBorder} 0%, transparent 100%);"></div>
              </div>
            </div>

            <div class="voucher-footer">
              <div class="footer-left">
                <div class="bearer-label" style="color: ${primaryInk};">PHYSICAL STORE VOUCHER · REDEEMABLE IN-STORE</div>
                <div class="terms-text" style="color: ${mutedInk};">
                  Present at Vonne X2X front desk for services &amp; products. Unused balance carries forward.
                </div>
              </div>
              <div class="footer-right">
                <div class="expiry-text" style="color: ${primaryInk};">${escapeHtml(expiryLabel)}</div>
                <div class="site-text" style="color: ${secondaryInk};">www.vonnex2x.store</div>
              </div>
            </div>
          </div>

          <div class="voucher-seam">
            <div class="notch notch-top" style="border: 2px solid ${border};"></div>
            <div class="seam-line" style="border-left: 1.5px dashed ${border};"></div>
            <div class="notch notch-bottom" style="border: 2px solid ${border};"></div>
          </div>

          <div class="voucher-stub" style="background: ${stubBg};">
            <div class="stub-head" style="border: 1px solid ${softBorder}; background: ${plaqueBg};">
              <div class="edition-label" style="color: ${primaryInk};">${escapeHtml(editionLabel)}</div>
              ${
                voucher?.serial_number
                  ? `<div class="serial-label" style="color: ${secondaryInk};">${escapeHtml(voucher.serial_number)}</div>`
                  : ''
              }
            </div>

            <div class="stub-center">
              <div class="code-caption" style="color: ${secondaryInk};">VOUCHER CODE</div>
              <div class="code-box" style="border: 1.5px solid ${border}; background: ${codeBoxBg}; color: ${primaryInk};">
                ${escapeHtml(voucher?.code || 'VONNE-XXXX-XXXX')}
              </div>
              ${
                barcodeSvg
                  ? `<div class="barcode-strip" style="border: 1.5px solid ${border};">${barcodeSvg}</div>`
                  : ''
              }
            </div>

            <div class="stub-foot" style="border-top: 1.5px solid ${softBorder};">
              <div class="stub-amount" style="color: ${primaryInk}; font-size: ${stubAmountFontPt};">${escapeHtml(formattedAmount)}</div>
              <div class="stub-note" style="color: ${secondaryInk};">SCAN OR ENTER AT POS</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

/**
 * Build a complete standalone HTML print document containing 1 or more horizontal physical store gift cards.
 * Uses vonnex2x.com typography (Canterbury & Academy Engraved LET Plain).
 */
export function buildVoucherPrintDocument(
  vouchers,
  {
    theme = 'dark',
    showCutGuides = true,
    tierCounts = null,
    title = 'Vonne X2X Physical Store Gift Cards'
  } = {}
) {
  const list = Array.isArray(vouchers) ? vouchers : [vouchers].filter(Boolean);
  const origin = typeof window !== 'undefined' && window.location ? window.location.origin : '';
  const logoUrl = `${origin}/logo.png`;
  const canterburyUrl = `${origin}/fonts/Canterbury.ttf`;
  const academyUrl = `${origin}/fonts/AcademyEngravedLetPlain.ttf`;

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
    <link href="https://fonts.googleapis.com/css2?family=Bodoni+Moda:opsz,wght@6..96,700&family=Figtree:wght@600;700;800&family=IBM+Plex+Mono:wght@600;700&display=swap" rel="stylesheet" />
    <style>
      @font-face {
        font-family: 'Canterbury';
        src: url('${escapeHtml(canterburyUrl)}') format('truetype');
        font-weight: 100 900;
        font-style: normal;
        font-display: swap;
      }
      @font-face {
        font-family: 'Academy Engraved LET Plain';
        src: url('${escapeHtml(academyUrl)}') format('truetype');
        font-weight: 100 900;
        font-style: normal;
        font-display: swap;
      }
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
        border: 0.4pt dashed #9aa694;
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
      .voucher-watermark {
        position: absolute;
        right: 60mm;
        top: 50%;
        transform: translateY(-50%);
        font-family: 'Canterbury', Georgia, serif;
        font-size: 112px;
        font-weight: 500;
        letter-spacing: 0.04em;
        line-height: 1;
        pointer-events: none;
      }
      .voucher-inner-frame {
        position: absolute;
        inset: 2mm;
        border-radius: 2.8mm;
        pointer-events: none;
      }
      .corner {
        position: absolute;
        width: 2.6mm;
        height: 2.6mm;
        pointer-events: none;
        z-index: 3;
      }
      .corner-tl { top: 2.8mm; left: 10.8mm; }
      .corner-bl { bottom: 2.8mm; left: 10.8mm; }
      .corner-tr { top: 2.8mm; right: 2.8mm; }
      .corner-br { bottom: 2.8mm; right: 2.8mm; }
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
        font-family: 'Academy Engraved LET Plain', Georgia, serif;
      }
      .rail-dot {
        font-size: 9px;
        font-weight: 700;
        line-height: 1;
      }
      .rail-letters {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 3px;
        font-size: 11px;
        font-weight: 700;
        line-height: 1;
      }
      .voucher-main {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        padding: 5mm 5.5mm 5.2mm 6.8mm;
      }
      .voucher-top {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 2.5mm;
      }
      .brand-lockup {
        display: flex;
        align-items: center;
        gap: 3.2mm;
      }
      .brand-crest {
        position: relative;
        width: 12.2mm;
        height: 12.2mm;
        border-radius: 999px;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.42), inset 0 1px 1px rgba(255, 255, 255, 0.28);
      }
      .crest-inner-ring {
        position: absolute;
        inset: 3px;
        border-radius: 999px;
        border: 1px solid rgba(236, 238, 233, 0.5);
      }
      .crest-mono {
        font-family: 'Canterbury', Georgia, serif;
        font-size: 18px;
        color: #ffffff;
        line-height: 1;
        text-shadow: 0 1px 3px rgba(0, 0, 0, 0.6);
      }
      .crest-star {
        position: absolute;
        font-size: 5px;
        line-height: 1;
        color: #eceee9;
      }
      .crest-star-top { top: 2px; }
      .crest-star-bottom { bottom: 2px; }
      .brand-name {
        display: flex;
        align-items: baseline;
        gap: 7px;
        line-height: 1;
      }
      .brand-vonne {
        font-family: 'Academy Engraved LET Plain', Georgia, serif;
        font-size: 16.5px;
        font-weight: 700;
        letter-spacing: 0.14em;
        -webkit-text-stroke: 0.25px currentColor;
      }
      .brand-x2x {
        font-family: 'Canterbury', Georgia, serif;
        font-size: 29px;
        font-weight: 600;
        letter-spacing: 0.04em;
        text-shadow: 0 2px 6px rgba(0, 0, 0, 0.4);
      }
      .brand-sub {
        font-family: 'Academy Engraved LET Plain', Georgia, serif;
        font-size: 9px;
        font-weight: 700;
        letter-spacing: 0.09em;
        white-space: nowrap;
        margin-top: 3px;
        -webkit-text-stroke: 0.22px currentColor;
      }
      .tier-pill {
        font-family: 'Academy Engraved LET Plain', Georgia, serif;
        font-size: 9px;
        font-weight: 700;
        letter-spacing: 0.1em;
        text-transform: uppercase;
        padding: 4px 10px;
        border-radius: 999px;
        white-space: nowrap;
        -webkit-text-stroke: 0.25px currentColor;
      }
      .voucher-hero {
        margin: auto 0;
      }
      .hero-eyebrow {
        font-family: 'Canterbury', Georgia, serif;
        font-size: 21px;
        font-weight: 500;
        letter-spacing: 0.04em;
        line-height: 1.1;
      }
      .hero-amount {
        font-family: 'Academy Engraved LET Plain', 'Bodoni Moda', Georgia, serif;
        font-weight: 700;
        line-height: 1.02;
        margin-top: 4px;
        white-space: nowrap;
        display: inline-block;
      }
      .hero-ornament {
        display: flex;
        align-items: center;
        gap: 7px;
        width: 82mm;
        margin-top: 2.6mm;
      }
      .hero-rule-left {
        height: 1.5px;
        flex: 1;
      }
      .hero-diamond {
        font-size: 10px;
        font-weight: 700;
        line-height: 1;
      }
      .hero-rule-right {
        height: 1.5px;
        width: 18mm;
      }
      .voucher-footer {
        display: flex;
        align-items: flex-end;
        justify-content: space-between;
        gap: 3.5mm;
      }
      .footer-left {
        flex: 1;
        min-width: 0;
      }
      .bearer-label {
        font-family: 'Academy Engraved LET Plain', Georgia, serif;
        font-size: 10px;
        font-weight: 700;
        letter-spacing: 0.06em;
        white-space: nowrap;
        -webkit-text-stroke: 0.25px currentColor;
      }
      .terms-text {
        font-family: 'Figtree', sans-serif;
        font-size: 10px;
        font-weight: 700;
        line-height: 1.35;
        margin-top: 2px;
      }
      .footer-right {
        text-align: right;
        flex-shrink: 0;
      }
      .expiry-text {
        font-family: 'Academy Engraved LET Plain', Georgia, serif;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.08em;
        white-space: nowrap;
        -webkit-text-stroke: 0.25px currentColor;
      }
      .site-text {
        font-family: 'Figtree', sans-serif;
        font-size: 10px;
        font-weight: 700;
        letter-spacing: 0.04em;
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
        width: 56mm;
        flex-shrink: 0;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        align-items: stretch;
        text-align: center;
        padding: 5.5mm 5mm;
      }
      .stub-head {
        border-radius: 6px;
        padding: 5px 6px;
      }
      .edition-label {
        font-family: 'Academy Engraved LET Plain', Georgia, serif;
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0.11em;
        -webkit-text-stroke: 0.25px currentColor;
      }
      .serial-label {
        font-family: 'IBM Plex Mono', monospace;
        font-size: 10px;
        font-weight: 700;
        letter-spacing: 0.1em;
        margin-top: 2px;
      }
      .stub-center {
        margin: auto 0;
      }
      .code-caption {
        font-family: 'Academy Engraved LET Plain', Georgia, serif;
        font-size: 9.5px;
        font-weight: 700;
        letter-spacing: 0.12em;
        -webkit-text-stroke: 0.25px currentColor;
      }
      .code-box {
        margin-top: 3px;
        padding: 5.5px 5px;
        border-radius: 5px;
        font-family: 'IBM Plex Mono', monospace;
        font-size: 12.5px;
        font-weight: 700;
        letter-spacing: 0.06em;
        white-space: nowrap;
      }
      .barcode-strip {
        margin-top: 6px;
        padding: 4.5px 6px;
        border-radius: 5px;
        background: #ffffff;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.22);
      }
      .barcode-strip svg {
        width: 100%;
        height: 27px;
        display: block;
      }
      .stub-foot {
        padding-top: 2.5mm;
      }
      .stub-amount {
        font-family: 'Academy Engraved LET Plain', 'Bodoni Moda', Georgia, serif;
        font-weight: 700;
        line-height: 1;
        white-space: nowrap;
      }
      .stub-note {
        font-family: 'Academy Engraved LET Plain', Georgia, serif;
        font-size: 8.8px;
        font-weight: 700;
        letter-spacing: 0.1em;
        margin-top: 3.5px;
        -webkit-text-stroke: 0.22px currentColor;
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

  const fontsReady = frameDoc.fonts?.ready
    ? Promise.race([frameDoc.fonts.ready, new Promise((resolve) => setTimeout(resolve, 1200))])
    : new Promise((resolve) => setTimeout(resolve, 350));

  fontsReady.then(() => {
    setTimeout(triggerPrint, 120);
  });

  setTimeout(cleanup, 60000);
  return true;
}
