import { DesktopIcon, MoonIcon, SunIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuTrigger
} from '@repo/ui/components/dropdown-menu';
import { useTheme } from '@repo/ui/lib/theme-provider';

type Theme = 'light' | 'dark' | 'system';
const choices: { value: Theme; label: string; icon: typeof SunIcon }[] = [
    { value: 'light', label: 'Light', icon: SunIcon },
    { value: 'dark', label: 'Dark', icon: MoonIcon },
    { value: 'system', label: 'System', icon: DesktopIcon }
];

/** Light, Dark or System (the default, following the device). Used inside a menu. */
export function ThemeChoices() {
    const { theme, setTheme } = useTheme();
    return (
        <DropdownMenuGroup>
            <DropdownMenuLabel>Theme</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={theme} onValueChange={(v) => setTheme(v as Theme)}>
                {choices.map(({ value, label, icon: Icon }) => (
                    <DropdownMenuRadioItem key={value} value={value} closeOnClick>
                        <Icon />
                        {label}
                    </DropdownMenuRadioItem>
                ))}
            </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
    );
}

/** The global bar's theme button. */
export function ThemeMenu({ className }: { className?: string }) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                render={
                    <Button variant="ghost" size="icon" aria-label="Theme" className={className} />
                }
            >
                <MoonIcon className="size-4.5 dark:hidden" />
                <SunIcon className="hidden size-4.5 dark:block" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
                <ThemeChoices />
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
