import { useMemo } from 'react';
import {
  getVoucherTier,
  formatVoucherNaira,
  formatVoucherExpiry,
  getEditionLabel,
  buildVoucherBarcodeSvg
} from '../utils/physicalVoucherMeta';

const FONT_STYLE_TAG = `
  @import url('https://fonts.googleapis.com/css2?family=Bodoni+Moda:ital,opsz,wght@0,6..96,500;0,6..96,600;0,6..96,700;1,6..96,500&family=Figtree:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap');
`;

let fontsInjected = false;
function ensureVoucherFonts() {
  if (fontsInjected || typeof document === 'undefined') return;
  if (document.getElementById('vx-voucher-fonts')) {
    fontsInjected = true;
    return;
  }
  const style = document.createElement('style');
  style.id = 'vx-voucher-fonts';
  style.textContent = FONT_STYLE_TAG;
  document.head.appendChild(style);
  fontsInjected = true;
}

/**
 * Luxury horizontal printable physical voucher card for Vonne X2X Studio.
 * Supports "dark" (Signature Obsidian & Champagne Gold) and "ivory" (Classic Ivory Print) themes.
 */
const PhysicalVoucherCard = ({
  voucher,
  theme = 'dark',
  tierCounts = null,
  compact = false,
  className = ''
}) => {
  ensureVoucherFonts();

  const amount = Number(voucher?.initial_balance || 0);
  const tier = getVoucherTier(amount);
  const formattedAmount = formatVoucherNaira(amount);
  const expiryLabel = formatVoucherExpiry(voucher?.expires_at);
  const editionLabel = getEditionLabel(voucher, tierCounts);
  const isIvory = theme === 'ivory';
  const isBlackEdition = amount >= 10000000;

  const barcodeSvg = useMemo(
    () => buildVoucherBarcodeSvg(voucher?.code),
    [voucher?.code]
  );

  // Scale the hero amount slightly so ₦10,000,000 never wraps to two lines
  const digitCount = formattedAmount.length;
  const amountSizeClass = compact
    ? digitCount >= 11
      ? 'text-[26px] sm:text-[32px]'
      : digitCount >= 10
      ? 'text-[29px] sm:text-[36px]'
      : 'text-[34px] sm:text-[42px]'
    : digitCount >= 11
    ? 'text-[32px] sm:text-[42px]'
    : digitCount >= 10
    ? 'text-[36px] sm:text-[48px]'
    : 'text-[42px] sm:text-[54px]';

  const cardBackground = isIvory
    ? 'linear-gradient(135deg, #fdfbf7 0%, #f6efe4 100%)'
    : tier.darkBg;
  const stubBackground = isIvory ? '#efe6d8' : tier.stubBg;
  const goldColor = isIvory ? '#8c6429' : tier.accentHex;
  const borderColor = isIvory ? '#b8945a' : tier.accentHex;
  const softBorder = isIvory ? 'rgba(140, 100, 41, 0.35)' : tier.accentSoft;
  const primaryInk = isIvory ? '#1a1410' : '#f5f0eb';
  const secondaryInk = isIvory ? '#5a4e44' : '#b2a89e';
  const mutedInk = isIvory ? '#7a6c60' : '#8a8279';
  const notchBg = '#ffffff';

  return (
    <div
      className={`relative w-full overflow-hidden rounded-2xl select-none shadow-lg ${className}`}
      style={{
        aspectRatio: '2.27 / 1',
        minHeight: compact ? '215px' : '255px',
        background: cardBackground,
        border: `1.5px solid ${borderColor}`,
        fontFamily: "'Figtree', -apple-system, BlinkMacSystemFont, sans-serif",
        color: primaryInk
      }}
      data-testid={`physical-voucher-card-${voucher?.code || 'preview'}`}
    >
      {/* Subtle diagonal guilloché pattern for Black Edition & dark luxury cards */}
      {!isIvory && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage: isBlackEdition
              ? 'radial-gradient(circle at 22% 18%, rgba(239, 213, 155, 0.14), transparent 52%), repeating-linear-gradient(-45deg, rgba(239,213,155,0.03) 0px, rgba(239,213,155,0.03) 1px, transparent 1px, transparent 11px)'
              : 'radial-gradient(circle at 18% 15%, rgba(201, 169, 110, 0.12), transparent 55%)'
          }}
        />
      )}

      {/* Inner fine hairline frame */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-[7px] rounded-xl"
        style={{
          border: `1px solid ${softBorder}`
        }}
      />

      {/* Ticket content flex row */}
      <div className="relative z-10 flex h-full w-full">
        {/* Left Vertical Spine Rail */}
        <div
          className="flex flex-col items-center justify-between py-4 px-1.5 shrink-0"
          style={{
            width: compact ? '28px' : '34px',
            borderRight: `1px solid ${softBorder}`,
            fontFamily: "'IBM Plex Mono', monospace",
            color: goldColor
          }}
        >
          <span className="text-[7px] leading-none">◆</span>
          <div className="flex flex-col items-center justify-center gap-[3px] text-[8px] sm:text-[9px] font-semibold tracking-widest leading-none">
            {'VOUCHER'.split('').map((ch, idx) => (
              <span key={idx}>{ch}</span>
            ))}
          </div>
          <span className="text-[7px] leading-none">◆</span>
        </div>

        {/* Center Main Voucher Face */}
        <div
          className={`flex-1 min-w-0 flex flex-col justify-between ${
            compact ? 'px-4 py-3.5 sm:px-5 sm:py-4' : 'px-5 py-4 sm:px-7 sm:py-5'
          }`}
        >
          {/* Top Brand Header Row */}
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className="shrink-0 flex items-center justify-center rounded-full overflow-hidden"
                style={{
                  width: compact ? '32px' : '38px',
                  height: compact ? '32px' : '38px',
                  backgroundColor: isIvory ? '#1a1410' : '#14110f',
                  border: `1px solid ${borderColor}`
                }}
              >
                <img
                  src="/logo.png"
                  alt="Vonne X2X"
                  className="w-6 h-6 object-contain"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              </div>
              <div className="min-w-0">
                <p
                  className="font-semibold uppercase whitespace-nowrap"
                  style={{
                    fontFamily: "'IBM Plex Mono', monospace",
                    fontSize: compact ? '10px' : '11px',
                    letterSpacing: compact ? '0.16em' : '0.22em',
                    color: primaryInk
                  }}
                >
                  Vonne X2X Studio
                </p>
                <p
                  className="uppercase whitespace-nowrap mt-0.5"
                  style={{
                    fontFamily: "'IBM Plex Mono', monospace",
                    fontSize: compact ? '7.5px' : '8.5px',
                    letterSpacing: compact ? '0.12em' : '0.18em',
                    color: mutedInk
                  }}
                >
                  Braids · Lashes · Nails · Beauty
                </p>
              </div>
            </div>

            <span
              className="shrink-0 uppercase rounded-full font-semibold whitespace-nowrap"
              style={{
                fontFamily: "'IBM Plex Mono', monospace",
                fontSize: compact ? '7.5px' : '8.5px',
                letterSpacing: '0.16em',
                padding: compact ? '3px 8px' : '4px 10px',
                border: `1px solid ${borderColor}`,
                color: goldColor,
                backgroundColor: isIvory ? 'rgba(140,100,41,0.08)' : 'rgba(201,169,110,0.08)'
              }}
            >
              {tier.tierName}
            </span>
          </div>

          {/* Center Hero Amount */}
          <div className="my-auto py-1">
            <p
              className="uppercase font-medium"
              style={{
                fontFamily: "'IBM Plex Mono', monospace",
                fontSize: compact ? '8.5px' : '10px',
                letterSpacing: '0.32em',
                color: secondaryInk
              }}
            >
              Physical Salon Gift Voucher
            </p>
            <p
              className={`${amountSizeClass} font-semibold leading-none tracking-tight whitespace-nowrap mt-1`}
              style={{
                fontFamily: "'Bodoni Moda', Georgia, 'Times New Roman', serif",
                color: goldColor
              }}
            >
              {formattedAmount}
            </p>
            <div
              className="mt-2.5 h-[1px] w-full max-w-[260px]"
              style={{
                background: `linear-gradient(90deg, ${borderColor} 0%, transparent 100%)`
              }}
            />
          </div>

          {/* Bottom Bearer & Terms Row */}
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p
                className="uppercase font-semibold whitespace-nowrap"
                style={{
                  fontFamily: "'IBM Plex Mono', monospace",
                  fontSize: compact ? '7.5px' : '8.5px',
                  letterSpacing: compact ? '0.14em' : '0.18em',
                  color: primaryInk
                }}
              >
                Bearer Voucher · Redeemable In-Salon
              </p>
              <p
                className="mt-0.5 leading-snug line-clamp-2"
                style={{
                  fontSize: compact ? '8.5px' : '9.5px',
                  color: mutedInk
                }}
              >
                Present at Vonne X2X front desk for services &amp; products. Unused balance carries forward.
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p
                className="uppercase font-medium whitespace-nowrap"
                style={{
                  fontFamily: "'IBM Plex Mono', monospace",
                  fontSize: compact ? '7.5px' : '8.5px',
                  letterSpacing: '0.14em',
                  color: goldColor
                }}
              >
                {expiryLabel}
              </p>
              <p
                className="mt-0.5 whitespace-nowrap"
                style={{
                  fontFamily: "'IBM Plex Mono', monospace",
                  fontSize: compact ? '7.5px' : '8.5px',
                  letterSpacing: '0.08em',
                  color: mutedInk
                }}
              >
                www.vonnex2x.store
              </p>
            </div>
          </div>
        </div>

        {/* Perforation Divider with Top & Bottom Ticket Notches */}
        <div className="relative flex flex-col items-center justify-center shrink-0 w-0">
          <div
            aria-hidden="true"
            className="absolute -top-[10px] w-[18px] h-[18px] rounded-full"
            style={{
              backgroundColor: notchBg,
              border: `1.5px solid ${borderColor}`
            }}
          />
          <div
            aria-hidden="true"
            className="h-full"
            style={{
              borderLeft: `1.5px dashed ${softBorder}`
            }}
          />
          <div
            aria-hidden="true"
            className="absolute -bottom-[10px] w-[18px] h-[18px] rounded-full"
            style={{
              backgroundColor: notchBg,
              border: `1.5px solid ${borderColor}`
            }}
          />
        </div>

        {/* Right Redemption Stub */}
        <div
          className={`shrink-0 flex flex-col justify-between text-center ${
            compact ? 'w-[30%] min-w-[148px] px-3 py-3.5' : 'w-[30%] min-w-[180px] px-4 py-4'
          }`}
          style={{
            backgroundColor: stubBackground
          }}
        >
          {/* Serial & Edition */}
          <div>
            <p
              className="uppercase font-semibold"
              style={{
                fontFamily: "'IBM Plex Mono', monospace",
                fontSize: compact ? '8px' : '9px',
                letterSpacing: '0.18em',
                color: goldColor
              }}
            >
              {editionLabel}
            </p>
            {voucher?.serial_number && (
              <p
                className="mt-0.5 uppercase"
                style={{
                  fontFamily: "'IBM Plex Mono', monospace",
                  fontSize: compact ? '7.5px' : '8.5px',
                  letterSpacing: '0.14em',
                  color: mutedInk
                }}
              >
                {voucher.serial_number}
              </p>
            )}
          </div>

          {/* Code & High-Contrast Scannable Barcode Strip */}
          <div className="my-auto py-1.5">
            <p
              className="uppercase"
              style={{
                fontFamily: "'IBM Plex Mono', monospace",
                fontSize: '7.5px',
                letterSpacing: '0.2em',
                color: mutedInk
              }}
            >
              Voucher Code
            </p>
            <div
              className="mt-1 rounded-md px-1.5 py-1.5"
              style={{
                border: `1px solid ${softBorder}`,
                backgroundColor: isIvory ? '#ffffff' : 'rgba(255,255,255,0.03)'
              }}
            >
              <p
                className="font-semibold whitespace-nowrap tracking-wider"
                style={{
                  fontFamily: "'IBM Plex Mono', monospace",
                  fontSize: compact ? '10px' : '11.5px',
                  color: primaryInk
                }}
              >
                {voucher?.code || 'VONNE-XXXX-XXXX'}
              </p>
            </div>

            {barcodeSvg && (
              <div
                className="mt-2 rounded px-2 py-1 mx-auto"
                style={{
                  backgroundColor: '#f7f3ec',
                  border: `1px solid ${softBorder}`
                }}
                aria-label={`Barcode for ${voucher?.code}`}
                dangerouslySetInnerHTML={{ __html: barcodeSvg }}
              />
            )}
          </div>

          {/* Bottom Stub Value & Stamp */}
          <div
            className="pt-1.5"
            style={{
              borderTop: `1px solid ${softBorder}`
            }}
          >
            <p
              className="font-semibold leading-none"
              style={{
                fontFamily: "'Bodoni Moda', Georgia, serif",
                fontSize: compact ? '13px' : '15px',
                color: goldColor
              }}
            >
              {formattedAmount}
            </p>
            <p
              className="mt-1 uppercase"
              style={{
                fontFamily: "'IBM Plex Mono', monospace",
                fontSize: '7px',
                letterSpacing: '0.16em',
                color: mutedInk
              }}
            >
              Scan or Enter at POS
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PhysicalVoucherCard;
