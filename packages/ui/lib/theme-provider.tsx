import { createContext, use, useCallback, useEffect, useMemo } from 'react';

type Theme = 'dark' | 'light' | 'system';
const MEDIA = '(prefers-color-scheme: dark)';

type ThemeProviderProps = {
    children: React.ReactNode;
    /** The chosen theme; the app keeps it (on the account, decision 105). */
    theme: Theme;
    setTheme: (theme: Theme) => void;
};

type ThemeProviderState = {
    theme: Theme;
    setTheme: (theme: Theme) => void;
};

const initialState: ThemeProviderState = {
    theme: 'system',
    setTheme: () => null
};

const ThemeProviderContext = createContext<ThemeProviderState>(initialState);

function apply(target: 'light' | 'dark') {
    const root = window.document.documentElement;
    if (!root.classList.contains(target)) {
        root.classList.remove('light', 'dark');
        root.classList.add(target);
    }
}

// references:
// https://ui.shadcn.com/docs/dark-mode/vite
// https://github.com/pacocoursey/next-themes/blob/main/next-themes/src/index.tsx
/** Applies the chosen theme to the document, following the device while it is `system`. */
export function ThemeProvider({ children, theme, setTheme }: ThemeProviderProps) {
    const handleMediaQuery = useCallback(
        (e: MediaQueryListEvent | MediaQueryList) => {
            if (theme === 'system') apply(e.matches ? 'dark' : 'light');
        },
        [theme]
    );

    // Listen for system preference changes
    useEffect(() => {
        const media = window.matchMedia(MEDIA);

        media.addEventListener('change', handleMediaQuery);
        handleMediaQuery(media);

        return () => media.removeEventListener('change', handleMediaQuery);
    }, [handleMediaQuery]);

    useEffect(() => {
        if (theme !== 'system') apply(theme);
    }, [theme]);

    const value = useMemo(() => ({ theme, setTheme }), [theme, setTheme]);

    return <ThemeProviderContext value={value}>{children}</ThemeProviderContext>;
}

export const useTheme = () => {
    const context = use(ThemeProviderContext);

    if (context === undefined) throw new Error('useTheme must be used within a ThemeProvider');

    return context;
};
