'use client';

import {
    CheckCircleIcon,
    CircleNotchIcon,
    InfoIcon,
    WarningIcon,
    WarningCircleIcon
} from '@phosphor-icons/react';
import { useTheme } from '@repo/ui/lib/theme-provider';
import { Toaster as Sonner, type ToasterProps } from 'sonner';

/**
 * Toasts (prototype `.toast`, F05): a raised neutral surface, bottom right; the tone shows only in
 * the icon (ok, info, warn, err). Use `toast.success`, `toast.info`, `toast.warning` and
 * `toast.error` with a short title and, if needed, a `description` and one `action`.
 */
const Toaster = ({ ...props }: ToasterProps) => {
    const { theme } = useTheme();

    return (
        <Sonner
            theme={theme}
            position="bottom-right"
            className="toaster group"
            icons={{
                success: <CheckCircleIcon className="size-4.5 text-ok" />,
                info: <InfoIcon className="size-4.5 text-text-2" />,
                warning: <WarningIcon className="size-4.5 text-warn" />,
                error: <WarningCircleIcon className="size-4.5 text-err" />,
                loading: <CircleNotchIcon className="size-4.5 animate-spin text-text-2" />
            }}
            style={
                {
                    '--normal-bg': 'var(--raised)',
                    '--normal-text': 'var(--text)',
                    '--normal-border': 'transparent',
                    '--border-radius': 'var(--r-box)',
                    '--width': '380px',
                    '--offset-right': '24px',
                    '--offset-bottom': '24px',
                    '--mobile-offset-right': '16px',
                    '--mobile-offset-bottom': '16px'
                } as React.CSSProperties
            }
            toastOptions={{
                classNames: {
                    toast: 'cn-toast items-start! gap-3! py-3.5! pr-3! pl-4! text-ui! shadow-pop!',
                    icon: 'mt-px',
                    title: 'font-semibold!',
                    description: 'text-text-2!',
                    actionButton:
                        'h-7! rounded-ctl! border! border-line-2! bg-transparent! px-2.5! text-ui! font-medium! text-text!',
                    cancelButton: 'h-7! rounded-ctl! bg-transparent! px-2.5! text-ui! text-text-2!'
                }
            }}
            {...props}
        />
    );
};

export { Toaster };
