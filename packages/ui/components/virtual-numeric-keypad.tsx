import { BackspaceIcon } from '@phosphor-icons/react';
import { cn } from '@repo/ui/lib/utils';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect } from 'react';

import { useLocalStorageToggle } from '../hooks/use-localstorage-toggle';

const KEY_CLASS =
    'flex h-touch-primary items-center justify-center rounded-box border border-line-2 bg-field text-title font-medium transition-colors hover:bg-hover active:bg-press disabled:opacity-45';

export function VirtualNumericKeypad({
    onDigit,
    onDelete,
    disabled,
    className
}: {
    onDigit: (digit: string) => void;
    onDelete: () => void;
    disabled?: boolean;
    className?: string;
}) {
    const [showKeyboard] = useLocalStorageToggle('virtual-keyboard-display');

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (disabled) return;
            // A focused text field takes its own typing (the sign-in code field does).
            if (e.target instanceof HTMLInputElement) return;
            if (e.key >= '0' && e.key <= '9') {
                e.preventDefault();
                document.getElementById(`gems-vk-digit-${e.key}`)?.focus();
                onDigit(e.key);
            } else if (e.key === 'Backspace') {
                e.preventDefault();
                document.getElementById(`gems-vk-digit-bksp`)?.focus();
                onDelete();
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [onDigit, onDelete, disabled]);

    return (
        <AnimatePresence>
            {showKeyboard && (
                <motion.div
                    initial={{ y: -10, opacity: 0, filter: 'blur(4px)' }}
                    animate={{ y: 0, opacity: 1, filter: 'blur(0px)' }}
                    exit={{ y: -10, opacity: 0, filter: 'blur(4px)' }}
                    transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                    className={cn('grid w-full max-w-[18rem] grid-cols-3 gap-2', className)}
                >
                    {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                        <button
                            key={d}
                            id={`gems-vk-digit-${d}`}
                            type="button"
                            disabled={disabled}
                            className={KEY_CLASS}
                            onClick={() => onDigit(d)}
                        >
                            {d}
                        </button>
                    ))}
                    <div />
                    <button
                        type="button"
                        id={`gems-vk-digit-${0}`}
                        disabled={disabled}
                        className={KEY_CLASS}
                        onClick={() => onDigit('0')}
                    >
                        0
                    </button>
                    <button
                        type="button"
                        id="gems-vk-digit-bksp"
                        disabled={disabled}
                        className={KEY_CLASS}
                        onClick={onDelete}
                        aria-label="Delete"
                    >
                        <BackspaceIcon className="size-6" />
                    </button>
                </motion.div>
            )}
        </AnimatePresence>
    );
}
