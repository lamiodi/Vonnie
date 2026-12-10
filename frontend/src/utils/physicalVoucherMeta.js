import JsBarcode from 'jsbarcode';

export const PHYSICAL_DENOMINATIONS = [
  {
    amount: 500000,
    shortLabel: '₦500K',
    formatted: '₦500,000',
    tierName: 'Signature',
    prefix: 'PV-500K',
    expectedQty: 10,
    accentHex: '#c9a96e',
    accentSoft: 'rgba(201, 169, 110, 0.35)',
    darkBg: 'linear-gradient(135deg, #2a2018 0%, #17120e 56%, #0c0b0a 100%)',
    stubBg: '#120e0b'
  },
  {
    amount: 1000000,
    shortLabel: '₦1M',
    formatted: '₦1,000,000',
    tierName: 'Prestige',
    prefix: 'PV-1M',
    expectedQty: 10,
    accentHex: '#d4b576',
    accentSoft: 'rgba(212, 181, 118, 0.38)',
    darkBg: 'linear-gradient(135deg, #2d2015 0%, #19130e 54%, #0b0a09 100%)',
    stubBg: '#130e0a'
  },
  {
    amount: 2000000,
    shortLabel: '₦2M',
    formatted: '₦2,000,000',
    tierName: 'Luxe',
    prefix: 'PV-2M',
    expectedQty: 10,
    accentHex: '#dfc084',
    accentSoft: 'rgba(223, 192, 132, 0.4)',
    darkBg: 'linear-gradient(135deg, #312115 0%, #1a120c 54%, #090808 100%)',
    stubBg: '#140d09'
  },
  {
    amount: 5000000,
    shortLabel: '₦5M',
    formatted: '₦5,000,000',
    tierName: 'Privé',
    prefix: 'PV-5M',
    expectedQty: 6,
    accentHex: '#e6c68c',
    accentSoft: 'rgba(230, 198, 140, 0.42)',
    darkBg: 'linear-gradient(135deg, #2a1811 0%, #160f0d 52%, #070707 100%)',
    stubBg: '#110b09'
  },
  {
    amount: 10000000,
    shortLabel: '₦10M',
    formatted: '₦10,000,000',
    tierName: 'Black Edition',
    prefix: 'PV-10M',
    expectedQty: 4,
    accentHex: '#efd59b',
    accentSoft: 'rgba(239, 213, 155, 0.48)',
    darkBg: 'linear-gradient(135deg, #1d1915 0%, #0e0d0c 50%, #050505 100%)',
    stubBg: '#090807'
  }
];

export const DEFAULT_TIER = {
  tierName: 'Salon Edition',
  accentHex: '#c9a96e',
  accentSoft: 'rgba(201, 169, 110, 0.35)',
  darkBg: 'linear-gradient(135deg, #2a2018 0%, #1a1612 60%, #0d0d0d 100%)',
  stubBg: '#13100d',
  expectedQty: null
};

export function getVoucherTier(amount) {
  const num = Number(amount || 0);
  return PHYSICAL_DENOMINATIONS.find((tier) => tier.amount === num) || DEFAULT_TIER;
}

export function formatVoucherNaira(value) {
  const amount = Number(value || 0);
  return `₦${amount.toLocaleString(
    'en-NG',
    Number.isInteger(amount)
      ? { maximumFractionDigits: 0 }
      : { minimumFractionDigits: 2, maximumFractionDigits: 2 }
  )}`;
}

export function formatVoucherExpiry(expiresAt) {
  if (!expiresAt) return 'NO EXPIRY';
  return `VALID UNTIL ${new Date(expiresAt)
    .toLocaleDateString('en-NG', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    })
    .toUpperCase()}`;
}

export function getEditionLabel(voucher, tierCounts = null) {
  const serial = voucher?.serial_number;
  const amount = Number(voucher?.initial_balance || 0);
  const tier = getVoucherTier(amount);
  const totalForTier =
    (tierCounts && tierCounts[amount]) || tier.expectedQty || null;

  if (!serial) {
    return voucher?.is_physical ? 'PHYSICAL EDITION' : 'DIGITAL VOUCHER';
  }

  const match = String(serial).match(/-(\d+)$/);
  if (match && totalForTier) {
    return `NO. ${match[1]} / ${String(totalForTier).padStart(2, '0')}`;
  }
  return serial;
}

/**
 * Generate crisp inline SVG barcode markup for a voucher redemption code.
 * Uses CODE128 (supports uppercase alphanumeric + hyphens like VONNE-XXXX-XXXX).
 */
export function buildVoucherBarcodeSvg(code) {
  const safeCode = String(code || '').trim();
  if (!safeCode || typeof document === 'undefined') return '';

  try {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    JsBarcode(svg, safeCode, {
      format: 'CODE128',
      width: 1.35,
      height: 30,
      margin: 0,
      displayValue: false,
      background: 'transparent',
      lineColor: '#141210'
    });
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.style.width = '100%';
    svg.style.height = '28px';
    svg.style.display = 'block';
    return svg.outerHTML;
  } catch {
    return '';
  }
}
