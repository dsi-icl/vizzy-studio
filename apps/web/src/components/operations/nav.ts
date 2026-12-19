import {
    ClockIcon,
    CpuIcon,
    FolderIcon,
    GearIcon,
    MonitorIcon,
    UsersIcon,
    type Icon
} from '@phosphor-icons/react';

/**
 * The Operations navigation (prototype `VK.OPS_NAV`, decision 7): one area in six groups.
 * Operators see Facility, Content and Execution; administrators also see People, Activity and
 * Settings (A04 role matrix). Operations opens on Facility (decision 56). Content's *Trusted
 * publishers* lets operators give and take back that grant without People (decision 97).
 */
export type OpsGroupId = 'facility' | 'content' | 'execution' | 'people' | 'activity' | 'settings';
export type OpsLink = { to: string; label: string };
export type OpsGroup = {
    id: OpsGroupId;
    label: string;
    icon: Icon;
    admin: boolean;
    links: OpsLink[];
};

export const OPS_GROUPS: OpsGroup[] = [
    {
        id: 'facility',
        label: 'Facility',
        icon: MonitorIcon,
        admin: false,
        links: [
            { to: '/admin/walls', label: 'Walls' },
            { to: '/admin/devices', label: 'Screens and controllers' },
            { to: '/admin/signage', label: 'Signage' }
        ]
    },
    {
        id: 'content',
        label: 'Content',
        icon: FolderIcon,
        admin: false,
        links: [
            { to: '/admin/projects', label: 'Projects' },
            { to: '/admin/shared-media', label: 'Shared media' },
            { to: '/admin/media', label: 'Media and storage' },
            { to: '/admin/processing', label: 'Processing' },
            { to: '/admin/publishers', label: 'Trusted publishers' }
        ]
    },
    {
        id: 'execution',
        label: 'Execution',
        icon: CpuIcon,
        admin: false,
        links: [{ to: '/admin/capacity', label: 'Capacity' }]
    },
    {
        id: 'people',
        label: 'People',
        icon: UsersIcon,
        admin: true,
        links: [
            { to: '/admin/users', label: 'Users' },
            { to: '/admin/roles', label: 'Roles' }
        ]
    },
    {
        id: 'activity',
        label: 'Activity',
        icon: ClockIcon,
        admin: true,
        links: [{ to: '/admin/audit', label: 'Activity' }]
    },
    {
        id: 'settings',
        label: 'Settings',
        icon: GearIcon,
        admin: true,
        links: [
            { to: '/admin/settings', label: 'Platform' },
            { to: '/admin/settings/mail', label: 'Mail' }
        ]
    }
];

export function opsGroupsFor(user: { role?: string | null } | null | undefined) {
    if (user?.role === 'admin') return OPS_GROUPS;
    if (user?.role === 'operator') return OPS_GROUPS.filter((group) => !group.admin);
    return [];
}

/** The link a path belongs to: its own page or one of its children (a wall, a slideshow). */
export function opsLinkFor(groups: OpsGroup[], pathname: string) {
    const path = pathname.replace(/\/+$/, '') || '/admin';
    let best: { group: OpsGroup; link: OpsLink } | null = null;
    for (const group of groups)
        for (const link of group.links)
            if (
                (path === link.to || path.startsWith(link.to + '/')) &&
                (!best || link.to.length > best.link.to.length)
            )
                best = { group, link };
    return best;
}
