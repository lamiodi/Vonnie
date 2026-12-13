import JsBarcode from 'jsbarcode';

export const PHYSICAL_DENOMINATIONS = [
  {
    amount: 500000,
    shortLabel: '₦500K',
    formatted: '₦500,000',
    tierName: 'Signature',
    prefix: 'PV-500K',
    expectedQty: 10,
    accentHex: '#eceee9',
    accentSoft: 'rgba(236, 238, 233, 0.48)',
    darkBg: 'linear-gradient(135deg, #5d6834 0%, #3e4721 55%, #242b13 100%)',
    stubBg: '#202711'
  },
  {
    amount: 1000000,
    shortLabel: '₦1M',
    formatted: '₦1,000,000',
    tierName: 'Prestige',
    prefix: 'PV-1M',
    expectedQty: 10,
    accentHex: '#f0f1ec',
    accentSoft: 'rgba(240, 241, 236, 0.5)',
    darkBg: 'linear-gradient(135deg, #646f38 0%, #434d24 54%, #262e14 100%)',
    stubBg: '#222a12'
  },
  {
    amount: 2000000,
    shortLabel: '₦2M',
    formatted: '₦2,000,000',
    tierName: 'Luxe',
    prefix: 'PV-2M',
    expectedQty: 10,
    accentHex: '#f3f4ef',
    accentSoft: 'rgba(243, 244, 239, 0.52)',
    darkBg: 'linear-gradient(135deg, #586230 0%, #3a421f 54%, #202711 100%)',
    stubBg: '#1d240f'
  },
  {
    amount: 5000000,
    shortLabel: '₦5M',
    formatted: '₦5,000,000',
    tierName: 'Privé',
    prefix: 'PV-5M',
    expectedQty: 6,
    accentHex: '#f6f7f3',
    accentSoft: 'rgba(246, 247, 243, 0.55)',
    darkBg: 'linear-gradient(135deg, #4e582a 0%, #323a1a 52%, #1b210e 100%)',
    stubBg: '#181e0c'
  },
  {
    amount: 10000000,
    shortLabel: '₦10M',
    formatted: '₦10,000,000',
    tierName: 'Black Edition',
    prefix: 'PV-10M',
    expectedQty: 4,
    accentHex: '#ffffff',
    accentSoft: 'rgba(248, 249, 246, 0.6)',
    darkBg: 'linear-gradient(135deg, #434c24 0%, #293016 52%, #15190b 100%)',
    stubBg: '#131709'
  }
];

export const DEFAULT_TIER = {
  tierName: 'Salon Edition',
  accentHex: '#eceee9',
  accentSoft: 'rgba(236, 238, 233, 0.48)',
  darkBg: 'linear-gradient(135deg, #5d6834 0%, #3e4721 55%, #242b13 100%)',
  stubBg: '#202711',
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
      year: 'numeric',
      timeZone: 'Africa/Lagos'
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
      lineColor: '#000000'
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
