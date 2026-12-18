import { cn } from '@repo/ui/lib/utils';
import QRCode from 'qrcode';
import {
    useCallback,
    useEffect,
    useRef,
    useState,
    useSyncExternalStore,
    type ComponentProps
} from 'react';

import { QR_INK, qrOptions } from '~/lib/qrCode';

const literals = new Map<string, string | null>();

/** A CSS colour as `#rrggbbaa`, which the QR renderer needs; the canvas parses any CSS colour. */
function literalColour(css: string): string | null {
    if (!css) return null;
    if (!literals.has(css)) {
        const context = document.createElement('canvas').getContext('2d');
        if (!context) return null;
        context.fillStyle = css;
        context.fillRect(0, 0, 1, 1);
        literals.set(
            css,
            `#${[...context.getImageData(0, 0, 1, 1).data]
                .map((v) => v.toString(16).padStart(2, '0'))
                .join('')}`
        );
    }
    return literals.get(css) ?? null;
}

/** The theme lives in classes on the root element; any change there may change the token. */
function subscribeTheme(onChange: () => void) {
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'style']
    });
    return () => observer.disconnect();
}

/**
 * A QR code for `value` in the muted text token (decision 96). The token is read on the image
 * itself and read again when the theme changes, so the code always matches the text around it.
 */
export function QrCode({
    value,
    alt,
    className,
    ...props
}: { value: string | null; alt: string } & Omit<ComponentProps<'img'>, 'src' | 'alt'>) {
    const ref = useRef<HTMLImageElement>(null);
    const colour = useSyncExternalStore(
        subscribeTheme,
        useCallback(
            () =>
                ref.current
                    ? literalColour(getComputedStyle(ref.current).getPropertyValue(QR_INK).trim())
                    : null,
            []
        ),
        () => null
    );
    const key = value && colour ? `${colour} ${value}` : null;
    const [drawn, setDrawn] = useState<{ key: string; url: string } | null>(null);

    useEffect(() => {
        if (!key || !value || !colour) return;
        let cancelled = false;
        QRCode.toDataURL(value, qrOptions(colour))
            .then((url) => {
                if (!cancelled) setDrawn({ key, url });
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [key, value, colour]);

    const src = drawn?.key === key ? drawn.url : null;
    return (
        <img
            ref={ref}
            src={src ?? undefined}
            alt={alt}
            loading="eager"
            fetchPriority="high"
            decoding="async"
            className={cn(!src && 'invisible', className)}
            {...props}
        />
    );
}
