/**
 * A branch's state in the Versions list (VER-18). Vizzy keeps no record of where a branch started,
 * so it cannot say how far ahead or behind main a branch is; it says only what it knows: whether
 * the branch has edits not yet saved as a version.
 */
export function branchState(branch: { dirty: boolean; commit: string }) {
    if (branch.dirty) return 'Shared draft · not a version yet';
    return branch.commit ? 'Every edit saved as a version' : 'No code yet';
}
