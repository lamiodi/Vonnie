import { useMemo } from 'react';
import {
  getVoucherTier,
  formatVoucherNaira,
  formatVoucherExpiry,
  getEditionLabel,
  buildVoucherBarcodeSvg
} from '../utils/physicalVoucherMeta';

const FONT_STYLE_TAG = `
  @import url('https://fonts.googleapis.com/css2?family=Bodoni+Moda:opsz,wght@6..96,700&family=Figtree:wght@600;700;800&family=IBM+Plex+Mono:wght@600;700&display=swap');
  @font-face {
    font-family: 'Canterbury';
    src: url('/fonts/Canterbury.ttf') format('truetype');
    font-weight: 100 900;
    font-style: normal;
    font-display: swap;
  }
  @font-face {
    font-family: 'Academy Engraved LET Plain';
    src: url('/fonts/AcademyEngravedLetPlain.ttf') format('truetype');
    font-weight: 100 900;
    font-style: normal;
    font-display: swap;
  }
`;

let fontsInjected = false;
function ensureVoucherFonts() {
  if (fontsInjected || typeof document === 'undefined') return;
  const existing = document.getElementById('vx-voucher-fonts');
  if (existing) {
    existing.textContent = FONT_STYLE_TAG;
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
 * Luxury horizontal printable Physical Store Gift Card for Vonne X2X.
 * Uses the exact vonnex2x.com typography (Canterbury & Academy Engraved LET Plain)
 * with Olive Green & Metallic Silver styling.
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
  const isLight = theme === 'ivory';
  const isBlackEdition = amount >= 10000000;

  const barcodeSvg = useMemo(
    () => buildVoucherBarcodeSvg(voucher?.code),
    [voucher?.code]
  );

  // Larger money figure sizing scaled so ₦10,000,000 stays crisp on one single line
  const digitCount = formattedAmount.length;
  const amountSizeClass = compact
    ? digitCount >= 11
      ? 'text-[36px] sm:text-[44px]'
      : digitCount >= 10
      ? 'text-[40px] sm:text-[50px]'
      : 'text-[46px] sm:text-[58px]'
    : digitCount >= 11
    ? 'text-[44px] sm:text-[56px]'
    : digitCount >= 10
    ? 'text-[50px] sm:text-[62px]'
    : 'text-[58px] sm:text-[72px]';

  const cardBackground = isLight
    ? 'linear-gradient(135deg, #f7f6f0 0%, #eae9de 55%, #deded0 100%)'
    : tier.darkBg;
  const stubBackground = isLight
    ? 'linear-gradient(180deg, #e2e2d4 0%, #d5d6c6 100%)'
    : `linear-gradient(180deg, ${tier.stubBg} 0%, #111509 100%)`;
  const silverAccent = isLight ? '#343d1a' : tier.accentHex;
  const borderColor = isLight ? '#566130' : '#e0e3dc';
  const softBorder = isLight ? 'rgba(72, 82, 38, 0.45)' : tier.accentSoft;
  const primaryInk = isLight ? '#1c230d' : '#ffffff';
  const secondaryInk = isLight ? '#343e1b' : '#f1f3ee';
  const mutedInk = isLight ? '#434f24' : '#e4e7df';
  const notchBg = '#ffffff';

  const engravedFont = "'Academy Engraved LET Plain', 'Bodoni Moda', Georgia, serif";
  const gothicFont = "'Canterbury', Georgia, serif";
  const bodyFont = "'Figtree', -apple-system, BlinkMacSystemFont, sans-serif";
  const monoFont = "'IBM Plex Mono', monospace";

  return (
    <div
      className={`relative w-full overflow-hidden rounded-2xl select-none shadow-xl ${className}`}
      style={{
        aspectRatio: '2.27 / 1',
        minHeight: compact ? '220px' : '265px',
        background: cardBackground,
        border: `2px solid ${borderColor}`,
        boxShadow: isLight
          ? '0 10px 28px rgba(24, 34, 16, 0.12)'
          : '0 14px 36px rgba(10, 16, 6, 0.42)',
        fontFamily: bodyFont,
        color: primaryInk
      }}
      data-testid={`physical-voucher-card-${voucher?.code || 'preview'}`}
    >
      {/* Warm Velvet Olive glow & brushed warm-silver satin texture */}
      {!isLight && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage: isBlackEdition
              ? 'radial-gradient(ellipse at 26% 18%, rgba(242, 236, 214, 0.16), transparent 54%), radial-gradient(ellipse at 74% 85%, rgba(196, 204, 132, 0.14), transparent 52%), repeating-linear-gradient(-45deg, rgba(244,242,235,0.05) 0px, rgba(244,242,235,0.05) 1px, transparent 1px, transparent 9px)'
              : 'radial-gradient(ellipse at 24% 16%, rgba(245, 238, 216, 0.17), transparent 56%), radial-gradient(ellipse at 76% 86%, rgba(206, 214, 142, 0.15), transparent 52%), repeating-linear-gradient(-45deg, rgba(244,242,235,0.032) 0px, rgba(244,242,235,0.032) 1px, transparent 1px, transparent 11px)'
          }}
        />
      )}

      {/* Subtle Gothic Canterbury X2X watermark crest */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute select-none"
        style={{
          right: '32%',
          top: '50%',
          transform: 'translateY(-50%)',
          fontFamily: gothicFont,
          fontSize: compact ? '86px' : '116px',
          fontWeight: 500,
          letterSpacing: '0.04em',
          color: isLight ? 'rgba(42, 56, 27, 0.06)' : 'rgba(235, 243, 249, 0.065)',
          lineHeight: 1
        }}
      >
        X2x
      </div>

      {/* Double metallic hairline frame */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-[7px] rounded-xl"
        style={{
          border: `1.25px solid ${softBorder}`
        }}
      />

      {/* Corner silver L-filigree brackets */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-[11px] left-[40px] w-2.5 h-2.5"
        style={{ borderTop: `2px solid ${borderColor}`, borderLeft: `2px solid ${borderColor}` }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-[11px] left-[40px] w-2.5 h-2.5"
        style={{ borderBottom: `2px solid ${borderColor}`, borderLeft: `2px solid ${borderColor}` }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-[11px] right-[11px] w-2.5 h-2.5"
        style={{ borderTop: `2px solid ${borderColor}`, borderRight: `2px solid ${borderColor}` }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-[11px] right-[11px] w-2.5 h-2.5"
        style={{ borderBottom: `2px solid ${borderColor}`, borderRight: `2px solid ${borderColor}` }}
      />

      {/* Ticket content flex row */}
      <div className="relative z-10 flex h-full w-full">
        {/* Left Vertical Spine Rail */}
        <div
          className="flex flex-col items-center justify-between py-4 px-1.5 shrink-0"
          style={{
            width: compact ? '28px' : '34px',
            borderRight: `1.5px solid ${softBorder}`,
            background: isLight ? 'rgba(45,60,30,0.05)' : 'rgba(0,0,0,0.18)',
            fontFamily: engravedFont,
            color: silverAccent
          }}
        >
          <span className="text-[9px] font-bold leading-none">✦</span>
          <div className="flex flex-col items-center justify-center gap-[3px] text-[10px] sm:text-[11px] font-bold tracking-widest leading-none">
            {'VOUCHER'.split('').map((ch, idx) => (
              <span key={idx}>{ch}</span>
            ))}
          </div>
          <span className="text-[9px] font-bold leading-none">✦</span>
        </div>

        {/* Center Main Voucher Face */}
        <div
          className={`flex-1 min-w-0 flex flex-col justify-between ${
            compact ? 'px-5 py-4 sm:px-6 sm:py-4' : 'px-6 py-4 sm:px-7 sm:py-5'
          }`}
        >
          {/* Top Brand Header Row: Bespoke Circular Crest + Vonne X2X Text */}
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              {/* Custom Circular Metallic Silver & Warm Olive Crest */}
              <div
                aria-hidden="true"
                className={`${compact ? 'w-10 h-10' : 'w-12 h-12'} rounded-full shrink-0 relative flex items-center justify-center`}
                style={{
                  background: isLight
                    ? 'radial-gradient(circle at 35% 30%, #4e5929 0%, #232a11 100%)'
                    : 'radial-gradient(circle at 35% 28%, #586330 0%, #1d240f 100%)',
                  border: `2px solid ${borderColor}`,
                  boxShadow: isLight
                    ? '0 2px 6px rgba(34, 42, 16, 0.25)'
                    : '0 3px 10px rgba(0, 0, 0, 0.45), inset 0 1px 1px rgba(255,255,255,0.28)'
                }}
              >
                <div
                  className="absolute inset-[3px] rounded-full pointer-events-none"
                  style={{ border: '1px solid rgba(236, 238, 233, 0.5)' }}
                />
                <span
                  className="absolute top-[2px] text-[5px] leading-none"
                  style={{ color: '#eceee9' }}
                >
                  ✦
                </span>
                <span
                  className="leading-none tracking-tight"
                  style={{
                    fontFamily: gothicFont,
                    fontSize: compact ? '15px' : '18px',
                    color: '#ffffff',
                    textShadow: '0 1px 3px rgba(0,0,0,0.6)'
                  }}
                >
                  X2x
                </span>
                <span
                  className="absolute bottom-[2px] text-[5px] leading-none"
                  style={{ color: '#eceee9' }}
                >
                  ✦
                </span>
              </div>
              <div className="min-w-0">
                <p
                  className="font-bold whitespace-nowrap flex items-baseline gap-2 leading-none"
                  style={{ color: primaryInk }}
                >
                  <span
                    style={{
                      fontFamily: engravedFont,
                      fontSize: compact ? '14px' : '17px',
                      letterSpacing: '0.14em',
                      fontWeight: 700,
                      WebkitTextStroke: '0.25px currentColor'
                    }}
                  >
                    VONNE
                  </span>
                  <span
                    style={{
                      fontFamily: gothicFont,
                      fontSize: compact ? '23px' : '30px',
                      letterSpacing: '0.04em',
                      fontWeight: 600,
                      color: silverAccent,
                      textShadow: isLight ? 'none' : '0 2px 6px rgba(0,0,0,0.4)'
                    }}
                  >
                    X2X
                  </span>
                </p>
                <p
                  className="uppercase whitespace-nowrap mt-1 font-bold"
                  style={{
                    fontFamily: engravedFont,
                    fontSize: compact ? '8px' : '9px',
                    letterSpacing: '0.1em',
                    color: secondaryInk,
                    WebkitTextStroke: '0.22px currentColor'
                  }}
                >
                  Braids · Lashes · Nails · Beauty · Fashion
                </p>
              </div>
            </div>

            <span
              className="shrink-0 uppercase rounded-full font-bold whitespace-nowrap"
              style={{
                fontFamily: engravedFont,
                fontSize: compact ? '8.5px' : '9.5px',
                letterSpacing: '0.1em',
                padding: compact ? '3.5px 9px' : '4px 10px',
                border: `1.5px solid ${borderColor}`,
                color: primaryInk,
                WebkitTextStroke: '0.25px currentColor',
                background: isLight
                  ? 'linear-gradient(180deg, rgba(45,60,30,0.12) 0%, rgba(45,60,30,0.06) 100%)'
                  : 'linear-gradient(180deg, rgba(240,247,252,0.20) 0%, rgba(220,232,240,0.08) 100%)',
                boxShadow: isLight ? 'none' : 'inset 0 1px 0 rgba(255,255,255,0.28)'
              }}
            >
              ✦ {tier.tierName} ✦
            </span>
          </div>

          {/* Center Hero: Physical Store Gift Card + Enlarged Metallic Money Figure */}
          <div className="my-auto py-1">
            <p
              className="leading-tight"
              style={{
                fontFamily: gothicFont,
                fontSize: compact ? '16px' : '22px',
                letterSpacing: '0.04em',
                color: secondaryInk,
                textShadow: isLight ? 'none' : '0 2px 6px rgba(0,0,0,0.4)'
              }}
            >
              Physical Store Gift Card
            </p>
            <p
              className={`${amountSizeClass} font-bold leading-none tracking-tight whitespace-nowrap mt-1.5`}
              style={
                isLight
                  ? {
                      fontFamily: engravedFont,
                      color: '#1c2910'
                    }
                  : {
                      fontFamily: engravedFont,
                      background:
                        'linear-gradient(180deg, #ffffff 0%, #edf3f8 46%, #c6d3de 64%, #f4f8fb 100%)',
                      WebkitBackgroundClip: 'text',
                      backgroundClip: 'text',
                      color: 'transparent',
                      filter: 'drop-shadow(0 3px 10px rgba(0, 0, 0, 0.48))'
                    }
              }
            >
              {formattedAmount}
            </p>
            {/* Ornate Silver Diamond Rule */}
            <div className="mt-2.5 flex items-center gap-2 max-w-[310px]">
              <div
                className="h-[1.5px] flex-1"
                style={{
                  background: `linear-gradient(90deg, ${borderColor} 0%, ${softBorder} 100%)`
                }}
              />
              <span
                className="text-[10px] font-bold leading-none"
                style={{ color: borderColor }}
              >
                ◆
              </span>
              <div
                className="h-[1.5px] w-16"
                style={{
                  background: `linear-gradient(90deg, ${softBorder} 0%, transparent 100%)`
                }}
              />
            </div>
          </div>

          {/* Bottom Physical Store Voucher & Terms Row */}
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p
                className="uppercase font-bold whitespace-nowrap"
                style={{
                  fontFamily: engravedFont,
                  fontSize: compact ? '9px' : '10px',
                  letterSpacing: '0.06em',
                  WebkitTextStroke: '0.25px currentColor',
                  color: primaryInk
                }}
              >
                Physical Store Voucher · Redeemable In-Store
              </p>
              <p
                className="mt-0.5 leading-snug line-clamp-2 font-bold"
                style={{
                  fontSize: compact ? '9.5px' : '10.5px',
                  color: mutedInk
                }}
              >
                Present at Vonne X2X front desk for services &amp; products. Unused balance carries forward.
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p
                className="uppercase font-bold whitespace-nowrap"
                style={{
                  fontFamily: engravedFont,
                  fontSize: compact ? '9.5px' : '11px',
                  letterSpacing: '0.1em',
                  color: primaryInk
                }}
              >
                {expiryLabel}
              </p>
              <p
                className="mt-0.5 whitespace-nowrap font-bold"
                style={{
                  fontFamily: bodyFont,
                  fontSize: compact ? '9px' : '10.5px',
                  letterSpacing: '0.04em',
                  color: secondaryInk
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
              border: `2px solid ${borderColor}`
            }}
          />
          <div
            aria-hidden="true"
            className="h-full"
            style={{
              borderLeft: `1.5px dashed ${borderColor}`
            }}
          />
          <div
            aria-hidden="true"
            className="absolute -bottom-[10px] w-[18px] h-[18px] rounded-full"
            style={{
              backgroundColor: notchBg,
              border: `2px solid ${borderColor}`
            }}
          />
        </div>

        {/* Right Redemption Stub */}
        <div
          className={`shrink-0 flex flex-col justify-between text-center ${
            compact ? 'w-[30%] min-w-[152px] px-4 py-4' : 'w-[30%] min-w-[186px] px-5 py-5'
          }`}
          style={{
            background: stubBackground
          }}
        >
          {/* Edition & Serial Plaque */}
          <div
            className="rounded-lg py-1.5 px-2"
            style={{
              border: `1px solid ${softBorder}`,
              background: isLight ? 'rgba(255,255,255,0.6)' : 'rgba(255,255,255,0.06)'
            }}
          >
            <p
              className="uppercase font-bold"
              style={{
                fontFamily: engravedFont,
                fontSize: compact ? '11px' : '12.5px',
                letterSpacing: '0.12em',
                color: primaryInk
              }}
            >
              {editionLabel}
            </p>
            {voucher?.serial_number && (
              <p
                className="mt-0.5 uppercase font-bold"
                style={{
                  fontFamily: monoFont,
                  fontSize: compact ? '9px' : '10.5px',
                  letterSpacing: '0.1em',
                  color: secondaryInk
                }}
              >
                {voucher.serial_number}
              </p>
            )}
          </div>

          {/* Code & High-Contrast Scannable Barcode Strip */}
          <div className="my-auto py-1.5">
            <p
              className="uppercase font-bold"
              style={{
                fontFamily: engravedFont,
                fontSize: '10px',
                letterSpacing: '0.14em',
                color: secondaryInk
              }}
            >
              Voucher Code
            </p>
            <div
              className="mt-1 rounded-md px-1.5 py-1.5"
              style={{
                border: `1.5px solid ${borderColor}`,
                backgroundColor: isLight ? '#ffffff' : 'rgba(255,255,255,0.12)',
                boxShadow: isLight ? 'none' : 'inset 0 1px 0 rgba(255,255,255,0.22)'
              }}
            >
              <p
                className="font-bold whitespace-nowrap tracking-wider"
                style={{
                  fontFamily: monoFont,
                  fontSize: compact ? '11.5px' : '13px',
                  color: primaryInk
                }}
              >
                {voucher?.code || 'VONNE-XXXX-XXXX'}
              </p>
            </div>

            {barcodeSvg && (
              <div
                className="mt-2 rounded-md px-2 py-1.5 mx-auto"
                style={{
                  backgroundColor: '#ffffff',
                  border: `1.5px solid ${borderColor}`,
                  boxShadow: '0 2px 6px rgba(0,0,0,0.22)'
                }}
                aria-label={`Barcode for ${voucher?.code}`}
                dangerouslySetInnerHTML={{ __html: barcodeSvg }}
              />
            )}
          </div>

          {/* Bottom Stub Value & Stamp */}
          <div
            className="pt-2"
            style={{
              borderTop: `1.5px solid ${softBorder}`
            }}
          >
            <p
              className="font-bold leading-none whitespace-nowrap"
              style={{
                fontFamily: engravedFont,
                fontSize: compact ? '17px' : digitCount >= 11 ? '18.5px' : '21px',
                color: primaryInk
              }}
            >
              {formattedAmount}
            </p>
            <p
              className="mt-1.5 uppercase font-bold"
              style={{
                fontFamily: engravedFont,
                fontSize: '9px',
                letterSpacing: '0.12em',
                color: secondaryInk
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
