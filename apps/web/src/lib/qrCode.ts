import type { QRCodeToDataURLOptions } from 'qrcode';

/**
 * Every Vizzy QR code is drawn in muted text on whatever is behind it, as before the redesign:
 * no white tile and no quiet zone of its own (decision 96). The ink is the muted text token
 * (`text-text-2`), read where the code is drawn so light and dark each get their own value.
 */
export const QR_INK = '--text-2';

/** The one set of drawing options for every QR code, given the ink as a literal `#rrggbbaa`. */
export function qrOptions(ink: string): QRCodeToDataURLOptions {
    return {
        width: 240,
        margin: 0,
        errorCorrectionLevel: 'L',
        color: { dark: ink, light: '#00000000' }
    };
}
